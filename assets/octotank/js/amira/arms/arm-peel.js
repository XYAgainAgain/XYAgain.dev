import { LOCO_KNOBS } from '../locomotion/locomotion-core.js';
import { worstStretches, emergencyTime, rippleOrder, relaxStep, commandedStretch } from './arm-peel-core.js';
import { INTENT, PEEL } from './arm-seals.js';

/* Arms methods, called through forwarders in arms.js: each runs with the Arms as this. */

// A firm hold reads as dragged sliding faster than DRAG_SLIDE m/s, or bearing DRAG_LOAD of its larger limit.
const DRAG_SLIDE = 0.01, DRAG_LOAD = 0.8;

/* Under peel, after the step: what the arm means to let go of joins a tip-first ripple, a pull past adhesion peels alone,
   a stretch, skid, or recoil lets all go fast, popHard ends the rest at once, and past popStretch (anatomical) all pop. */
export function _letGo(a, dt, intent) {
  const st = this.seals[a], body = this.rods[a], rod = body.rod, arm = body.intent, rk = this.rodKnobs, S = this.S, t = this.time;
  const f3 = this._f3, g = arm.goal, flinch = g?.kind === 'recoil', F2 = INTENT.firm, N = st.N, floor = LOCO_KNOBS.floorCos;
  // Drag relax may lengthen an arm whose job doesn't need it short: not a grip, a fetch, a wrap, a hold on what it reached
  // for, a station's foot (firm), which is her pivot through a turn, or a resting anchor (an assignment marked hold).
  const relax = !!rk.dragRelax && !this.episodes[a]?.h && g?.kind !== 'fetch' && !(g?.kind === 'wrap' && !rk.relaxWraps) && !(g?.kind === 'hold' && this.track[a]) && !(g?.kind === 'plant' && g.firm) && !this.assigned?.[a]?.hold;
  let applied = 0, skid = false, jd = -1;
  for (let j = 0; j < S; j++) {
    const i = j + 1;
    if (rod.sealPeeled[i]) { rod.sealPeeled[i] = 0; this._peelEnd(a, j, dt); continue; }
    if (!st.kind[j] || !rod.sealed[i]) continue;
    rod.sealForce(i, f3);
    const F = Math.hypot(f3[0], f3[1], f3[2]);
    applied += F;
    // A ramp the rod still runs that this arm lost track of (peel switched off and on mid-peel) is adopted, never re-issued.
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
    // The core flags a pull past adhesion on its predicted node, sticky; read once a tick, it peels that seal alone.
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
    // A firm hold on the floor being dragged off: sliding this tick, or bearing nearly all it can.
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
    // Overstretched past anything a peel could save: what is left ends now, counted on its own.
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
        // A peel already under way is only ever hurried, never slowed or restarted.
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
  // The program relax started under: only while it runs is a hold's point carried along the arm no program moving on.
  this._relaxGoal[a] = !arm.relaxOn ? null : this.relaxing[a] ? this._relaxGoal[a] : g;
  this.relaxing[a] = arm.relaxOn ? 1 : 0;
}

/* Seal j of arm a starts letting go over `time` s, both limits first brought down to what it bears now, so the ramp
   falls from its load rather than from a capacity it wasn't using. A peel under way is only hurried. */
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
  // A foot let go of stays off as a plant, as a torn one does. Its suckers let go first, so nothing counts it as an anchor
  // while the rod's spring fades; its rest runs from now, as from an instant end, or a station would outlive anchorGrace.
  if (st.kind[j] === 4) st.plantSeg = -1;
  this.refr[a * this.S + j] = Math.max(st.pT0[j] + rest, t + time);
  this.banks[a].releaseSeg(j);
  this.peelLive[a] = 1;
  return true;
}

/* Queues seal j of arm a to let go with this tick's ripple; false if it already is. */
export function _ask(a, j, why, rest) {
  const st = this.seals[a];
  if (st.pKind[j] || st.req[j] || st.pAt[j] === st.pAt[j]) return false;
  st.req[j] = 1; st.pWhy[j] = why; st.pRest[j] = rest;
  this._peelQ[this._peelN++] = j;
  this.peelLive[a] = 1;
  return true;
}

/* This tick's queue goes out tip first, peelStagger apart: the first now, the rest at their turn. */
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

/* A peel the rod finished: logged with its reason, at the force of its last held step (what it bore as it let go). */
export function _peelEnd(a, j, dt) {
  const st = this.seals[a], rod = this.rods[a].rod, t = this.time, kind = st.pKind[j];
  if (st.kind[j] === 4) st.plantSeg = -1;
  if (st.kind[j]) {
    this._react(a, j, dt);
    this.counts.sealDrops++;
    const F = kind ? st.pLast[j] : Math.hypot(...rod.sealForce(j + 1, this._f3));
    this._sealEnd(a, j, kind ? st.pWhy[j] : 'peel', F, kind ? { kind, time: st.pDur[j], F0: st.pF0[j], step: Math.max(st.pStep[j], st.pLast[j]), ticks: Math.round((t - st.pT0[j]) / dt) } : null);
    st.kind[j] = 0; st.toy[j] = null;
    // Never sealed again the tick it let go; otherwise its rest, counted from when it began to let go.
    this.refr[a * this.S + j] = kind ? Math.max(st.pT0[j] + st.pRest[j], t + 1e-6) : t + this.rodKnobs.sealRest;
    this.banks[a].releaseSeg(j);
  }
  this._peelClear(st, j);
}

export function _peelClear(st, j) { st.pAt[j] = NaN; st.req[j] = 0; st.pKind[j] = 0; st.pDur[j] = 0; }

/* Peel switched off, or the arm's seals dropped wholesale: no queued start survives, and drag relax lets go (the arm's
   own recovery rate eases its length back). */
export function _peelOff(a) {
  const st = this.seals[a], arm = this.rods[a]?.intent;
  if (st?.pAt) { st.pAt.fill(NaN); st.req.fill(0); st.pKind.fill(0); st.pDur.fill(0); }
  if (arm?.relaxOn) { arm.relaxGoal.fill(0); arm.relaxOn = false; }
  this.relaxing[a] = 0; this.peelLive[a] = 0; this._relaxGoal[a] = null;
}

/* Arm a lets go of every seal: a fast tip-first peel under peel, at once otherwise. Any grip episode is left alone. */
export function releaseSeals(a) {
  const rk = this.rodKnobs, peel = !!rk.grace && !!rk.peel && rk.seals && !this.shadow;
  const st = this.seals[a], rod = this.rods[a]?.rod;
  if (!peel || !st || !rod) { this._dropSeals(a, true); return; }
  // The plant stays on record, so its foot can't seal again until the goal changes.
  st.plantSeg = -1; this._peelN = 0;
  for (let j = 0; j < this.S; j++) if (st.kind[j] && rod.sealed[j + 1]) this._ask(a, j, 'release', 0);
  this._ripple(a);
}
