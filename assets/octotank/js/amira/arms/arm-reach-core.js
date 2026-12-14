import { fabrik, lateProfile, len3, minJerk, normalize3 } from './arm-chain-core.js';

/* The exported functions run with the Arm as `this`; arm-core.js forwards its methods here. */

function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function slerp3(a, b, t, out) {
  const c = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const th = Math.acos(c);
  if (th < 1e-6) { out[0] = b[0]; out[1] = b[1]; out[2] = b[2]; return out; }
  let s = Math.sin(th);
  if (s < 1e-6) {
    // Opposite: turn through any perpendicular.
    const px = Math.abs(a[1]) < 0.9 ? -a[2] : 0, py = Math.abs(a[1]) < 0.9 ? 0 : a[2], pz = Math.abs(a[1]) < 0.9 ? a[0] : -a[1];
    const pl = len3(px, py, pz) || 1, ct = Math.cos(th * t), st = Math.sin(th * t);
    out[0] = a[0] * ct + px / pl * st; out[1] = a[1] * ct + py / pl * st; out[2] = a[2] * ct + pz / pl * st;
    return out;
  }
  const wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
  out[0] = a[0] * wa + b[0] * wb; out[1] = a[1] * wa + b[1] * wb; out[2] = a[2] * wa + b[2] * wb;
  return normalize3(out, b[0], b[1], b[2]);
}

function unitBetween(X, i, j, out) {
  out[0] = X[j * 3] - X[i * 3]; out[1] = X[j * 3 + 1] - X[i * 3 + 1]; out[2] = X[j * 3 + 2] - X[i * 3 + 2];
  return normalize3(out);
}

/* Bends that turn the base from the root's outward direction toward world direction w, added into out. */
export function _aim(wx, wy, wz, weight, out) {
  const k = this.knobs, F = this.frame, S = this.n - 1;
  const c = Math.max(-1, Math.min(1, wx * F.d[0] + wy * F.d[1] + wz * F.d[2]));
  let ex = wx - c * F.d[0], ey = wy - c * F.d[1], ez = wz - c * F.d[2];
  const el = len3(ex, ey, ez);
  if (el < 1e-9) return;
  ex /= el; ey /= el; ez /= el;
  const eu = ex * F.u[0] + ey * F.u[1] + ez * F.u[2], ev = ex * F.v[0] + ey * F.v[1] + ez * F.v[2];
  let theta = Math.acos(c) * weight;
  const at0 = Math.min(theta, k.rootBendMax * 0.8);
  out[0] += eu * at0; out[1] += ev * at0;
  theta -= at0;
  for (let j = 1; j < S && theta > 1e-6; j++) {
    const a = Math.min(theta, this.lim[j] * k.aimShare);
    out[j * 2] += eu * a; out[j * 2 + 1] += ev * a;
    theta -= a;
  }
}

/* Where along the arm the target lands and how much the base lengthens to put it there: the contact point stays in
   the middle third with the preferred stretch, slides off it only when lengthening can't make up the distance. */
export function _solveContact(g, D) {
  const k = this.knobs, Lr = this._length, S = this.n - 1;
  const eAt = (c) => {
    let A = 0, Bw = 0, eMax = Infinity;
    for (let j = 0; j < S; j++) {
      const a = this.arc0[j];
      if (a >= c) break;
      const l = this.len0[j], fr = Math.min(1, (c - a) / l), mid = a + l / 2;
      if (mid >= c) { A += l * fr; continue; }
      const w = 1 - k.stretchFall * mid / c;
      A += l * fr; Bw += l * fr * w;
      eMax = Math.min(eMax, (this.lamMax[j] - 1) / w);
    }
    const eMin = k.stretchMin - 1;
    const e = Bw > 1e-9 ? Math.max(eMin, Math.min(eMax, (D - A) / Bw)) : 0;
    return { e, f: A + e * Bw - D };
  };
  if (g.cFix && !g.tip) { g.cArc = g.cFix; g.e = eAt(g.cFix).e; return; }
  let c = g.tip ? Lr : Math.max(k.contactMin, Math.min(k.contactMax, D / (Lr * Math.max(0.5, k.reachStretch)))) * Lr;
  let r = eAt(c);
  if (Math.abs(r.f) > 1e-4 && !g.tip) {
    // Bisect along the arm: farther out when even full lengthening falls short, closer in when it overshoots.
    let lo = r.f < 0 ? c : 0.1 * Lr, hi = r.f < 0 ? Lr : c;
    for (let it = 0; it < 18; it++) {
      const m = (lo + hi) / 2, rm = eAt(m);
      if (rm.f < 0) lo = m; else hi = m;
    }
    c = r.f < 0 ? hi : lo;
    r = eAt(c);
  }
  g.cArc = c; g.e = r.e;
}

export function _reachTargets(T, K, dt) {
  const k = this.knobs, F = this.frame, S = this.n - 1, g = this.goal, Lr = this._length;
  // A rod arm's reach may aim off its target by how far its rod hangs off this chain (Arms._aimRod).
  const dir = this._t, tg = g.aim ?? g.target;
  dir[0] = tg[0] - F.p[0]; dir[1] = tg[1] - F.p[1]; dir[2] = tg[2] - F.p[2];
  const D = len3(dir[0], dir[1], dir[2]);
  if (D > 1e-6) normalize3(dir);
  const hold = g.kind === 'hold';
  if (hold) g.ht += dt;
  const u = hold ? 1 : Math.min(1, g.t / g.duration);
  const p = lateProfile(u, g.rise);
  this._solveContact(g, D);
  const cArc = g.cArc, e = g.e;
  this.contact = cArc / Lr;
  // The bend sits where the live arc behind it has covered p of the distance, so its speed is the profile's.
  let beta = 0, want = D * p;
  for (let j = 0; j < S; j++) {
    const a = this.arc0[j], l = this.len0[j], mid = a + l / 2;
    const ll = l * (1 + (mid < cArc ? e * p * (1 - k.stretchFall * mid / cArc) : 0));
    if (want <= ll || j === S - 1) { beta = a + l * Math.min(1, want / ll); break; }
    want -= ll;
  }
  beta = Math.min(beta, cArc);
  this.reachB = beta / Lr;
  for (let j = 0; j < S; j++) {
    const mid = this.arc0[j] + this.len0[j] / 2;
    if (mid < cArc) this.lamGoal[j] = 1 + e * p * (1 - k.stretchFall * mid / cArc);
  }
  const width = Math.max(0.02, k.reachWidth) * Lr;
  const amp = g.amplitude * (1 - smoothstep(0.85, 1, u));
  // The base stiffens over the reach's opening, so a retarget accelerates the arm instead of snapping it.
  const ramp = hold ? 1 : smoothstep(0, k.stiffenTime / g.duration, u);
  const aim = this.gripB;
  aim.fill(0);
  if (D > 1e-6) this._aim(dir[0], dir[1], dir[2], 1, aim);
  for (let j = 0; j < S; j++) {
    // m is 1 behind the bend (straight, aimed, stiff) and 0 past it, where the arm trails and straightens.
    const a = this.arc0[j];
    const m = j === 0 ? 1 : Math.max(0, Math.min(1, (beta - a) / width + 0.5));
    T[j * 2] = m * aim[j * 2]; T[j * 2 + 1] = m * aim[j * 2 + 1];
    // In muscle mode the bend is a contraction centered on the segments around β, so the girth sets its size; the
    // root turn, which no arm muscle makes, keeps the authored bend.
    if (k.muscle) { const z = (a + this.len0[j] / 2 - beta) / width; this.actBump[j] = k.reachAct * amp / Math.max(1e-6, k.reachAmplitude) * Math.exp(-z * z); }
    if (!k.muscle || j === 0) { const z = (a - beta) / width, bump = amp * Math.exp(-z * z); T[j * 2] += F.cu * bump; T[j * 2 + 1] += F.cv * bump; }
    K[j] = k.stiffDrag + (k.stiffBehind - k.stiffDrag) * m * ramp;
    const mn = Math.max(0, Math.min(1, (beta - this.arc0[j + 1]) / width + 0.5));
    this.dragGoal[j] = 1 - mn;
  }
  // FABRIK places the contact point: the point nearest the contact arc, the tip for a tip grip.
  let ci = this.n - 1;
  if (!g.tip) { ci = 2; for (let i = 2; i < this.n; i++) if (Math.abs(this.arc0[i] - cArc) < Math.abs(this.arc0[ci] - cArc)) ci = i; }
  this.gripAt = ci;
  // Past the contact point the trailing arm bends off a crowded side (never toward its suckers), in each joint's own frame
  // as last posed; no joint there poses the grip point or moves the bend. A pinned contact is locomotion's foot, left alone.
  if (k.crowd && this.crowd.reach && !g.tip && !g.cFix && this.started) {
    const q = this.crowd.push, Dp = this.D, Sp = this.SKp, c0 = this.arc0[ci];
    for (let j = ci + 1; j < S; j++) {
      const o = (j - 1) * 3, sx = Sp[o], sy = Sp[o + 1], sz = Sp[o + 2], dx = Dp[o], dy = Dp[o + 1], dz = Dp[o + 2];
      const ps = Math.min(0, q[0] * sx + q[1] * sy + q[2] * sz), pw = q[0] * (dy * sz - dz * sy) + q[1] * (dz * sx - dx * sz) + q[2] * (dx * sy - dy * sx);
      const c = k.crowdReach * smoothstep(0, width, this.arc0[j] - c0);
      T[j * 2] += (F.cu * ps - F.cv * pw) * c; T[j * 2 + 1] += (F.cv * ps + F.cu * pw) * c;
    }
  }
  if (g.face) this._aimSuckers(g.face, ci, dt);
  if (!hold && u >= 1) { g.kind = 'hold'; g.ht = 0; }
  if (hold && g.ht >= g.hold) this._letGo(true);
  return smoothstep(k.gripFrom, 1, u);
}

/* Turn the sucker side where the arm meets a thing toward its center f: the signed roll still missing at contact point
   ci, spread over the twist of the segments before it. */
export function _aimSuckers(f, ci, dt) {
  const k = this.knobs, S = this.n - 1, X = this.X, D = this.D, SK = this.SK, Ta = this.twistAim;
  const sc = Math.max(1, Math.min(S - 1, ci - 1)), o = sc * 3;
  // The arm as it lies: the solved segment and the sucker side carried onto it.
  let dx = X[o + 3] - X[o], dy = X[o + 4] - X[o + 1], dz = X[o + 5] - X[o + 2];
  const dl = len3(dx, dy, dz);
  if (!(dl > 1e-9)) return;
  dx /= dl; dy /= dl; dz /= dl;
  let fx = f[0] - X[ci * 3], fy = f[1] - X[ci * 3 + 1], fz = f[2] - X[ci * 3 + 2];
  const fd = fx * dx + fy * dy + fz * dz;
  fx -= fd * dx; fy -= fd * dy; fz -= fd * dz;
  let sx = SK[o], sy = SK[o + 1], sz = SK[o + 2];
  const sd = sx * dx + sy * dy + sz * dz;
  sx -= sd * dx; sy -= sd * dy; sz -= sd * dz;
  if (!(len3(fx, fy, fz) > 1e-6 && len3(sx, sy, sz) > 1e-6) || !Number.isFinite(fx + sx)) return;
  // A positive twist turns every later segment's sucker side right-handed about the arm.
  const cx = sy * fz - sz * fy, cy = sz * fx - sx * fz, cz = sx * fy - sy * fx;
  const phi = Math.atan2(cx * dx + cy * dy + cz * dz, sx * fx + sy * fy + sz * fz);
  // Aiming may reach nearer the base than idle torsion does (Kennedy saw some proximal torsion, Bennice none), so
  // the roll is spread on a ramp from aimFrom, each segment's share capped and the rest passed to those with room.
  const Wt = this._aw ??= new Float64Array(S), A = this._ab ??= new Float64Array(S), tw = this.twist, cap = k.aimTwistMax;
  let left = phi;
  A.fill(0, 0, sc);
  for (let pass = 0; pass < 3 && Math.abs(left) > 1e-4; pass++) {
    let wsum = 0;
    for (let j = 0; j < sc; j++) {
      const room = left > 0 ? cap - tw[j] - A[j] : cap + tw[j] + A[j];
      Wt[j] = room > 1e-6 ? smoothstep(k.aimFrom, 0.35, j / (S - 1)) : 0;
      wsum += Wt[j];
    }
    if (!(wsum > 1e-6)) break;
    const share = left / wsum;
    left = 0;
    for (let j = 0; j < sc; j++) {
      if (!Wt[j]) continue;
      const want = A[j] + share * Wt[j], room = Math.max(-cap, Math.min(cap, tw[j] + want)) - tw[j];
      left += want - room; A[j] = room;
    }
  }
  // Aimed at the twist the arm has now plus what is missing, never at its own last aim, so the spring's lag can't wind it up.
  const f2 = Math.min(1, dt / Math.max(1e-3, k.aimTau));
  for (let j = 0; j < sc; j++) Ta[j] += (tw[j] + A[j] - Ta[j]) * f2;
  // Past the contact the twist has no say over it; a part aimed for an earlier contact lets its aim go.
  for (let j = sc; j < S; j++) Ta[j] -= Ta[j] * f2;
}

/* Point indices of the fetch's pseudo-joints and its grasp: the live arc from the base to the grasp in thirds. */
export function fetchJoints(grasp) {
  const S = this.n - 1, out = this._fj ??= [0, 0, 0];
  let jg = 3;
  for (let i = 3; i < this.n; i++) if (Math.abs(this.arc0[i] - grasp * this._length) < Math.abs(this.arc0[jg] - grasp * this._length)) jg = i;
  let G = 0;
  for (let j = 0; j < jg; j++) G += this.len[j];
  let acc = 0, i1 = 0, i2 = 0;
  for (let j = 0; j < jg; j++) {
    acc += this.len[j];
    if (!i1 && acc >= G / 3 - 1e-9) i1 = j + 1;
    if (!i2 && acc >= 2 * G / 3 - 1e-9) i2 = j + 1;
  }
  out[0] = Math.max(1, Math.min(jg - 2, i1));
  out[1] = Math.max(out[0] + 1, Math.min(jg - 1, i2));
  out[2] = Math.min(S, jg);
  return out;
}

/* Fetch: base to grasp stiffens into three about-equal links and swings the grasp to the mouth. The middle joint
   does most of the turning, the base closes a little and opens again, the joint nearest the food turns late. */
export function _fetchTargets(T, K) {
  const k = this.knobs, g = this.goal, S = this.n - 1, F = this.frame, X = this.X;
  const fj = this.fetchJoints(g.grasp), i1 = fj[0], i2 = fj[1], jg = fj[2];
  for (let j = 0; j < S; j++) this.lamGoal[j] = j < jg ? g.lam0[j] : 1;
  let l1 = 0, l2 = 0, l3 = 0;
  for (let j = 0; j < jg; j++) { if (j < i1) l1 += this.len[j]; else if (j < i2) l2 += this.len[j]; else l3 += this.len[j]; }
  if (!g.d0) {
    if (!Number.isFinite(X[jg * 3 + 2])) this.poseFromBends(this.bend, X, null);
    g.d0 = [unitBetween(X, 0, i1, [0, 0, 0]), unitBetween(X, i1, i2, [0, 0, 0]), unitBetween(X, i2, jg, [0, 0, 0])];
    // The suckers face into the fold, so the elbow bows to the arm's back; taken once, or the fold would chase itself.
    g.bow = [-this.SK[i1 * 3], -this.SK[i1 * 3 + 1], -this.SK[i1 * 3 + 2]];
  }
  const [d10, d20, d30] = g.d0, M = g.aim ?? g.target, J = g.J;
  // Where the links end: the base keeps its line, then a two-link solve from the first joint into the mouth.
  const Ex = F.p[0] + d10[0] * l1, Ey = F.p[1] + d10[1] * l1, Ez = F.p[2] + d10[2] * l1;
  let mx = M[0] - Ex, my = M[1] - Ey, mz = M[2] - Ez;
  const Dm = len3(mx, my, mz);
  const d2f = this._a, d3f = this._b;
  if (Dm > 1e-9) {
    mx /= Dm; my /= Dm; mz /= Dm;
    let px = g.bow[0], py = g.bow[1], pz = g.bow[2];
    let c = px * mx + py * my + pz * mz;
    px -= c * mx; py -= c * my; pz -= c * mz;
    let pl = len3(px, py, pz);
    if (pl < 0.2) {
      px = F.d[0]; py = F.d[1]; pz = F.d[2];
      c = px * mx + py * my + pz * mz;
      px -= c * mx; py -= c * my; pz -= c * mz;
      pl = len3(px, py, pz) || 1;
    }
    px /= pl; py /= pl; pz /= pl;
    const cosA = Math.max(-1, Math.min(1, (l2 * l2 + Dm * Dm - l3 * l3) / (2 * Math.max(l2, 1e-9) * Dm)));
    const sinA = Math.sqrt(1 - cosA * cosA);
    J[0] = Ex + l2 * (cosA * mx + sinA * px); J[1] = Ey + l2 * (cosA * my + sinA * py); J[2] = Ez + l2 * (cosA * mz + sinA * pz);
    d2f[0] = (J[0] - Ex) / l2; d2f[1] = (J[1] - Ey) / l2; d2f[2] = (J[2] - Ez) / l2;
    d3f[0] = M[0] - J[0]; d3f[1] = M[1] - J[1]; d3f[2] = M[2] - J[2];
    normalize3(d3f, d2f[0], d2f[1], d2f[2]);
  } else { d2f[0] = d20[0]; d2f[1] = d20[1]; d2f[2] = d20[2]; d3f[0] = d30[0]; d3f[1] = d30[1]; d3f[2] = d30[2]; }
  const u = Math.min(1, g.t / g.duration);
  // Base: closes toward the mouth and opens again. Middle: the whole way, on a bell-shaped speed. Distal: late.
  const d1 = this._c, toM = this._n;
  toM[0] = M[0] - F.p[0]; toM[1] = M[1] - F.p[1]; toM[2] = M[2] - F.p[2];
  normalize3(toM, d10[0], d10[1], d10[2]);
  const tb = k.fetchBase * Math.sin(Math.PI * u), cb = Math.acos(Math.max(-1, Math.min(1, d10[0] * toM[0] + d10[1] * toM[1] + d10[2] * toM[2])));
  slerp3(d10, toM, cb > 1e-6 ? Math.min(1, tb / cb) : 0, d1);
  const d2 = slerp3(d20, d2f, minJerk(u), this._f.u), d3 = slerp3(d30, d3f, smoothstep(k.fetchDistalFrom, 1, u), this._f.v);
  const G = this.G;
  G[0] = F.p[0]; G[1] = F.p[1]; G[2] = F.p[2];
  for (let j = 0; j < jg; j++) {
    const d = j < i1 ? d1 : j < i2 ? d2 : d3;
    G[j * 3 + 3] = G[j * 3] + d[0] * this.len[j];
    G[j * 3 + 4] = G[j * 3 + 1] + d[1] * this.len[j];
    G[j * 3 + 5] = G[j * 3 + 2] + d[2] * this.len[j];
  }
  // FABRIK rounds the two sharp corners within loosened cones and keeps the grasp where the links put it.
  const R = this.limRaise, cone = this._fcone ??= { cos: new Float64Array(this.n), sin: new Float64Array(this.n), rootLim: 0, root: F.d };
  R.fill(0);
  const th1 = Math.acos(Math.max(-1, Math.min(1, d1[0] * d2[0] + d1[1] * d2[1] + d1[2] * d2[2])));
  const th2 = Math.acos(Math.max(-1, Math.min(1, d2[0] * d3[0] + d2[1] * d3[1] + d2[2] * d3[2])));
  // Each fold gets its own run of joints, never sharing one with the other fold.
  const half = Math.max(0, Math.min(k.fetchSmear, Math.floor((i2 - i1 - 1) / 2)));
  for (let f = 0; f < 2; f++) {
    const pj = f ? i2 : i1, lo = Math.max(1, pj - half), hi = Math.min(jg - 1, pj + half);
    const need = k.fetchLimitSlack * (f ? th2 : th1) / (hi - lo + 1);
    for (let j = lo; j <= hi; j++) R[j] = Math.max(R[j], need);
  }
  for (let j = 0; j < this.n; j++) { const l = Math.min(Math.PI, Math.max(this.limBase[j], R[j])); cone.cos[j] = Math.cos(l); cone.sin[j] = Math.sin(l); }
  // It starts where the first fold does, so the proximal link keeps exactly the base's scheduled line.
  const r0 = Math.max(1, i1 - half), sub = this._fsub ??= {};
  if (sub.r0 !== r0) {
    sub.r0 = r0; sub.G = G.subarray(r0 * 3); sub.len = this.len.subarray(r0);
    sub.cone = { cos: cone.cos.subarray(r0), sin: cone.sin.subarray(r0), rootLim: 0, root: d1 };
  }
  sub.cone.rootLim = Math.acos(cone.cos[r0]);
  const gx = G[jg * 3], gy = G[jg * 3 + 1], gz = G[jg * 3 + 2];
  fabrik(sub.G, sub.len, jg - r0 + 1, gx, gy, gz, k.fabrikIters + 1, sub.cone);
  this.bendsFromPoints(G, T, jg);
  // Past the grasp the arm goes slack: nothing but its own give eases it straight while it trails in the water.
  for (let j = 0; j < S; j++) {
    if (j < jg) { K[j] = k.stiffFetch; continue; }
    T[j * 2] = 0; T[j * 2 + 1] = 0;
    K[j] = k.stiffSlack; this.dragGoal[j] = 1;
  }
  if (g.t >= g.duration + g.hold) this._letGo(false);
  return 0;
}

export { smoothstep, slerp3 };
