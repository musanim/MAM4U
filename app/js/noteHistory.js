// noteHistory.js -- port of NoteHistory.cpp as a pure function of song time.
//
// The original keeps, per pitch class, a count of sounding notes and four "bands" of smoothed
// lightness, aged each frame by wall-clock delta: while the class sounds, v -> 1 with the band's
// rise time constant; otherwise v -> 0 with its fall constant. That is a first-order filter driven
// by an on/off signal, so it has a closed form. We precompute each class's "on" intervals and the
// band values at every interval boundary once per song; the value at any t is then a binary search
// and one exp(). Exact at any frame rate and on seek -- unlike the original, which reset all bands
// to zero whenever play started, and credited a note-on mid-frame with the whole frame.
//
// Classes here are absolute pitch classes (C = 0); renderers map them to tonic classes, so the
// history doesn't depend on the tonic.

// MamData.cpp: { rise, fall } time constants (s), innermost band first
export const BANDS = [
  { rise: 0.01, fall: 0.01 },
  { rise: 0,    fall: 1 },
  { rise: 1.5,  fall: 4 },
  { rise: 3,    fall: 10 },
];

const cache = new WeakMap();

function build(song) {
  const byClass = Array.from({ length: 12 }, () => []);
  for (const n of song.notes) byClass[n.pitch % 12].push(n);   // song.notes is in start order
  return byClass.map(list => {
    // merged on-intervals as a flat boundary list: T[0] on, T[1] off, T[2] on ...
    const T = [];
    for (const n of list) {
      if (T.length && n.start <= T[T.length - 1]) T[T.length - 1] = Math.max(T[T.length - 1], n.end);
      else T.push(n.start, n.end);
    }
    // value of each band at each boundary
    const V = BANDS.map(b => {
      const v = new Float64Array(T.length);
      let x = 0;
      for (let i = 0; i < T.length; ++i) {
        v[i] = x;
        if (i + 1 < T.length) x = step(x, i % 2 === 0, T[i + 1] - T[i], b);
      }
      return v;
    });
    return { T, V };
  });
}

function step(v, on, dt, b) {
  const tau = on ? b.rise : b.fall;
  const k = tau > 0 ? Math.exp(-dt / tau) : 0;
  return on ? 1 - (1 - v) * k : v * k;
}

function hist(song) {
  let h = cache.get(song);
  if (!h) { h = build(song); cache.set(song, h); }
  return h;
}

// index of the last boundary <= t, or -1
function lastBoundary(T, t) {
  let lo = 0, hi = T.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (T[mid] <= t) lo = mid + 1; else hi = mid; }
  return lo - 1;
}

// state at song time t: sounding[pc] (bool) and val[band][pc] (0..1), pc = absolute pitch class
export function historyAt(song, t) {
  const h = hist(song);
  const sounding = new Array(12).fill(false);
  const val = BANDS.map(() => new Float64Array(12));
  for (let pc = 0; pc < 12; ++pc) {
    const { T, V } = h[pc];
    const i = lastBoundary(T, t);
    if (i < 0) continue;
    const on = i % 2 === 0 && t < T[i + 1];
    sounding[pc] = on;
    BANDS.forEach((b, k) => { val[k][pc] = step(V[k][i], i % 2 === 0, t - T[i], b); });
  }
  return { sounding, val };
}
