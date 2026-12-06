// app.js -- UI, playback clock, wiring.

import { loadSongFile, writeMamx } from './mamdata.js';
import { ColorScheme, rgbToHex, hexToRgb, rgbToHsl, hslToRgb } from './colors.js';
import { exportMp4, exportSupported } from './export.js';
import * as mam1985 from './renderers/mam1985.js';
import * as lines from './renderers/lines.js';
import * as balls from './renderers/balls.js';
import * as wedges from './renderers/wedges.js';
import * as yarn from './renderers/yarn.js';
import * as shapes from './renderers/shapes.js';
import * as v12 from './renderers/v12.js';
import * as wheel from './renderers/wheel.js';
import * as dyad from './renderers/dyad.js';
import * as compass from './renderers/compass.js';
import * as compbar from './renderers/compbar.js';
import * as lattice from './renderers/lattice.js';

const RENDERERS = [mam1985, wheel, dyad, yarn, shapes, v12, compass, compbar, lattice, lines, balls, wedges];   // the other displays get added here
const SAMPLE_RATE = 48000;        // everything (synth + user audio) is kept at 48 kHz
// The two built-in SoundFonts. "Piano only" is the default: about 0.5 MB against 32 MB, so a
// first visit can play almost at once. "Other SoundFont…" replaces the complete one.
const BANKS = {
  piano: { url: 'soundfonts/GeneralUser-GS-Piano.sf3', name: 'GeneralUser GS piano' },
  synth: { url: 'soundfonts/GeneralUser-GS.sf2', name: 'GeneralUser GS' },
};
const PITCH_NAMES = ['C', 'C♯/D♭', 'D', 'E♭', 'E', 'F', 'F♯/G♭', 'G', 'A♭', 'A', 'B♭', 'B'];

const $ = id => document.getElementById(id);
const el = {
  canvas: $('view'), stage: $('stage'), fileInput: $('fileInput'), songName: $('songName'),
  play: $('playBtn'), seek: $('seek'), timeNow: $('timeNow'), timeEnd: $('timeEnd'), status: $('status'),
  displayType: $('displayType'), scopeWidth: $('scopeWidth'), scopeWidthOut: $('scopeWidthOut'),
  noteHeight: $('noteHeight'), noteHeightOut: $('noteHeightOut'), lineWidth: $('lineWidth'), lineWidthOut: $('lineWidthOut'), tracking: $('tracking'), trackingOut: $('trackingOut'), nowLine: $('nowLine'), startLines: $('startLines'),
  colorMode: $('colorMode'), brightness: $('brightness'), brightnessOut: $('brightnessOut'), tonic: $('tonic'), invert: $('invert'), parts: $('parts'),
  sfStatus: $('sfStatus'), sfInput: $('sfInput'), audioInput: $('audioInput'), audioFileName: $('audioFileName'),
  audioOffset: $('audioOffset'),
  padStart: $('padStart'), padEnd: $('padEnd'),
  exportSize: $('exportSize'), exportFps: $('exportFps'),
  saveBtn: $('saveBtn'), saveAsk: $('saveAsk'), saveAskText: $('saveAskText'),
  workDlg: $('workDlg'), workText: $('workText'), workProgress: $('workProgress'),
  exportBtn: $('exportBtn'), cancelBtn: $('cancelBtn'), exportProgress: $('exportProgress'), exportStatus: $('exportStatus'),
};
// Chrome/Edge save through a real Save dialog and then warn about "edits"; explain that
$('exportSaveNote').hidden = !window.showSaveFilePicker;


// ---------------------------------------------------------------- remembered settings
// Display and export choices are kept in this browser's localStorage, so a reload or a later
// visit starts where you left off. Only explicit user changes are saved; values that come from a
// .mamx file apply to that song but are not remembered. Tonic and part colours are per piece:
// see "per-piece settings" below.
const PREFS_KEY = 'mamPlayer.prefs.v1';
const prefs = (() => { try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; } })();
// Writes only key k into what's stored, not this tab's whole copy: with two tabs open, a stale
// tab saving its position used to put back everything else it remembered (e.g. an old recording).
function setPref(k, v) {
  prefs[k] = v;
  try {
    const stored = JSON.parse(localStorage.getItem(PREFS_KEY)) || {};
    stored[k] = v; localStorage.setItem(PREFS_KEY, JSON.stringify(stored));
  } catch {}
}
const clampScope = s => Math.min(60, Math.max(1, s));   // the Duration visible slider's range
const prefScope = () => clampScope(prefs.scopeWidth ?? 10);

// The open song is kept too: its bytes and name (and, in Chrome/Edge, its file handle, so the
// Save dialog still starts in its folder) in IndexedDB, reopened on the next visit at the
// position you left it. localStorage is too small for a big .mamx; IndexedDB isn't.
function idbOp(mode, fn) {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('mamPlayer', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      const tx = r.result.transaction('kv', mode), req = fn(tx.objectStore('kv'));
      tx.oncomplete = () => { r.result.close(); resolve(req.result); };
      tx.onerror = tx.onabort = () => { r.result.close(); reject(tx.error); };
    };
  });
}
const idbGet = k => idbOp('readonly', st => st.get(k));
const idbPut = (k, v) => idbOp('readwrite', st => st.put(v, k));
const idbDel = k => idbOp('readwrite', st => st.delete(k));
async function rememberSong(name, bytes, handle) {
  try { await idbPut('song', { name, bytes, handle }); }
  catch { try { await idbPut('song', { name, bytes, handle: null }); } catch {} }   // handle not storable
}
function rememberPosition() {
  if (view.song) setPref('position', { song: view.song.name, t: playing ? nowTime() : songTime });
}
const prefNoteHeight = () => prefs.noteHeight ?? 1;

// ---------------------------------------------------------------- state
const colors = new ColorScheme();
const view = { song: null, colors, scopeWidth: prefScope(), noteHeight: prefNoteHeight(), lineWidth: prefs.lineWidth ?? 1, tracking: prefs.tracking ?? 0.5,
               showNowLine: prefs.showNowLine ?? true, startLines: prefs.startLines ?? 'none' };
let renderer = mam1985;
let songTime = 0;                 // the song time shown when not playing
let playing = null;               // { src, ctxStart, songStart }
let actx = null;
// Per part, saved with the piece like its colours: hidden parts are left out of every display
// (including the harmony ones); muted parts are left out of the rendered sound.
let partHidden = [], partMuted = [];
let shownSong = null;             // view.song minus hidden parts; rebuilt when they change
function visibleSong() {
  if (!view.song) return null;
  if (!shownSong) shownSong = partHidden.some(Boolean)
    ? { ...view.song, notes: view.song.notes.filter(n => !partHidden[n.part]) } : view.song;
  return shownSong;
}
let songFileName = '';            // name of the open file, as shown
let songKey = '';                 // file name + size: identifies a piece for its unsaved settings
let settingsDirty = false;        // tonic, part colours, hidden or muted parts changed since opened or saved
let songHandle = null;            // FileSystemFileHandle of the open song (Chrome/Edge), for the Save dialog
// Padding before the first note and after the last one, per piece; player and export both run
// from tStart() to tEnd(). padEnd null = automatic: half the Duration visible, so the last notes
// scroll all the way off, and it keeps following that slider until the user types a value.
let padStart = 0, padEnd = null;
const padEndNow = () => padEnd ?? view.scopeWidth / 2;
const tStart = () => view.song.firstNoteTime - padStart;
const tEnd = () => view.song.lastTime + padEndNow();
const clampT = t => Math.max(tStart(), Math.min(tEnd(), t));

const audio = {
  source: 'piano',                // 'piano' | 'synth' (complete SoundFont) | 'file'
  synth: null,                    // { left, right } for the current song
  synthPromise: null,
  synthSong: null,
  levels: new Map(),              // bank:generation -> promise of the full mix's peak, current song
  user: null,                     // { left, right, name }
  offsetSec: 0,
};

// ---------------------------------------------------------------- SoundFont worker
// Always fetch the worker fresh: Chrome kept serving a cached copy even after a hard reload, and
// an old worker that doesn't match this page leaves Play waiting forever. It's 3 KB.
const worker = new Worker(new URL(`./audio-worker.js?t=${Date.now()}`, import.meta.url), { type: 'module' });
const usesSoundFont = () => audio.source !== 'file';
// Per built-in SoundFont slot: loaded on first use, kept in the worker after that. gen counts
// replacements (Other SoundFont…), so renders from a replaced one aren't reused.
const bank = {
  piano: { name: BANKS.piano.name, gen: 0, ready: null, loaded: false, status: '' },
  synth: { name: BANKS.synth.name, gen: 0, ready: null, loaded: false, status: '' },
};
const bankWaiters = new Map();    // key -> { resolve, reject } for the SoundFont being loaded
// Render jobs by id. A newer request supersedes an older one: the worker stops the old one and
// its promise follows the newest instead, so whoever was waiting gets current audio.
const workerJobs = new Map();     // id -> { resolve, reject, onProgress }
let nextJobId = 1;
worker.onmessage = (e) => {
  const m = e.data, j = m.id ? workerJobs.get(m.id) : null;
  if (m.type === 'soundfontReady' || m.type === 'soundfontError') {
    const w = bankWaiters.get(m.key); bankWaiters.delete(m.key);
    if (w) m.type === 'soundfontReady' ? w.resolve() : w.reject(new Error(m.message));
  }
  else if (m.type === 'progress') { j && j.onProgress(m.fraction); }
  else if (m.type === 'done') { workerJobs.delete(m.id); j && j.resolve({ left: m.left, right: m.right, peak: m.peak }); }
  else if (m.type === 'cancelled') { workerJobs.delete(m.id); j && j.resolve(audio.synthPromise); }
  else if (m.type === 'error') {
    workerJobs.delete(m.id);
    if (j) j.reject(new Error(m.message)); else setBankStatus(audio.source, 'SoundFont error: ' + m.message);
  }
};
function setBankStatus(key, text) { if (bank[key]) bank[key].status = text; showBankStatus(); }
function showBankStatus() { el.sfStatus.textContent = usesSoundFont() ? bank[audio.source].status : ''; }

// hand a SoundFont's bytes to the worker under a slot; resolves once it is ready
function sendBank(key, buffer) {
  return new Promise((resolve, reject) => {
    bankWaiters.set(key, { resolve, reject });
    worker.postMessage({ type: 'soundfont', key, buffer }, [buffer]);
  });
}
// -> promise that resolves when the slot's SoundFont is in the worker (loading it if need be)
function loadBank(key) {
  const b = bank[key];
  if (b.ready) return b.ready;
  const label = `Loading ${b.name}…`;
  setBankStatus(key, label);
  b.ready = (async () => {
    const r = await fetch(BANKS[key].url);
    if (!r.ok) throw new Error(r.status + ' ' + r.statusText);
    const total = +r.headers.get('content-length') || 0;
    const reader = r.body.getReader();
    const chunks = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); got += value.length;
      if (total) setBankStatus(key, `${label} ${Math.round(100 * got / total)}%`);
    }
    const buf = new Uint8Array(got); let o = 0;
    for (const c of chunks) { buf.set(c, o); o += c.length; }
    await sendBank(key, buf.buffer);
    b.loaded = true; setBankStatus(key, `${b.name} loaded`);
  })();
  b.ready.catch(e => {
    b.ready = null;
    setBankStatus(key, `Could not load ${b.name} (${e.message}).` + (key === 'synth' ? ' Choose one with "Other SoundFont…".' : ''));
  });
  return b.ready;
}
const bankLoaded = key => bank[key].loaded;

el.sfInput.onchange = async () => {
  const f = el.sfInput.files[0]; if (!f) return;
  el.sfInput.value = '';
  const b = bank.synth;
  b.name = f.name; b.gen++; b.loaded = false;
  audio.synth = null; audio.synthSong = null; audio.synthPromise = null;
  setBankStatus('synth', 'Loading ' + f.name + '…');
  b.ready = f.arrayBuffer().then(buf => sendBank('synth', buf)).then(() => { b.loaded = true; setBankStatus('synth', `${f.name} loaded`); });
  b.ready.catch(e => { b.ready = null; setBankStatus('synth', `Could not load ${f.name}: ${e.message}`); });
  selectAudioSource('synth');
};

// The events the SoundFont plays. Muted parts (partMuted[]) lose their note-ons; everything else
// on their channels still plays. Piano only: every channel stays on the piano (program changes
// and bank selects dropped) and the percussion channel is silent -- drum notes on a piano are
// just noise.
function synthEvents(song, key, muted) {
  const piano = key === 'piano';
  return song.events.filter(e => {
    const type = e.status & 0xf0, noteOn = type === 0x90 && e.d2 > 0;
    if (noteOn && muted[e.part]) return false;
    if (!piano) return true;
    if (type === 0xc0 || (type === 0xb0 && (e.d1 === 0 || e.d1 === 32))) return false;
    return !(noteOn && (e.status & 0x0f) === 9);
  });
}
function startRender(song, key, muted, opts, label) {
  const ev = synthEvents(song, key, muted);
  const times = new Float64Array(ev.length), status = new Uint8Array(ev.length),
        d1 = new Uint8Array(ev.length), d2 = new Uint8Array(ev.length);
  ev.forEach((e, i) => { times[i] = e.time; status[i] = e.status; d1[i] = e.d1; d2[i] = e.d2; });
  const duration = song.lastTime + 3;   // release + reverb tail
  const id = nextJobId++;
  return new Promise((resolve, reject) => {
    workerJobs.set(id, { resolve, reject, onProgress: f => { setStatus(`${label} ${Math.round(f * 100)}%`); showWorkProgress(label, f); } });
    worker.postMessage({ type: 'render', id, bank: key, times, status, d1, d2, duration, sampleRate: SAMPLE_RATE, ...opts },
                       [times.buffer, status.buffer, d1.buffer, d2.buffer]);
  });
}
// Renders the song with the current SoundFont and mutes. The level always comes from the full
// mix (all parts sounding), so muting a part leaves the others exactly as loud as before; with
// parts muted and the full mix not yet rendered, it is rendered first just to measure its peak.
function renderSynth(song) {
  const key = audio.source, gen = bank[key].gen, muted = partMuted.map(Boolean);
  const renderKey = `${key}:${gen}:${muted.join()}`, levelKey = `${key}:${gen}`;
  if (audio.synthSong === song && audio.synthKey === renderKey && audio.synthPromise) return audio.synthPromise;
  audio.synthSong = song; audio.synthKey = renderKey; audio.synth = null;
  const current = () => audio.synthSong === song && audio.synthKey === renderKey;
  const anyMuted = muted.some(Boolean);
  audio.synthPromise = (async () => {
    await loadBank(key);
    let refPeak = 0;
    if (anyMuted) {
      let level = audio.levels.get(levelKey);
      if (!level) {
        level = startRender(song, key, [], { keep: true, levelOnly: true }, 'Measuring the full mix…').then(r => r.peak);
        audio.levels.set(levelKey, level);
        level.catch(() => audio.levels.delete(levelKey));
      }
      refPeak = await level;
      if (!current()) return audio.synthPromise;          // superseded while measuring
    }
    const r = await startRender(song, key, muted, { refPeak }, 'Rendering sound…');
    if (!anyMuted && r.peak !== undefined && !audio.levels.has(levelKey)) audio.levels.set(levelKey, Promise.resolve(r.peak));
    return r;
  })().then(r => {
    if (current()) { audio.synth = r; setStatus(''); }
    return r;
  }, e => { setStatus('Sound rendering failed: ' + e.message); if (current()) audio.synthPromise = null; throw e; });
  return audio.synthPromise;
}
function maybeStartSynth() { if (view.song && usesSoundFont()) renderSynth(view.song).catch(() => {}); }

// "Working…" dialog while the user waits for sound (after a mute, or Play before the sound is
// ready). Modal, so nothing else can be clicked meanwhile; it closes when the newest wait ends.
// Export has its own progress and doesn't use it.
let workWait = null;
function showWorking(promise) {
  workWait = promise;
  if (!el.workDlg.open) {
    el.workText.textContent = 'Working… preparing the sound';
    el.workProgress.removeAttribute('value');          // indeterminate until progress arrives
    el.workDlg.showModal();
  }
  const done = () => { if (workWait === promise) { workWait = null; el.workDlg.close(); } };
  promise.then(done, done);
}
function showWorkProgress(label, f) {
  if (!el.workDlg.open) return;
  el.workText.textContent = 'Working… ' + label.replace(/…$/, '').replace(/^./, c => c.toLowerCase());
  el.workProgress.value = f;
}
el.workDlg.oncancel = e => e.preventDefault();       // Esc doesn't dismiss it

// the PCM to use for playback and export, or null if not ready
async function currentAudio() {
  if (audio.source === 'file') return audio.user ? { ...audio.user, offset: audio.offsetSec } : null;
  if (!bankLoaded(audio.source)) setStatus('Waiting for the SoundFont…');
  const r = await renderSynth(view.song);
  return r ? { ...r, offset: 0 } : null;
}

// ---------------------------------------------------------------- user audio
// The chosen audio file is remembered by name, offset and (Chrome/Edge) file handle -- not its
// contents. On the next visit the handle reopens it: automatically if the browser still grants
// read access, otherwise with one click on a "Reopen" button (pages can't read files unprompted).
// Safari/Firefox keep no handle, so they just show the name to choose again.
async function openAudioFile(f, handle = null, restoring = false) {
  el.audioFileName.textContent = 'Decoding ' + f.name + '…';
  try {
    const buf = await f.arrayBuffer();
    const off = new OfflineAudioContext(2, 1, SAMPLE_RATE);   // decodes and resamples to 48 kHz
    const ab = await off.decodeAudioData(buf);
    const left = ab.getChannelData(0);
    const right = ab.numberOfChannels > 1 ? ab.getChannelData(1) : left;
    audio.user = { left, right, name: f.name };
    el.audioFileName.textContent = `${f.name} (${fmt(ab.duration)})`;
    if (!restoring) {
      setPref('audioFile', f.name); setPref('audioFor', songKey);   // '' if no piece is open yet
      idbPut('audioHandle', handle).catch(() => idbPut('audioHandle', null).catch(() => {}));
      selectAudioSource('file');
    }
  } catch (e) {
    el.audioFileName.textContent = 'Could not decode ' + f.name + ': ' + e.message;
  }
}
el.audioInput.onchange = () => el.audioInput.files[0] && openAudioFile(el.audioInput.files[0]);
el.audioInput.parentElement.addEventListener('click', async e => {
  if (!window.showOpenFilePicker) return;      // Safari, Firefox: plain file input
  e.preventDefault();
  try {
    const [h] = await window.showOpenFilePicker({ id: 'mam-audio',
      types: [{ description: 'Audio', accept: { 'audio/*': ['.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.aif', '.aiff'] } }] });
    openAudioFile(await h.getFile(), h);
  } catch (err) { if (err.name !== 'AbortError') setStatus('Could not open: ' + err.message); }
});
// A remembered handle still waiting for read permission (set by restoreAudioFile). Play uses it
// too: Play is a click, so it can ask for permission itself instead of failing silently.
let pendingAudioHandle = null;
async function reopenPendingAudio() {
  const h = pendingAudioHandle;
  if (await h.requestPermission({ mode: 'read' }) !== 'granted') return false;
  pendingAudioHandle = null;
  await openAudioFile(await h.getFile(), h, true);
  return !!audio.user;
}
async function restoreAudioFile() {
  const name = prefs.audioFile;
  if (!name) return;
  let h = null;
  try { h = await idbGet('audioHandle'); } catch {}
  if (!h || !h.queryPermission) { el.audioFileName.textContent = `Last used: ${name} — choose it again`; return; }
  try {
    if (await h.queryPermission({ mode: 'read' }) === 'granted') { await openAudioFile(await h.getFile(), h, true); return; }
  } catch {}
  pendingAudioHandle = h;
  el.audioFileName.textContent = '';
  const b = document.createElement('button');
  b.className = 'btn small'; b.textContent = `Reopen ${name}`;
  b.onclick = async () => {
    try { await reopenPendingAudio(); }
    catch (e) { el.audioFileName.textContent = `Could not reopen ${name}: ${e.message}`; }
  };
  el.audioFileName.append(b);
}

// Called from play() before anything else is awaited, so the click's user activation is still
// available for the permission prompt. Returns false (after saying why) if there's no audio.
async function ensureUserAudio() {
  if (audio.user) return true;
  await audioRestored;                       // an automatic reopen may still be decoding
  if (audio.user) return true;
  const name = prefs.audioFile;
  if (pendingAudioHandle) {
    try { if (await reopenPendingAudio()) return true; } catch {}
    if (!pendingAudioHandle) { alert(el.audioFileName.textContent); return false; }   // read but didn't decode
    alert(`To play ${name}, the browser needs your permission to read it again.\n\n` +
          `Press Play and choose "Allow" (or use the Reopen button in the Sound panel), ` +
          `or choose the file again.`);
    return false;
  }
  alert(name ? `${name} has to be chosen again (Sound panel) — this browser can't reopen files by itself.`
             : 'Choose an audio file first (Sound panel), or switch the sound source to a SoundFont.');
  return false;
}
// A recording belongs to one piece (prefs.audioFor), so opening a different piece drops it (and its offset), and
// if it was the sound source, switches to Piano only: otherwise the new piece would be drawn
// while the old recording plays. A SoundFont choice is kept. Called with the piece already
// parsed, so a file that fails to open leaves the old recording in place.
function forgetUserAudio() {
  audio.user = null; pendingAudioHandle = null;
  el.audioFileName.textContent = '';
  setPref('audioFile', null); setPref('audioFor', null); idbPut('audioHandle', null).catch(() => {});
  el.audioOffset.value = 0; audio.offsetSec = 0; setPref('audioOffsetMs', 0);
  if (audio.source === 'file') {
    // not selectAudioSource: that would start rendering the old piece; openFile renders the new one
    document.querySelector('input[name=audioSrc][value=piano]').checked = true;
    audio.source = 'piano'; setPref('audioSource', 'piano');
    loadBank('piano').catch(() => {}); showBankStatus();
  }
}
function selectAudioSource(s) {
  document.querySelector(`input[name=audioSrc][value=${s}]`).checked = true;
  setAudioSource(s);
}
document.querySelectorAll('input[name=audioSrc]').forEach(r => r.onchange = () => setAudioSource(r.value));
function setAudioSource(s) {
  stop(); audio.source = s; setPref('audioSource', s);
  if (usesSoundFont()) loadBank(s).catch(() => {});
  showBankStatus(); syncControls(); maybeStartSynth();
}
el.audioOffset.oninput = () => {
  audio.offsetSec = (+el.audioOffset.value || 0) / 1000; setPref('audioOffsetMs', +el.audioOffset.value || 0);
  if (playing) { const t = nowTime(); stop(); songTime = t; play(); }
};
if (prefs.audioOffsetMs) { el.audioOffset.value = prefs.audioOffsetMs; audio.offsetSec = prefs.audioOffsetMs / 1000; }
if (['piano', 'synth', 'file'].includes(prefs.audioSource)) {
  audio.source = prefs.audioSource; document.querySelector(`input[name=audioSrc][value=${audio.source}]`).checked = true;
}

// ---------------------------------------------------------------- loading songs
async function openFile(file, handle = null, restoring = false) {
  try {
    stop();
    const buf = await file.arrayBuffer();
    const song = loadSongFile(file, buf);
    if (!song.notes.length) throw new Error('No notes found');
    if (!restoring) rememberSong(file.name, buf, handle);
    const key = `${file.name}:${buf.byteLength}`;
    if (prefs.audioFor === '' && !restoring) setPref('audioFor', key);   // chosen before any piece: it's for this one
    else if (prefs.audioFor !== key) forgetUserAudio();                  // includes old prefs with no audioFor
    view.song = song; songHandle = handle;
    partHidden = (song.settings.hidden || []).slice(); partMuted = (song.settings.muted || []).slice(); shownSong = null;
    audio.levels = new Map();
    songFileName = file.name; songKey = `${file.name}:${buf.byteLength}`;
    colors.mode = prefs.colorMode ?? 'part'; colors.tonic = 0; colors.background = { h: 0, s: 0, l: 0 };
    view.scopeWidth = prefScope(); view.noteHeight = prefNoteHeight();
    const st = song.settings;
    colors.applyMamxSettings(st, song.parts);
    padStart = Math.max(0, st.padStart || 0); padEnd = st.padEnd != null ? Math.max(0, st.padEnd) : null;
    if (st.scopeWidth) view.scopeWidth = clampScope(st.scopeWidth);
    if (st.noteHeight) view.noteHeight = Math.min(4, Math.max(1, st.noteHeight));
    // the safety net: settings changed but never saved for this piece come back
    const pend = await idbGet('pending:' + songKey).catch(() => null);
    settingsDirty = !!pend;
    if (pend) {
      colors.tonic = pend.tonic;
      if (pend.hidden) partHidden = pend.hidden.slice();
      if (pend.muted) partMuted = pend.muted.slice();
      if ('padStart' in pend) { padStart = pend.padStart; padEnd = pend.padEnd; }
      pend.partOff.forEach((c, i) => { if (c && i < colors.partOff.length) { colors.partOff[i] = c; colors.partOn[i] = pend.partOn[i]; } });
      colors.cache();
    }
    songTime = tStart();                  // as in the original: now line at the first note (less any padding)
    const pos = prefs.position;
    if (restoring && pos && pos.song === song.name) songTime = clampT(pos.t);
    showSongName();
    el.play.disabled = false; el.seek.disabled = false; el.saveBtn.disabled = false; el.exportBtn.disabled = !exportSupported();
    buildPartsPanel(); syncControls();
    audio.synth = null; audio.synthSong = null; audio.synthPromise = null;
    maybeStartSynth();
  } catch (e) {
    setStatus(`Could not open ${file.name}: ${e.message}`);
  }
}
function showSongName() {
  const s = view.song;
  el.songName.textContent = `${songFileName}  —  ${s.notes.length} notes, ${fmt(s.lastTime)}` +
    (settingsDirty ? '  —  settings not saved' : '');
}

// ---------------------------------------------------------------- per-piece settings
// Tonic, part colours and which parts are hidden or muted belong to a piece. Changing them marks it unsaved; Save .mamx writes the
// piece with its settings; opening another piece first asks. Until saved, the changes are also
// kept in IndexedDB under the piece's key (the safety net for a closed tab).
let pendingTimer = 0;
function markDirty() {
  if (!view.song) return;
  settingsDirty = true; showSongName();
  clearTimeout(pendingTimer);
  const key = songKey, rec = { tonic: colors.tonic, partOff: colors.partOff.slice(), partOn: colors.partOn.slice(),
                              hidden: partHidden.map(Boolean), muted: partMuted.map(Boolean), padStart, padEnd };
  pendingTimer = setTimeout(() => idbPut('pending:' + key, rec).catch(() => {}), 300);
}
function forgetPending(key) { clearTimeout(pendingTimer); return idbDel('pending:' + key).catch(() => {}); }
window.addEventListener('beforeunload', e => { if (settingsDirty) { e.preventDefault(); e.returnValue = ''; } });

// -> 'save' | 'discard' | 'cancel'
function askSave(nextName) {
  return new Promise(resolve => {
    el.saveAskText.textContent = `Save the settings you changed for ${songFileName} (tonic, part colors, hidden and muted parts, padding) as a .mamx file before opening ${nextName}?`;
    el.saveAsk.querySelectorAll('button').forEach(b => { b.onclick = () => { el.saveAsk.close(); resolve(b.value); }; });
    el.saveAsk.oncancel = () => resolve('cancel');
    el.saveAsk.showModal();
  });
}
// Writes the open piece and its settings as .mamx. Chrome/Edge: overwrites the .mamx it was
// opened from (asking permission once), otherwise a Save dialog starting in its folder; Safari,
// Firefox: a download. Afterwards the open piece *is* that .mamx. Returns false if cancelled.
async function saveMamx() {
  const song = view.song;
  if (!song) return false;
  const text = writeMamx(song, { partOff: colors.partOff, partOn: colors.partOn, colorMode: colors.mode,
    background: colors.background, scopeWidth: view.scopeWidth, noteHeight: view.noteHeight, tonic: colors.tonic,
    hidden: partHidden, muted: partMuted, padStart, padEnd });
  const bytes = Uint8Array.from(text, ch => ch.charCodeAt(0));
  const suggestedName = song.name + '.mamx';
  let name = suggestedName, where;
  try {
    if (window.showSaveFilePicker) {
      let h = songHandle && /\.mamx$/i.test(songHandle.name) ? songHandle : null;
      if (h && h.requestPermission && await h.requestPermission({ mode: 'readwrite' }) !== 'granted') h = null;
      if (!h) {
        try {
          h = await window.showSaveFilePicker({ suggestedName, ...(songHandle ? { startIn: songHandle } : {}),
            types: [{ description: 'MAM file', accept: { 'application/octet-stream': ['.mamx'] } }] });
        } catch (e) { if (e.name === 'AbortError') return false; throw e; }
      }
      const w = await h.createWritable(); await w.write(bytes); await w.close();
      songHandle = h; name = h.name; where = `Saved ${name}`;
    } else {
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
      const link = document.createElement('a');
      link.href = url; link.download = suggestedName;
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      where = `Downloaded ${suggestedName}`;
    }
  } catch (e) { setStatus('Could not save: ' + e.message); return false; }
  await forgetPending(songKey);
  songFileName = name; songKey = `${name}:${bytes.length}`; settingsDirty = false;
  rememberSong(name, bytes.buffer, songHandle);
  showSongName(); setStatus(where + '.');
  return true;
}
el.saveBtn.onclick = () => saveMamx();

// Open another piece, asking first if the current one has unsaved settings.
async function requestOpen(file, handle = null) {
  if (view.song && settingsDirty) {
    const choice = await askSave(file.name);
    if (choice === 'cancel') return;
    if (choice === 'save' && !await saveMamx()) return;
    if (choice === 'discard') { await forgetPending(songKey); settingsDirty = false; }
  }
  openFile(file, handle);
}
el.fileInput.onchange = () => { const f = el.fileInput.files[0]; el.fileInput.value = ''; if (f) requestOpen(f); };
el.fileInput.parentElement.addEventListener('click', async e => {
  if (!window.showOpenFilePicker) return;      // Safari, Firefox: plain file input
  e.preventDefault();
  try {
    const [h] = await window.showOpenFilePicker({
      id: 'mam-open',
      types: [{ description: 'MIDI or MAM file', accept: { 'audio/midi': ['.mid', '.midi', '.kar', '.rmi'], 'application/octet-stream': ['.mamx'] } }],
    });
    requestOpen(await h.getFile(), h);
  } catch (err) { if (err.name !== 'AbortError') setStatus('Could not open: ' + err.message); }
});
document.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('dragover'); });
document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dragover'); });
document.addEventListener('drop', e => {
  e.preventDefault(); document.body.classList.remove('dragover');
  const f = e.dataTransfer.files[0]; if (!f) return;
  const item = e.dataTransfer.items[0];
  const handleP = item && item.getAsFileSystemHandle ? item.getAsFileSystemHandle().catch(() => null) : Promise.resolve(null);
  if (/\.(mid|midi|kar|rmi|mamx)$/i.test(f.name)) handleP.then(h => requestOpen(f, h));
  else if (/\.(sf2|sf3|dls)$/i.test(f.name)) { const dt = new DataTransfer(); dt.items.add(f); el.sfInput.files = dt.files; el.sfInput.onchange(); }
  else handleP.then(h => openAudioFile(f, h));
});

// ---------------------------------------------------------------- controls
RENDERERS.forEach((r, i) => el.displayType.add(new Option(r.name, i)));
el.displayType.onchange = () => { renderer = RENDERERS[+el.displayType.value]; setPref('displayType', renderer.name); syncControls(); };
{ const i = RENDERERS.findIndex(r => r.name === prefs.displayType); if (i >= 0) { renderer = RENDERERS[i]; el.displayType.value = i; } }
if (prefs.colorMode) colors.mode = prefs.colorMode;
if (prefs.inverted) { colors.inverted = true; colors.cache(); }
if (prefs.brightness) colors.setBrightness(prefs.brightness);
for (const k of ['exportSize', 'exportFps']) {
  if (prefs[k] && [...el[k].options].some(o => o.value === prefs[k])) el[k].value = prefs[k];
  el[k].addEventListener('change', () => setPref(k, el[k].value));
}
PITCH_NAMES.forEach((n, i) => el.tonic.add(new Option(n, i)));
// which panel sections are open, by their title
document.querySelectorAll('.panel details').forEach(d => {
  const k = d.querySelector('summary').textContent.trim(), open = (prefs.panelsOpen || {})[k];
  if (open !== undefined) d.open = open;
  d.addEventListener('toggle', () => setPref('panelsOpen', { ...(prefs.panelsOpen || {}), [k]: d.open }));
});

function syncControls() {
  el.scopeWidth.value = view.scopeWidth; el.scopeWidthOut.textContent = view.scopeWidth.toFixed(1) + ' s';
  el.noteHeight.value = view.noteHeight; el.noteHeightOut.textContent = view.noteHeight.toFixed(2);
  el.lineWidth.value = view.lineWidth; el.lineWidthOut.textContent = '×' + view.lineWidth.toFixed(2);
  el.tracking.value = view.tracking; el.trackingOut.textContent = view.tracking.toFixed(2);
  el.brightness.value = colors.brightness; el.brightnessOut.textContent = colors.brightness.toFixed(2);
  // grey out every control that can't change the picture (renderers declare `uses`; a value is
  // true, a function of the view, or 'pitchClass' = only when colouring by pitch class)
  const uses = renderer.uses || {};
  const applies = k => { const u = uses[k]; return typeof u === 'function' ? !!u(view)
    : u === 'pitchClass' ? colors.mode === 'pitchClass' : !!u; };
  const grey = (input, on) => { input.disabled = !on; input.closest('label').classList.toggle('disabled', !on); };
  for (const [k, u] of [['scopeWidth', 'duration'], ['noteHeight', 'noteHeight'], ['lineWidth', 'lineWidth'], ['tracking', 'tracking'],
                        ['nowLine', 'nowLine'], ['startLines', 'startLines'], ['colorMode', 'colorBy'], ['brightness', 'brightness'], ['tonic', 'tonic']])
    grey(el[k], applies(u));
  // part colours show only when this display colours notes by part
  const partColors = applies('colorBy') && colors.mode === 'part';
  el.parts.classList.toggle('disabled', !partColors);
  el.parts.querySelectorAll('input[type=color]').forEach(c => { c.disabled = !partColors; });
  grey(el.audioOffset, audio.source === 'file');   // the offset only shifts a user's audio file
  // muting re-renders the SoundFont sound; it can't touch a user's audio file
  el.parts.querySelectorAll('.icon-btn.snd').forEach(b => { b.disabled = !usesSoundFont(); });
  el.nowLine.checked = view.showNowLine;
  el.startLines.value = view.startLines;
  el.colorMode.value = colors.mode; el.tonic.value = colors.tonic; el.invert.checked = colors.inverted;
  showRange();
}
// the padding fields and the end time; the automatic end padding follows Duration visible
function showRange() {
  if (document.activeElement !== el.padStart) el.padStart.value = +padStart.toFixed(2);
  if (document.activeElement !== el.padEnd) el.padEnd.value = +padEndNow().toFixed(2);
  if (!view.song) return;
  showTime(el.timeEnd, tEnd() - tStart());
  if (!playing) songTime = clampT(songTime);
}
el.padStart.onchange = () => {
  padStart = Math.max(0, +el.padStart.value || 0); el.padStart.blur(); markDirty(); syncControls();
};
el.padEnd.onchange = () => {
  padEnd = el.padEnd.value.trim() === '' ? null : Math.max(0, +el.padEnd.value || 0);   // empty = automatic again
  el.padEnd.blur(); markDirty(); syncControls();
};
el.scopeWidth.oninput = () => { view.scopeWidth = +el.scopeWidth.value; setPref('scopeWidth', view.scopeWidth); syncControls(); };
el.noteHeight.oninput = () => { view.noteHeight = +el.noteHeight.value; setPref('noteHeight', view.noteHeight); syncControls(); };
el.lineWidth.oninput = () => { view.lineWidth = +el.lineWidth.value; setPref('lineWidth', view.lineWidth); syncControls(); };
el.tracking.oninput = () => { view.tracking = +el.tracking.value; setPref('tracking', view.tracking); syncControls(); };
el.nowLine.onchange = () => { view.showNowLine = el.nowLine.checked; setPref('showNowLine', view.showNowLine); };
el.startLines.onchange = () => { view.startLines = el.startLines.value; setPref('startLines', view.startLines); };
el.colorMode.onchange = () => { colors.mode = el.colorMode.value; setPref('colorMode', colors.mode); syncControls(); };
el.brightness.oninput = () => { colors.setBrightness(+el.brightness.value); setPref('brightness', colors.brightness); syncControls(); };
el.tonic.onchange = () => { colors.tonic = +el.tonic.value; markDirty(); };
el.invert.onchange = () => { colors.inverted = el.invert.checked; setPref('inverted', colors.inverted); colors.cache(); buildPartsPanel(); syncControls(); };

const svg = body => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICON = {
  eye: svg('<path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: svg('<path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/><line x1="3" y1="21" x2="21" y2="3"/>'),
  sound: svg('<path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>'),
  muted: svg('<path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="m16 9 6 6M22 9l-6 6"/>'),
};
function iconButton(cls, onclick) {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'icon-btn ' + cls; b.onclick = onclick;
  return b;
}
function buildPartsPanel() {
  const song = view.song;
  el.parts.textContent = '';
  if (!song) return;
  song.parts.forEach((p, i) => {
    if (!p.noteCount) return;
    const row = document.createElement('div'); row.className = 'part';
    const pick = document.createElement('input'); pick.type = 'color';
    pick.value = rgbToHex(hslToRgb(colors.partOff[i]));
    pick.title = 'Color of this part when not sounding (the sounding color is a brighter version)';
    pick.oninput = () => { colors.setPartOff(i, rgbToHsl(hexToRgb(pick.value))); markDirty(); };
    const nm = document.createElement('span'); nm.className = 'pname';
    nm.textContent = (p.name || '').replace(/_/g, ' ') || `Track ${p.track}, channel ${p.channel + 1}`;
    nm.title = nm.textContent;
    const ct = document.createElement('span'); ct.className = 'pcount'; ct.textContent = p.noteCount;
    const eye = iconButton('eye', () => {
      partHidden[i] = !partHidden[i]; shownSong = null; buildPartsPanel(); syncControls(); markDirty();
    });
    eye.innerHTML = partHidden[i] ? ICON.eyeOff : ICON.eye;
    eye.title = partHidden[i] ? 'Hidden: click to show this part' : 'Shown: click to hide this part';
    const snd = iconButton('snd', () => {
      partMuted[i] = !partMuted[i]; buildPartsPanel(); syncControls(); markDirty();
      const t = playing ? nowTime() : null;
      if (t !== null) { stop(); songTime = t; }
      maybeStartSynth();
      if (view.song && usesSoundFont()) showWorking(renderSynth(view.song));
      if (t !== null) play();                         // resumes once the new sound is rendered
    });
    snd.innerHTML = partMuted[i] ? ICON.muted : ICON.sound;
    snd.title = partMuted[i] ? 'Muted: click to hear this part' : 'Sounding: click to mute this part';
    row.classList.toggle('hidden-part', !!partHidden[i]);
    row.append(eye, snd, pick, nm, ct); el.parts.append(row);
  });
}

// ---------------------------------------------------------------- playback
function ensureContext() {
  if (!actx) actx = new AudioContext({ latencyHint: 'playback' });
  return actx;
}
function nowTime() {
  if (!playing) return songTime;
  const ctx = actx;
  const lat = ctx.outputLatency || ctx.baseLatency || 0;
  return playing.songStart + Math.max(0, ctx.currentTime - lat - playing.ctxStart);
}
async function play() {
  if (!view.song || playing) return;
  if (audio.source === 'file' && !await ensureUserAudio()) return;
  const ctx = ensureContext();
  await ctx.resume();
  let wait = null;
  if (usesSoundFont() && !audio.synth) {
    setStatus(bankLoaded(audio.source) ? 'Preparing sound…' : 'Waiting for the SoundFont…');   // progress replaces this
    wait = currentAudio(); showWorking(wait);
  }
  const a = await (wait || currentAudio());
  if (!a) return;
  if (playing) return;
  if (songTime >= tEnd() - 0.05) songTime = tStart();   // at the end: play from the start
  const buf = ctx.createBuffer(2, a.left.length, SAMPLE_RATE);
  buf.copyToChannel(a.left, 0); buf.copyToChannel(a.right, 1);
  const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
  const when = ctx.currentTime + 0.06;
  const pos = songTime + a.offset;                   // position in the audio buffer
  if (pos >= 0) src.start(when, pos); else src.start(when - pos, 0);
  playing = { src, ctxStart: when, songStart: songTime };
  el.play.textContent = 'Pause';
}
function stop() {
  if (!playing) return;
  songTime = nowTime();
  try { playing.src.stop(); } catch {}
  playing = null;
  el.play.textContent = 'Play';
}
function toggle() { playing ? stop() : play(); }
function seekTo(t) {
  if (!view.song) return;
  const was = !!playing; stop();
  songTime = clampT(t);
  if (was) play();
}
el.play.onclick = toggle;
el.seek.oninput = () => view.song && seekTo(tStart() + +el.seek.value / 1000 * (tEnd() - tStart()));

// ---------------------------------------------------------------- mouse: drag to scroll (no keyboard
// shortcuts or wheel zoom, by choice -- the on-screen controls do it)
let drag = null;
el.canvas.addEventListener('pointerdown', e => {
  if (!view.song) return;
  drag = { x: e.clientX, t: playing ? nowTime() : songTime, wasPlaying: !!playing };
  stop(); el.canvas.setPointerCapture(e.pointerId); el.canvas.classList.add('dragging');
});
el.canvas.addEventListener('pointermove', e => {
  if (!drag) return;
  const w = el.canvas.getBoundingClientRect().width;
  songTime = clampT(drag.t - (e.clientX - drag.x) / w * view.scopeWidth);
});
el.canvas.addEventListener('pointerup', () => {
  if (!drag) return;
  el.canvas.classList.remove('dragging');
  const was = drag.wasPlaying; drag = null; if (was) play();
});

// ---------------------------------------------------------------- drawing loop
function sizeCanvas() {
  const r = el.stage.getBoundingClientRect();
  let w = r.width, h = w * 9 / 16;                   // always show the video's 16:9 frame
  if (h > r.height) { h = r.height; w = h * 16 / 9; }
  const dpr = window.devicePixelRatio || 1;
  el.canvas.style.width = w + 'px'; el.canvas.style.height = h + 'px';
  const W = Math.round(w * dpr), H = Math.round(h * dpr);
  if (el.canvas.width !== W || el.canvas.height !== H) { el.canvas.width = W; el.canvas.height = H; }
}
new ResizeObserver(sizeCanvas).observe(el.stage);
const ctx2d = el.canvas.getContext('2d', { alpha: false });
function frame() {
  let t = nowTime();
  if (playing && view.song && t >= tEnd()) { stop(); songTime = t = tEnd(); }
  ctx2d.save(); renderer.draw(ctx2d, el.canvas.width, el.canvas.height, { ...view, song: visibleSong() }, t); ctx2d.restore();   // no state leaks between displays
  if (view.song) {
    showTime(el.timeNow, t - tStart());   // time in the video: 0 at the start of the padding
    if (document.activeElement !== el.seek) el.seek.value = Math.round(1000 * Math.min(1, (t - tStart()) / (tEnd() - tStart())));
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------- export
let exportAbort = null;
el.exportBtn.onclick = async () => {
  if (!view.song) return;
  stop();
  const [W, H] = el.exportSize.value.split('x').map(Number);
  const fps = +el.exportFps.value;
  const start = tStart(), end = tEnd();   // the same span the player runs over
  const suggestedName = `${view.song.name}.mp4`;
  let fileHandle = null;
  if (window.showSaveFilePicker) {            // Chrome, Edge: real Save dialog
    try {
      fileHandle = await window.showSaveFilePicker({
        suggestedName, startIn: songHandle || 'videos',
        types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }],
      });
    } catch (e) {
      if (e.name === 'AbortError') return;   // user cancelled the dialog
      fileHandle = null;                      // otherwise fall back to a download
    }
  }
  el.exportBtn.disabled = true; el.cancelBtn.hidden = false; el.exportProgress.hidden = false;
  el.exportProgress.value = 0;
  exportAbort = new AbortController();
  try {
    el.exportStatus.textContent = 'Preparing sound…';
    const a = await currentAudio();
    if (!a) throw new Error(audio.source === 'file' ? 'Choose an audio file first.' : 'The SoundFont is not ready yet.');
    // freeze the view settings for the whole render
    const v = { ...view, colors, song: visibleSong() };
    const r = renderer;
    const t0 = performance.now();
    const res = await exportMp4({
      width: W, height: H, fps, start, end,
      draw: (ctx, w, h, t) => { ctx.save(); r.draw(ctx, w, h, v, t); ctx.restore(); },
      audio: { left: a.left, right: a.right, sampleRate: SAMPLE_RATE, offset: a.offset },
      signal: exportAbort.signal,
      onProgress: (f, label) => { el.exportProgress.value = f; el.exportStatus.textContent = `Encoding… ${Math.round(f * 100)}% (${label})`; },
    });
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    let where;
    if (fileHandle) {
      const w = await fileHandle.createWritable();
      await w.write(res.blob); await w.close();
      where = `Saved as ${fileHandle.name}`;
    } else {
      // Safari, Firefox: a download; the browser's own setting decides whether it asks where
      const url = URL.createObjectURL(res.blob);
      const link = document.createElement('a');
      link.href = url; link.download = suggestedName;
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      where = `Downloaded as ${suggestedName}`;
    }
    el.exportStatus.textContent = `${where}. Took ${secs} s: ${(res.blob.size / 1e6).toFixed(1)} MB, ${res.videoCodec}${res.audioCodec ? ' + ' + res.audioCodec : ''}.`;
    window.__lastExport = res;   // for automated testing
  } catch (e) {
    el.exportStatus.textContent = e.name === 'AbortError' ? 'Cancelled.' : 'Export failed: ' + e.message;
  } finally {
    el.exportBtn.disabled = false; el.cancelBtn.hidden = true; el.exportProgress.hidden = true; exportAbort = null;
  }
};
el.cancelBtn.onclick = () => exportAbort && exportAbort.abort();
if (!exportSupported()) el.exportStatus.textContent = 'This browser cannot export video (needs WebCodecs: current Chrome, Edge, Safari or Firefox).';

// ---------------------------------------------------------------- util
// Seconds on top (time in the video, as exported), minutes:seconds below.
// Sets the two child spans rather than innerHTML: this runs every frame.
function showTime(box, t) {
  t = Math.round(Math.max(0, t) * 10) / 10;   // round once so both rows agree (and 59.97 isn't 0:60.0)
  const [sec, mmss] = box.children;
  sec.textContent = t.toFixed(1);
  mmss.textContent = `(${fmt(t, true)})`;
}
function fmt(t, tenths) {
  t = Math.max(0, t);
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${tenths ? s.toFixed(1).padStart(4, '0') : String(Math.floor(s)).padStart(2, '0')}`;
}
function setStatus(s) { el.status.textContent = s; }

syncControls();
if (usesSoundFont()) loadBank(audio.source).catch(() => {});
showBankStatus();
document.addEventListener('visibilitychange', () => { if (document.hidden) rememberPosition(); });
window.addEventListener('pagehide', rememberPosition);
const songRestored = idbGet('song').then(r => {
  if (r && r.bytes && !view.song) return openFile(new File([r.bytes], r.name), r.handle || null, true);
}).catch(() => {});
// after the piece, which drops a recording that isn't its own
const audioRestored = songRestored.then(restoreAudioFile);
window.__app = { openFile, requestOpen, saveMamx, openAudioFile, view, colors, audio, play, stop, seekTo, nowTime };   // for testing
