import { inspectOutcome, inspectedOutcome } from './brain-act-core.js';
import { EYE } from '../body/mantle-core.js';
import { FEEL_KNOBS } from '../arms/arm-feel-core.js';

/* Each function runs with the BrainAct as this. */

export function _inspect(job, dt) {
  const k = this.knobs, e = this._entryOf(job.target);
  if (!e) return this._report(job, { unreachable: true }, 'no such thing');
  const keeps = this.lowering?.e === e;
  if (k.gentle) this._letOthersGo(e);
  switch (job.phase) {
    case 'go': return this._approach(job, e, 'look');
    case 'hover': return this._hovering(job, e, dt);
    case 'side': return this._side(job, e);
    case 'look': if (this._looked(job, e)) this._phase(job, 'test'); return;
    case 'test': {
      // After the first tap, one that misses just moves her on to the handling.
      if (k.careful && job.taps > 0 && job.sent && !this._touchingAny(job, e) && (!this._armsOn(job, e) || this._in(job) >= k.touchWait)) return this._phase(job, 'handle');
      const r = this._touchStep(job, e, 'attend', k.careful ? k.tapHold : k.testHold, this._arms(job), this._manner(job));
      if (r !== 'touched') return;
      if (!k.careful) return this._phase(job, 'handle');
      job.taps = (job.taps ?? 0) + 1; this.stats.taps++;
      return this._phase(job, 'tapped');
    }
    // A testing tap lifts off before the next goes, so each reads as a separate touch.
    case 'tapped': {
      // A tap that took hold lets go before its arm lifts off, or the lift drags the thing.
      if (k.gentle) for (const a of job.arms) if (this.arms.episodes[a]?.toy === e) this.arms.dropToy(a, 'a tap only');
      if (this._armsOn(job, e) && this._in(job) < 2) return;
      this._freeArms(job.id);
      return this._phase(job, job.taps >= k.taps ? 'handle' : 'test');
    }
    case 'handle': {
      if (k.gentle) return this._lookOver(job, e, dt);
      this._track(job, e);
      const touching = this._touchingAny(job, e);
      if (touching) { job.handled += dt; this._engage('inspect'); this._boutTouch(job, e); }
      if (!job.feature && job.handled >= k.featureAt) { job.feature = true; this.brain.observe(job.target, 'feature', e.kind ?? 'shape'); }
      const explored = this._explored(job.target);
      if ((explored && job.handled >= k.handleMin) || job.handled >= k.handleMax) return this._phase(job, 'release');
      if (job.sent && this._armsOn(job, e)) return;
      if (job.sent) this._boutEnd(job, e);
      if (job.bouts >= k.bouts) return this._phase(job, 'release');
      // A handling bout that never touched counts as a blocked step; an ended one that did hands over to the next bout.
      if (job.sent && job.boutTouched === 0 && !this._recoiled(job)) return this._fail(job, 1, 'lost it');
      if (!this._sendStep(job, e, 'held', k.handleHold, 1, null, this._manner(job))) return;
      this._boutStart(job);
      job.bouts++; job.boutTouched = 0;
      return;
    }
    case 'release': {
      if (!job.letGo) { this._boutEnd(job, e); if (!keeps) this._letGoOf(e); this._freeArms(job.id); job.letGo = true; this._engage(null); }
      if (!keeps && this._anyOn(e)) { if (this._in(job) < k.letGoWait) return; this.stats.releaseLate++; }
      this.stats.inspections++;
      const outcome = this.keepOn ? inspectedOutcome({ nets: job.nets, arms: job.used.size, failed: job.failed, feature: job.feature, handled: job.handled }, k)
        : inspectOutcome({ moved: job.moved > k.pushBy, feature: job.feature, handled: job.handled }, k);
      return this._report(job, { done: 'success', outcome }, 'inspected');
    }
  }
}

/* An inspection's handling under `gentle`: a thing she could carry is gripped, held up to her left eye, and turned a
   little, then kept in her grip for whatever comes next; one she couldn't is felt where it lies. */
export function _lookOver(job, e, dt) {
  const k = this.knobs, A = this.arms, lift = this.host.carryable(job.target) && job.lift !== false;
  this._track(job, e);
  if (this._touchingAny(job, e)) { job.handled += dt; this._engage('inspect'); this._boutTouch(job, e); }
  if (!job.feature && job.handled >= k.featureAt) { job.feature = true; this.brain.observe(job.target, 'feature', e.kind ?? 'shape'); }
  if (!job.sent) {
    if (job.bouts >= k.bouts || (this._explored(job.target) && job.handled >= k.handleMin) || job.handled >= k.handleMax) return this._phase(job, 'release');
    if (!this._sendStep(job, e, lift ? 'held' : 'attend', lift ? k.gripWait + k.stageMax : k.handleHold, 1, null, this._feelReach(job, lift))) return;
    this._boutStart(job);
    job.bouts++; job.boutTouched = 0; job.eye = null; job.feel = null;
    return;
  }
  const a = job.arms[0], E = job.eye;
  if (!E) {
    if (lift && k.feel) {
      const f = this._feel(job, e, a, FEEL_KNOBS.segs, FEEL_KNOBS.feelMax);
      if (f === 'hold') return this._eyeStage(job, e, a);
      if (f === 'wait') return;
      // A wrap that never held: she leaves it lying and feels it where it is, with a fresh bout.
      if (f === 'failed') { this._boutEnd(job, e); if (A.episodes[a]?.toy === e) A.dropToy(a, 'felt where it lies'); this._freeArms(job.id); job.sent = false; job.feel = null; job.lift = false; return; }
    } else if (lift && A.episodes[a]?.h && A.episodes[a].toy === e) return this._eyeStage(job, e, a);
    if (this._armsOn(job, e) && this._in(job) < (lift ? k.gripWait : k.handleHold + 1)) return;
    this._boutEnd(job, e);
    if (job.boutTouched === 0 && !this._recoiled(job)) return this._fail(job, 1, 'lost it');
    this._freeArms(job.id);
    job.sent = false;
    return;
  }
  if (A.episodes[E.a]?.toy !== e) { job.eye = null; this._boutEnd(job, e); this._freeArms(job.id); job.sent = false; return; }
  if (E.coil) return this._coilLift(job, e, E, dt);
  const g = A.arms[E.a].goal;
  if (g && this._ours(E.a, g) && this.time - E.at < k.stageMax) return;
  if (E.stage === 'up') return this._eyeStage(job, e, E.a);
  // Not yet known well enough: she looks it over again before she is done with it.
  if (!(this._explored(job.target) && job.handled >= k.handleMin) && job.handled < k.handleMax) { E.stage = 'start'; return this._eyeStage(job, e, E.a); }
  this._boutEnd(job, e);
  this._lowerFrom(job);
  return this._phase(job, 'release');
}

/* The eye hold's reaches: up beside her left eye, then across its view by eyeTwist. */
export function _eyeStage(job, e, a) {
  const k = this.knobs, A = this.arms, P = this.pose;
  let E = job.eye;
  if (!E) {
    const G = A.gripPos, eye = P.eyeCenters()[EYE.left], c = P.center;
    const dx = eye[0] - c[0], dz = eye[2] - c[2], l = Math.max(1e-6, Math.hypot(dx, dz));
    E = job.eye = { a, stage: 'start', at: this.time, p0: [G[a * 3], G[a * 3 + 1], G[a * 3 + 2]],
      q: [eye[0] + (dx / l) * k.eyeOut, eye[1] + 0.01, eye[2] + (dz / l) * k.eyeOut], side: [-dz / l, 0, dx / l] };
    // No room by her eye: she lifts it where she holds it, and with no room there either the step fails.
    if (k.playFix && A.clearAim?.(a, E.q, undefined, E.p0) === false) {
      E.q[0] = E.p0[0]; E.q[1] = E.p0[1] + k.liftBy; E.q[2] = E.p0[2];
      if (!A.clearAim(a, E.q, undefined, E.p0)) { job.eye = null; return this._fail(job, 1, 'no room to lift it'); }
    }
    this._note(job, 'to her eye', job.target);
    // A coil that holds lifts the thing in it, so every sealed segment shares the load the whole way up.
    const F = job.feel;
    if (k.feel && F?.goal && A.arms[a].goal === F.goal) {
      const p = this._pointOf(e, [0, 0, 0]), to = [E.q[0] - p[0], E.q[1] - p[1], E.q[2] - p[2]], l = Math.hypot(to[0], to[1], to[2]), M = FEEL_KNOBS.liftMax;
      if (l > M) for (let i = 0; i < 3; i++) to[i] *= M / l;
      Object.assign(E, { coil: true, stage: 'up', c0: p, q0: this._turnOf(e, [0, 0, 0, 1]), off: [0, 0, 0], to, held: null, turns: 0, lead0: F.goal.pts.slice(0, F.lead * 3) });
      A.keepGrip(a);
      return;
    }
  }
  this._raise(a, -1);
  const up = E.stage === 'start', q = up ? E.q : [E.q[0] + E.side[0] * k.eyeTwist, E.q[1], E.q[2] + E.side[2] * k.eyeTwist];
  // A twist with no room holds it where it is.
  if (!up && k.playFix && A.clearAim?.(a, q, undefined, E.q) === false) { q[0] = E.q[0]; q[1] = E.q[1]; q[2] = E.q[2]; }
  E.stage = up ? 'up' : 'turn'; E.at = this.time;
  // A reach drops the arm's toy tracking, and with it the taste hold's stretch, so the grip is kept by hand.
  A.keepGrip(a);
  if (A.reach(a, q, { speed: k.slow, hold: up ? k.eyeHold : 1 })) this._mark(a, job.id, 'held', e);
}
