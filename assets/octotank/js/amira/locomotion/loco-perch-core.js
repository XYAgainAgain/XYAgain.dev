
export const PERCH_KNOBS = {
  on: true,
  leave: true,            // When false, swim thrust releases the seals.
  anchors: 0,             // 0 auto (2 past autoSlope), or 1–2
  autoSlope: 0.26,        // rad
  gripSafety: 1.5,        // Multiple of downhill weight for the firm grip budget
  slipFirm: 2,
  wrapReach: 0.6,         // Fraction of arm length
  wrapMin: 2.09,          // rad
  wrapMax: 4.71,          // rad
  wrapGap: -0.005,        // m past arm radius. Negative presses into the rock
  wrapPressMax: 0.75,     // Fraction of arm radius. Centerline stays outside the rock
  wrapStep: 0.01,         // m
  jointShare: 0.65,       // Fraction of joint limit. Muscle map reaches about 0.7
  slipSpeed: 0.015,       // m/s
  slipWindow: 0.3,        // s
  slipDrop: 0.05,         // m
  slipUp: 0.6,
  leaveBy: 'auto',        // 'swim', 'parachute', or 'auto' (nearby lower targets parachute)
  leaveTime: 0.6,         // s
  dropRange: 0.6,         // m
  perchSettle: 0.5,       // s
  perchMinY: 0.2,         // m above floor
  restSpeed: 0.02,        // m/s after smoothing
  feet: 4,
  feetEvery: 0.5,         // s
  drape: true,
  closeCurl: 1,           // Multiple of resting curl
  closeBase: 0.2,         // rad per joint
  hold: true,
  footCurl: 0.5,          // Multiple of resting curl past the foot
};

const sub = (a, b, out) => { out[0] = a[0] - b[0]; out[1] = a[1] - b[1]; out[2] = a[2] - b[2]; return out; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function cross(a, b, out) { const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0]; out[0] = x; out[1] = y; out[2] = z; return out; }
function unit(v, out = v) { const l = Math.hypot(v[0], v[1], v[2]); if (!(l > 1e-12)) return null; out[0] = v[0] / l; out[1] = v[1] / l; out[2] = v[2] / l; return out; }

function probe(dist, p, n) {
  const d = dist(p[0], p[1], p[2], n);
  return Number.isFinite(d) && unit(n) ? d : null;
}

/* Mutates `p` onto the offset surface. Returns distance in m or null. */
function settle(dist, p, n, off) {
  let d = null;
  for (let it = 0; it < 4; it++) {
    d = probe(dist, p, n);
    if (d === null) return null;
    const e = d - off;
    if (Math.abs(e) < 2e-4) return d;
    p[0] -= n[0] * e; p[1] -= n[1] * e; p[2] -= n[2] * e;
  }
  d = probe(dist, p, n);
  return d !== null && Math.abs(d - off) < 2e-3 ? d : null;
}

export function wrapOffset(r, k = PERCH_KNOBS) {
  return Math.max(r + k.wrapGap, r * (1 - k.wrapPressMax));
}

/* `off(len)` is surface offset in m. `cap(len)` is joint budget in rad. `ang` is nondecreasing. */
export function wrapPath(dist, s, n, t, maxLen, off, k = PERCH_KNOBS, cap = null) {
  const step = Math.max(1e-3, k.wrapStep), maxN = Math.max(2, Math.ceil(maxLen / step) + 1), top = k.wrapMax;
  const pts = new Float64Array(maxN * 3), nrm = new Float64Array(maxN * 3), ang = new Float64Array(maxN);
  const p = [s[0] + n[0] * off(0), s[1] + n[1] * off(0), s[2] + n[2] * off(0)], g = [0, 0, 0], np = [n[0], n[1], n[2]], tt = [0, 0, 0], b = [0, 0, 0], w = [0, 0, 0];
  if (settle(dist, p, g, off(0)) === null) return null;
  np[0] = g[0]; np[1] = g[1]; np[2] = g[2];
  const tn = dot(t, np);
  tt[0] = t[0] - tn * np[0]; tt[1] = t[1] - tn * np[1]; tt[2] = t[2] - tn * np[2];
  if (!unit(tt)) return null;
  pts.set(p, 0); nrm.set(np, 0);
  let count = 1, angle = 0, best = 0, len = 0, back = 0;
  const axis = [0, 0, 0];
  while (count < maxN && best < top) {
    const q = [p[0] + tt[0] * step, p[1] + tt[1] * step, p[2] + tt[2] * step];
    if (settle(dist, q, g, off(len + step)) === null) break;
    // Measure convex turns as positive about n × t.
    cross(np, tt, b);
    cross(np, g, w);
    const dTurn = Math.asin(Math.max(-1, Math.min(1, dot(w, b))));
    angle += dTurn;
    if (angle < best) { back = best - angle; if (back > 0.26) break; } else back = 0;
    if (cap && angle > cap(len + step)) break;
    best = Math.max(best, angle);
    axis[0] += b[0]; axis[1] += b[1]; axis[2] += b[2];
    sub(q, p, tt);
    if (!unit(tt)) break;
    const tg = dot(tt, g);
    tt[0] -= tg * g[0]; tt[1] -= tg * g[1]; tt[2] -= tg * g[2];
    if (!unit(tt)) break;
    p[0] = q[0]; p[1] = q[1]; p[2] = q[2]; np[0] = g[0]; np[1] = g[1]; np[2] = g[2];
    len += step;
    pts.set(p, count * 3); nrm.set(np, count * 3); ang[count] = best;
    count++;
  }
  unit(axis);
  return { pts, nrm, ang, count, angle: Math.min(best, top), len, axis };
}

/* `arc0` is rest arc length in m, and `lim` gives joint limits in rad. */
export function turnCap(arc0, lim, from, k = PERCH_KNOBS, to = Infinity) {
  let s = 0;
  for (let j = 1; j < lim.length; j++) if (arc0[j] > from && arc0[j] <= to) s += lim[j] * k.jointShare;
  return s;
}

/* `rad(arc)` returns local arm radius in m. `down: null` means level rock. */
export function findFeatures(dist, c, arms, { down = null, max = 2, k = PERCH_KNOBS } = {}) {
  const found = [], yaws = [-0.7, -0.35, 0, 0.35, 0.7], pitches = [0.2, 0.55, 0.9, 1.25], g = [0, 0, 0], d = [0, 0, 0];
  for (let a = 0; a < arms.length; a++) {
    const A = arms[a];
    if (!A?.free) continue;
    const fx = A.out[0], fz = A.out[2], fl = Math.hypot(fx, fz);
    if (!(fl > 1e-6)) continue;
    const reach = k.wrapReach * A.length;
    let best = null;
    for (const yw of yaws) for (const pt of pitches) {
      const cy = Math.cos(yw), sy = Math.sin(yw), hx = (fx * cy - fz * sy) / fl, hz = (fx * sy + fz * cy) / fl;
      d[0] = hx * Math.cos(pt); d[1] = -Math.sin(pt); d[2] = hz * Math.cos(pt);
      if (dot(d, A.out) < A.rootCos) continue;
      const r0 = A.rad(0) + k.wrapGap, p = [A.root[0], A.root[1], A.root[2]];
      let tr = 0, hit = false;
      for (let it = 0; it < 64 && tr < reach; it++) {
        const dd = probe(dist, p, g);
        if (dd === null) break;
        if (dd <= r0) { hit = true; break; }
        const st = Math.max(0.004, dd - r0);
        p[0] += d[0] * st; p[1] += d[1] * st; p[2] += d[2] * st; tr += st;
      }
      if (!hit || tr < 0.02) continue;
      const dd = probe(dist, p, g);
      if (dd === null) continue;
      const s = [p[0] - g[0] * dd, p[1] - g[1] * dd, p[2] - g[2] * dd], n = [g[0], g[1], g[2]];
      const used = Math.hypot(p[0] - A.root[0], p[1] - A.root[1], p[2] - A.root[2]);
      const left = A.length - used;
      if (left < 0.05) continue;
      const path = wrapPath(dist, s, n, d, left, (l) => wrapOffset(A.rad(used + l), k), k, (l) => turnCap(A.arc0, A.lim, used, k, used + l + 0.02));
      if (!path || path.angle < k.wrapMin) continue;
      join(dist, A, path, k);
      const reach0 = Math.hypot(path.pts[0] - A.root[0], path.pts[1] - A.root[1], path.pts[2] - A.root[2]);
      // Score the arm length that contributes to wrapping, excluding the trailing segment.
      let lenTo = path.len;
      for (let i = 1; i < path.count; i++) if (path.ang[i] >= path.angle - 1e-9) { lenTo = i * k.wrapStep; break; }
      const pull = [s[0] - c[0], 0, s[2] - c[2]], pl = Math.hypot(pull[0], pull[2]);
      const oppose = down && pl > 1e-6 ? 0.5 * (1 - (pull[0] * down[0] + pull[2] * down[2]) / pl) : 0.5;
      let cross = 0;
      for (let b = 0; b < arms.length; b++) if (b !== a && arms[b]) {
        const R = arms[b].root, mx = (A.root[0] + s[0]) / 2 - R[0], mz = (A.root[2] + s[2]) / 2 - R[2];
        if (Math.hypot(mx, mz) < 0.03) cross++;
      }
      const score = (path.angle / (reach0 + lenTo)) * (0.25 + oppose) * Math.pow(0.5, cross);
      if (!best || score > best.score) best = { arm: a, contact: s, normal: n, axis: path.axis, path, used: reach0, angle: path.angle, score, dir: [d[0], d[1], d[2]] };
    }
    if (best) found.push(best);
  }
  found.sort((x, y) => y.score - x.score);
  const out = [];
  for (const f of found) {
    if (out.length >= max) break;
    const girth = 2 * arms[f.arm].rad(f.used);
    if (out.some((o) => Math.hypot(o.contact[0] - f.contact[0], o.contact[1] - f.contact[1], o.contact[2] - f.contact[2]) < girth)) continue;
    out.push(f);
  }
  return out;
}

/* Trim the lead-in in place so the arm can reach the first bend within its root limit. */
function join(dist, A, path, k) {
  const P = path.pts, g = [0, 0, 0], r = A.root;
  let k0 = 0;
  for (let i = 1; i < path.count && path.ang[i] < 0.1; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], L = Math.hypot(x - r[0], y - r[1], z - r[2]), N = Math.ceil(L / 0.01);
    let clear = true;
    for (let s = 1; s < N && clear; s++) {
      const f = s / N, d = dist(r[0] + (x - r[0]) * f, r[1] + (y - r[1]) * f, r[2] + (z - r[2]) * f, g);
      clear = !(d < A.rad(L * f) * 0.9);
    }
    if (clear && ((x - r[0]) * A.out[0] + (y - r[1]) * A.out[1] + (z - r[2]) * A.out[2]) / L >= A.rootCos) k0 = i;
  }
  if (!k0) return;
  path.pts.copyWithin(0, k0 * 3, path.count * 3); path.nrm.copyWithin(0, k0 * 3, path.count * 3); path.ang.copyWithin(0, k0, path.count);
  path.count -= k0; path.len -= k0 * k.wrapStep;
}

/* N per anchor. `weightN` is net weight in water. */
export function anchorTask(slope, weightN, anchors, minGrip, k = PERCH_KNOBS) {
  const s = Math.sin(Math.max(0, Math.min(Math.PI / 2, slope)));
  return Math.max(minGrip, (k.gripSafety * weightN * s) / Math.max(1, anchors));
}

export class SlipWatch {
  constructor(cap = 64) { this.cap = cap; this.t = new Float64Array(cap); this.c = new Float64Array(cap * 3); this.n = 0; this.head = 0; }
  clear() { this.n = 0; this.head = 0; }
  push(t, c) {
    const i = this.head;
    this.t[i] = t; this.c[i * 3] = c[0]; this.c[i * 3 + 1] = c[1]; this.c[i * 3 + 2] = c[2];
    this.head = (i + 1) % this.cap; this.n = Math.min(this.cap, this.n + 1);
  }
  /* Horizontal m/s along `dir`. 0 with at most half a window of trace. */
  along(dir, win) {
    if (this.n < 2) return 0;
    const last = (this.head - 1 + this.cap) % this.cap, t1 = this.t[last];
    let first = last;
    for (let m = 1; m < this.n; m++) { const i = (last - m + this.cap) % this.cap; if (t1 - this.t[i] > win) break; first = i; }
    const dt = t1 - this.t[first];
    if (!(dt > win * 0.5)) return 0;
    const dl = Math.hypot(dir[0], dir[2]);
    if (!(dl > 1e-6)) return 0;
    return ((this.c[last * 3] - this.c[first * 3]) * dir[0] + (this.c[last * 3 + 2] - this.c[first * 3 + 2]) * dir[2]) / dl / dt;
  }
}

/* Ignore vertical settling when checking downhill slip. */
export function slipping(watch, down, k = PERCH_KNOBS) {
  return !!down && watch.along(down, k.slipWindow) > k.slipSpeed;
}

export function slipLimit(y, y0, upY, k = PERCH_KNOBS) { return y0 - y > k.slipDrop || upY < k.slipUp; }

/* Launch requires both the leave timer and peel timer to elapse. */
export function leavePlan(t, peelTime, k = PERCH_KNOBS) {
  if (!(t >= 0)) return 'quiet';
  if (t >= Math.max(k.leaveTime, peelTime)) return 'launch';
  return t >= Math.min(peelTime, k.leaveTime) ? 'unwrap' : 'quiet';
}

/* Returns [x, 0, z, run] with run in m, or null if no edge is found. */
export function edgeDir(dist, c, h, toward = null, { bearings = 16, far = 0.5, bias = 0.15 } = {}) {
  const g = [0, 0, 0];
  let best = null, bs = Infinity;
  for (let i = 0; i < bearings; i++) {
    const th = (i / bearings) * 2 * Math.PI, dx = Math.cos(th), dz = Math.sin(th);
    let r = Infinity;
    for (let s = 0.02; s <= far; s += 0.02) if (!(dist(c[0] + dx * s, c[1] - h, c[2] + dz * s, g) <= 0.01)) { r = s; break; }
    if (r === Infinity) continue;
    const score = r - (toward ? bias * (dx * toward[0] + dz * toward[2]) : 0);
    if (score < bs) { bs = score; best = [dx, 0, dz, r]; }
  }
  return best;
}

/* `down` is null on level rock. */
export function downhill(n) {
  const l = Math.hypot(n[0], n[2]), slope = Math.atan2(l, Math.max(1e-9, n[1]));
  return { down: l > 1e-3 ? [n[0] / l, 0, n[2] / l] : null, slope };
}
