// COMPASS (MainWindow::paintCompass). Each sounding note is a vector: angle = its tonic class
// round the circle of fifths, length = (127 - pitch)/127 (low notes long), weight = velocity.
// The raw tonal centre is the direction of the weighted vector sum, and its weight is the sum's
// length over the total weight (TonalCenter::calc_v2; 0 with fewer than two classes). The whole
// display is rotated so the smoothed centre points down. White spokes from the centre to each
// note, then a disc in the class's harmonic colour, radius proportional to sqrt(velocity).
//
// smooth() is the same damped spring as TONALITY STAFF, but COMPASS feeds it the raw weight too,
// so the pull (and the damping) scale with how unambiguous the harmony is. At weight 0 (silence,
// or a single pitch class) the original's velocity filter freezes and the centre keeps turning at
// whatever speed it had; at Stephen's request (2026nov04) springStep instead lets it coast to a
// stop (velocity decays with a 0.5 s time constant, as LATTICE).

import { pitchToTonicClass } from '../colors.js';
import { notesInWindow } from './common.js';
import { makeSmoother, forEachSoundingChange } from '../tonalSmooth.js';

export const name = 'COMPASS';
export const uses = { brightness: true, lineWidth: true, tonic: true, tracking: true };   // which Display controls apply (others are greyed out)

const TWO_PI = 2 * Math.PI;

// the original's frame: x = sin(class angle), y = cos(class angle)
function noteVector(n, tonic) {
  const c = pitchToTonicClass(n.pitch, tonic);
  const th = TWO_PI * c / 12, r = (127 - n.pitch) / 127;
  return { c, x: Math.sin(th) * r, y: Math.cos(th) * r, w: n.vel };
}

// TonalCenter::calc_v2 -> { raw, weight }
export function tonalCentre(notes, tonic) {
  let x = 0, y = 0, total = 0;
  const seen = new Set();
  for (const n of notes) {
    const v = noteVector(n, tonic);
    x += v.x * v.w; y += v.y * v.w; total += v.w;
    seen.add(v.c);
  }
  if (seen.size < 2 || total <= 0) return { raw: 0, weight: 0 };
  let raw = Math.atan2(y, x);
  if (raw < 0) raw += TWO_PI;
  return { raw, weight: Math.hypot(x, y) / total };
}

// speed = Tonality tracking (1 = the original, 0 = tonic held pointing down)
const cache = new WeakMap();   // song -> Map(tonic/speed -> smoother); shared with COMPASS+BARS
export function compassSmoother(song, tonic, speed = 1) {
  let m = cache.get(song);
  if (!m) { m = new Map(); cache.set(song, m); }
  const key = tonic + '/' + speed;
  let f = m.get(key);
  if (!f) {
    const changes = [];
    forEachSoundingChange(song, (time, notes) => changes.push({ time, ...tonalCentre(notes, tonic) }));
    f = makeSmoother(changes, 0, speed);
    m.set(key, f);
    if (m.size > 8) m.delete(m.keys().next().value);   // dragging the slider makes many
  }
  return f;
}

// sounding at t, as in assemblePitchWeightsFromScope (start < t <= end), but including notes
// that began before the view, which the original's scope had dropped
export function soundingAt(song, t) {
  return notesInWindow(song, t, t).filter(n => n.start < t && t <= n.end);
}

// MainWindow::normalize: rotate so the smoothed centre points down (GL y is up)
export function normalize(x, y, theta) {
  const a = Math.atan2(y, x) - theta - Math.PI / 2, r = Math.hypot(x, y);
  return [Math.cos(a) * r, Math.sin(a) * r];
}
export { noteVector };

export function draw(ctx, W, H, view, t) {
  const { song, colors } = view;
  ctx.fillStyle = colors.backgroundCss;
  ctx.fillRect(0, 0, W, H);
  if (!song) return;

  const R = Math.min(W, H) / 2;                      // GL unit after aspectRatio(), kept circular
  const cx = W / 2, cy = H / 2;
  const S = (x, y) => [cx + x * R, cy - y * R];
  const px = H / 720;

  const theta = compassSmoother(song, colors.tonic, view.tracking ?? 1)(t);
  const vs = soundingAt(song, t).map(n => {
    const v = noteVector(n, colors.tonic);
    const [x, y] = normalize(v.x, v.y, theta);
    return { ...v, x, y };
  });

  // spokes; the original never set a width here, so it inherited the last display's (1-3 px)
  ctx.strokeStyle = colors.foregroundCss;
  ctx.lineWidth = 2 * px * view.lineWidth;
  ctx.lineCap = 'round';                            // round ends: notes are drawn over them, all opaque
  ctx.beginPath();
  for (const v of vs) { ctx.moveTo(cx, cy); ctx.lineTo(...S(v.x, v.y)); }
  ctx.stroke();

  // discs, radius 0.01 * sqrt(velocity) GL units
  for (const v of vs) {
    ctx.fillStyle = colors.harmOffCss[v.c];
    ctx.beginPath(); ctx.arc(...S(v.x, v.y), 0.01 * Math.sqrt(v.w) * R, 0, TWO_PI); ctx.fill();
  }
}
