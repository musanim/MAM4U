// SHAPES (MainWindow::paintShapes). Same time/pitch mapping as YARN (now at the right), with
// 0.2 margins. Each part gets a shape (with only one part, the shape follows the note's tonic
// class instead), drawn at the note's start, growing and brightening with recency; filled in the
// note's on colour while sounding, otherwise outlined at half lightness.

import { pitchToTonicClass } from '../colors.js';
import { notesInWindow, yarnMapper } from './common.js';

export const name = 'SHAPES';
export const uses = { brightness: true, duration: true, colorBy: true,
  tonic: v => v.colors.mode === 'pitchClass' || (v.song && v.song.parts.filter(q => q.noteCount > 0).length < 2) };   // which Display controls apply (others are greyed out)
const MAX_SHAPES = 12;

// GraphicsManager.cpp compileRegular: `divisions` points round the unit circle, first at the top
function regular(divisions) {
  const v = [];
  for (let i = 0; i < divisions; ++i) { const th = 2 * Math.PI * i / divisions; v.push([Math.sin(th), Math.cos(th)]); }
  return v;
}
// compileConvex: a "polygon" whose sides are arcs bulging inward. The filled version visits the
// centre between arcs, so a nonzero fill covers the whole shape.
function convex(vertices, divisions, outlineOnly) {
  const spacing = 2 * Math.PI / vertices, top = Math.PI / 2;
  const radius = Math.tan(spacing / 2);
  const v = [];
  for (let i = 0; i < vertices; ++i) {
    const aT = top + i * spacing, bT = aT + spacing;
    const a = [Math.cos(aT), Math.sin(aT)], b = [Math.cos(bT), Math.sin(bT)];
    const tT = aT + Math.PI / 2;
    const c = [a[0] + Math.cos(tT) * radius, a[1] + Math.sin(tT) * radius];
    const t0 = Math.atan2(a[1] - c[1], a[0] - c[0]);
    let d = Math.atan2(b[1] - c[1], b[0] - c[0]) - t0;
    if (d < -2 * Math.PI) d += 2 * Math.PI;
    if (d > 0) d -= 2 * Math.PI;
    if (!outlineOnly) v.push([0, 0]);
    for (let k = 0; k <= divisions; ++k) {
      const th = t0 + d * k / divisions;
      v.push([c[0] + Math.cos(th) * radius, c[1] + Math.sin(th) * radius]);
    }
    if (!outlineOnly) v.push([0, 0]);
  }
  return v;
}
const SHAPES = [
  [regular(30), regular(30)],                       // circle
  [regular(3), regular(3)],                         // triangle
  [convex(3, 15, false), convex(3, 15, true)],      // "inverted triangle"
  [regular(4), regular(4)],                         // rhombus
  [convex(4, 15, false), convex(4, 15, true)],      // "star"
  [regular(5), regular(5)],                         // pentagon
  [convex(5, 15, false), convex(5, 15, true)],      // "inverted pentagon"
  [regular(6), regular(6)],                         // hexagon
  [convex(6, 15, false), convex(6, 15, true)],      // "inverted hexagon"
  [regular(7), regular(7)],                         // heptagon
  [convex(7, 15, false), convex(7, 15, true)],      // "inverted heptagon"
  [convex(8, 15, false), convex(8, 15, true)],      // "inverted octagon"
];

export function draw(ctx, W, H, view, t) {
  const { song, colors } = view;
  ctx.fillStyle = colors.backgroundCss;
  ctx.fillRect(0, 0, W, H);
  if (!song) return;

  const leftTime = t - view.scopeWidth / 2, rightTime = t;
  const m = yarnMapper(song, W, H, 0.2, 0.2, 0.2, 0.2, leftTime, rightTime);
  const active = song.parts.filter(p => p.noteCount > 0).length;
  const numShapes = Math.max(1, Math.min(active, MAX_SHAPES));
  const sx = Math.min(1, H / W) * W / 2, sy = Math.min(1, W / H) * H / 2;   // aspect, GL -> px
  ctx.lineWidth = H / 720;

  for (const n of notesInWindow(song, leftTime, rightTime)) {
    if (n.start < leftTime || n.start > rightTime) continue;
    const sounding = n.start < t && t <= n.end;
    const snum = numShapes < 2 ? pitchToTonicClass(n.pitch, colors.tonic) : n.part % numShapes;
    const pts = SHAPES[snum][sounding ? 0 : 1];
    const salience = (n.start - leftTime) / (rightTime - leftTime);
    const hsl = { ...colors.noteHsl(n, sounding), l: sounding ? salience : salience * 0.5 };
    const k = salience * 0.1, cx = m.x(n.start), cy = m.y(n.pitch);
    ctx.beginPath();
    pts.forEach(([px, py], i) => {
      const x = cx + px * k * sx, y = cy - py * k * sy;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.closePath();
    if (sounding) { ctx.fillStyle = colors.brightCss(hsl); ctx.fill(); }
    else { ctx.strokeStyle = colors.brightCss(hsl); ctx.stroke(); }
  }
}
