// MAM 1985 -- the original piano-roll bar graph (MainWindow::paintMam).
// Time runs left to right with "now" at the centre; pitch runs bottom to top.
// Every renderer is a pure function of song time t, so live play and video export match.

import { notesInWindow, rollGeometry, drawNowLine, drawStartLines } from './common.js';

export const name = 'MAM 1985';
export const uses = { brightness: true, duration: true, noteHeight: true, nowLine: true, startLines: true, colorBy: true, tonic: 'pitchClass' };   // which Display controls apply (others are greyed out)

export function draw(ctx, W, H, view, t) {
  const { song, colors } = view;
  ctx.fillStyle = colors.backgroundCss;
  ctx.fillRect(0, 0, W, H);
  if (!song) { drawNowLine(ctx, W, H, colors); return; }

  const g = rollGeometry(view, W, H, t);
  const { hpp, wps, minTime, maxTime, maxPitch, X, Y } = g;
  let extra = hpp * (view.noteHeight - 1) * 0.5;
  if (extra < 0) extra = 0;

  const notes = notesInWindow(song, minTime, maxTime);
  if (view.showNowLine) drawNowLine(ctx, W, H, colors);
  drawStartLines(ctx, view, g, t, notes);

  for (const n of notes) {
    const left = (Math.max(minTime, n.start) - t) * wps;
    const right = (Math.min(maxTime, n.end) - t) * wps;
    const top = 1 - (maxPitch - n.pitch) * hpp + extra;
    const bottom = top - hpp - 2 * extra;
    const sounding = n.start < t && t < n.end;
    ctx.fillStyle = colors.noteCss(n, sounding);
    const x0 = X(left), x1 = X(right), y0 = Y(top), y1 = Y(bottom);
    ctx.fillRect(x0, y0, Math.max(x1 - x0, 1), Math.max(y1 - y0, 1));
  }
}
