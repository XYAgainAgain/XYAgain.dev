/* She stands at a dark pocket, peers in, and feels around inside it with one arm. */
export function _nook(job, dt) {
  const k = this.knobs, S = this.host.shade, n = job.nook ??= S?.nooks.find((x) => x.id === job.target);
  if (!n) return this._report(job, { done: 'failed' }, 'no such nook');
  if (job.phase === 'go') {
    const s = this._travel(job, n.stand);
    if (s === 'arrived') return this._phase(job, 'peer');
    if (s === 'unreachable' || s === 'blocked') return this._nookEnd(job, n, `nook ${s}`);
    return;
  }
  if (this._flying()) return;
  job.look ??= [...n.mouth];
  if (!this.turn && !this.jolt && this.pose.focus?.point !== job.look) this.pose.attend(job.look);
  if (job.phase === 'peer') {
    if (this._in(job) < k.nookPeer) return;
    job.path = feelPath(n, this.rng); job.step = -1;
    return this._phase(job, 'feel');
  }
  const A = this.arms, a = job.arms[0] ?? this._nookArm(job, n);
  if (a === undefined) { if (this._in(job) >= k.armWait) this._nookEnd(job, n, 'no free arm'); return; }
  const gap = tipGap(A.bodies[a], job.path[Math.max(0, job.step)]), left = tipGap(A.bodies[a], n.p);
  job.left = Math.min(job.left ?? Infinity, left);
  if (left <= n.deep - k.nookIn) { job.felt = (job.felt ?? 0) + dt; if (touchesRock(A, a)) this._engage('nook'); }
  const stop = this.mine[a] !== job.id ? 'arm taken' : this._tipped() ? 'tipped over' : this._in(job) > k.nookMax ? 'long enough' : null;
  if (stop) return this._nookEnd(job, n, stop);
  if (job.step >= 0 && gap > k.nookR && this.time - job.sentAt < k.nookStep) return;
  if (++job.step >= job.path.length) return this._nookEnd(job, n, 'felt all around');
  job.sentAt = this.time;
  if (A.reach(a, job.path[job.step], { speed: k.slow, hold: k.nookStep, tip: true })) this._mark(a, job.id, 'attend', null);
}

export function _nookArm(job, n) {
  const [a] = this._tipped() ? [] : this._best(n.mouth, 'attend', 1);
  if (a === undefined || !this.arms.claim(a, 'attend')) return undefined;
  this._mark(a, job.id, 'attend', null);
  job.arms = [a];
  this._note(job, 'feel', `arm ${a}`);
  return a;
}

export function _nookEnd(job, n, why) {
  const felt = (job.felt ?? 0) >= this.knobs.nookFelt;
  this._stopTrip(true);
  this._freeArms(job.id);
  this._unlook(job);
  this._engage(null);
  if (job.left < n.deep) why += `, ${Math.round(100 * (n.deep - job.left))} of ${Math.round(100 * n.deep)} cm in`;
  if (felt) this.stats.nooks++; else this.host.shade?.refuse(n);
  return this._report(job, felt ? { done: 'success' } : { done: 'failed' }, why);
}

/* The mouth, the far end, then a few pokes around it. */
function feelPath(n, rng) {
  const at = (u, r) => n.p.map((v, i) => v + (n.mouth[i] - v) * u + r * (rng.next() * 2 - 1));
  return [at(0.9, 0), at(0.3, 0), at(0, 0), at(0.3, 0.04), at(0, 0.03)];
}

function tipGap(arm, p) {
  const o = (arm.n - 1) * 3, X = arm.X;
  return Math.hypot(X[o] - p[0], X[o + 1] - p[1], X[o + 2] - p[2]);
}

function touchesRock(A, a) {
  for (let j = A.S >> 1; j < A.S; j++) if (A.touchKind[a * A.S + j] === 1) return true;
  return false;
}
