import { SEAWATER, CD } from '../../water/buoyancy-core.js';

/* Rod constraints from SCA 2016 (Position and Orientation Based Cosserat Rods) with XPBD (2016).
   CGF 2018 (Direct Position-Based Solver for Stiff Rods) supplies the block solve. */

export const ROD_KNOBS = {
  E0: 1e6,               // Pa at the root
  tipStiff: 1,           // modulus multiplier at the tip, geometric along the arc
  shearFactor: 27 / 28,  // PyElastica circular-section shear correction
  density: 1040,         // kg/m³ without a mass budget
  weightFactor: 0.04,    // Same as the mantle's gravityFactor.
  gravity: -9.81,
  addedMass: 1,          // fraction of transverse water mass
  cdCross: CD.cylinderCross,
  cfSkin: 0.02,
  tipCap: true,
  damp: 0,               // 1/s
  substeps: 1,
  iterations: 1,
  maxSpeed: 6,           // m/s per node
  maxSpin: 60,           // rad/s per element
  stepTurn: 0.3,         // rad per Newton step
  rootStep: 0.01,        // m per substep before subdivision
  rootTurn: 0.1,         // rad per substep before subdivision
  maxSubsteps: 8,
  sealBreak: false,
  sealComp: 1,           // 0 uses the uncompensated force cap.
  sealCompTau: 0.1,      // s for unclipped overshoot to decay by 1/e
  sealPeelSoft: true,
};

// 3×3 row-major blocks. Outputs must not alias inputs.
function mm(A, a, B, b, O, o) {
  for (let i = 0; i < 3; i++) {
    const r0 = A[a + 3 * i], r1 = A[a + 3 * i + 1], r2 = A[a + 3 * i + 2];
    O[o + 3 * i] = r0 * B[b] + r1 * B[b + 3] + r2 * B[b + 6];
    O[o + 3 * i + 1] = r0 * B[b + 1] + r1 * B[b + 4] + r2 * B[b + 7];
    O[o + 3 * i + 2] = r0 * B[b + 2] + r1 * B[b + 5] + r2 * B[b + 8];
  }
}

function mmt(A, a, B, b, O, o) {
  for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) {
    O[o + 3 * i + k] = A[a + 3 * i] * B[b + 3 * k] + A[a + 3 * i + 1] * B[b + 3 * k + 1] + A[a + 3 * i + 2] * B[b + 3 * k + 2];
  }
}

function put(Blk, o, r0, c0, M, m, s, t = false) {
  for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) Blk[o + 6 * (r0 + i) + c0 + k] += s * (t ? M[m + 3 * k + i] : M[m + 3 * i + k]);
}

/* Use the quadratic root that stays valid at a = 0. */
function slow(w, a, b) {
  const c = 1 + b;
  return 2 * w / (c + Math.sqrt(c * c + 4 * a * w));
}

/* h is half the world rotation vector. */
function turn(q, qo, hx, hy, hz, out, o) {
  const a = Math.hypot(hx, hy, hz), s = a > 1e-12 ? Math.sin(a) / a : 1, c = Math.cos(a);
  const ex = hx * s, ey = hy * s, ez = hz * s, qx = q[qo], qy = q[qo + 1], qz = q[qo + 2], qw = q[qo + 3];
  const nx = c * qx + ex * qw + ey * qz - ez * qy, ny = c * qy - ex * qz + ey * qw + ez * qx;
  const nz = c * qz + ex * qy - ey * qx + ez * qw, nw = c * qw - ex * qx - ey * qy - ez * qz, il = 1 / Math.hypot(nx, ny, nz, nw);
  out[o] = nx * il; out[o + 1] = ny * il; out[o + 2] = nz * il; out[o + 3] = nw * il;
}

const positive = (v, d) => (v > 0 && Number.isFinite(v) ? v : d);

function crossMat(x, y, z, O) {
  O[0] = 0; O[1] = -z; O[2] = y;
  O[3] = z; O[4] = 0; O[5] = -x;
  O[6] = -y; O[7] = x; O[8] = 0;
}

/* Unit quaternion in x, y, z, w order from orthonormal u, v, d. */
export function frameQuat(u, v, d, out = [0, 0, 0, 1]) {
  const m00 = u[0], m11 = v[1], m22 = d[2], tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) { const s = 2 * Math.sqrt(tr + 1); w = s / 4; x = (v[2] - d[1]) / s; y = (d[0] - u[2]) / s; z = (u[1] - v[0]) / s; }
  else if (m00 > m11 && m00 > m22) { const s = 2 * Math.sqrt(1 + m00 - m11 - m22); w = (v[2] - d[1]) / s; x = s / 4; y = (v[0] + u[1]) / s; z = (d[0] + u[2]) / s; }
  else if (m11 > m22) { const s = 2 * Math.sqrt(1 + m11 - m00 - m22); w = (d[0] - u[2]) / s; x = (v[0] + u[1]) / s; y = s / 4; z = (d[1] + v[2]) / s; }
  else { const s = 2 * Math.sqrt(1 + m22 - m00 - m11); w = (u[1] - v[0]) / s; x = (d[0] + u[2]) / s; y = (d[1] + v[2]) / s; z = s / 4; }
  const l = Math.hypot(x, y, z, w) || 1;
  out[0] = x / l; out[1] = y / l; out[2] = z / l; out[3] = w / l;
  return out;
}

/* Mirrors bendFrame in arm-chain-core.js. Roll precedes bend about (−kv, ku, 0). */
export function jointQuat(ku, kv, roll, out, o = 0) {
  const phi = Math.hypot(ku, kv), sb = phi > 1e-12 ? Math.sin(phi / 2) / phi : 0.5;
  const bx = -kv * sb, by = ku * sb, bw = Math.cos(phi / 2);
  const sz = Math.sin(roll / 2), cz = Math.cos(roll / 2);
  out[o] = cz * bx - sz * by; out[o + 1] = cz * by + sz * bx; out[o + 2] = sz * bw; out[o + 3] = cz * bw;
  return out;
}

export class Rod {
  /* len is in m per element, rad in m per node, and mass in kg for the whole rod. */
  constructor({ len, rad, mass = null, fixedRoot = true }, knobs = ROD_KNOBS) {
    const n = this.n = len.length, N = n + 1;
    if (!(n >= 1) || rad.length !== N) throw new Error(`rod: ${n} elements need ${N} radii, got ${rad.length}`);
    for (const v of [...len, ...rad]) if (!(v > 0) || !Number.isFinite(v)) throw new Error(`rod: lengths and radii must be positive, got ${v}`);
    this.knobs = knobs;
    this.mass = mass;
    this.fixedRoot = fixedRoot;
    this.len0 = Float64Array.from(len);
    this.rad0 = Float64Array.from(rad);
    this.lam = new Float64Array(n).fill(1);
    this.bendScale = new Float64Array(n).fill(1);
    this.limitScale = new Float64Array(n).fill(1);
    this.twistScale = new Float64Array(n).fill(1);
    this.stretchScale = new Float64Array(n).fill(1);
    this.rest = new Float64Array(4 * n);
    for (let j = 0; j < n; j++) this.rest[4 * j + 3] = 1;
    this.x = new Float64Array(3 * N); this.v = new Float64Array(3 * N); this.p = new Float64Array(3 * N);
    this.ext = new Float64Array(3 * N);              // N per node. The caller sets and clears these forces.
    this.q = new Float64Array(4 * n); this.qp = new Float64Array(4 * n); this.om = new Float64Array(3 * n);
    this.mN = new Float64Array(N); this.maE = new Float64Array(n); this.J1 = new Float64Array(n); this.rE = new Float64Array(n);
    this.GA = new Float64Array(n); this.EA = new Float64Array(n); this.EIv = new Float64Array(n); this.GJv = new Float64Array(n); this.lv = new Float64Array(n);
    this.Wp = new Float64Array(9 * N); this.Wt = new Float64Array(9 * n); this.mPerp = new Float64Array(N);
    this.Mp = new Float64Array(9 * N); this._mOld = false;
    this.aPerp = new Float64Array(N); this.bPerp = new Float64Array(N); this.aPar = new Float64Array(N); this.tN = new Float64Array(3 * N);
    this.tE = new Float64Array(3 * n); this.lE = new Float64Array(n);
    this.lamS = new Float64Array(3 * n); this.lamB = new Float64Array(3 * n); this.on = new Uint8Array(n);
    this.D = new Float64Array(36 * n); this.E = new Float64Array(36 * n); this.L = new Float64Array(36 * n); this.Z = new Float64Array(36 * n);
    this.b = new Float64Array(6 * n); this.dl = new Float64Array(6 * n); this.dP = new Float64Array(3 * N); this.dT = new Float64Array(3 * n);
    this.d3 = new Float64Array(3 * n); this.ll = new Float64Array(n); this.A = new Float64Array(9 * n); this.alS = new Float64Array(9 * n);
    this.root0 = [0, 0, 0]; this.root1 = [0, 0, 0];
    this.qr0 = [0, 0, 0, 1]; this.qr1 = [0, 0, 0, 1]; this.qg = new Float64Array([0, 0, 0, 1]);
    this.rootForce = [0, 0, 0];   // N on the mount, including node 0's weight and applied force
    this.rootTorque = [0, 0, 0];  // N·m about node 0
    this._k = new Float64Array(9); this._t1 = new Float64Array(9); this._t2 = new Float64Array(9); this._t3 = new Float64Array(9);
    this._u6 = new Float64Array(6); this._v6 = new Float64Array(6); this._amb = [0, 0, 0];
    this.sealed = new Uint8Array(N); this.nSeals = 0;
    this.sealBroke = new Uint8Array(N);              // The caller clears break and reset flags.
    this.sA = new Float64Array(3 * N); this.sA0 = new Float64Array(3 * N); this.sC = new Float64Array(N); this.sMax = new Float64Array(N);
    this.sF = new Float64Array(3 * N); this._sAcc = new Float64Array(3 * N); this._sP = new Float64Array(3 * N); this._sLive = false;
    // The caller clears sealOver and sealPeeled.
    this.sLim = new Uint8Array(N); this.sShear = new Float64Array(N).fill(Infinity); this.sAdh = new Float64Array(N).fill(Infinity);
    this.sN = new Float64Array(3 * N); this.sPeelK = new Float64Array(N).fill(1); this.sPeelRate = new Float64Array(N); this.sSlip = new Float64Array(N);
    this.sSlipAt = new Float64Array(N);
    this.sealOver = new Uint8Array(N); this.sealPeeled = new Uint8Array(N);
    // Overshoot and clip targets in N. sClip bits 1 and 2 mark shear and adhesion.
    this.sCompT = new Float64Array(N); this.sCompN = new Float64Array(N); this.sComp0T = new Float64Array(N); this.sComp0N = new Float64Array(N);
    this.sTgtT = new Float64Array(N); this.sTgtN = new Float64Array(N); this.sClip = new Uint8Array(N); this.sU = new Float64Array(3 * N);
    this.addM = new Float64Array(N); this._aIn = new Float64Array(N); this._aLive = false;   // kg per node, inertia only
    // The caller sets gripRate (1/s), gripMax (N), and gripN each tick.
    this.gripRate = new Float64Array(N); this.gripMax = new Float64Array(N); this.gripN = new Float64Array(3 * N); this._gLive = false;
    this.configure();
    this.poseFromRest();
  }

  configure() {
    const k = this.knobs, n = this.n, l0 = this.len0, r0 = this.rad0;
    this._sig = [k.E0, k.tipStiff, k.shearFactor, k.density, k.addedMass, this.mass];
    let vol = 0, L = 0;
    for (let j = 0; j < n; j++) { const r = this.rE[j] = 0.5 * (r0[j] + r0[j + 1]); vol += Math.PI * r * r * l0[j]; L += l0[j]; }
    const rho = this.mass > 0 ? this.mass / vol : k.density, rhoW = SEAWATER.rho;
    this.rho = rho;
    this.mN.fill(0);
    const EIe = this._EIe ??= new Float64Array(n), GJe = this._GJe ??= new Float64Array(n);
    let s = 0;
    for (let j = 0; j < n; j++) {
      const r = this.rE[j], A = Math.PI * r * r, I = Math.PI * r ** 4 / 4, m = rho * A * l0[j];
      // Incompressible tissue sets G = E/3.
      const E = k.E0 * Math.pow(k.tipStiff, (s + l0[j] / 2) / L), G = E / 3;
      s += l0[j];
      this.mN[j] += m / 2; this.mN[j + 1] += m / 2;
      this.maE[j] = Math.max(0, k.addedMass) * rhoW * A * l0[j];
      this.J1[j] = rho * I * l0[j];
      this.GA[j] = k.shearFactor * G * A; this.EA[j] = E * A;
      EIe[j] = E * I; GJe[j] = G * 2 * I;
    }
    // PyElastica length weighting. Joint 0 bends against the root frame.
    this.EIv[0] = EIe[0]; this.GJv[0] = GJe[0]; this.lv[0] = l0[0];
    for (let j = 1; j < n; j++) {
      const a = l0[j - 1], c = l0[j];
      this.EIv[j] = (EIe[j - 1] * a + EIe[j] * c) / (a + c);
      this.GJv[j] = (GJe[j - 1] * a + GJe[j] * c) / (a + c);
      this.lv[j] = (a + c) / 2;
    }
  }

  /* Target the end of the next step. snap sets both interpolation endpoints immediately. */
  setRoot(p, q, snap = false) {
    const ql = Math.hypot(q[0], q[1], q[2], q[3]);
    if (!Number.isFinite(p[0] + p[1] + p[2]) || !(ql > 1e-6) || !Number.isFinite(ql)) return;
    const r1 = this.root1, q1 = this.qr1;
    r1[0] = p[0]; r1[1] = p[1]; r1[2] = p[2];
    const dot = q[0] * this.qr0[0] + q[1] * this.qr0[1] + q[2] * this.qr0[2] + q[3] * this.qr0[3], sg = (dot < 0 ? -1 : 1) / ql;
    q1[0] = sg * q[0]; q1[1] = sg * q[1]; q1[2] = sg * q[2]; q1[3] = sg * q[3];
    if (snap) {
      this.root0[0] = p[0]; this.root0[1] = p[1]; this.root0[2] = p[2];
      for (let i = 0; i < 4; i++) this.qr0[i] = this.qg[i] = q1[i];
      this.x[0] = p[0]; this.x[1] = p[1]; this.x[2] = p[2];
    }
  }

  /* B has two bends per joint. twist and lam each have one value per segment. */
  setRestFromBends(B, twist, lam) {
    const n = this.n;
    for (let j = 0; j < n; j++) jointQuat(B[2 * j], B[2 * j + 1], j > 0 && twist ? twist[j - 1] : 0, this.rest, 4 * j);
    if (lam) for (let j = 0; j < n; j++) if (lam[j] >= 0.05 && lam[j] <= 20) this.lam[j] = lam[j];
  }

  poseFromRest() {
    const n = this.n, x = this.x, q = this.q, R = this.rest, g = this.qg;
    let ax = g[0], ay = g[1], az = g[2], aw = g[3];
    x[0] = this.root0[0]; x[1] = this.root0[1]; x[2] = this.root0[2];
    for (let j = 0; j < n; j++) {
      const bx = R[4 * j], by = R[4 * j + 1], bz = R[4 * j + 2], bw = R[4 * j + 3];
      const nx = aw * bx + ax * bw + ay * bz - az * by, ny = aw * by - ax * bz + ay * bw + az * bx;
      const nz = aw * bz + ax * by - ay * bx + az * bw, nw = aw * bw - ax * bx - ay * by - az * bz;
      const il = 1 / Math.hypot(nx, ny, nz, nw);
      ax = nx * il; ay = ny * il; az = nz * il; aw = nw * il;
      q[4 * j] = ax; q[4 * j + 1] = ay; q[4 * j + 2] = az; q[4 * j + 3] = aw;
      const l = this.len0[j] * this.lam[j];
      x[3 * j + 3] = x[3 * j] + l * 2 * (ax * az + aw * ay);
      x[3 * j + 4] = x[3 * j + 1] + l * 2 * (ay * az - aw * ax);
      x[3 * j + 5] = x[3 * j + 2] + l * (1 - 2 * (ax * ax + ay * ay));
    }
    this.v.fill(0); this.om.fill(0);
    this.p.set(x); this.qp.set(q);
    this._mOld = false;
  }

  /* Uses the stored root and clears velocities. Non-finite coordinates select the rest pose. */
  poseFromPoints(X) {
    this.poseFromRest();
    const x = this.x, m = 3 * (this.n + 1);
    for (let i = 3; i < m; i++) if (!Number.isFinite(X[i])) return;
    for (let i = 3; i < m; i++) x[i] = X[i];
    this.alignFrames();
    this.p.set(x); this.qp.set(this.q);
  }

  /* Writes the three frame axes in order u, v, d. */
  frame(j, out, o = 0) {
    const q = this.q, x = q[4 * j], y = q[4 * j + 1], z = q[4 * j + 2], w = q[4 * j + 3];
    out[o] = 1 - 2 * (y * y + z * z); out[o + 1] = 2 * (x * y + w * z); out[o + 2] = 2 * (x * z - w * y);
    out[o + 3] = 2 * (x * y - w * z); out[o + 4] = 1 - 2 * (x * x + z * z); out[o + 5] = 2 * (y * z + w * x);
    out[o + 6] = 2 * (x * z + w * y); out[o + 7] = 2 * (y * z - w * x); out[o + 8] = 1 - 2 * (x * x + y * y);
    return out;
  }

  /* Adds the displacement as velocity for dt > 0. */
  displace(i, dx, dy, dz, dt) {
    if (this.fixedRoot && i === 0) return;
    const x = this.x, v = this.v, inv = dt > 0 ? 1 / dt : 0;
    x[3 * i] += dx; x[3 * i + 1] += dy; x[3 * i + 2] += dz;
    v[3 * i] += dx * inv; v[3 * i + 1] += dy * inv; v[3 * i + 2] += dz * inv;
  }

  /* Compliance is in m/N. Shear and adhesion limits are in N and persist across calls.
     The anchor moves across substeps. Without a stored normal, shear limits the full pull. */
  seal(i, x, y, z, { compliance = 0, maxForce = Infinity, shear, adhesion, normal } = {}) {
    if (!Number.isInteger(i) || i < (this.fixedRoot ? 1 : 0) || i > this.n || !Number.isFinite(x + y + z)) return false;
    if (!(compliance >= 0) || !Number.isFinite(compliance) || !(maxForce > 0)) return false;
    if (shear !== undefined && !(shear > 0)) return false;
    if (adhesion !== undefined && !(adhesion > 0)) return false;
    const nl = normal ? Math.hypot(normal[0], normal[1], normal[2]) : 0;
    if (normal && !(nl > 1e-9 && Number.isFinite(nl))) return false;
    const fresh = !this.sealed[i], sh = shear ?? (fresh ? Infinity : this.sShear[i]), ad = adhesion ?? (fresh ? Infinity : this.sAdh[i]);
    // Force limits require compliance because clipping needs a nonzero spring gap.
    const lim = sh < Infinity || ad < Infinity;
    if (lim && !(compliance > 0)) return false;
    const o = 3 * i;
    if (fresh) {
      this.sealed[i] = 1; this.nSeals++;
      this.sA0[o] = this.x[o]; this.sA0[o + 1] = this.x[o + 1]; this.sA0[o + 2] = this.x[o + 2];
      this._sealReset(i);
    } else if (this.sCompT[i] || this.sCompN[i]) this._restate(i, compliance, sh, ad, normal, nl);
    this.sA[o] = x; this.sA[o + 1] = y; this.sA[o + 2] = z;
    this.sC[i] = compliance; this.sMax[i] = maxForce;
    this.sShear[i] = sh; this.sAdh[i] = ad; this.sLim[i] = lim || this.sPeelRate[i] > 0 ? 1 : 0;
    if (normal) { this.sN[o] = normal[0] / nl; this.sN[o + 1] = normal[1] / nl; this.sN[o + 2] = normal[2] / nl; }
    return true;
  }

  _restate(i, c, sh, ad, normal, nl) {
    const T = this.sCompT, Nn = this.sCompN, T0 = this.sComp0T, N0 = this.sComp0N, o = 3 * i, N = this.sN;
    if (normal && (N[o] || N[o + 1] || N[o + 2]) && (N[o] * normal[0] + N[o + 1] * normal[1] + N[o + 2] * normal[2]) / nl < 0.94) {
      T[i] = Nn[i] = T0[i] = N0[i] = 0;
      return;
    }
    const r = c > 0 && this.sC[i] > 0 ? this.sC[i] / c : 1;
    T[i] = Math.min(sh, T[i] * r); T0[i] = Math.min(sh, T0[i] * r); Nn[i] = Math.min(ad, Nn[i] * r); N0[i] = Math.min(ad, N0[i] * r);
  }

  _sealReset(i) {
    this.sLim[i] = 0; this.sShear[i] = this.sAdh[i] = Infinity; this.sN.fill(0, 3 * i, 3 * i + 3);
    this.sPeelK[i] = 1; this.sPeelRate[i] = 0; this.sSlip[i] = this.sSlipAt[i] = 0; this.sealOver[i] = this.sealPeeled[i] = 0;
    this.sCompT[i] = this.sCompN[i] = this.sComp0T[i] = this.sComp0N[i] = 0; this.sClip[i] = 0; this.sU.fill(0, 3 * i, 3 * i + 3);
  }

  unseal(i) {
    if (!this.sealed[i]) return false;
    this.sealed[i] = 0; this.nSeals--;
    this.sF.fill(0, 3 * i, 3 * i + 3);
    this._sealReset(i);
    return true;
  }

  /* time is in s. A faster peel overrides a slower one and completion sets sealPeeled. */
  peel(i, time) {
    if (!Number.isInteger(i) || i < 0 || i > this.n || !this.sealed[i] || !(time >= 0)) return false;
    if (!(time > 0)) { this.unseal(i); this.sealPeeled[i] = 1; return true; }
    if (!(this.sShear[i] < Infinity && this.sAdh[i] < Infinity)) {
      const f = this.sF, o = 3 * i, F = Math.hypot(f[o], f[o + 1], f[o + 2]);
      // An unbounded limit ramps from the last measured force. A rigid seal releases immediately.
      if (!(F > 0) || !(this.sC[i] > 0)) { this.unseal(i); this.sealPeeled[i] = 1; return true; }
      if (!(this.sShear[i] < Infinity)) this.sShear[i] = F;
      if (!(this.sAdh[i] < Infinity)) this.sAdh[i] = F;
    }
    if (!(this.sPeelRate[i] > 0)) { this.sComp0T[i] = this.sCompT[i]; this.sComp0N[i] = this.sCompN[i]; }
    this.sPeelRate[i] = Math.max(this.sPeelRate[i], 1 / time);
    this.sLim[i] = 1;
    return true;
  }

  sealPeeling(i) { return !!this.sealed[i] && this.sPeelRate[i] > 0; }

  /* m of surface slide, excluding outward peel travel. */
  sealSlip(i) { return this.sealed[i] ? this.sSlip[i] : 0; }

  /* Reissue this anchor to preserve the seal's accumulated slide. */
  sealAnchor(i, out = [0, 0, 0]) {
    const o = 3 * i;
    out[0] = this.sA[o]; out[1] = this.sA[o + 1]; out[2] = this.sA[o + 2];
    return out;
  }

  sealNormal(i, out = [0, 0, 0]) {
    const o = 3 * i;
    out[0] = this.sN[o]; out[1] = this.sN[o + 1]; out[2] = this.sN[o + 2];
    return out;
  }

  /* Moves both sweep endpoints without adding slip. */
  placeAnchor(i, x, y, z, normal = null) {
    if (!this.sealed[i] || !Number.isFinite(x + y + z)) return false;
    const o = 3 * i;
    this.sA[o] = this.sA0[o] = x; this.sA[o + 1] = this.sA0[o + 1] = y; this.sA[o + 2] = this.sA0[o + 2] = z;
    this.sSlipAt[i] = this.sSlip[i];
    if (normal) {
      const l = Math.hypot(normal[0], normal[1], normal[2]);
      if (l > 1e-9 && Number.isFinite(l)) { this.sN[o] = normal[0] / l; this.sN[o + 1] = normal[1] / l; this.sN[o + 2] = normal[2] / l; }
    }
    return true;
  }

  unsealAll() {
    for (let i = 0; i <= this.n; i++) this.unseal(i);
  }

  /* The caller supplies weight through ext. A change in kg preserves node velocity. */
  addMass(i, kg) {
    if (!Number.isInteger(i) || i < 0 || i > this.n || !(kg >= 0) || !Number.isFinite(kg)) return false;
    this.addM[i] = kg;
    if (kg > 0) this._aLive = true;
    return true;
  }

  clearMass() { if (this._aLive) this.addM.fill(0); }

  /* N on the rod, averaged over the last step, including force before a seal breaks. */
  sealForce(i, out = [0, 0, 0]) {
    const f = this.sF, o = 3 * i;
    if (!Number.isInteger(i) || i < 0 || i > this.n) { out[0] = out[1] = out[2] = 0; return out; }
    out[0] = f[o]; out[1] = f[o + 1]; out[2] = f[o + 2];
    return out;
  }

  alignFrames() {
    const n = this.n, x = this.x, q = this.q;
    for (let j = 0; j < n; j++) {
      let tx = x[3 * j + 3] - x[3 * j], ty = x[3 * j + 4] - x[3 * j + 1], tz = x[3 * j + 5] - x[3 * j + 2];
      const tl = Math.hypot(tx, ty, tz);
      if (!(tl > 1e-12)) continue;
      tx /= tl; ty /= tl; tz /= tl;
      const qx = q[4 * j], qy = q[4 * j + 1], qz = q[4 * j + 2], qw = q[4 * j + 3];
      const dx = 2 * (qx * qz + qw * qy), dy = 2 * (qy * qz - qw * qx), dz = 1 - 2 * (qx * qx + qy * qy);
      const c = dx * tx + dy * ty + dz * tz;
      // Near-opposite tangents lack a stable rotation axis. Leave their alignment to the solver.
      if (c > 1 - 1e-12 || c < -0.985) continue;
      let rx = dy * tz - dz * ty, ry = dz * tx - dx * tz, rz = dx * ty - dy * tx, rw = 1 + c;
      const rl = Math.hypot(rx, ry, rz, rw);
      rx /= rl; ry /= rl; rz /= rl; rw /= rl;
      const nx = rw * qx + rx * qw + ry * qz - rz * qy, ny = rw * qy - rx * qz + ry * qw + rz * qx;
      const nz = rw * qz + rx * qy - ry * qx + rz * qw, nw = rw * qw - rx * qx - ry * qy - rz * qz;
      const il = 1 / Math.hypot(nx, ny, nz, nw);
      q[4 * j] = nx * il; q[4 * j + 1] = ny * il; q[4 * j + 2] = nz * il; q[4 * j + 3] = nw * il;
    }
  }

  radii(out) {
    const n = this.n, x = this.x;
    const seg = (j) => Math.hypot(x[3 * j + 3] - x[3 * j], x[3 * j + 4] - x[3 * j + 1], x[3 * j + 5] - x[3 * j + 2]) / this.len0[j];
    for (let i = 0; i <= n; i++) {
      const e = i === 0 ? seg(0) : i === n ? seg(n - 1) : (seg(i - 1) + seg(i)) / 2;
      out[i] = this.rad0[i] / Math.sqrt(Math.max(0.1, e));
    }
    return out;
  }

  /* ambient(x, y, z, out) writes the water velocity in m/s. */
  step(dt, ambient = null) {
    if (!(dt > 0) || !Number.isFinite(dt)) return;
    const k = this.knobs;
    const sg = this._sig;
    if (sg[0] !== k.E0 || sg[1] !== k.tipStiff || sg[2] !== k.shearFactor || sg[3] !== k.density || sg[4] !== k.addedMass || sg[5] !== this.mass) this.configure();
    let S = Math.max(1, Math.round(k.substeps) || 1);
    if (this.fixedRoot) {
      const r0 = this.root0, r1 = this.root1, a = this.qr0, b = this.qr1;
      const move = Math.hypot(r1[0] - r0[0], r1[1] - r0[1], r1[2] - r0[2]);
      const ang = 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])));
      const cap = Math.max(S, Math.round(positive(k.maxSubsteps, ROD_KNOBS.maxSubsteps)));
      S = Math.min(cap, Math.max(S, Math.ceil(move / positive(k.rootStep, ROD_KNOBS.rootStep)), Math.ceil(ang / positive(k.rootTurn, ROD_KNOBS.rootTurn))));
    }
    const its = Math.max(1, Math.round(k.iterations) || 1), ds = dt / S, ds2 = ds * ds;
    const F = this.rootForce, T = this.rootTorque, lS = this.lamS, lB = this.lamB, A = this.A, ll = this.ll;
    let fx = 0, fy = 0, fz = 0, tx = 0, ty = 0, tz = 0;
    const sealing = this.nSeals > 0;
    if (sealing || this._sLive) this._sAcc.fill(0);
    for (let s = 0; s < S; s++) {
      if (this.fixedRoot) this._placeRoot((s + 1) / S);
      this._masses();
      this._forces(ds, ambient);
      this._predict(ds);
      if (this.nSeals) this._pin((s + 1) / S, ds2);
      lS.fill(0); lB.fill(0);
      // A scaled-down Newton step leaves constraints short, so allow extra iterations.
      for (let it = 0, extra = 0; it < its + extra; it++) if (this._newton(ds2) < 1 && extra < 3) extra++;
      if (this.nSeals) this._held(ds2);
      this._finish(ds);
      if (!this.fixedRoot) continue;
      fx -= lS[0] / (ll[0] * ds2); fy -= lS[1] / (ll[0] * ds2); fz -= lS[2] / (ll[0] * ds2);
      if (this.on[0]) {
        tx -= (A[0] * lB[0] + A[3] * lB[1] + A[6] * lB[2]) / ds2;
        ty -= (A[1] * lB[0] + A[4] * lB[1] + A[7] * lB[2]) / ds2;
        tz -= (A[2] * lB[0] + A[5] * lB[1] + A[8] * lB[2]) / ds2;
      }
    }
    for (let i = 0; i < 3; i++) { this.root0[i] = this.root1[i]; this.qr0[i] = this.qr1[i]; }
    this.qr0[3] = this.qr1[3];
    if (!Number.isFinite(this.x[3 * this.n] + this.x[3 * this.n + 1] + this.x[3 * this.n + 2] + this.q[0] + this.q[4 * this.n - 1])) {
      if (this.fixedRoot) this._placeRoot(1);
      this.poseFromRest();
      this.resets = (this.resets ?? 0) + 1;
      fx = fy = fz = tx = ty = tz = 0;
      // Clear anchors on reset so they cannot pull the rod back out of its rest pose.
      for (let i = 0; i <= this.n; i++) if (this.unseal(i)) this.sealBroke[i] = 1;
      this._sAcc.fill(0);
    }
    if (sealing || this._sLive) {
      const a = this._sAcc, f = this.sF;
      for (let i = 0; i < a.length; i++) f[i] = a[i] / S;
      this.sA0.set(this.sA);
    }
    this._sLive = sealing;
    const held = this.fixedRoot ? 1 : 0, e = this.ext;
    F[0] = fx / S + held * e[0]; F[1] = fy / S + held * (e[1] + k.weightFactor * this.mN[0] * k.gravity); F[2] = fz / S + held * e[2];
    T[0] = tx / S; T[1] = ty / S; T[2] = tz / S;
  }

  _placeRoot(t) {
    const r0 = this.root0, r1 = this.root1, a = this.qr0, b = this.qr1, g = this.qg, x = this.x;
    x[0] = r0[0] + (r1[0] - r0[0]) * t; x[1] = r0[1] + (r1[1] - r0[1]) * t; x[2] = r0[2] + (r1[2] - r0[2]) * t;
    let gx = a[0] + (b[0] - a[0]) * t, gy = a[1] + (b[1] - a[1]) * t, gz = a[2] + (b[2] - a[2]) * t, gw = a[3] + (b[3] - a[3]) * t;
    const il = 1 / (Math.hypot(gx, gy, gz, gw) || 1);
    g[0] = gx * il; g[1] = gy * il; g[2] = gz * il; g[3] = gw * il;
  }

  /* Include the seal spring in the solve because a separate projection stalls at light tips. */
  _pin(t, ds2) {
    const n = this.n, p = this.p, Wp = this.Wp, M = this.Mp, A = this.sA, A0 = this.sA0, P = this._sP;
    for (let i = 0; i <= n; i++) {
      if (!this.sealed[i]) continue;
      const o = 3 * i, w = 9 * i;
      let ax = A0[o] + (A[o] - A0[o]) * t, ay = A0[o + 1] + (A[o + 1] - A0[o + 1]) * t, az = A0[o + 2] + (A[o + 2] - A0[o + 2]) * t;
      let ci = this.sC[i];
      if (this.sLim[i]) {
        const d = this._limit(i, ax, ay, az, ds2);
        if (!d) continue;
        ax += d[0]; ay += d[1]; az += d[2]; ci = this._ce;
      }
      const px = P[o] = p[o], py = P[o + 1] = p[o + 1], pz = P[o + 2] = p[o + 2];
      if (!(this.sC[i] > 0)) { Wp.fill(0, w, w + 9); p[o] = ax; p[o + 1] = ay; p[o + 2] = az; continue; }
      const k = ds2 / ci, a00 = M[w] + k, a01 = M[w + 1], a02 = M[w + 2], a11 = M[w + 4] + k, a12 = M[w + 5], a22 = M[w + 8] + k;
      const c00 = a11 * a22 - a12 * a12, c01 = a02 * a12 - a01 * a22, c02 = a01 * a12 - a02 * a11;
      const c11 = a00 * a22 - a02 * a02, c12 = a01 * a02 - a00 * a12, c22 = a00 * a11 - a01 * a01;
      const id = 1 / (a00 * c00 + a01 * c01 + a02 * c02);
      Wp[w] = c00 * id; Wp[w + 1] = c01 * id; Wp[w + 2] = c02 * id;
      Wp[w + 3] = c01 * id; Wp[w + 4] = c11 * id; Wp[w + 5] = c12 * id;
      Wp[w + 6] = c02 * id; Wp[w + 7] = c12 * id; Wp[w + 8] = c22 * id;
      const ex = k * (ax - px), ey = k * (ay - py), ez = k * (az - pz);
      p[o] = px + Wp[w] * ex + Wp[w + 1] * ey + Wp[w + 2] * ez;
      p[o + 1] = py + Wp[w + 3] * ex + Wp[w + 4] * ey + Wp[w + 5] * ez;
      p[o + 2] = pz + Wp[w + 6] * ex + Wp[w + 7] * ey + Wp[w + 8] * ez;
    }
  }

  /* Apply anchor slide to both sweep endpoints. Return null when the peel releases. */
  _limit(i, ax, ay, az, ds2) {
    const o = 3 * i, p = this.p, A = this.sA, A0 = this.sA0, c = this.sC[i], d = this._sD ??= [0, 0, 0], U = this.sU;
    const peeling = this.sPeelRate[i] > 0;
    let k = 1;
    if (peeling) {
      k = this.sPeelK[i] = Math.max(0, this.sPeelK[i] - Math.sqrt(ds2) * this.sPeelRate[i]);
      if (k <= 1e-9) { this.unseal(i); this.sealPeeled[i] = 1; return null; }
    }
    const gx = ax - p[o], gy = ay - p[o + 1], gz = az - p[o + 2], nx = this.sN[o], ny = this.sN[o + 1], nz = this.sN[o + 2];
    let gn = 0, tx = gx, ty = gy, tz = gz;
    if (nx || ny || nz) { gn = gx * nx + gy * ny + gz * nz; tx -= gn * nx; ty -= gn * ny; tz -= gn * nz; }
    const lt = Math.hypot(tx, ty, tz), ux = lt > 1e-12 ? tx / lt : 0, uy = lt > 1e-12 ? ty / lt : 0, uz = lt > 1e-12 ? tz / lt : 0;
    // Keep force targets nonnegative so the spring cannot reverse direction.
    const on = this.knobs.sealComp > 0, oT = !on ? 0 : peeling ? this.sComp0T[i] + (1 - k) * (this.sCompT[i] - this.sComp0T[i]) : this.sCompT[i];
    // Increase compliance as limits fall to preserve the clip gap.
    const ce = this._ce = peeling && this.knobs.sealPeelSoft ? c / k : c;
    let tgtT = Math.max(0, this.sShear[i] * k - oT), limT = tgtT * ce;
    // Drop learned shear overshoot when the slide direction changes sharply.
    if (lt > limT && lt > 1e-12 && (U[o] || U[o + 1] || U[o + 2]) && ux * U[o] + uy * U[o + 1] + uz * U[o + 2] < 0.5) {
      this.sCompT[i] = this.sComp0T[i] = 0;
      tgtT = Math.max(0, this.sShear[i] * k); limT = tgtT * ce;
    }
    this.sTgtT[i] = tgtT;
    d[0] = d[1] = d[2] = 0; this.sClip[i] = 0;
    if (lt > limT && lt > 1e-12) {
      const s = limT / lt - 1;
      d[0] = tx * s; d[1] = ty * s; d[2] = tz * s;
      U[o] = ux; U[o + 1] = uy; U[o + 2] = uz;
      this.sSlip[i] += lt - limT; this.sClip[i] = 1;
    }
    if (nx || ny || nz) {
      // A negative gap is outward pull. Contact handles compression.
      if (peeling) {
        const oN = on ? this.sComp0N[i] + (1 - k) * (this.sCompN[i] - this.sComp0N[i]) : 0, tgtN = this.sTgtN[i] = Math.max(0, this.sAdh[i] * k - oN), off = -gn - tgtN * ce;
        if (off > 0) { d[0] += off * nx; d[1] += off * ny; d[2] += off * nz; this.sClip[i] |= 2; }
      } else if (-gn > this.sAdh[i] * k * c) this.sealOver[i] = 1;
    }
    if (d[0] || d[1] || d[2]) for (let a = 0; a < 3; a++) { A[o + a] += d[a]; A0[o + a] += d[a]; }
    return d;
  }

  /* Learn from solved force because clipping acts on the predicted position. */
  _learn(i, fx, fy, fz, ds) {
    const g = Math.min(1, this.knobs.sealComp), f = this.sClip[i], T = this.sCompT, Nn = this.sCompN;
    if (!(g > 0)) { T[i] = Nn[i] = this.sComp0T[i] = this.sComp0N[i] = 0; return; }
    const o = 3 * i, nx = this.sN[o], ny = this.sN[o + 1], nz = this.sN[o + 2], fn = fx * nx + fy * ny + fz * nz;
    const fade = Math.exp(-ds / (this.knobs.sealCompTau > 0 ? this.knobs.sealCompTau : ROD_KNOBS.sealCompTau));
    if (f & 1) {
      const U = this.sU, ft = fx * U[o] + fy * U[o + 1] + fz * U[o + 2];
      T[i] = Math.max(0, T[i] + g * (ft - this.sTgtT[i] - T[i]));
    } else T[i] *= fade;
    if (f & 2) Nn[i] = Math.max(0, Nn[i] + g * (-fn - this.sTgtN[i] - Nn[i]));
    else Nn[i] *= fade;
    this.sComp0T[i] = Math.min(this.sComp0T[i], T[i]); this.sComp0N[i] = Math.min(this.sComp0N[i], Nn[i]);
  }

  /* Subtract stretch/shear reactions from the momentum change to isolate seal force. */
  _held(ds2) {
    const n = this.n, p = this.p, M = this.Mp, P = this._sP, lS = this.lamS, ll = this.ll, acc = this._sAcc, brk = this.knobs.sealBreak;
    for (let i = 0; i <= n; i++) {
      if (!this.sealed[i]) continue;
      const o = 3 * i, w = 9 * i, dx = p[o] - P[o], dy = p[o + 1] - P[o + 1], dz = p[o + 2] - P[o + 2];
      let gx = 0, gy = 0, gz = 0;
      if (i < n) { gx -= lS[o] / ll[i]; gy -= lS[o + 1] / ll[i]; gz -= lS[o + 2] / ll[i]; }
      if (i > 0) { gx += lS[o - 3] / ll[i - 1]; gy += lS[o - 2] / ll[i - 1]; gz += lS[o - 1] / ll[i - 1]; }
      const fx = (M[w] * dx + M[w + 1] * dy + M[w + 2] * dz - gx) / ds2;
      const fy = (M[w + 3] * dx + M[w + 4] * dy + M[w + 5] * dz - gy) / ds2;
      const fz = (M[w + 6] * dx + M[w + 7] * dy + M[w + 8] * dz - gz) / ds2;
      acc[o] += fx; acc[o + 1] += fy; acc[o + 2] += fz;
      if (this.sLim[i]) this._learn(i, fx, fy, fz, Math.sqrt(ds2));
      if (brk && Math.hypot(fx, fy, fz) > this.sMax[i]) { this.unseal(i); this.sealBroke[i] = 1; }
    }
  }

  _masses() {
    const n = this.n, x = this.x, q = this.q, tE = this.tE, lE = this.lE, Wp = this.Wp, Wt = this.Wt, ma = this.maE;
    const k = this.knobs, rho = SEAWATER.rho, mu = SEAWATER.mu, cd = Math.max(0, k.cdCross), cf = Math.max(0, k.cfSkin);
    for (let e = 0; e < n; e++) {
      let dx = x[3 * e + 3] - x[3 * e], dy = x[3 * e + 4] - x[3 * e + 1], dz = x[3 * e + 5] - x[3 * e + 2];
      const l = Math.hypot(dx, dy, dz);
      lE[e] = l;
      if (l > 1e-12) { dx /= l; dy /= l; dz /= l; } else { dx = 0; dy = 0; dz = 1; }
      tE[3 * e] = dx; tE[3 * e + 1] = dy; tE[3 * e + 2] = dz;
    }
    for (let i = 0; i <= n; i++) {
      const o = 9 * i;
      if (this.fixedRoot && i === 0) { Wp.fill(0, o, o + 9); continue; }
      const m = this._aLive ? this.mN[i] + this.addM[i] : this.mN[i];
      let a00 = m, a01 = 0, a02 = 0, a11 = m, a12 = 0, a22 = m, perp = m, ap = 0, bp = 0, apar = 0, nx = 0, ny = 0, nz = 0;
      for (let e = i - 1; e <= i; e++) {
        if (e < 0 || e >= n) continue;
        const c = ma[e] / 2, t0 = tE[3 * e], t1 = tE[3 * e + 1], t2 = tE[3 * e + 2], r = this.rE[e], l = lE[e];
        a00 += c * (1 - t0 * t0); a01 -= c * t0 * t1; a02 -= c * t0 * t2;
        a11 += c * (1 - t1 * t1); a12 -= c * t1 * t2; a22 += c * (1 - t2 * t2);
        perp += c;
        // Crossflow uses Cd = cd + 24/Re, matching the tank's blunt-body drag law.
        ap += 0.5 * rho * cd * r * l; bp += cd > 0 ? 6 * mu * l : 0; apar += 0.5 * Math.PI * rho * cf * r * l;
        nx += t0; ny += t1; nz += t2;
      }
      const c00 = a11 * a22 - a12 * a12, c01 = a02 * a12 - a01 * a22, c02 = a01 * a12 - a02 * a11;
      const c11 = a00 * a22 - a02 * a02, c12 = a01 * a02 - a00 * a12, c22 = a00 * a11 - a01 * a01;
      const det = a00 * c00 + a01 * c01 + a02 * c02, id = det > 0 ? 1 / det : 0;
      Wp[o] = c00 * id; Wp[o + 1] = c01 * id; Wp[o + 2] = c02 * id;
      Wp[o + 3] = c01 * id; Wp[o + 4] = c11 * id; Wp[o + 5] = c12 * id;
      Wp[o + 6] = c02 * id; Wp[o + 7] = c12 * id; Wp[o + 8] = c22 * id;
      // Conserve momentum as added mass rotates so the mass change cannot inject energy at fixed velocity.
      const M = this.Mp, v = this.v;
      if (this._mOld) {
        const vx = v[3 * i], vy = v[3 * i + 1], vz = v[3 * i + 2];
        let px = M[o] * vx + M[o + 1] * vy + M[o + 2] * vz, py = M[o + 3] * vx + M[o + 4] * vy + M[o + 5] * vz, pz = M[o + 6] * vx + M[o + 7] * vy + M[o + 8] * vz;
        if (this._aLive) { const da = this.addM[i] - this._aIn[i]; px += da * vx; py += da * vy; pz += da * vz; }
        v[3 * i] = Wp[o] * px + Wp[o + 1] * py + Wp[o + 2] * pz;
        v[3 * i + 1] = Wp[o + 3] * px + Wp[o + 4] * py + Wp[o + 5] * pz;
        v[3 * i + 2] = Wp[o + 6] * px + Wp[o + 7] * py + Wp[o + 8] * pz;
      }
      M[o] = a00; M[o + 1] = a01; M[o + 2] = a02; M[o + 3] = a01; M[o + 4] = a11; M[o + 5] = a12; M[o + 6] = a02; M[o + 7] = a12; M[o + 8] = a22;
      const nl = Math.hypot(nx, ny, nz) || 1;
      this.tN[3 * i] = nx / nl; this.tN[3 * i + 1] = ny / nl; this.tN[3 * i + 2] = nz / nl;
      this.mPerp[i] = perp; this.aPerp[i] = ap; this.bPerp[i] = bp; this.aPar[i] = apar;
    }
    this._mOld = true;
    if (this._aLive) { this._aIn.set(this.addM); this._aLive = this.addM.some((v) => v > 0); }
    for (let j = 0; j < n; j++) {
      const qx = q[4 * j], qy = q[4 * j + 1], qz = q[4 * j + 2], qw = q[4 * j + 3], o = 9 * j, iJ = 1 / this.J1[j];
      const dx = 2 * (qx * qz + qw * qy), dy = 2 * (qy * qz - qw * qx), dz = 1 - 2 * (qx * qx + qy * qy);
      Wt[o] = iJ * (1 - 0.5 * dx * dx); Wt[o + 1] = -0.5 * iJ * dx * dy; Wt[o + 2] = -0.5 * iJ * dx * dz;
      Wt[o + 3] = Wt[o + 1]; Wt[o + 4] = iJ * (1 - 0.5 * dy * dy); Wt[o + 5] = -0.5 * iJ * dy * dz;
      Wt[o + 6] = Wt[o + 2]; Wt[o + 7] = Wt[o + 5]; Wt[o + 8] = iJ * (1 - 0.5 * dz * dz);
    }
  }

  /* Solve drag implicitly so large steps cannot reverse relative velocity. */
  _forces(ds, ambient) {
    const n = this.n, x = this.x, v = this.v, ext = this.ext, Wp = this.Wp, k = this.knobs, u = this._amb, gy = k.weightFactor * k.gravity;
    const rho = SEAWATER.rho, mu = SEAWATER.mu, rt = this.rad0[n];
    for (let i = 0; i <= n; i++) {
      if (this.fixedRoot && i === 0) continue;
      const o = 9 * i, f0 = ext[3 * i], f1 = ext[3 * i + 1] + this.mN[i] * gy, f2 = ext[3 * i + 2];
      let vx = v[3 * i] + ds * (Wp[o] * f0 + Wp[o + 1] * f1 + Wp[o + 2] * f2);
      let vy = v[3 * i + 1] + ds * (Wp[o + 3] * f0 + Wp[o + 4] * f1 + Wp[o + 5] * f2);
      let vz = v[3 * i + 2] + ds * (Wp[o + 6] * f0 + Wp[o + 7] * f1 + Wp[o + 8] * f2);
      u[0] = u[1] = u[2] = 0;
      if (ambient) ambient(x[3 * i], x[3 * i + 1], x[3 * i + 2], u);
      const wx = vx - u[0], wy = vy - u[1], wz = vz - u[2], t0 = this.tN[3 * i], t1 = this.tN[3 * i + 1], t2 = this.tN[3 * i + 2];
      const wa = wx * t0 + wy * t1 + wz * t2;
      const px = wx - wa * t0, py = wy - wa * t1, pz = wz - wa * t2, pl = Math.hypot(px, py, pz);
      const mp = Math.max(1e-12, this.mPerp[i]), ma = Math.max(1e-12, this._aLive ? this.mN[i] + this.addM[i] : this.mN[i]);
      const sp = pl > 0 ? slow(pl, ds * this.aPerp[i] / mp, ds * this.bPerp[i] / mp) / pl : 1;
      let qa = this.aPar[i], qb = 0;
      if (i === n && k.tipCap && wa > 0) {
        // Mirrors sphereCd in buoyancy-core.js. Expand the Stokes term to avoid 1/Re.
        const re = rho * wa * 2 * rt / mu;
        qa += 0.5 * rho * Math.PI * rt * rt * (6 / (1 + Math.sqrt(re)) + 0.4); qb = 6 * Math.PI * mu * rt;
      }
      const al = Math.abs(wa), sa = al > 0 ? Math.sign(wa) * slow(al, ds * qa / ma, ds * qb / ma) : 0;
      vx = u[0] + px * sp + sa * t0; vy = u[1] + py * sp + sa * t1; vz = u[2] + pz * sp + sa * t2;
      // Floor grip uses world velocity so current does not move the gripped node.
      if (this._gLive && this.gripRate[i] > 0 && !this.sealed[i]) {
        const G = this.gripN, nx = G[3 * i], ny = G[3 * i + 1], nz = G[3 * i + 2], vn = vx * nx + vy * ny + vz * nz;
        const tx = vx - vn * nx, ty = vy - vn * ny, tz = vz - vn * nz, tl = Math.hypot(tx, ty, tz), h = ds * this.gripRate[i];
        if (tl > 0) {
          const f = Math.min(tl * h / (1 + h), ds * this.gripMax[i] / mp) / tl;
          vx -= tx * f; vy -= ty * f; vz -= tz * f;
        }
      }
      v[3 * i] = vx; v[3 * i + 1] = vy; v[3 * i + 2] = vz;
    }
  }

  _predict(ds) {
    const n = this.n, x = this.x, v = this.v, p = this.p, q = this.q, qp = this.qp, om = this.om;
    p[0] = x[0]; p[1] = x[1]; p[2] = x[2];
    for (let i = this.fixedRoot ? 1 : 0; i <= n; i++) for (let a = 0; a < 3; a++) p[3 * i + a] = x[3 * i + a] + ds * v[3 * i + a];
    for (let j = 0; j < n; j++) turn(q, 4 * j, 0.5 * ds * om[3 * j], 0.5 * ds * om[3 * j + 1], 0.5 * ds * om[3 * j + 2], qp, 4 * j);
  }

  /* Each block groups stretch/shear j and bend/twist j. Mirrors CoupledRod.assemble in arm-rod-coupled.js. */
  _newton(ds2) {
    const n = this.n, p = this.p, qp = this.qp, D = this.D, E = this.E, b = this.b, d3 = this.d3, ll = this.ll, A = this.A, alS = this.alS;
    const Wp = this.Wp, Wt = this.Wt, lS = this.lamS, lB = this.lamB, on = this.on, R = this.rest, g = this.qg;
    const K = this._k, T1 = this._t1, T2 = this._t2, T3 = this._t3;
    for (let j = 0; j < n; j++) {
      const qx = qp[4 * j], qy = qp[4 * j + 1], qz = qp[4 * j + 2], qw = qp[4 * j + 3];
      const l = ll[j] = this.len0[j] * this.lam[j];
      const ex = 2 * (qx * qz + qw * qy), ey = 2 * (qy * qz - qw * qx), ez = 1 - 2 * (qx * qx + qy * qy);
      d3[3 * j] = ex; d3[3 * j + 1] = ey; d3[3 * j + 2] = ez;
      const gx = (p[3 * j + 3] - p[3 * j]) / l - ex, gy = (p[3 * j + 4] - p[3 * j + 1]) / l - ey, gz = (p[3 * j + 5] - p[3 * j + 2]) / l - ez;
      const ss = this.stretchScale[j] * l * ds2, cs = 1 / (this.GA[j] * ss), ca = 1 / (this.EA[j] * ss), dc = ca - cs, o = 9 * j;
      alS[o] = cs + dc * ex * ex; alS[o + 1] = dc * ex * ey; alS[o + 2] = dc * ex * ez;
      alS[o + 3] = alS[o + 1]; alS[o + 4] = cs + dc * ey * ey; alS[o + 5] = dc * ey * ez;
      alS[o + 6] = alS[o + 2]; alS[o + 7] = alS[o + 5]; alS[o + 8] = cs + dc * ez * ez;
      const mx = lS[3 * j], my = lS[3 * j + 1], mz = lS[3 * j + 2];
      b[6 * j] = -(gx + alS[o] * mx + alS[o + 1] * my + alS[o + 2] * mz);
      b[6 * j + 1] = -(gy + alS[o + 3] * mx + alS[o + 4] * my + alS[o + 5] * mz);
      b[6 * j + 2] = -(gz + alS[o + 6] * mx + alS[o + 7] * my + alS[o + 8] * mz);
    }
    for (let j = 0; j < n; j++) {
      on[j] = j > 0 || this.fixedRoot ? 1 : 0;
      if (!on[j]) { b[6 * j + 3] = b[6 * j + 4] = b[6 * j + 5] = 0; continue; }
      const P = j > 0 ? qp : g, pa = j > 0 ? 4 * (j - 1) : 0;
      const ax = P[pa], ay = P[pa + 1], az = P[pa + 2], aw = P[pa + 3];
      const bx = qp[4 * j], by = qp[4 * j + 1], bz = qp[4 * j + 2], bw = qp[4 * j + 3];
      const rx = aw * bx - ax * bw - ay * bz + az * by, ry = aw * by + ax * bz - ay * bw - az * bx;
      const rz = aw * bz - ax * by + ay * bx - az * bw, rw = aw * bw + ax * bx + ay * by + az * bz;
      const r0x = R[4 * j], r0y = R[4 * j + 1], r0z = R[4 * j + 2], r0w = R[4 * j + 3];
      // Compare full quaternions to choose the rest rotation's sign.
      const dp = (rx - r0x) ** 2 + (ry - r0y) ** 2 + (rz - r0z) ** 2 + (rw - r0w) ** 2;
      const dm = (rx + r0x) ** 2 + (ry + r0y) ** 2 + (rz + r0z) ** 2 + (rw + r0w) ** 2, sg = dp <= dm ? 1 : -1;
      const ib = this.lv[j] / (4 * this.bendScale[j] * ds2), cb = ib / (this.EIv[j] * this.limitScale[j]), ct = ib / (this.GJv[j] * this.twistScale[j]);
      b[6 * j + 3] = -(rx - sg * r0x + cb * lB[3 * j]);
      b[6 * j + 4] = -(ry - sg * r0y + cb * lB[3 * j + 1]);
      b[6 * j + 5] = -(rz - sg * r0z + ct * lB[3 * j + 2]);
      // Bend/twist Jacobian A = ½(rw·I − [r]×)·R_aᵀ.
      const xx = ax * ax, yy = ay * ay, zz = az * az, xy = ax * ay, xz = ax * az, yz = ay * az, wx = aw * ax, wy = aw * ay, wz = aw * az;
      const R0 = 1 - 2 * (yy + zz), R1 = 2 * (xy + wz), R2 = 2 * (xz - wy);
      const R3 = 2 * (xy - wz), R4 = 1 - 2 * (xx + zz), R5 = 2 * (yz + wx);
      const R6 = 2 * (xz + wy), R7 = 2 * (yz - wx), R8 = 1 - 2 * (xx + yy), o = 9 * j;
      A[o] = 0.5 * (rw * R0 + rz * R3 - ry * R6); A[o + 1] = 0.5 * (rw * R1 + rz * R4 - ry * R7); A[o + 2] = 0.5 * (rw * R2 + rz * R5 - ry * R8);
      A[o + 3] = 0.5 * (-rz * R0 + rw * R3 + rx * R6); A[o + 4] = 0.5 * (-rz * R1 + rw * R4 + rx * R7); A[o + 5] = 0.5 * (-rz * R2 + rw * R5 + rx * R8);
      A[o + 6] = 0.5 * (ry * R0 - rx * R3 + rw * R6); A[o + 7] = 0.5 * (ry * R1 - rx * R4 + rw * R7); A[o + 8] = 0.5 * (ry * R2 - rx * R5 + rw * R8);
    }
    D.fill(0); E.fill(0);
    for (let j = 0; j < n; j++) {
      const o = 36 * j, l = ll[j], w = 1 / (l * l), pa = 9 * j, pb = 9 * j + 9, ta = 9 * j;
      crossMat(d3[3 * j], d3[3 * j + 1], d3[3 * j + 2], K);
      mm(K, 0, Wt, ta, T1, 0);
      mmt(T1, 0, K, 0, T2, 0);
      for (let i = 0; i < 3; i++) for (let c = 0; c < 3; c++) {
        D[o + 6 * i + c] = (Wp[pa + 3 * i + c] + Wp[pb + 3 * i + c]) * w + T2[3 * i + c] + alS[ta + 3 * i + c];
      }
      if (on[j]) {
        mmt(T1, 0, A, 9 * j, T2, 0);         // Diagonal coupling between stretch/shear and bend/twist at j.
        put(D, o, 0, 3, T2, 0, 1); put(D, o, 3, 0, T2, 0, 1, true);
        for (let i = 0; i < 9; i++) T3[i] = Wt[ta + i] + (j > 0 ? Wt[ta - 9 + i] : 0);
        mm(A, 9 * j, T3, 0, T2, 0);
        mmt(T2, 0, A, 9 * j, T3, 0);
        put(D, o, 3, 3, T3, 0, 1);
        const ib = this.lv[j] / (4 * this.bendScale[j] * ds2), cb = ib / (this.EIv[j] * this.limitScale[j]);
        D[o + 21] += cb; D[o + 28] += cb; D[o + 35] += ib / (this.GJv[j] * this.twistScale[j]);
      } else { D[o + 21] = 1; D[o + 28] = 1; D[o + 35] = 1; }
      if (j === n - 1) continue;
      const e = o, w2 = 1 / (l * ll[j + 1]);
      for (let i = 0; i < 3; i++) for (let c = 0; c < 3; c++) E[e + 6 * i + c] = -Wp[pb + 3 * i + c] * w2;
      mmt(T1, 0, A, 9 * j + 9, T2, 0);        // Upper-block coupling between stretch/shear j and bend/twist j+1.
      put(E, e, 0, 3, T2, 0, -1);
      if (on[j]) {
        mm(A, 9 * j, Wt, ta, T2, 0);
        mmt(T2, 0, A, 9 * j + 9, T3, 0);
        put(E, e, 3, 3, T3, 0, -1);
      }
    }
    this._solveBlocks();
    const dl = this.dl, dP = this.dP, dT = this.dT, turnMax = positive(this.knobs.stepTurn, ROD_KNOBS.stepTurn);
    // Scale the whole Newton step together so a large local correction cannot overshoot.
    let alpha = 1;
    for (let i = this.fixedRoot ? 1 : 0; i <= n; i++) {
      let gx = 0, gy = 0, gz = 0;
      if (i < n) { gx -= dl[6 * i] / ll[i]; gy -= dl[6 * i + 1] / ll[i]; gz -= dl[6 * i + 2] / ll[i]; }
      if (i > 0) { gx += dl[6 * i - 6] / ll[i - 1]; gy += dl[6 * i - 5] / ll[i - 1]; gz += dl[6 * i - 4] / ll[i - 1]; }
      const o = 9 * i;
      const mx = dP[3 * i] = Wp[o] * gx + Wp[o + 1] * gy + Wp[o + 2] * gz;
      const my = dP[3 * i + 1] = Wp[o + 3] * gx + Wp[o + 4] * gy + Wp[o + 5] * gz;
      const mz = dP[3 * i + 2] = Wp[o + 6] * gx + Wp[o + 7] * gy + Wp[o + 8] * gz;
      const reach = 0.5 * Math.min(i < n ? ll[i] : Infinity, i > 0 ? ll[i - 1] : Infinity), m = Math.hypot(mx, my, mz);
      if (m > reach) alpha = Math.min(alpha, reach / m);
    }
    for (let j = 0; j < n; j++) {
      const lx = dl[6 * j], ly = dl[6 * j + 1], lz = dl[6 * j + 2], dx = d3[3 * j], dy = d3[3 * j + 1], dz = d3[3 * j + 2];
      let tx = ly * dz - lz * dy, ty = lz * dx - lx * dz, tz = lx * dy - ly * dx;
      if (on[j]) {
        const a = 9 * j, bx = dl[6 * j + 3], by = dl[6 * j + 4], bz = dl[6 * j + 5];
        tx += A[a] * bx + A[a + 3] * by + A[a + 6] * bz; ty += A[a + 1] * bx + A[a + 4] * by + A[a + 7] * bz; tz += A[a + 2] * bx + A[a + 5] * by + A[a + 8] * bz;
      }
      if (j + 1 < n) {
        const a = 9 * j + 9, bx = dl[6 * j + 9], by = dl[6 * j + 10], bz = dl[6 * j + 11];
        tx -= A[a] * bx + A[a + 3] * by + A[a + 6] * bz; ty -= A[a + 1] * bx + A[a + 4] * by + A[a + 7] * bz; tz -= A[a + 2] * bx + A[a + 5] * by + A[a + 8] * bz;
      }
      const o = 9 * j;
      const wx = dT[3 * j] = Wt[o] * tx + Wt[o + 1] * ty + Wt[o + 2] * tz;
      const wy = dT[3 * j + 1] = Wt[o + 3] * tx + Wt[o + 4] * ty + Wt[o + 5] * tz;
      const wz = dT[3 * j + 2] = Wt[o + 6] * tx + Wt[o + 7] * ty + Wt[o + 8] * tz;
      const m = Math.hypot(wx, wy, wz);
      if (m > turnMax) alpha = Math.min(alpha, turnMax / m);
    }
    for (let j = 0; j < n; j++) {
      lS[3 * j] += alpha * dl[6 * j]; lS[3 * j + 1] += alpha * dl[6 * j + 1]; lS[3 * j + 2] += alpha * dl[6 * j + 2];
      if (on[j]) { lB[3 * j] += alpha * dl[6 * j + 3]; lB[3 * j + 1] += alpha * dl[6 * j + 4]; lB[3 * j + 2] += alpha * dl[6 * j + 5]; }
      turn(qp, 4 * j, 0.5 * alpha * dT[3 * j], 0.5 * alpha * dT[3 * j + 1], 0.5 * alpha * dT[3 * j + 2], qp, 4 * j);
    }
    for (let i = this.fixedRoot ? 1 : 0; i <= n; i++) {
      p[3 * i] += alpha * dP[3 * i]; p[3 * i + 1] += alpha * dP[3 * i + 1]; p[3 * i + 2] += alpha * dP[3 * i + 2];
    }
    return alpha;
  }

  /* Symmetric block Thomas solve with 6×6 Cholesky pivots. */
  _solveBlocks() {
    const n = this.n, D = this.D, E = this.E, L = this.L, Z = this.Z, b = this.b, dl = this.dl, t = this._u6, y = this._v6;
    for (let j = 0; j < n; j++) {
      const o = 36 * j;
      for (let i = 0; i < 36; i++) L[o + i] = D[o + i];
      if (j > 0) {
        const e = 36 * (j - 1);
        for (let i = 0; i < 6; i++) for (let c = 0; c <= i; c++) {
          let s = 0;
          for (let m = 0; m < 6; m++) s += E[e + 6 * m + i] * Z[e + 6 * m + c];
          L[o + 6 * i + c] -= s;
        }
      }
      for (let i = 0; i < 6; i++) for (let c = 0; c <= i; c++) {
        let s = L[o + 6 * i + c];
        for (let m = 0; m < c; m++) s -= L[o + 6 * i + m] * L[o + 6 * c + m];
        if (i === c) L[o + 7 * i] = Math.sqrt(s > 1e-300 ? s : 1e-300);
        else L[o + 6 * i + c] = s / L[o + 7 * c];
      }
      for (let i = 0; i < 6; i++) {
        let s = b[6 * j + i];
        if (j > 0) { const e = 36 * (j - 1); for (let m = 0; m < 6; m++) s -= E[e + 6 * m + i] * dl[6 * j - 6 + m]; }
        y[i] = s;
      }
      this._chol(o, y, dl, 6 * j);
      if (j === n - 1) continue;
      const e = 36 * j;
      for (let c = 0; c < 6; c++) {
        for (let i = 0; i < 6; i++) {
          let s = E[e + 6 * i + c];
          for (let m = 0; m < i; m++) s -= L[o + 6 * i + m] * t[m];
          t[i] = s / L[o + 7 * i];
        }
        for (let i = 5; i >= 0; i--) {
          let s = t[i];
          for (let m = i + 1; m < 6; m++) s -= L[o + 6 * m + i] * Z[e + 6 * m + c];
          Z[e + 6 * i + c] = s / L[o + 7 * i];
        }
      }
    }
    for (let j = n - 2; j >= 0; j--) {
      const e = 36 * j;
      for (let i = 0; i < 6; i++) {
        let s = 0;
        for (let m = 0; m < 6; m++) s += Z[e + 6 * i + m] * dl[6 * j + 6 + m];
        dl[6 * j + i] -= s;
      }
    }
  }

  _chol(o, rhs, out, oo) {
    const L = this.L, t = this._u6;
    for (let i = 0; i < 6; i++) {
      let s = rhs[i];
      for (let m = 0; m < i; m++) s -= L[o + 6 * i + m] * t[m];
      t[i] = s / L[o + 7 * i];
    }
    for (let i = 5; i >= 0; i--) {
      let s = t[i];
      for (let m = i + 1; m < 6; m++) s -= L[o + 6 * m + i] * out[oo + m];
      out[oo + i] = s / L[o + 7 * i];
    }
  }

  _finish(ds) {
    const n = this.n, x = this.x, v = this.v, p = this.p, q = this.q, qp = this.qp, om = this.om, k = this.knobs;
    const decay = k.damp > 0 ? Math.exp(-k.damp * ds) : 1, vmax = k.maxSpeed, wmax = k.maxSpin;
    for (let i = 0; i <= n; i++) {
      let vx = (p[3 * i] - x[3 * i]) / ds, vy = (p[3 * i + 1] - x[3 * i + 1]) / ds, vz = (p[3 * i + 2] - x[3 * i + 2]) / ds;
      const sp = Math.hypot(vx, vy, vz), c = (sp > vmax ? vmax / sp : 1) * decay;
      v[3 * i] = vx * c; v[3 * i + 1] = vy * c; v[3 * i + 2] = vz * c;
      x[3 * i] = p[3 * i]; x[3 * i + 1] = p[3 * i + 1]; x[3 * i + 2] = p[3 * i + 2];
    }
    for (let j = 0; j < n; j++) {
      const ax = qp[4 * j], ay = qp[4 * j + 1], az = qp[4 * j + 2], aw = qp[4 * j + 3];
      const bx = -q[4 * j], by = -q[4 * j + 1], bz = -q[4 * j + 2], bw = q[4 * j + 3];
      const rx = aw * bx + ax * bw + ay * bz - az * by, ry = aw * by - ax * bz + ay * bw + az * bx, rz = aw * bz + ax * by - ay * bx + az * bw;
      const rw = aw * bw - ax * bx - ay * by - az * bz, sl = Math.hypot(rx, ry, rz), sw = rw >= 0 ? 1 : -1;
      const g = (sl > 1e-12 ? 2 * Math.atan2(sl, Math.abs(rw)) / sl : 2) * sw / ds;
      let wx = rx * g, wy = ry * g, wz = rz * g;
      const wl = Math.hypot(wx, wy, wz), c = (wl > wmax ? wmax / wl : 1) * decay;
      om[3 * j] = wx * c; om[3 * j + 1] = wy * c; om[3 * j + 2] = wz * c;
      q[4 * j] = ax; q[4 * j + 1] = ay; q[4 * j + 2] = az; q[4 * j + 3] = aw;
    }
  }
}

export const REPROJECT = { on: 0, edge: 1, off: 2, lost: 3 };

const _rn = [0, 0, 0];

/* surface takes x, y, z, and an output normal. Query the original primitive only.
   maxCurve is in 1/m. Peeling anchors skip reprojection. */
export function reprojectSeal(rod, i, surface, radius, { maxTurn = 0.35, maxCurve = 0.5 / radius, maxShift = radius, minTurn = 1e-6 } = {}) {
  if (!rod.sealed[i]) return REPROJECT.lost;
  if (rod.sealPeeling(i)) return REPROJECT.on;
  const o = 3 * i, A = rod.sA, ax = A[o], ay = A[o + 1], az = A[o + 2];
  const d = surface(ax, ay, az, _rn), nl = Math.hypot(_rn[0], _rn[1], _rn[2]);
  if (!Number.isFinite(d) || !(nl > 1e-9) || !Number.isFinite(nl)) return REPROJECT.lost;
  const nx = _rn[0] / nl, ny = _rn[1] / nl, nz = _rn[2] / nl, sh = d - radius;
  if (Math.abs(sh) > maxShift) return REPROJECT.off;
  const N = rod.sN;
  if (N[o] || N[o + 1] || N[o + 2]) {
    const turn = Math.acos(Math.max(-1, Math.min(1, N[o] * nx + N[o + 1] * ny + N[o + 2] * nz))), arc = rod.sSlip[i] - rod.sSlipAt[i];
    if (turn > maxTurn || (turn > minTurn && turn > maxCurve * arc)) return REPROJECT.edge;
  }
  _rn[0] = nx; _rn[1] = ny; _rn[2] = nz;
  rod.placeAnchor(i, ax - nx * sh, ay - ny * sh, az - nz * sh, _rn);
  return REPROJECT.on;
}
