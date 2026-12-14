/* Arms methods, called through forwarders in arms.js: each runs with the Arms as this. */

/* The most each rod arm's collision radius may be: clear of both neighbors' roots on her crown at rest by rootGap, two
   rods side by side splitting the spacing. Her canon root is thicker than the authored arms beside it. */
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

/* Slot a's share of its rod's root push this tick, ramped toward 1 two-way and 0 one-way: a rod riding her holds a load
   her spring bore, and handed over in one tick it all lands on her at once. F: its root force last tick (N), M: hers (kg). */
export function _hand(a, one, dt, F, M, ramp) {
  const k = this.rodKnobs, w = this.handW[a], T = k.handRamp;
  // A rod the brace held passes its share to the spring taking its patch over handRamp, owing nothing back; any other one-way rod lets go at once.
  if (one) return (this.handW[a] = k.leaveRamp && ramp && T > 0 && w > 0 ? Math.max(0, w - dt / T) : 0);
  // Only a load big enough to jolt her ramps; the rest goes over at once.
  const light = w === 0 && Math.hypot(F[0], F[1], F[2]) * dt < k.handOver * M;
  return (this.handW[a] = T > 0 && w < 1 && !light ? Math.min(1, w + dt / T) : 1);
}

/* Banks what each ramping rod held back this tick, in her momentum's units (sm, ss: the solve's ratios), and pays it
   out over handRamp into _rel (impulse, then turn about her center c): her momentum over a ramp is the whole rod's. False when none is owed. */
export function _bank(list, dt, sm, ss, c) {
  const B = this.handBank, T = this.rodKnobs.handRamp, f = T > 0 ? Math.min(1, dt / T) : 1, rel = this._rel ??= [0, 0, 0, 0, 0, 0];
  for (const e of list) {
    if (!(e.w > 0 && e.w < 1) || e.oneWay || e.leave || !e.hP) continue;
    const o = 6 * this._joinEntry.indexOf(e);
    if (o < 0) continue;
    if (e.rod.failed) { this._handClear(o / 6); continue; }
    const P = e.hP, L = e.hL, px = P[0] * sm, py = P[1] * sm, pz = P[2] * sm;
    // The turn is kept about the world origin: a push paid out after she moved acts about where she is then.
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

/* The brace's held shape lives in a chain-driven rest, and it bears her only through the shared solve. */
export function braceable(a) { return !!this.rods[a] && this.coupling && this.rodKnobs.rest === 'chain'; }

/* Drops every ramp and what it owed her, as an explicit move of her body (Tip her) does to her owed momentum. */
export function handReset() {
  for (let a = 0; a < this.handW.length; a++) this.handW[a] = this.rodKnobs.leaveRamp && this._joinEntry[a].leave ? 0 : 1;
  this.handBank.fill(0);
}

/* Whether slot a's grip weighs on her through its rod's root, so a carry mustn't pull her patch with it too:
   a rod in the shared solve whose patch hangs free, or the explicit wrench, which runs only while the solve is on. */
export function gripAtRoot(a) {
  if (!this.rods[a] || this.shadow || !this.rodKnobs.gripLoad) return false;
  if (this.joined[a]) return !(this.mantle.drive === 'force' && this.mantle.armMode[a] !== 0);
  return !!this.rodKnobs.wrench && !!this.coupling;
}
