import { buildGrid, cellCenter, nextWaypoint, pursuit, route, segmentClearance, spaceOf } from '../amira/locomotion/swim-route-core.js';

export const JULIA_KNOBS = {
  cruise: 0.13,            // m/s; tank animals 0.125–0.2 (Kakinuma 1997)
  approach: 0.05,          // m/s head first
  flee: 0.45,              // m/s
  climb: 0.05,             // m/s, up or down (Dunstan 2011)
  creep: 0.012,            // m/s while grazing
  pulseSlow: 0.75, pulseFast: 1.5, // Hz
  duty: 0.5,               // share of a pulse that pushes (Neil and Askew 2018)
  vary: 0.1,               // pulse-to-pulse spread in thrust and period
  patrol: [60, 90], graze: [50, 100], rest: [70, 160], hover: [3, 8], // s
  hoverChance: 0.3,
  hideChance: 0.25,
  clear: 0.085,            // m from her center to rock or glass on a route
  room: 0.32,              // m kept from Amira's middle while roaming
  company: [0.35, 0.75],   // m from Amira's middle she likes to settle at
  fond: 0.7,               // how much she likes it, beside a random 0–1.4
  startle: 0.02,           // N·s in one tick
  notice: 0.004,           // N·s
  calmAfter: 90,           // s for a scare's habituation to halve
};

/* Offsets from her shell's center, m; +Z leads with the coil and the tentacles trail. */
export const SHAPE = { r: 0.066, half: 0.03, model: [0, -0.006, -0.026], funnel: -0.02, tips: [0, -0.051, -0.1] };

const TAU = 2 * Math.PI;
export const wrap = (a) => a - TAU * Math.round(a / TAU);
export const yawOf = (x, z) => Math.atan2(x, z);

/* Thrust at pulse phase 0–1, averaging 1 over the whole cycle. */
export function jetShape(ph, duty = JULIA_KNOBS.duty) {
  const rise = 0.1, fall = 0.06, on = ph < rise ? ph / rise : ph < duty ? 1 : ph < duty + fall ? 1 - (ph - duty) / fall : 0;
  return on / (duty - rise / 2 + fall / 2);
}

/* Clearance to rock, glass, and sand; `n` from the rock only. */
export function tankSpace(rock, { w = 2, d = 1, floor = 0.06 } = {}) {
  const n = [0, 0, 0];
  return (x, y, z, out = n) => Math.min(rock ? rock.distance(x, y, z, out) : Infinity, w / 2 - Math.abs(x), d / 2 - Math.abs(z), y - floor);
}

/* Holds: p on the surface, n out of it, her center resting at near and lining up at off; den and hide are m from near. */
export function findDocks(space, rock, rng, { den, hide, count = 140 } = {}) {
  const docks = [], g = [0, 0, 0], K = JULIA_KNOBS;
  const add = (p, n, kind) => {
    const at = (d) => [p[0] + n[0] * d, p[1] - SHAPE.tips[1] + n[1] * d, p[2] + n[2] * d], near = at(-SHAPE.tips[2]), off = at(0.2);
    if (space(...near) < SHAPE.r + 0.006 || space(...off) < K.clear || segmentClearance(space, off, near, SHAPE.r + 0.004) < SHAPE.r + 0.004) return;
    const from = (c) => (c ? Math.hypot(near[0] - c[0], near[1] - c[1], near[2] - c[2]) : Infinity);
    docks.push({ p, n, kind, near, off, den: from(den), hide: from(hide) });
  };
  for (let i = 0; i < count; i++) {
    const y = rng.range(0.18, 0.72), u = rng.next();
    if (i % 3 === 0) add([-1, y, u * 0.9 - 0.45], [1, 0, 0], 'glass');
    else if (i % 3 === 1) add([1, y, u * 0.9 - 0.45], [-1, 0, 0], 'glass');
    else add([u * 1.8 - 0.9, y, 0.5], [0, 0, -1], 'glass');
  }
  const P = rock?.mesh().positions;
  for (let i = 0; P && i < count * 12; i++) {
    const v = 3 * Math.floor(rng.next() * P.length / 3), p = [P[v], P[v + 1], P[v + 2]];
    if (p[1] < 0.12 || p[1] > 0.74 || Math.abs(p[0]) > 0.95 || p[2] > 0.45) continue;
    rock.distance(p[0], p[1], p[2], g);
    const l = Math.hypot(g[0], g[2]);
    if (l < 0.85 * Math.hypot(...g) || !(l > 0)) continue;
    add(p, [g[0] / l, 0, g[2] / l], 'rock');
  }
  return docks;
}

/* Reads poses and touches, never the physics engine. */
export class JuliaMind {
  constructor({ rock = null, rng, waterline = 0.9, den = null, hide = null, knobs = {} }) {
    const k = this.knobs = { ...JULIA_KNOBS, ...knobs };
    Object.assign(this, { rng, den });
    this.space = spaceOf(tankSpace(rock), waterline - 0.05);
    this.grid = buildGrid(this.space, { lo: [-1, 0, -0.5], hi: [1, waterline, 0.5], cell: 0.06 });
    this.open = [];
    for (let i = 0; i < this.grid.D.length; i++) { const c = cellCenter(this.grid, i); if (this.grid.D[i] > 0.12 && c[1] > 0.3) this.open.push(c); }
    this.docks = findDocks(this.space, rock, rng, { den, hide });
    this.want = { v: [0, 0, 0], yaw: 0, hurry: 0, anchor: null, reach: 0, tuck: 0 };
    this.stats = { bouts: 0, holds: 0, scares: 0, noRoute: 0 };
    this.scare = 0; this.clock = 0; this.mode = 'hover'; this.until = 2; this.path = null; this.dock = null; this.last = null;
    this.next = 'patrol'; this.boutEnd = 0;
    // The planner's first runs are its slowest, so they happen while the tank loads.
    for (let i = 0, n = this.open.length; n && i < 12; i++) this._plan(this.open[Math.floor(i * n / 12)], this.open[Math.floor((i * 7 + 5) % 12 * n / 12)]);
  }

  start() {
    const c = this.open.filter((p) => p[0] < 0 && p[2] > 0 && p[1] > 0.5);
    return (c.length ? c : this.open)[Math.floor(this.rng.next() * (c.length || this.open.length))] ?? [-0.5, 0.6, 0.25];
  }

  _far(p, q, d) { return !q || Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > d; }

  _plan(from, to) { const k = this.knobs; return route(this.grid, this.space, from, to, { clear: k.clear, wide: k.clear + 0.05, legTol: 0.03 }); }

  _pathTo(from, to) {
    const r = this._plan(from, to);
    if (!r) { this.stats.noRoute++; return null; }
    return { pts: r.points, i: 1 };
  }

  _roam(p, amira, { away = null, least = 0.45 } = {}) {
    for (let t = 0; t < 20; t++) {
      const c = this.open[Math.floor(this.rng.next() * this.open.length)];
      if (!c || !this._far(c, p, least) || !this._far(c, amira, this.knobs.room) || (away && (c[0] - p[0]) * away[0] + (c[1] - p[1]) * away[1] + (c[2] - p[2]) * away[2] < 0)) continue;
      // One plan a tick, since a route can take a few ms.
      this.path = this._pathTo(p, c);
      return !!this.path;
    }
    return false;
  }

  _pickDock(kind, amira) {
    const near = kind === 'rest', hide = near && this.rng.next() < this.knobs.hideChance, L = this.docks;
    let best = null, top = -Infinity;
    for (const d of L) {
      if (d === this.last || !this._far(d.near, amira, near ? 0.22 : this.knobs.room)) continue;
      // Cool water is on the left, and grazers like the glass.
      const home = hide ? d.hide : d.den, s = (near ? (Number.isFinite(home) ? -home * 3 : 0) : (d.kind === 'glass' ? 0.4 : 0) - 0.3 * d.near[0]) + this.rng.next() * (near ? 0.35 : 1.4) + (this._beside(d.near, amira) ? this.knobs.fond : 0);
      if (s > top) { top = s; best = d; }
    }
    return best;
  }

  _beside(p, amira) { const [lo, hi] = this.knobs.company; return !!amira && this._far(p, amira, lo) && !this._far(p, amira, hi); }

  _go(mode, seconds = Infinity) { this.mode = mode; this.until = this.clock + seconds; }

  _toDock(kind, p, amira) {
    const d = this._pickDock(kind, amira), path = d && this._pathTo(p, d.off);
    if (!path) { this.last = d ?? this.last; this.next = 'patrol'; this._go('hover', 0.3); return; }
    this.dock = d; this.path = path; this.job = kind;
    this._go('fetch', 45);
  }

  _letGo() { this.last = this.dock; this.dock = null; this.want.anchor = null; }

  /* Cuts short a hold, a hover, or a patrol. */
  moveOn() {
    if (this.mode === 'hold' || this.mode === 'hover') this.until = this.clock;
    else if (this.mode === 'patrol') { this.boutEnd = this.clock; this.until = this.clock; }
  }

  /* A push she felt this tick, N·s; the vector points the way she was pushed. */
  touched(x, y, z, p) {
    const j = Math.hypot(x, y, z), k = this.knobs, limit = k.startle * (1 + 2 * this.scare);
    if (j < k.notice || this.mode === 'flee' || this.mode === 'freeze') return;
    if (j < limit) { this.nudged = this.clock; return; }
    this.scare = Math.min(3, this.scare + 1); this.stats.scares++;
    this.bolt = [x / j, 0.3 * y / j, z / j];
    this._letGo(); this.path = null; this.misses = 0;
    this._go('freeze', this.rng.range(0.15, 0.4));
  }

  slipped() { if (this.mode === 'hold') { this._letGo(); this._go('hover', 2); } }

  tick(dt, { p, yaw, amira = null, activity = 1 }) {
    const k = this.knobs, w = this.want, R = this.rng;
    this.clock += dt;
    this.scare *= 0.5 ** (dt / k.calmAfter);
    w.v[0] = w.v[1] = w.v[2] = 0; w.hurry = 0; w.reach = 0; w.tuck = Math.max(0, w.tuck - dt / 1.5);
    const over = this.clock >= this.until;
    if (this.mode === 'hover') {
      w.yaw = this.idleYaw ?? (this.idleYaw = yaw + R.range(-0.7, 0.7));
      if (!over) return w;
      this.idleYaw = null;
      if (this.next === 'patrol') { this.next = this.stats.bouts % 2 ? 'rest' : 'graze'; this.stats.bouts++; this.boutEnd = this.clock + R.range(...k.patrol) * activity; }
      if (this.clock >= this.boutEnd) this._toDock(this.next, p, amira);
      else if (this._roam(p, amira)) this._go('patrol', 40);
      else this._go('hover', 0.3);
      return w;
    }
    if (this.mode === 'freeze') {
      w.yaw = yaw; w.tuck = 1;
      if (!over) return w;
      if (this._roam(p, amira, { away: this.misses < 3 ? this.bolt : null })) this._go('flee', R.range(1.6, 2.6));
      else if (++this.misses > 8) this._go('hover', 2);
      else this.until = this.clock + 0.05;
      return w;
    }
    if (this.mode === 'patrol' || this.mode === 'flee' || this.mode === 'fetch') {
      const flee = this.mode === 'flee', P = this.path, end = P?.pts[P.pts.length - 1], left = end ? Math.hypot(end[0] - p[0], end[1] - p[1], end[2] - p[2]) : 0;
      if (!P || left < 0.05 || over) {
        this.path = null;
        if (this.mode === 'fetch' && left < 0.08) { this._go('turn', 12); return w; }
        if (flee) { w.tuck = 1; this.boutEnd = 0; this.next = 'graze'; }
        this._go('hover', flee || R.next() < k.hoverChance ? R.range(...k.hover) : 0.2);
        w.yaw = yaw;
        return w;
      }
      P.i = nextWaypoint(P.pts, P.i, p, 0.06);
      const ahead = pursuit(P.pts, P.i, p, 0.1), dir = [ahead[0] - p[0], ahead[1] - p[1], ahead[2] - p[2]], speed = flee ? k.flee : k.cruise * Math.min(1, 0.35 + left / 0.25);
      const l = Math.hypot(...dir) || 1, cap = flee ? 0.18 : k.climb;
      for (let a = 0; a < 3; a++) w.v[a] = dir[a] / l * speed;
      if (Math.abs(w.v[1]) > cap) { const s = Math.max(0.35, cap / Math.abs(w.v[1])); w.v[0] *= s; w.v[2] *= s; w.v[1] = Math.sign(w.v[1]) * cap; }
      const flat = Math.hypot(w.v[0], w.v[2]);
      w.yaw = flat > 0.02 ? yawOf(w.v[0], w.v[2]) : yaw;
      // Coil first: she eases off until she's lined up.
      const line = Math.max(flee ? 0.5 : 0.15, Math.cos(wrap(w.yaw - yaw)));
      w.v[0] *= line; w.v[2] *= line;
      w.hurry = flee ? 1 : 0.35; if (flee) w.tuck = 1;
      return w;
    }
    const D = this.dock;
    if (!D) { this._go('hover', 1); return w; }
    // Tentacles face the surface, so the coil points away from it.
    w.yaw = yawOf(D.n[0], D.n[2]);
    w.reach = 1;
    const aim = (q, speed) => { const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], l = Math.hypot(...d), s = Math.min(speed, l * 1.2); for (let a = 0; a < 3; a++) w.v[a] = l > 1e-6 ? d[a] / l * s : 0; return l; };
    if (this.mode === 'turn') {
      aim(D.off, k.approach);
      if (Math.abs(wrap(w.yaw - yaw)) < 0.25) this._go('back', 14); else if (over) { this._letGo(); this._go('hover', 1); }
    } else if (this.mode === 'back') {
      if (aim(D.near, k.approach) < 0.014) {
        this.stats.holds++;
        w.anchor = [...D.p]; this.creep = R.next() < 0.5 ? 1 : -1; this.shift = this.clock + R.range(15, 40);
        this._go('hold', R.range(...k[this.job]) / (this.job === 'rest' ? activity : 1));
      } else if (over) { this._letGo(); this._go('hover', 1); }
    } else {
      if (this.job === 'graze') this._graze(dt, w, D, amira);
      if (over || (amira && this.job === 'graze' && !this._far(p, amira, 0.16))) { this._letGo(); this.next = 'patrol'; this._go('hover', 0.8); }
    }
    return w;
  }

  /* Turns back where the hold would run out. */
  _graze(dt, w, D) {
    const A = w.anchor, k = this.knobs, side = [D.n[2] * this.creep, 0.45 * Math.sin(this.clock * 0.23), -D.n[0] * this.creep], q = [0, 1, 2].map((a) => A[a] + side[a] * k.creep * dt);
    const c = [0, 1, 2].map((a) => q[a] - D.n[a] * SHAPE.tips[2]);
    c[1] -= SHAPE.tips[1];
    const room = this.space(c[0], c[1], c[2]), grip = this.space(q[0] + D.n[0] * 0.004, q[1], q[2] + D.n[2] * 0.004);
    if (room < SHAPE.r + 0.004 || grip > 0.02 || grip < -0.012 || q[1] > 0.74 || q[1] < 0.1) this.creep *= -1;
    else w.anchor = q;
  }
}
