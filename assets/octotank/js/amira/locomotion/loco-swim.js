import { SWIM_KNOBS, flatLength } from './swim-route-core.js';
import { PARA_KNOBS, LAND_KNOBS } from './loco-para-core.js';
import { TRAVEL_KNOBS, priceTrip, reachable, lerp, clamp } from './loco-travel-core.js';
import { rayHit } from './loco-jet-core.js';
import { HOVER_KNOBS, holdSpeed } from './loco-hover-core.js';
import { createRng, deriveSeed } from '../../../../pond/js/rng.js';
import { TANK } from '../../config.js';
import { installPerch } from './loco-perch.js';
import { installTrip } from './loco-trip.js';
import { installPush } from './loco-push.js';
import { ensure, prebuild, _build, _measure, _name, clearances, route, _reuse, surfaceAt, _landable, optKey } from './loco-swim-route.js';
import { _course, _cut, _recheck, _pose, _pull, _liftAim, _stationDir, _expectT, _slow, _room, _aim, _touchdown, _landing, _facing, _live, _drift, _faceCount, _faceHolds } from './loco-swim-guide.js';
import { _drawRoute, installSwimControls } from '../../diag/swim-diag.js';

/* Her head-first swim to real places: a route through the rock from a clearance grid, flown as the Jet's guide with her
   weight held up and her body kept near level, ending over a perch she parachutes onto. ?swim=0 turns it off. */

const UPRIGHT = 0.7;

export const SWIM_FLOW_KNOBS = {
  cancelT: 1,             // s a swim cut short glides before locomotion has her back
  // Rock under her this far under the top's plane, or this far along it from the spot, is another surface: the trip missed.
  // Measured landings on the top sit 0–0.2 m over its plane and up to 0.46 m along it; those off a ledge, 0.15 m under or more.
  missDrop: 0.07,         // m
  missOff: 0.5,           // m
  fastRoute: true,        // routes on reused tables with grid-bounded traces, the grid built at load, and replans reused
  memoT: 2,               // s a route stays reusable for a replan from the same cell to the same place
  slopeFar: 0.4,          // m from rock past which the grid bound reads slope 1, its samples capped there
};

/* Mirrors the centroid Jet._body reads, for a swim planned before the Jet runs. */
export function massCentroid(m, out = [0, 0, 0]) {
  const P = m.positions, o = m.origin, w = m.vertexMass, n = m.shell.count;
  let M = 0, x = 0, y = 0, z = 0;
  for (let i = 0; i < n; i++) { M += w[i]; x += w[i] * P[i * 3]; y += w[i] * P[i * 3 + 1]; z += w[i] * P[i * 3 + 2]; }
  out[0] = x / M + o[0]; out[1] = y / M + o[1]; out[2] = z / M + o[2];
  return out;
}

export class Swim {
  constructor(loco, jet, { seed = 1 } = {}) {
    this.loco = loco;
    this.jet = jet;
    this.knobs = { ...SWIM_KNOBS, ...SWIM_FLOW_KNOBS, ...LAND_KNOBS, ...HOVER_KNOBS };
    this.para = { ...PARA_KNOBS };
    // A separate stream for perch picks: nothing draws from it while swims are off.
    this.rng = createRng(deriveSeed(seed, 6653));
    this.grid = null;
    this.perches = [];
    this.groups = [];
    this.body = null;
    this.buildMs = 0;
    this.trip = null;         // the swim in flight, which the guide reads every tick
    this.last = null;         // how the last swim went, for the panel and the probes
    this.pieces = null;       // the layout's pieces, when the page hands them over, to name the perches
    this.view = null;
    this.say = null;          // the page's status line, when it hands it over
    this.stats = { holds: 0, holdT: 0, letGos: 0 };
    this._c = [0, 0, 0]; this._sp = [0, 0, 0]; this._up = [0, 0, 0]; this._b3 = [1, 0, 0]; this._clr = {}; this._aimK = {};
    const self = this, k = this.knobs, pk = this.para;
    this.guide = {
      vector: true,
      yawFirst: true,
      knobs: k,
      course: (c, out) => this._course(c, out),
      cut: (c, v) => this._cut(c, v),
      slow: (c) => (this.trip?.hold ? holdSpeed(dist3(c, this.trip.hold.p), k) : this._slow(c)),
      room: (c) => this._room(c),
      pull: (out, c, v, d, dt) => this._pull(out, c, v, d, dt),
      liftAim: () => this._liftAim(),
      wakeDir: () => (this.trip?.hold ? this.trip.face : null),
      pose: (d, out) => this._pose(d, out),
      aim: (a, arm, out) => this._aim(arm, out),
      touchdown: (near) => this._touchdown(near),
      landed: (down, legacy) => (this._touched = this._landing() || this._facing() ? down : legacy),
      drift: (c, v, out) => this._drift(c, v, out),
      get maxT() { return self.trip?.maxT; },
      get dome() { return k.dome; },
      get upright() { return k.upright; },
      get ramp() { return k.ramp; },
      get landNear() { return true; },
      get holding() { return !!self.trip?.hold; },
      get landMax() { const T = self.trip; return T?.failed ? k.cancelT : T?.letGo ? Math.max(k.landMax, T.dropT) : k.landMax; },
      get paraSpeed() { return pk.paraSpeed; },
      get down() { return pk.paraDown; },
      // Down on a top, or let go from a hold, the arms sealed where she lands become her feet.
      get plant() { return (self._landing() && !!self._touched) || !!self.trip?.letGo; },
      // Onto a top she turns belly-down as she sinks; onto a face she meets it belly-first, as she arrived.
      get right() { return self.trip?.target.kind === 'face' && !self.trip.failed ? 0 : pk.right; },
      get supported() { return !!self.loco.pushMode?.supported; },
    };
    jet.listeners.add((what, j) => this._heard(what, j));
  }

  get on() { return !!this.knobs.on; }

  surfaceY() { return this.loco.arms.phys?.water?.knobs?.surfaceY ?? TANK.h; }

  ensure() { return ensure.call(this); }

  prebuild() { return prebuild.call(this); }

  _build() { return _build.call(this); }

  _measure() { return _measure.call(this); }

  _name(g) { return _name.call(this, g); }

  clearances() { return clearances.call(this); }

  /* A swim of len m's share of her oxygen debt, as priceTrip charges it. */
  breathFor(len) { const jk = this.jet.k; return (len * jk.swimDebt) / Math.max(1e-3, jk.jetMeters); }

  route(from, to, d = null, fresh = false) { return route.call(this, from, to, d, fresh); }

  _reuse(e, from, to, rev, opts) { return _reuse.call(this, e, from, to, rev, opts); }

  surfaceAt(p) { return surfaceAt.call(this, p); }

  /* Why she can't set off on a swim, or true; a launch off a perch never pushes, so its tilt is never excused. */
  ready(offPerch = false) {
    const L = this.loco, jet = this.jet, A = L.arms;
    if (!this.on) return 'swims off';
    if (jet.phase === 'thrust') return 'jetting';
    if (L.hold && jet.phase !== 'glide' && !L.holdBy) return 'held';
    if (L.flipped) return 'righting';
    if (A.lead) return 'arms busy';
    if (L.modes.get('squeeze')?.active) return 'squeezing';
    const pushes = !L.perching && !offPerch && L.pushMode?.allows();
    if (!(L.mantle.up(this._up)[1] > UPRIGHT) && !pushes) return 'not upright';
    return true;
  }

  speedAt(e) { const k = this.knobs; return lerp(k.speedCalm, k.speedRestless, clamp(e, 0, 1)); }

  /* The chooser's swim row for desire d at energy e (her speed from `pace`): priceTrip's `swim` input, with the plan to
     launch. Null while off. */
  offer(d, e, pace = e, rock = false) {
    if (!this.on || !this.ensure()) return null;
    const c = massCentroid(this.loco.mantle, this._c), target = this.surfaceAt(d.perch?.p ?? d.point), k = this.knobs;
    const y = target ? target.p[1] : d.point[1], high = Math.max(c[1], y) >= (this.loco.wander?.travel?.knobs ?? TRAVEL_KNOBS).swimRise;
    // One route: a trip off the floor, a hop that would meet rock, or a straight crawl that would.
    const trip = this.loco.tripMode, routed = !!trip?.on && (high || rock || trip.blockedTo(target));
    const ready = !target ? 'nothing to land on' : target.kind === 'face' && !k.faces ? 'a face' : this.ready(), r = (ready === true || routed) && (high || routed) && target ? this.route(c, target.a) : null;
    if (k.fastRoute && r && this.lower) this._offered = { d, r, to: target.a, t: this.loco.time, key: optKey({ ...this.clearances(), nearK: k.nearK, snapR: k.snapR, legTol: k.legTol }), rev: this._sandRev() };
    const plan = ready === true && r ? { target, route: r } : null;
    return {
      length: r ? r.length : null, speed: this.speedAt(pace), launch: k.launchT, settle: k.settleT, cost: this.jet.k.swimDebt,
      ready, lift: Math.max(c[1], y), start: c[1], drop: Math.max(0, c[1] - y - this.para.restH), perch: !!d.perch || (target?.kind === 'top' && target.p[1] >= k.minY),
      crawl: reachable(d.point, TANK, this.loco.wander?.travel?.knobs ?? TRAVEL_KNOBS), plan,
      ...(routed ? { routed: true, flatR: r ? flatLength(r.points) : null, share: trip.shareFor(r) } : {}),
    };
  }

  /* Flies plan { target, route } as a swim at `speed` m/s for desire d (or none); `station` holds her at the target.
     Returns true, or why not; a launch the perch defers and that is then refused goes to refused(why) instead. */
  start(plan, { speed = null, reason = 'swim', d = null, refused = null, offPerch = false, station = null } = {}) {
    const ready = this.ready(offPerch);
    if (ready !== true) return ready;
    if (!plan?.route || !plan.target) return 'no route';
    // Perched, she lets go of her anchors before she sets off, and the perch launches this once she has.
    const later = () => {
      if (d && this.loco.desire !== d) return;
      const r = this.start(plan, { speed, reason, d, offPerch: true, station });
      if (r !== true) refused?.(r);
    };
    if (this.loco.perchMode?.defer(later)) return true;
    const k = this.knobs, v = Number.isFinite(speed) && speed > 0 ? speed : k.speedCalm, was = this.trip;
    const R = plan.route, target = plan.target, P = this.loco.pushMode;
    // Off a face she pushes from the arms holding it, taken before the launch lets them go; a perch's feet never push,
    // even on its deferred launch.
    const holds = P?.on && !this.loco.perching && !offPerch ? P.prepare() : null;
    this._touched = false;
    this.trip = { target, points: R.points, idx: 1, off: [0, 0, 0], d, speed: v, maxT: this._expectT(R.points, v) * k.slack + k.launchT + (station ? this._holdT() : 0), replans: 0, ticks: 0, dir: station?.dir ? [...station.dir] : [0, 0, 0], bear: null, station, hold: null, face: [0, 0, 0] };
    const r = this.jet.start({ guide: this.guide, kind: 'swim', speed: v, urgency: 0, reason, stopAtWalls: false });
    if (r !== true) { this.trip = was; return r; }
    // The thrust axis's angle off her crown's plane as she sets off upright, so a level body aim keeps her belly-down.
    const ax = this.jet.axis, up = this.loco.mantle.up(this._up);
    this.trip.tilt = Math.asin(clamp(-(ax[0] * up[0] + ax[1] * up[1] + ax[2] * up[2]), -1, 1));
    // Sealed arms she launches with let go; an arm gripping a toy keeps it.
    P?.begin(holds);
    for (let a = 0; a < this.jet.owned.length; a++) if (this.jet.owned[a] && !P?.holding(a)) this.loco.arms.releaseSeals?.(a);
    this.last = { reason, kind: target.kind, target: target.p.map(r3), approach: target.a.map(r3), length: r3(R.length), minClear: r3(R.minClear), startLeg: r3(R.startLeg), replans: 0, cut: null, landed: null };
    this._drawRoute();
    return true;
  }

  /* A swim to point p, priced against the crawl as a click's or a key's trip is: true once she sets off, false when the
     trip isn't the swim's to price (the caller crawls), or why no way there reaches it, with no desire left behind. */
  ask(p, { urgency = 0.3, source = 'click' } = {}) {
    if (!this.on || !this.ensure()) return false;
    const L = this.loco, tk = L.wander?.travel?.knobs ?? TRAVEL_KNOBS, target = this.surfaceAt(p), jet = L.jetMode;
    if (!target || (target.kind === 'face' && !this.knobs.faces)) return false;
    const c = massCentroid(L.mantle, this._c);
    // The floor from the floor, and the glass low enough to climb, stay the crawl's, unless the straight way meets rock.
    const up = target.kind === 'top' ? target.p[1] >= this.knobs.minY : target.p[1] > tk.reachY;
    if (!up && !(c[1] >= tk.swimRise) && !L.tripMode?.blockedTo(target)) return false;
    // Mid-swim she turns for the new place when it has a route from where she is and her breath covers it.
    const T = this.trip;
    if (T && jet.phase === 'thrust' && jet.guide === this.guide) {
      const r = this.route(c, target.a);
      if (r && jet.debt.debt + this.breathFor(r.length) <= tk.breathLimit) {
        const d = L.want(p, { urgency, source });
        if (!d) return false;
        L.reachMode?.rerouted();
        Object.assign(T, { target, points: r.points, idx: 1, d, replans: 0, maxT: jet.t + this._expectT(r.points, T.speed) * this.knobs.slack + this.knobs.launchT, station: null, hold: null });
        L.pushMode?.end('redirect');
        this.last = { ...this.last, kind: target.kind, target: target.p.map(r3), approach: target.a.map(r3), length: r3(r.length), minClear: r3(r.minClear), replans: 0 };
        this._drawRoute();
        return true;
      }
      // A place neither a swim from here nor the crawl can reach leaves the swim she is on.
      if (!reachable(p, TANK, tk)) return r ? 'breath' : 'no route';
    }
    const d = L.want(p, { urgency, source });
    if (!d) return false;
    const tr = L.wander?.travel, e = tr?.active ? tr.energy.value : urgency, swim = this.offer(d, e, urgency);
    const flat = Math.hypot(p[0] - L.c[0], p[2] - L.c[2]);
    const price = priceTrip({ flat, rise: Math.max(0, p[1] - 0.05), energy: e, debt: jet.debt.debt, jet: 'asked to swim', swim }, { speedCalm: L.knobs.speedCalm, speedHurried: L.knobs.speedHurried, jetMeters: jet.k.jetMeters }, tk);
    const one = price.modes.one, best = one && price.best === 'one' ? (one.via === 'swim' ? 'swim' : 'crawl') : price.best;
    this.priced = { best, swim: price.modes.swim?.why ?? null, ...(one ? { one: one.via } : {}) };
    // A refused launch falls back to the crawl, as Travel's does; a place the crawl can't reach either is no trip, a face
    // included, though the chooser rules the crawl out only for perches.
    const crawls = price.modes.crawl.ok && swim.crawl !== false;
    const r = best === 'swim' ? this.start(swim.plan, { speed: swim.speed, reason: source, d, refused: () => { if (!crawls) L.stop('no way there'); } }) : null;
    if (r === true) return true;
    if (crawls) return true;
    L.stop('no way there');
    this.priced.best = null;
    return typeof r === 'string' ? r : price.modes.swim?.why ?? 'no way there';
  }

  /* Draws from the perch stream only while swims are on. */
  perchCoin() { const s = this.knobs.perchShare; return this.on && s > 0 && this.rng.next() < s; }

  /* A perch spot for Wander: a perch other than the one she is on, then a spot on it, both from the perch stream. */
  pickPerch(c) {
    if (!this.ensure()) return null;
    const near = (spots) => spots.some((s) => Math.hypot(s.p[0] - c[0], s.p[1] - c[1], s.p[2] - c[2]) < 0.15);
    const fit = this.loco.arms.knobs?.smallFix ? this._landable() : null;
    const G = [];
    for (const g of this.groups) {
      const spots = fit ? g.spots.filter((s) => fit.has(s)) : g.spots;
      if (spots.length && !near(spots)) G.push({ name: g.name, spots });
    }
    if (!G.length) return null;
    const g = G[Math.floor(this.rng.next() * G.length) % G.length], s = g.spots[Math.floor(this.rng.next() * g.spots.length) % g.spots.length];
    return { ...s, name: g.name };
  }

  _landable() { return _landable.call(this); }

  /* A hop's launch from her centroid toward floor spot p meets something in its first `run` m. */
  hopBlocked(p, run = 0.2) {
    if (!this.ensure()) return false;
    const c = massCentroid(this.loco.mantle, this._c), dx = p[0] - c[0], dz = p[2] - c[2], f = Math.hypot(dx, dz);
    if (!(f > 1e-6)) return false;
    const rise = this.para.climb, l = Math.hypot(dx / f, rise, dz / f);
    return rayHit(this.dist, c, [dx / f / l, rise / l, dz / f / l], run + 0.05) <= run;
  }

  _course(c, out) { return _course.call(this, c, out); }

  _cut(c, v) { return _cut.call(this, c, v); }

  _recheck(c) { return _recheck.call(this, c); }

  _pose(d, out) { return _pose.call(this, d, out); }

  _pull(out, c, v, d, dt) { return _pull.call(this, out, c, v, d, dt); }

  _liftAim() { return _liftAim.call(this); }

  get holding() { return !!this.trip?.hold && this.jet.phase === 'thrust'; }

  _holdT() { const k = this.knobs; return k.hoverBudget / Math.max(1e-3, k.hoverCost) + 1; }

  /* `then` at its end: 'resume' the route, or 'let go' into the parachute. */
  _hold(p, { look = null, then = 'let go', why = 'hover' } = {}) {
    const T = this.trip;
    T.hold = { p: [p[0], p[1], p[2]], look: look ? [look[0], look[1], look[2]] : null, then, why, t: 0, spent: 0, end: null };
    if (!(Math.hypot(T.face[0], T.face[2]) > 0.5)) { const f = Math.hypot(T.dir[0], T.dir[2]); T.face[0] = f > 1e-6 ? T.dir[0] / f : 1; T.face[1] = 0; T.face[2] = f > 1e-6 ? T.dir[2] / f : 0; }
    this.stats.holds++;
    if (this.last) this.last.holds = (this.last.holds ?? 0) + 1;
  }

  /* Returns why thrust ends, or null. */
  _holdTick(T) {
    const H = T.hold, k = this.knobs, dt = this.loco._dt > 0 ? this.loco._dt : 1 / 60;
    H.t += dt; H.spent += k.hoverCost * dt; this.stats.holdT += dt;
    this.jet.debt.owe(k.hoverCost * dt);
    const end = H.end ?? (H.spent >= k.hoverBudget ? 'winded' : null);
    if (!end) return null;
    if (H.then === 'resume' && end !== 'let go') { T.hold = null; T.maxT = this.jet.t + this._expectT(T.points.slice(T.idx - 1), T.speed) * k.slack + k.launchT; return null; }
    return 'let go';
  }

  /* Hold where she is on the swim under way, then carry on; true, or why not. */
  pause({ look = null, why = 'pause' } = {}) {
    const T = this.trip, J = this.jet, k = this.knobs;
    if (!this.on || !k.hover) return 'hovers off';
    if (!T || T.failed || T.hold || T.station || J.phase !== 'thrust' || J.guide !== this.guide) return 'not swimming';
    const c = J.c;
    if (!(this.space(c[0], c[1], c[2]) >= this.clearances().clear)) return 'no room';
    this._hold(c, { look, then: 'resume', why });
    T.maxT = Math.max(T.maxT, J.t + this._holdT() + k.launchT);
    return true;
  }

  /* 'let go' drops her into the parachute; any other `why` ends the hold as its `then` says. On the way to a station, any
     `why` lets go where she is. */
  release(why = 'done') {
    const T = this.trip;
    if (T?.hold) T.hold.end = why;
    else if (T?.station && this.jet.phase === 'thrust') T.station.end = why;
    else return false;
    return true;
  }

  /* Hold station at p until released or winded, then let go into the parachute; true once she sets off, or why not. */
  hover(p, { look = null, why = 'hover', d = null, speed = null, tag = null } = {}) {
    if (!this.on || !this.knobs.hover) return 'hovers off';
    if (!this.ensure()) return 'no world';
    if (!p || ![0, 1, 2].every((i) => Number.isFinite(+p[i]))) return 'no spot';
    const q = [+p[0], +p[1], +p[2]], c = massCentroid(this.loco.mantle, this._c);
    if (!(this.space(q[0], q[1], q[2]) >= this.clearances().clear)) return 'no room there';
    const r = this.route(c, q, null, true);
    if (!r) return 'no route';
    const target = { kind: 'station', p: q, n: [0, 1, 0], a: q };
    return this.start({ target, route: r }, { speed: speed ?? this.knobs.speedCalm, reason: why, d, station: { look, why, tag, dir: this._stationDir(c, q, look) } });
  }

  _stationDir(c, q, look) { return _stationDir.call(this, c, q, look); }

  _expectT(pts, v) { return _expectT.call(this, pts, v); }

  _slow(c) { return _slow.call(this, c); }

  _room(c) { return _room.call(this, c); }

  _aim(arm, out) { return _aim.call(this, arm, out); }

  _touchdown(near) { return _touchdown.call(this, near); }

  _landing() { return _landing.call(this); }

  _facing() { return _facing.call(this); }

  _live() { return _live.call(this); }

  _drift(c, v, out) { return _drift.call(this, c, v, out); }

  _faceCount(n, max) { return _faceCount.call(this, n, max); }

  _faceHolds(n) { return _faceHolds.call(this, n); }

  _heard(what, j) {
    const T = this.trip;
    if (!T) return;
    // A plain jet or a hop started over this swim's glide ends the swim unscored.
    if (j.guide !== this.guide) { if (what === 'start') { if (this.last) this.last.cut ??= 'superseded'; this.trip = null; } return; }
    // Her trailing arms hold onto nothing while she swims: a seal on the rock she threads past holds her back.
    if (what === 'thrust') { const A = this.loco.arms, P = this.loco.pushMode; for (let a = 0; a < j.owned.length; a++) if (j.owned[a] && A.anchorCount?.[a] > 0 && !P?.holding(a)) A.releaseSeals?.(a); }
    if (what === 'end') {
      if (this.last) this.last.cut = j.last.ended;
      // A hold she lets go of, or one that runs out of breath or time, ends in the parachute, not a failed trip.
      if (j.last.ended === 'let go' || (T.hold && (j.last.ended === 'spent' || j.last.ended === 'time'))) this._letGo(T, j.c);
      else if (j.last.ended !== 'coast') T.failed = j.last.ended;
    }
    if (what !== 'land') return;
    const L = this.loco, c = j.c, p = T.target.p, n = T.target.n;
    // A swim cut short to a place the crawl can't reach is no trip; one the crawl reaches is crawled the rest of the way.
    if (T.failed && T.d && L.desire === T.d && !reachable(T.d.point, TANK, L.wander?.travel?.knobs ?? TRAVEL_KNOBS)) L._finish(false, `swim ${T.failed}`);
    const rx = c[0] - p[0], ry = c[1] - p[1], rz = c[2] - p[2], rn = rx * n[0] + ry * n[1] + rz * n[2];
    let held = 0;
    // Down on a face, the arms sealed there become stations, so the climb takes her from where she landed.
    if (T.target.kind === 'face' && j.last.landed && !T.failed && L.canPlant) for (const [a, o] of this._faceHolds(n)) if (L.plantStation(a, o)) held++;
    if (this.last) Object.assign(this.last, { ...(T.letGo ? { letGo: true } : {}), landed: !!j.last.landed, failed: T.failed ?? null, off: r3(Math.hypot(rx - rn * n[0], ry - rn * n[1], rz - rn * n[2])), above: r3(rn), up: r3(L.mantle.up(this._up)[1]), held, glideT: j.last.glideT });
    if (L.knobs.go && T.d?.goPerch === T.target) {
      this.last.goPerch = true;
      if (L.goMode.trip?.d === T.d) {
        L.goMode.trip = null;
        if (L.desire === T.d && j.last.landed && !T.failed && L.perchMode?.arriveAt(T.target, c, this.knobs.missOff)) L._finish(true, null);
      }
    }
    this.trip = null;
  }

  _letGo(T, c) {
    const below = this._below(c);
    T.letGo = true; T.hold = null;
    T.drop = [c[0], below, c[2]];
    T.dropT = Math.max(0, c[1] - below - this.para.restH) / Math.max(1e-3, this.para.sinkV) + 2;
    this.stats.letGos++;
  }

  // The first rock or sand straight under c.
  _below(c) {
    const t = this.loco.arms.phys?.terrain, sand = t?.field?.sample ? t.field.sample(c[0], c[2]) : 0, n = this._sp;
    let y = c[1];
    for (let i = 0; i < 64 && y > sand; i++) { const r = this.surface(c[0], y, c[2], n); if (!(r > 0.005)) break; y -= r; }
    return Math.max(sand, Math.min(y, c[1]));
  }

  _drawRoute() { return _drawRoute.call(this); }

  label() {
    if (!this.on) return 'Swims: off';
    const L = this.last;
    return L?.landed != null ? `Swims: last landed ${(L.off * 100).toFixed(0)} cm off its ${L.kind}` : 'Swims';
  }

  get pushStats() { return this.loco.pushMode?.stats ?? null; }

  stats() { return { last: this.last, perches: this.perches.length, groups: this.groups.map((g) => ({ name: g.name, spots: g.spots.length })), buildMs: +this.buildMs.toFixed(1) }; }
}

const r3 = (v) => +(+v).toFixed(3);
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/* Install beside the Jet: loco.swimMode, loco.swim(p, opts), and the panel's controls. */
export function installSwim(loco, jet, { seed = 1 } = {}) {
  const swim = new Swim(loco, jet, { seed });
  loco.swimMode = swim;
  installPerch(loco, jet, swim);
  installTrip(loco, swim);
  installPush(loco, swim);
  loco.swim = (p, o) => swim.ask(p, o);
  installSwimControls(loco, swim, massCentroid);
  return swim;
}
