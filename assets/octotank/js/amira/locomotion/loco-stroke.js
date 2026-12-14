import {
  lerp, clamp, springTarget, strokeRate, ellMax, segAtArc, footTarget, usefulness, hazard, fires, releaseReason,
  yawTerm, strokeWait,
} from './locomotion-core.js';
import { IDLE, SEEK, PLANTED, RECOVER, STATION, COOL, QUIET } from './loco-recruit.js';

/* The floor push: a foot near the body behind the travel, a rest length that grows, a release at full extension.
   Other modes (the climb's pull) register beside it with the same five calls, plus optional hooks: choose, release,
   travel, arrived, finish, holdStation, cap (a planted arm's cap), and describe (the Gait line while a mode holds her). */
export const PUSH = {
  name: 'push',
  usefulness: (loco, a, n) => usefulness(n, loco.dFlat, loco.knobs.pairWeights[a] ?? 1, loco.lat, loco.knobs.steer),
  seek(loco, a, root, n, out) {
    const k = loco.knobs, arm = loco.arms.arms[a], nrm = loco._n3;
    const f = footTarget(root, n, loco.dFlat, k, out, loco.arms.sdf?.distance ?? null, nrm);
    if (!f) return null;
    const r = arm.rad0[segAtArc(arm.arc0, k.footArc) + 1] ?? arm.rad0[0];
    for (let i = 0; i < 3; i++) out[i] += nrm[i] * r * (1 - k.footPress);
    return { contactArc: k.footArc / arm.length };
  },
  accept(loco, a, o) {
    const k = loco.knobs, arm = loco.arms.arms[a], mid = arm.arc0[o.seg] + arm.len0[o.seg] / 2;
    if (!(Math.abs(mid - k.footArc) <= k.footTol)) return false;
    // Any furniture face will do, the floor or a wall she's backed against, as long as the foot lies behind her: its line
    // to the root must point along the travel.
    const p = loco.mantle.rootWorld(a, loco._p3), ux = p[0] - o.p[0], uy = p[1] - o.p[1], uz = p[2] - o.p[2], l = Math.hypot(ux, uy, uz);
    return l > 1e-6 && (ux * loco.dFlat[0] + uz * loco.dFlat[2]) / l >= k.helpMin;
  },
  rate: (loco, a, u) => strokeRate(loco.vWant, u),
  max: (loco, a) => ellMax(loco.arms.arms[a].len0, loco.arms.arms[a].lamMax, loco.anchorSeg[a], loco.knobs.extend),
};

/* Any role outside a stroke gives the arm's claim back, however the stroke ended; the assignment outlives it, and an
   arm back from a stroke draws its wait before the next. */
export function _set(a, role) {
  this.role[a] = role; this.roleT[a] = 0;
  if (role === STATION && this.knobs.stationCalmZero) this._calmT = 0;
  if (role !== RECOVER) this._fadeCap[a] = 0;
  if (role !== SEEK && role !== PLANTED && role !== STATION) this.arms.unclaim?.(a, 'stroke');
  if (role === IDLE && this.knobs.recruit && this.task[a] === 'stroke') this.strokeAt[a] = this.time + strokeWait(this.rng[a].next(), this.knobs.recruitJitter);
}

export function _idle(a, dt, d, helpMin, crowdF, widen) {
  const k = this.knobs, A = this.arms;
  if (!this.canPlant || this.flipped) return;
  if (!d) {
    // Settled: an idle arm sealed on the furniture may hold her where she is.
    if (this.state.stations >= k.stations || !(A.anchorCount?.[a] > 0) || !fires(this.rng[a], k.stationRate, dt)) return;
    const o = A.anchorList[a][0];
    if (this._plant(a, o)) { this.ell[a] = this.chord[a]; this._set(a, STATION); this.state.stations++; }
    return;
  }
  if (this.strokesHeld) return;
  const rf = this.mantle.rootFrame(a, this._rf), n = this._nf, nl = Math.hypot(rf.n[0], rf.n[2]);
  if (!(nl > 1e-6)) return;
  n[0] = rf.n[0] / nl; n[1] = 0; n[2] = rf.n[2] / nl;
  let mode = this.modes.get('push');
  for (const m of this._modeList) mode = m.choose?.(this, a, n, mode) ?? mode;
  const use = mode.usefulness(this, a, n);
  if (!(use >= helpMin) || !fires(this.rng[a], hazard(d.urgency, use, crowdF, k, widen), dt)) return;
  const foot = this._t3, opts = mode.seek(this, a, rf.p, n, foot);
  if (!opts) { this._set(a, COOL); return; }
  // A stroke never takes an arm a stronger owner holds.
  if (A.claim && !A.claim(a, 'stroke')) return;
  const arm = A.arms[a];
  const speed = lerp(arm.knobs.reachSpeed, arm.knobs.bendSpeedMax, d.urgency);
  if (!A.reach(a, foot, { ...opts, speed, hold: k.seekMax + 1 })) { this._set(a, COOL); return; }
  arm.goal.loco = this;
  this.strokeMode[a] = mode;
  this._set(a, SEEK);
}

export function _seek(a, d) {
  const A = this.arms, k = this.knobs, mode = this.strokeMode[a];
  if (!d) return this._release(a, 'done');
  const list = A.anchorList?.[a], cnt = A.anchorCount?.[a] ?? 0;
  for (let i = 0; i < cnt; i++) {
    const o = list[i];
    if (!mode.accept(this, a, o) || !this._plant(a, o)) continue;
    this.ell[a] = this.chord[a];
    this.max[a] = mode.max(this, a);
    this._set(a, PLANTED);
    return;
  }
  if (this.roleT[a] > k.seekMax) { A.arms[a].idle(); this._set(a, COOL); }
}

export function _plant(a, o) {
  const A = this.arms;
  if (!this.canPlant || this.flipped || (A.claim && !A.claim(a, 'stroke'))) return false;
  if (!A.plant(a, o)) { if (this.role[a] !== SEEK) A.unclaim?.(a, 'stroke'); return false; }
  const g = A.arms[a].goal;
  if (g) g.loco = this;
  for (let i = 0; i < 3; i++) { this.anchorP[a * 3 + i] = o.p[i]; this.anchorN[a * 3 + i] = o.n[i]; }
  this.anchorSeg[a] = o.seg;
  this.anchorEntry[a] = A.touchEntry?.[a * A.S + o.seg] ?? null;
  this.anchorTaste[a] = o.taste ?? null;
  this.holdF[a] = o.force ?? 0;
  this.lostT[a] = 0; this.slipT[a] = 0;
  this.chord[a] = this._chordNow(a);
  // A plant made after _lives (a listener's top-up or dab) must not keep a pool arm's quiet word through this step.
  if (this.knobs.recruit && A.assigned?.[a] === QUIET) A.assigned[a] = null;
  return true;
}

export function _chordNow(a) {
  const p = this.mantle.rootWorld(a, this._p3);
  return Math.hypot(p[0] - this.anchorP[a * 3], p[1] - this.anchorP[a * 3 + 1], p[2] - this.anchorP[a * 3 + 2]);
}

/* The anchor's segment and its two neighbors: lost only when none of them has a sealed sucker for anchorGrace. */
export function _anchorHold(a, dt) {
  const A = this.arms, list = A.anchorList?.[a], cnt = A.anchorCount?.[a] ?? 0, s = this.anchorSeg[a];
  let f = 0;
  for (let i = 0; i < cnt; i++) if (Math.abs(list[i].seg - s) <= 1) f += list[i].force;
  if (f > 0) { this.holdF[a] = f; this.lostT[a] = 0; } else this.lostT[a] += dt;
}

export function _planted(a, dt, d, helpMin) {
  const k = this.knobs, mode = this.strokeMode[a];
  this._anchorHold(a, dt);
  const p = this.mantle.rootWorld(a, this._p3), A = this._y3;
  for (let i = 0; i < 3; i++) A[i] = this.anchorP[a * 3 + i];
  const u = this._u3, c = springTarget(p, A, this.ell[a], this._t3, u, this._anchorN(a));
  this.chord[a] = c;
  if (!d) return this._release(a, 'done');
  const rate = mode.rate(this, a, u);
  this.rate[a] = rate;
  this.ell[a] = clamp(this.ell[a] + rate * dt, 0.02, c + k.leadMax);
  const along = u[0] * this.dFlat[0] + u[1] * this.dFlat[1] + u[2] * this.dFlat[2];
  const W = this._why;
  W.ell = this.ell[a]; W.max = this.max[a]; W.chord = c; W.along = along; W.helpMin = helpMin; W.lostT = this.lostT[a];
  W.grace = k.anchorGrace; W.t = this.roleT[a]; W.tMax = k.strokeMax;
  let why = mode.release ? mode.release(this, a, c) : releaseReason(W);
  // Under loads a floor push lets its foot go short of the pop when strokeSpan asks; a climb's or squeeze's holds keep their own rules.
  if (!why && k.recruit && k.strokeSpan > 0 && mode === PUSH && this.arms.rodKnobs?.seals && this.arms.sealAnat?.[a] >= k.strokeSpan) why = 'span';
  if (why) return this._release(a, why);
  const st = this.state;
  if (this.anchorN[a * 3 + 1] > k.floorCos) {
    st.floorT += dt;
    if (rate > 0) { st.pushT += dt; st.pairPushT[Math.min(a, this.n - 1 - a)] += dt; }
  }
  if (rate < 0) st.pullT += dt;
}

export function _station(a, d, dt, turning) {
  const k = this.knobs;
  this._anchorHold(a, dt);
  this._firm(a, dt);
  this.chord[a] = this._chordNow(a);
  for (const m of this._modeList) if (m.spent?.(this, a)) return this._release(a, 'span');
  for (const m of this._modeList) if (m.holdStation?.(this, a)) return this.lostT[a] > k.anchorGrace ? this._release(a, 'lost') : undefined;
  // Turning, a station's line gives way and only its tangential term pulls; at rest it holds its length.
  if (turning) this.ell[a] = this.chord[a];
  // With somewhere to go a station passes no force (its rest length is the chord) and soon lets go.
  if (d) { this.ell[a] = this.chord[a]; if (this.roleT[a] > 0.3) this._release(a, 'done'); return; }
  if (this.lostT[a] > k.anchorGrace) return this._release(a, 'lost');
  if (this.roleT[a] > k.stationMax || (this._calmT > k.stationLinger && (k.stationCalmCmd ? !Number.isFinite(this.pose.command) : !this.pose.command))) return this._release(a, 'done');
  if (this.anchorN[a * 3 + 1] > k.floorCos) this.state.floorT += dt;
}

/* A firm station seals its foot on purpose (arms.js holds those suckers hard), so the flicker can't lose it; what
   can is the arm's point there sliding off the anchor, which counts toward anchorGrace as a lost seal does. */
export function _firm(a, dt) {
  const k = this.knobs, g = this.arms.arms[a].goal;
  if (g?.loco === this && g.kind === 'plant') g.firm = !!k.stationFirm;
  if (!k.stationFirm) return;
  const X = this.arms.bodies?.[a]?.X, o = (this.anchorSeg[a] + 1) * 3, P = this.anchorP, i = a * 3;
  const slip = X && o >= 3 ? Math.hypot(X[o] - P[i], X[o + 1] - P[i + 1], X[o + 2] - P[i + 2]) : 0;
  if (slip > k.stationSlip) { this.slipT[a] += dt; this.lostT[a] = Math.max(this.lostT[a], this.slipT[a]); } else this.slipT[a] = 0;
}

export function _anchorN(a) { const n = this._n3; n[0] = this.anchorN[a * 3]; n[1] = this.anchorN[a * 3 + 1]; n[2] = this.anchorN[a * 3 + 2]; return n; }

/* The root target A + u·ℓ*, plus the heading's tangential term, into the mantle with this arm's cap. */
export function _spring(a, eYaw, cap) {
  const m = this.mantle, k = this.knobs, p = m.rootWorld(a, this._p3), A = this._y3;
  for (let i = 0; i < 3; i++) A[i] = this.anchorP[a * 3 + i];
  const out = this._t3, u = this._u3;
  springTarget(p, A, this.ell[a], out, u, this._anchorN(a));
  if (eYaw) {
    const y = yawTerm(p[0] - this.c[0], p[2] - this.c[2], eYaw, k, this._f3);
    out[0] += y[0]; out[2] += y[2];
  }
  m.armTarget[a * 3] = out[0]; m.armTarget[a * 3 + 1] = out[1]; m.armTarget[a * 3 + 2] = out[2];
  m.armAxis[a * 3] = u[0]; m.armAxis[a * 3 + 1] = u[1]; m.armAxis[a * 3 + 2] = u[2];
  // A stroke's target runs along the line at the rest length's rate; a station's stands still.
  const r = this.role[a] === PLANTED ? this.rate[a] : 0;
  m.armVel[a * 3] = u[0] * r; m.armVel[a * 3 + 1] = u[1] * r; m.armVel[a * 3 + 2] = u[2] * r;
  m.armCap[a] = Math.max(0, cap);
}

export function _release(a, why) {
  const A = this.arms, role = this.role[a], st = this.state;
  if (role === PLANTED) {
    st.strokes++;
    if (st.strokeDur.length < 2000) st.strokeDur.push(+this.roleT[a].toFixed(3));
  }
  if (why in st.releases) st.releases[why]++;
  const arm = A.arms[a];
  if (arm.goal?.loco === this) {
    if (arm.goal.kind === 'plant' && this.canPlant) A.unplant(a);
    else arm.idle();
  }
  this.mantle.armMode[a] = 0;
  this._set(a, role === SEEK ? COOL : role === STATION ? IDLE : RECOVER);
}

/* Hold arm a on one of its anchors ({ seg, p, n, force, taste }) as a station; false if the arm can't be had. */
export function plantStation(a, anchor) {
  if (!anchor || this.role[a] !== IDLE || !this._plant(a, anchor)) return false;
  this.ell[a] = this.chord[a];
  this._set(a, STATION);
  this.state.stations++;
  return true;
}

/* Plant every arm already sealed on the furniture as a station, up to max; for a turn on the spot. */
export function anchorDown(max) {
  let n = 0;
  for (let a = 0; a < this.n && this.state.stations + n < max; a++) {
    if (this.role[a] !== IDLE || !(this.arms.anchorCount?.[a] > 0) || this.arms.arms[a].goal) continue;
    const list = this.arms.anchorList[a];
    let o = null;
    for (let i = 0; i < this.arms.anchorCount[a]; i++) if (list[i].n[1] > this.knobs.floorCos) { o = list[i]; break; }
    if (o && this._plant(a, o)) { this.ell[a] = this.chord[a]; this._set(a, STATION); n++; }
  }
  this.state.stations += n;
  return n;
}
