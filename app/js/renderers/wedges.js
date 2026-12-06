// WEDGES (MainWindow::paintWedges). Piano-roll layout with part lines only (no gap limit, no
// circles). Each sounding note draws a translucent triangle from the now line to the start of the
// part's next note; its base shrinks to nothing as the note ends, and slides from the note's
// pitch toward the next note's pitch as time approaches that note's start.

import { notesInWindow, rollGeometry, drawNowLine, drawStartLines, drawPartLines } from './common.js';

export const name = 'WEDGES';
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
  drawPartLines(ctx, view, g, t, notes, Infinity, 1.5);

  ctx.save();
  ctx.globalAlpha = 0.6;
  for (const n of notes) {
    if (!(n.start < t && t < n.end)) continue;
    const next = n.partNext;
    const startX = (n.start - t) * wps;
    const nextT = next ? next.start : n.end;
    const tipX = (nextT - t) * wps;
    let y = pitchCentreY(n.pitch);
    const tipY = next ? pitchCentreY(next.pitch) : y;
    // size from the note-start-to-next-start distance, shrinking to 0 at the note's end
    let size = (g.hpp * 0.5 + Math.sqrt(Math.max(0, tipX - startX))) * 0.2;
    size *= (n.end - t) / (n.end - n.start);
    y += (tipY - y) * (t - n.start) / (nextT - n.start);
    ctx.fillStyle = colors.noteCss(n, true);
    ctx.beginPath();
    ctx.moveTo(X(0), Y(y + size));
    ctx.lineTo(X(0), Y(y - size));
    ctx.lineTo(X(tipX), Y(tipY));
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}
