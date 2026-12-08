import { pickInterest, ATTEND_KNOBS } from '../attention.js';
import { createRng, deriveSeed } from '../../../../pond/js/rng.js';
import { TANK } from '../../config.js';
import { sizeOf } from './locomotion.js';
import { Travel } from './loco-travel.js';
import { clearOfRock, rockDistance, bodyReach } from '../../tank/rock-clear.js';

/* Her destinations while nobody asks for one, a stand-in for the brain: something that catches her eye (a toy, the novel and moved likelier, a rock, a spot on the glass), a visit, then on.
   With the travel chooser off she keeps to her side of the divider and crawls; with it on, her mood picks how. */

export class Wander {
  constructor(loco, { toys = [], rocks = [], attention = null, panelX = 0.1, panelT = 0.06, seed = 1 } = {}) {
    this.loco = loco;
    this.toys = toys;
    this.rocks = rocks;
    this.attention = attention;
    this.panelX = panelX;
    this.panelT = panelT;
    this.rng = createRng(deriveSeed(seed, 6607));
    const count = toys.length + rocks.length + 4;
    this.lastGlass = false;
    this.points = Array.from({ length: count }, () => [0, 0, 0]);
    this.seen = new Array(count).fill(null);
    this.time = 0;
    this.next = this.rng.range(2, 6);
    this.desire = null;
    this.state = 'wait';
    this.dwellUntil = 0;
    this.looking = null;
    this.what = '';
    this.how = '';
    this.travel = new Travel(this, { seed });
    this.led = false;          // true while her brain chooses where she goes: wander then picks nothing
  }

  /* A wait or dwell of s seconds, shortened or stretched by her mood while the chooser runs. */
  _paced(s, which) { return this.travel.active ? s * this.travel.pace()[which] : s; }

  tick(dt) {
    const loco = this.loco, k = loco.knobs;
    this.time += dt;
    if (!k.wander) {
      if (this.desire && loco.desire === this.desire) loco.stop('wander off');
      this.desire = null; this.state = 'off'; this.travel.drop();
      return;
    }
    if (this.travel.active) this.travel.tick();
    if (this.led) {
      if (this.desire && loco.desire !== this.desire) this.desire = null;
      if (this.looking && loco.pose.focus?.point === this.looking) loco.pose.attend(null);
      this.looking = null;
      if (!this.desire) this.state = 'led';
      return;
    }
    // Resting, she stays home: her trip ends and no new one starts. A click or a scenario can send her anyway.
    if (loco.arms.resting) {
      if (this.desire && loco.desire === this.desire) loco.stop('resting');
      if (this.looking && loco.pose.focus?.point === this.looking) loco.pose.attend(null);
      this.looking = null;
      this.desire = null; this.state = 'rest'; this.next = Math.max(this.next, this.time + k.wanderMin);
      if (this.travel.active) this.travel.drop();
      if (!loco.desire) return;
    }
    // A click or a scenario takes over until its own desire ends.
    if (loco.desire && loco.desire !== this.desire) {
      this.desire = null; this.state = 'yield'; this.next = Math.max(this.next, this.time + k.wanderMin);
      if (this.travel.active) this.travel.drop();
      return;
    }
    if (this.desire) {
      if (loco.desire === this.desire) return;
      const d = this.desire;
      this.desire = null;
      // A crossing that ended short tries again soon, from wherever it got her.
      const retry = this.travel.active && this.travel.ended(d);
      if (d.arrived) return this._arrive(d);
      this.state = 'wait'; this.next = this.time + (retry ? this.travel.knobs.crossRetry : this._paced(k.wanderMin, 'wait'));
      return;
    }
    if (this.state === 'dwell') {
      if (this.time < this.dwellUntil) return;
      if (this.looking && loco.pose.focus?.point === this.looking) loco.pose.attend(null);
      this.looking = null;
      this.state = 'wait'; this.next = this.time + this._paced(this.rng.range(k.wanderMin, Math.max(k.wanderMin, k.wanderMax)), 'wait');
    }
    if (this.state === 'off' || this.state === 'yield' || this.state === 'rest') this.state = 'wait';
    // Without arms that can plant she can't get anywhere, so she doesn't set out.
    if (this.time >= this.next && loco.canPlant) this._pick();
  }

  /* One pick among everything on one side of the wall and farther than arriving distance: hers, or with the chooser on
     sometimes the far one, and then only what she can get to. */
  _pick() {
    const loco = this.loco, k = loco.knobs, c = loco.c, P = this.points, T = this.toys, R = this.rocks, rng = this.rng, tr = this.travel.active ? this.travel : null;
    // A passage retry is dropped while an arm grips a toy, or when the passage fails her fit.
    const gripping = (loco.arms.episodes ?? []).some((e) => e?.h);
    if (tr?.plan) {
      if (!tr.plan.passage || (!gripping && tr.usable(tr.plan.passage))) return this._cross(tr.plan);
      tr.drop();
    }
    // No panel is one undivided tank: no sides, and the rock, if any, rules out what her body can't stand at.
    const walled = this.panelX != null, phys = loco.arms.phys, reach = this._reach ??= bodyReach(loco.mantle);
    const tunnel = !walled && tr && !gripping ? tr.passage() : null;
    const own = walled ? Math.sign(c[0] - this.panelX) || -1 : Math.sign(c[0]) || -1, clear = walled ? this.panelT / 2 + 0.08 : 0, far = (walled || !!tunnel) && !!tr && tr.farPick(), side = far ? -own : own;
    // Through the rock a far trip is a spot past the passage's other mouth, from wherever she is.
    if (far && tunnel) {
      const there = -tr._side(), spot = tr.farSpot(tunnel, there);
      if (spot) { this.next = this.time + this._paced(k.wanderMin, 'wait'); return this._cross(tr.plan = { target: spot, what: 'the far side', side: there, tries: 0, d: null, passage: tunnel }); }
    }
    // Sometimes a perch, from the swim's stream, when she could set off swimming.
    const sw = loco.swimMode;
    if (tr && !far && sw?.on && sw.ready() === true && sw.perchCoin()) {
      const spot = sw.pickPerch(c);
      if (spot) return this._perch(spot);
    }
    const ok = (p, size, place = true) => Number.isFinite(p[0] + p[1] + p[2]) && (!walled || (p[0] - this.panelX) * side > clear) && Math.hypot(p[0] - c[0], p[2] - c[2]) > k.arriveR + size && (!tr || tr.reachable(p))
      && (place ? clearOfRock(phys, p, reach) : rockDistance(phys, p[0], p[1], p[2]) > 0);
    const nan = (p) => { p[0] = NaN; p[1] = NaN; p[2] = NaN; };
    for (let i = 0; i < T.length; i++) {
      loco._entryPoint(T[i], P[i]);
      // A toy that has stung her enough to latch is no destination: her arms keep a berth off it (arm-reflex.js).
      if (!ok(P[i], sizeOf(T[i]), false) || this._held(T[i]) || loco.arms.reflexes?.latched(T[i])) nan(P[i]);
      this.seen[i] = this.attention?.seen[i] ?? this.seen[i];
    }
    for (let i = 0; i < R.length; i++) { const p = P[T.length + i]; loco._entryPoint(R[i], p); if (!ok(p, sizeOf(R[i]))) nan(p); }
    // One spot per glass wall at a random height and place on her side; the side wall across the tank is skipped.
    const hw = TANK.w / 2, hd = TANK.d / 2, lo = side < 0 || !walled ? -hw + 0.1 : this.panelX + clear, hi = side < 0 && walled ? this.panelX - clear : hw - 0.1;
    const g = T.length + R.length, y = () => rng.range(k.glassLo, Math.max(k.glassLo, k.glassHi));
    P[g][0] = rng.range(lo, hi); P[g][1] = y(); P[g][2] = -hd;
    P[g + 1][0] = rng.range(lo, hi); P[g + 1][1] = y(); P[g + 1][2] = hd;
    P[g + 2][0] = side * hw; P[g + 2][1] = y(); P[g + 2][2] = rng.range(-hd + 0.1, hd - 0.1);
    // And one open spot on the floor, so there is always somewhere to go back down to.
    P[g + 3][0] = rng.range(lo, hi); P[g + 3][1] = 0; P[g + 3][2] = rng.range(-hd + 0.1, hd - 0.1);
    // The glass stays a minority of picks, and never twice running: after a visit up a wall she comes back down.
    const glass = !this.lastGlass && rng.chance(k.glassShare);
    for (let i = g; i < g + 3; i++) if (!glass || !ok(P[i], 0)) nan(P[i]);
    if (!ok(P[g + 3], 0)) nan(P[g + 3]);
    // Restless with hops guided, she roams: what's nearer than a hop drops out while anything farther remains.
    if (tr?.roams()) {
      const near = (p) => Number.isFinite(p[0]) && Math.hypot(p[0] - c[0], p[2] - c[2]) < tr.knobs.hopMin;
      if (P.some((p) => Number.isFinite(p[0]) && !near(p))) for (const p of P) if (near(p)) nan(p);
    }
    const i = pickInterest(P, this.seen, rng, this.attention?.knobs ?? ATTEND_KNOBS, true);
    this.next = this.time + this._paced(k.wanderMin, 'wait');
    if (i < 0) return;
    const target = i < T.length ? T[i] : i < g ? R[i - T.length] : P[i];
    this.lastGlass = i >= g && i < g + 3;
    this.seen[i] = [...P[i]];
    if (i < T.length && this.attention) this.attention.seen[i] = [...P[i]];
    this.what = i < T.length ? `toy ${i}` : i < g ? 'a rock' : this.lastGlass ? 'the glass' : 'an open spot';
    if (far && !tunnel) return this._cross(tr.plan = { target: Array.isArray(target) ? [...target] : target, what: this.what, side, tries: 0, d: null });
    this.desire = loco.want(target, { urgency: k.wanderUrgency, source: 'wander' });
    this.how = this.desire && tr ? tr.go(this.desire, false).label : '';
    this.state = this.desire ? 'going' : 'wait';
  }

  /* A trip to a perch spot, which the chooser swims when it can. */
  _perch(spot) {
    const loco = this.loco, k = loco.knobs;
    this.what = spot.name ?? 'a perch';
    this.lastGlass = false;
    this.next = this.time + this._paced(k.wanderMin, 'wait');
    this.desire = loco.want(spot.p, { urgency: k.wanderUrgency, source: 'wander' });
    if (this.desire) this.desire.perch = spot;
    this.how = this.desire ? this.travel.go(this.desire, false).label : '';
    this.state = this.desire ? 'going' : 'wait';
  }

  /* A trip across the divider, the first try or the next: one desire, which the squeeze routes through the slot or a passage. */
  _cross(plan) {
    this.what = plan.what;
    // Already over by some other way, it is an ordinary trip.
    const across = this.travel._side() !== plan.side;
    if (!across) this.travel.drop();
    this.desire = plan.d = this.loco.want(plan.target, { urgency: this.loco.knobs.wanderUrgency, source: 'wander' });
    if (this.desire && across && plan.passage) this.desire.via = plan.passage;
    this.how = this.desire ? this.travel.go(this.desire, across && plan.passage ? 'tunnel' : across).label : '';
    this.state = this.desire ? 'going' : 'wait';
    if (!this.desire) this.travel.drop();
  }

  _held(toy) { return (this.loco.arms.episodes ?? []).some((e) => e?.h && e.toy === toy); }

  /* There: a toy is tasted by the arm on her eye's line, anything else looked at, for a dwell. */
  _arrive(d) {
    const k = this.loco.knobs, i = d.entry ? this.toys.indexOf(d.entry) : -1;
    if (i >= 0 && this.attention) this.attention.lookAndReach(i);
    else { this.looking = [...d.point]; this.loco.pose.attend(this.looking); }
    this.state = 'dwell';
    this.dwellUntil = this.time + this._paced(this.rng.range(k.dwellMin, Math.max(k.dwellMin, k.dwellMax)), 'dwell');
  }

  describe() {
    if (!this.loco.knobs.wander) return 'wander off';
    if (this.led) return 'led by her brain';
    const mood = this.travel.describe(), how = this.how && this.travel.active ? ` by ${this.how}` : '';
    const what = this.state === 'going' ? `wandering to ${this.what}${how}` : this.state === 'dwell' ? `with ${this.what}` : 'idle, wandering';
    return mood ? `${what}  (${mood})` : what;
  }
}
