// WHEEL (MainWindow::paintWheel). Twelve wedges round the circle of fifths, tonic at the top,
// clockwise; each wedge has four concentric bands (innermost = fastest), whose lightness is the
// NoteHistory value for that class -- so the inner band flashes with the notes and the outer bands
// remember the last several seconds. Hue/saturation are the class's harmonic colour.

import { historyAt } from '../noteHistory.js';
import { pitchToTonicClass } from '../colors.js';

export const name = 'WHEEL';
export const uses = { brightness: true, tonic: true };   // which Display controls apply (others are greyed out)

export function draw(ctx, W, H, view, t) {
  const { song, colors } = view;
  ctx.fillStyle = colors.backgroundCss;
  ctx.fillRect(0, 0, W, H);
  if (!song) return;

  const { val } = historyAt(song, t);
  const nBands = val.length;
  const R = 0.9 * Math.min(W, H) / 2;                // 10% margin, kept circular
  const cx = W / 2, cy = H / 2;
  const P = (theta, r) => [cx + Math.sin(theta) * r * R, cy - Math.cos(theta) * r * R];
  const half = Math.PI / 12;

  // invert swaps the harmonic off/on colours in the original (ColorManager::invertLightDark)
  const base = colors.inverted ? colors.harmBaseOn : colors.harmBaseOff;
  for (let pc = 0; pc < 12; ++pc) {
    const c = pitchToTonicClass(pc, colors.tonic);
    const th = c * 2 * Math.PI / 12, l = th + half, r = th - half;
    for (let band = 0; band < nBands; ++band) {
      const rin = band / nBands, rout = (band + 1) / nBands;
      ctx.beginPath();
      ctx.moveTo(...P(l, rin)); ctx.lineTo(...P(r, rin));
      ctx.lineTo(...P(r, rout)); ctx.lineTo(...P(l, rout));
      ctx.closePath();
      ctx.fillStyle = colors.brightCss({ h: base[c].h, s: base[c].s, l: Math.min(1, Math.max(0, val[band][pc])) });
      ctx.fill();
    }
  }
  // grey spokes and outer chords, drawn after all wedges so fills don't cover them
  ctx.strokeStyle = colors.greyCss;
  ctx.lineWidth = Math.max(1, H / 720);
  ctx.beginPath();
  for (let c = 0; c < 12; ++c) {
    const th = c * 2 * Math.PI / 12;
    ctx.moveTo(cx, cy); ctx.lineTo(...P(th + half, 1)); ctx.lineTo(...P(th - half, 1));
  }
  ctx.stroke();
}
