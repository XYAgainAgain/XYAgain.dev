
import { REFLEX_KNOBS, recoilTime } from './reflex-core.js';

function finite3(p) { return !!p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]); }

/* Invalid coordinates, normals, or segment indices return null. */
export function makePlant(arm, p, n, seg) {
  const S = arm.n - 1, nl = finite3(n) ? Math.hypot(n[0], n[1], n[2]) : 0;
  if (!finite3(p) || !(nl > 1e-9) || !Number.isInteger(seg) || seg < 0 || seg >= S) return null;
  const nx = n[0] / nl, ny = n[1] / nl, nz = n[2] / nl;
  return {
    kind: 'plant', t: 0, seg, point: [p[0], p[1], p[2]], normal: [nx, ny, nz], target: [0, 0, 0],
    // Aim below the surface to turn the suckers into it.
    face: [p[0] - nx * 0.05, p[1] - ny * 0.05, p[2] - nz * 0.05], lamTo: seg, e: 0, init: false, span0: 0, c0: 0,
  };
}

/* Writes lamGoal through seg using the reach's stretch ramp. */
export function plantStretch(arm, chord, seg = arm.goal?.seg ?? 0) {
  const k = arm.knobs, len0 = arm.len0, arc0 = arm.arc0, lamMax = arm.lamMax, G = arm.lamGoal;
  const S = arm.n - 1, top = Math.max(0, Math.min(S - 1, seg)), end = arc0[top + 1] || 1e-9;
  const span = (e) => {
    let s = 0;
    for (let j = 0; j <= top; j++) {
      const w = 1 - k.stretchFall * (arc0[j] + len0[j] / 2) / end;
      s += len0[j] * Math.max(k.stretchMin, Math.min(lamMax[j], 1 + e * w));
    }
    return s;
  };
  let lo = -2, hi = 2 * Math.max(1, k.stretchMax ?? 2), e;
  const c = Number.isFinite(chord) ? chord : span(0);
  if (c <= span(lo)) e = lo;
  else if (c >= span(hi)) e = hi;
  else {
    for (let it = 0; it < 40; it++) { const m = (lo + hi) / 2; if (span(m) < c) lo = m; else hi = m; }
    e = (lo + hi) / 2;
  }
  for (let j = 0; j <= top; j++) {
    const w = 1 - k.stretchFall * (arc0[j] + len0[j] / 2) / end;
    G[j] = Math.max(k.stretchMin, Math.min(lamMax[j], 1 + e * w));
  }
  if (arm.goal?.kind === 'plant') arm.goal.e = e;
  return e;
}

export function aimSuckersAt(arm, f, ci, dt) {
  if (typeof arm.aimSuckers === 'function') return arm.aimSuckers(f, ci, dt);
  if (typeof arm._aimSuckers === 'function') return arm._aimSuckers(f, ci, dt);
}

/* Returns the grip weight. */
export function plantTargets(arm, T, K, dt) {
  const g = arm.goal, k = arm.knobs, F = arm.frame, S = arm.n - 1;
  const seg = Math.max(0, Math.min(S - 1, g.seg)), gi = seg + 1, r = arm.rad[seg], X = arm.X, n = g.normal;
  if (!g.init) {
    // Seed the foot from the live segment end and preserve its slack.
    const qx = X[gi * 3], qy = X[gi * 3 + 1], qz = X[gi * 3 + 2];
    if (Number.isFinite(qx + qy + qz)) {
      const h = (qx - g.point[0]) * n[0] + (qy - g.point[1]) * n[1] + (qz - g.point[2]) * n[2];
      g.point[0] = qx - n[0] * h; g.point[1] = qy - n[1] * h; g.point[2] = qz - n[2] * h;
    }
    let span = 0;
    for (let j = 0; j <= seg; j++) span += arm.len0[j] * arm.lam[j];
    g.span0 = span;
    g.c0 = Math.hypot(g.point[0] + n[0] * r - F.p[0], g.point[1] + n[1] * r - F.p[1], g.point[2] + n[2] * r - F.p[2]);
    g.init = true;
  }
  // Use the live radius so the target agrees with contact.
  g.target[0] = g.point[0] + n[0] * r; g.target[1] = g.point[1] + n[1] * r; g.target[2] = g.point[2] + n[2] * r;
  arm.gripAt = gi;
  const dx = g.target[0] - F.p[0], dy = g.target[1] - F.p[1], dz = g.target[2] - F.p[2], D = Math.hypot(dx, dy, dz);
  plantStretch(arm, Math.max(D, g.span0 + D - g.c0), seg);
  if (D > 1e-6 && typeof arm._aim === 'function') arm._aim(dx / D, dy / D, dz / D, 1, T);
  // Replace the aim beyond the foot so it cannot lift the free end.
  if (arm.footCurl > 0 && arm.footGoal === g && typeof arm._curl === 'function') for (let j = gi; j < S; j++) { T[j * 2] = 0; T[j * 2 + 1] = 0; arm._curl(j, T, arm.footCurl); }
  for (let j = 0; j < S; j++) K[j] = j <= seg ? k.stiffBehind : k.stiffDrag;
  aimSuckersAt(arm, g.face, gi, dt);
  arm.w = 1;
  arm.gw = 1;
  return 1;
}


function unit3(x, y, z, out, fx = 0, fy = -1, fz = 0) {
  const l = Math.hypot(x, y, z);
  if (l > 1e-9 && Number.isFinite(l)) { out[0] = x / l; out[1] = y / l; out[2] = z / l; }
  else { out[0] = fx; out[1] = fy; out[2] = fz; }
  return out;
}

/* spread is in rad from −v. */
export function trailDir(d, v, spread, out) {
  const b = unit3(-v[0], -v[1], -v[2], out);
  const bx = b[0], by = b[1], bz = b[2], c = d[0] * bx + d[1] * by + d[2] * bz;
  let ox = d[0] - c * bx, oy = d[1] - c * by, oz = d[2] - c * bz, ol = Math.hypot(ox, oy, oz);
  if (!(ol > 1e-6)) {
    ox = Math.abs(by) < 0.9 ? -bz : 0; oy = Math.abs(by) < 0.9 ? 0 : bz; oz = Math.abs(by) < 0.9 ? bx : -by;
    ol = Math.hypot(ox, oy, oz) || 1;
  }
  const cs = Math.cos(spread), sn = Math.sin(spread);
  return unit3(bx * cs + (ox / ol) * sn, by * cs + (oy / ol) * sn, bz * cs + (oz / ol) * sn, out);
}

/* down is in rad below world horizontal. */
export function spreadDir(d, down, out) {
  const l = Math.hypot(d[0], d[2]);
  if (!(l > 1e-6)) { out[0] = 0; out[1] = -1; out[2] = 0; return out; }
  const c = Math.cos(down), s = Math.sin(down);
  out[0] = (d[0] / l) * c; out[1] = -s; out[2] = (d[2] / l) * c;
  return out;
}

/* stiff and tip scale stiffBehind. Null tip uses stiffDrag. */
export function makeTrail(v, spread = 0.35, stiff = 0.3, tip = null) {
  return { kind: 'trail', t: 0, v: [v[0], v[1], v[2]], spread, stiff, tip };
}

/* down is in rad. The goal owns its copy of the world-space unit vector aim. */
export function makeSpread(down = 0.5, aim = null) {
  return { kind: 'spread', t: 0, down, aim: aim ? [aim[0], aim[1], aim[2]] : null };
}

export function makeTuck(curl = 2) {
  return { kind: 'tuck', t: 0, curl };
}

const _dir = [0, 0, 0];

function trailingStiffness(arm, K, base, from, tip = arm.knobs.stiffDrag) {
  const S = arm.n - 1, L = arm.length, D = arm.dragGoal;
  for (let j = 0; j < S; j++) {
    const s = (arm.arc0[j] + arm.len0[j] / 2) / L, distal = s >= from;
    K[j] = distal ? tip : base;
    D[j] = distal ? 1 : 0;
  }
}

export function trailTargets(arm, T, K) {
  const g = arm.goal, k = arm.knobs;
  trailDir(arm.frame.d, g.v, g.spread, _dir);
  arm._aim(_dir[0], _dir[1], _dir[2], 1, T);
  trailingStiffness(arm, K, k.stiffBehind * g.stiff, 0.5, Number.isFinite(g.tip) ? k.stiffBehind * g.tip : k.stiffDrag);
  return 0;
}

export function spreadTargets(arm, T, K) {
  const g = arm.goal, k = arm.knobs;
  if (g.aim) { _dir[0] = g.aim[0]; _dir[1] = g.aim[1]; _dir[2] = g.aim[2]; } else spreadDir(arm.frame.d, g.down, _dir);
  arm._aim(_dir[0], _dir[1], _dir[2], 1, T);
  trailingStiffness(arm, K, k.stiffBehind * 0.2, 0.6);
  return 0;
}

export function tuckTargets(arm, T, K) {
  const g = arm.goal, k = arm.knobs, S = arm.n - 1;
  for (let j = 0; j < S; j++) { arm._curl(j, T, g.curl); K[j] = k.stiffIdle * 2; }
  return 0;
}

/* Merged into the locomotion knobs. */
export const SWIM_ARM_KNOBS = {
  swimArms: true,         // False selects trail for jets and tuck for swims.
  bundle: 0.5,            // 0–1, bundled Abdopus to spread Octopus (Huffard 2006; Octopus secondhand)
  bundleMax: 1.1,         // rad from −v at bundle 1
  bundleClose: 0.6,       // fraction of knee offset at bundle 0
  knee: 0.5,              // fraction of arm length
  wakeLag: 5,             // s
  wakeGap: 0.01,          // m
  wakeJump: 0.1,          // m per tick
  flatOut: 0.6,           // rad from −v in open water
  fanMin: 0.25,           // fraction of flatOut for backward-facing roots
  flatDown: 0.15,         // rad below the body plane
  flatClose: 0.6,         // fraction of knee offset in open water
  closeMax: 0.85,
  undulate: 0,            // m at the tip (Hanlon et al. 2010)
  undulateWave: 0.25,     // m
  armPump: true,          // Medusoid jetting (Huffard 2006)
  pumpAmp: 0.5,           // 0–1
  pumpAngle: 1,           // rad at full pump amplitude
  pumpRoom: 0.04,         // m of clearance 0.3 m back. Zero bypasses the gate.
  pumpLag: 0,             // fraction of a pulse
  pumpClose: 0.4,         // fraction of a pulse, 0.29–0.4 (Kazakidi et al. 2015)
  pumpPerArm: true,
  pumpAxisCone: 0.09,     // rad from the travel axis
  pumpTune: true,
  pumpGainMax: 1.2,
  pumpLeadMax: 0.3,       // fraction of a pulse
  pumpLearn: 0.3,
  pumpPool: 0.75,         // 0 fits each arm alone. 1 uses the pooled fit.
  pumpBend: 1,            // fraction of swing (Kazakidi et al. 2015)
  pumpTip: 0.1,           // fraction of stiffBehind at full pump amplitude
  pumpTouch: 0.3,         // s to recover after contact. Zero bypasses the gate.
  pumpStagger: 0.06,      // s of phase offset, set within two frames at 25 Hz (Kazakidi et al. 2015)
  armStiff: 1,            // fraction of stiffBehind through the knee
  armTip: 0.1,            // fraction of stiffBehind past the knee
  poseTau: 0.12,          // s
  turnShare: 0.65,        // fraction of each joint's limit
  rootShare: 0.8,         // fraction of the root bend limit
  // Per-arm offsets are design values.
  armVary: 1,
  varySeed: 0x41D12A,
  varyOpen: 0.3,          // ± fraction of the base opening
  varyLift: 0.35,         // ± rad
  varyReach: 0.12,        // fraction of post-knee length
  tipSplay: 0.5,          // fraction of knee offset (Mather and Alupay 2016)
  tipFrom: 0.55,          // fraction of arm length
  sway: 0.3,              // fraction of knee offset
  swayWave: 0.45,         // m
  varyLag: 0.6,           // fraction of poseTau
  tipLag: 2,              // additional multiple of poseTau at the tip
  varyIn: 0.3,            // m along the path from launch
  varyRoom: 0.08,         // m of wake clearance
  varyEffort: 0,          // fraction of variation removed at vJetMax
  proxVary: 1,            // weight of proximal variation relative to armVary
  varyBow: 0.16,          // fraction of root-to-knee length
  swimEase: 0.3,          // m from launch. Zero skips easing.
  swimEaseRoom: 0.03,     // m of penetration for full tuck at launch
};

/* step, ds, and reach are in m. Distance sampling preserves wake length across speeds. */
export class Wake {
  constructor({ cap = 320, step = 0.004, ds = 0.01, reach = 1.2 } = {}) {
    this.cap = cap; this.step = step; this.ds = ds; this.M = Math.ceil(reach / ds);
    this.P = new Float64Array(cap * 3); this.T = new Float64Array(cap);
    this.E = new Float64Array((this.M + 1) * 3);
    this.R = new Float64Array(this.M + 1).fill(10);
    this.ext = [0, -1, 0];
    this.head = 0; this.count = 0; this.length = 0; this._fresh = true;
  }

  clear() { this.count = 0; this.head = 0; this.length = 0; this._fresh = true; this.E.fill(0); this.R.fill(10); }

  _at(k) { return (this.head - 1 - k + 2 * this.cap) % this.cap; }

  push(c, t) {
    if (!finite3(c) || !Number.isFinite(t)) return;
    if (this.count) {
      const j = this._at(0) * 3, P = this.P;
      if (Math.hypot(c[0] - P[j], c[1] - P[j + 1], c[2] - P[j + 2]) < this.step) return;
    }
    const o = this.head * 3;
    this.P[o] = c[0]; this.P[o + 1] = c[1]; this.P[o + 2] = c[2]; this.T[this.head] = t;
    this.head = (this.head + 1) % this.cap;
    this.count = Math.min(this.count + 1, this.cap);
  }

  /* lag and now are in s. Returns NaN coordinates for an empty wake. */
  at(lag, now, out) {
    const P = this.P, T = this.T, q = now - lag;
    if (!this.count) { out[0] = out[1] = out[2] = NaN; return out; }
    for (let k = 0; k < this.count; k++) {
      const j = this._at(k);
      if (T[j] > q && k + 1 < this.count) continue;
      const i = k > 0 ? this._at(k - 1) : j, span = T[i] - T[j], f = span > 1e-12 ? clamp01((q - T[j]) / span) : 0;
      for (let a = 0; a < 3; a++) out[a] = P[j * 3 + a] + (P[i * 3 + a] - P[j * 3 + a]) * f;
      return out;
    }
    return out;
  }

  /* lag is in s. dir is a unit vector. */
  update(c, t, lag, dir) {
    const E = this.E, P = this.P, ds = this.ds, M = this.M;
    E[0] = E[1] = E[2] = 0;
    let px = c[0], py = c[1], pz = c[2], s0 = 0, i = 1;
    for (let k = 0; k < this.count && i <= M; k++) {
      const j = this._at(k);
      if (!(t - this.T[j] <= lag)) break;
      const qx = P[j * 3], qy = P[j * 3 + 1], qz = P[j * 3 + 2], L = Math.hypot(qx - px, qy - py, qz - pz);
      if (!(L > 1e-9)) continue;
      for (; i <= M && i * ds <= s0 + L; i++) {
        const f = (i * ds - s0) / L;
        E[i * 3] = px + (qx - px) * f - c[0]; E[i * 3 + 1] = py + (qy - py) * f - c[1]; E[i * 3 + 2] = pz + (qz - pz) * f - c[2];
      }
      s0 += L; px = qx; py = qy; pz = qz;
    }
    this.length = s0;
    const full = i > M, end = full ? M * ds : s0, ex = full ? E[M * 3] : px - c[0], ey = full ? E[M * 3 + 1] : py - c[1], ez = full ? E[M * 3 + 2] : pz - c[2];
    const t3 = _wr;
    // Ease the extension direction because old samples expire between ticks.
    const b = this.back(Math.max(0, end - 0.25), _wq), bl = Math.hypot(ex - b[0], ey - b[1], ez - b[2]), g = bl > 1e-9 ? clamp01((end - 0.1) / 0.2) / bl : 0;
    unit3((ex - b[0]) * g - dir[0] * (1 - g * bl), (ey - b[1]) * g - dir[1] * (1 - g * bl), (ez - b[2]) * g - dir[2] * (1 - g * bl), t3, -dir[0], -dir[1], -dir[2]);
    const x = this.ext, f = this._fresh ? 1 : 0.1;
    this._fresh = false;
    unit3(x[0] + (t3[0] - x[0]) * f, x[1] + (t3[1] - x[1]) * f, x[2] + (t3[2] - x[2]) * f, x, t3[0], t3[1], t3[2]);
    for (; i <= M; i++) { const r = i * ds - s0; E[i * 3] = ex + x[0] * r; E[i * 3 + 1] = ey + x[1] * r; E[i * 3 + 2] = ez + x[2] * r; }
    return this;
  }

  measure(c, distance) {
    const E = this.E, R = this.R;
    for (let i = 0; i <= this.M; i++) { const d = distance(c[0] + E[i * 3], c[1] + E[i * 3 + 1], c[2] + E[i * 3 + 2]); R[i] = Number.isFinite(d) ? d : 10; }
    return this;
  }

  /* Reads the last measurement at s m back. Clamps to the table's end. */
  roomAt(s) {
    const R = this.R, u = Math.min(this.M, Math.max(0, s) / this.ds), i = Math.min(this.M - 1, Math.floor(u)), f = u - i;
    return R[i] + (R[i + 1] - R[i]) * f;
  }

  /* Writes the offset from the last update's centroid at s m back. */
  back(s, out) {
    const E = this.E, ds = this.ds, M = this.M, u = Math.max(0, s) / ds;
    if (u >= M) { const r = (u - M) * ds, x = this.ext; for (let a = 0; a < 3; a++) out[a] = E[M * 3 + a] + x[a] * r; return out; }
    const i = Math.floor(u), f = u - i;
    for (let a = 0; a < 3; a++) out[a] = E[i * 3 + a] + (E[i * 3 + 3 + a] - E[i * 3 + a]) * f;
    return out;
  }

  /* Unit tangent at s m back, averaged over 12 cm to filter shell wobble. */
  tangent(s, out) {
    const h = 0.06, a = this.back(Math.max(0, s - h), _wq), b = this.back(Math.max(0, s - h) + 2 * h, _wr);
    return unit3(a[0] - b[0], a[1] - b[1], a[2] - b[2], out, -this.ext[0], -this.ext[1], -this.ext[2]);
  }
}

const _wq = [0, 0, 0], _wr = [0, 0, 0];
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/* The caller refreshes src in place each tick. room is 0–1, flare is in rad, and S is in m. */
function makeSwimGoal(kind, src) {
  if (!src?.wake || !finite3(src.c) || !finite3(src.v) || !finite3(src.up) || !src.k) return null;
  return { kind, t: 0, src, X: null };
}
export const makeStream = (src) => makeSwimGoal('stream', src);
export const makeFlat = (src) => makeSwimGoal('flat', src);

/* Writes the aim and opening side. Returns the opening in rad. */
export function swimBase(flat, d, p, src, out, side = [0, 0, 0]) {
  const k = src.k, v = src.v;
  let th;
  if (!flat) {
    th = clamp01(k.bundle) * k.bundleMax;
    trailDir(d, v, Math.PI / 2, side);
  } else {
    const fan = clamp01(0.5 + 0.5 * (d[0] * v[0] + d[1] * v[1] + d[2] * v[2])), lo = clamp01(k.fanMin ?? 0);
    th = k.flatOut * clamp01(src.room ?? 1) * (lo + (1 - lo) * fan);
    const c = src.c, U = upAcross(src, _ua), ux = U[0], uy = U[1], uz = U[2];
    const lx = uy * v[2] - uz * v[1], ly = uz * v[0] - ux * v[2], lz = ux * v[1] - uy * v[0], dl = d[0] * lx + d[1] * ly + d[2] * lz;
    const sg = Math.abs(dl) > 0.05 ? Math.sign(dl) : Math.sign((p[0] - c[0]) * lx + (p[1] - c[1]) * ly + (p[2] - c[2]) * lz) || 1;
    const cd = Math.cos(k.flatDown), sd = Math.sin(k.flatDown);
    unit3(sg * lx * cd - ux * sd, sg * ly * cd - uy * sd, sg * lz * cd - uz * sd, side);
  }
  th = Math.max(0, Math.min(1.4, th));
  const c = Math.cos(th), s = Math.sin(th);
  unit3(-v[0] * c + side[0] * s, -v[1] * c + side[1] * s, -v[2] * c + side[2] * s, out);
  return th;
}

/* Fall back to a transverse axis when up aligns with travel to keep the two sides distinct. */
function upAcross(src, out) {
  const v = src.v;
  if (across(src.up, v, out) || across(src.fwd, v, out) || across(Math.abs(v[0]) < 0.9 ? X_AXIS : Z_AXIS, v, out)) return out;
  out[0] = 0; out[1] = 1; out[2] = 0;
  return out;
}

function across(w, v, out) {
  if (!finite3(w)) return false;
  const wv = w[0] * v[0] + w[1] * v[1] + w[2] * v[2], x = w[0] - wv * v[0], y = w[1] - wv * v[1], z = w[2] - wv * v[2], l = Math.hypot(x, y, z);
  if (!(l > 1e-6)) return false;
  out[0] = x / l; out[1] = y / l; out[2] = z / l;
  return true;
}
const X_AXIS = [1, 0, 0], Z_AXIS = [0, 0, 1], _ua = [0, 0, 0];

const _b = [0, 0, 0], _e = [0, 0, 0], _o = [0, 0, 0], _x = [0, 0, 0], _t0 = [0, 0, 0], _t3 = [0, 0, 0], _i = [0, 0, 0], _dv = [0, 0, 0], _u = [0, 0, 0];
const _q = [0, 0, 0], _ve = [0, 0, 0], _bq = [0, 0, 0];

export function swimVary(s) {
  const k = s.k;
  let v = Number.isFinite(k.armVary) ? Math.max(0, k.armVary) : 0;
  if (!(v > 0)) return 0;
  if (k.varyIn > 0) { const u = clamp01((s.S || 0) / k.varyIn); v *= u * u * (3 - 2 * u); }
  if (k.varyEffort > 0) v *= 1 - Math.min(1, k.varyEffort) * clamp01((s.spd ?? 0) / Math.max(1e-6, k.vJetMax ?? 1));
  return v;
}

function cross3(a, b, out) {
  out[0] = a[1] * b[2] - a[2] * b[1]; out[1] = a[2] * b[0] - a[0] * b[2]; out[2] = a[0] * b[1] - a[1] * b[0];
  return out;
}

function mix32(h) {
  h = Math.imul(h ^ (h >>> 16), 0x85EBCA6B);
  h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35);
  return (h ^ (h >>> 16)) >>> 0;
}

const TRAITS = ['open', 'lift', 'reach', 'tipAng', 'tipAmt', 'phase', 'wave', 'swayAng', 'lag', 'pump', 'bow', 'bowAng'], _traits = new Map();

/* Each side gets unique values in −0.75–0.75 per trait, with zero mean. */
export function swimTraits(index, seed) {
  const key = seed >>> 0;
  let all = _traits.get(key);
  if (!all) {
    all = Array.from({ length: 8 }, () => ({}));
    TRAITS.forEach((name, c) => {
      for (let side = 0; side < 2; side++) {
        const vals = [-0.75, -0.25, 0.25, 0.75];
        for (let i = 3; i > 0; i--) {
          const r = mix32(key ^ mix32((c + 1) * 0x9E3779B1 + side * 0x7F4A7C15 + i)) % (i + 1);
          [vals[i], vals[r]] = [vals[r], vals[i]];
        }
        for (let i = 0; i < 4; i++) all[side * 4 + i][name] = vals[i];
      }
    });
    _traits.set(key, all);
  }
  return all[((index % 8) + 8) % 8];
}

/* Writes n × 3 coordinates into X. */
export function wakePoints(arm, g, X) {
  const s = g.src, k = s.k, W = s.wake, F = arm.frame, R = F.p, c = s.c, v = s.v, n = arm.n, S = n - 1, flat = g.kind === 'flat';
  const vary = swimVary(s), tr = vary > 0 ? swimTraits(arm.index, k.varySeed ?? 0) : null;
  let th = swimBase(flat, F.d, R, s, _b, _e), ct = Math.cos(th), st = Math.sin(th);
  const room = clamp01(s.room ?? 1);
  let L = 0;
  for (let j = 0; j < S; j++) L += arm.len[j];
  const aK = Math.max(0.05, Math.min(0.95, k.knee)) * L;
  const close = flat ? k.flatClose + (k.closeMax - k.flatClose) * (1 - room) : k.bundleClose * (1 - clamp01(k.bundle));
  let reach = 0, tipA = 0, swayA = 0, phase = 0, wave = 1, aT = L, lift = 0, bow = 0;
  const ct0 = ct, st0 = st;
  if (tr) {
    th = Math.max(0, Math.min(1.4, th * (1 + (k.varyOpen ?? 0) * tr.open * vary))); ct = Math.cos(th); st = Math.sin(th);
    cross3(v, _e, _ve);
    lift = Math.sin((k.varyLift ?? 0) * tr.lift * vary);
    reach = (k.varyReach ?? 0) * (tr.reach + 0.75) / 1.5 * vary;
    tipA = (k.tipSplay ?? 0) * aK * st * (0.6 + 0.4 * (tr.tipAmt + 0.75) / 1.5) * vary;
    aT = Math.max(0.05, Math.min(0.95, k.tipFrom ?? 0.55)) * L;
    // Pair inward and outward tip bends to balance each side.
    const ta = Math.sign(tr.tipAng) * (Math.abs(tr.tipAng) + 0.25) * (2 * Math.PI / 3);
    _q[0] = _e[0] * Math.cos(ta) + _ve[0] * Math.sin(ta); _q[1] = _e[1] * Math.cos(ta) + _ve[1] * Math.sin(ta); _q[2] = _e[2] * Math.cos(ta) + _ve[2] * Math.sin(ta);
    swayA = (k.sway ?? 0) * aK * st * vary; phase = Math.PI * (tr.phase + 1); wave = Math.max(0.05, (k.swayWave ?? 0.45) * (1 + 0.25 * tr.wave));
    if (k.proxVary > 0 && k.varyBow > 0) {
      bow = k.varyBow * aK * (0.6 + 0.4 * (tr.bow + 0.75) / 1.5) * vary * k.proxVary;
      const ba = Math.sign(tr.bowAng) * (Math.abs(tr.bowAng) + 0.25) * (2 * Math.PI / 3);
      _bq[0] = _e[0] * Math.cos(ba) + _ve[0] * Math.sin(ba); _bq[1] = _e[1] * Math.cos(ba) + _ve[1] * Math.sin(ba); _bq[2] = _e[2] * Math.cos(ba) + _ve[2] * Math.sin(ba);
    }
  }
  const sR = Math.max(0, (c[0] - R[0]) * v[0] + (c[1] - R[1]) * v[1] + (c[2] - R[2]) * v[2]);
  W.back(sR, _x);
  const oRx = R[0] - c[0] - _x[0], oRy = R[1] - c[1] - _x[1], oRz = R[2] - c[2] - _x[2];
  const amp = flat ? k.undulate || 0 : 0;
  upAcross(s, _u);
  // Fade in tangent rotation so short launch turns cannot swing the offsets.
  W.tangent(sR, _t0);
  const bendW = clamp01((W.length - 0.1) / 0.2);
  X[0] = R[0]; X[1] = R[1]; X[2] = R[2];
  _dv[0] = F.d[0]; _dv[1] = F.d[1]; _dv[2] = F.d[2];
  let a = 0;
  for (let j = 0; j < S; j++) {
    a += arm.len[j];
    let sa, m = 1, out, fade = 1;
    if (tr) {
      // Sample clearance at the shared pose so variation cannot shift its own gate.
      const sa0 = a <= aK ? sR + a * ct0 : sR + aK * ct0 + (a - aK);
      fade = clamp01((W.roomAt(sa0) - (arm.rad?.[j + 1] ?? 0) - (k.wakeGap ?? 0)) / Math.max(1e-3, k.varyRoom ?? 0.08));
      const cf = ct0 + (ct - ct0) * fade;
      out = Math.min(a, aK) * (st0 + (st - st0) * fade);
      if (a <= aK) sa = sR + a * cf;
      else { const u = (a - aK) / Math.max(1e-6, L - aK); sa = sR + aK * cf + (a - aK) * (1 - reach * fade); m = 1 - close * u * u * (3 - 2 * u); }
    } else {
      out = Math.min(a, aK) * st;
      if (a <= aK) sa = sR + a * ct;
      else { const u = (a - aK) / Math.max(1e-6, L - aK); sa = sR + aK * ct + (a - aK) * (1 - reach); m = 1 - close * u * u * (3 - 2 * u); }
    }
    _o[0] = (oRx + _e[0] * out) * m; _o[1] = (oRy + _e[1] * out) * m; _o[2] = (oRz + _e[2] * out) * m;
    if (amp > 0 && a > aK) {
      const u = (a - aK) / Math.max(1e-6, L - aK), w = amp * u * Math.sin((2 * Math.PI * ((s.S || 0) - sa)) / Math.max(0.01, k.undulateWave));
      _o[0] += _u[0] * w; _o[1] += _u[1] * w; _o[2] += _u[2] * w;
    }
    if (tr) {
      const h = Math.min(a, aK) * lift * m * fade;
      _o[0] += _ve[0] * h; _o[1] += _ve[1] * h; _o[2] += _ve[2] * h;
      if (bow > 0 && a < aK) { const w = bow * Math.sin((Math.PI * a) / aK) * fade; _o[0] += _bq[0] * w; _o[1] += _bq[1] * w; _o[2] += _bq[2] * w; }
      if (a > aT) { const u = (a - aT) / Math.max(1e-6, L - aT), w = tipA * u * u * fade; _o[0] += _q[0] * w; _o[1] += _q[1] * w; _o[2] += _q[2] * w; }
      if (swayA > 0 && a > aK) {
        // Anchor the wave phase to distance so it stops with motion.
        const u = (a - aK) / Math.max(1e-6, L - aK), w = swayA * fade * u * Math.sin((2 * Math.PI * ((s.S || 0) - sa)) / wave + phase), ca = Math.cos(tr.swayAng * 2), sn = Math.sin(tr.swayAng * 2);
        _o[0] += (_ve[0] * ca + _e[0] * sn) * w; _o[1] += (_ve[1] * ca + _e[1] * sn) * w; _o[2] += (_ve[2] * ca + _e[2] * sn) * w;
      }
    }
    turnOffset(_t0, W.tangent(sa, _t3), _u, _o, bendW);
    // Ramp the clearance constraint from the attached root to the knee.
    const ol = Math.hypot(_o[0], _o[1], _o[2]), room0 = Math.max(0, W.roomAt(sa) - (arm.rad?.[j + 1] ?? 0) - (k.wakeGap ?? 0));
    if (ol > room0) { const u = Math.min(1, a / aK), f = 1 - (1 - room0 / ol) * u * u * (3 - 2 * u); _o[0] *= f; _o[1] *= f; _o[2] *= f; }
    W.back(sa, _x);
    _i[0] = c[0] + _x[0] + _o[0]; _i[1] = c[1] + _x[1] + _o[1]; _i[2] = c[2] + _x[2] + _o[2];
    const o = j * 3, lim = (arm.lim?.[j] ?? Math.PI) * ((j === 0 ? k.rootShare : k.turnShare) ?? 1);
    turnToward(_dv, _i[0] - X[o], _i[1] - X[o + 1], _i[2] - X[o + 2], lim, _e);
    X[o + 3] = X[o] + _dv[0] * arm.len[j]; X[o + 4] = X[o + 1] + _dv[1] * arm.len[j]; X[o + 5] = X[o + 2] + _dv[2] * arm.len[j];
  }
  return X;
}

/* Writes a unit axis for a nonzero swing. Returns the swing in rad. */
export function pumpAxis(arm, n) {
  const g = arm.goal, s = g && (g.kind === 'stream' || g.kind === 'flat') ? g.src : null, phi = s?.flares?.[arm.index] ?? s?.flare;
  if (!phi || !Number.isFinite(phi)) return 0;
  const w = swingAxis(arm, n);
  return w ? phi * w : 0;
}

/* Writes a unit axis. The return value is the signed swing weight, −1–1. */
export function swingAxis(arm, n) {
  const g = arm.goal, s = g && (g.kind === 'stream' || g.kind === 'flat') ? g.src : null, X = arm.X;
  if (!s || !X) return 0;
  const v = s.v, i = 3 * Math.round((arm.n - 1) / 2), cx = X[i] - X[0], cy = X[i + 1] - X[1], cz = X[i + 2] - X[2], cl = Math.hypot(cx, cy, cz);
  if (!(cl > 1e-9)) return 0;
  const ax = -(cx * v[0] + cy * v[1] + cz * v[2]), lx = cx + ax * v[0], ly = cy + ax * v[1], lz = cz + ax * v[2], r = Math.hypot(lx, ly, lz);
  let Lx = 0, Ly = 0, Lz = 0;
  const own = s.k.pumpPerArm === false ? 0 : clamp01(r / (cl * Math.sin(Math.max(1e-3, s.k.pumpAxisCone ?? 0.09))));
  if (own > 0) { Lx = (own * lx) / r; Ly = (own * ly) / r; Lz = (own * lz) / r; }
  if (own < 1) {
    swimBase(g.kind === 'flat', arm.frame.d, arm.frame.p, s, _pe, _ps);
    const q = _ps, e = -(q[0] * v[0] + q[1] * v[1] + q[2] * v[2]), sx = q[0] + e * v[0], sy = q[1] + e * v[1], sz = q[2] + e * v[2], sl = Math.hypot(sx, sy, sz);
    if (sl > 1e-9) { Lx += ((1 - own) * sx) / sl; Ly += ((1 - own) * sy) / sl; Lz += ((1 - own) * sz) / sl; }
  }
  // Reverse the swing for forward chords so both directions spread.
  const nx = v[2] * Ly - v[1] * Lz, ny = v[0] * Lz - v[2] * Lx, nz = v[1] * Lx - v[0] * Ly, nl = Math.hypot(nx, ny, nz);
  if (!(nl > 1e-6)) return 0;
  n[0] = nx / nl; n[1] = ny / nl; n[2] = nz / nl;
  return nl * Math.max(-1, Math.min(1, ax / cl / Math.cos(Math.PI / 3)));
}

/* Offset in pulse cycles. Each side's offsets sum to zero. */
export function pumpPhase(index, k, hz) {
  const s = k.pumpStagger;
  return s > 0 && hz > 0 ? (s * hz * swimTraits(index, k.varySeed ?? 0).pump) / 0.75 : 0;
}

/* Returns null if there is no swing. */
export function pumpTurn(arm, X, out) {
  const phi = pumpAxis(arm, _pn), n = arm.n;
  if (!phi) return null;
  const nx = _pn[0], ny = _pn[1], nz = _pn[2];
  const cs = Math.cos(phi), sn = Math.sin(phi), R0 = X[0], R1 = X[1], R2 = X[2];
  out[0] = R0; out[1] = R1; out[2] = R2;
  for (let i = 1; i < n; i++) {
    const px = X[i * 3] - R0, py = X[i * 3 + 1] - R1, pz = X[i * 3 + 2] - R2, np = (nx * px + ny * py + nz * pz) * (1 - cs);
    out[i * 3] = R0 + px * cs + (ny * pz - nz * py) * sn + nx * np;
    out[i * 3 + 1] = R1 + py * cs + (nz * px - nx * pz) * sn + ny * np;
    out[i * 3 + 2] = R2 + pz * cs + (nx * py - ny * px) * sn + nz * np;
  }
  return out;
}
const _pb = [0, 0, 0], _pe = [0, 0, 0], _pn = [0, 0, 0], _ps = [0, 0, 0];

/* Mutates o. A reversal uses up as the rotation axis. */
function turnOffset(t0, t, u, o, w) {
  const c = t0[0] * t[0] + t0[1] * t[1] + t0[2] * t[2];
  let ax = t0[1] * t[2] - t0[2] * t[1], ay = t0[2] * t[0] - t0[0] * t[2], az = t0[0] * t[1] - t0[1] * t[0];
  const s = Math.hypot(ax, ay, az), phi = Math.atan2(s, c) * w;
  if (!(phi > 1e-9)) return;
  if (s > 1e-6) { ax /= s; ay /= s; az /= s; } else { ax = u[0]; ay = u[1]; az = u[2]; }
  const cs = Math.cos(phi), sn = Math.sin(phi), ao = (ax * o[0] + ay * o[1] + az * o[2]) * (1 - cs);
  const x = o[0] * cs + (ay * o[2] - az * o[1]) * sn + ax * ao, y = o[1] * cs + (az * o[0] - ax * o[2]) * sn + ay * ao, z = o[2] * cs + (ax * o[1] - ay * o[0]) * sn + az * ao;
  o[0] = x; o[1] = y; o[2] = z;
}

/* max is in rad. Use p to stabilize the rotation axis near a reversal. */
function turnToward(d, wx, wy, wz, max, p) {
  const wl = Math.hypot(wx, wy, wz);
  if (!(wl > 1e-12)) return;
  wx /= wl; wy /= wl; wz /= wl;
  const c = Math.max(-1, Math.min(1, d[0] * wx + d[1] * wy + d[2] * wz));
  if (Math.acos(c) <= max) { d[0] = wx; d[1] = wy; d[2] = wz; return; }
  const pd = p[0] * d[0] + p[1] * d[1] + p[2] * d[2], q = c < -0.5 ? (Math.min(1, (-0.5 - c) / 0.4)) ** 2 : 0;
  let ex = wx - c * d[0] + (p[0] - pd * d[0]) * q, ey = wy - c * d[1] + (p[1] - pd * d[1]) * q, ez = wz - c * d[2] + (p[2] - pd * d[2]) * q, el = Math.hypot(ex, ey, ez);
  if (!(el > 1e-9)) { ex = Math.abs(d[1]) < 0.9 ? -d[2] : 0; ey = Math.abs(d[1]) < 0.9 ? 0 : d[2]; ez = Math.abs(d[1]) < 0.9 ? d[0] : -d[1]; el = Math.hypot(ex, ey, ez) || 1; }
  const cm = Math.cos(max), sm = Math.sin(max);
  unit3(d[0] * cm + (ex / el) * sm, d[1] * cm + (ey / el) * sm, d[2] * cm + (ez / el) * sm, d);
}

export function swimTargets(arm, T, K) {
  const g = arm.goal, k = g.src.k, ak = arm.knobs, n3 = arm.n * 3, X = (g.X ??= new Float64Array(n3)), R = arm.frame.p;
  // A wake restart bypasses pose easing.
  if (g.cut !== g.src.cut) { g.cut = g.src.cut; g.eased = false; }
  wakePoints(arm, g, X);
  // Ease in the root frame so body movement carries the pose immediately.
  const Y = (g.Y ??= new Float64Array(n3)), f = g.eased ? 1 - Math.exp(-(arm._dt || 0) / Math.max(1e-3, k.poseTau ?? 0.12)) : 1;
  if (Number.isFinite(X[n3 - 1] + X[n3 - 2] + X[n3 - 3])) {
    const vary = g.eased ? swimVary(g.src) : 0;
    if (vary > 0) {
      const tau = Math.max(1e-3, k.poseTau ?? 0.12) * (1 + (k.varyLag ?? 0) * (swimTraits(arm.index, k.varySeed ?? 0).lag + 0.75) / 1.5 * vary), dt = arm._dt || 0, tl = (k.tipLag ?? 0) * vary, N = arm.n - 1;
      for (let p = 0; p <= N; p++) {
        const u = p / Math.max(1, N), fp = 1 - Math.exp(-dt / (tau * (1 + tl * u * u)));
        for (let i = p * 3; i < p * 3 + 3; i++) { Y[i] += (X[i] - R[i % 3] - Y[i]) * fp; X[i] = R[i % 3] + Y[i]; }
      }
    } else for (let i = 0; i < n3; i++) { Y[i] += (X[i] - R[i % 3] - Y[i]) * f; X[i] = R[i % 3] + Y[i]; }
    g.eased = true;
    arm.bendsFromPoints(X, T);
  }
  trailingStiffness(arm, K, ak.stiffBehind * (k.armStiff ?? 1), Math.max(0.05, Math.min(0.95, k.knee)), ak.stiffBehind * tipShare(arm, g, k));
  const S0 = g.src.S || 0;
  if (k.swimEase > 0 && S0 < k.swimEase && (g.src.tuck ??= tuckGate(g.src.wake, k)) > 0) {
    // Delay spreading until the wake clears the launch rock.
    const Tt = (g.Tt ??= new Float64Array(T.length)), u = S0 / k.swimEase, w = 1 - (1 - u * u * (3 - 2 * u)) * g.src.tuck, kt = ak.stiffIdle * 2;
    Tt.fill(0);
    for (let j = 0; j < arm.n - 1; j++) {
      arm._curl(j, Tt, 2);
      T[j * 2] = Tt[j * 2] + (T[j * 2] - Tt[j * 2]) * w; T[j * 2 + 1] = Tt[j * 2 + 1] + (T[j * 2 + 1] - Tt[j * 2 + 1]) * w;
      K[j] = kt + (K[j] - kt) * w;
    }
  }
  return 0;
}

/* Cache the launch tuck weight in src.tuck until the caller clears it. */
function tuckGate(W, k) {
  const m = (W.roomAt(0.2) + W.roomAt(0.3)) / 2, u = clamp01(-m / Math.max(1e-3, k.swimEaseRoom ?? 0.03));
  return u * u * (3 - 2 * u);
}

function tipShare(arm, g, k) {
  const tip = k.armTip ?? 0.1, s = g.src, phi = s.flares?.[arm.index] ?? s.flare ?? 0;
  if (!(k.pumpTip > tip) || !k.armPump || !phi) { g.pf = phi; g.cw = 0; return tip; }
  const want = phi < g.pf ? 1 : 0, dt = arm._dt || 0;
  g.pf = phi;
  // Use a 50 ms muscle twitch time to smooth stiffness.
  g.cw = (g.cw ?? 0) + (want - (g.cw ?? 0)) * (dt > 0 ? 1 - Math.exp(-dt / 0.05) : 0);
  return tip + (k.pumpTip - tip) * g.cw * Math.min(1, Math.max(0, k.pumpAmp ?? 1));
}


const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const share = (v, d) => (Number.isFinite(v) && v >= 0 ? v : d);

function midDot(P, s, nx, ny, nz) {
  const o = s * 3;
  return ((P[o] + P[o + 3]) * nx + (P[o + 1] + P[o + 4]) * ny + (P[o + 2] + P[o + 5]) * nz) / 2;
}

/* Positive severity clamps to 1. An unusable normal falls back to the solved sucker side. */
export function makeRecoil(arm, touch, opts = {}) {
  const S = arm.n - 1, n = arm.n, seg = touch?.seg, sv = touch?.severity;
  if (!Number.isInteger(seg) || seg < 0 || seg >= S || !(sv > 0) || !Number.isFinite(sv)) return null;
  const k = { ...REFLEX_KNOBS, ...opts }, s = Math.min(1, sv), X = arm.X, N = touch.normal;
  let nl = finite3(N) ? Math.hypot(N[0], N[1], N[2]) : 0, nx, ny, nz;
  if (nl > 1e-9) { nx = N[0] / nl; ny = N[1] / nl; nz = N[2] / nl; }
  else {
    nx = -arm.SK[seg * 3]; ny = -arm.SK[seg * 3 + 1]; nz = -arm.SK[seg * 3 + 2]; nl = Math.hypot(nx, ny, nz);
    if (!(nl > 1e-9)) return null;
    nx /= nl; ny /= nl; nz /= nl;
  }
  const from = new Float64Array(S * 2);
  if (arm.started && Number.isFinite(X[n * 3 - 1])) { arm.bendsFromPoints(X, from); arm._clampBends(from, null); } else from.set(arm.out);
  if (!from.every(Number.isFinite)) return null;
  // Read the withdrawal gradient from the posed chain because joint frames follow its bends and twists.
  const B = Float64Array.from(from), P = new Float64Array(n * 3), delta = new Float64Array(S * 2), lim = arm.lim;
  const lo = Math.max(0, seg - Math.max(1, Math.round(k.smear) || 1) + 1), amp = k.bend * (1 + k.gain * s), eps = 1e-6;
  arm.poseFromBends(B, P, null);
  const mx = (P[seg * 3] + P[seg * 3 + 3]) / 2, my = (P[seg * 3 + 1] + P[seg * 3 + 4]) / 2, mz = (P[seg * 3 + 2] + P[seg * 3 + 5]) / 2;
  for (let j = lo; j <= seg; j++) {
    const lever = Math.hypot(mx - P[j * 3], my - P[j * 3 + 1], mz - P[j * 3 + 2]), gr = [0, 0];
    if (!(lever > 1e-9)) continue;
    for (let c = 0; c < 2; c++) {
      const a = j * 2 + c, b0 = B[a];
      B[a] = b0 + eps; arm.poseFromBends(B, P, null); const up = midDot(P, seg, nx, ny, nz);
      B[a] = b0 - eps; arm.poseFromBends(B, P, null); gr[c] = (up - midDot(P, seg, nx, ny, nz)) / (2 * eps);
      B[a] = b0;
    }
    const du = amp * gr[0] / lever, dv = amp * gr[1] / lever;
    // Scale along the withdrawal direction to reach the joint limit.
    const fu = from[j * 2], fv = from[j * 2 + 1], dd = du * du + dv * dv, fd = fu * du + fv * dv, L2 = lim[j] * lim[j];
    if (!(dd > 1e-24) || !Number.isFinite(dd)) continue;
    const tt = Math.max(0, Math.min(1, (-fd + Math.sqrt(Math.max(0, fd * fd - dd * (fu * fu + fv * fv - L2)))) / dd));
    delta[j * 2] = du * tt; delta[j * 2 + 1] = dv * tt;
  }
  // Subtract the contact bends here because the spring adds them during each step.
  const base = new Float64Array(S * 2);
  for (let a = 0; a < S * 2; a++) base[a] = from[a] - arm.rest[a];
  const dur = Number.isFinite(opts.duration) && opts.duration > 0 ? opts.duration : recoilTime(s, k);
  const shorten = Math.min(0.5, k.shorten * (1 + k.gain * s));
  return {
    kind: 'recoil', t: 0, seg, lo, severity: s, normal: [nx, ny, nz], point: finite3(touch.point) ? [touch.point[0], touch.point[1], touch.point[2]] : null,
    entry: touch.entry ?? null, duration: dur > 0 ? dur : REFLEX_KNOBS.recoilBase, hold: k.hold >= 0 ? k.hold : REFLEX_KNOBS.hold,
    from, base, delta, lam: Float64Array.from(arm.lam), twist: Float64Array.from(arm.twist),
    stiff: share(k.stiff, REFLEX_KNOBS.stiff), baseStiff: share(k.baseStiff, REFLEX_KNOBS.baseStiff),
    shorten: shorten >= 0 ? shorten : 0, rate: share(k.shortenRate, REFLEX_KNOBS.shortenRate), muscle: k.muscle === 'map' ? 'map' : 'pass',
    pulseIn: Math.max(1e-3, Math.min(1, share(k.shortenIn, REFLEX_KNOBS.shortenIn))), pulseOut: Math.min(0.999, share(k.shortenOut, REFLEX_KNOBS.shortenOut)),
  };
}

export function recoilTargets(arm, T, K) {
  const g = arm.goal, k = arm.knobs, S = arm.n - 1, G = arm.lamGoal, D = arm.dragGoal, A = g.base, F = g.delta;
  const u = g.duration > 0 ? g.t / g.duration : 1, sh = g.shorten * smooth(0, g.pulseIn, u) * (1 - smooth(g.pulseOut, 1, u));
  for (let j = 0; j < S; j++) {
    const at = j >= g.lo && j <= g.seg;
    T[j * 2] = A[j * 2] + F[j * 2]; T[j * 2 + 1] = A[j * 2 + 1] + F[j * 2 + 1];
    K[j] = at ? k.stiffBehind * g.stiff : j < g.lo ? k.stiffBehind * g.baseStiff : k.stiffDrag;
    D[j] = j > g.seg ? 1 : 0;
    G[j] = at ? Math.max(k.stretchMin, g.lam[j] * (1 - sh)) : g.lam[j];
  }
  arm.twistAim.set(g.twist);
  if (g.t >= g.duration + g.hold) arm._letGo(false);
  return 0;
}
