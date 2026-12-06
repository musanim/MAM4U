// LATTICE (MainWindow::paintLattice + HexHarmonicLattice). A hexagonal lattice of tonic classes:
// a fifth to the right, a major third up-right, a minor third up-left; labelled in scale degrees.
// Sounding classes light up; for each sounding class the copy nearest the middle is "closest",
// and the lattice drifts so the centre of gravity of the closest copies moves to the middle.
//
// Song-time form. The original keeps a list of nodes that it grows (every neighbour of a node
// within 0.7 of the middle) and trims (anything beyond 1.1), all moved together each frame. Every
// node sits at its cell's lattice position plus one shared offset O, and its class is fixed by
// its cell (4*row + col, in fifths), so the state is just O and its velocity u. Grow/trim only
// decide which cells exist near the edge, where everything is drawn at brightness 1 - distance
// (black past distance 1); the closest copy of a class is always well inside 0.7. We draw what
// grow() would have made by now: cells within 0.7 and their neighbours. The original could also
// still hold cells grown earlier that have since drifted out (up to 1.1); those are at most ~0.11
// bright, and reproducing them would need the whole drift history, so they are left out.
//
// Dynamics (update(), continuous limit; cogSmooth_ is never assigned, so the target is the middle):
//   with two or more sounding classes, c = mean position of the closest copies = M + O,
//     u' = c - 2u,  O' = -u   =>  e = O + M,  e'' + 2e' + e = 0  (critically damped, 1 s)
//   otherwise u' = -2u, O' = -u (coasts to a stop).
// M changes when the sounding classes change, or when the drift makes a different copy of a
// sounding class the closest; precompute those breakpoints (the latter found by sampling and
// bisection) and evaluate the closed form between them.

import { pitchToTonicClass, hslCss } from '../colors.js';
import { forEachSoundingChange } from '../tonalSmooth.js';

export const name = 'LATTICE';
export const uses = { brightness: true, lineWidth: true, tonic: true, tracking: true };   // which Display controls apply (others are greyed out)

const S = 0.23;                                      // kScale: neighbour spacing, GL units
const H3 = Math.sqrt(3) / 2;
const LABEL = ['1', '5', '2', '6', '3', '7', '4\u266F', '1\u266F', '5\u266F', '3\u266D', '7\u266D', '4'];   // U+266F sharp, U+266D flat
// the six neighbours, in the original's direction order: (row, col) steps
const DIRS = [[0, -1], [1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0]];

export const cellClass = (r, c) => (((4 * r + c) % 12) + 12) % 12;
export const cellPos = (r, c) => [S * (c + r / 2), S * r * H3];

// The original takes the first nearest copy in its node list. Exact ties happen only while the
// lattice is still symmetric about the middle (before it first moves), so rank cells by the order
// grow() first creates them from the single starting node.
const GROW_ORDER = (() => {
  const order = new Map([['0,0', 0]]), list = [[0, 0]];
  const dist = (r, c) => Math.hypot(...cellPos(r, c));
  for (let grew = true; grew;) {
    grew = false;
    for (const [r, c] of list) {
      if (dist(r, c) >= 0.7) continue;
      const free = DIRS.find(([dr, dc]) => !order.has((r + dr) + ',' + (c + dc)));
      if (free) { const n = [r + free[0], c + free[1]]; order.set(n.join(','), list.length); list.push(n); grew = true; break; }
    }
  }
  return order;
})();
const rank = (r, c) => GROW_ORDER.get(r + ',' + c) ?? Infinity;

// the copy of class k nearest the middle, for offset O
export function closestCell(k, O) {
  const r0 = Math.round(-O[1] / (S * H3)), c0 = Math.round(-O[0] / S - r0 / 2);
  let best = null, bd = Infinity;
  for (let r = r0 - 4; r <= r0 + 4; ++r) for (let c = c0 - 8; c <= c0 + 8; ++c) {
    if (cellClass(r, c) !== k) continue;
    const [x, y] = cellPos(r, c), d = (x + O[0]) ** 2 + (y + O[1]) ** 2;
    if (d < bd - 1e-12 || (d <= bd + 1e-12 && best && rank(r, c) < rank(...best))) { bd = Math.min(d, bd); best = [r, c]; }
  }
  return best;
}
const closestSet = (classes, O) => classes.map(k => closestCell(k, O));
const sameCells = (a, b) => a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1]);

function meanPos(cells) {
  let x = 0, y = 0;
  for (const [r, c] of cells) { const p = cellPos(r, c); x += p[0]; y += p[1]; }
  return [x / cells.length, y / cells.length];
}

// state (O, u) after dt from (O0, u0), with the closest cells fixed
function evolve(O0, u0, cells, dt) {
  if (cells.length > 1) {
    const M = meanPos(cells), k = Math.exp(-dt);
    const O = [0, 0], u = [0, 0];
    for (let i = 0; i < 2; ++i) {
      const e0 = O0[i] + M[i], de0 = -u0[i], B = de0 + e0;
      O[i] = (e0 + B * dt) * k - M[i];
      u[i] = -(de0 - B * dt) * k;
    }
    return [O, u];
  }
  const k = Math.exp(-2 * dt);
  return [[O0[0] - u0[0] * (1 - k) / 2, O0[1] - u0[1] * (1 - k) / 2], [u0[0] * k, u0[1] * k]];
}

const SAMPLE = 0.02;                                 // seconds between checks for a copy switch
function buildTrack(song, tonic, speed) {
  const changes = [];
  forEachSoundingChange(song, (time, notes) => {
    changes.push({ time: time * speed, classes: [...new Set(notes.map(n => pitchToTonicClass(n.pitch, tonic)))] });
  });
  const T = [], ST = [];                              // breakpoint times and states
  let O = [0, 0], u = [0, 0];
  const end = changes.length ? changes[changes.length - 1].time + 30 : 0;
  for (let i = 0; i < changes.length; ++i) {
    const { time, classes } = changes[i];
    const until = i + 1 < changes.length ? changes[i + 1].time : end;
    let t0 = time, cells = closestSet(classes, O);
    T.push(t0); ST.push({ O, u, cells, classes });
    // walk the interval; when the closest copies change, bisect for the moment and restart there
    for (let a = 0; a < until - t0;) {
      const b = Math.min(a + SAMPLE, until - t0);
      const [Ob] = evolve(O, u, cells, b);
      if (!sameCells(closestSet(classes, Ob), cells)) {
        let lo = a, hi = b;
        while (hi - lo > 1e-7) {
          const mid = (lo + hi) / 2;
          if (sameCells(closestSet(classes, evolve(O, u, cells, mid)[0]), cells)) lo = mid; else hi = mid;
        }
        [O, u] = evolve(O, u, cells, hi);
        t0 += hi; a = 0;
        const next = closestSet(classes, O);
        if (sameCells(next, cells)) { a = SAMPLE; continue; }   // grazed a boundary
        cells = next;
        T.push(t0); ST.push({ O, u, cells, classes });
        if (T.length > 5e6) break;                    // safety
      } else a = b;
    }
    [O, u] = evolve(O, u, cells, until - t0);
  }
  return { T, ST };
}

// speed (Tonality tracking) scales time: 1 = the original, 2 = twice as fast, 0 = the tonic stays
// in the middle. The dynamics are time-invariant, so the track is built on time * speed. At 0 the
// speed-1 track still supplies the sounding classes.
const cache = new WeakMap();   // song -> Map(tonic/speed -> track)
export function latticeState(song, tonic, t, speed = 1) {
  let m = cache.get(song);
  if (!m) { m = new Map(); cache.set(song, m); }
  const s = speed > 0 ? speed : 1, key = tonic + '/' + s;
  let tr = m.get(key);
  if (!tr) {
    tr = buildTrack(song, tonic, s); m.set(key, tr);
    if (m.size > 8) m.delete(m.keys().next().value);   // dragging the slider makes many
  }
  const st = trackAt(tr, t * s);
  return speed > 0 ? st : { O: [0, 0], classes: st.classes };
}
function trackAt(tr, t) {
  const { T, ST } = tr;
  let lo = 0, hi = T.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (T[mid] <= t) lo = mid + 1; else hi = mid; }
  const i = lo - 1;
  if (i < 0) return { O: [0, 0], classes: [] };
  const s = ST[i];
  return { O: evolve(s.O, s.u, s.cells, t - T[i])[0], classes: s.classes };
}

export function draw(ctx, W, H, view, t) {
  const { song, colors } = view;
  ctx.fillStyle = colors.backgroundCss;
  ctx.fillRect(0, 0, W, H);

  const R = Math.min(W, H) / 2;                      // GL unit after aspectRatio(), kept circular
  const cx = W / 2, cy = H / 2;
  const sx = x => cx + x * R, sy = y => cy - y * R;
  const px = H / 720;
  // the original's greys are absolute (black past distance 1); flip them when inverted
  const grey = l => { l = colors.brightGrey(l); return hslCss({ h: 0, s: 0, l: colors.inverted ? 1 - l : l }); };

  const { O, classes } = song ? latticeState(song, colors.tonic, t, view.tracking ?? 1) : { O: [0, 0], classes: [] };
  const sounding = new Array(12).fill(false);
  for (const k of classes) sounding[k] = true;
  const closest = new Set(classes.map(k => closestCell(k, O).join(',')));

  // cells within 0.7 of the middle and their neighbours (what grow() makes), within distance 1
  const all = new Map();
  const rLo = Math.floor((-1 - O[1]) / (S * H3)), rHi = Math.ceil((1 - O[1]) / (S * H3));
  for (let r = rLo; r <= rHi; ++r) {
    const cLo = Math.floor((-1 - O[0]) / S - r / 2), cHi = Math.ceil((1 - O[0]) / S - r / 2);
    for (let c = cLo; c <= cHi; ++c) {
      const [x0, y0] = cellPos(r, c), x = x0 + O[0], y = y0 + O[1], d = Math.hypot(x, y);
      all.set(r + ',' + c, { r, c, x, y, d, k: cellClass(r, c), closest: closest.has(r + ',' + c) });
    }
  }
  const nodes = new Map();
  for (const [key, n] of all) {
    if (n.d >= 1) continue;
    if (n.d < 0.7 || DIRS.some(([dr, dc]) => { const m = all.get((n.r + dr) + ',' + (n.c + dc)); return m && m.d < 0.7; }))
      nodes.set(key, n);
  }

  // lines between sounding neighbours: foreground if both closest, else grey by distance
  ctx.lineWidth = 2 * px * view.lineWidth;
  ctx.lineCap = 'round';
  for (const n of nodes.values()) {
    if (!sounding[n.k]) continue;
    for (const [dr, dc] of DIRS.slice(2, 5)) {         // each pair once
      const m = nodes.get((n.r + dr) + ',' + (n.c + dc));
      if (!m || !sounding[m.k]) continue;
      ctx.strokeStyle = n.closest && m.closest ? colors.foregroundCss
        : grey(Math.max(0, 1 - Math.hypot((n.x + m.x) / 2, (n.y + m.y) / 2)));
      ctx.beginPath(); ctx.moveTo(sx(n.x), sy(n.y)); ctx.lineTo(sx(m.x), sy(m.y)); ctx.stroke();
    }
  }

  // nodes: filled (harmonic hue, darker with distance) if sounding, else background;
  // outline and label grey by distance
  const ball = 0.08 * R;
  ctx.lineWidth = 1.2 * px;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const fontPx = Math.round(0.075 * R);
  ctx.font = `${fontPx}px sans-serif`;
  // The accidental stays where centring the whole label puts it; the digit before it is nudged
  // right, which the glyphs' side bearings otherwise leave too far left (Stephen, by eye: ~3 px
  // for a sharp, ~5 px for a flat at a ~23 px font, so 0.13 and 0.22 em).
  const nudge = { '\u266F': 0.13, '\u266D': 0.22 };
  const label = (text, x, y) => {
    if (text.length < 2) { ctx.fillText(text, x, y); return; }
    const digit = text[0], acc = text.slice(1);
    const left = x - ctx.measureText(text).width / 2, dw = ctx.measureText(digit).width;
    ctx.textAlign = 'left';
    ctx.fillText(digit, left + (nudge[acc] ?? 0) * fontPx, y);
    ctx.fillText(acc, left + dw, y);
    ctx.textAlign = 'center';
  };
  for (const n of nodes.values()) {
    const g = grey(Math.max(0, 1 - n.d));
    ctx.beginPath(); ctx.arc(sx(n.x), sy(n.y), ball, 0, 2 * Math.PI);
    ctx.fillStyle = sounding[n.k]
      ? colors.brightCss({ h: colors.harmOn[n.k].h, s: 0.9, l: Math.max(0, (1 - n.d) * 0.7) })
      : colors.backgroundCss;
    ctx.fill();
    ctx.strokeStyle = g; ctx.stroke();
    ctx.fillStyle = g; label(LABEL[n.k], sx(n.x), sy(n.y));
  }
}
