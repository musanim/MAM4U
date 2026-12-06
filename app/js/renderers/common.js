// common.js -- helpers shared by renderers.

// All notes that overlap [t0, t1], in start order. song.notes is sorted by start.
export function notesInWindow(song, t0, t1) {
  if (song._maxDur === undefined) {
    let m = 0;
    for (const n of song.notes) m = Math.max(m, n.end - n.start);
    song._maxDur = m;
  }
  const notes = song.notes;
  // first note that could still be sounding at t0
  let lo = 0, hi = notes.length;
  const from = t0 - song._maxDur;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (notes[mid].start < from) lo = mid + 1; else hi = mid; }
  const out = [];
  for (let i = lo; i < notes.length; ++i) {
    const n = notes[i];
    if (n.start > t1) break;
    if (n.end >= t0) out.push(n);
  }
  return out;
}

// Piano-roll layout shared by MAM 1985, LINES, BALLS and WEDGES, in the original's -1..1 GL
// space: now at the centre, pitch range = song range +-1 ("elbow room").
export function rollGeometry(view, W, H, t) {
  const song = view.song;
  const maxPitch = song.maxPitch + 1, minPitch = song.minPitch - 1;
  const numPitches = maxPitch - minPitch + 1;
  const hpp = 2 / numPitches;                        // height per pitch
  const half = view.scopeWidth / 2;
  return {
    maxPitch, minPitch, hpp,
    minTime: t - half, maxTime: t + half,
    wps: 2 / view.scopeWidth,                        // width per second
    X: gx => (gx + 1) * 0.5 * W,                     // GL -> pixels
    Y: gy => (1 - gy) * 0.5 * H,
    pitchCentreY: p => 1 - (maxPitch - p) * hpp - hpp * 0.5,
    px: H / 720,                                     // line-width unit: 1 at 720p
  };
}

export function drawNowLine(ctx, W, H, colors) {
  ctx.fillStyle = colors.greyCss;
  const lw = Math.max(1, Math.round(H / 720));
  ctx.fillRect(Math.round(W / 2 - lw / 2), 0, lw, H);
}

// MainWindow::drawStartLines. 'local': for each note with a successor in the same part, a short
// vertical line at its start spanning its pitch, its predecessor's and its successor's, +-2.
// 'global': a full-height line at every note start, foreground while sounding, grey otherwise.
// Both skip notes that started before the left edge, as the original did.
export function drawStartLines(ctx, view, g, t, notes) {
  const mode = view.startLines;
  if (!mode || mode === 'none') return;
  const { colors } = view;
  ctx.save();
  ctx.lineWidth = 1.5 * g.px;
  ctx.beginPath();
  if (mode === 'local') {
    ctx.strokeStyle = colors.foregroundCss;
    for (const n of notes) {
      if (n.start <= g.minTime) continue;
      const next = n.partNext;
      if (!next || next.start > g.maxTime) continue;
      // the original's "backTwo" is the previous in-scope note, or this one if it is the first
      const prev = n.partPrev && n.partPrev.start > g.minTime ? n.partPrev : n;
      const lo = Math.min(prev.pitch, n.pitch, next.pitch) - 2;
      const hi = Math.max(prev.pitch, n.pitch, next.pitch) + 2;
      const x = g.X((n.start - t) * g.wps);
      ctx.moveTo(x, g.Y(1 - (g.maxPitch - lo) * g.hpp));
      ctx.lineTo(x, g.Y(1 - (g.maxPitch - hi) * g.hpp));
    }
    ctx.stroke();
  } else {
    const H = g.Y(-1);
    const on = new Path2D(), off = new Path2D();
    for (const n of notes) {
      if (n.start <= g.minTime) continue;
      const x = g.X((n.start - t) * g.wps);
      const p = n.start < t && t < n.end ? on : off;
      p.moveTo(x, 0); p.lineTo(x, H);
    }
    ctx.strokeStyle = colors.greyCss; ctx.stroke(off);
    ctx.strokeStyle = colors.foregroundCss; ctx.stroke(on);
  }
  ctx.restore();
}

// Notes just past the right edge (not in the original), so lines toward them and shapes that
// poke on screen are drawn as soon as any part is visible.
export function notesAhead(song, view, g) {
  return notesInWindow(song, g.maxTime, g.maxTime + view.scopeWidth).filter(n => n.start > g.maxTime);
}

// Part lines for LINES, BALLS and WEDGES: start-to-start lines between consecutive notes of a
// part, in the later note's "off" colour, skipped when the silence between them is >= maxGap.
// The original only joined notes that were both in scope, so a line vanished while still on
// screen once its first note left the left edge, and appeared only once its second note entered
// at the right; here both ends are drawn (partPrev on the left, partNext beyond the right).
export function drawPartLines(ctx, view, g, t, notes, maxGap, width) {
  const { colors } = view;
  const { X, Y, wps, pitchCentreY } = g;
  ctx.save();
  ctx.lineWidth = width * g.px * (view.lineWidth ?? 1);
  ctx.lineCap = 'round';                            // round ends: notes are drawn over them, all opaque
  const link = (a, b) => {
    if (b.start - a.end >= maxGap) return;
    ctx.strokeStyle = colors.noteCss(b, false);
    ctx.beginPath();
    ctx.moveTo(X((a.start - t) * wps), Y(pitchCentreY(a.pitch)));
    ctx.lineTo(X((b.start - t) * wps), Y(pitchCentreY(b.pitch)));
    ctx.stroke();
  };
  for (const n of notes) {
    if (n.partPrev && n.partPrev.end < g.minTime) link(n.partPrev, n);
    if (n.partNext) link(n, n.partNext);
  }
  ctx.restore();
}

// Note-circle size in GL y units, as in paintLines/paintBalls: pitch spacing + sqrt(duration).
// On screen the radius is size * H/2 in both directions (aspectRatio() keeps circles round).
export function noteCircleSize(g, n) {
  return (g.hpp * 0.5 + Math.sqrt((n.end - n.start) * g.wps)) * 0.2;
}

// PositionMapper (MainWindowPaint.cpp) for YARN, SHAPES and COMPBAR: times leftTime..rightTime
// map to the area inside the left/right margins (GL units), pitch over the song's whole range
// (no elbow room) to the area inside the top/bottom margins. Returns pixel mappers.
export function yarnMapper(song, W, H, lMargin, rMargin, tMargin, bMargin, leftTime, rightTime) {
  const vl = -1 + lMargin, vr = 1 - rMargin;
  const top = 1 - tMargin, bot = -1 + bMargin;
  const span = song.maxPitch - song.minPitch || 1;
  return {
    x: time => (vl + (vr - vl) * (time - leftTime) / (rightTime - leftTime) + 1) * 0.5 * W,
    y: pitch => (1 - (bot + (top - bot) * (pitch - song.minPitch) / span)) * 0.5 * H,
  };
}
