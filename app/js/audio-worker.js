// audio-worker.js -- renders a whole song to stereo PCM with a SoundFont, off the main thread.
// The synth is driven straight from the Song's event list (not from its own MIDI parser),
// so sound and picture are on exactly the same timeline -- for .mid and .mamx alike.

import { SpessaSynthProcessor, SoundBankLoader } from '../vendor/spessasynth_core.js';

const banks = new Map();   // key ('piano', 'synth') -> loaded SoundFont
let latestRender = 0;     // id of the newest render request; an older one stops at its next yield

self.onmessage = async (msg) => {
  const m = msg.data;
  try {
    if (m.type === 'soundfont') {
      try { banks.set(m.key, SoundBankLoader.fromArrayBuffer(m.buffer)); }
      catch (e) { self.postMessage({ type: 'soundfontError', key: m.key, message: String(e && e.message || e) }); return; }
      self.postMessage({ type: 'soundfontReady', key: m.key });
    } else if (m.type === 'render') {
      if (!m.keep) latestRender = m.id;
      if (!banks.has(m.bank)) throw new Error('No SoundFont loaded');
      const out = await render(m);
      if (!out) { self.postMessage({ type: 'cancelled', id: m.id }); return; }
      if (m.levelOnly) { self.postMessage({ type: 'done', id: m.id, peak: out.peak }); return; }
      self.postMessage({ type: 'done', id: m.id, left: out.left, right: out.right, peak: out.peak, sampleRate: m.sampleRate },
                       [out.left.buffer, out.right.buffer]);
    }
  } catch (e) {
    self.postMessage({ type: 'error', id: m.id, message: String(e && e.message || e) });
  }
};

// keep: a level measurement, which a newer request doesn't stop. levelOnly: report only the peak.
// refPeak: the full mix's peak; the gain then comes from it rather than from this render's own
// peak, so leaving parts out doesn't make the rest louder.
async function render({ id, bank, keep, times, status, d1, d2, duration, sampleRate, refPeak }) {
  const synth = new SpessaSynthProcessor(sampleRate, { effectsEnabled: true, eventsEnabled: false });
  synth.soundBankManager.addSoundBank(banks.get(bank), 'main');
  await synth.processorInitialized;

  const N = Math.ceil(duration * sampleRate);
  const L = new Float32Array(N), R = new Float32Array(N);
  const BLOCK = 128;
  let ev = 0, pos = 0, lastReport = performance.now();
  const nEv = times.length;

  while (pos < N) {
    // dispatch every event due at or before this sample
    while (ev < nEv && Math.round(times[ev] * sampleRate) <= pos) { send(synth, status[ev], d1[ev], d2[ev]); ++ev; }
    // render up to the next event (sample-accurate), at most one block
    let end = Math.min(N, pos + BLOCK);
    if (ev < nEv) end = Math.min(end, Math.max(pos + 1, Math.round(times[ev] * sampleRate)));
    synth.process(L, R, pos, end - pos);
    pos = end;
    const now = performance.now();
    if (now - lastReport > 200) {
      self.postMessage({ type: 'progress', id, fraction: pos / N }); lastReport = now;
      await new Promise(r => setTimeout(r, 0));     // let a newer request in
      if (!keep && id !== latestRender) return null;   // superseded (e.g. a part was muted)
    }
  }

  // normalize to -1 dBFS so quiet SoundFont output is usable as a soundtrack. With refPeak, the
  // full mix sets the level (and this render's own peak only guards against clipping).
  let peak = 0;
  for (let i = 0; i < N; ++i) { const a = Math.abs(L[i]), b = Math.abs(R[i]); if (a > peak) peak = a; if (b > peak) peak = b; }
  const ref = Math.max(peak, refPeak || 0);
  if (ref > 0) {
    const g = 0.89 / ref;
    for (let i = 0; i < N; ++i) { L[i] *= g; R[i] *= g; }
  }
  return { left: L, right: R, peak };
}

function send(synth, st, a, b) {
  const ch = st & 0x0f;
  switch (st & 0xf0) {
    case 0x80: synth.noteOff(ch, a); break;
    case 0x90: if (b) synth.noteOn(ch, a, b); else synth.noteOff(ch, a); break;
    case 0xa0: synth.polyPressure(ch, a, b); break;
    case 0xb0: synth.controllerChange(ch, a, b); break;
    case 0xc0: synth.programChange(ch, a); break;
    case 0xd0: synth.channelPressure(ch, a); break;
    case 0xe0: synth.pitchWheel(ch, (b << 7) | a); break;
  }
}
