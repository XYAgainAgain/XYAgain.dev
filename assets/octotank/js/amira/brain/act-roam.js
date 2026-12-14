import { ringSpots, floorSpots, pickTexture, span } from './brain-act-core.js';
import { denCenter } from './brain-host-core.js';
import { extent } from '../locomotion/loco-carry-core.js';
import { TANK } from '../../config.js';

/* Each function runs with the BrainAct as this. */

// Rest and shelter: in her den, the host's curl and the den's dig take over.

export function _rest(job, dt) {
  const k = this.knobs, H = this.host;
  if (job.phase === 'go' || job.phase === 'bed') {
    if (job.phase === 'go' && H.inDen && !this.trip) return this._phase(job, 'in');
    const s = this._travel(job, job.phase === 'bed' ? job.spot : this._denPoint());
    if (s === 'arrived') return this._phase(job, 'in');
    if (s === 'unreachable' || s === 'blocked') return this._report(job, job.phase === 'bed' ? { done: 'failed' } : { unreachable: true }, `den ${s}`);
    return;
  }
  if (!job.snug && this.den?.state === 'snug') { job.snug = true; this.stats.rests++; this._note(job, 'snug', null); }
  // In her den but over rock, where no bowl can be dug: once to the nearest open sand in it, then she gives up.
  const D = this.den;
  if (D && !job.snug && D.state !== 'settle' && D.state !== 'snug' && this._in(job) > k.settleWait) {
    job.spot = job.bed ? null : this._bedSpot();
    if (!job.spot) return this._report(job, { done: 'failed' }, 'no sand to settle on');
    job.bed = true;
    return this._phase(job, 'bed');
  }
  job.out = H.inDen ? 0 : (job.out ?? 0) + dt;
  if (job.out > k.restOut) return this._phase(job, 'go');
  if (job.kind === 'shelter' && this._in(job) >= k.shelterFor) this._report(job, { done: 'success' }, 'sheltered');
}

/* The open floor nearest her den's center, within its reach, or null. */
export function _bedSpot() {
  const c = this._denPoint(), r = this.host.knobs.denReach;
  for (let i = 1; i <= 4; i++) {
    for (let j = 0; j < 8; j++) {
      const th = (j / 8) * 2 * Math.PI, p = [c[0] + (r * i / 4) * Math.cos(th), 0, c[2] + (r * i / 4) * Math.sin(th)];
      if (this._open(p)) return p;
    }
  }
  return null;
}

export function _denPoint() {
  const H = this.host, c = denCenter(H.site, this.den?.dens, H.knobs.denReach);
  return [c[0], 0, c[1]];
}

// Patrol

export function _patrol(job) {
  const k = this.knobs;
  switch (job.phase) {
    case 'pick': {
      const c = this.pose.center, spots = ringSpots(c, this.rng, k.patrolNear, k.patrolFar, 12).filter((p) => this._open(p));
      const p = this.grid.pick(spots, this.time);
      if (!p) return this._report(job, { done: 'failed' }, 'nowhere to patrol');
      job.spot = p;
      return this._phase(job, 'leg');
    }
    case 'leg': {
      const s = this._travel(job, job.spot);
      if (s === 'arrived') { this.stats.legs++; job.dwellUntil = this.time + span(this.rng, k.patrolDwell); return this._phase(job, 'dwell'); }
      if (s === 'unreachable' || s === 'blocked' || s === 'gone') {
        job.yields = 0;
        if (++job.misses >= 3) return this._report(job, { done: 'failed' }, 'patrol blocked');
        return this._phase(job, 'pick');
      }
      return;
    }
    case 'dwell': {
      if (this.time < job.dwellUntil) return;
      if (++job.leg >= job.legs) { this.stats.patrols++; return this._report(job, { done: 'success' }, 'patrolled'); }
      return this._phase(job, 'pick');
    }
  }
}

// Zoomies: legs to far spots she hasn't stood in lately, each a swim or a hop; the brain ends the spell.

export function _zoom(job) {
  const k = this.knobs;
  switch (job.phase) {
    case 'pick': {
      if (this.time < (job.retryAt ?? 0)) return;
      const c = this.pose.center, p = this.grid.pick(floorSpots(this.rng, TANK, 32).filter((q) => Math.hypot(q[0] - c[0], q[2] - c[2]) >= k.zoomNear && this._open(q)), this.time);
      if (!p) return this._zoomMiss(job, 'nowhere to zoom');
      job.spot = p;
      return this._phase(job, 'leg');
    }
    case 'leg': {
      const s = this._travel(job, job.spot);
      if (s === 'going' || s === 'wait') return;
      // Out of breath she lands where she is and waits for it, not a miss.
      if (s === 'unreachable' && /breath|winded|heart/.test(this.loco.goLast?.reason ?? '') && this.jet) {
        this.stats.zoomBreaths++;
        const D = this.jet.debt;
        job.restUntil = this.time + Math.max(1, (D.debt - D.k.jetReady) * D.k.jetRecover);
        return this._phase(job, 'land');
      }
      if (s !== 'arrived') return this._zoomMiss(job, `leg ${s}`);
      const pick = this.loco.goLast?.pick ?? '';
      job.leg++; job.misses = 0; job.yields = 0;
      this.stats.zoomLegs++; if (job.leg === 1) this.stats.zooms++;
      if (pick.startsWith('swim')) this.stats.zoomSwims++; else if (pick.startsWith('hop')) this.stats.zoomHops++;
      job.restUntil = this.time + span(this.rng, k.zoomRest);
      return this._phase(job, 'land');
    }
    case 'land': if (this.time >= job.restUntil && !this._flying()) this._phase(job, 'pick'); return;
  }
}

export function _zoomMiss(job, why) {
  this.stats.zoomMisses++;
  job.yields = 0;
  if (++job.misses < this.knobs.zoomMisses) { job.retryAt = this.time + this.knobs.retryWait; return this._phase(job, 'pick'); }
  return this._report(job, { done: job.leg ? 'success' : 'failed' }, why);
}

// Aimless

export function _aimless(job, dt) {
  const k = this.knobs;
  this.stats.aimlessS += dt;
  if (k.gentle) this._letOthersGo(null, job.id);
  if (this.time >= job.until && !this.trip) return this._report(job, { done: 'success' }, 'drifted');
  if (job.phase === 'texture' || this.time >= job.texUntil) {
    this._freeArms(job.id); this._stopTrip(true); this._engage(null);
    job.tex = pickTexture(this.rng, job.tex);
    job.texUntil = this.time + span(this.rng, k.textureFor);
    job.sent = false; job.spot = null;
    this.stats.textures[job.tex] = (this.stats.textures[job.tex] ?? 0) + 1;
    return this._phase(job, job.tex);
  }
  switch (job.phase) {
    case 'near': {
      if (job.sent) return;
      if (!job.spot) {
        const c = this.pose.center, spots = ringSpots(c, this.rng, k.nearHop[0], k.nearHop[1], 8).filter((p) => this._open(p));
        if (!spots.length) { job.texUntil = this.time; return; }
        job.spot = spots[0];
      }
      const s = this._travel(job, job.spot, this.loco.knobs.wanderUrgency ?? 0.25);
      if (s !== 'going' && s !== 'wait') { job.sent = true; job.texUntil = Math.min(job.texUntil, this.time + 2); }
      return;
    }
    case 'touch': {
      if (job.sent) return;
      job.sent = true;
      const c = this.pose.center;
      let p = null;
      for (let i = 0; i < (k.gentle && k.toyClear > 0 ? 6 : 1) && !p; i++) {
        const th = this.rng.next() * 2 * Math.PI, q = [c[0] + k.touchOut * Math.cos(th), 0.02, c[2] + k.touchOut * Math.sin(th)];
        if (!(k.gentle && k.toyClear > 0) || !this._nearToy(q, k.toyClear)) p = q;
      }
      if (!p) return;
      const a = this._best(p, 'attend', 1)[0];
      if (a === undefined || !this.arms.claim(a, 'attend')) return;
      if (!this.arms.reach(a, p, { hold: 1.5 })) { this.arms.unclaim(a, 'attend'); return; }
      this._mark(a, job.id, 'attend', null);
      return;
    }
    case 'self': return this._thumb(job, dt);
    case 'curl': {
      if (job.sent) return;
      job.sent = true;
      const a = this._best(this.pose.center, 'attend', 1)[0];
      if (a === undefined || !this.arms.claim(a, 'attend')) return;
      if (this.arms.tuck(a, 1)) this._mark(a, job.id, 'attend', null); else this.arms.unclaim(a, 'attend');
      return;
    }
  }
}

/* Self-play: one free arm's tip goes to its neighbor's middle; only the time they touch counts as thumb-wrestling. */
export function _thumb(job, dt) {
  const A = this.arms;
  if (!job.sent) {
    job.sent = true;
    const free = this._best(this.pose.center, 'attend', this.n, false);
    const a = free.find((i) => free.includes((i + 1) % this.n));
    if (a === undefined) { job.texUntil = this.time; return; }
    job.pair = [a, (a + 1) % this.n];
    if (!A.claim(a, 'attend')) { job.texUntil = this.time; return; }
    if (!A.reach(a, this._mid(job.pair[1], this._q), { hold: 3 })) { A.unclaim(a, 'attend'); job.texUntil = this.time; return; }
    this._mark(a, job.id, 'attend', null);
  }
  const [a, b] = job.pair ?? [];
  if (a === undefined) return;
  const g = A.arms[a].goal;
  if (g && g === this.req[a]) { const t = g.target; this._mid(b, this._q); t[0] = this._q[0]; t[1] = this._q[1]; t[2] = this._q[2]; }
  else if (g) { this._forget(a); job.pair = null; job.texUntil = this.time; return; }
  else if (this.mine[a] === job.id && this._in(job) > 1 && A.claim(a, 'attend')) {
    if (A.reach(a, this._mid(b, this._q), { hold: 3 })) this._mark(a, job.id, 'attend', null); else A.unclaim(a, 'attend');
  }
  let touching = false;
  for (const o of A.tastes) if (o.arm === a && o.thing === 'self') { touching = true; break; }
  this._engage(touching ? 'thumb' : null);
  if (touching) this.stats.thumbS += dt;
}

export function _mid(b, out) {
  const X = this.arms.bodies[b].X, m = Math.floor(this.arms.bodies[b].n / 2) * 3;
  out[0] = X[m]; out[1] = X[m + 1]; out[2] = X[m + 2];
  return out;
}

/* Whether a toy lies within r of point p, flat, past its own half-size. */
export function _nearToy(p, r) {
  for (const id of this.host.toyAt.keys()) {
    const e = this._entryOf(id), q = e && this._pointOf(e, this._tq ??= [0, 0, 0]);
    if (q && Math.hypot(q[0] - p[0], q[2] - p[2]) < r + extent(e.kind, e.size) / 2) return true;
  }
  return false;
}
