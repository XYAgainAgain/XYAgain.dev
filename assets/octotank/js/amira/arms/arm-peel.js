import { LOCO_KNOBS } from '../locomotion/locomotion-core.js';
import { worstStretches, emergencyTime, rippleOrder, relaxStep, commandedStretch } from './arm-peel-core.js';
import { INTENT, PEEL } from './arm-seals.js';

/* Methods bound to Arms via forwarders in arms.js. */

// m/s and 0–1 load fraction marking a dragged firm hold.
const DRAG_SLIDE = 0.01, DRAG_LOAD = 0.8;

export function _letGo(a, dt, intent) {
  const st = this.seals[a], body = this.rods[a], rod = body.rod, arm = body.intent, rk = this.rodKnobs, S = this.S, t = this.time;
  const f3 = this._f3, g = arm.goal, flinch = g?.kind === 'recoil', F2 = INTENT.firm, N = st.N, floor = LOCO_KNOBS.floorCos;
  const relax = !!rk.dragRelax && !this.episodes[a]?.h && g?.kind !== 'fetch' && !(g?.kind === 'wrap' && !rk.relaxWraps) && !(g?.kind === 'hold' && this.track[a]) && !(g?.kind === 'plant' && g.firm) && !this.assigned?.[a]?.hold;
  let applied = 0, skid = false, jd = -1;
  for (let j = 0; j < S; j++) {
    const i = j + 1;
    if (rod.sealPeeled[i]) { rod.sealPeeled[i] = 0; this._peelEnd(a, j, dt); continue; }
    if (!st.kind[j] || !rod.sealed[i]) continue;
    rod.sealForce(i, f3);
    const F = Math.hypot(f3[0], f3[1], f3[2]);
    applied += F;
    // Adopt active rod peels missed across a toggle instead of re-issuing.
    if (!st.pKind[j] && rod.sealPeeling(i)) {
      st.pKind[j] = PEEL.let; st.pWhy[j] = 'peel'; st.pRest[j] = rk.sealRest; st.pF0[j] = st.pLast[j] = F; st.pStep[j] = 0; st.pT0[j] = t;
      st.pDur[j] = rod.sPeelK[i] / rod.sPeelRate[i]; st.pAt[j] = NaN; st.req[j] = 0; this.peelLive[a] = 1;
    }
    if (st.pKind[j]) {
      const d = Math.abs(F - st.pLast[j]);
      if (d > st.pStep[j]) st.pStep[j] = d;
      st.pLast[j] = F;
      this._readBack(st, body, j);
      continue;
    }
    // rod.sealOver is sticky from core; clear once consumed.
    const over = rod.sealOver[i];
    rod.sealOver[i] = 0;
    const why = over ? 'over' : this._sealHeld(a, j, st, body);
    if (why) {
      this._readBack(st, body, j);
      if (why === 'slip' && st.int[j] === F2) skid = true;
      else this._peelStart(a, j, rk.peelTime, over ? PEEL.adhesion : PEEL.let, why, rk.sealRest);
      continue;
    }
    if (st.pAt[j] === st.pAt[j] || st.req[j]) continue;
    if (st.int[j] > intent && st.kind[j] !== 4) { if (!flinch) this._ask(a, j, 'intent', 0); continue; }
    const slid = rod.sealSlip(i) - st.slip0[j];
    st.slip0[j] = rod.sealSlip(i);
    if (relax && st.int[j] === F2 && (st.kind[j] === 1 || (st.kind[j] === 4 && st.prim[j] >= 0)) && N[j * 3 + 1] > floor
      && (slid > DRAG_SLIDE * dt || F >= DRAG_LOAD * Math.max(st.shear[j], st.adh[j]))) jd = j;
  }
  this.sealApplied[a] = applied;
  const W = worstStretches(body.X, arm.X, arm.len0, st.kind, S, this._ws ??= [1, 1, -1], rk.sealBirth ? st.s0 : null), ss = this.sealStats;
  const strain = rod.nSeals ? W[0] : 0, rate = strain > 0 && this.sealStrain[a] > 0 ? (strain - this.sealStrain[a]) / dt : 0;
  this.sealStrain[a] = strain; this.sealAnat[a] = rod.nSeals ? W[1] : 1;
  if (rod.nSeals) {
    if (strain > ss.stretch) ss.stretch = strain;
    if (strain > ss.stretchMax) ss.stretchMax = strain;
    if (W[1] > ss.anat) ss.anat = W[1];
  }
  if (rod.nSeals && strain >= rk.popHard) {
    for (let j = 0; j < S; j++) {
      if (!st.kind[j] || !rod.sealed[j + 1]) continue;
      if (st.kind[j] === 4) st.plantSeg = -1;
      this._drop(a, j, 'popHard', dt);
      this.refr[a * S + j] = t + rk.popRest;
      this.banks[a].releaseSeg(j);
    }
    ss.popHard++;
    ss.lastPop = { arm: a, t, stretch: strain, hard: true };
  } else if (rod.nSeals) {
    let time = skid || flinch ? Math.max(1, rk.peelFast) * dt : Infinity;
    if (strain >= rk.peelStretch) time = Math.min(time, emergencyTime(strain, rate, dt, rk));
    if (time < Infinity) {
      const why = skid ? 'slip' : flinch ? 'recoil' : 'stretch';
      for (let j = 0; j < S; j++) {
        const i = j + 1;
        if (!st.kind[j] || !rod.sealed[i]) continue;
        // Never slow or restart an active peel.
        if (!st.pKind[j] || rod.sPeelK[i] / rod.sPeelRate[i] > time + 1e-9) this._peelStart(a, j, time, PEEL.emergency, why, rk.sealRest);
      }
    } else if (rk.grabby && W[1] >= rk.popStretch) {
      let any = false;
      for (let j = 0; j < S; j++) if (st.kind[j] && rod.sealed[j + 1] && this._ask(a, j, 'pop', rk.popRest)) any = true;
      if (any) { ss.pops++; ss.lastPop = { arm: a, t, stretch: W[1] }; }
    }
  }
  if (rk.dragRelax) {
    const rise = jd >= 0 && commandedStretch(arm.lam, arm.len0, jd + 1) < rk.dragMax;
    arm.relaxOn = relaxStep(arm.relaxGoal, arm.lamMax, jd, rise, dt, rk);
  } else if (arm.relaxOn) { arm.relaxGoal.fill(0); arm.relaxOn = false; }
  // Latch initial goal so hold targets track only while relax runs under the same program.
  this._relaxGoal[a] = !arm.relaxOn ? null : this.relaxing[a] ? this._relaxGoal[a] : g;
  this.relaxing[a] = arm.relaxOn ? 1 : 0;
}

/* Starts or speeds up peel over `time` s; clamps limits to current load so ramp drops immediately. */
export function _peelStart(a, j, time, kind, why, rest) {
  const st = this.seals[a], rod = this.rods[a].rod, i = j + 1, t = this.time, f = this._f3p ??= [0, 0, 0], n = this._n3p ??= [0, 0, 0];
  if (!rod.sealed[i]) return false;
  if (!st.pKind[j]) {
    rod.sealForce(i, f); rod.sealNormal(i, n);
    const F = Math.hypot(f[0], f[1], f[2]), fn = f[0] * n[0] + f[1] * n[1] + f[2] * n[2];
    const ft = Math.hypot(f[0] - fn * n[0], f[1] - fn * n[1], f[2] - fn * n[2]), lo = 1e-4;
    const sh = Math.max(lo, Math.min(rod.sShear[i], ft)), ad = Math.max(lo, Math.min(rod.sAdh[i], -fn));
    rod.sealAnchor(i, f);
    rod.seal(i, f[0], f[1], f[2], { compliance: rod.sC[i], maxForce: rod.sMax[i], shear: sh, adhesion: ad });
    st.shear[j] = sh; st.adh[j] = ad;
    st.pF0[j] = st.pLast[j] = F; st.pStep[j] = 0; st.pT0[j] = t; st.pDur[j] = time;
  } else st.pDur[j] = Math.min(st.pDur[j], time);
  st.pKind[j] = kind; st.pWhy[j] = why; st.pRest[j] = rest;
  st.pAt[j] = NaN; st.req[j] = 0;
  rod.peel(i, time);
  rod.sealOver[i] = 0;
  // The plant stops counting as an anchor and its rest timer starts when peeling starts.
  if (st.kind[j] === 4) st.plantSeg = -1;
  this.refr[a * this.S + j] = Math.max(st.pT0[j] + rest, t + time);
  this.banks[a].releaseSeg(j);
  this.peelLive[a] = 1;
  return true;
}

export function _ask(a, j, why, rest) {
  const st = this.seals[a];
  if (st.pKind[j] || st.req[j] || st.pAt[j] === st.pAt[j]) return false;
  st.req[j] = 1; st.pWhy[j] = why; st.pRest[j] = rest;
  this._peelQ[this._peelN++] = j;
  this.peelLive[a] = 1;
  return true;
}

export function _ripple(a) {
  const n = this._peelN;
  this._peelN = 0;
  if (!n) return;
  const st = this.seals[a], rk = this.rodKnobs, Q = this._peelQ, at = this._peelAt, t = this.time;
  rippleOrder(Q, n, t, rk.peelStagger, at);
  for (let r = 0; r < n; r++) {
    const j = Q[r];
    if (!st.req[j]) continue;
    st.req[j] = 0;
    if (!st.kind[j]) continue;
    if (at[r] <= t) this._peelStart(a, j, rk.peelTime, st.pWhy[j] === 'pop' ? PEEL.pop : PEEL.let, st.pWhy[j], st.pRest[j]);
    else st.pAt[j] = at[r];
  }
}

export function _peelEnd(a, j, dt) {
  const st = this.seals[a], rod = this.rods[a].rod, t = this.time, kind = st.pKind[j];
  if (st.kind[j] === 4) st.plantSeg = -1;
  if (st.kind[j]) {
    this._react(a, j, dt);
    this.counts.sealDrops++;
    const F = kind ? st.pLast[j] : Math.hypot(...rod.sealForce(j + 1, this._f3));
    this._sealEnd(a, j, kind ? st.pWhy[j] : 'peel', F, kind ? { kind, time: st.pDur[j], F0: st.pF0[j], step: Math.max(st.pStep[j], st.pLast[j]), ticks: Math.round((t - st.pT0[j]) / dt) } : null);
    st.kind[j] = 0; st.toy[j] = null;
    // Refractory runs from peel start, floored past current tick.
    this.refr[a * this.S + j] = kind ? Math.max(st.pT0[j] + st.pRest[j], t + 1e-6) : t + this.rodKnobs.sealRest;
    this.banks[a].releaseSeg(j);
  }
  this._peelClear(st, j);
}

export function _peelClear(st, j) { st.pAt[j] = NaN; st.req[j] = 0; st.pKind[j] = 0; st.pDur[j] = 0; }

export function _peelOff(a) {
  const st = this.seals[a], arm = this.rods[a]?.intent;
  if (st?.pAt) { st.pAt.fill(NaN); st.req.fill(0); st.pKind.fill(0); st.pDur.fill(0); }
  if (arm?.relaxOn) { arm.relaxGoal.fill(0); arm.relaxOn = false; }
  this.relaxing[a] = 0; this.peelLive[a] = 0; this._relaxGoal[a] = null;
}

/* Releases all seals (tip-first peel if enabled, else instant); leaves grip episodes intact. */
export function releaseSeals(a) {
  const rk = this.rodKnobs, peel = !!rk.grace && !!rk.peel && rk.seals && !this.shadow;
  const st = this.seals[a], rod = this.rods[a]?.rod;
  if (!peel || !st || !rod) { this._dropSeals(a, true); return; }
  // The released plant stays on record so its foot cannot seal again until the goal changes.
  st.plantSeg = -1; this._peelN = 0;
  for (let j = 0; j < this.S; j++) if (st.kind[j] && rod.sealed[j + 1]) this._ask(a, j, 'release', 0);
  this._ripple(a);
}
