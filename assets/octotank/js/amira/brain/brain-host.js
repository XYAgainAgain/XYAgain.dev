import { Brain } from './brain-core.js';
import { METERS } from './brain-tuning-core.js';
import { HOST_KNOBS, eveningEpoch, SimClock, eyesOn, SightMemory, effortOf, follow, restsIn, denCenter, lookMode, FailTally } from './brain-host-core.js';
import { thingOf } from '../arms/sucker-core.js';
import { extent } from '../locomotion/loco-carry-core.js';
import { traceRock, hitRecord } from '../../tank/rock-ray.js';
import { BrainAct } from './brain-act.js';
import { LEGIBLE_OFF } from './brain-act-core.js';
import { Shade } from './brain-shade.js';
import { Frights } from './brain-frights.js';

/* Local Brain host: feeds senses before attention ticks and drives looks, den, breath, and BrainAct. */

const STAT_WINDOW = 1800;
const DEN = 'den';
const SHORT = { fullness: 'full', stimulation: 'stim', comfort: 'comf', energy: 'ener', fun: 'fun', expression: 'expr' };

export class BrainHost {
  constructor({ arms, attention, pose, mantle, loco = null, den = null, jet = null, toys = [], rock = null, light = null, layout = null, site }, { seed = 1, epoch = eveningEpoch(seed), knobs = {} } = {}) {
    Object.assign(this, { arms, attention, pose, mantle, loco, den, jet, toys, rock });
    this.knobs = { ...HOST_KNOBS, ...knobs };
    this.sim = new SimClock(epoch);
    this.epoch = epoch;
    if (!this.knobs.legible) { this.knobs.restBreath = false; this.knobs.zoom = false; this.knobs.feel = false; }
    // Zoom goals require the coordinator to fly them.
    if (!this.knobs.act || !loco) this.knobs.zoom = false;
    this.time = 0;
    this.brain = new Brain({ now: epoch, seed, tab: 'local', evidence: this.knobs.keep, zoom: this.knobs.zoom,
      start: this.knobs.legible ? { fun: this.knobs.startFun } : null });
    this.brain.keepCommit = true;
    this.brain.organicRetry = this.knobs.legible;
    this.sight = new SightMemory(this.knobs);
    this.tally = new FailTally(arms.arms.length);
    this.site = [site[0], site[2]];
    this.toyAt = new Map(toys.map((t, i) => [thingOf(t).id, i]));
    this.view = toys.map((t) => ({ id: thingOf(t).id, inView: false, eye: -1, hidden: false, dist: 0 }));
    this._sights = toys.map((t) => ({ id: thingOf(t).id, kind: thingOf(t).kind, visible: true, dist: 0, moving: 0, changed: false, pos: [0, 0, 0] }));
    this._carryable = toys.map((t) => { const w = t.water?.weightInWater ?? 0; return extent(t.kind, t.size) <= this.knobs.carrySize && w > 0 && w < this.knobs.carryMax; });
    this._home = toys.map(() => false);
    this._feltR = toys.map((t) => (t.kind === 'sphere' ? t.size[0] : t.kind === 'box' ? Math.min(...t.size) : t.size[1]));
    this.ticks = 0;
    this.effort = 0;
    this.inDen = false;
    this.failed = 0;
    this.jets = 0;
    this.restWish = false;
    this._rate = null;
    this.reachedGoal = 0;
    // The coordinator's release callback returns true once the body lets go; absent callback means immediate acknowledgment.
    this.onRelease = null;
    this._gen = 0; this._armsRef = arms;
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
    const hollow = layout?.pieces.find((p) => p.name === 'Den hollow')?.bounds ?? null;
    this.shade = light && rock ? new Shade(this, light, { hollow, seed }) : null;
    this.frights = this.shade ? new Frights(this) : null;
    this.brain.frights = !!this.shade;
  }

  attachSnails(snails) {
    if (!snails) return;
    this.snails = snails;
    snails.onGone.add((id) => this.gone(id));
    this.act?.attachSnails(snails);
  }

  attachJulia(julia) { this.julia = julia; }

  get goal() { return this.brain.goal; }
  get meters() { return this.brain.meters; }
  /* 0–1 brightness at her eyes, -1 when she can't tell. */
  get lit() { return this.shade?.lit ?? -1; }
  get lying() { const j = this.act?.job; return !!j?.lying && j.kind === 'shelter' && this.brain.goal?.id === j.id; }

  tick(dt) {
    if (!(dt > 0)) return;
    const t0 = performance.now(), B = this.brain, A = this.arms, k = this.knobs;
    this.time += dt;
    this.ticks++;
    this._report(dt);
    this.frights?.tick(B.paused || this.awayEpoch !== undefined);
    this._sightIn -= dt;
    if (this._sightIn <= 1e-9) { this._sightIn += k.sightEvery; this.shade?.look(); this._places(); this._see(); }
    if (A !== this._armsRef) { this._armsRef = A; this._gen++; }
    B.touch(A.tasteLog, this._contacts(), this._gen);
    const gap = this.awayEpoch !== undefined;
    if (gap) { this.sim.away(this.awayEpoch); this.awayEpoch = undefined; }
    const now = gap ? this.sim.ms : this.sim.tick();
    // Pause discards contacts from before and during the pause.
    if (B.paused) this._spend(); else if (gap) { B.pause(); B.resume(now); this._spend(); } else {
      const due = B.next.sense;
      B.step(now);
      if (B.next.sense !== due) this._spend();
    }
    this.act?.tick(dt);
    this._rest();
    this._breathe(dt);
    this.msBuf[this.msCount++ % STAT_WINDOW] = performance.now() - t0;
  }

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

  /* Accumulates touches and active grips between 4 Hz sensory ticks. */
  _contacts() {
    const A = this.arms, out = this._touching, N = A.touchN, G = A.gripPos;
    for (const o of A.tastes) {
      // Offset toy center inward by min half-size; snails use contact point.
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

  _places() {
    const B = this.brain, D = this.den, c = this.pose.center, k = this.knobs;
    const at = denCenter(this.site, D?.dens, k.denReach), dist = Math.hypot(c[0] - at[0], c[2] - at[1]);
    this._den.dist = dist;
    if (this.shade) { this._placesIn.shelter = this.shade.shelter(); this._placesIn.nooks = this.shade.feelable(); }
    B.places(this._placesIn);
    B.visited(c);
    this.act?.visited(c);
    this.inDen = dist <= k.denReach;
    const shady = !this.inDen && !!this.shade?.dim, settled = this.inDen ? D?.state === 'snug' : shady && this.lying;
    const key = this.inDen ? (settled ? 'settled' : 'den') : shady ? (settled ? 'dozing' : 'shade') : 'open';
    if (key === this._at) return;
    this._at = key;
    B.at(this.inDen ? { kind: 'den', den: DEN, settled } : shady ? { kind: 'shelter', settled } : { kind: 'open' });
  }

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
      // Hysteresis between keepR and keepOut.
      if (keep) this._home[i] = p[1] <= k.keepY && Math.hypot(p[0] - den[0], p[2] - den[1]) <= (this._home[i] ? k.keepOut : k.keepR);
      if (eye < 0) { S.update(v.id, p, now); continue; }
      const s = S.seen(v.id, p, now), o = this._sights[i];
      o.dist = v.dist; o.moving = s.moving; o.changed = s.changed; o.pos[0] = p[0]; o.pos[1] = p[1]; o.pos[2] = p[2];
      if (keep) { o.carryable = this._carryable[i]; o.atDen = this._home[i]; }
      list.push(o);
      // Wait until attention settles on item before resetting changed ref.
      if (att?.lookingAt(i)) S.noticed(v.id);
    }
    if (this.snails) this._seeSnails(eyes, c, list);
    if (this.julia) this._seeJulia(eyes, c);
    B.see(list);
  }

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

  // A visit starts with Julia in view and settled, then lasts through a swim or a rock between them.
  _seeJulia(eyes, c) {
    const J = this.julia, p = J.p, dist = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]), mode = J.mind.mode, k = this.knobs, visiting = this.brain.goal?.key === 'company:julia';
    const seen = eyesOn(this.pose.yaw, eyes, p, this.pose.eyeKnobs.eyeAhead, this.knobs.fov, this._eyes).some((e) => !this._hidden(eyes[e], p));
    this._juliaAt = seen ? this.time : this._juliaAt ?? -Infinity;
    this.brain.company({ julia: { within: mode !== 'flee' && mode !== 'freeze' && (visiting ? dist < k.juliaLeave : mode === 'hold' && this.time - this._juliaAt < 3 && dist < k.juliaReach), dist } });
  }

  _hidden(e, p) {
    const f = this.rock;
    if (!f) return false;
    // An eye inside rock would see through it because the ray reports only the next entry.
    if (f.distance(e[0], e[1], e[2], this._hit.normal) <= 0) return true;
    const dx = p[0] - e[0], dy = p[1] - e[1], dz = p[2] - e[2], l = Math.hypot(dx, dy, dz);
    return l > 1e-6 && traceRock(f, e[0], e[1], e[2], dx / l, dy / l, dz / l, 0, l, this._hit) >= 0;
  }

  /* Writes arms.resting only on changes so external curl commands persist. */
  _rest() {
    const L = this.loco, cmd = !!L?.goMode?.queued?.command || L?.desire?.source === 'click';
    const wish = ((this.inDen && restsIn(this.brain.goal, DEN)) || this.lying) && !cmd;
    if (wish === this.restWish) return;
    this.restWish = wish;
    this.arms.resting = wish;
  }

  _denGate() { return this.restWish ? this.inDen && restsIn(this.brain.goal, DEN) : true; }

  _breathe(dt) {
    const m = this.mantle.knobs, k = this.knobs, B = this.brain, s = B.rest.state;
    const deep = k.breath && k.restBreath && B.rest.asleep;
    // Restore breathRate unless modified externally.
    if (deep && this._rate === null) { this._rate = m.breathRate; m.breathRate = this._rate * k.sleepBreath; }
    else if (!deep && this._rate !== null) { if (m.breathRate === this._rate * k.sleepBreath) m.breathRate = this._rate; this._rate = null; }
    if (!k.breath) return;
    const b = B.breath(), tau = k.breathTau, still = k.restBreath && (s !== 'awake' || B.goal?.kind === 'rest');
    m.effort = Math.min(1, Math.max(0, follow(m.effort, still ? 0 : b.effort, dt, tau)));
    m.arousal = Math.min(1, Math.max(0, follow(m.arousal, still ? 0 : b.arousal, dt, tau)));
  }

  /* { id, toy, mode, reach, goal } | null; reuses one object across calls. */
  lookTarget() {
    const B = this.brain, id = B.look, i = id === null ? -1 : this.toyAt.get(id) ?? -1;
    if (i < 0) return null;
    const L = this._look, g = B.goal?.phase === 'go' ? B.goal : null, th = B.know.things.get(id), target = g?.target === id;
    L.id = id; L.toy = i; L.goal = g?.id ?? 0;
    const M = this._modeIn;
    M.urgent = !!B.spot.urgent; M.target = target; M.looked = !!th?.looked; M.changed = !!th?.changed;
    L.mode = lookMode(M, this.knobs);
    const near = !!this.attention && this.view[i].dist <= this.attention.knobs.reachRange;
    L.reach = !this.act?.knobs.on && target && near && this.knobs.reachFor.includes(g.kind) && this.reachedGoal !== g.id;
    return L;
  }

  reaching(look) { this.reachedGoal = look.goal; }

  sees(id) {
    const i = this.toyAt.get(id);
    if (i !== undefined) return this.view[i].eye >= 0;
    if (id === 'julia') return !!this.julia && this._juliaAt === this._sawAt;
    return this._snailSights.get(id)?.at === this._sawAt;
  }

  carryable(id) { const i = this.toyAt.get(id); return i !== undefined && this._carryable[i]; }

  /* Weight in water (N), 0 if not a toy. */
  weightOf(id) { const i = this.toyAt.get(id); return i === undefined ? 0 : this.toys[i].water?.weightInWater ?? 0; }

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
      `Brain    ${goal}   look ${look}   ${B.word.word}   ${B.rest.state}${this.shade ? `   light ${this.lit.toFixed(2).replace(/^0/, '')}` : ''}${this.failed ? `   failed ${this.failed}` : ''}`,
      `Meters   ${METERS.map((key) => `${SHORT[key]} ${m[key].toFixed(2).replace(/^0/, '')}`).join('  ')}   ${ms.toFixed(3)} ms`,
      ...(this.act ? [`Act      ${this.act.describe()}`] : []),
    ];
  }
}
