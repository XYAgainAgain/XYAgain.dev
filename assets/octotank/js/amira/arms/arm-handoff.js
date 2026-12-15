/* Methods bound to Arms via forwarders in arms.js. */

/* Max collision radius per rod root to stay rootGap clear of neighbors. */
export function _rootCaps(rods) {
  const count = this.arms.length, caps = new Array(count).fill(Infinity), P = this.mantle.shell?.positions, R = this.mantle.roots, gap = this.rodKnobs.rootGap;
  if (count < 2 || !P) return caps;
  const isRod = (s) => rods.includes(this.arms[s].index);
  for (let s = 0; s < count; s++) {
    if (!isRod(s)) continue;
    for (const nb of [(s + count - 1) % count, (s + 1) % count]) {
      const a = R[s] * 3, b = R[nb] * 3, d = Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]);
      caps[s] = Math.min(caps[s], isRod(nb) ? (d - gap) / 2 : d - this.arms[nb].rad0[0] - gap);
    }
  }
  return caps;
}

/* 0–1 load-transfer weight for rod a (F in N, M in kg); ramps to avoid single-tick jolts. */
export function _hand(a, one, dt, F, M, ramp) {
  const k = this.rodKnobs, w = this.handW[a], T = k.handRamp;
  // Ramp down only for brace-held rods; other one-way rods release immediately.
  if (one) return (this.handW[a] = k.leaveRamp && ramp && T > 0 && w > 0 ? Math.max(0, w - dt / T) : 0);
  const light = w === 0 && Math.hypot(F[0], F[1], F[2]) * dt < k.handOver * M;
  return (this.handW[a] = T > 0 && w < 1 && !light ? Math.min(1, w + dt / T) : 1);
}

/* Banks withheld momentum and pays it into this._rel as linear impulse and angular impulse about c. False means nothing is owed. */
export function _bank(list, dt, sm, ss, c) {
  const B = this.handBank, T = this.rodKnobs.handRamp, f = T > 0 ? Math.min(1, dt / T) : 1, rel = this._rel ??= [0, 0, 0, 0, 0, 0];
  for (const e of list) {
    if (!(e.w > 0 && e.w < 1) || e.oneWay || e.leave || !e.hP) continue;
    const o = 6 * this._joinEntry.indexOf(e);
    if (o < 0) continue;
    if (e.rod.failed) { this._handClear(o / 6); continue; }
    const P = e.hP, L = e.hL, px = P[0] * sm, py = P[1] * sm, pz = P[2] * sm;
    // Bank angular momentum about world origin so payout acts at current center c.
    B[o] += px; B[o + 1] += py; B[o + 2] += pz;
    B[o + 3] += L[0] * ss + c[1] * pz - c[2] * py; B[o + 4] += L[1] * ss + c[2] * px - c[0] * pz; B[o + 5] += L[2] * ss + c[0] * py - c[1] * px;
  }
  let any = false;
  rel.fill(0);
  for (let o = 0; o < B.length; o += 6) {
    if (!(B[o] || B[o + 1] || B[o + 2] || B[o + 3] || B[o + 4] || B[o + 5])) continue;
    any = true;
    for (let i = 0; i < 6; i++) { const x = B[o + i] * f; rel[i] += x; B[o + i] = Math.abs(B[o + i] - x) < 1e-12 ? 0 : B[o + i] - x; }
  }
  rel[3] -= c[1] * rel[2] - c[2] * rel[1]; rel[4] -= c[2] * rel[0] - c[0] * rel[2]; rel[5] -= c[0] * rel[1] - c[1] * rel[0];
  return any;
}

export function _handClear(a) {
  this.handW[a] = 1;
  this.handBank.fill(0, 6 * a, 6 * a + 6);
}

/* True when rod can bear brace loads via shared solve and chain rest. */
export function braceable(a) { return !!this.rods[a] && this.coupling && this.rodKnobs.rest === 'chain'; }

/* Clears banked momentum and resets ramps (e.g. on body teleport or tip). */
export function handReset() {
  for (let a = 0; a < this.handW.length; a++) this.handW[a] = this.rodKnobs.leaveRamp && this._joinEntry[a].leave ? 0 : 1;
  this.handBank.fill(0);
}

/* True when grip load travels through rod root, so carries must not double-pull patch. */
export function gripAtRoot(a) {
  if (!this.rods[a] || this.shadow || !this.rodKnobs.gripLoad) return false;
  if (this.joined[a]) return !(this.mantle.drive === 'force' && this.mantle.armMode[a] !== 0);
  return !!this.rodKnobs.wrench && !!this.coupling;
}
