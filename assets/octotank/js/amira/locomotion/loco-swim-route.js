import { LB_STEP, sandSegmentMin, buildGrid, route as searchRoute, routeFast, gridFloor, withSlope, snapLegOK, segmentClearanceLB, tiltNeed, perchCandidates, perchesFrom, findPerches, bodyGirth, surfaceKind, perchGroups } from './swim-route-core.js';
import { TANK } from '../../config.js';
import { bodyReach } from '../../tank/rock-clear.js';

/* The grid, her body's sizes, and the perches, built on first use (the grid at load under fastRoute). False without a
   world to swim through. */
export function ensure() {
  // Under fastRoute a moved waterline rebuilds the grid, the perches, and every cached route.
  if (this.grid && this.knobs.fastRoute && this._top !== this.surfaceY()) { this.grid = this.body = this.lower = this._offered = this._lands = this._cands = null; this._memo = []; }
  if (this.body) return true;
  if (!this.grid && !this._build()) return false;
  this._measure();
  return true;
}

/* The grid build at load, before any command can pay for it. */
export function prebuild() {
  if (this.on && this.knobs.fastRoute && !this.grid) this._build();
}

export function _build() {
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
export function _measure() {
  const m = this.loco.mantle, k = this.knobs, t0 = performance.now();
  this.body = { reach: bodyReach(m), ...bodyGirth(m.shell.positions) };
  this.perches = this._cands ? perchesFrom(this._cands, this.surface, this.space, this.body.reach, k, this.lower) : findPerches(this.grid, this.surface, this.space, this.body.reach, k);
  this.groups = perchGroups(this.perches.filter((p) => p.kind === 'top'), k.cell * 2);
  this.groups.forEach((g, i) => { g.name = this._name(g) ?? `perch ${i + 1}`; });
  this.buildMs += performance.now() - t0;
}

// The smallest perch piece of the layout holding most of the group's spots.
export function _name(g) {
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

export function clearances() {
  const b = this.body, k = this.knobs, o = this._clr;
  o.clear = b.girth + k.margin; o.tall = b.half + k.margin; o.wide = b.reach + k.wide; o.pitch = k.pitchMax;
  return o;
}

/* A route from `from` to `to`. Under fastRoute and unless `fresh` (a retry after a failure), desire d's route from this
   tick's offer, or a recent one from the same cell, comes back re-certified from `from` instead of a new search. */
export function route(from, to, d = null, fresh = false) {
  if (!this.ensure()) return null;
  const k = this.knobs, opts = { ...this.clearances(), nearK: k.nearK, snapR: k.snapR, legTol: k.legTol };
  if (!k.fastRoute || !this.lower) return searchRoute(this.grid, this.space, from, to, opts);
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
export function _reuse(e, from, to, rev, opts) {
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
export function surfaceAt(p) {
  if (!this.ensure() || !p || ![0, 1, 2].every((i) => Number.isFinite(+p[i]))) return null;
  const n = [0, 0, 0], d = this.dist(+p[0], +p[1], +p[2], n), l = Math.hypot(n[0], n[1], n[2]);
  if (!Number.isFinite(d) || !(l > 1e-6)) return null;
  const u = [n[0] / l, n[1] / l, n[2] / l], kind = surfaceKind(u, this.knobs);
  if (!kind) return null;
  const s = [+p[0] - u[0] * d, +p[1] - u[1] * d, +p[2] - u[2] * d], r = this.body.reach;
  return { p: s, n: u, a: [s[0] + u[0] * r, s[1] + u[1] * r, s[2] + u[2] * r], kind };
}

/* The perch spots ask() can land on. findPerches reads a spot's normal up to a cell off the rock and surfaceAt reads it
   on the rock, so a top near maxTilt can pass one and fail the other. */
export function _landable() {
  if (this._lands) return this._lands;
  this._lands = new Set();
  for (const g of this.groups) for (const s of g.spots) {
    const t = this.surfaceAt(s.p);
    if (t?.kind === 'top' && t.p[1] >= this.knobs.minY) this._lands.add(s);
  }
  return this._lands;
}

const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
export const optKey = (o) => `${o.clear},${o.tall},${o.pitch},${o.wide},${o.nearK},${o.snapR},${o.legTol}`;
const gridCell = (g, p) => Math.floor((p[0] - g.lo[0]) / g.cell) + g.nx * (Math.floor((p[1] - g.lo[1]) / g.cell) + g.ny * Math.floor((p[2] - g.lo[2]) / g.cell));

// Route r from another start: its legs past the first, with the length and start leg from p; minClear stays r's.
function reStart(r, p) {
  const P = r.points, first = P[1], points = [[p[0], p[1], p[2]], ...P.slice(1).map((q) => [...q])];
  const was = Math.hypot(first[0] - P[0][0], first[1] - P[0][1], first[2] - P[0][2]), leg = Math.hypot(first[0] - p[0], first[1] - p[1], first[2] - p[2]);
  return Object.defineProperty({ points, length: r.length - was + leg, legNeed: r.legNeed, startLeg: leg, endLeg: r.endLeg }, 'minClear', { enumerable: true, get: () => r.minClear });
}
