import { SWIM_KNOBS, LB_STEP, sandSegmentMin, buildGrid, route, routeFast, gridFloor, withSlope, snapLegOK, segmentClearanceLB, tiltNeed, perchCandidates, perchesFrom, findPerches, bodyGirth, levelPose, nextWaypoint, pursuit, pathLeft, perchAim, segmentClearance, surfaceKind, perchGroups, flatLength } from './swim-route-core.js';
import { PARA_KNOBS, LAND_KNOBS, landAim } from './loco-para-core.js';
import { TRAVEL_KNOBS, priceTrip, reachable, lerp, clamp } from './loco-travel-core.js';
import { rayHit } from './loco-jet-core.js';
import { HOVER_KNOBS, holdSpeed } from './loco-hover-core.js';
import { createRng, deriveSeed } from '../../../../pond/js/rng.js';
import { TANK } from '../../config.js';
import { section } from '../../diag/panel.js';
import { bodyReach } from '../../tank/rock-clear.js';
import { installPerch } from './loco-perch.js';
import { installTrip } from './loco-trip.js';
import { installPush } from './loco-push.js';

/* Her head-first swim to real places: a route through the rock from a clearance grid, flown as the Jet's guide with her
   weight held up and her body kept near level, ending over a perch she parachutes onto. ?swim=0 turns it off. */

const UPRIGHT = 0.7, FACE_COS = 0.7, UP = [0, 1, 0];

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

  /* The grid, her body's sizes, and the perches, built on first use (the grid at load under fastRoute). False without a
     world to swim through. */
  ensure() {
    // Under fastRoute a moved waterline rebuilds the grid, the perches, and every cached route.
    if (this.grid && this.knobs.fastRoute && this._top !== this.surfaceY()) { this.grid = this.body = this.lower = this._offered = this._lands = this._cands = null; this._memo = []; }
    if (this.body) return true;
    if (!this.grid && !this._build()) return false;
    this._measure();
    return true;
  }

  /* The grid build at load, before any command can pay for it. */
  prebuild() {
    if (this.on && this.knobs.fastRoute && !this.grid) this._build();
  }

  _build() {
    const A = this.loco.arms, sdf = A.sdf, k = this.knobs;
    if (!sdf) return false;
    const t0 = performance.now(), top = this._top = this.surfaceY();
    // The arms narrow the world to one chain at a time, so every probe here widens it first.
    const dist = (x, y, z, o = this._sp) => { sdf.unfocus?.(); return sdf.distance(x, y, z, o); };
    this.dist = dist;
    this.space = (x, y, z, o = this._sp) => Math.min(dist(x, y, z, o), top - y);
    const rock = A.phys?.rockwork?.field;
    this.surface = rock ? (x, y, z, o = this._sp) => rock.distance(x, y, z, o) : dist;
    const g = this.grid = buildGrid(dist, { lo: [-TANK.w / 2, 0, -TANK.d / 2], hi: [TANK.w / 2, top, TANK.d / 2], cell: k.cell, ceilY: top });
    if (k.fastRoute) {
      if (rock) withSlope(g, rock.slopeBlocks(g.lo, g.cell, g.nx, g.ny, g.nz, k.slopeFar), k.slopeFar);
      // The sand can rise after the build, so its live reading joins the grid's bound wherever that bound would do.
      const sand = A.phys?.terrain, sn = [0, 0, 0];
      const hf = sand && { heights: sand.heights, n: sand.resolution, width: sand.field.width, depth: sand.field.depth };
      this._sand = sand ? (a, b, rise) => sandSegmentMin(hf, a, b, rise) : null;
      this._sandRev = () => sand?.version ?? 0;
      this.lower = (x, y, z, n = -Infinity) => { const b = gridFloor(g, x, y, z); return sand && b - n >= LB_STEP ? Math.min(b, sand.distance(x, y, z, sn)) : b; };
      this._cands = perchCandidates(g, this.surface, this.space, k);
      this._memo = [];
      // A throwaway route between the roomiest cells of each half, so a command never runs the search on cold code.
      const best = (side) => { let id = -1; for (let i = 0; i < g.D.length; i++) if ((i % g.nx < g.nx / 2) === side && (id < 0 || g.D[i] > g.D[id])) id = i; return id; };
      const a = best(true), b = best(false), c = (id) => [g.lo[0] + (id % g.nx + 0.5) * g.cell, g.lo[1] + (((id / g.nx) | 0) % g.ny + 0.5) * g.cell, g.lo[2] + (((id / (g.nx * g.ny)) | 0) + 0.5) * g.cell];
      routeFast(g, this.space, this.lower, c(a), c(b), { clear: 0.08, tall: 0.16, wide: 0.13, pitch: k.pitchMax, nearK: k.nearK, snapR: k.snapR, legTol: k.legTol, moving: this._sand });
    }
    this.buildMs = performance.now() - t0;
    return true;
  }

  // The pose half: her girth and reach as she stands at first use, and the perches they fit.
  _measure() {
    const m = this.loco.mantle, k = this.knobs, t0 = performance.now();
    this.body = { reach: bodyReach(m), ...bodyGirth(m.shell.positions) };
    this.perches = this._cands ? perchesFrom(this._cands, this.surface, this.space, this.body.reach, k, this.lower) : findPerches(this.grid, this.surface, this.space, this.body.reach, k);
    this.groups = perchGroups(this.perches.filter((p) => p.kind === 'top'), k.cell * 2);
    this.groups.forEach((g, i) => { g.name = this._name(g) ?? `perch ${i + 1}`; });
    this.buildMs += performance.now() - t0;
  }

  // The smallest perch piece of the layout holding most of the group's spots.
  _name(g) {
    if (!this.pieces) return null;
    let best = null, vol = Infinity;
    for (const pc of this.pieces) {
      if (!pc.roles?.includes('perch') || !pc.bounds) continue;
      const B = pc.bounds, pad = 0.03, inB = (p) => p[0] >= B.x[0] - pad && p[0] <= B.x[1] + pad && p[1] >= B.y[0] - pad && p[1] <= B.y[1] + pad && p[2] >= B.z[0] - pad && p[2] <= B.z[1] + pad;
      const v = (B.x[1] - B.x[0]) * (B.y[1] - B.y[0]) * (B.z[1] - B.z[0]);
      if (g.spots.filter((s) => inB(s.p)).length * 2 > g.spots.length && v < vol) { vol = v; best = pc.name; }
    }
    return best;
  }

  clearances() {
    const b = this.body, k = this.knobs, o = this._clr;
    o.clear = b.girth + k.margin; o.tall = b.half + k.margin; o.wide = b.reach + k.wide; o.pitch = k.pitchMax;
    return o;
  }

  /* A swim of len m's share of her oxygen debt, as priceTrip charges it. */
  breathFor(len) { const jk = this.jet.k; return (len * jk.swimDebt) / Math.max(1e-3, jk.jetMeters); }

  /* A route from `from` to `to`. Under fastRoute and unless `fresh` (a retry after a failure), desire d's route from this
     tick's offer, or a recent one from the same cell, comes back re-certified from `from` instead of a new search. */
  route(from, to, d = null, fresh = false) {
    if (!this.ensure()) return null;
    const k = this.knobs, opts = { ...this.clearances(), nearK: k.nearK, snapR: k.snapR, legTol: k.legTol };
    if (!k.fastRoute || !this.lower) return route(this.grid, this.space, from, to, opts);
    opts.moving = this._sand;
    const L = this.loco, now = L.time, o = this._offered, dt = L._dt > 0 ? L._dt : 1 / 60, key = optKey(opts), rev = this._sandRev();
    const g = this.grid, cell = gridCell(g, from), moved = L.mantle.moved;
    if (!fresh) {
      if (d && o?.d === d && o.r && o.key === key && now - o.t <= dt * 1.5 && same(o.to, to)) { const r = this._reuse(o, from, to, rev, opts); if (r) return r; }
      for (const e of this._memo) {
        if (e.key !== key || e.cell !== cell || e.moved !== moved || now - e.t > k.memoT || !same(e.to, to)) continue;
        // A failure stands only for the start and the sand it was found with.
        if (!e.r) { if (same(e.from, from) && e.rev === rev) return null; continue; }
        const r = this._reuse(e, from, to, rev, opts);
        if (r) return r;
      }
    }
    const r = routeFast(g, this.space, this.lower, from, to, opts);
    this._memo.unshift({ key, cell, from: [from[0], from[1], from[2]], to: [to[0], to[1], to[2]], moved, t: now, rev, r });
    if (this._memo.length > 4) this._memo.length = 4;
    return r;
  }

  /* Reused route e.r from `from`, or null: its first cell one the start snap would offer from there, its leg certified, and
     with the sand moved since, every leg again at the need it was certified at. */
  _reuse(e, from, to, rev, opts) {
    const P = e.r.points, n = P.length;
    if (!snapLegOK(this.space, this.lower, from, P[1], opts, this.grid)) return null;
    if (e.rev !== rev) {
      for (let i = 2; i < n - 1; i++) {
        const a = P[i - 1], b = P[i], m = Math.max(tiltNeed(b[0] - a[0], b[1] - a[1], b[2] - a[2], opts.clear, opts.tall, opts.pitch), e.r.legNeed?.[i] || 0);
        if (!(segmentClearanceLB(this.space, this.lower, a, b, m) >= m) || (this._sand && !(this._sand(a, b) >= m))) return null;
      }
      if (!snapLegOK(this.space, this.lower, to, P[n - 2], opts, this.grid)) return null;
      e.rev = rev;
    }
    return reStart(e.r, from);
  }

  /* What she lands on at or near p: { p on the surface, n, a her approach, kind 'top' or 'face' }, or null. */
  surfaceAt(p) {
    if (!this.ensure() || !p || ![0, 1, 2].every((i) => Number.isFinite(+p[i]))) return null;
    const n = [0, 0, 0], d = this.dist(+p[0], +p[1], +p[2], n), l = Math.hypot(n[0], n[1], n[2]);
    if (!Number.isFinite(d) || !(l > 1e-6)) return null;
    const u = [n[0] / l, n[1] / l, n[2] / l], kind = surfaceKind(u, this.knobs);
    if (!kind) return null;
    const s = [+p[0] - u[0] * d, +p[1] - u[1] * d, +p[2] - u[2] * d], r = this.body.reach;
    return { p: s, n: u, a: [s[0] + u[0] * r, s[1] + u[1] * r, s[2] + u[2] * r], kind };
  }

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

  /* The perch spots ask() can land on. findPerches reads a spot's normal up to a cell off the rock and surfaceAt reads it
     on the rock, so a top near maxTilt can pass one and fail the other. */
  _landable() {
    if (this._lands) return this._lands;
    this._lands = new Set();
    for (const g of this.groups) for (const s of g.spots) {
      const t = this.surfaceAt(s.p);
      if (t?.kind === 'top' && t.p[1] >= this.knobs.minY) this._lands.add(s);
    }
    return this._lands;
  }

  /* A hop's launch from her centroid toward floor spot p meets something in its first `run` m. */
  hopBlocked(p, run = 0.2) {
    if (!this.ensure()) return false;
    const c = massCentroid(this.loco.mantle, this._c), dx = p[0] - c[0], dz = p[2] - c[2], f = Math.hypot(dx, dz);
    if (!(f > 1e-6)) return false;
    const rise = this.para.climb, l = Math.hypot(dx / f, rise, dz / f);
    return rayHit(this.dist, c, [dx / f / l, rise / l, dz / f / l], run + 0.05) <= run;
  }

  _course(c, out) {
    const T = this.trip;
    if (!T) return NaN;
    if (T.hold) {
      // On the spot the last course stands: a squeeze never pushes along a vanishing line.
      const H = T.hold, dx = H.p[0] - c[0], dy = H.p[1] - c[1], dz = H.p[2] - c[2], l = Math.hypot(dx, dy, dz);
      if (l > 1e-3) { T.dir[0] = dx / l; T.dir[1] = dy / l; T.dir[2] = dz / l; }
      T.off[0] = 0; T.off[1] = 0; T.off[2] = 0;
      out[0] = T.dir[0]; out[1] = T.dir[1]; out[2] = T.dir[2];
      return l;
    }
    T.idx = nextWaypoint(T.points, T.idx, c, this.knobs.wpR);
    const w = pursuit(T.points, T.idx, c, this.knobs.look, this._w ??= [0, 0, 0], T.off), dx = w[0] - c[0], dy = w[1] - c[1], dz = w[2] - c[2], l = Math.hypot(dx, dy, dz);
    if (l > 1e-6) { T.dir[0] = dx / l; T.dir[1] = dy / l; T.dir[2] = dz / l; }
    out[0] = T.dir[0]; out[1] = T.dir[1]; out[2] = T.dir[2];
    return pathLeft(T.points, T.idx, c);
  }

  /* Why thrust ends: she will coast onto the approach, her trip was dropped, or the way is blocked past replanning. */
  _cut(c, v) {
    const T = this.trip, k = this.knobs;
    if (!T) return 'no trip';
    if (T.d && this.loco.desire !== T.d) return 'dropped';
    if (T.hold) return this._holdTick(T);
    if (T.station?.end) return 'let go';
    // Every sixth tick her line to the next waypoint, the approach included, keeps blockR off the rock (or her clearance
    // if less), and again on the tick she commits to the coast, so a knock off the last leg can't coast her into a ledge.
    const checked = T.ticks++ % 6 === 0;
    if (checked) { const why = this._recheck(c); if (why) return why; }
    const P = T.points, last = P.length - 1;
    if (T.idx === last) {
      const w = P[last], left = Math.hypot(w[0] - c[0], w[1] - c[1], w[2] - c[2]);
      if (T.station) { if (left <= k.holdSlow) this._hold(T.target.p, { look: T.station.look, why: T.station.why }); return null; }
      const along = left > 1e-6 ? (v[0] * (w[0] - c[0]) + v[1] * (w[1] - c[1]) + v[2] * (w[2] - c[2])) / left : 0, E = this.jet.engine;
      // A lifting swim's squeeze finishes its travel into the glide, so she coasts that much farther.
      const ahead = E.lift ? Math.max(0, along) + E.travelLeft() : Math.max(0, along);
      if (left - k.cutSlack <= ahead / Math.max(1e-3, this.loco.mantle.knobs.damping)) {
        if (checked) return 'coast';
        const P0 = T.points, why = this._recheck(c);
        return why ?? (T.points === P0 ? 'coast' : null);
      }
    }
    return null;
  }

  /* 'blocked' when her line to the next waypoint has lost its clearance past replanning; a replan swaps the route in. */
  _recheck(c) {
    const T = this.trip, k = this.knobs, need = Math.min(k.blockR, this.space(c[0], c[1], c[2]) - k.legTol);
    if (!(segmentClearance(this.space, c, T.points[T.idx], need) < need)) return null;
    const r = T.replans < k.replans ? this.route(c, T.target.a, null, true) : null;
    if (!r) return 'blocked';
    T.points = r.points; T.idx = 1; T.replans++;
    if (this.last) this.last.replans = T.replans;
    // As a redirect does: a live push ends and this tick's thrust takes the new course (?pushoff=0 leaves it to the next tick).
    this.loco.reachMode?.rerouted();
    const P = this.loco.pushMode;
    if (P?.run) { P.end('replan'); this._course(c, this.jet._d); }
    this._drawRoute();
    return null;
  }

  _pose(d, out) {
    const T = this.trip, f = Math.hypot(d[0], d[2]);
    if (T?.hold) {
      const L = T.hold.look, c = this.jet.c, fx = L ? L[0] - c[0] : T.face[0], fz = L ? L[2] - c[2] : T.face[2], l = Math.hypot(fx, fz);
      if (l > 1e-6) { T.face[0] = fx / l; T.face[1] = 0; T.face[2] = fz / l; }
      return levelPose(T.face, this.knobs.pitchMax, out, null, 0.25, T.tilt ?? 0);
    }
    if (T && f >= 0.25) { T.bear ??= [0, 0]; T.bear[0] = d[0] / f; T.bear[1] = d[2] / f; }
    return levelPose(d, this.knobs.pitchMax, out, T?.bear ?? null, 0.25, T?.tilt ?? 0);
  }

  /* m/s² on top of the speed hold: the spring back onto the route from her offset across it, and her speed shortfall's
     leaky integral along course d, which outlasts a steady drag (an arm on the rock, a toy) the hold alone stalls under. */
  _pull(out, c, v, d, dt) {
    const T = this.trip, k = this.knobs;
    out[0] = 0; out[1] = 0; out[2] = 0;
    if (!T) return out;
    // Pulsing, each squeeze makes up her shortfall from her speed as it begins, so only the spring is left here.
    if (this.jet.pulsing) {
      T.push = 0;
      for (let i = 0; i < 3; i++) out[i] = -k.trackK * T.off[i];
      return out;
    }
    const along = v[0] * d[0] + v[1] * d[1] + v[2] * d[2];
    T.push = clamp((T.push ?? 0) + ((T.speed * this.guide.slow(c) - along) - (T.push ?? 0) / k.pushT) * dt, 0, k.accelMax / 2 / Math.max(1e-6, k.pushK));
    for (let i = 0; i < 3; i++) out[i] = -k.trackK * T.off[i] + k.pushK * T.push * d[i];
    return out;
  }

  // m/s up, as the track spring over the side damping closes her offset.
  _liftAim() {
    const T = this.trip, k = this.knobs, g = k.trackK / Math.max(1e-3, k.sideKv);
    if (T?.hold) return g * (T.hold.p[1] - this.jet.c[1]);
    return T ? -g * T.off[1] : 0;
  }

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

  /* Unit from c toward q; on the spot, level toward `look`, else her heading. */
  _stationDir(c, q, look) {
    const dx = q[0] - c[0], dy = q[1] - c[1], dz = q[2] - c[2], l = Math.hypot(dx, dy, dz);
    if (l > 1e-3) return [dx / l, dy / l, dz / l];
    const fx = look ? look[0] - c[0] : 0, fz = look ? look[2] - c[2] : 0, f = Math.hypot(fx, fz), yaw = this.loco.pose.yaw;
    return f > 1e-6 ? [fx / f, 0, fz / f] : [Math.cos(yaw), 0, Math.sin(yaw)];
  }

  /* Seconds to swim route pts at v m/s, slowed where it runs tight, sampled every 2 cm. */
  _expectT(pts, v) {
    const fast = this.knobs.fastRoute && !!this.lower, wide = this.clearances().wide;
    let t = 0;
    const p = [0, 0, 0];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), n = Math.max(1, Math.ceil(L / 0.02));
      for (let j = 0; j < n; j++) {
        const f = (j + 0.5) / n;
        p[0] = a[0] + (b[0] - a[0]) * f; p[1] = a[1] + (b[1] - a[1]) * f; p[2] = a[2] + (b[2] - a[2]) * f;
        // Where the bound reaches `wide`, so does the live room, and her speed is full.
        const full = fast && this.lower(p[0], p[1], p[2], wide - LB_STEP) >= wide;
        t += L / n / Math.max(1e-3, v * (full ? 1 : this._slow(p)));
      }
    }
    return t;
  }

  /* Her speed's share where the room around her is between the route's clearance and `wide`. */
  _slow(c) {
    const k = this.knobs, { clear, wide } = this.clearances(), room = this.space(c[0], c[1], c[2]);
    return clamp(k.slowMin + (1 - k.slowMin) * ((room - clear) / Math.max(1e-6, wide - clear)), k.slowMin, 1);
  }

  /* Where the room around her falls between the route's clearance (0) and `wide` (1). */
  _room(c) {
    const { clear, wide } = this.clearances();
    return clamp((this.space(c[0], c[1], c[2]) - clear) / Math.max(1e-6, wide - clear), 0, 1);
  }

  /* The parachute's reach for the perch: out along its surface and down into it, turning toward the spot as she nears it.
     A trip cut short spreads her arms out and down, reaching for nothing. */
  _aim(arm, out) {
    const T = this._live(), c = this.jet.c, pk = this.para, o = this._aimK;
    if (!T) { out[0] = 0; out[1] = -1; out[2] = 0; return out; }
    o.down = pk.paraDown; o.reachR = pk.reachR; o.share = T.failed || T.letGo ? 0 : pk.reachShare; o.cos0 = pk.reachCos0; o.cos1 = pk.reachCos1;
    if (T.failed || T.letGo) { perchAim(arm.frame.p, arm.frame.d, c, UP, Infinity, this._b3, o, out); return out; }
    const p = T.target.p, n = T.target.n, b = this._b3;
    const rx = p[0] - c[0], ry = p[1] - c[1], rz = p[2] - c[2], rn = rx * n[0] + ry * n[1] + rz * n[2];
    const tx = rx - rn * n[0], ty = ry - rn * n[1], tz = rz - rn * n[2], left = Math.hypot(tx, ty, tz);
    if (left > 1e-3) { b[0] = tx / left; b[1] = ty / left; b[2] = tz / left; }
    perchAim(arm.frame.p, arm.frame.d, p, n, left, b, o, out);
    return out;
  }

  /* Down on a top once its rock lies straight under her centroid and her arms hold it or she has stopped (with ?land=0, once
     her crown is near it, the Jet's own test); on a face once enough arms seal on it. Other rock under her misses the trip. */
  _touchdown(near) {
    const T = this._live();
    if (!T || T.failed) return near;
    if (T.letGo) return near;
    if (T.target.kind === 'face') return this._faceCount(T.target.n, this.knobs.faceHolds) >= this.knobs.faceHolds;
    if (!this._landing()) return near;
    const k = this.knobs, c = this.jet.c, p = T.target.p, n = T.target.n;
    if (!(this.dist(c[0], c[1] - k.touchH, c[2]) <= 0.01)) return false;
    const rx = c[0] - p[0], ry = c[1] - p[1], rz = c[2] - p[2], rn = rx * n[0] + ry * n[1] + rz * n[2];
    if (rn < -k.missDrop || Math.hypot(rx - rn * n[0], ry - rn * n[1], rz - rn * n[2]) > k.missOff) { T.failed = 'missed'; return near; }
    return this._faceCount(T.target.n, k.touchSeals) >= k.touchSeals || this.jet.speed < k.touchSpeed;
  }

  _landing() { const T = this.trip; return !!this.knobs.land && !!T && !T.failed && T.target.kind === 'top'; }

  _facing() { const T = this.trip; return !!T && !T.failed && T.target.kind === 'face'; }

  /* The trip in flight; a desire dropped or replaced mid-glide cancels it, as a dropped thrust does. */
  _live() {
    const T = this.trip;
    if (T && !T.failed && T.d && this.jet.phase === 'glide' && this.loco.desire !== T.d) T.failed = 'dropped';
    return T;
  }

  /* The glide's push toward a landing with rock under her (landAim), or null. */
  _drift(c, v, out) {
    this._live();
    const T0 = this.trip;
    // Let go, her spread arms brake her sink to the parachute's.
    if (T0?.letGo && !T0.failed) { landAim(c, v, T0.drop, UP, this.loco.mantle.knobs.damping, this._dropK ??= { ...this.knobs, sinkMax: this.para.sinkV }, out); return out; }
    if (!this._landing()) return null;
    const T = this.trip;
    landAim(c, v, T.target.p, T.target.n, this.loco.mantle.knobs.damping, this.knobs, out);
    return out;
  }

  // Arms with an anchor on a surface facing like n, counted up to max.
  _faceCount(n, max) {
    const A = this.loco.arms;
    let k = 0;
    for (let a = 0; a < this.loco.n && k < max; a++) {
      const list = A.anchorList?.[a], cnt = A.anchorCount?.[a] ?? 0;
      for (let i = 0; i < cnt; i++) if (list[i].n[0] * n[0] + list[i].n[1] * n[1] + list[i].n[2] * n[2] > FACE_COS) { k++; break; }
    }
    return k;
  }

  // Each arm's first anchor on a surface facing like n, as [arm, anchor].
  _faceHolds(n) {
    const A = this.loco.arms, out = [];
    for (let a = 0; a < this.loco.n; a++) {
      const list = A.anchorList?.[a], cnt = A.anchorCount?.[a] ?? 0;
      for (let i = 0; i < cnt; i++) if (list[i].n[0] * n[0] + list[i].n[1] * n[1] + list[i].n[2] * n[2] > FACE_COS) { out.push([a, list[i]]); break; }
    }
    return out;
  }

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

  /* The route's waypoints as small markers in the page's scene; no scene (the harness), nothing. */
  async _drawRoute() {
    const scene = globalThis.tank?.scene;
    if (!scene || !this.knobs.show) { if (this.view) this.view.visible = false; return; }
    try {
      const THREE = await import('three/webgpu');
      const pts = this.trip?.points ?? this._shown ?? [];
      this._shown = pts;
      if (!this.view) {
        this.view = new THREE.InstancedMesh(new THREE.SphereGeometry(0.008, 8, 6), new THREE.MeshBasicMaterial({ color: 0x7fe0ff }), 64);
        this.view.frustumCulled = false;
        this.view.userData.noContact = true;
        scene.add(this.view);
      }
      const m4 = new THREE.Matrix4();
      this.view.count = Math.min(64, pts.length);
      for (let i = 0; i < this.view.count; i++) this.view.setMatrixAt(i, m4.makeTranslation(pts[i][0], pts[i][1], pts[i][2]));
      this.view.instanceMatrix.needsUpdate = true;
      this.view.visible = true;
    } catch (err) { console.warn('Tank: route markers failed', err); }
  }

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
const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const optKey = (o) => `${o.clear},${o.tall},${o.pitch},${o.wide},${o.nearK},${o.snapR},${o.legTol}`;
const gridCell = (g, p) => Math.floor((p[0] - g.lo[0]) / g.cell) + g.nx * (Math.floor((p[1] - g.lo[1]) / g.cell) + g.ny * Math.floor((p[2] - g.lo[2]) / g.cell));

// Route r from another start: its legs past the first, with the length and start leg from p; minClear stays r's.
function reStart(r, p) {
  const P = r.points, first = P[1], points = [[p[0], p[1], p[2]], ...P.slice(1).map((q) => [...q])];
  const was = Math.hypot(first[0] - P[0][0], first[1] - P[0][1], first[2] - P[0][2]), leg = Math.hypot(first[0] - p[0], first[1] - p[1], first[2] - p[2]);
  return Object.defineProperty({ points, length: r.length - was + leg, legNeed: r.legNeed, startLeg: leg, endLeg: r.endLeg }, 'minClear', { enumerable: true, get: () => r.minClear });
}

/* Install beside the Jet: loco.swimMode, loco.swim(p, opts), and the panel's controls. */
export function installSwim(loco, jet, { seed = 1 } = {}) {
  const swim = new Swim(loco, jet, { seed });
  loco.swimMode = swim;
  installPerch(loco, jet, swim);
  installTrip(loco, swim);
  installPush(loco, swim);
  loco.swim = (p, o) => swim.ask(p, o);
  const k = swim.knobs, loc = section('loco');
  loc.add({ name: 'Swimming', label: () => swim.label(), run: () => { k.on = !k.on; } });
  loc.add({ key: '`', name: 'Swim to a perch', label: () => 'Swim to a perch', run: () => {
    const s = swim.on && swim.ensure() && swim.pickPerch(massCentroid(loco.mantle));
    const fix = !!loco.arms.knobs?.smallFix;
    const r = !swim.on ? 'swims off' : s ? swim.ask(s.p, { urgency: 0.5, source: 'key' }) : fix ? 'no perch she can reach' : 'no perch';
    if (fix) swim.say?.(r === true ? `swimming to ${s.name}` : `no swim to a perch: ${typeof r === 'string' ? r : `no trip to ${s.name}`}`);
    return r;
  } });
  loc.add({ type: 'range', name: 'Perch share', values: [0, 0.15, 0.3, 0.5], get: () => k.perchShare, set: (v) => { k.perchShare = v; }, label: () => `Perch share ${k.perchShare} of her picks` });
  loc.add({ type: 'range', name: 'Swim speed calm', values: [0.05, 0.08, 0.1, 0.15], get: () => k.speedCalm, set: (v) => { k.speedCalm = v; }, label: () => `Swim calm ${Math.round(k.speedCalm * 100)} cm/s` });
  loc.add({ type: 'range', name: 'Swim speed restless', values: [0.1, 0.15, 0.2, 0.25], get: () => k.speedRestless, set: (v) => { k.speedRestless = v; }, label: () => `Swim restless ${Math.round(k.speedRestless * 100)} cm/s` });
  loc.add({ type: 'range', name: 'Route clearance', values: [0.01, 0.02, 0.03, 0.04], get: () => k.margin, set: (v) => { k.margin = v; }, label: () => `Route clearance: girth + ${Math.round(k.margin * 100)} cm` });
  loc.add({ name: 'Touchdown', label: () => (k.land ? 'Touchdown: aimed over the rock, sink braked, feet planted' : 'Touchdown: as she nears the top'), run: () => { k.land = !k.land; } });
  loc.add({ name: 'Hovering', label: () => (k.hover ? 'Hovering: she holds station, pauses, and looks from midwater' : 'Hovering: off'), run: () => { k.hover = !k.hover; } });
  loc.add({ type: 'range', name: 'Hover length', values: [0.1, 0.25, 0.4], get: () => k.hoverBudget, set: (v) => { k.hoverBudget = v; }, label: () => `A hold lasts about ${Math.round(k.hoverBudget / k.hoverCost)} s (design)` });
  loc.add({ name: 'Hover above her', label: () => (swim.holding ? 'Let go' : 'Hover above her'), run: () => {
    if (swim.holding) return swim.release('let go');
    const c = massCentroid(loco.mantle);
    for (const up of [0.3, 0.22, 0.15]) { const r = swim.hover([c[0], c[1] + up, c[2]], { why: 'key' }); if (r === true) return true; }
    return 'no room above her';
  } });
  loc.add({ name: 'Show route', label: () => (k.show ? 'Route: shown' : 'Route: hidden'), run: () => { k.show = !k.show; swim._drawRoute(); } });
  return swim;
}
