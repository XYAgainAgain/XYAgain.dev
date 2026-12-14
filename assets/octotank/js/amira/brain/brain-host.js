import { Brain } from './brain-core.js';
import { METERS } from './brain-tuning-core.js';
import { HOST_KNOBS, brainClock, SimClock, eyesOn, SightMemory, effortOf, follow, restsIn, denCenter, lookMode, FailTally } from './brain-host-core.js';
import { thingOf } from '../arms/sucker-core.js';
import { extent } from '../locomotion/loco-carry-core.js';
import { traceRock, hitRecord } from '../../tank/rock-ray.js';
import { BrainAct } from './brain-act.js';
import { LEGIBLE_OFF } from './brain-act-core.js';

/* One Brain, a leader of one in this tab, fed her senses each tick before her attention runs. It leads her looks, her
   den, and her breath, and through its coordinator (brain-act.js) her trips and arm work. */

const STAT_WINDOW = 1800;
const DEN = 'den';
const PAUSE_MS = 2000;   // a wall-clock gap between ticks past this is a pause (a hidden tab), handed over in closed form
const SHORT = { fullness: 'full', stimulation: 'stim', comfort: 'comf', energy: 'ener', fun: 'fun', expression: 'expr' };

export class BrainHost {
  constructor({ arms, attention, pose, mantle, loco = null, den = null, jet = null, toys = [], rock = null, site }, { seed = 1, real = false, knobs = {} } = {}) {
    Object.assign(this, { arms, attention, pose, mantle, loco, den, jet, toys, rock });
    this.knobs = { ...HOST_KNOBS, ...knobs };
    this.clock = brainClock({ real, seed });
    this.real = real;
    if (!this.knobs.legible) { this.knobs.simClock = false; this.knobs.restBreath = false; this.knobs.zoom = false; this.knobs.feel = false; }
    // Only the coordinator flies a spell, so without it she is never offered one.
    if (!this.knobs.act || !loco) this.knobs.zoom = false;
    this.sim = real && this.knobs.simClock ? new SimClock() : null;
    this.time = 0;
    this.brain = new Brain({ now: this.sim ? this.sim.ms : this.clock(0), seed, tab: 'local', evidence: this.knobs.keep, zoom: this.knobs.zoom,
      start: this.knobs.legible ? { fun: this.knobs.startFun } : null });
    this.brain.keepCommit = !!this.sim;
    this.brain.organicRetry = this.knobs.legible;
    this.sight = new SightMemory(this.knobs);
    this.tally = new FailTally(arms.arms.length);
    this.site = [site[0], site[2]];
    this.toyAt = new Map(toys.map((t, i) => [thingOf(t).id, i]));
    this.view = toys.map((t) => ({ id: thingOf(t).id, inView: false, eye: -1, hidden: false, dist: 0 }));
    this._sights = toys.map((t) => ({ id: thingOf(t).id, kind: thingOf(t).kind, visible: true, dist: 0, moving: 0, changed: false, pos: [0, 0, 0] }));
    // What she can carry home: no longer than carrySize, sinking so it stays where she sets it, and light enough that a
    // crawl's pull doesn't tear her grip (granite and shell boxes do).
    this._carryable = toys.map((t) => { const w = t.water?.weightInWater ?? 0; return extent(t.kind, t.size) <= this.knobs.carrySize && w > 0 && w < this.knobs.carryMax; });
    this._home = toys.map(() => false);
    this._feltR = toys.map((t) => (t.kind === 'sphere' ? t.size[0] : t.kind === 'box' ? Math.min(...t.size) : t.size[1]));
    this.ticks = 0;
    this.effort = 0;
    this.inDen = false;
    this.failed = 0;
    this.jets = 0;
    this.restWish = false;      // the resting curl this host asked her arms for
    this._rate = null;          // the mantle's breath rate from before her quiet sleep slowed it
    this.reachedGoal = 0;       // the goal whose target has had its testing touch
    // (release) => true once the body has let go; the coordinator sets it, and with none set a release is answered at once.
    this.onRelease = null;
    this._gen = 0; this._armsRef = arms;
    this._lastNow = this.sim ? this.sim.ms : this.clock(0);
    this._sightIn = 0;
    this._at = '';
    this._c = [...pose.center]; this._started = false;
    this._jetSeen = jet?.last ?? null;
    this._list = []; this._eyes = []; this._touching = [];
    this._acc = arms.arms.map(() => new Map()); this._free = []; this._p = [0, 0, 0]; this._hit = hitRecord();
    this._rep = { goal: 0, crawl: 0, jets: 0, swims: 0, failed: 0 }; this._rel = { goal: 0, released: true };
    this._den = { id: DEN, dist: 0, usable: true }; this._placesIn = { den: this._den };
    this._modeIn = { urgent: false, target: false, looked: false, changed: false };
    this._reaching = new Array(arms.arms.length).fill(null);
    this._marked = new Array(arms.arms.length).fill(null);
    this._recoiling = new Array(arms.arms.length).fill(false);
    this._look = { id: null, toy: -1, mode: null, reach: false, goal: 0 };
    this.msBuf = new Float32Array(STAT_WINDOW); this.msCount = 0;
    if (attention) attention.brain = this;
    if (den) den.gate = () => this._denGate();
    this.snails = null; this._snailSights = new Map(); this._sawAt = -1;
    this.act = this.knobs.act && loco ? new BrainAct(this, { seed, knobs: this.knobs.legible ? { feel: !!this.knobs.feel } : LEGIBLE_OFF }) : null;
  }

  /* The snails she can see and eat; one that is eaten or leaves is gone to the brain. */
  attachSnails(snails) {
    if (!snails) return;
    this.snails = snails;
    snails.onGone.add((id) => this.gone(id));
    this.act?.attachSnails(snails);
  }

  get goal() { return this.brain.goal; }
  get meters() { return this.brain.meters; }

  tick(dt) {
    if (!(dt > 0)) return;
    const t0 = performance.now(), B = this.brain, A = this.arms, k = this.knobs;
    this.time += dt;
    this.ticks++;
    this._report(dt);
    this._sightIn -= dt;
    if (this._sightIn <= 1e-9) { this._sightIn += k.sightEvery; this._places(); this._see(); }
    if (A !== this._armsRef) { this._armsRef = A; this._gen++; }
    B.touch(A.tasteLog, this._contacts(), this._gen);
    const now = this.sim ? this.sim.tick(dt) : this.clock(this.time), gap = this.sim ? this.sim.paused : this.real && now - this._lastNow > PAUSE_MS;
    if (this.sim) B.clock.skew = this.sim.skew;
    // Contacts from before a pause, or from while the brain is paused, are never read; a pause asked for stays.
    if (B.paused) this._spend(); else if (gap) { B.pause(); B.resume(now); this._spend(); } else {
      // A sense moves its next due time on, and the contacts it read are spent.
      const due = B.next.sense;
      B.step(now);
      if (B.next.sense !== due) this._spend();
    }
    this._lastNow = now;
    this.act?.tick(dt);
    this._rest();
    this._breathe(dt);
    this.msBuf[this.msCount++ % STAT_WINDOW] = performance.now() - t0;
  }

  /* Up to the brain: travel effort, jets since the last tick, the goal's failed tactics, and any release answered. */
  _report(dt) {
    const B = this.brain, A = this.arms, P = this.pose.center, c = this._c;
    const speed = this._started ? Math.hypot(P[0] - c[0], P[2] - c[2]) / dt : 0;
    c[0] = P[0]; c[1] = P[1]; c[2] = P[2]; this._started = true;
    this.effort = follow(this.effort, effortOf(speed, this.knobs), dt, this.knobs.effortTau);
    let jets = 0, swims = 0;
    const last = this.jet?.last ?? null;
    if (last && last !== this._jetSeen) { this._jetSeen = last; if (last.kind === 'jet') { jets = 1; this.jets++; } else if (this.knobs.zoom && last.reason !== 'drop') swims = 1; }
    const g = B.goal?.phase === 'go' ? B.goal : null, rep = this._rep, C = this.act?.knobs.playFix ? this.act : null, M = this._marked;
    for (let a = 0; a < A.arms.length; a++) {
      const tr = A.track[a];
      this._reaching[a] = tr ? thingOf(tr).id : null;
      const r = A.reflexes?.state[a];
      this._recoiling[a] = !!r && r !== 'calm';
      M[a] = C && g && C.mine[a] === g.id && C.reqOn[a] ? thingOf(C.reqOn[a]).id : null;
    }
    this.failed = this.tally.update(A.records, g, this._reaching, this._recoiling, C ? M : null);
    rep.goal = g ? g.id : 0; rep.crawl = this.effort; rep.jets = jets; rep.swims = swims; rep.failed = g ? (this.act?.knobs.on ? this.act.failedFor(g.id) : this.failed) : 0;
    B.report(rep);
    const R = B.release;
    if (R && (!this.onRelease || this.onRelease(R))) { this._rel.goal = R.id; B.report(this._rel); }
  }

  /* Every arm's touches since the brain last sensed, gripped toys included: the brain samples contact at 4 Hz, a flickering
     touch slips between samples, and a grip can hold a toy its sucker side no longer lies against. */
  _contacts() {
    const A = this.arms, out = this._touching, N = A.touchN, G = A.gripPos;
    for (const o of A.tastes) {
      // A toy's middle lies its smallest half-size in from the felt surface; a snail is placed at the touch.
      const i = this.toyAt.get(o.thing), r = i !== undefined ? this._feltR[i] : this.snails?.get(o.thing) ? 0 : NaN, q = (o.arm * A.S + o.seg) * 3;
      this._touch(o.arm, o.thing, o.kind, o.taste, o.novelty, o.point[0] - N[q] * r, o.point[1] - N[q + 1] * r, o.point[2] - N[q + 2] * r);
    }
    for (let a = 0; a < A.arms.length; a++) {
      const ep = A.episodes[a];
      if (ep?.h) { const th = thingOf(ep.toy); this._touch(a, th.id, th.kind, ep.taste, undefined, G[a * 3], G[a * 3 + 1], G[a * 3 + 2]); }
    }
    out.length = 0;
    for (const m of this._acc) for (const c of m.values()) out.push(c);
    return out;
  }

  _touch(a, thing, kind, taste, novelty, fx, fy, fz) {
    const m = this._acc[a];
    let c = m.get(thing);
    if (!c) { c = this._free.pop() ?? {}; c.arm = a; c.thing = thing; c.novelty = novelty; m.set(thing, c); }
    c.kind = kind; c.taste = taste; c.fx = fx; c.fy = fy; c.fz = fz;
    if (novelty !== undefined) c.novelty = novelty;
  }

  _spend() {
    for (const m of this._acc) { for (const c of m.values()) this._free.push(c); m.clear(); }
  }

  /* Whether she is in her den (within denReach of it), and settled once her dig is done and she lies snug. */
  _places() {
    const B = this.brain, D = this.den, c = this.pose.center, k = this.knobs;
    const at = denCenter(this.site, D?.dens, k.denReach), dist = Math.hypot(c[0] - at[0], c[2] - at[1]);
    this._den.dist = dist;
    B.places(this._placesIn);
    B.visited(c);
    this.act?.visited(c);
    this.inDen = dist <= k.denReach;
    const settled = this.inDen && D?.state === 'snug', key = this.inDen ? (settled ? 'settled' : 'den') : 'open';
    if (key === this._at) return;
    this._at = key;
    B.at(this.inDen ? { kind: 'den', den: DEN, settled } : { kind: 'open' });
  }

  /* Each toy in front of an eye with no rock between, its `changed` measured from where she last touched it or her look
     last came to rest on it. */
  _see() {
    const B = this.brain, P = this.pose, k = this.knobs, eyes = P.eyeCenters(), ek = P.eyeKnobs, c = P.center, S = this.sight, list = this._list;
    this._sawAt = this.time;
    const now = this.time, att = this.attention, keep = k.keep, den = keep ? denCenter(this.site, this.den?.dens, k.denReach) : null;
    for (const o of this.arms.tastes) if (this.toyAt.has(o.thing)) S.noticed(o.thing);
    list.length = 0;
    for (let i = 0; i < this.toys.length; i++) {
      const toy = this.toys[i], v = this.view[i], q = toy.body.GetPosition(), p = this._p;
      p[0] = q.GetX(); p[1] = q.GetY(); p[2] = q.GetZ();
      const on = eyesOn(P.yaw, eyes, p, ek.eyeAhead, k.fov, this._eyes);
      let eye = -1;
      for (const e of on) if (!this._hidden(eyes[e], p)) { eye = e; break; }
      v.inView = on.length > 0; v.eye = eye; v.hidden = on.length > 0 && eye < 0;
      v.dist = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]);
      // At her den within keepR of its center on the floor, and away only past keepOut, so a nudge at the edge doesn't flicker.
      if (keep) this._home[i] = p[1] <= k.keepY && Math.hypot(p[0] - den[0], p[2] - den[1]) <= (this._home[i] ? k.keepOut : k.keepR);
      if (eye < 0) { S.update(v.id, p, now); continue; }
      const s = S.seen(v.id, p, now), o = this._sights[i];
      o.dist = v.dist; o.moving = s.moving; o.changed = s.changed; o.pos[0] = p[0]; o.pos[1] = p[1]; o.pos[2] = p[2];
      if (keep) { o.carryable = this._carryable[i]; o.atDen = this._home[i]; }
      list.push(o);
      // Only once her turn has run in, so a changed thing still turns her.
      if (att?.lookingAt(i)) S.noticed(v.id);
    }
    if (this.snails) this._seeSnails(eyes, c, list);
    B.see(list);
  }

  /* Snails in front of an eye with no rock between, as instinct food; they crawl too slowly to read as moving. */
  _seeSnails(eyes, c, list) {
    const P = this.pose, k = this.knobs, ek = P.eyeKnobs, p = this._p;
    for (const s of this.snails.list) {
      if (!s.entry) continue;
      const q = s.entry.body.GetPosition();
      p[0] = q.GetX(); p[1] = q.GetY(); p[2] = q.GetZ();
      let eye = -1;
      for (const e of eyesOn(P.yaw, eyes, p, ek.eyeAhead, k.fov, this._eyes)) if (!this._hidden(eyes[e], p)) { eye = e; break; }
      if (eye < 0) continue;
      let o = this._snailSights.get(s.id);
      if (!o) { o = { id: s.id, kind: 'snail', visible: true, dist: 0, moving: 0, changed: false, pos: [0, 0, 0] }; this._snailSights.set(s.id, o); }
      o.dist = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]); o.pos[0] = p[0]; o.pos[1] = p[1]; o.pos[2] = p[2];
      o.at = this.time;
      list.push(o);
    }
  }

  _hidden(e, p) {
    const f = this.rock;
    if (!f) return false;
    // A ray from inside rock reports only the next entry, so an eye pressed into it would see through.
    if (f.distance(e[0], e[1], e[2], this._hit.normal) <= 0) return true;
    const dx = p[0] - e[0], dy = p[1] - e[1], dz = p[2] - e[2], l = Math.hypot(dx, dy, dz);
    return l > 1e-6 && traceRock(f, e[0], e[1], e[2], dx / l, dy / l, dz / l, 0, l, this._hit) >= 0;
  }

  /* Her resting curl follows a rest goal in her den, written only on a change, so a curl commanded elsewhere stands. A
     click keeps her rest goal, so the curl lets go while its trip waits or runs. */
  _rest() {
    const L = this.loco, cmd = !!L?.goMode?.queued?.command || L?.desire?.source === 'click';
    const wish = this.inDen && restsIn(this.brain.goal, DEN) && !cmd;
    if (wish === this.restWish) return;
    this.restWish = wish;
    this.arms.resting = wish;
  }

  /* Digging is ungated while the curl was commanded elsewhere (the panel, a scenario). */
  _denGate() { return this.restWish ? this.inDen && restsIn(this.brain.goal, DEN) : true; }

  /* Curled or in half-sleep her breath falls to the resting rate whatever her mood, and quiet sleep slows it below that;
     a dream bout's follows her mood again. */
  _breathe(dt) {
    const m = this.mantle.knobs, k = this.knobs, B = this.brain, s = B.rest.state;
    const deep = k.breath && k.restBreath && B.rest.asleep;
    // The rate is the mantle's knob, so it goes back on waking unless something else has set it meanwhile.
    if (deep && this._rate === null) { this._rate = m.breathRate; m.breathRate = this._rate * k.sleepBreath; }
    else if (!deep && this._rate !== null) { if (m.breathRate === this._rate * k.sleepBreath) m.breathRate = this._rate; this._rate = null; }
    if (!k.breath) return;
    // Rest wins over her mood: on a rest goal or in any rest state she breathes at the resting rate.
    const b = B.breath(), tau = k.breathTau, still = k.restBreath && (s !== 'awake' || B.goal?.kind === 'rest');
    m.effort = Math.min(1, Math.max(0, follow(m.effort, still ? 0 : b.effort, dt, tau)));
    m.arousal = Math.min(1, Math.max(0, follow(m.arousal, still ? 0 : b.arousal, dt, tau)));
  }

  /* { id, toy, mode, reach, goal }, or null when the look names nothing she can point at; one object, rewritten each call. */
  lookTarget() {
    const B = this.brain, id = B.look, i = id === null ? -1 : this.toyAt.get(id) ?? -1;
    if (i < 0) return null;
    const L = this._look, g = B.goal?.phase === 'go' ? B.goal : null, th = B.know.things.get(id), target = g?.target === id;
    L.id = id; L.toy = i; L.goal = g?.id ?? 0;
    const M = this._modeIn;
    M.urgent = !!B.spot.urgent; M.target = target; M.looked = !!th?.looked; M.changed = !!th?.changed;
    L.mode = lookMode(M, this.knobs);
    const near = !!this.attention && this.view[i].dist <= this.attention.knobs.reachRange;
    // The coordinator's testing touch replaces this one while it runs.
    L.reach = !this.act?.knobs.on && target && near && this.knobs.reachFor.includes(g.kind) && this.reachedGoal !== g.id;
    return L;
  }

  reaching(look) { this.reachedGoal = look.goal; }

  /* Whether thing `id` was in front of an eye with no rock between at the last sighting. */
  sees(id) {
    const i = this.toyAt.get(id);
    if (i !== undefined) return this.view[i].eye >= 0;
    return this._snailSights.get(id)?.at === this._sawAt;
  }

  /* Whether toy `id` is one she could carry, and so lift. */
  carryable(id) { const i = this.toyAt.get(id); return i !== undefined && this._carryable[i]; }

  /* Toy `id`'s weight in water in N, 0 for anything else. */
  weightOf(id) { const i = this.toyAt.get(id); return i === undefined ? 0 : this.toys[i].water?.weightInWater ?? 0; }

  /* Whether toy `id` lies at her den, as her last sighting tick measured it. */
  denHas(id) { const i = this.toyAt.get(id); return i !== undefined && this._home[i]; }

  gone(id) {
    this.brain.gone(id); this.sight.forget(id); this._snailSights.delete(id);
    for (const m of this._acc) { const c = m.get(id); if (c) { m.delete(id); this._free.push(c); } }
  }

  stats() {
    const n = Math.min(this.msCount, STAT_WINDOW), s = Array.from(this.msBuf.subarray(0, n)).sort((a, b) => a - b);
    return { mean: n ? s.reduce((a, b) => a + b, 0) / n : 0, p99: n ? s[Math.min(n - 1, Math.floor(n * 0.99))] : 0, max: n ? s[n - 1] : 0, ticks: n };
  }

  describe() {
    const B = this.brain, g = B.goal, m = B.meters, n = Math.min(this.msCount, STAT_WINDOW);
    let ms = 0;
    for (let i = 0; i < n; i++) ms += this.msBuf[i] / n;
    const goal = g ? `${g.key}${g.phase === 'release' ? ' (letting go)' : ''} ${Math.round(B.t - g.since)} s` : 'none';
    const look = B.look ? `${B.look}${this.attention?.source === 'brain' ? (this.attention.glance ? ' glance' : ' attend') : ''}` : '–';
    return [
      `Brain    ${goal}   look ${look}   ${B.word.word}   ${B.rest.state}${this.failed ? `   failed ${this.failed}` : ''}`,
      `Meters   ${METERS.map((key) => `${SHORT[key]} ${m[key].toFixed(2).replace(/^0/, '')}`).join('  ')}   ${ms.toFixed(3)} ms`,
      ...(this.act ? [`Act      ${this.act.describe()}`] : []),
    ];
  }
}
