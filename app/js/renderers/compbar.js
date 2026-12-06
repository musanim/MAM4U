// COMPASS+BARS (MainWindow::paintCompBar). A piano roll of the notes up to now (now near the
// right, at 0.8 GL), and at the now line a compass "lever" from each sounding note: the note's
// COMPASS vector, rotated by the same smoothed tonal centre and scaled by 0.5, in the class's
// harmonic colour, ending in a ball sized by sqrt(velocity).

import { notesInWindow, yarnMapper } from './common.js';
import { compassSmoother, soundingAt, normalize, noteVector } from './compass.js';

export const name = 'COMPASS+BARS';
export const uses = { brightness: true, duration: true, noteHeight: true, lineWidth: true, colorBy: true, tonic: true, tracking: true };   // which Display controls apply (others are greyed out)

const TWO_PI = 2 * Math.PI;

export function draw(ctx, W, H, view, t) {
  const { song, colors } = view;
  ctx.fillStyle = colors.backgroundCss;
  ctx.fillRect(0, 0, W, H);
  if (!song) return;

  const px = H / 720;
  const leftTime = t - view.scopeWidth / 2;
  const m = yarnMapper(song, W, H, 0.1, 0.2, 0.1, 0.3, leftTime, t);

  // bars: each note from max(left, start) to min(now, end); the bar hangs one pitch below the
  // pitch's mapped y (as the original drew it), widened by the note-height setting
  const hpp = m.y(64) - m.y(65);                     // pixels per pitch
  const extra = Math.max(0, hpp * (view.noteHeight - 1) * 0.5);
  for (const n of notesInWindow(song, leftTime, t)) {
    if (!(n.start < t)) continue;
    const x0 = m.x(Math.max(leftTime, n.start)), x1 = m.x(Math.min(t, n.end));
    const y = m.y(n.pitch);
    ctx.fillStyle = colors.noteCss(n, n.start < t && t <= n.end);
    ctx.fillRect(x0, y - extra, x1 - x0, hpp + 2 * extra);
  }

  // levers, then balls (the balls cover the lines' round ends)
  const theta = compassSmoother(song, colors.tonic, view.tracking ?? 1)(t);
  const S = Math.min(W, H) / 2;                      // GL unit after aspectRatio(), kept circular
  const leverScale = 0.5;
  const xNow = m.x(t);
  const levers = soundingAt(song, t).map(n => {
    const v = noteVector(n, colors.tonic);
    const [x, y] = normalize(v.x, v.y, theta);
    const y0 = m.y(n.pitch);
    return { c: v.c, w: v.w, x0: xNow, y0, x1: xNow + x * leverScale * S, y1: y0 - y * leverScale * S };
  });
  ctx.lineWidth = 2 * px * view.lineWidth;
  ctx.lineCap = 'round';
  for (const l of levers) {
    ctx.strokeStyle = colors.harmOffCss[l.c];
    ctx.beginPath(); ctx.moveTo(l.x0, l.y0); ctx.lineTo(l.x1, l.y1); ctx.stroke();
  }
  for (const l of levers) {
    ctx.fillStyle = colors.harmOffCss[l.c];
    ctx.beginPath(); ctx.arc(l.x1, l.y1, 0.005 * Math.sqrt(l.w) * S, 0, TWO_PI); ctx.fill();
  }
}
