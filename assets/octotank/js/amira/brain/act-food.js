/* Each function runs with the BrainAct as this. */

// Eat: the plucking and the meal are _food's.

export function _eat(job) {
  const k = this.knobs, e = this._entryOf(job.target);
  if (!e) return this._report(job, { unreachable: true }, 'no such snail');
  switch (job.phase) {
    case 'go': return this._approach(job, e, 'look');
    case 'side': return this._side(job, e);
    case 'look': {
      if (!job.looked) { this._pointOf(e, this._p); job.look = [...this._p]; this.pose.attend(job.look); job.looked = true; }
      if (this._in(job) >= Math.min(1, k.lookWait) || !this.pose.turning) { this._unlook(job); this._phase(job, 'test'); }
      return;
    }
    case 'test': {
      if (this.plucked?.id === job.target) { job.touched = true; return this._phase(job, 'mouth'); }
      this._touchStep(job, e, 'held', 3, this._arms(job));
      return;
    }
    case 'mouth': {
      // _food eats it at her mouth (the brain's ate() ends the goal), or puts it back when the grip slips or the fetch stalls.
      if (this.plucked?.id !== job.target) { this._freeArms(job.id); this._fail(job, 1, 'slipped'); }
      return;
    }
  }
}

// Food: any snail an arm grips is plucked and eaten at her mouth when she is on an eat goal for it or not full; food a
// busy arm brushes goes to a free arm (Section 10).

export function _food() {
  const S = this.snails, A = this.arms, k = this.knobs, B = this.brain;
  if (!S) return;
  const g = B.goal, hungry = B.meters.fullness < k.snackBelow;
  if (!this.plucked) {
    for (let a = 0; a < this.n; a++) {
      const ep = A.episodes[a], s = ep?.h ? ep.toy?.snail : null;
      if (!s || s.plucked) continue;
      const meal = g?.kind === 'eat' && g.target === s.id;
      if (!meal && !hungry) continue;
      const was = A.owner[a];
      if (!A.claim(a, 'held')) continue;
      if (!S.pluck(s.id, a)) { if (was !== 'held') A.unclaim(a, 'held'); continue; }
      this.plucked = { id: s.id, arm: a, at: this.time, snack: !meal, job: this.job?.id ?? 0 };
      if (this.snack?.id === s.id) this._endSnack(a);
      if (k.marks && !meal && this.job?.kind === 'play' && this.job.phase === 'beat') this._stopBeat(this.job);
      this._note(this.job, 'plucked', s.id);
      break;
    }
  }
  const P = this.plucked;
  if (P) {
    const ep = A.episodes[P.arm], s = S.get(P.id);
    if (!s || !ep?.h || ep.toy !== s.entry) return this._dropPluck('slipped');
    const G = A.gripPos, M = A._mouth, a = P.arm;
    const d = Math.hypot(G[a * 3] - M[0], G[a * 3 + 1] - M[1], G[a * 3 + 2] - M[2]);
    if (k.marks) this._watchSnack(a);
    if (d <= k.mouthR) {
      const id = P.id;
      this.plucked = null;
      this.mealAt = this.time;
      this._unwatchSnack();
      // ate() before eat(): eat()'s gone() marks the snail gone, and ate() pays nothing for a gone thing.
      B.ate(id);
      S.eat(id);
      A.unclaim(a, 'held');
      this._forget(a);
      this.stats[P.snack ? 'snacks' : 'meals']++;
      this._note(this.job, P.snack ? 'snack' : 'ate', `${id}, ${d.toFixed(3)} m from her mouth`);
    } else if (this.time - P.at >= k.mouthWait) {
      this._note(this.job, 'fetch stalled', `${P.id}, ${d.toFixed(3)} m from her mouth`);
      this._dropPluck('stalled');
    }
    return;
  }
  if (this.snack) {
    const s = S.get(this.snack.id);
    if (!s || this.time - this.snack.at > k.touchWait) this._endSnack();
    return;
  }
  if (!hungry) return;
  for (const o of A.tastes) {
    if (o.taste !== 'food' || !A.episodes[o.arm]?.h) continue;
    const s = S.get(o.thing);
    if (!s?.entry || s.plucked || A.episodes[o.arm].toy === s.entry) continue;
    this._pointOf(s.entry, this._p);
    const b = this._best(this._p, 'held', 1)[0];
    if (b === undefined || !A.claim(b, 'held')) return;
    if (!A.reachToy(b, s.entry, { hold: 3 })) { A.unclaim(b, 'held'); return; }
    this._mark(b, this.job?.id ?? -1, 'held', s.entry);
    this.snack = { id: s.id, arm: b, at: this.time };
    this._note(this.job, 'snack reach', s.id);
    return;
  }
}

/* Her eyes follow the snail in her grip to her mouth; a turn of ours keeps them on its target. */
export function _watchSnack(a) {
  const q = this.snackEye ??= [0, 0, 0], G = this.arms.gripPos;
  q[0] = G[a * 3]; q[1] = G[a * 3 + 1]; q[2] = G[a * 3 + 2];
  if (!this.turn && this.pose.focus?.point !== q) this.pose.attend(q);
}

export function _unwatchSnack() { if (this.snackEye && this.pose.focus?.point === this.snackEye) this.pose.attend(null); }

/* The snack's arm comes off its reach unless it is `keep` (the arm that plucked it), or something has taken it since. */
export function _endSnack(keep = -1) {
  const N = this.snack;
  this.snack = null;
  if (!N || N.arm === keep) return;
  const on = this.reqOn[N.arm];
  if (on && (on.thingId ?? on.snail?.id) === N.id) this._release(N.arm);
}

/* The fetch, the grip, and the claim end together, then the snail goes back to its spot. */
export function _dropPluck(why) {
  const P = this.plucked, A = this.arms;
  if (!P) return;
  this.plucked = null;
  this._unwatchSnack();
  const a = P.arm, e = this.snails?.get(P.id)?.entry;
  if (A.arms[a].goal?.kind === 'fetch' && (A.owner[a] === 'held' || A.owner[a] === 'idle')) A.arms[a].moveOn();
  if (e && A.episodes[a]?.toy === e) A.dropToy(a, 'put down');
  A.unclaim(a, 'held');
  this._forget(a);
  this.snails?.unpluck(P.id);
  if (this.job) this._note(this.job, 'unplucked', `${P.id}, ${why}`);
}
