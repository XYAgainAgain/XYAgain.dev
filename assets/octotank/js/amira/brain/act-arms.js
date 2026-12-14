import { rankArms } from './brain-act-core.js';
import { chooseEye } from '../attention.js';

/* Each function runs with the BrainAct as this. */

/* A reach that must touch: sent once, then 'going', 'touched', or a failure after touchWait (recoil pauses the clock). */
export function _touchStep(job, e, tier, hold, n, opts = null) {
  if (!job.sent) { this._sendStep(job, e, tier, hold, n, null, opts); job.boutTouched = 0; if (!job.sent) return 'none'; }
  if (this._touchingAny(job, e)) return 'touched';
  if (!this._armsOn(job, e) && this._recoiled(job)) { job.sent = false; return 'going'; }
  if (this._in(job) >= this.knobs.touchWait || !this._armsOn(job, e)) { this._fail(job, 1, 'no touch'); return 'failed'; }
  return 'going';
}

/* True once an arm is sent; no arm free for armWait, or a body still tipped that long, is a failed tactic. `how(a, opts)`
   sends arm a some other way than a reach for e. */
export function _sendStep(job, e, tier, hold, n, avoid = null, opts = null, how = null) {
  const A = this.arms, tipped = this._tipped();
  job.arms = [];
  if (!tipped) {
    this._pointOf(e, this._p);
    const skip = this.knobs.playFix && job.blocked?.size ? job.blocked : null;
    let picks = this._best(this._p, tier, n + (avoid === null ? 0 : 1), true, e, skip);
    // Only arms that failed blocked here could go: sending one again is no new tactic.
    if (!picks.length && skip && this._best(this._p, tier, 1, true, e).length) { job.noArm = null; this._fail(job, 1, 'every arm blocked'); return false; }
    if (avoid !== null && picks.length > n) picks = picks.filter((a) => a !== avoid);
    let unclear = 0;
    for (const a of picks.slice(0, n)) {
      if (!A.claim(a, tier)) continue;
      A.aimMiss = false;
      if (!(how ? how(a, { ...opts, hold }) : A.reachToy(a, e, { ...opts, hold }))) { if (A.aimMiss) unclear++; A.unclaim(a, tier); continue; }
      this._mark(a, job.id, tier, e);
      job.arms.push(a);
    }
    // No target by the thing clears the furniture: the step fails at once, never as a wait for a free arm.
    if (!job.arms.length && unclear && this.knobs.playFix) { job.noArm = null; this._fail(job, 1, 'no clear way to it'); return false; }
  }
  job.sent = job.arms.length > 0;
  job.at = this.time;
  if (job.sent) { job.noArm = null; job.up0 = this._up[1]; return true; }
  // Arms still busy just after a landing come free within a moment.
  job.noArm ??= this.time;
  if (this.time - job.noArm >= this.knobs.armWait) { job.noArm = null; this._fail(job, 1, tipped ? 'tipped' : 'no free arm'); }
  return false;
}

/* Arms ranked for point p at `tier`; `near` false skips the reach limit (self-play). An arm holding `own` stays a candidate,
   and none in `skip` is one. */
export function _best(p, tier, n, near = true, own = null, skip = null) {
  const A = this.arms, L = this.loco, P = this.pose, cs = this._cands, R = A.reflexes;
  for (let a = 0; a < this.n; a++) {
    const c = cs[a], g = A.arms[a].goal, ep = A.episodes[a];
    this.mantle.rootWorld(a, c.root);
    c.owner = A.owner[a]; c.anchored = A.anchorCount[a] > 0;
    c.calm = !R?.state?.[a] || R.state[a] === 'calm';
    c.free = (!g || (this.mine[a] > 0 && this._ours(a, g)) || g.kind === 'gesture') && (!ep || (own && ep.toy === own)) && (L.task?.[a] ?? null) === null && a !== L.breakArm;
    if (skip?.has(a)) c.free = false;
  }
  const eyes = P.eyeCenters(), ek = P.eyeKnobs, eye = eyes[chooseEye(P.yaw, eyes, p, ek.eyeAhead, ek.favor)];
  const k = near ? this.knobs : { ...this.knobs, reachR: Infinity };
  return rankArms(cs, p, eye, P.center, tier, k).slice(0, n).map((r) => r.i);
}

/* Arms that failed blocked on a goal sit out its sends to its end, through a restart of its job; one blocked while the
   step stood paused or unsent sits out nothing. The tally's arms are taken either way. */
export function _blockArms(job, keep) {
  const S = this.host.tally.arms;
  if (keep) {
    const M = this.blockedOn ??= new Map();
    if (!job.blocked) M.set(job.id, job.blocked = new Set());
    for (const a of S) job.blocked.add(a);
  }
  S.clear();
}

/* Whether arm a still has seals on a toy, peeling or not. */
export function _peeling(a) {
  const st = a == null ? null : this.arms.seals?.[a];
  return !!st && st.toy.some((t, j) => t && st.kind[j]);
}

/* Arms not sent for this goal (or goal `also`) let go of a toy they gripped on touch (toy `e`, any toy for null).
   Snails stay, for her snacks. */
export function _letOthersGo(e, also = 0) {
  const A = this.arms, C = this.loco?.carryMode;
  for (let a = 0; a < this.n; a++) {
    const ep = A.episodes[a];
    if (!ep?.h || ep.toy?.snail || (e && ep.toy !== e) || (this.mine[a] && this.mine[a] !== also) || C?.job?.[a] || ep.toy === this.setDown?.e) continue;
    A.dropToy(a, 'not hers to hold');
    this.stats.letGo = (this.stats.letGo ?? 0) + 1;
  }
}

/* A toy that moves more than pushBy under one run of touches is observed pushed, which reveals it movable. */
export function _pushes() {
  const A = this.arms, H = this.host, now = this.time, k = this.knobs;
  for (const o of A.tastes) {
    const i = H.toyAt.get(o.thing);
    if (i === undefined) continue;
    this._pointOf(this.toys[i], this._p);
    let b = this.pushes.get(o.thing);
    if (!b || now - b.last > k.boutGap) { b = { p0: [...this._p], last: now, done: false }; this.pushes.set(o.thing, b); }
    b.last = now;
    if (!b.done && Math.hypot(this._p[0] - b.p0[0], this._p[1] - b.p0[1], this._p[2] - b.p0[2]) > k.pushBy) {
      b.done = true;
      this.stats.pushes++;
      this.brain.observe(o.thing, 'push', true);
    }
  }
}

/* How far the thing has moved while she works it, summed, at most 5 cm a tick. */
export function _track(job, e) {
  this._pointOf(e, this._p);
  if (job.last) job.moved += Math.min(0.05, Math.hypot(this._p[0] - job.last[0], this._p[1] - job.last[1], this._p[2] - job.last[2]));
  else job.last = [0, 0, 0];
  job.last[0] = this._p[0]; job.last[1] = this._p[1]; job.last[2] = this._p[2];
}

export function _recoiling(job) {
  const R = this.arms.reflexes?.state;
  if (!R) return false;
  for (const a of job.arms) if (R[a] && R[a] !== 'calm') return true;
  return false;
}

export function _recoiled(job) { return this.time - (job.recoilAt ?? -Infinity) < 1.5; }

export function _touchingAny(job, e) {
  for (const a of job.arms) if (this._touching(a, e)) { job.boutTouched = (job.boutTouched ?? 0) + 1; job.touched = true; if (this.keepOn) job.used.add(a); return true; }
  return false;
}

export function _touching(a, e) {
  const A = this.arms, S = A.S;
  if (A.episodes[a]?.toy === e) return true;
  for (let j = 0; j < S; j++) if (A.touchKind[a * S + j] === 2 && A.touchEntry[a * S + j] === e) return true;
  return false;
}

/* Whether any of the job's arms still has its reach or hold on e. */
export function _armsOn(job, e) {
  const A = this.arms;
  for (const a of job.arms) {
    const g = A.arms[a].goal;
    if (this.mine[a] === job.id && g && (g.kind === 'reach' || g.kind === 'hold' || g.kind === 'fetch' || g.kind === 'wrap') && (A.track[a] === e || A.episodes[a]?.toy === e)) return true;
  }
  return false;
}

export function _anyOn(e) {
  const A = this.arms;
  if (!e) return false;
  for (let a = 0; a < this.n; a++) if (A.episodes[a]?.toy === e || A.track[a] === e) return true;
  return false;
}

/* The arms this coordinator sent (for goal `id`, or all) come off their goals and lose their claims. */
export function _freeArms(id = 0) {
  for (let a = 0; a < this.n; a++) {
    if (!this.mine[a] || (id && this.mine[a] !== id)) continue;
    if (this.plucked?.arm === a || this.lowering?.a === a) continue;
    this._release(a);
  }
}

/* Only a request still the coordinator's is cancelled, by its identity: a reach a recoil saved is never resumed, and
   an arm something stronger took since keeps its new goal and claim. */
export function _release(a) {
  this._raise(a, -1);
  const A = this.arms, g = A.arms[a].goal, t = this.reqTier[a], R = A.reflexes, ep = A.episodes[a];
  // A feel's episode outlasts its taste only while she feels; with no grip it goes back to ending on its hold.
  if (this._felt?.[a]) { this._felt[a] = 0; if (ep && !ep.h) ep.commanded = false; }
  if (this.ask[a] && R?.stash?.[a]?.request === this.ask[a]) R.stash[a] = null;
  if (g && this._ours(a, g)) A.arms[a].moveOn();
  if (t && A.owner[a] === t && (!g || this._ours(a, g))) A.unclaim(a, t);
  this._forget(a);
}

/* The reflex resumes a flinched reach at idle; its claim comes back here, so a stroke can't take the arm mid-step. */
export function _reclaim() {
  const A = this.arms;
  for (let a = 0; a < this.n; a++) {
    const t = this.reqTier[a], g = A.arms[a].goal;
    if (t && t !== 'idle' && A.owner[a] === 'idle' && g && g !== this.req[a] && this._ours(a, g)) A.claim(a, t);
  }
}

/* The goal the request set, or the reflex's resumed reach carrying its request, at the request's claim or none. */
export function _ours(a, g) {
  if (g === this.req[a]) return true;
  const o = this.arms.owner[a];
  return !!this.ask[a] && g.request === this.ask[a] && (o === 'idle' || o === this.reqTier[a]);
}

/* `request` marks the arm goal as the coordinator's: the reflex outranks it at held, and a resumed reach keeps it. */
export function _mark(a, id, tier, on) {
  const g = this.arms.arms[a].goal, ask = { flinch: true };
  if (g) g.request = ask;
  this.mine[a] = id; this.req[a] = g; this.reqOn[a] = on; this.reqTier[a] = tier; this.ask[a] = ask;
}

export function _forget(a) { this.mine[a] = 0; this.req[a] = null; this.reqOn[a] = null; this.reqTier[a] = null; this.ask[a] = null; }
