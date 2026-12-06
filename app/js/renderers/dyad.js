// DYAD (MainWindow::paintDyad). A grey circle with twelve diamond markers round the circle of
// fifths (tonic at the top, clockwise), white while that class sounds; every pair of sounding
// classes is joined by a line in its interval colour. The original computed a history weight
// for each line but never used it, so this display depends only on what is sounding at t.

import { historyAt } from '../noteHistory.js';
import { pitchToTonicClass } from '../colors.js';

export const name = 'DYAD';
export const uses = { brightness: true, lineWidth: true, tonic: true };   // which Display controls apply (others are greyed out)

export function draw(ctx, W, H, view, t) {
  const { song, colors } = view;
  ctx.fillStyle = colors.backgroundCss;
  ctx.fillRect(0, 0, W, H);

  const R = Math.min(W, H) / 2;                      // GL unit, kept circular
  const cx = W / 2, cy = H / 2;
  const P = (theta, r) => [cx + Math.sin(theta) * r * R, cy - Math.cos(theta) * r * R];
  const mid = 0.9;
  const px = H / 720;

  // circle, 3 px as in the original (which drew the lines at that width too)
  ctx.strokeStyle = colors.greyCss;
  ctx.lineWidth = 3 * px;
  ctx.beginPath(); ctx.arc(cx, cy, mid * R, 0, 2 * Math.PI); ctx.stroke();

  const sounding = new Array(12).fill(false);        // by tonic class
  if (song) {
    const h = historyAt(song, t);
    for (let pc = 0; pc < 12; ++pc) if (h.sounding[pc]) sounding[pitchToTonicClass(pc, colors.tonic)] = true;
  }
  const ang = c => c * 2 * Math.PI / 12;
  ctx.lineWidth = 9 * px * view.lineWidth;          // 3x the original's 3 px, at Stephen's request
  ctx.lineCap = 'round';                            // round ends: notes are drawn over them, all opaque
  for (let a = 0; a < 12; ++a) {
    if (!sounding[a]) continue;
    for (let b = a + 1; b < 12; ++b) {
      if (!sounding[b]) continue;
      ctx.strokeStyle = colors.intervalCss(a, b);
      ctx.beginPath(); ctx.moveTo(...P(ang(a), mid)); ctx.lineTo(...P(ang(b), mid)); ctx.stroke();
    }
  }

  // markers: diamonds straddling the circle, 0.05 GL units in and out, +-0.05 rad wide
  for (let c = 0; c < 12; ++c) {
    const th = ang(c);
    ctx.beginPath();
    ctx.moveTo(...P(th, mid + 0.05)); ctx.lineTo(...P(th + 0.05, mid));
    ctx.lineTo(...P(th, mid - 0.05)); ctx.lineTo(...P(th - 0.05, mid));
    ctx.closePath();
    ctx.fillStyle = sounding[c] ? colors.foregroundCss : colors.greyCss;
    ctx.fill();
  }
}
