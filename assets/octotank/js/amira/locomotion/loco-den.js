import { DEN_KNOBS, denPlan, envelope, shovelShare, wiggleOffset, exitWay, exitEase, exitSpot, exitReach } from './loco-den-core.js';
import { wrap } from './locomotion-core.js';
import { section } from '../../diag/sections.js';


const SHOVEL_DT = 1 / 15;
const EXIT_STEP = 0.01;
const EXIT_FAN = [0, 20, -20, 40, -40, 60, -60, 80, -80, 100, -100].map((d) => (d * Math.PI) / 180);

/* A field with no extent counts as open bed. */
function onBed(f, x, z) {
  if (!(f.width > 0)) return true;
  if (!(Math.abs(x) <= f.width / 2 && Math.abs(z) <= f.depth / 2)) return false;
  return !f.blocked?.[Math.round((z + f.depth / 2) / f.dz) * f.nx + Math.round((x + f.width / 2) / f.dx)];
}

export class Den {
  constructor({ loco, mantle, arms, sand, jet = null }, { knobs = {} } = {}) {
    Object.assign(this, { loco, mantle, arms, sand, jet });
    this.knobs = { ...DEN_KNOBS, ...knobs };
    const n = mantle.roots.length;
    this.anchor = new Float64Array(n * 3);   // Per-arm target at settle or exit start
    this.bed0 = new Float64Array(n);
    this.lift = new Float64Array(n);
    this.center = [0, 0, 0];
    this.body = [0, 0];
    this.dens = [];
    this.lying = null;
    this.way = [0, 0];
    this.pivot = [0, 0]; this.psiExit = 0;
    this.err0 = 0;
    this.dist = 0; this.turn = 0;
    this.bend = 0;                            // rad
    this.declined = null;                     // Cache the blocked desire to avoid a sweep each tick.
    this.state = 'off';                       // off, wait, settle, snug, exit
    this.t = 0; this.phi = 0; this.end = Infinity;
    this.left = 0; this.light = false; this.share = 0; this.since = 0; this.best = Infinity; this.bestT = 0;
    this.last = null;
    this.counts = { settles: 0, light: 0, exits: 0, ended: { done: 0, time: 0, woke: 0, off: 0, away: 0, jet: 0, tipped: 0 } };
    this._o = [0, 0, 0]; this._p = [0, 0, 0]; this._u = [0, 0, 0]; this._c = [0, 0, 0];
    this._held = false;
    this.gate = null;                         // () => bool: brain permission to start digging
    loco.registerMode('den', { describe: () => (this.state === 'settle' || this.state === 'exit' ? this.describe() : '') });
    // Reset ends the glide before a new desire and preserves another mode's hold.
    this._listen = () => {};
    this._listen.reset = () => { if (this.state === 'exit') this._out(loco.holdBy === this, 'reset'); };
    loco.listeners.add(this._listen);
    const loc = section('den');
    loc.add({
      name: 'Den',
      switch: 'den',
      on: () => !!this.knobs.on,
      label: () => `Den: ${this.knobs.on ? 'on' : 'off'}`,
      hint: 'Lets her settle into a den.',
      status: () => this.knobs.on ? this.state : 'off',
      run: () => { this.knobs.on = !this.knobs.on; },
    });
    loc.add({ type: 'range', name: 'Den exit', values: [0, 1.5, 2.5, 4], get: () => this.knobs.exitTime, set: (v) => { this.knobs.exitTime = v; }, label: () => (this.knobs.exitTime > 0 ? `Den exit glide ${this.knobs.exitTime} s` : 'Den exit glide: off') });
    loc.add({ type: 'range', name: 'Den exit distance', values: [1, 1.2, 1.4, 1.7], get: () => this.knobs.exitDist, set: (v) => { this.knobs.exitDist = v; }, label: () => `Den exit glide ${this.knobs.exitDist} radii` });
  }

  get field() { return this.sand?.field ?? null; }

  tick(dt) {
    if (!(dt > 0)) return;
    const k = this.knobs, L = this.loco;
    const off = !L.knobs.enabled;
    if (this.state === 'exit') return k.on && !off ? this._exit(dt) : this._out(true);
    if (this.lying && this._leave()) return;
    if (!k.on || off || !this.field || !this.arms.resting) {
      if (this.state === 'settle') this._stop(off ? 'off' : 'woke');
      this.state = k.on && this.field ? 'awake' : 'off';
      return;
    }
    if (this.state === 'settle') return this._settle(dt);
    if (this.state === 'snug') { if (L.desire || L.hold) this.state = 'wait'; return; }
    this.state = 'wait';
    const jetting = !!this.jet && this.jet.phase !== 'off';
    if (L.desire || L.hold || !L._live || jetting || !(this.mantle.up(this._u)[1] > 0.9) || L.settleT < L.knobs.stanceSettle) return;
    if (this.arms.knobs?.smallFix && (L.perchMode?.active || !this._onBed())) return;
    if (this.gate && !this.gate()) return;
    this._start();
  }

  /* Allow a blocked centroid if _start can reuse a nearby den. */
  _onBed() {
    const c = this.mantle.centroid(this._c), f = this.field, r = this.knobs.radius / 2;
    if (!(c[1] - f.sample(c[0], c[2]) < this.knobs.bedMax)) return false;
    return onBed(f, c[0], c[2]) || this.dens.some((d) => Math.hypot(d[0] - c[0], d[1] - c[2]) <= r && onBed(f, d[0], d[1]));
  }

  _start() {
    const k = this.knobs, L = this.loco, m = this.mantle, f = this.field, c = m.centroid(this.center);
    let look = f.bowl(c[0], c[2], k.radius, k.depth, 0);
    const x = c[0], z = c[2];
    this.body[0] = x; this.body[1] = z;
    for (const d of this.dens) {
      if (Math.hypot(d[0] - x, d[1] - z) > k.radius / 2) continue;
      const old = f.bowl(d[0], d[1], k.radius, k.depth, 0);
      if (old.total > 0 && old.missing / old.total < look.missing / Math.max(1e-12, look.total)) { look = old; c[0] = d[0]; c[2] = d[1]; }
    }
    const plan = denPlan(look.missing, look.total, k);
    this.left = plan.left; this.light = plan.light;
    L.standDown(0);
    L.hold = true; L.holdBy = this; this._held = true;
    const p = this._p;
    for (let a = 0; a < m.roots.length; a++) {
      m.rootWorld(a, p);
      // Seed targets before the mantle steps this tick.
      this.anchor.set(p, a * 3); m.armTarget.set(p, a * 3);
      this.bed0[a] = f.sample(p[0], p[2]);
      m.armMode[a] = 1; m.armCap[a] = k.holdN;
      m.armAxis.fill(0, a * 3, a * 3 + 3); m.armVel.fill(0, a * 3, a * 3 + 3);
    }
    this.t = 0; this.phi = 0; this.share = 0; this.since = 0; this.best = Infinity; this.bestT = 0;
    this.end = plan.light ? k.minTime : Infinity;
    this.lying = null;
    const side = m.bodyFrame().s;
    this.psi0 = Math.atan2(side[2], side[0]);
    this.state = 'settle';
    this.counts.settles++; if (plan.light) this.counts.light++;
    this.last = { at: [+c[0].toFixed(3), +c[2].toFixed(3)], startLeft: +plan.left.toFixed(3), light: plan.light, t: 0, ended: null, left: null };
  }

  _settle(dt) {
    const k = this.knobs, L = this.loco, m = this.mantle, f = this.field, up = m.up(this._u);
    if (L.desire) return this._stop('away');
    if (this.jet && this.jet.phase !== 'off') return this._stop('jet');
    if (!(up[1] > 0.75) || !m.positions.every(Number.isFinite)) return this._stop('tipped');
    this.t += dt;
    this.phi += 2 * Math.PI * k.rate * dt;
    this.share += shovelShare(dt, this.phi, k);
    this.since += dt;
    if (this.since >= SHOVEL_DT && this.t < this.end) {
      const c = this.center, r = f.bowl(c[0], c[2], k.radius, k.depth, this.share);
      this.left = r.total > 0 ? Math.max(0, r.missing - r.moved) / r.total : 0;
      if (this.left < this.best - k.stall) { this.best = this.left; this.bestT = this.t; }
      this.share = 0; this.since = 0;
    }
    // Slump and scuffing can cancel the digging gains.
    const shoveled = this.left <= k.done || this.t - this.bestT > k.stallTime;
    if (this.end === Infinity && this.t >= k.minTime && (shoveled || this.t >= k.maxTime - k.ease)) this.end = this.t + k.ease;
    if (this.t >= this.end) return this._stop(this.light || this.t < k.maxTime - 1e-6 ? 'done' : 'time');
    const env = envelope(this.t, this.end, k.ease), psi = this.psi0 + (2 * Math.PI * this.t) / k.axisTurn, b = this.body, o = this._o;
    for (let a = 0; a < m.roots.length; a++) {
      const A = a * 3, drop = f.sample(this.anchor[A], this.anchor[A + 2]) - this.bed0[a];
      wiggleOffset(this.anchor[A] - b[0], this.anchor[A + 2] - b[1], this.phi, psi, env, k, o);
      m.armTarget[A] = this.anchor[A] + o[0];
      m.armTarget[A + 1] = this.anchor[A + 1] + Math.min(0, drop) - k.hunker * Math.min(1, this.t / Math.max(1e-3, k.ease)) + o[1];
      m.armTarget[A + 2] = this.anchor[A + 2] + o[2];
      m.armMode[a] = 1; m.armCap[a] = k.holdN;
    }
  }

  /* A settled den hands its targets to the stance. A jet keeps the hold. */
  _stop(why) {
    const L = this.loco, m = this.mantle, k = this.knobs;
    if (this.last) Object.assign(this.last, { t: +this.t.toFixed(2), ended: why, left: +this.left.toFixed(3) });
    if (why in this.counts.ended) this.counts.ended[why]++;
    const settled = why === 'done' || why === 'time' || why === 'woke' || why === 'off';
    if (why === 'done' || why === 'time') {
      this.dens = this.dens.filter((d) => Math.hypot(d[0] - this.center[0], d[1] - this.center[2]) > k.radius / 2);
      this.dens.unshift([this.center[0], this.center[2]]);
      this.dens.length = Math.min(this.dens.length, 4);
    }
    if (settled) {
      for (let a = 0; a < m.roots.length; a++) {
        const A = a * 3, drop = this.field.sample(this.anchor[A], this.anchor[A + 2]) - this.bed0[a];
        L.stanceP[A] = this.anchor[A]; L.stanceP[A + 1] = this.anchor[A + 1] + Math.min(0, drop) - k.hunker; L.stanceP[A + 2] = this.anchor[A + 2];
      }
      L.stanceOn = true;
    }
    if (this._held && why !== 'jet') L.hold = false;
    if (L.holdBy === this) L.holdBy = null;
    this._held = false;
    if ((settled || why === 'away') && this.left < 0.7) this.lying = [this.center[0], this.center[2]];
    this.state = why === 'done' || why === 'time' ? 'snug' : 'wait';
  }

  _leave() {
    const k = this.knobs, L = this.loco, m = this.mantle, c = m.centroid(this._c);
    if (Math.hypot(c[0] - this.lying[0], c[2] - this.lying[1]) > k.radius * 1.7) { this.lying = null; return false; }
    if (!k.on || !this.field || !(k.exitTime > 0) || !L.desire || L.hold || !L._live) return false;
    if ((this.jet && this.jet.phase !== 'off') || !(m.up(this._u)[1] > 0.5)) return false;
    if (L.desire === this.declined || !exitWay(this.lying[0], this.lying[1], L.desire.point[0], L.desire.point[2], k.radius * k.exitDist, this.way)) return false;
    const p = this._p, f = this.field;
    for (let a = 0; a < m.roots.length; a++) { m.rootWorld(a, p); this.anchor.set(p, a * 3); }
    this.pivot[0] = c[0]; this.pivot[1] = c[2];
    this.err0 = Number.isFinite(L.pose.yawCmd) ? wrap(L.pose.yawCmd - L.pose.yaw) : 0;
    if (!this._bearing(k.radius * k.exitDist, k.radius * k.exitMin)) { this.declined = L.desire; return false; }
    L.standDown(0);
    L.hold = true; L.holdBy = this; this._held = true;
    for (let a = 0; a < m.roots.length; a++) {
      const A = a * 3;
      // Preserve height above the bed so the bases follow the rim.
      this.lift[a] = this.anchor[A + 1] - f.sample(this.anchor[A], this.anchor[A + 2]) + k.hunker;
    }
    this.psiExit = L.pose.yaw; this.turn = 0;
    this.t = 0;
    this.state = 'exit';
    this.counts.exits++;
    this._exit(0);
    return true;
  }

  _exit(dt) {
    const k = this.knobs, L = this.loco, m = this.mantle, f = this.field, pose = L.pose;
    if (!L.desire) return this._out(true);
    if (!(m.up(this._u)[1] > 0.5) || !m.positions.every(Number.isFinite)) return this._out(false);
    this.t += dt;
    const T = Math.max(1e-3, k.exitTime), u = this.t / T, e = exitEase(u), dist = this.dist, w = this.way, v = (dist * e.rate) / T;
    // Keep the last turn if the new heading fails clearance or is nonfinite.
    if (Number.isFinite(pose.yawCmd)) {
      const turn = wrap(pose.yawCmd - this.psiExit) - (1 - e.at) * this.err0;
      if (this._fits(turn, dist * e.at)) this.turn = turn;
    }
    const turn = this.turn, q = this._o;
    for (let a = 0; a < m.roots.length; a++) {
      const A = a * 3;
      exitSpot(this.anchor[A], this.anchor[A + 2], this.pivot[0], this.pivot[1], turn, w[0], w[1], dist * e.at, q);
      const x = q[0], z = q[1];
      m.armTarget[A] = x; m.armTarget[A + 1] = f.sample(x, z) + this.lift[a]; m.armTarget[A + 2] = z;
      m.armVel[A] = w[0] * v; m.armVel[A + 1] = 0; m.armVel[A + 2] = w[1] * v;
      m.armAxis.fill(0, A, A + 3);
      m.armMode[a] = 1; m.armCap[a] = k.holdN;
    }
    if (u >= 1) this._out(true);
  }

  /* Keep a viable straight exit. Otherwise try the fan, favoring a full glide over a shorter one. */
  _bearing(full, min) {
    const w = this.way, a0 = Math.atan2(w[1], w[0]);
    let best = -1, bb = 0;
    for (const b of EXIT_FAN) {
      if (b) { w[0] = Math.cos(a0 + b); w[1] = Math.sin(a0 + b); }
      const d = this._clear(full);
      if (d >= full || (!b && d >= min)) { this.dist = d; this.bend = b; return true; }
      if (d >= min && d > best) { best = d; bb = b; }
    }
    if (best < 0) return false;
    w[0] = Math.cos(a0 + bb); w[1] = Math.sin(a0 + bb);
    this.dist = best; this.bend = bb;
    return true;
  }

  _fits(turn, s) {
    const f = this.field, w = this.way, q = this._o;
    for (let a = 0, A = 0; a < this.mantle.roots.length; a++, A += 3) {
      exitSpot(this.anchor[A], this.anchor[A + 2], this.pivot[0], this.pivot[1], turn, w[0], w[1], s, q);
      if (!onBed(f, q[0], q[1])) return false;
    }
    return true;
  }

  _clear(dist) {
    const k = this.knobs, f = this.field, w = this.way, cx = this.pivot[0], cz = this.pivot[1];
    const sdf = this.arms.sdf, terrain = this.arms.phys?.terrain, skip = sdf?.skip, r = k.exitClear, nrm = this._u;
    let pen0 = 0;
    if (sdf) {
      sdf.unfocus();
      // Exclude the bed from collision checks so the bowl wall does not count as furniture.
      sdf.skip = terrain && this.arms.primEntry ? this.arms.primEntry.indexOf(terrain.entry) : -1;
      pen0 = sdf.collide(cx, f.sample(cx, cz) + r, cz, r, nrm);
    }
    let D = dist;
    const free = (s) => {
      const x = cx + w[0] * s, z = cz + w[1] * s;
      if (sdf && sdf.collide(x, f.sample(x, z) + r, z, r, nrm) > pen0 + 1e-4) return false;
      return this._fits((s / D) * this.err0, s);
    };
    try {
      // Resweep after shortening, since the bases turn sooner along a shorter glide.
      for (let i = 0; i <= Math.ceil(dist / EXIT_STEP); i++) {
        const d = exitReach(D, EXIT_STEP, free);
        if (d >= D || !(d > 0)) return d;
        D = d;
      }
      return 0;
    } finally { if (sdf) sdf.skip = skip; }
  }

  /* Seed the stance from actual roots to avoid springing forward toward lagging glide targets. */
  _out(stance, why = '') {
    const L = this.loco, m = this.mantle;
    if (stance) {
      for (let a = 0; a < m.roots.length; a++) L.stanceP.set(m.rootWorld(a, this._p), a * 3);
      m.armVel.fill(0);
      L.stanceOn = true;
    }
    if (this._held && L.holdBy === this && why !== 'jet') L.hold = false;
    if (L.holdBy === this) L.holdBy = null;
    this._held = false;
    this.lying = null;
    this.state = 'wait';
  }

  release(why) {
    if (this.state === 'settle') this._stop(why);
    else if (this.state === 'exit') this._out(false, why);
  }

  describe() {
    if (this.state === 'exit') return `climbing out of her den, ${this.t.toFixed(1)} s`;
    const pct = Math.round((1 - this.left) * 100);
    return `settling in: ${this.light ? 'a wiggle into her old den' : `digging ${pct}%`}, ${this.t.toFixed(1)} s`;
  }
}
