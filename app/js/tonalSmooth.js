// tonalSmooth.js -- MainWindow::smooth() as a pure function of song time.
//
// smooth() runs once per frame: theta' = theta_raw*a + theta*(1-a), a = 1-exp(-dt/1);
// v = lowpass(theta' - theta, time constant 0.5, gain scaled by the raw weight w);
// theta += v. Its continuous limit is a damped spring pulled toward the raw centre:
//     e = theta - theta_raw,   e'' + 2w e' + 2w e = 0
// (w = 1: e = exp(-t)(A cos t + B sin t), a ~4% overshoot). The raw centre and weight change only
// when the sounding notes change, so we precompute (theta, theta') at each change and evaluate
// the closed form in between. Like the original, theta is first restated within +-pi of the new
// raw centre at each change, so it turns the short way round the circle.

// Time constant of the coast at weight 0, as LATTICE's original drift (u' = -2u).
const COAST_TAU = 0.5;

// state (e, u = e') after dt seconds of e'' + 2w e' + 2w e = 0
export function springStep(e0, u0, w, dt) {
  if (dt <= 0) return [e0, u0];
  if (w <= 0) {                                      // no pull: coast to a stop (not 2006,
    const k = Math.exp(-dt / COAST_TAU);             // which drifts at constant velocity)
    return [e0 + u0 * COAST_TAU * (1 - k), u0 * k];
  }
  const disc = w * w - 2 * w;
  if (Math.abs(disc) < 1e-12) {                      // critical (w = 2)
    const r = -w, A = e0, B = u0 - r * A, k = Math.exp(r * dt);
    return [(A + B * dt) * k, (B + r * (A + B * dt)) * k];
  }
  if (disc < 0) {                                    // underdamped (0 < w < 2)
    const a = -w, b = Math.sqrt(-disc), A = e0, B = (u0 - a * A) / b;
    const k = Math.exp(a * dt), c = Math.cos(b * dt), s = Math.sin(b * dt);
    return [k * (A * c + B * s), k * ((a * A + b * B) * c + (a * B - b * A) * s)];
  }
  const q = Math.sqrt(disc), r1 = -w + q, r2 = -w - q;   // overdamped
  const C1 = (u0 - r2 * e0) / (r1 - r2), C2 = e0 - C1;
  const k1 = Math.exp(r1 * dt), k2 = Math.exp(r2 * dt);
  return [C1 * k1 + C2 * k2, r1 * C1 * k1 + r2 * C2 * k2];
}

const TWO_PI = 2 * Math.PI;

// changes: [{ time, raw, weight }] in time order (raw in radians; omit raw to keep the previous).
// Starts at theta0 (the original assumed the tonic, 0) at rest. Returns t -> smoothed theta.
// speed scales time (1 = the original; 2 = twice as fast; 0 = never moves): the dynamics are
// time-invariant, so running them on time * speed is exactly the faster or slower spring.
export function makeSmoother(changes, theta0 = 0, speed = 1) {
  if (!(speed > 0)) return () => theta0;
  changes = changes.map(c => ({ ...c, time: c.time * speed }));
  const T = [], TH = [], U = [], RAW = [], W = [];
  let theta = theta0, u = 0, raw = theta0, w = 1, last = -Infinity;
  for (const c of changes) {
    if (last > -Infinity) {
      const [e, du] = springStep(theta - raw, u, w, c.time - last);
      theta = raw + e; u = du;
    }
    if (c.raw !== undefined) raw = c.raw;
    if (c.weight !== undefined) w = c.weight;
    if (theta < raw - Math.PI) theta += TWO_PI;
    else if (theta > raw + Math.PI) theta -= TWO_PI;
    T.push(c.time); TH.push(theta); U.push(u); RAW.push(raw); W.push(w);
    last = c.time;
  }
  return t => {
    t *= speed;
    let lo = 0, hi = T.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (T[mid] <= t) lo = mid + 1; else hi = mid; }
    const i = lo - 1;
    if (i < 0) return theta0;
    const [e] = springStep(TH[i] - RAW[i], U[i], W[i], t - T[i]);
    return RAW[i] + e;
  };
}

// The sounding notes change only at note starts and ends. Calls fn(time, notesSounding[]) once
// per distinct time, in order, with the notes sounding for t in [time, next time).
export function forEachSoundingChange(song, fn) {
  const ev = [];
  song.notes.forEach((n, i) => { ev.push([n.start, i, 1]); ev.push([n.end, i, -1]); });
  ev.sort((a, b) => a[0] - b[0]);
  const on = new Set();
  for (let k = 0; k < ev.length;) {
    const time = ev[k][0];
    for (; k < ev.length && ev[k][0] === time; ++k) ev[k][2] > 0 ? on.add(ev[k][1]) : on.delete(ev[k][1]);
    fn(time, [...on].map(i => song.notes[i]));
  }
}
