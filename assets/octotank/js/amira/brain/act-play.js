import { span, playOutcome, playedOutcome, pickBeat, swipePoint } from './brain-act-core.js';
import { wrap } from '../attention.js';
import { extent } from '../locomotion/loco-carry-core.js';
import { FEEL_KNOBS } from '../arms/arm-feel-core.js';

/* Each function runs with the BrainAct as this. */

export function _play(job, dt) {
  const k = this.knobs, e = this._entryOf(job.target);
  if (!e) return this._report(job, { unreachable: true }, 'no such thing');
  this._track(job, e);
  // Her play runs from the first bout that touched the toy, the rests between bouts included.
  this._engage(job.played && (job.phase === 'bout' || job.phase === 'rest' || job.phase === 'beat' || job.phase === 'gap' || job.phase === 'shift') ? 'play' : null);
  switch (job.phase) {
    case 'go': if (k.beats && this._peeling(job.lastArm) && this._in(job) < k.peelWait) return; return this._approach(job, e, 'look');
    case 'hover': return this._hovering(job, e, dt);
    case 'side': return this._side(job, e);
    case 'look': if (this._looked(job, e)) this._phase(job, this._handPhase(job)); return;
    case 'beat': return this._beat(job, e, dt);
    case 'reach': if (this._peeling(job.lastArm) && this._in(job) < k.peelWait) return; return this._reachMove(job, e);
    case 'gap': return this._gap(job, e);
    case 'shift': return this._shift(job);
    case 'bout': {
      if (this._dist(e) > k.nearR + 0.2 && !this._armsOn(job, e)) { this._freeArms(job.id); return this._phase(job, 'go'); }
      if (!job.sent) {
        if (this._sendStep(job, e, 'held', span(this.rng, k.playBout), this._arms(job), job.lastArm)) { if (!this.keepOn) job.playFrom ??= this.time; this._boutStart(job); }
        job.boutTouched = 0;
        return;
      }
      // With keep on, her play runs from her first touch of the toy, not from the first reach sent.
      if (this._touchingAny(job, e)) { job.handled += dt; job.played = true; if (this.keepOn) job.playFrom ??= this.time; this._boutTouch(job, e); }
      if (this._armsOn(job, e)) {
        if (job.boutTouched === 0 && this._in(job) >= k.touchWait) this._fail(job, 1, 'no touch');
        return;
      }
      this._boutEnd(job, e);
      if (job.boutTouched === 0) { if (this._recoiled(job)) { job.sent = false; return; } return this._fail(job, 1, 'no touch'); }
      // Reported as it accrues: a game switched past its floor teaches her opinion too.
      if (this.keepOn) this.brain.report({ goal: job.id, outcome: this._played(job) });
      job.lastArm = job.arms[0] ?? null;
      this._freeArms(job.id);
      job.sent = false;
      if (this.time - job.playFrom >= job.playFor) return this._phase(job, 'release');
      job.restUntil = this.time + span(this.rng, k.playRest);
      return this._phase(job, 'rest');
    }
    case 'rest': if (this.time >= job.restUntil) this._phase(job, 'bout'); return;
    case 'release': {
      if (!job.letGo) { this._boutEnd(job, e); this._letGoOf(e); this._freeArms(job.id); job.letGo = true; this._engage(null); }
      if (this._anyOn(e)) { if (this._in(job) < k.letGoWait) return; this.stats.releaseLate++; }
      this.stats.plays++;
      return this._report(job, { done: 'success', outcome: this.keepOn ? this._played(job) : playOutcome(job.moved) }, 'played');
    }
  }
}

export function _played(job) { return playedOutcome({ nets: job.nets, arms: job.used.size, failed: job.failed, catches: job.catches }, this.knobs); }

/* One beat with the arm that didn't take the last: a lift grips a light toy, raises it, and lets it fall; a pull draws
   it toward her; a tap pats it; a swipe crosses it. A beat that misses is followed by a tap. */
export function _beat(job, e, dt) {
  const k = this.knobs, A = this.arms;
  if (this._dist(e) > k.nearR + 0.2 && !this._armsOn(job, e)) { this._dropBeat(job); job.lastArm = job.arms[0] ?? job.lastArm; this._freeArms(job.id); return this._phase(job, 'go'); }
  if (!job.sent) {
    job.beat = job.miss ? 'tap' : pickBeat(this.beatRng, job.beat ?? null, this.host.carryable(job.target), this.host.weightOf(job.target) > k.pullMax);
    const grip = job.beat === 'lift' || job.beat === 'pull';
    if (!this._sendStep(job, e, 'held', grip ? k.gripWait : 1, 1, job.lastArm, this._feelReach(job, grip), job.beat === 'swipe' ? (a, o) => this._swipe(job, a, e, o) : null)) return;
    job.moving = false; job.boutTouched = 0; job.beatP0 = this._pointOf(e, job.beatP0 ?? [0, 0, 0]); job.feel = null; job.grab = null;
    this.stats.beats++;
    this._note(job, 'beat', job.beat);
    if (!this.keepOn) job.playFrom ??= this.time;
    this._boutStart(job);
    return;
  }
  if (this._touchingAny(job, e)) { job.handled += dt; job.played = true; if (this.keepOn) job.playFrom ??= this.time; this._boutTouch(job, e); }
  const a = job.arms[0], ep = A.episodes[a], grip = job.beat === 'lift' || job.beat === 'pull';
  // A grab to play takes more than a fingertip: a short wrap first, and one that never holds leaves the beat a tap.
  if (grip && !job.moving && k.feel && !job.grab && ep?.h && ep.toy === e) {
    const f = this._feel(job, e, a, FEEL_KNOBS.playSegs, FEEL_KNOBS.playMax);
    if (f === 'hold' || f === 'failed') job.grab = f;
  }
  if (grip && !job.moving && ep?.h && ep.toy === e && (!k.feel || job.grab === 'hold' || job.grab === 'skip')) {
    // From where the arm holds it, not the toy's center, so the reach starts where its seals already are.
    const G = A.gripPos, p = this._p, c = this.pose.center;
    p[0] = G[a * 3]; p[1] = G[a * 3 + 1]; p[2] = G[a * 3 + 2];
    if (job.beat === 'lift') p[1] += k.liftBy;
    else { const dx = c[0] - p[0], dz = c[2] - p[2], l = Math.max(1e-6, Math.hypot(dx, dz)); p[0] += (dx / l) * k.pullBy; p[2] += (dz / l) * k.pullBy; p[1] += 0.03; }
    // Out of a solid on the side the grip comes from; a pull with no room tries a lift, and a lift with none fails.
    if (k.playFix) {
      const from = [G[a * 3], G[a * 3 + 1], G[a * 3 + 2]];
      let ok = A.clearAim?.(a, p, undefined, from);
      if (ok === false && job.beat === 'pull') { p[0] = from[0]; p[1] = from[1] + k.liftBy; p[2] = from[2]; ok = A.clearAim(a, p, undefined, from); }
      if (ok === false) return this._fail(job, 1, 'no room to move it');
    }
    this._raise(a, -1);
    if (A.reach(a, p, { speed: k.moveSpeed, hold: 0.4 })) {
      this._mark(a, job.id, 'held', e); job.moving = true;
      // A grab that held first restarts the beat clock.
      if (job.feel) job.at = this.time;
    }
  }
  const on = this.mine[a] === job.id && !!A.arms[a]?.goal && this._ours(a, A.arms[a].goal);
  const feeling = !!job.feel && !job.grab && !job.moving;
  if (on && this._in(job) < k.beatMax && !(grip && !job.moving && !feeling && this._in(job) >= k.gripWait)) return;
  // A tap can take a grip too, and a grip left on the toy loads its seals through the gap's turn or trip.
  if (A.episodes[a]?.toy === e) A.dropToy(a, 'put down');
  this._boutEnd(job, e);
  if (k.frustrate && !(!job.boutTouched && this._recoiled(job)) && this._frustrated(job, e)) return;
  if (!job.boutTouched) {
    if (this._recoiled(job)) { job.sent = false; return; }
    // Two misses running are one failed tactic: a beat is play, and one that misses only sends the next.
    if (job.miss && job.beat !== 'swipe' && !k.frustrate) { job.miss = false; return this._fail(job, 1, 'no touch'); }
    job.miss = true;
  } else {
    job.miss = false;
    if (this.keepOn) this.brain.report({ goal: job.id, outcome: this._played(job) });
  }
  job.lastArm = a ?? job.lastArm;
  this._freeArms(job.id);
  job.sent = false;
  if (this.time - job.playFrom >= job.playFor) return this._phase(job, 'release');
  job.gapUntil = this.time + span(this.beatRng, k.beatGap);
  job.shiftIn = (job.shiftIn ?? Math.round(span(this.beatRng, k.shiftEvery))) - 1;
  return this._phase(job, 'gap');
}

/* Between beats: a toy that got out of reach is followed; every few beats she moves round to another side of it; one
   she has come to face away from is turned to. */
export function _gap(job, e) {
  const k = this.knobs;
  if (this._dist(e) > k.nearR + 0.05) return this._phase(job, 'go');
  if (this.time < job.gapUntil || (this._peeling(job.lastArm) && this._in(job) < k.peelWait)) return;
  if (job.shiftIn <= 0) {
    job.shiftIn = Math.round(span(this.beatRng, k.shiftEvery));
    const p = this._pointOf(e, this._p), c = this.pose.center, from = Math.atan2(c[2] - p[2], c[0] - p[0]), side = this.beatRng.next() < 0.5 ? 1 : -1;
    job.spot = null;
    for (const th of [0.8, -0.8, 1.2, -1.2]) {
      const q = [p[0] + k.shiftR * Math.cos(from + th * side), 0, p[2] + k.shiftR * Math.sin(from + th * side)];
      if (this._open(q)) { job.spot = q; break; }
    }
    if (job.spot) { this.stats.shifts++; return this._phase(job, 'shift'); }
    this.stats.noShift++;
    // With rock too close for a floor spot round it, she pivots over it instead.
    if (k.pivot > 0 && this._command(job, wrap(this.pose.yaw + side * k.pivot), 'pivot')) { this.stats.pivots++; return; }
  }
  if (this._stepTurn(job, e, k.gapTurnFrom)) return;
  return this._phase(job, 'beat');
}

export function _shift(job) {
  const s = this._travel(job, job.spot, this.loco.knobs.wanderUrgency ?? 0.25);
  if (s === 'going' || s === 'wait') return;
  job.spot = null; job.yields = 0;
  return this._phase(job, 'gap');
}

/* Arm a swipes past the toy, across where it lies. A reach whose target lies in a solid moves on at once
   (arm-blocked.js), so the swipe turns to the other side or rises, else it is a tap. */
export function _swipe(job, a, e, opts) {
  const A = this.arms, r = extent(e.kind, e.size) / 2, p = this._pointOf(e, this._p), side = this.beatRng.next() < 0.5 ? 1 : -1;
  this.mantle.rootWorld(a, this._root);
  for (const [sd, up] of [[side, 0.7], [-side, 0.7], [side, 1.5]]) {
    const q = swipePoint(this._root, p, r, this.knobs.swipePast, p[1] + r * up, sd);
    if (A.sdf && !(A.sdf.distance(q[0], q[1], q[2], this._q) > 0.01)) continue;
    return A.reach(a, q, opts);
  }
  job.beat = 'tap';
  return A.reachToy(a, e, { ...opts, hold: 1 });
}

// A bout is measured from her first touch of the thing to her arms coming off it, never across a rest or a reach on
// its way (?keep=0 measures nothing).

export function _boutStart(job) { if (this.keepOn) { job.boutOn = true; job.boutP = null; } }

/* A first touch catchBy or more from where her last bat left the thing is a catch. */
export function _boutTouch(job, e) {
  if (!job.boutOn || job.boutP) return;
  const q = job.boutP = this._pointOf(e, [0, 0, 0]), b = job.batAt;
  if (b && Math.hypot(q[0] - b[0], q[1] - b[1], q[2] - b[2]) >= this.knobs.catchBy) job.catches++;
  job.batAt = null;
}

/* A bout that touched leaves its net shift for the outcome; one that moved the thing catchBy or more is a bat. */
export function _boutEnd(job, e) {
  if (!job.boutOn) return;
  job.boutOn = false;
  const p = job.boutP;
  if (!p || !e) return;
  const q = this._pointOf(e, [0, 0, 0]), net = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
  job.nets.push(net);
  job.batAt = net >= this.knobs.catchBy ? q : null;
}

export function _dropBeat(job) {
  const A = this.arms, a = job.arms[0], e = this._entryOf(job.target);
  if (a != null && e && A.episodes[a]?.toy === e) A.dropToy(a, 'put down');
}

/* A snack stops the beat under way: its arm lets go and comes off, and the next beat waits for the snack pause. */
export function _stopBeat(job) {
  this._dropBeat(job);
  job.lastArm = job.arms[0] ?? job.lastArm;
  this._boutEnd(job, this._entryOf(job.target));
  this._freeArms(job.id);
  job.moving = false;
  this._phase(job, 'gap');
  job.gapUntil = this.time;
}

/* Play's first beat is a lift from the grip the look left her. */
export function _carryIn(job, L) {
  this.lowering = null;
  this._mark(L.a, job.id, 'held', L.e);
  Object.assign(job, { phase: 'beat', at: this.time, sent: true, arms: [L.a], beat: 'lift', moving: false, boutTouched: 0, turned: 0, feel: null, grab: 'skip' });
  job.beatP0 = this._pointOf(L.e, [0, 0, 0]);
  if (!this.keepOn) job.playFrom ??= this.time;
  this._boutStart(job);
  this.stats.beats++; this.stats.carries = (this.stats.carries ?? 0) + 1;
  this._note(job, 'beat', 'lift, from the look');
}

/* A beat that missed the toy, or gripped it without moving it moveBy (wedged), builds frustration; one that moved it
   eases it, any other touch a little. True when the job's course changed. */
export function _frustrated(job, e) {
  const k = this.knobs, q = this._pointOf(e, this._tq ??= [0, 0, 0]), p = job.beatP0;
  const moved = p ? Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) : 0;
  const f = job.frust ?? 0, grip = job.beat === 'lift' || job.beat === 'pull';
  job.frust = !job.boutTouched ? f + k.frustStep : moved >= k.moveBy ? f * k.frustEase : grip ? f + k.frustTouch : f * k.frustTap;
  if (job.frust < 1) return false;
  job.lastArm = job.arms[0] ?? job.lastArm;
  this._freeArms(job.id);
  this._unreached(job);
  return true;
}

/* Frustration at the limit, or a refused approach: the one move to get at it if she hasn't made it, else the goal ends. */
export function _unreached(job) {
  if (job.reachTried) { this._note(job, 'frustrated', 'gives up'); return this._giveUp(job); }
  job.reachTried = true; job.frust = 1 - 2 * this.knobs.frustStep; job.spot = null; job.yields = 0; job.retryAt = 0;
  this._note(job, 'frustrated', 'one move to reach it');
  this._phase(job, 'reach');
}

export function _giveUp(job) {
  if (!job.touched) return this._report(job, { unreachable: true, looked: true }, 'frustrated');
  return this._report(job, { failed: Math.max(job.failed + 1, this.brain.T.episode.endAfter), outcome: this._played(job) }, 'frustrated');
}
