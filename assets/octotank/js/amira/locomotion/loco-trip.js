import { segmentClearance, routeFoot, flatLength } from './swim-route-core.js';
import { clamp } from './loco-travel-core.js';
import { section } from '../../diag/panel.js';

/* One route for a routed trip: the test that makes a trip routed, the crawl that follows the swim's route out from behind
   rock, and the mantle's measured share of a swim's breath that prices the route. ?onetrip=0 (or ?hybrid=0) turns it off. */

export const TRIP_KNOBS = {
  rise: 1,                // a route leg climbing more than this × its flat run is the climb's; the routed crawl hands over at its foot
  check: 6,               // ticks between line checks: the straight way open, or the next waypoint in sight
  tol: 0.01,              // m a straight line may dip under the rock clearance at either of its ends
  replans: 3,             // fresh routes a stalled crawl may plan from where it stands
  shareTau: 10,           // s the mantle's measured share of a swim's breath averages over
  near: 0.35,             // m: a surface this near a stretch of route lets the crew help there (the contact reading's pull reach)
};

const SOURCES = new Set(['wander', 'click', 'key', 'go', 'brain']);
const fin = (p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]);

export class Trip {
  constructor(loco, swim) {
    this.loco = loco;
    this.swim = swim;
    this.name = 'trip';
    this.knobs = { ...TRIP_KNOBS };
    loco.knobs.oneTrip ??= true;
    this.d = null;
    this.plan = null;
    this._at = -Infinity; this._moved = 0; this._tick = 0;
    // The mantle's share of a swim's breath, by whether any arm had a helpful spot; 1 until the crew measures it.
    this.share = { open: 1, near: 1, n: 0 };
    this.log = new WeakMap();
    this.stats = { routed: 0, plans: 0, replans: 0, followT: 0, handed: 0, foot: 0, leg: 0, stall: 0, hopRock: 0, blocked: 0 };
    this._n = [0, 0, 0]; this._e = [0, 0, 0];
    loco.registerMode('trip', this);
    swim.jet.listeners.add((what, j, dt) => this._heard(what, j, dt));
  }

  get on() { const k = this.loco.knobs; return !!k.oneTrip && !!k.hybrid; }

  _rock() { return this.loco.arms.phys?.rockwork?.field ?? null; }

  /* The straight line from c to e keeps her girth off the rock, or as much as either end has; true with no rock field,
     false with an end that isn't finite. */
  clear(c, e) {
    const f = this._rock();
    if (!f) return true;
    if (!fin(c) || !fin(e)) return false;
    const n = this._n, sd = this._sd ??= (x, y, z) => f.distance(x, y, z, n), k = this.knobs;
    const need = Math.min(this.swim.body.girth, sd(c[0], c[1], c[2]) - k.tol, sd(e[0], e[1], e[2]) - k.tol);
    return segmentClearance(sd, c, e, need) >= need;
  }

  /* A leg from c to e keeps her girth off the rock, or what she has at c; unlike clear(), the end gets no allowance. */
  clearTo(c, e) {
    const f = this._rock();
    if (!f) return true;
    if (!fin(c) || !fin(e)) return false;
    const n = this._n, sd = this._sd ??= (x, y, z) => f.distance(x, y, z, n), need = Math.min(this.swim.body.girth, sd(c[0], c[1], c[2]) - this.knobs.tol);
    return segmentClearance(sd, c, e, need) >= need;
  }

  /* Target t (the swim's surfaceAt) lifted her girth off its surface, into out. */
  lift(t, out = [0, 0, 0]) {
    const g = this.swim.body.girth;
    for (let i = 0; i < 3; i++) out[i] = t.p[i] + t.n[i] * g;
    return out;
  }

  /* A straight crawl from her crown to target t meets rock. */
  blockedTo(t) {
    if (!this.on || !t || !this.swim.ensure()) return false;
    const b = !this.clear(this.loco.c, this.lift(t, this._e));
    if (b) this.stats.blocked++;
    return b;
  }

  /* The mantle's expected share of a swim's breath along route r: the crew's measured mean where a surface lies within
     reach of the route, the open water's elsewhere. 1 while the crew is off. */
  shareFor(r) {
    const s = this.share, k = this.loco.knobs;
    if (!r || !k.swimTouch || !(s.n > 0) || (s.near === 1 && s.open === 1)) return 1;
    const space = this.swim.space, P = r.points, step = 0.05;
    let L = 0, paid = 0;
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1], b = P[i], len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), n = Math.max(1, Math.ceil(len / step));
      for (let j = 0; j < n; j++) {
        const f = (j + 0.5) / n, near = space(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f) <= this.knobs.near;
        L += len / n; paid += (len / n) * (near ? s.near : s.open);
      }
    }
    return L > 0 ? clamp(paid / L, 0, 1) : 1;
  }

  // Running means of the Jet's measured paid share over swim thrust ticks with the crew working.
  _heard(what, j, dt) {
    if (what !== 'thrust' || !this.on || j.guide !== this.swim.guide || !j._crew?.() || !Number.isFinite(j.paid)) return;
    const C = this.loco.contact, key = C?.has && C.pull + C.push > 0 ? 'near' : 'open', s = this.share;
    s[key] += (clamp(j.paid, 0, 1) - s[key]) * (1 - Math.exp(-(dt > 0 ? dt : 1 / 60) / this.knobs.shareTau));
    s.n++;
  }

  /* The controller's waypoint hook, last in line: while a straight crawl to the trip's place meets rock, her travel is the
     swim route's next waypoint, then the place's own again once the straight way opens or she stands at its climb's foot. */
  route(loco, d, T) {
    const now = loco.time, gap = now - this._at > 2.5 * (loco._dt > 0 ? loco._dt : 1 / 60);
    this._at = now;
    if (!this.on || !SOURCES.has(d.source) || loco.flipped) { this.d = null; this.plan = null; return; }
    const sq = loco.modes.get('squeeze');
    if (sq?.way && sq.desire === d) return;
    // A hold (a swim handed back, a probe), a righting, or a Tip leaves her elsewhere: plan again from where she is.
    if (d !== this.d || gap || this._moved !== loco.mantle.moved) this._plan(d, 0);
    let P = this.plan;
    if (!P) return;
    const k = this.knobs, c = loco.c, checked = this._tick++ % k.check === 0;
    if (P.done) {
      // Stalled with the straight way shut again (_desire zeroes phase before this hook, so the stall clock is read).
      if (!(checked && this._stalled(loco, P) && P.replans < k.replans && !this.clear(c, P.e))) return;
      this._plan(d, P.replans + 1);
      P = this.plan;
      if (!P || P.done) return;
    }
    const e = this._e;
    if (checked && this.clear(c, P.e)) return this._hand(P, 'handed');
    let moved = false;
    while (P.idx < P.foot && this._near(P.pts[P.idx], c)) { P.idx++; moved = true; }
    // Past the foot of its first climb the route runs through water no crawl follows, so the climb takes the trip there.
    if (P.idx >= P.foot && this._near(P.pts[P.idx], c)) return this._hand(P, 'foot');
    if (checked || moved) {
      // The farthest waypoint up to the foot with a clear leg from her; a waypoint dropped to her crown's height can sit in low rock.
      let j = P.foot;
      while (j >= P.idx && !this.clearTo(c, this._floor(P.pts[j], c, e))) j--;
      if (j < P.idx) return this._unstick(d, P, 'leg');
      P.idx = j;
    }
    if (this._stalled(loco, P)) return this._unstick(d, P, 'stall');
    const w = P.pts[P.idx];
    T[0] = w[0]; T[1] = c[1]; T[2] = w[2];
    loco.routing = true;
    P.followT += loco._dt > 0 ? loco._dt : 0;
    this.stats.followT += loco._dt > 0 ? loco._dt : 0;
  }

  // Stalled at least a stall's onset since this plan began.
  _stalled(loco, P) { return loco.stall.t >= loco.knobs.stallT && loco.time - P.at >= loco.knobs.stallT; }

  /* A route she can't follow from here: a fresh one from where she stands, or after `replans` the place's own travel. */
  _unstick(d, P, why) {
    if (P.replans < this.knobs.replans) this._plan(d, P.replans + 1);
    else this._hand(P, why);
  }

  _near(q, c) { return Math.hypot(q[0] - c[0], q[2] - c[2]) < this.swim.knobs.wpR; }

  // A waypoint at her crown's height, so the crawl's travel stays level on the floor legs.
  _floor(q, c, out) { out[0] = q[0]; out[1] = c[1]; out[2] = q[2]; return out; }

  _hand(P, why) { P.done = true; P.ended = why; this.stats[why]++; }

  _plan(d, replans) {
    const L = this.loco, S = this.swim;
    this.d = d; this.plan = null; this._moved = L.mantle.moved; this._tick = 0;
    const t = S.ensure() ? S.surfaceAt(d.perch?.p ?? d.point) : null;
    if (!t) return;
    const e = this.lift(t), P = this.plan = { e, pts: null, idx: 1, foot: 0, done: true, ended: 'clear', replans, followT: 0, at: L.time };
    this.log.set(d, P);
    if (this.clear(L.c, e)) return;
    const r = S.route(L.c, t.a, d, replans > 0);
    if (!r) { P.ended = 'no route'; return; }
    P.pts = r.points; P.foot = routeFoot(r.points, this.knobs.rise); P.flat = flatLength(r.points);
    P.ended = null; P.done = false;
    this.stats[replans ? 'replans' : 'plans']++;
    if (!replans) this.stats.routed++;
  }

  /* However the desire ends, its route goes with it. */
  finish() { this.d = null; this.plan = null; }

  /* How the routed crawl went for desire d, for the probes. */
  lastFor(d) {
    const P = this.log.get(d);
    return P ? { routed: !!P.pts, ended: P.ended, followT: +P.followT.toFixed(2), replans: P.replans, flat: P.flat != null ? +P.flat.toFixed(3) : null } : null;
  }

  label() { return this.on ? `One trip: routed ${this.stats.routed}, followed ${this.stats.followT.toFixed(0)} s` : 'One trip: off'; }
}

/* Install beside the swim, after the climb and the squeeze, so this route hook runs last: loco.tripMode and its switch. */
export function installTrip(loco, swim) {
  const trip = new Trip(loco, swim);
  loco.tripMode = trip;
  section('loco').add({ name: 'One trip', label: () => trip.label(), run: () => { loco.knobs.oneTrip = !loco.knobs.oneTrip; trip.finish(); } });
  return trip;
}
