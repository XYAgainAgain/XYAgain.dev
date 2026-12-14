import { tasteRule, tasteRecoils, sampleHold, isDiscovery, TASK_GOALS } from './sucker-core.js';
import { segFrame } from './arm-capsules.js';

/* Arms methods, called through forwarders in arms.js: each runs with the Arms as this. */

export function _ignored(a, toy) {
  const m = this.ignore[a], u = m.get(toy);
  if (u === undefined) return false;
  if (u > this.time) return true;
  m.delete(toy);
  return false;
}

export function _maybeStart(a) {
  const S = this.S, sk = this.suckerKnobs, goal = this.arms[a].goal;
  for (let j = 0; j < S; j++) {
    const g = a * S + j;
    if (this.touchKind[g] !== 2 || this.refr[g] > this.time) continue;
    const toy = this.touchEntry[g];
    if (!toy || this._ignored(a, toy)) continue;
    const taste = toy.taste ?? toy.tag;
    // Never an episode on a noxious thing: even gripless, its end would moveOn the reach the reflex means to resume.
    if (tasteRecoils(taste)) continue;
    if (isDiscovery(goal?.kind, this.track[a] === toy || (goal?.kind === 'plant' && goal.entry === toy), taste, sk)) continue;
    return this._start(a, toy);
  }
  return null;
}

export function _start(a, toy) {
  const taste = toy.taste ?? toy.tag, rule = tasteRule(taste, this.suckerKnobs, this);
  const ep = {
    toy, taste, rule, t0: this.time, hold: sampleHold(rule.holdMean, rule.holdSd, this.epRng[a]), hard: rule.hard, commanded: false, meant: this.track[a] === toy,
    h: null, arc: 0, seg: -1, off: [0, 0, 0], load: [0, 0, 0], vel: null, gripT: 0, ticks: 0, fEma: 0, cap: 0, capEma: 0, seen: this.time, weak: 0, fetched: false,
  };
  // Under keepTask, the reached-for thing holds her interest at least until the reach's own hold is over, and a tenth of a second past it.
  const g = this.arms[a].goal;
  if (this.suckerKnobs.keepTask && this.track[a] === toy && (g?.kind === 'reach' || g?.kind === 'hold')) {
    ep.hold = Math.max(ep.hold, (g.kind === 'reach' ? g.duration - g.t + g.hold : g.hold - g.ht) + 0.1);
  }
  this.episodes[a] = ep;
  return ep;
}

/* A taste can change under a grip (a debug retag today, rot later): spoiled cancels a fetch, food starts one. */
export function _retaste(a, ep) {
  const taste = ep.toy.taste ?? ep.toy.tag;
  if (taste === ep.taste) return;
  const was = ep.rule;
  ep.taste = taste;
  ep.rule = tasteRule(taste, this.suckerKnobs, this);
  ep.hard = ep.rule.hard || ep.commanded;
  if (ep.rule.fetch && !was.fetch) { ep.hold = sampleHold(ep.rule.holdMean, ep.rule.holdSd, this.epRng[a]); ep.t0 = this.time; ep.fetched = false; }
  if (!ep.rule.fetch && ep.fetched) { ep.fetched = false; this.fetchStand[a] = 0; if (this.arms[a].goal?.kind === 'fetch') this.arms[a].moveOn(); }
}

export function _episode(a, ep, dt) {
  const S = this.S, bank = this.banks[a], arm = this.arms[a], t = this.time, k = this.knobs;
  let cap = 0, touching = false, bestJ = -1, bestF = 0;
  for (let j = 0; j < S; j++) {
    const g = a * S + j;
    if (this.touchKind[g] !== 2 || this.touchEntry[g] !== ep.toy) continue;
    touching = true;
    cap += bank.segCeil[j];
    if (bank.segCeil[j] > bestF) { bestF = bank.segCeil[j]; bestJ = j; }
  }
  ep.cap = cap;
  ep.capEma += (cap - ep.capEma) * (1 - Math.exp(-dt / Math.max(1e-3, k.capTau)));
  if (touching) ep.seen = t;
  if (!ep.h) {
    if (t - ep.seen > k.lostGrace) return this._end(a, false, 'lapse');
    // A gesture with its suckers quiet tastes what it brushes but takes no grip.
    const hushed = arm.goal?.kind === 'gesture' && this.assigned?.[a]?.intent === 0;
    if (cap > k.minGrip && ep.rule.grip > 0 && bestJ >= 0 && this._heldBy(ep.toy) < 0 && !hushed) this._grip(a, ep, bestJ);
  } else {
    ep.weak = cap > k.minGrip ? 0 : ep.weak + dt;
    if (ep.weak > k.lostGrace) return this._end(a, true, 'release');
  }
  if (ep.h && ep.rule.reject) {
    ep.arc += this.suckerKnobs.rejectSpeed * dt;
    if (ep.arc >= arm.arc0[S] - arm.len0[S - 1] / 2) return this._reject(a, ep);
  } else if (ep.h && ep.rule.fetch && !ep.fetched && t - ep.gripT > k.fetchBeat) {
    if (this._fetch(a, { grasp: ep.arc / arm.length, hold: ep.hold })) {
      const sz = ep.toy.size;
      this.fetchStand[a] = k.fetchClear * (ep.toy.kind === 'box' ? Math.max(sz[0], sz[1], sz[2]) : ep.toy.kind === 'sphere' ? sz[0] : sz[0] + sz[1]);
      ep.fetched = true;
      this.counts.fetches++;
    }
  }
  // A rejection runs its course to the tip; anything else not held by command lasts its taste's hold. Under keepTask,
  // one outliving it into a task the arm took since waits out a longer reach for it, or yields without moving it on.
  if (!ep.commanded && !(ep.h && ep.rule.reject) && t - ep.t0 > ep.hold) {
    const g = arm.goal, task = this.suckerKnobs.keepTask && TASK_GOALS.has(g?.kind) && !(ep.fetched && g.kind === 'fetch');
    if (task && this.track[a] === ep.toy && (g.kind === 'reach' || g.kind === 'hold')) ep.hold = t - ep.t0 + (g.kind === 'reach' ? g.duration - g.t + g.hold : g.hold - g.ht) + 0.1;
    else this._end(a, true, task ? 'task' : 'moveOn');
  }
}

/* A grip: the toy pinned at the touched point to this arm's proxy, which follows that spot on the arm from now on. */
export function _grip(a, ep, j) {
  const arm = this.bodies[a], g = a * this.S + j, P = this.touchP, F = segFrame(arm, j, 0.5, this._fr);
  const cx = P[g * 3], cy = P[g * 3 + 1], cz = P[g * 3 + 2];
  if (!F || !Number.isFinite(cx + cy + cz)) return;
  const vx = cx - F.m[0], vy = cy - F.m[1], vz = cz - F.m[2];
  ep.off[0] = vx * F.e1[0] + vy * F.e1[1] + vz * F.e1[2];
  ep.off[1] = vx * F.e2[0] + vy * F.e2[1] + vz * F.e2[2];
  ep.off[2] = vx * F.e3[0] + vy * F.e3[1] + vz * F.e3[2];
  ep.seg = j; ep.arc = arm.arc0[j] + arm.len0[j] / 2;
  const proxy = this.proxies[a];
  this.phys.teleport(proxy, cx, cy, cz, 0, 0, 0, 1);
  this.gripPos[a * 3] = cx; this.gripPos[a * 3 + 1] = cy; this.gripPos[a * 3 + 2] = cz;
  ep.h = this.phys.addPointConstraint(proxy, ep.toy, [cx, cy, cz]);
  this.phys.wake(ep.toy);
  ep.gripT = this.time; ep.ticks = 0; ep.fEma = 0; ep.weak = 0; ep.capEma = Math.max(ep.capEma, ep.cap);
  ep.load.fill(0); ep.vel = null;
  this.owner[a] = 'held';
  this.counts.grips++;
  this.records.note(a, 'grip', ep.toy);
}

/* The arm already gripping this toy, or -1. One grip per toy: two rigid proxies on one body fight without limit, so a
   second arm only tastes it (arms after the same thing jostle and one yields). */
export function _heldBy(toy) {
  for (let b = 0; b < this.arms.length; b++) if (this.episodes[b]?.h && this.episodes[b].toy === toy) return b;
  return -1;
}

export function _segAt(arm, arc) {
  let j = 0;
  while (j < arm.n - 2 && arc >= arm.arc0[j + 1]) j++;
  return j;
}

/* Where arm a's grip sits now: its stored offset, in the arm's frame at the grip's rest arc. */
export function _gripPoint(a, ep, out) {
  const arm = this.bodies[a], j = this._segAt(arm, ep.arc);
  const F = segFrame(arm, j, Math.max(0, Math.min(1, (ep.arc - arm.arc0[j]) / arm.len0[j])), this._fr);
  if (!F) return null;
  for (let i = 0; i < 3; i++) out[i] = F.m[i] + ep.off[0] * F.e1[i] + ep.off[1] * F.e2[i] + ep.off[2] * F.e3[i];
  return Number.isFinite(out[0] + out[1] + out[2]) ? out : null;
}

/* The force each grip held with through the last step; past what its seals bear, it tears. */
export function _readGrips() {
  const k = this.knobs, f = this._p3, R = this.reaction;
  R.fill(0);
  for (let a = 0; a < this.arms.length; a++) {
    const ep = this.episodes[a];
    // A frozen grip's constraint is off; whatever lambda Jolt still reports is not a pull.
    if (!ep?.h || ep.frozen) continue;
    const F = this.phys.constraintForce(ep.h, f);
    ep.fEma += ((Number.isFinite(F) ? F : 0) - ep.fEma) * k.breakSmooth;
    // Jolt's lambda is the impulse on the toy, so her arm feels the opposite.
    R[a * 3] = -f[0]; R[a * 3 + 1] = -f[1]; R[a * 3 + 2] = -f[2];
    // The first ticks carry the toy taking up the arm's speed, not a pull.
    if (++ep.ticks > k.breakGrace && ep.fEma > Math.max(k.minGrip, ep.capEma * k.breakMargin)) {
      // A weakened grip tearing on its way out along the arm is the rejection finishing early.
      if (ep.rule.reject) this._reject(a, ep);
      else { this.counts.breaks++; this._end(a, true, 'break'); }
    }
  }
}

export function _moveProxies(dt) {
  const p = this._p3, G = this.gripPos, f = 1 - Math.exp(-dt / Math.max(1e-3, this.knobs.gripTau));
  for (let a = 0; a < this.arms.length; a++) {
    const ep = this.episodes[a];
    if (!ep?.h || ep.frozen || !this._gripPoint(a, ep, p)) continue;
    const q = this._q3 ??= [0, 0, 0];
    for (let i = 0; i < 3; i++) { q[i] = G[a * 3 + i]; G[a * 3 + i] += (p[i] - G[a * 3 + i]) * f; }
    this._keepOut(a, ep.toy, G, q);
    this.phys.moveKinematic(this.proxies[a], G[a * 3], G[a * 3 + 1], G[a * 3 + 2], 0, 0, 0, 1, dt);
    this.phys.wake(ep.toy);
  }
}

/* A rigid proxy would drive what it holds into the furniture, or across her own skin dragging every vertex it rides
   over: where the held toy, carried along with the proxy, would sink into either, the proxy's target backs out. */
export function _keepOut(a, toy, G, q) {
  const pp = this.proxies[a].body.GetPosition(), px = pp.GetX(), py = pp.GetY(), pz = pp.GetZ();
  const tp = toy.body.GetPosition(), sz = toy.size, nrm = this._f3, k = this.knobs;
  const r = toy.kind === 'box' ? Math.min(sz[0], sz[1], sz[2]) : toy.kind === 'sphere' ? sz[0] : sz[1];
  const o = a * 3, dx = tp.GetX() - px, dy = tp.GetY() - py, dz = tp.GetZ() - pz;
  const skin = k.toyBodyClear >= 0 && this.body.active, g0 = G[o], g1 = G[o + 1], g2 = G[o + 2];
  const R = (toy.kind === 'box' ? Math.max(sz[0], sz[1], sz[2]) : toy.kind === 'capsule' ? sz[0] + sz[1] : Math.max(sz[0], sz[1] ?? 0)) + k.toyBodyClear;
  // Two rounds, so a toy the furniture pushes back into her skin goes out again wherever there is room between them.
  for (let round = 0; round < 2; round++) {
    if (skin) {
      const pen = this.body.collide(G[o] + dx, G[o + 1] + dy, G[o + 2] + dz, R, nrm);
      if (pen > 0 && Number.isFinite(pen)) { G[o] += nrm[0] * pen; G[o + 1] += nrm[1] * pen; G[o + 2] += nrm[2] * pen; }
    }
    this.sdf.unfocus();
    const pen = this.sdf.collide(G[o] + dx, G[o + 1] + dy, G[o + 2] + dz, r, nrm);
    if (pen > 0 && Number.isFinite(pen)) { G[o] += nrm[0] * pen; G[o + 1] += nrm[1] * pen; G[o + 2] += nrm[2] * pen; }
    if (!skin || !(pen > 0)) break;
  }
  // From where the proxy was (q), toward the cleared target no faster than the grip's own smoothing or keepOutStep: a capped
  // shove alone loses to a smoothing that pulls back into the rock every tick.
  if (k.smallFix && q) {
    const dx2 = G[o] - q[0], dy2 = G[o + 1] - q[1], dz2 = G[o + 2] - q[2], dl = Math.hypot(dx2, dy2, dz2);
    const lim = Math.max(k.keepOutStep, Math.hypot(g0 - q[0], g1 - q[1], g2 - q[2]));
    if (dl > lim) { const f = lim / dl; G[o] = q[0] + dx2 * f; G[o + 1] = q[1] + dy2 * f; G[o + 2] = q[2] + dz2 * f; }
  }
}

/* Out along the arm and off the tip, with a little shove. */
export function _reject(a, ep) {
  const arm = this.bodies[a], X = arm.X, n = arm.n, toy = ep.toy;
  const dx = X[n * 3 - 3] - X[n * 3 - 6], dy = X[n * 3 - 2] - X[n * 3 - 5], dz = X[n * 3 - 1] - X[n * 3 - 4];
  const l = Math.hypot(dx, dy, dz), inv = this.phys.inverseMass(toy);
  this._end(a, true, 'reject');
  if (l > 1e-9 && inv > 0) {
    const J = this.knobs.rejectPush / inv / l, p = toy.body.GetPosition();
    this.phys.impulseAt(toy, dx * J, dy * J, dz * J, p.GetX(), p.GetY(), p.GetZ());
  }
}

/* Interest over: the grip goes, the patch on it stays unsealed for a beat, and the arm leaves it alone a while. */
export function _end(a, ignore, why) {
  const ep = this.episodes[a];
  if (!ep) return;
  if (ep.h) { this.phys.removeConstraint(ep.h); ep.h = null; this.phys.stopKinematic(this.proxies[a]); }
  ep.frozen = false;
  this.episodes[a] = null;
  if (this.owner[a] === 'held') this.owner[a] = 'idle';
  const sk = this.suckerKnobs, S = this.S;
  if (ignore) this.ignore[a].set(ep.toy, this.time + sk.ignoreTime);
  for (let j = 0; j < S; j++) if (this.touchEntry[a * S + j] === ep.toy) this.refr[a * S + j] = this.time + sk.refractory;
  if (ep.fetched) this.fetchStand[a] = 0;
  this.fetchOut[a] = 0;
  if ((why === 'moveOn' || why === 'reject') && this.arms[a].goal?.kind !== 'lead') this.arms[a].moveOn();
  else if (ep.stowed && this.arms[a].goal?.kind === 'fetch') this.arms[a].idle();
  if (why in this.counts) this.counts[why]++;
  this.records.note(a, why, ep.toy);
}
