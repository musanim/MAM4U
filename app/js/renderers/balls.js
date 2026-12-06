// BALLS (MainWindow::paintBalls). Piano-roll layout; each note is a translucent circle at its
// start, sized by pitch spacing + sqrt(duration); consecutive notes in a part are joined by lines
// when the gap between them is under 0.8 s. Future notes are filled, past ones outlined. While a
// note sounds, a ball sits on the now line, shrinking to nothing and sliding toward the pitch of
// the part's next note.

import { notesInWindow, notesAhead, rollGeometry, drawNowLine, drawStartLines, drawPartLines,
         noteCircleSize } from './common.js';

export const name = 'BALLS';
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
  drawPartLines(ctx, view, g, t, notes, 0.8, 1.5);

  ctx.save();
  ctx.lineWidth = 1.5 * g.px;
  ctx.globalAlpha = 0.5;
  const R = H / 2;
  for (const n of notes.concat(notesAhead(song, view, g))) {
    let size = noteCircleSize(g, n);
    const x = X((n.start - t) * wps);
    if (x - size * R > W) continue;
    const sounding = n.start < t && t < n.end;
    const css = colors.noteCss(n, sounding);
    let y = pitchCentreY(n.pitch);
    ctx.beginPath();
    ctx.arc(x, Y(y), size * R, 0, 2 * Math.PI);
    if (n.start >= t) { ctx.fillStyle = css; ctx.fill(); }
    else { ctx.strokeStyle = css; ctx.stroke(); }

    if (sounding) {
      const f = (t - n.start) / (n.end - n.start);
      if (n.partNext) y += (pitchCentreY(n.partNext.pitch) - y) * f;
      size *= 1 - f;
      ctx.beginPath();
      ctx.arc(X(0), Y(y), size * R, 0, 2 * Math.PI);
      ctx.fillStyle = css; ctx.fill();
    }
  }
  ctx.restore();
}
