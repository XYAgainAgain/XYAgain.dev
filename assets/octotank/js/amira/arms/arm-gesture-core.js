
export const GESTURE_KNOBS = {
  on: false,
  calm: 1,               // 0–1
  drape: false,
  gap: 8,                // s
  gapPerch: 10,          // s
  max: 2,                // max concurrent, non-adjacent
  refract: 20,           // s
  kinds: { curl: 1, reach: 1, resettle: 1, wave: 1 },   // relative pick weights
  speed: 0.06,           // m/s max tip speed
  curlTurns: 1,          // full turns
  curlFrom: 0.7,         // 0–1 arm fraction
  curlPow: 1.5,
  curlRise: [1.5, 3],    // s [min, max]
  curlHold: [0, 1.5],
  curlFall: [2, 3.5],
  waveAmp: 0.12,         // rad/joint
  waveWidth: 0.3,        // 0–1 arm fraction
  waveTime: [5, 7],      // s [min, max]
  waveRamp: 0.25,        // 0–0.5
  lift: 0.03,            // m
  shift: 0.12,           // rad
  resettleStep: [1.5, 2.5],// s [min, max] per phase
  reachRange: 0.3,       // m
  reachAim: 0.7,         // 0–1
  reachRise: [2, 3],
  reachHold: [1, 1.6],   // s [min, max]
  reachFall: [2.5, 3.5],
  reachFeel: 0.6,        // 0–1 of rise
  front: 2,              // pick weight for anterior arms
  view: 0.5,
  attend: 1,
  cutFall: 1.8,          // s
  cutAfter: 0.25,        // s
  cutFrom: 0.1,
  clearFor: 1,           // s
};

const FRONT = new Set([0, 1, 6, 7]);

export function minJerk(u) {
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  return u * u * u * (10 + u * (-15 + 6 * u));
}

/* 0–1 minimum-jerk envelope over rise, hold, and fall. */
export function envelope(t, rise, hold, fall) {
  if (!(t > 0)) return 0;
  if (t < rise) return minJerk(t / rise);
  if (t <= rise + hold) return 1;
  return 1 - minJerk((t - rise - hold) / Math.max(1e-6, fall));
}

export function drawGap(rng, mean) {
  return mean / 2 - (mean / 2) * Math.log(1 - Math.min(0.999999, rng()));
}

function bump(z) {
  const q = 1 - 4 * z * z;
  return q > 0 ? q * q * q : 0;
}

/* Builds gesture goal from spec { type, from, dir: [du, dv], ... }; stretches duration to cap tip speed. */
export function makeGesture(spec, len, lim, k = GESTURE_KNOBS) {
  const S = len.length, type = spec.type, from = Math.max(0, Math.min(S - 1, spec.from | 0));
  const dir = spec.dir, dl = Math.hypot(dir[0], dir[1]);
  if (!(dl > 1e-9) || !['curl', 'wave', 'resettle', 'reach'].includes(type)) return null;
  const g = {
    kind: 'gesture', type, t: 0, w: 0, from, du: dir[0] / dl, dv: dir[1] / dl,
    shape: new Float64Array(S * 2), D: new Float64Array(S * 2), arc: new Float64Array(S), L: 0, cut: -1, cutW: 0, stretch: 1, handed: false, k,
  };
  let a = 0;
  for (let j = 0; j < S; j++) { g.arc[j] = a; a += len[j]; }
  g.L = a;
  if (type === 'curl') {
    const j0 = Math.max(from, Math.ceil(k.curlFrom * S)), turn = k.curlTurns * 2 * Math.PI;
    let sw = 0;
    for (let j = j0; j < S; j++) sw += Math.pow((j - j0 + 1) / (S - j0), k.curlPow);
    for (let j = j0; j < S; j++) {
      const m = Math.min(0.9 * lim[j], turn * Math.pow((j - j0 + 1) / (S - j0), k.curlPow) / Math.max(1e-9, sw));
      g.shape[j * 2] = g.du * m; g.shape[j * 2 + 1] = g.dv * m;
    }
    g.rise = spec.rise; g.hold = spec.hold; g.fall = spec.fall;
  } else if (type === 'reach') {
    if (!spec.shape || spec.shape.length < S * 2) return null;
    for (let j = 0; j < S; j++) {
      const u = spec.shape[j * 2], v = spec.shape[j * 2 + 1], m = Math.hypot(u, v), f = m > 0.9 * lim[j] ? 0.9 * lim[j] / m : 1;
      if (!Number.isFinite(m)) return null;
      g.shape[j * 2] = u * f; g.shape[j * 2 + 1] = v * f;
    }
    g.rise = spec.rise; g.hold = spec.hold; g.fall = spec.fall;
  } else if (type === 'wave') {
    g.run = spec.run; g.ramp = k.waveRamp; g.amp = k.waveAmp; g.width = k.waveWidth;
  } else {
    // Middle-third arch raised by k.lift.
    const jA = Math.max(from + 1, Math.round(S / 3)), jB = Math.round(2 * S / 3), jM = Math.round((jA + jB) / 2), half = Math.max(1e-3, g.arc[jM] - g.arc[jA]);
    const b = Math.asin(Math.min(0.9, k.lift / half));
    const put = (j, m) => { if (j >= from && j < S) { g.shape[j * 2] -= g.du * m; g.shape[j * 2 + 1] -= g.dv * m; } };
    put(jA - 1, b / 2); put(jA, b / 2); put(jM, -b); put(jM - 1, -b / 2); put(jM + 1, -b / 2); put(jB - 1, b / 2); put(jB, b / 2);
    g.over = new Float64Array(S * 2);
    const ox = -g.dv * (spec.side ?? 1), oy = g.du * (spec.side ?? 1), n0 = Math.min(from, jA - 1), nj = Math.max(1, jA - n0);
    for (let j = n0; j < jA; j++) { g.over[j * 2] = ox * k.shift / nj; g.over[j * 2 + 1] = oy * k.shift / nj; }
    g.step = spec.step;
  }
  g.stretch = stretchFor(g, len, k.speed);
  g.dur = duration(g);
  return g;
}

export function duration(g) {
  const s = g.stretch;
  if (g.type === 'curl' || g.type === 'reach') return (g.rise + g.hold + g.fall) * s;
  if (g.type === 'wave') return g.run * s;
  return 4 * g.step * s;
}

/* Writes bend deltas to out; returns 0–1 weight at time t. */
export function gestureAt(g, t, out = g.D) {
  const S = g.shape.length / 2, u = t / g.stretch;
  out.fill(0);
  if (g.type === 'curl' || g.type === 'reach') {
    out.set(g.shape);
    return envelope(u, g.rise, g.hold, g.fall);
  }
  if (g.type === 'wave') {
    const p = Math.min(1, Math.max(0, u / g.run)), c = -g.width / 2 + p * (1 + g.width), r = g.ramp;
    for (let j = g.from; j < S; j++) {
      const x = g.arc[j] / g.L, m = g.amp * (0.25 + 0.75 * x) * bump((x - c) / g.width);
      out[j * 2] = g.du * m; out[j * 2 + 1] = g.dv * m;
    }
    return envelope(u, g.run * r, g.run * (1 - 2 * r), g.run * r);
  }
  // 4 phases: lift, shift sideways, lower, and release.
  const s = g.step, lift = u < 2 * s ? 1 : 1 - minJerk((u - 2 * s) / s), over = minJerk((u - s) / s);
  for (let a = 0; a < S * 2; a++) out[a] = g.shape[a] * lift + g.over[a] * over;
  return u < s ? minJerk(u / s) : u < 3 * s ? 1 : 1 - minJerk((u - 3 * s) / s);
}

export function weightAt(g, t, k = GESTURE_KNOBS) {
  if (g.cut < 0) return gestureAt(g, t);
  gestureAt(g, g.cut);
  return Math.max(0, g.cutW * (1 - minJerk((t - g.cut) / k.cutFall)));
}

export function cutGesture(g, k = GESTURE_KNOBS) {
  if (g.cut >= 0) return;
  g.cutW = gestureAt(g, g.t);
  g.cut = g.t;
  g.dur = g.t + k.cutFall;
}

/* Straight-arm tip position from bends B (root +Z, no twist); mirrors poseFromBends. */
export function tipOf(B, len, out = [0, 0, 0]) {
  const d = [0, 0, 1], u = [1, 0, 0], v = [0, 1, 0];
  out[0] = out[1] = out[2] = 0;
  for (let j = 0; j < len.length; j++) {
    const ku = B[j * 2], kv = B[j * 2 + 1], phi = Math.hypot(ku, kv);
    if (phi > 1e-12) {
      const ex = (ku * u[0] + kv * v[0]) / phi, ey = (ku * u[1] + kv * v[1]) / phi, ez = (ku * u[2] + kv * v[2]) / phi;
      const c = Math.cos(phi), s = Math.sin(phi), ue = ku / phi, ve = kv / phi;
      const nx = c * ex - s * d[0], ny = c * ey - s * d[1], nz = c * ez - s * d[2];
      d[0] = c * d[0] + s * ex; d[1] = c * d[1] + s * ey; d[2] = c * d[2] + s * ez;
      u[0] += ue * (nx - ex); u[1] += ue * (ny - ey); u[2] += ue * (nz - ez);
      v[0] += ve * (nx - ex); v[1] += ve * (ny - ey); v[2] += ve * (nz - ez);
    }
    out[0] += d[0] * len[j]; out[1] += d[1] * len[j]; out[2] += d[2] * len[j];
  }
  return out;
}

/* m/s peak tip speed on a straight arm, sampled every `step` s. */
export function peakTipSpeed(g, len, step = 1 / 30) {
  const S = len.length, B = new Float64Array(S * 2), D = new Float64Array(S * 2), p = [0, 0, 0], q = [0, 0, 0];
  let best = 0, first = true;
  for (let t = 0; t <= g.dur + 1e-9; t += step) {
    const w = g.cut < 0 ? gestureAt(g, t, D) : 0;
    for (let a = 0; a < S * 2; a++) B[a] = w * D[a];
    tipOf(B, len, q);
    if (!first) best = Math.max(best, Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) / step);
    p[0] = q[0]; p[1] = q[1]; p[2] = q[2]; first = false;
  }
  return best;
}

function stretchFor(g, len, cap) {
  g.stretch = 1; g.dur = duration(g);
  const v = peakTipSpeed(g, len);
  return cap > 0 && v > cap ? v / cap : 1;
}

export function freeFrom(touched, S) {
  for (let j = S - 1; j >= 0; j--) if (touched[j]) return j + 1;
  return 0;
}

export function kindsFor({ touched, sealed, S, surface }, k = GESTURE_KNOBS) {
  const free = freeFrom(touched, S), sealFrom = freeFrom(sealed, S), out = [];
  if (k.kinds.curl > 0 && free <= Math.ceil(k.curlFrom * S) - 1 && S - Math.ceil(k.curlFrom * S) >= 3) out.push('curl');
  if (k.kinds.wave > 0 && free <= Math.floor(0.6 * S)) out.push('wave');
  let mid = false;
  for (let j = Math.round(S / 3); j < Math.round(2 * S / 3); j++) if (touched[j]) mid = true;
  if (k.kinds.resettle > 0 && mid && sealFrom <= Math.round(S / 3) - 1) out.push('resettle');
  if (k.kinds.reach > 0 && surface && free <= Math.ceil(2 * S / 3)) out.push('reach');
  return out;
}

/* Schedules non-adjacent gestures on ring of `ring` arms; caller supplies candidates and reports ends. */
export class GestureClock {
  constructor(rng, k = GESTURE_KNOBS, ring = 8) {
    this.rng = rng; this.k = k; this.ring = ring;
    this.due = NaN; this.running = new Set(); this.lastEnd = new Map();
  }

  arm(t, gap) { this.due = t + drawGap(this.rng, gap); }

  ready(t) { return Number.isFinite(this.due) && t >= this.due && this.running.size < this.k.max; }

  /* Picks { arm, kind } or null from [{ arm, weight, kinds }]. */
  pick(t, cands) {
    const k = this.k, near = (a) => this.running.has((a + 1) % this.ring) || this.running.has((a + this.ring - 1) % this.ring);
    const ok = cands.filter((c) => c.kinds.length && !this.running.has(c.arm) && !near(c.arm) && !(t - (this.lastEnd.get(c.arm) ?? -Infinity) < k.refract) && c.weight > 0);
    if (!ok.length) return null;
    let sum = 0;
    for (const c of ok) sum += c.weight;
    let r = this.rng() * sum, c = ok[ok.length - 1];
    for (const x of ok) { r -= x.weight; if (r <= 0) { c = x; break; } }
    let ks = 0;
    for (const kind of c.kinds) ks += k.kinds[kind] ?? 0;
    let q = this.rng() * ks, kind = c.kinds[c.kinds.length - 1];
    for (const x of c.kinds) { q -= k.kinds[x] ?? 0; if (q <= 0) { kind = x; break; } }
    return { arm: c.arm, kind };
  }

  started(a, t, gap) { this.running.add(a); this.due = t + drawGap(this.rng, gap); }

  ended(a, t) { if (this.running.delete(a)) this.lastEnd.set(a, t); }

  clear() { this.running.clear(); this.due = NaN; }

  forget() { this.clear(); this.lastEnd.clear(); }
}

/* Pick weight from root outward n and optional unit look vector. */
export function armWeight(a, n, look, k = GESTURE_KNOBS) {
  let w = FRONT.has(a) ? k.front : 1;
  w += k.view * Math.max(0, (n[1] + n[2]) / Math.SQRT2);
  if (look) w += k.attend * Math.max(0, n[0] * look[0] + n[1] * look[1] + n[2] * look[2]);
  return w;
}

export function gestureTargets(arm, T, K, dt) {
  const g = arm.goal, S = arm.n - 1, iT = arm.idleT, ak = arm.knobs, k = g.k ?? GESTURE_KNOBS;
  K.fill(ak.stiffIdle);
  if (ak.muscle) arm.actBump.set(arm.actIdle);
  const tw = arm.twistAim, ti = arm.twistIdle;
  for (let j = 0; j < S; j++) tw[j] = ti[j];
  if (g.t >= g.dur) {
    T.set(iT);
    g.w = 0;
    arm._lastKind = 'gesture';
    arm.goal = null;
    return 0;
  }
  // The resettle hands its final direction to idle aim as the gesture fades, so it settles at the new heading.
  if (g.type === 'resettle' && !g.handed && g.cut < 0 && k.shift > 0 && g.t >= 3 * g.step * g.stretch) {
    g.handed = true;
    const X = arm.X, i = Math.min(arm.n - 1, Math.round(ak.wanderReach * (arm.n - 1))) * 3;
    if (Number.isFinite(X[i] + X[i + 1] + X[i + 2])) for (let a = 0; a < 3; a++) arm.wanderPick[a] = X[i + a];
    arm.wanderAt = Math.max(arm.wanderAt, arm.time + ak.wanderMin);
  }
  g.w = weightAt(g, g.t, k);
  const D = g.D;
  for (let a = 0; a < S * 2; a++) T[a] = iT[a] + D[a];
  return 0;
}
