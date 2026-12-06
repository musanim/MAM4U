// TONALITY STAFF (MainWindow::paintV12; "tonality staff (V12)" in the original's menu). x =
// pitch across the song's range. Twelve horizontal staff lines, one per pitch class in its
// harmonic colour, placed vertically by their distance round the circle of fifths from a
// smoothed tonal centre: the centre sits mid-screen and the classes furthest from it at the top
// and bottom. The raw centre is the middle of the largest gap in the sounding classes, opposite
// it. Sounding notes are white diamonds (shrinking with age) joined by interval-coloured lines;
// notes that ended within the view are grey diamonds, lighter the more recently they ended.

import { pitchToTonicClass } from '../colors.js';
import { notesInWindow } from './common.js';
import { makeSmoother, forEachSoundingChange } from '../tonalSmooth.js';

export const name = 'TONALITY STAFF';
export const uses = { brightness: true, duration: true, lineWidth: true, tonic: true, tracking: true };   // which Display controls apply (others are greyed out)

const TWO_PI = 2 * Math.PI;
const decay = dt => dt < 0 ? 1 : Math.exp(-dt);       // time constant 1 s

// raw tonal centre (radians, tonic class * 30 deg) from sounding tonic classes, or undefined to
// keep the previous one. A literal port, including tie-breaking toward the lowest class.
export function rawCentre(sounding) {
  if (sounding.filter(Boolean).length <= 1) return undefined;
  const empty = new Array(12).fill(0);
  for (let i = 0; i < 12; ++i) {
    if (sounding[i]) continue;
    empty[i] = 1;
    for (let j = 1; j < 12; ++j) { if (sounding[(i + j) % 12]) break; ++empty[i]; }
    for (let j = 1; j < 12; ++j) { if (sounding[(i + 12 - j) % 12]) break; ++empty[i]; }
  }
  let maxEmpty = 0, maxI = 0;
  for (let i = 0; i < 12; ++i) if (empty[i] > maxEmpty) { maxEmpty = empty[i]; maxI = i; }
  if (maxEmpty === 0) return undefined;
  let above = maxI, below = maxI;
  while (!sounding[(above + 1) % 12]) ++above;
  while (!sounding[((below - 1) % 12 + 12) % 12]) --below;
  let c = (above + below) / 2 + 6;
  if (c > 12) c -= 12;
  if (c < 0) c += 12;
  return c * TWO_PI / 12;
}

const cache = new WeakMap();   // song -> Map(tonic/speed -> smoother)
function smoother(song, tonic, speed) {
  let m = cache.get(song);
  if (!m) { m = new Map(); cache.set(song, m); }
  const key = tonic + '/' + speed;
  let f = m.get(key);
  if (!f) {
    const changes = [];
    forEachSoundingChange(song, (time, notes) => {
      const s = new Array(12).fill(false);
      for (const n of notes) s[pitchToTonicClass(n.pitch, tonic)] = true;
      changes.push({ time, raw: rawCentre(s) });   // weight stays 1 in V12
    });
    f = makeSmoother(changes, 0, speed);
    m.set(key, f);
    if (m.size > 8) m.delete(m.keys().next().value);   // dragging the slider makes many
  }
  return f;
}

export function draw(ctx, W, H, view, t) {
  const { song, colors } = view;
  ctx.fillStyle = colors.backgroundCss;
  ctx.fillRect(0, 0, W, H);
  if (!song) return;

  const vScale = 0.8;
  const minPitch = song.minPitch, maxPitch = song.maxPitch;
  const halfW = 2 / Math.max(1, maxPitch - minPitch);    // diamond half-width, GL
  const height = vScale / 6;                             // diamond half-height at onset, GL
  const X = p => (minPitch === maxPitch ? 0 : -0.9 + 1.8 * (p - minPitch) / (maxPitch - minPitch));
  const sx = gx => (gx + 1) * 0.5 * W, sy = gy => (1 - gy) * 0.5 * H;
  const px = H / 720;

  // staff line positions: signed shortest angle from the smoothed centre, +-pi -> +-vScale
  const theta = smoother(song, colors.tonic, view.tracking ?? 1)(t);
  const y = [];
  for (let c = 0; c < 12; ++c) {
    let d = (c * TWO_PI / 12 - theta) % TWO_PI;
    if (d > Math.PI) d -= TWO_PI; else if (d <= -Math.PI) d += TWO_PI;
    y[c] = d * vScale / Math.PI;
  }
  const cls = n => pitchToTonicClass(n.pitch, colors.tonic);
  const diamond = (n, hh) => {
    const x = X(n.pitch), yy = y[cls(n)];
    ctx.beginPath();
    ctx.moveTo(sx(x), sy(yy + hh)); ctx.lineTo(sx(x + halfW), sy(yy));
    ctx.lineTo(sx(x), sy(yy - hh)); ctx.lineTo(sx(x - halfW), sy(yy));
    ctx.closePath(); ctx.fill();
  };

  // sounding pitches (latest onset per pitch); as in YARN, including notes that started before
  // the view, where the original's scope (note-ons only) dropped them
  const left = t - view.scopeWidth / 2;
  const notes = notesInWindow(song, left, t);
  const soundingStart = new Map();
  for (const n of notes) if (n.start < t && n.end >= t)
    soundingStart.set(n.pitch, Math.max(soundingStart.get(n.pitch) ?? -Infinity, n.start));

  // history: notes that started in the view and have ended, at pitches not sounding now
  for (const n of notes) {
    if (n.start < left || n.start >= t || n.end >= t || soundingStart.has(n.pitch)) continue;
    const l = Math.max(0, Math.min(1, 0.5 * (n.end - left) / (t - left)));
    ctx.fillStyle = colors.brightCss({ h: 0, s: 0, l });
    diamond(n, height * decay(t - n.start));
  }

  // staff
  const base = colors.harmOffCss;                        // already swapped with on when inverted
  ctx.lineWidth = 2 * px;
  for (let c = 0; c < 12; ++c) {
    ctx.strokeStyle = base[c];
    ctx.beginPath(); ctx.moveTo(0, sy(y[c])); ctx.lineTo(W, sy(y[c])); ctx.stroke();
  }

  // interconnections between sounding pitches: top/bottom of each diamond to top/bottom of the other
  const sv = [...soundingStart.keys()].sort((a, b) => a - b);
  ctx.lineWidth = px * view.lineWidth;
  ctx.lineCap = 'round';                            // round ends: notes are drawn over them, all opaque
  for (let i = 0; i < sv.length; ++i) {
    const a = { pitch: sv[i] }, ca = cls(a), xa = sx(X(a.pitch)), ha = height * decay(t - soundingStart.get(a.pitch));
    for (let j = i + 1; j < sv.length; ++j) {
      const b = { pitch: sv[j] }, cb = cls(b), xb = sx(X(b.pitch)), hb = height * decay(t - soundingStart.get(b.pitch));
      ctx.strokeStyle = colors.intervalCss(ca, cb);
      ctx.beginPath();
      for (const da of [ha, -ha]) for (const db of [hb, -hb]) {
        ctx.moveTo(xa, sy(y[ca] + da)); ctx.lineTo(xb, sy(y[cb] + db));
      }
      ctx.stroke();
    }
  }

  // sounding notes
  ctx.fillStyle = colors.foregroundCss;
  for (const [pitch, start] of soundingStart) diamond({ pitch }, height * decay(t - start));
}
