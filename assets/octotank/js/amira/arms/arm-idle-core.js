import { len2, len3, normalize3 } from './arm-chain-core.js';
import { smoothstep } from './arm-reach-core.js';

/* The exported functions run with the Arm as `this`; arm-core.js forwards its methods here. */

/* A bend of magnitude c toward direction (du, dv) in the root frame, at joint j. */
export function _push(j, out, du, dv, c) { out[j * 2] += du * c; out[j * 2 + 1] += dv * c; }

export function _curl(j, out, scale) {
  const k = this.knobs, F = this.frame, s = j / (this.n - 2);
  this._push(j, out, F.cu, F.cv, (k.curlBase + k.curlTip * Math.pow(s, k.curlPow)) * scale);
}

/* Awake bends pick a direction around the arm, the sucker side least often (oralShare of picks). */
export function _pickAwake() {
  const k = this.knobs, F = this.frame, r = this.rng();
  const center = r < k.oralShare ? 0 : Math.PI / 2 * (1 + Math.floor(this.rng() * 3));
  const phi = center + (this.rng() - 0.5) * Math.PI / 2;
  const c = Math.cos(phi), s = Math.sin(phi);
  this.awakePick[0] = F.cu * c - F.cv * s; this.awakePick[1] = F.cu * s + F.cv * c;
}

/* A clean calm for a new scenario: none asked, none applied, and no pick the calm put off past wanderMax. */
export function calmReset() {
  this.calm = 0; this.calmW = 0;
  if (this.wanderAt > this.time + this.knobs.wanderMax) this.wanderAt = this.time + this.knobs.wanderMax;
}

/* calmW toward calm: in over calmIn, out at the rest pace; waking, a pick the calm put off comes due within wanderMax. */
export function _calmStep(dt) {
  const k = this.knobs, want = Math.max(0, Math.min(1, this.calm || 0)), was = this.calmW;
  const rate = dt / Math.max(1e-3, want > was ? k.calmIn : k.restTau);
  this.calmW = !this.started ? want : Math.max(0, Math.min(1, was + Math.max(-rate, Math.min(rate, want - was))));
  if (want < was && this.wanderAt > this.time + k.wanderMax) this.wanderAt = this.time + k.wanderMax;
}

export function _idleTargets(dt, world) {
  const k = this.knobs, F = this.frame, S = this.n - 1, T = this.idleT, t = this.time, ph = this.phase;
  const rw = this.restW, cw = this.calmW, quiet = cw > 0 ? 1 - cw * (1 - k.calmNoise) : 1, noise = k.noiseAmp * (1 - rw * (1 - k.restNoise)) * quiet;
  const f = 1 - Math.exp(-dt / Math.max(1e-3, k.wanderTau * (cw > 0 ? 1 + cw * (k.calmFollow - 1) : 1)));
  const A = this.awake, Ap = this.awakePick;
  if (!this.started) { this._pickAwake(); A[0] = Ap[0]; A[1] = Ap[1]; }
  A[0] += (Ap[0] - A[0]) * f; A[1] += (Ap[1] - A[1]) * f;
  // The lean off a crowded side (arm-crowd.js), across the arm in the root frame and never toward the suckers (from her crown,
  // down and in under her, where nothing has room); it fades under a program. A pick into it mirrors to the open side.
  let lu = 0, lv = 0, mirror = 0;
  if (k.crowd) {
    const p = this.crowd.push, L = this.crowd.lean, on = this._program ? 0 : 1, fc = this.started ? 1 - Math.exp(-dt / Math.max(1e-3, k.crowdTau)) : 1;
    for (let i = 0; i < 3; i++) L[i] += (p[i] * on - L[i]) * fc;
    if (!Number.isFinite(L[0] + L[1] + L[2])) L[0] = L[1] = L[2] = 0;
    lu = L[0] * F.u[0] + L[1] * F.u[1] + L[2] * F.u[2]; lv = L[0] * F.v[0] + L[1] * F.v[1] + L[2] * F.v[2];
    const so = lu * F.cu + lv * F.cv;
    if (so > 0) { lu -= so * F.cu; lv -= so * F.cv; }
    const ll = len2(lu, lv);
    if (ll > 1e-9 && !this._program) mirror = 2 * Math.min(1, ll * k.crowdWander) / (ll * ll);
    // The awake pick, every tick: the bend follows it at its own pace, so a curl into a neighbor swings off it, never whips.
    const q = mirror * Math.min(0, Ap[0] * lu + Ap[1] * lv);
    Ap[0] -= q * lu; Ap[1] -= q * lv;
  }
  T.fill(0);
  for (let j = 0; j < S; j++) {
    const s = j / (S - 1);
    // In muscle mode the resting curl is the sucker side contracting, so the girth shapes it; the root turn stays authored.
    if (k.muscle) this.actIdle[j] = rw * k.curlAct * Math.pow((this.arc0[j] + this.len0[j] / 2) / this._length, k.curlActPow);
    if (!k.muscle || j === 0) this._curl(j, T, rw);
    this._push(j, T, A[0], A[1], (k.awakeBase + k.awakeTip * Math.pow(s, k.curlPow)) * (1 - rw));
    const w = s * k.noiseWave;
    const amp = noise * (0.4 + s);
    T[j * 2] += amp * (Math.sin(2 * Math.PI * k.noiseHz * t + ph[0] - w) + 0.6 * Math.sin(2 * Math.PI * k.noiseHz2 * t + ph[1] - 1.7 * w));
    T[j * 2 + 1] += amp * (Math.sin(2 * Math.PI * k.noiseHz * 1.13 * t + ph[2] - w) + 0.6 * Math.sin(2 * Math.PI * k.noiseHz2 * 0.87 * t + ph[3] - 1.3 * w));
    // Twist lives in the middle and far end of the arm, never at the base.
    this.twistIdle[j] = k.twistAmp * smoothstep(0.2, 0.5, s) * Math.sin(2 * Math.PI * k.noiseHz * 0.7 * t + ph[4] - 0.8 * w) * (1 - rw * (1 - k.restNoise)) * quiet;
  }
  // The exploration target: a fresh pick every few seconds, pulled onto a nearby surface, followed smoothly.
  if (this.time >= this.wanderAt || !this.started) {
    const ini = cw > 0 ? this.initiative * (1 - cw * (1 - k.calmRate)) : this.initiative, low = ini !== 1;
    if (!low) this.wanderAt = this.time + k.wanderMin + this.rng() * (k.wanderMax - k.wanderMin);
    else this.wanderAt = this.time + (k.wanderMin + this.rng() * (k.wanderMax - k.wanderMin)) / Math.max(0.05, ini);
    const cone = Math.min(1.4, k.wanderCone);
    const spin = this.rng() * 2 * Math.PI, off = Math.tan(cone * Math.sqrt(this.rng()));
    let a = off * Math.cos(spin), b = off * Math.sin(spin);
    if (mirror > 0) { const q = mirror * Math.min(0, a * lu + b * lv); a -= q * lu; b -= q * lv; }
    const V = this.avoid;
    if (V) {
      // A pick heading where the arm shouldn't go (her travel, the crew's arms) mirrors off it, as far as that weighs.
      const vu = V[0] * F.u[0] + V[1] * F.u[1] + V[2] * F.u[2], vv = V[0] * F.v[0] + V[1] * F.v[1] + V[2] * F.v[2], vl = len2(vu, vv);
      const into = vl > 1e-6 ? (a * vu + b * vv) / vl : 0;
      if (into > 0) { const s = (2 * into * Math.min(1, vl)) / vl; a -= s * vu; b -= s * vv; }
    }
    const dir = this._t;
    dir[0] = F.d[0] + a * F.u[0] + b * F.v[0];
    dir[1] = F.d[1] + a * F.u[1] + b * F.v[1];
    dir[2] = F.d[2] + a * F.u[2] + b * F.v[2];
    normalize3(dir, F.d[0], F.d[1], F.d[2]);
    const r = k.wanderReach * this._length;
    const P = this.wanderPick;
    P[0] = F.p[0] + dir[0] * r; P[1] = F.p[1] + dir[1] * r; P[2] = F.p[2] + dir[2] * r;
    if (world?.distance) {
      const g = this._n, d = world.distance(P[0], P[1], P[2], g);
      if (Number.isFinite(d) && d < k.wanderSnap) { P[0] -= g[0] * (d - k.wanderGap); P[1] -= g[1] * (d - k.wanderGap); P[2] -= g[2] * (d - k.wanderGap); }
    }
    if (!this.started) { this.wander[0] = P[0]; this.wander[1] = P[1]; this.wander[2] = P[2]; }
    if (this.started) this._pickAwake();
  }
  const W = this.wander, P = this.wanderPick;
  W[0] += (P[0] - W[0]) * f; W[1] += (P[1] - W[1]) * f; W[2] += (P[2] - W[2]) * f;
  const dir = this._t;
  dir[0] = W[0] - F.p[0]; dir[1] = W[1] - F.p[1]; dir[2] = W[2] - F.p[2];
  if (k.crowd) { const r = k.crowdAim * k.wanderReach * this._length; for (let i = 0; i < 3; i++) dir[i] += (lu * F.u[i] + lv * F.v[i]) * r; }
  const aim = k.idleAim * (1 - rw * (1 - k.restAim));
  if (len3(dir[0], dir[1], dir[2]) > 1e-6) { normalize3(dir); this._aim(dir[0], dir[1], dir[2], aim, T); }
}
