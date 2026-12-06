// LINES (MainWindow::paintLines). Piano-roll layout; each note is a translucent filled circle at
// its start, sized by pitch spacing + sqrt(duration), in its on colour while sounding;
// consecutive notes in a part are joined by lines when the gap between them is under 0.8 s.

import { notesInWindow, notesAhead, rollGeometry, drawNowLine, drawStartLines, drawPartLines,
         noteCircleSize } from './common.js';

export const name = 'LINES';
export const uses = { brightness: true, duration: true, lineWidth: true, nowLine: true, startLines: true, colorBy: true, tonic: 'pitchClass' };   // which Display controls apply (others are greyed out)

export function draw(ctx, W, H, view, t) {
  const { song, colors } = view;
  ctx.fillStyle = colors.backgroundCss;
  ctx.fillRect(0, 0, W, H);
  if (!song) { drawNowLine(ctx, W, H, colors); return; }

  const g = rollGeometry(view, W, H, t);
  const { wps, X, Y, pitchCentreY } = g;
  const notes = notesInWindow(song, g.minTime, g.maxTime);
  if (view.showNowLine) drawNowLine(ctx, W, H, colors);
  drawStartLines(ctx, view, g, t, notes);
  drawPartLines(ctx, view, g, t, notes, 0.8, 2);

  ctx.save();
  ctx.globalAlpha = 0.5;
  const R = H / 2;
  for (const n of notes.concat(notesAhead(song, view, g))) {
    const size = noteCircleSize(g, n);
    const x = X((n.start - t) * wps);
    if (x - size * R > W) continue;
    ctx.fillStyle = colors.noteCss(n, n.start < t && t < n.end);
    ctx.beginPath();
    ctx.arc(x, Y(pitchCentreY(n.pitch)), size * R, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.restore();
}
