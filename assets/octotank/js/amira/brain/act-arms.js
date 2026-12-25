import { rankArms } from './brain-act-core.js';
import { chooseEye } from '../attention.js';

/* Returns 'none' | 'going' | 'touched' | 'failed' (recoil pauses touchWait). */
export function _touchStep(job, e, tier, hold, n, opts = null) {
  if (!job.sent) { this._sendStep(job, e, tier, hold, n, null, opts); job.boutTouched = 0; if (!job.sent) return 'none'; }
  if (this._touchingAny(job, e)) return 'touched';
  if (!this._armsOn(job, e) && this._recoiled(job)) { job.sent = false; return 'going'; }
  if (this._in(job) >= this.knobs.touchWait || !this._armsOn(job, e)) { this._fail(job, 1, 'no touch'); return 'failed'; }
  return 'going';
}

/* Sends up to n arms via how(a, opts) or reachToy; fails after armWait if none free or tipped. */
export function _sendStep(job, e, tier, hold, n, avoid = null, opts = null, how = null) {
  const A = this.arms, tipped = this._tipped();
  job.arms = [];
  if (!tipped) {
    this._pointOf(e, this._p);
    const skip = this.knobs.playFix && job.blocked?.size ? job.blocked : null;
    let picks = this._best(this._p, tier, n + (avoid === null ? 0 : 1), true, e, skip);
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
    // Clear-aim misses fail immediately instead of waiting for armWait.
    if (!job.arms.length && unclear && this.knobs.playFix) { job.noArm = null; this._fail(job, 1, 'no clear way to it'); return false; }
  }
  job.sent = job.arms.length > 0;
  job.at = this.time;
  if (job.sent) { job.noArm = null; job.up0 = this._up[1]; return true; }
  job.noArm ??= this.time;
  if (this.time - job.noArm >= this.knobs.armWait) { job.noArm = null; this._fail(job, 1, tipped ? 'tipped' : 'no free arm'); }
  return false;
}

/* Ranks arms for p at tier; near=false ignores reachR; allows ep.toy===own; excludes skip. */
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

/* Records blocked arms on job when keep=true; always clears host.tally.arms. */
export function _blockArms(job, keep) {
  const S = this.host.tally.arms;
  if (keep) {
    const M = this.blockedOn ??= new Map();
    if (!job.blocked) M.set(job.id, job.blocked = new Set());
    for (const a of S) job.blocked.add(a);
  }
  S.clear();
}

export function _peeling(a) {
  const st = a == null ? null : this.arms.seals?.[a];
  return !!st && st.toy.some((t, j) => t && st.kind[j]);
}

/* Releases non-goal touch grips on e (or any non-snail toy if null). */
export function _letOthersGo(e, also = 0) {
  const A = this.arms, C = this.loco?.carryMode;
  for (let a = 0; a < this.n; a++) {
    const ep = A.episodes[a];
    if (!ep?.h || ep.toy?.snail || (e && ep.toy !== e) || (this.mine[a] && this.mine[a] !== also) || C?.job?.[a] || ep.toy === this.setDown?.e) continue;
    A.dropToy(a, 'not hers to hold');
    this.stats.letGo = (this.stats.letGo ?? 0) + 1;
  }
}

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

export function _freeArms(id = 0) {
  for (let a = 0; a < this.n; a++) {
    if (!this.mine[a] || (id && this.mine[a] !== id)) continue;
    if (this.plucked?.arm === a || this.lowering?.a === a || this.jolt?.arms.includes(a)) continue;
    this._release(a);
  }
}

/* Cancels arm a only by request identity so higher-tier or post-recoil goals stay intact. */
export function _release(a) {
  this._raise(a, -1);
  const A = this.arms, g = A.arms[a].goal, t = this.reqTier[a], R = A.reflexes, ep = A.episodes[a];
  // Clear feel's commanded flag if unheld so episode expires on hold.
  if (this._felt?.[a]) { this._felt[a] = 0; if (ep && !ep.h) ep.commanded = false; }
  if (this.ask[a] && R?.stash?.[a]?.request === this.ask[a]) R.stash[a] = null;
  if (g && this._ours(a, g)) A.arms[a].moveOn();
  if (t && A.owner[a] === t && (!g || this._ours(a, g))) A.unclaim(a, t);
  this._forget(a);
}

/* Restores coordinator tier when reflex resumes a flinched reach at 'idle'. */
export function _reclaim() {
  const A = this.arms;
  for (let a = 0; a < this.n; a++) {
    const t = this.reqTier[a], g = A.arms[a].goal;
    if (t && t !== 'idle' && A.owner[a] === 'idle' && g && g !== this.req[a] && this._ours(a, g)) A.claim(a, t);
  }
}

export function _ours(a, g) {
  if (g === this.req[a]) return true;
  const o = this.arms.owner[a];
  return !!this.ask[a] && g.request === this.ask[a] && (o === 'idle' || o === this.reqTier[a]);
}

/* Tags goal with { flinch: true } request token so reflex-resumed reaches remain ours. */
export function _mark(a, id, tier, on) {
  const g = this.arms.arms[a].goal, ask = { flinch: true };
  if (g) g.request = ask;
  this.mine[a] = id; this.req[a] = g; this.reqOn[a] = on; this.reqTier[a] = tier; this.ask[a] = ask;
}

export function _forget(a) { this.mine[a] = 0; this.req[a] = null; this.reqOn[a] = null; this.reqTier[a] = null; this.ask[a] = null; }
