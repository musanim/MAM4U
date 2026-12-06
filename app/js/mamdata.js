// mamdata.js -- loads .mid and .mamx into a Song.
// Ported from MAMPlayer2006 (MamData.cpp, PartManager.cpp, MidiEvent.cpp).
//
// Song = {
//   name, notes[], events[], parts[], minPitch, maxPitch, firstNoteTime, lastTime,
//   settings: { tonic, colorMode, scopeWidth, noteHeight, partColors, background, hidden, muted,
//               padStart, padEnd } (from .mamx only)
// }
// note  = { start, end, pitch, vel, part, channel, partNext, partPrev }
// event = { time, status, d1, d2, part }  -- every channel message, in time order, for the synth
//         (and for writeMamx)

const NOTE_OFF = 0x80, NOTE_ON = 0x90, POLY_AT = 0xa0, CONTROL = 0xb0,
      PROGRAM = 0xc0, CHAN_AT = 0xd0, PITCH_BEND = 0xe0;

// ---- parts ----------------------------------------------------------------
// A part is a unique (track, channel). As in PartManager.cpp, empty parts are padded
// in so that part == channel when possible (e.g. a type-0 file gets parts in channel order).
class PartManager {
  constructor() { this.parts = []; }
  padTo(n) {
    while (this.parts.length < n)
      this.parts.push({ track: 0, channel: this.parts.length % 16, noteCount: 0, name: '' });
  }
  part(track, channel, isNoteOn) {
    for (let i = 0; i < this.parts.length; ++i) {
      const p = this.parts[i];
      if (p.track === track && p.channel === channel) {
        if (isNoteOn) p.noteCount++;
        return i;
      }
    }
    this.padTo(channel);
    this.parts.push({ track, channel, noteCount: isNoteOn ? 1 : 0, name: '' });
    return this.parts.length - 1;
  }
}

// ---- finishing steps shared by both loaders -----------------------------------
// raw = [{ time, part, status, d1, d2, isTempo? }] already in time order (stable)
function buildSong(name, raw, parts, trackText, settings) {
  const events = [];
  const notes = [];
  const pending = new Map();  // key part*128+pitch -> FIFO of open notes
  let minPitch = 127, maxPitch = 0;
  for (const e of raw) {
    const type = e.status & 0xf0;
    if (type < 0x80 || type === 0xf0) continue;
    events.push({ time: e.time, status: e.status, d1: e.d1, d2: e.d2, part: e.part });
    const isOn = type === NOTE_ON && e.d2 > 0;
    const isOff = type === NOTE_OFF || (type === NOTE_ON && e.d2 === 0);
    if (!isOn && !isOff) continue;
    const key = e.part * 128 + e.d1;
    if (isOn) {
      const n = { start: e.time, end: -1, pitch: e.d1, vel: e.d2, part: e.part,
                  channel: e.status & 0x0f, partNext: null, partPrev: null };
      notes.push(n);
      if (!pending.has(key)) pending.set(key, []);
      pending.get(key).push(n);
    } else {
      // pair with the oldest open note of the same part and pitch (= MamData::findNoteEnds)
      const q = pending.get(key);
      if (q && q.length) q.shift().end = e.time;
    }
  }
  // notes that never ended are dropped, as in the original
  const good = notes.filter(n => n.end >= 0);
  for (const n of good) { minPitch = Math.min(minPitch, n.pitch); maxPitch = Math.max(maxPitch, n.pitch); }
  good.sort((a, b) => a.start - b.start);

  // partNext: next note in the same part (the original filled this in while painting)
  const lastInPart = new Map();
  for (const n of good) {
    const prev = lastInPart.get(n.part);
    if (prev) { prev.partNext = n; n.partPrev = prev; }
    lastInPart.set(n.part, n);
  }
  for (let i = 0; i < parts.length; ++i) {
    if (parts[i].track < trackText.length && trackText[parts[i].track]) parts[i].name = trackText[parts[i].track];
    parts[i].noteCount = good.reduce((c, n) => c + (n.part === i ? 1 : 0), 0);
  }
  let lastTime = 0;
  for (const n of good) lastTime = Math.max(lastTime, n.end);
  if (good.length === 0) { minPitch = 48; maxPitch = 72; }
  return {
    name, notes: good, events, parts, trackText,
    minPitch, maxPitch,
    firstNoteTime: good.length ? good[0].start : 0,
    lastTime,
    settings: settings || {},
  };
}

// ---- Standard MIDI File -------------------------------------------------------
export function parseMidi(arrayBuffer, name = 'untitled') {
  const b = new Uint8Array(arrayBuffer);
  let pos = 0;
  const u32 = () => { const v = (b[pos] << 24 | b[pos+1] << 16 | b[pos+2] << 8 | b[pos+3]) >>> 0; pos += 4; return v; };
  const u16 = () => { const v = b[pos] << 8 | b[pos+1]; pos += 2; return v; };
  const vlq = () => { let v = 0, c; do { c = b[pos++]; v = (v << 7) | (c & 0x7f); } while (c & 0x80); return v; };
  const id = () => String.fromCharCode(b[pos], b[pos+1], b[pos+2], b[pos+3]);

  // RIFF-wrapped MIDI (.rmi): skip to the MThd
  if (id() === 'RIFF') {
    const i = indexOfStr(b, 'MThd');
    if (i < 0) throw new Error('RIFF file without MIDI data');
    pos = i;
  }
  if (id() !== 'MThd') throw new Error('Not a MIDI file');
  pos += 4;
  const hlen = u32();
  const hstart = pos;
  u16(); // format
  const numTracks = u16();
  const division = u16();
  pos = hstart + hlen;

  const perBeat = !(division & 0x8000);
  let ticksPerQuarter = 0, secondsPerTick;
  if (perBeat) {
    ticksPerQuarter = division & 0x7fff;
    secondsPerTick = 0.5 / ticksPerQuarter;   // default 120 bpm
  } else {
    const fps = 256 - ((division >> 8) & 0xff);   // stored as negative two's complement
    const tpf = division & 0xff;
    secondsPerTick = 1 / ((fps === 29 ? 29.97 : fps) * tpf);
  }

  const pm = new PartManager();
  const trackText = [];
  const tmp = [];   // { ticks, track, status, d1, d2, usecs?, order }
  let order = 0;
  for (let track = 0; track < numTracks && pos < b.length; ++track) {
    // skip any non-track chunks
    while (pos + 8 <= b.length && id() !== 'MTrk') { pos += 4; const len = u32(); pos += len; }
    if (pos + 8 > b.length) break;
    pos += 4;
    const len = u32();
    const end = Math.min(pos + len, b.length);
    let ticks = 0, running = 0;
    while (pos < end) {
      ticks += vlq();
      let status = b[pos];
      if (status & 0x80) { pos++; if (status < 0xf0) running = status; }
      else status = running;     // running status
      if (status === 0xff) {
        const type = b[pos++];
        const mlen = vlq();
        if (type === 0x51 && mlen === 3) {
          const usecs = (b[pos] << 16) | (b[pos+1] << 8) | b[pos+2];
          // as in the original, the tempo event registers part (track, ch 15)
          tmp.push({ ticks, track, status, d1: 0, d2: 0, usecs, order: order++, part: pm.part(track, 15, false) });
        } else if (type >= 0x01 && type <= 0x07) {
          const text = decodeText(b.subarray(pos, pos + mlen));
          trackText[track] = trackText[track] ? trackText[track] + '_' + text : text;
        }
        pos += mlen;
      } else if (status === 0xf0 || status === 0xf7) {
        const slen = vlq(); pos += slen;           // SysEx: ignored, as in the original
      } else {
        const type = status & 0xf0;
        const d1 = b[pos++];
        const d2 = (type === PROGRAM || type === CHAN_AT) ? 0 : b[pos++];
        const isOn = type === NOTE_ON && d2 > 0;
        tmp.push({ ticks, track, status, d1, d2, order: order++, part: pm.part(track, status & 0x0f, isOn) });
      }
    }
    pos = end;
  }

  // sort by ticks (stable), then apply the tempo map (MamData::deriveTrueTimings)
  tmp.sort((a, b) => a.ticks - b.ticks || a.order - b.order);
  let time = 0, lastTicks = 0;
  const raw = [];
  for (const e of tmp) {
    time += (e.ticks - lastTicks) * secondsPerTick;
    lastTicks = e.ticks;
    if (e.usecs !== undefined) {
      if (perBeat) secondsPerTick = (e.usecs / 1e6) / ticksPerQuarter;
      continue;
    }
    raw.push({ time, part: e.part, status: e.status, d1: e.d1, d2: e.d2 });
  }
  return buildSong(name, raw, pm.parts, trackText, null);
}

function indexOfStr(b, s) {
  outer: for (let i = 0; i + s.length <= b.length; ++i) {
    for (let j = 0; j < s.length; ++j) if (b[i+j] !== s.charCodeAt(j)) continue outer;
    return i;
  }
  return -1;
}
function decodeText(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('latin1').decode(bytes); }
}

// ---- .mamx (MAMPlayer's own text format) ---------------------------------------
// Interpreted by intent: COLOR k and the k-th PART line describe part k, and each
// event's part field is that index. (The 2006 reader re-mapped parts through
// PartManager in a way that could misalign colors; we don't reproduce that.)
export function parseMamx(text, name = 'untitled') {
  // TRACKTEXT runs to end of line, so pull those lines out before tokenizing
  const trackText = [];
  text = text.replace(/^TRACKTEXT\s+\d+\s+(\d+)\s?(.*)$/gm, (m, track, t) => {
    trackText[+track] = t.trim().replace(/^"|"$/g, '');
    return '';
  });
  const tok = text.split(/\s+/).filter(s => s.length);
  let i = 0;
  const next = () => tok[i++];
  const num = () => parseFloat(next());
  const parts = [];
  const settings = { partColors: [], hidden: [], muted: [] };
  const raw = [];
  const secondsPerTick = 100 / 1e6;
  while (i < tok.length) {
    const tag = next();
    const len = parseInt(next(), 10);
    if (Number.isNaN(len)) break;
    switch (tag) {
      case 'COLOR': {
        const part = num();
        const v = [num(), num(), num(), num(), num(), num()];
        settings.partColors[part] = { off: { h: v[0], s: v[1], l: v[2] }, on: { h: v[3], s: v[4], l: v[5] } };
        break;
      }
      case 'PART': parts.push({ track: num(), channel: num(), port: num(), noteCount: 0, name: '' }); break;
      case 'COLORMODE': settings.colorMode = num() === 1 ? 'pitchClass' : 'part'; break;
      case 'BACKGROUNDPREF': num(); break;
      case 'BACKGROUNDHSL': settings.background = { h: num(), s: num(), l: num() }; break;
      case 'WIDTH': settings.scopeWidth = num(); break;
      case 'HEIGHT': settings.noteHeight = num(); break;
      case 'FORCECHANNELONE': num(); break;
      case 'TEMPO': num(); break;
      case 'TONIC': settings.tonic = ((num() % 12) + 12) % 12; break;
      case 'PARTHIDDEN': settings.hidden[num()] = true; break;     // ours; the 2006 player skips them
      case 'PARTMUTED': settings.muted[num()] = true; break;
      case 'PADSTART': settings.padStart = num(); break;            // ours too
      case 'PADEND': settings.padEnd = num(); break;
      case 'TICUSEC': num(); break;
      case 'EVENTS': {
        let ticks = 0;
        for (let k = 0; k < len && i < tok.length; ++k) {
          ticks += parseInt(next(), 10);
          const elen = parseInt(next(), 10);
          const part = parseInt(next(), 10);
          const status = parseInt(next(), 16);
          // elen counts the fields after itself: part, status, then the data bytes
          const nData = Math.max(0, elen - 2);
          const data = [];
          for (let d = 0; d < nData; ++d) data.push(parseInt(next(), 16));
          raw.push({ time: ticks * secondsPerTick, part, status, d1: data[0] || 0, d2: data[1] || 0 });
        }
        break;
      }
      default:
        for (let k = 0; k < len; ++k) next();
    }
  }
  // make sure every part referenced by an event exists
  for (const e of raw) while (parts.length <= e.part) parts.push({ track: parts.length, channel: e.status & 15, noteCount: 0, name: '' });
  raw.sort((a, b) => a.time - b.time);   // stable
  return buildSong(name, raw, parts, trackText, settings);
}

// Writes a song back out as .mamx, in the 2006 layout (COLOR k / PART k pairs, the settings,
// TRACKTEXT, then EVENTS as tick deltas at TICUSEC 100). Only channel messages are kept --
// all the player reads. st = { partOff[], partOn[], colorMode, background, scopeWidth,
// noteHeight, tonic, hidden[], muted[], padStart, padEnd }. Hidden and muted parts are new tags (PARTHIDDEN 1 k,
// PARTMUTED 1 k), as are PADSTART 1 s and PADEND 1 s (left out while the end padding is automatic); the 2006 reader skips tags it doesn't know. Returns a string; chars above 255 become '?' (the file is read as latin1).
export function writeMamx(song, st) {
  const f = x => String(+(+x || 0).toFixed(6));
  const hsl = c => c ? `${f(c.h)} ${f(c.s)} ${f(c.l)}` : '0 0 0';
  const hex = v => (v & 0xff).toString(16).padStart(2, '0');
  const L = [];
  song.parts.forEach((p, i) => {
    L.push(`COLOR 7 ${i} ${hsl(st.partOff[i])} ${hsl(st.partOn[i])}`);
    L.push(`PART 3 ${p.track} ${p.channel} ${p.port || 0}`);
  });
  const bg = st.background || { h: 0, s: 0, l: 0 };
  L.push(`COLORMODE 1 ${st.colorMode === 'pitchClass' ? 1 : 0}`, `BACKGROUNDHSL 3 ${hsl(bg)}`,
         `WIDTH 1 ${f(st.scopeWidth)}`, `HEIGHT 1 ${f(st.noteHeight)}`, 'FORCECHANNELONE 1 0', 'TEMPO 1 0',
         `TONIC 1 ${st.tonic | 0}`, 'TICUSEC 1 100');
  song.parts.forEach((p, i) => {
    if (st.hidden && st.hidden[i]) L.push(`PARTHIDDEN 1 ${i}`);
    if (st.muted && st.muted[i]) L.push(`PARTMUTED 1 ${i}`);
  });
  if (st.padStart) L.push(`PADSTART 1 ${f(st.padStart)}`);
  if (st.padEnd != null) L.push(`PADEND 1 ${f(st.padEnd)}`);
  (song.trackText || []).forEach((t, track) => {
    const s = (t || '').replace(/\s+/g, '_');
    if (s) L.push(`TRACKTEXT 2 ${track} ${s}`);
  });
  L.push(`EVENTS ${song.events.length}`);
  let last = 0;
  for (const e of song.events) {
    const ticks = Math.max(last, Math.round(e.time * 1e4));
    const type = e.status & 0xf0, one = type === PROGRAM || type === CHAN_AT;
    L.push(`${ticks - last} ${one ? 3 : 4} ${e.part | 0} ${hex(e.status)} ${hex(e.d1)}` + (one ? '' : ` ${hex(e.d2)}`));
    last = ticks;
  }
  return (L.join('\n') + '\n').replace(/[^\x00-\xff]/g, '?');
}

export function loadSongFile(file, arrayBuffer) {
  const name = file.name.replace(/\.[^.]*$/, '');
  if (/\.mamx$/i.test(file.name)) return parseMamx(new TextDecoder('latin1').decode(arrayBuffer), name);
  return parseMidi(arrayBuffer, name);
}
