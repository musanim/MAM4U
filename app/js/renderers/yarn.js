// YARN (MainWindow::paintYarn). Time runs from the left edge (now - width/2) to now at the right;
// pitch bottom to top over the song's range. Each note is a rhombus at its start, grey getting
// lighter the more recent it is; filled while sounding, outlined otherwise. Every pair of
// sounding notes is joined by a line in its interval colour; the lines pass over the other notes
// and under the ones they join.

import { pitchToTonicClass } from '../colors.js';
import { notesInWindow, yarnMapper } from './common.js';

export const name = 'YARN';
export const uses = { brightness: true, duration: true, lineWidth: true };   // which Display controls apply (others are greyed out)

export function draw(ctx, W, H, view, t) {
  const { song, colors } = view;
  ctx.fillStyle = colors.backgroundCss;
  ctx.fillRect(0, 0, W, H);
  if (!song) return;

  const numPitches = song.maxPitch - song.minPitch + 1;
  const ry = 2 / numPitches, rx = ry * Math.min(1, H / W);   // rhombus radii, GL units
  const leftTime = t - view.scopeWidth / 2, rightTime = t;
  const m = yarnMapper(song, W, H, rx, 0.1, 0.1, 0.1, leftTime, rightTime);
  const notes = notesInWindow(song, leftTime, rightTime);
  const px = H / 720;

  const sounding = notes.filter(n => n.start < t && n.end >= t);
  const isSounding = new Set(sounding);
  ctx.lineWidth = 2 * px * view.lineWidth;
  ctx.lineCap = 'round';                            // round ends: the sounding notes cover them

  // rhombi, for notes that started inside the view
  const hx = rx * W / 2, hy = ry * H / 2;
  const rhombus = n => {
    if (n.start < leftTime || n.start >= rightTime) return;
    const x = m.x(n.start), y = m.y(n.pitch);
    const css = colors.brightCss({ h: 0, s: 0, l: (n.start - leftTime) / (rightTime - leftTime) });
    ctx.beginPath();
    ctx.moveTo(x, y - hy); ctx.lineTo(x + hx, y); ctx.lineTo(x, y + hy); ctx.lineTo(x - hx, y); ctx.closePath();
    if (n.start < t && n.end > t) { ctx.fillStyle = css; ctx.fill(); }
    else { ctx.strokeStyle = css; ctx.stroke(); }
  };

  // Drawing order (Stephen, 2026nov04; the original drew all lines, then all notes): notes that
  // aren't line ends first, so the lines pass over them; then the lines; then the sounding notes
  // the lines join, covering the line ends.
  for (const n of notes) if (!isSounding.has(n)) rhombus(n);

  // lines between every pair of sounding notes (including ones that started off the left edge)
  for (let i = 0; i < sounding.length; ++i) {
    const a = sounding[i], ca = pitchToTonicClass(a.pitch, colors.tonic);
    for (let j = i + 1; j < sounding.length; ++j) {
      const b = sounding[j];
      ctx.strokeStyle = colors.intervalCss(ca, pitchToTonicClass(b.pitch, colors.tonic));
      ctx.beginPath(); ctx.moveTo(m.x(a.start), m.y(a.pitch)); ctx.lineTo(m.x(b.start), m.y(b.pitch)); ctx.stroke();
    }
  }

  for (const n of sounding) rhombus(n);
}
