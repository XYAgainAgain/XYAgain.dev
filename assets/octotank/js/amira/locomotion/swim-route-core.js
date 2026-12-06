/* Her swims' routes without THREE or Jolt: a clearance grid, A* through it pulled taut, the perches she can land on, and
   the course and pose a route is flown with. loco-swim.js runs them; the knobs are loco.swimMode.knobs. */

export const SWIM_KNOBS = {
  on: true,
  perchShare: 0.3,        // share of Wander's picks that go to a perch, drawn from a separate stream
  speedCalm: 0.1,         // m/s head-first, calm and restless: the measured mean 10.8 and max 20.2 cm/s (Huffard 2006)
  speedRestless: 0.2,
  margin: 0.03,           // m past her girth (a head-first swim's radius) every route keeps off rock, glass, sand, and the waterline
  cell: 0.04,             // m, the clearance grid's pitch
  wide: 0.02,             // m past her body's reach the route keeps where it can: nearer, a meter costs up to nearK more
  nearK: 2,
  snapR: 0.24,            // m from her centroid or a perch's approach to the open cell a route leaves or joins the grid at
  legTol: 0.01,           // m such a leg's clearance may dip under its lower end's
  wpR: 0.06,              // m from a waypoint where the course moves on to the next
  look: 0.08,             // m ahead along the route her course aims, from her nearest point on it
  slowMin: 0.7,           // her speed's share where the room around her is down to the route's clearance, full at `wide`
  cutSlack: 0.02,         // m short of the approach thrust may end, past her drag's coast
  slack: 2,               // the thrust's time cap: the route's time at the swim speed (slowed where tight), times slack, plus launchT
  launchT: 2,             // s a swim spends turning and lifting off, and gliding down and settling after (the chooser's price)
  settleT: 3,
  ramp: 0.4,              // s her thrust takes to build at launch
  pitchMax: 0.3,          // rad her body pitches off level while the thrust follows a steeper course
  dome: 0.5,              // share of the righting dome kept while she swims (the jet keeps jetDome)
  upright: 0.5,           // share of the steering spring that also turns her belly-down while she swims
  sideKv: 6,              // 1/s her drift off the course is damped at, and 1/s² the spring pulling her back onto the route
  trackK: 20,
  pushK: 4,               // 1/s² on the integral of her speed shortfall, which leaks over pushT s, up to half of accelMax
  pushT: 1,
  accelMax: 6,            // m/s² the swim's thrust may give: the jet's jetMaxN over her drawn 0.89 kg
  blockR: 0.05,           // m: her line to the next waypoint passing nearer the rock than this, or than she is, replans
  replans: 3,
  landMax: 6,             // s the glide may last before she is called landed
  faces: false,           // swims to the glass and steep rock: off, since she sinks off a face before her arms seal on it
  faceHolds: 2,           // arms sealed on a face that count as having landed on it
  headroom: 0.12,         // m free above a top she can stand on, its slope under maxTilt, solid within foot m around it
  maxTilt: 0.44,          // 25°
  foot: 0.04,
  faceTilt: 0.5,          // rad a face's normal may tip off level and still be climbed
  minY: 0.12,             // m: surfaces lower than this are the floor's
  perchMaxY: 0.84,        // m: perches whose approach is higher stay off the list (the haul-outs need a body that works in air)
  merge: 0.03,            // m: perch spots closer than this are one
  show: false,
};

export function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }

const OFF26 = [];
for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy || dz) OFF26.push([dx, dy, dz, Math.hypot(dx, dy, dz)]);
const OPP26 = OFF26.map(([dx, dy, dz]) => OFF26.findIndex(([a, b, c]) => a === -dx && b === -dy && c === -dz));

/* The clearance at every cell center inside the box lo..hi (−1 outside it): distance(x, y, z, out), or the waterline at
   ceilY when nearer. */
export function buildGrid(distance, { lo, hi, cell = SWIM_KNOBS.cell, ceilY = Infinity } = {}) {
  const nx = Math.max(1, Math.ceil((hi[0] - lo[0]) / cell)), ny = Math.max(1, Math.ceil((hi[1] - lo[1]) / cell)), nz = Math.max(1, Math.ceil((hi[2] - lo[2]) / cell));
  const D = new Float32Array(nx * ny * nz), n = [0, 0, 0];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = lo[0] + (i + 0.5) * cell, y = lo[1] + (j + 0.5) * cell, z = lo[2] + (k + 0.5) * cell;
    // A partial last cell's center can sit past a wall the distance doesn't model.
    if (x > hi[0] || y > hi[1] || z > hi[2]) { D[i + nx * (j + ny * k)] = -1; continue; }
    const d = distance(x, y, z, n);
    D[i + nx * (j + ny * k)] = Math.min(Number.isFinite(d) ? d : -1, ceilY - y);
  }
  return { nx, ny, nz, lo: [...lo], cell, D, ceilY };
}

export function cellCenter(g, id, out = [0, 0, 0]) {
  const i = id % g.nx, j = ((id / g.nx) | 0) % g.ny, k = (id / (g.nx * g.ny)) | 0;
  out[0] = g.lo[0] + (i + 0.5) * g.cell; out[1] = g.lo[1] + (j + 0.5) * g.cell; out[2] = g.lo[2] + (k + 0.5) * g.cell;
  return out;
}

/* The grid's distance with the waterline folded in, for clearance along a segment. */
export function spaceOf(distance, ceilY) {
  const n = [0, 0, 0];
  return (x, y, z, out = n) => Math.min(distance(x, y, z, out), ceilY - y);
}

/* Certifies need + min(rise, s) at every distance s along a→b on a 1-Lipschitz space; any step under `floor` rejects. */
function trace(space, a, b, need, rise, floor) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L = Math.hypot(dx, dy, dz), f = Math.max(1e-6, floor);
  let s = 0, least = Infinity;
  for (let it = 0; it < 4096; it++) {
    const t = L > 0 ? s / L : 0, d = space(a[0] + dx * t, a[1] + dy * t, a[2] + dz * t), n = need + Math.min(rise, s);
    if (!(d >= n)) return Number.isFinite(d) ? Math.min(d, need - f) : -Infinity;
    if (d < least) least = d;
    if (s >= L) return least;
    // A rising need and the clearance close on each other at up to 1 m/m apiece.
    const h = s < rise ? (d - n) / 2 : d - n;
    if (s + h >= L) s = L;
    else if (h < f) return need - f;
    else s += h;
  }
  return need - f;
}

/* At least `need` only when every point of a→b provably keeps `need` (space being 1-Lipschitz), then the least clearance
   sampled; otherwise a value under `need`, including where it can't tell within `floor` m. */
export function segmentClearance(space, a, b, need = 0, floor = 0.001) {
  return trace(space, a, b, need, 0, floor);
}

/* The least clearance along a→b, never more than `tol` above the true least; −Infinity when an end isn't finite. */
export function segmentMin(space, a, b, tol = 0.002) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L = Math.hypot(dx, dy, dz), e = Math.max(1e-6, tol);
  if (!(L < Infinity)) return -Infinity;
  let s = 0, least = Infinity;
  for (;;) {
    const t = L > 0 ? s / L : 0, d = space(a[0] + dx * t, a[1] + dy * t, a[2] + dz * t);
    if (!(d > -Infinity)) return -Infinity;
    if (d < least) least = d;
    if (s >= L) return least;
    const h = d - least + e;
    s = Math.min(L, s + (h > e ? h : e));
  }
}

class Heap {
  constructor(n) { this.id = new Int32Array(n); this.f = new Float64Array(n); this.size = 0; }
  push(id, f) {
    let i = this.size++;
    if (i >= this.id.length) { const id2 = new Int32Array(i * 2), f2 = new Float64Array(i * 2); id2.set(this.id); f2.set(this.f); this.id = id2; this.f = f2; }
    while (i > 0) { const p = (i - 1) >> 1; if (this.f[p] <= f) break; this.id[i] = this.id[p]; this.f[i] = this.f[p]; i = p; }
    this.id[i] = id; this.f[i] = f;
  }
  pop() {
    const top = this.id[0], id = this.id[--this.size], f = this.f[this.size];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.size) break;
      if (c + 1 < this.size && this.f[c + 1] < this.f[c]) c++;
      if (this.f[c] >= f) break;
      this.id[i] = this.id[c]; this.f[i] = this.f[c]; i = c;
    }
    this.id[i] = id; this.f[i] = f;
    return top;
  }
  get min() { return this.f[0]; }
}

/* Open cells within r of p, both at least `setback` under the waterline, whose straight leg to p keeps p's clearance less
   legTol plus the leg's slope surcharge over `clear`, ramped in at 1 m/m from p; as [id, length]. */
function snapCells(g, space, p, { clear, tall, pitch, snapR: r, legTol, setback }) {
  const out = [], c = [0, 0, 0], ceil = g.ceilY ?? Infinity;
  if (!(ceil - p[1] >= setback)) return out;
  const need = Math.max(0, Math.min(space(p[0], p[1], p[2]), clear) - legTol);
  const i0 = Math.max(0, Math.floor((p[0] - r - g.lo[0]) / g.cell)), i1 = Math.min(g.nx - 1, Math.floor((p[0] + r - g.lo[0]) / g.cell));
  const j0 = Math.max(0, Math.floor((p[1] - r - g.lo[1]) / g.cell)), j1 = Math.min(g.ny - 1, Math.floor((p[1] + r - g.lo[1]) / g.cell));
  const k0 = Math.max(0, Math.floor((p[2] - r - g.lo[2]) / g.cell)), k1 = Math.min(g.nz - 1, Math.floor((p[2] + r - g.lo[2]) / g.cell));
  for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const id = i + g.nx * (j + g.ny * k);
    if (!(g.D[id] > clear)) continue;
    cellCenter(g, id, c);
    const dx = c[0] - p[0], dy = c[1] - p[1], dz = c[2] - p[2], L = Math.hypot(dx, dy, dz);
    if (L > r || !(ceil - c[1] >= setback)) continue;
    if (trace(space, p, c, need, tiltNeed(dx, dy, dz, clear, tall, pitch) - clear, 0.001) >= need) out.push([id, L]);
  }
  return out;
}

/* The taut path through `pts`: each kept point joins the farthest later one whose segment keeps the least of `need` over
   the points it skips less `tol`, and tilt's need for it, so it runs at most `tol` nearer the rock than the path it replaces. */
export function pullString(space, pts, need, tilt = null, tol = 0.002) {
  if (pts.length <= 2) return pts.map((p) => [...p]);
  const out = [[...pts[0]]], least = new Float64Array(pts.length);
  let i = 0;
  while (i < pts.length - 1) {
    least[i] = need[i];
    for (let t = i + 1; t < pts.length; t++) least[t] = Math.min(least[t - 1], need[t]);
    let j = i + 1;
    for (let t = pts.length - 1; t > i + 1; t--) {
      // A certified trace can't pass a segment that ends on the path's narrowest point, hence the tolerance.
      const want = tilt ? Math.max(least[t] - tol, tilt(pts[i], pts[t])) : least[t] - tol;
      if (segmentClearance(space, pts[i], pts[t], want) >= want) { j = t; break; }
    }
    out.push([...pts[j]]);
    i = j;
  }
  return out;
}

/* The clearance a leg from a to b needs when her body stays within `pitch` of level: `clear` up to that slope, rising to
   `tall` (her half-length and margin) straight up or down, where she crosses the gap lengthwise. */
export function tiltNeed(dx, dy, dz, clear, tall, pitch) {
  const e = Math.atan2(Math.abs(dy), Math.hypot(dx, dz));
  return clear + (tall - clear) * clamp((e - pitch) / Math.max(1e-6, Math.PI / 2 - pitch), 0, 1);
}

/* A route keeping `clear` (more on legs steeper than `pitch`, see tiltNeed) off all but its legs on and off the grid, whose ends sit `setback` under the waterline, and `wide` where it can (a meter up to nearK dearer
   nearer): certified A* over 26 neighbors, pulled taut. { points (from … to), length, minClear between the legs, startLeg, endLeg }, or null. */
export function route(g, space, from, to, { clear, tall = clear, pitch = Math.PI / 2, wide = clear, nearK = SWIM_KNOBS.nearK, snapR = SWIM_KNOBS.snapR, legTol = SWIM_KNOBS.legTol, setback = clear, rounds = 8 } = {}) {
  if (![0, 1, 2].every((i) => Number.isFinite(from[i]) && Number.isFinite(to[i]))) return null;
  const snap = { clear, tall, pitch, snapR, legTol, setback }, starts = snapCells(g, space, from, snap), ends = snapCells(g, space, to, snap);
  if (!starts.length || !ends.length) return null;
  const N = g.D.length, G = new Float64Array(N), parent = new Int32Array(N), dir = new Int8Array(N), closed = new Uint8Array(N);
  const endLeg = new Map(ends), w = (id) => 1 + nearK * clamp((wide - g.D[id]) / Math.max(1e-6, wide - clear), 0, 1);
  const c = [0, 0, 0], h = (id) => { cellCenter(g, id, c); return Math.max(0, Math.hypot(c[0] - to[0], c[1] - to[1], c[2] - to[2]) - snapR); };
  const heap = new Heap(1024), moveNeed = OFF26.map(([dx, dy, dz]) => tiltNeed(dx, dy, dz, clear, tall, pitch));
  const blocked = new Set(), ca = [0, 0, 0], cb = [0, 0, 0];
  let ids = null;
  for (let round = 0; round < rounds && !ids; round++) {
    G.fill(Infinity); parent.fill(-1); closed.fill(0); heap.size = 0;
    for (const [id, L] of starts) { const s = L * w(id); if (s < G[id]) { G[id] = s; heap.push(id, s + h(id)); } }
    let best = Infinity, goal = -1;
    while (heap.size && heap.min < best) {
      const u = heap.pop();
      if (closed[u]) continue;
      closed[u] = 1;
      const leg = endLeg.get(u);
      if (leg !== undefined && G[u] + leg < best) { best = G[u] + leg; goal = u; }
      const i = u % g.nx, j = ((u / g.nx) | 0) % g.ny, k = (u / (g.nx * g.ny)) | 0;
      for (let o = 0; o < OFF26.length; o++) {
        const [dx, dy, dz, len] = OFF26[o], a = i + dx, b = j + dy, e = k + dz;
        if (a < 0 || b < 0 || e < 0 || a >= g.nx || b >= g.ny || e >= g.nz) continue;
        const v = a + g.nx * (b + g.ny * e);
        if (closed[v] || !(g.D[v] > moveNeed[o]) || !(g.D[u] > moveNeed[o]) || blocked.has(u * 26 + o)) continue;
        const s = G[u] + len * g.cell * 0.5 * (w(u) + w(v));
        if (s < G[v]) { G[v] = s; parent[v] = u; dir[v] = o; heap.push(v, s + h(v)); }
      }
    }
    if (goal < 0) return null;
    const path = [];
    for (let u = goal; u >= 0; u = parent[u]) path.push(u);
    path.reverse();
    // A step's middle can dip under both its ends: the two ends' Lipschitz bound passes most steps, a trace the rest.
    let ok = true;
    for (let n = 1; n < path.length; n++) {
      const u = path[n - 1], v = path[n], o = dir[v], need = moveNeed[o];
      if ((g.D[u] + g.D[v] - OFF26[o][3] * g.cell) / 2 >= need) continue;
      if (segmentClearance(space, cellCenter(g, u, ca), cellCenter(g, v, cb), need) >= need) continue;
      blocked.add(u * 26 + o); blocked.add(v * 26 + OPP26[o]); ok = false;
    }
    if (ok) ids = path;
  }
  if (!ids) return null;
  const taut = pullString(space, ids.map((u) => cellCenter(g, u)), ids.map((u) => Math.min(wide, g.D[u])), (a, b) => tiltNeed(b[0] - a[0], b[1] - a[1], b[2] - a[2], clear, tall, pitch));
  let minClear = Infinity;
  for (let i = 1; i < taut.length; i++) minClear = Math.min(minClear, segmentMin(space, taut[i - 1], taut[i]));
  if (taut.length === 1) minClear = space(taut[0][0], taut[0][1], taut[0][2]);
  const points = [[from[0], from[1], from[2]], ...taut, [to[0], to[1], to[2]]];
  let length = 0;
  for (let i = 1; i < points.length; i++) length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1], points[i][2] - points[i - 1][2]);
  return { points, length, minClear, startLeg: Math.hypot(taut[0][0] - from[0], taut[0][1] - from[1], taut[0][2] - from[2]), endLeg: Math.hypot(taut[taut.length - 1][0] - to[0], taut[taut.length - 1][1] - to[1], taut[taut.length - 1][2] - to[2]) };
}

// Float32 storage can round a sampled clearance up by this much at tank scale.
const F32 = 1e-6;

/* Gives g the static field's slope bound per cell (g.slope, g.slopeMax): `blocks` (one rock slope bound per cell's cube,
   as Rockwork.slopeBlocks makes it with `far`) dilated one cell, at least 1 for the glass and the waterline. Without it, 1. */
export function withSlope(g, blocks, far = Infinity) {
  const { nx, ny, nz } = g, n = nx * ny * nz, a = Float32Array.from(blocks, (v) => Math.max(1, v)), b = new Float32Array(n);
  // A segment from a center to a neighbor, or from a point between centers to one of them, stays within one cube of the lowest.
  const pass = (src, dst, step, count, idx) => { for (let id = 0; id < n; id++) { const i = idx(id); let m = src[id]; for (let d = -1; d <= 1; d++) if (d && i + d >= 0 && i + d < count && src[id + d * step] > m) m = src[id + d * step]; dst[id] = m; } };
  pass(a, b, 1, nx, (id) => id % nx);
  pass(b, a, nx, ny, (id) => ((id / nx) | 0) % ny);
  pass(a, b, nx * ny, nz, (id) => (id / (nx * ny)) | 0);
  g.slope = b;
  g.slopeMax = b.reduce((m, v) => Math.max(m, v), 1);
  // A cell skipped as far holds at least `far`, so the field capped at `far` keeps these slopes everywhere.
  g.slopeFar = far;
  return g;
}

/* A lower bound on g's static clearance at (x, y, z) from the eight cell centers around it: max(min(Dᵢ, slopeFar) − L·rᵢ)
   with L g's slope bound there. It holds for what never moves; the sand can rise after the build. */
export function gridFloor(g, x, y, z) {
  const c = g.cell, nx = g.nx, ny = g.ny, D = g.D, F = g.slopeFar ?? Infinity;
  if (nx < 2 || ny < 2 || g.nz < 2) return -Infinity;
  const fx = (x - g.lo[0]) / c - 0.5, fy = (y - g.lo[1]) / c - 0.5, fz = (z - g.lo[2]) / c - 0.5;
  if (!(fx === fx && fy === fy && fz === fz)) return -Infinity;
  const i = fx < 0 ? 0 : fx >= nx - 1 ? nx - 2 : fx | 0, j = fy < 0 ? 0 : fy >= ny - 1 ? ny - 2 : fy | 0, k = fz < 0 ? 0 : fz >= g.nz - 1 ? g.nz - 2 : fz | 0;
  const ux = (fx - i) * c, uy = (fy - j) * c, uz = (fz - k) * c, vx = ux - c, vy = uy - c, vz = uz - c;
  const b = i + nx * (j + ny * k), sy = nx, sz = nx * ny;
  // Inside the cells' cubes the bound at the lowest corner covers every segment to a corner; past them, the largest.
  const L = !g.slope ? 1 : fx >= -0.5 && fy >= -0.5 && fz >= -0.5 && fx <= nx - 0.5 && fy <= ny - 0.5 && fz <= g.nz - 0.5 ? g.slope[b] : g.slopeMax;
  const xx0 = ux * ux, xx1 = vx * vx, yy0 = uy * uy, yy1 = vy * vy, zz0 = uz * uz, zz1 = vz * vz;
  let m = Math.min(D[b], F) - L * Math.sqrt(xx0 + yy0 + zz0);
  m = Math.max(m, Math.min(D[b + 1], F) - L * Math.sqrt(xx1 + yy0 + zz0), Math.min(D[b + sy], F) - L * Math.sqrt(xx0 + yy1 + zz0), Math.min(D[b + sy + 1], F) - L * Math.sqrt(xx1 + yy1 + zz0));
  return Math.max(m, Math.min(D[b + sz], F) - L * Math.sqrt(xx0 + yy0 + zz1), Math.min(D[b + sz + 1], F) - L * Math.sqrt(xx1 + yy0 + zz1), Math.min(D[b + sz + sy], F) - L * Math.sqrt(xx0 + yy1 + zz1), Math.min(D[b + sz + sy + 1], F) - L * Math.sqrt(xx1 + yy1 + zz1)) - F32;
}

export const LB_STEP = 0.01; // m
/* trace() reading lower(x, y, z, n), a lower bound on space, before the live space, which it reads only where the bound
   leaves under LB_STEP m to step; d0 is space at a when known. lower may stop short once it falls under n + LB_STEP. */
function traceLB(space, lower, a, b, need, rise, floor, d0 = NaN) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L = Math.hypot(dx, dy, dz), f = Math.max(1e-6, floor);
  let s = 0, least = Infinity;
  for (let it = 0; it < 4096; it++) {
    const t = L > 0 ? s / L : 0, x = a[0] + dx * t, y = a[1] + dy * t, z = a[2] + dz * t, n = need + Math.min(rise, s);
    let d = s === 0 && d0 === d0 ? d0 : lower(x, y, z, n);
    if (!(d - n >= LB_STEP) && !(s === 0 && d0 === d0)) d = space(x, y, z);
    if (!(d >= n)) return Number.isFinite(d) ? Math.min(d, need - f) : -Infinity;
    if (d < least) least = d;
    if (s >= L) return least;
    const h = s < rise ? (d - n) / 2 : d - n;
    if (s + h >= L) s = L;
    else if (h < f) return need - f;
    else s += h;
  }
  return need - f;
}

/* segmentClearance through a lower bound: the same certificate, the live space read only near `need`. */
export function segmentClearanceLB(space, lower, a, b, need = 0, floor = 0.001) {
  return traceLB(space, lower, a, b, need, 0, floor);
}

/* The cells within snapR of p a route may leave or join the grid at, their legs not yet certified, into the stamped
   arrays; a cell whose sampled clearance misses the leg's need at its end is left out. */
function snapCandidates(g, T, p, d0, at, len, mark, { clear, tall, pitch, snapR: r, legTol, setback }) {
  const ceil = g.ceilY ?? Infinity, list = [], need = Math.max(0, Math.min(d0, clear) - legTol);
  if (!(ceil - p[1] >= setback)) return list;
  const i0 = Math.max(0, Math.floor((p[0] - r - g.lo[0]) / g.cell)), i1 = Math.min(g.nx - 1, Math.floor((p[0] + r - g.lo[0]) / g.cell));
  const j0 = Math.max(0, Math.floor((p[1] - r - g.lo[1]) / g.cell)), j1 = Math.min(g.ny - 1, Math.floor((p[1] + r - g.lo[1]) / g.cell));
  const k0 = Math.max(0, Math.floor((p[2] - r - g.lo[2]) / g.cell)), k1 = Math.min(g.nz - 1, Math.floor((p[2] + r - g.lo[2]) / g.cell));
  for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const id = i + g.nx * (j + g.ny * k), L = snapCell(g, id, T.X[id], T.Y[id], T.Z[id], p, need, ceil, clear, tall, pitch, r, setback);
    if (!(L >= 0)) continue;
    at[id] = mark; len[id] = L; list.push(id);
  }
  return list;
}

// The leg's length when cell id (center c) is one a snap from p may take, else NaN.
function snapCell(g, id, cx, cy, cz, p, need, ceil, clear, tall, pitch, r, setback) {
  if (!(g.D[id] > clear)) return NaN;
  const dx = cx - p[0], dy = cy - p[1], dz = cz - p[2], L = Math.sqrt(dx * dx + dy * dy + dz * dz);
  return L > r || !(ceil - cy >= setback) || !(g.D[id] >= need + Math.min(tiltNeed(dx, dy, dz, clear, tall, pitch) - clear, L)) ? NaN : L;
}

// A leg's status in S: 0 untried, 1 certified, 2 refused (snapCells' test for one cell). Top-level, not a closure made
// per route, so the search's call sites keep one target and V8 can optimize it.
const LEG = [0, 0, 0];
function certify(T, space, lower, S, p, d0, id, { clear, tall, pitch, legTol, moving }) {
  if (!S[id]) {
    const c = LEG, n = Math.max(0, Math.min(d0, clear) - legTol);
    c[0] = T.X[id]; c[1] = T.Y[id]; c[2] = T.Z[id];
    const rise = tiltNeed(c[0] - p[0], c[1] - p[1], c[2] - p[2], clear, tall, pitch) - clear;
    S[id] = traceLB(space, lower, p, c, n, rise, 0.001, d0) >= n && !(moving && !(moving(p, c, rise) >= n)) ? 1 : 2;
  }
  return S[id] === 1;
}

// Nearest first, so a usable end is usually the first one tried; none at all is no route.
function anyLeg(T, space, lower, list, Ln, S, p, d0, snap) {
  for (const id of list) S[id] = 0;
  return [...list].sort((a, b) => Ln[a] - Ln[b]).some((id) => certify(T, space, lower, S, p, d0, id, snap));
}

// Rebuilt only when the clearances change; its scratch arrays are stamped per search instead of cleared.
const TABLES = new WeakMap();
function tables(g, clear, tall, pitch, wide, nearK) {
  const key = `${clear},${tall},${pitch},${wide},${nearK}`;
  let T = TABLES.get(g);
  if (T?.key === key) return T;
  const N = g.D.length, nx = g.nx, ny = g.ny, D = g.D;
  if (!T || T.N !== N) {
    const F = () => new Float64Array(N), U = () => new Uint32Array(N);
    T = { N, X: F(), Y: F(), Z: F(), I: new Int16Array(N), J: new Int16Array(N), K: new Int16Array(N), W: F(), G: F(), parent: new Int32Array(N), dir: new Int8Array(N),
      seen: U(), shut: U(), startAt: U(), startL: F(), startS: new Int8Array(N), endAt: U(), endL: F(), endS: new Int8Array(N), gen: 0, call: 0, heap: new Heap(4096),
      step: new Int32Array(26), need: new Float64Array(26), half: new Float64Array(26), di: Int8Array.from(OFF26, (o) => o[0]), dj: Int8Array.from(OFF26, (o) => o[1]), dk: Int8Array.from(OFF26, (o) => o[2]) };
    const c = [0, 0, 0];
    for (let id = 0; id < N; id++) {
      cellCenter(g, id, c); T.X[id] = c[0]; T.Y[id] = c[1]; T.Z[id] = c[2];
      T.I[id] = id % nx; T.J[id] = ((id / nx) | 0) % ny; T.K[id] = (id / (nx * ny)) | 0;
    }
    for (let o = 0; o < 26; o++) T.step[o] = OFF26[o][0] + nx * (OFF26[o][1] + ny * OFF26[o][2]);
    TABLES.set(g, T);
  }
  T.key = key;
  const span = Math.max(1e-6, wide - clear);
  for (let id = 0; id < N; id++) T.W[id] = 1 + nearK * clamp((wide - D[id]) / span, 0, 1);
  for (let o = 0; o < 26; o++) { T.need[o] = tiltNeed(OFF26[o][0], OFF26[o][1], OFF26[o][2], clear, tall, pitch); T.half[o] = OFF26[o][3] * g.cell * 0.5; }
  return T;
}

/* route() on reused tables: a leg on or off the grid is certified only once the search needs it, and every trace reads
   `lower` (a lower bound on `space`) before the live space. The same costs and certificates; ties can break otherwise. */
export function routeFast(g, space, lower, from, to, { clear, tall = clear, pitch = Math.PI / 2, wide = clear, nearK = SWIM_KNOBS.nearK, snapR = SWIM_KNOBS.snapR, legTol = SWIM_KNOBS.legTol, setback = clear, rounds = 8, moving = null } = {}) {
  if (![0, 1, 2].every((i) => Number.isFinite(from[i]) && Number.isFinite(to[i]))) return null;
  const T = tables(g, clear, tall, pitch, wide, nearK), snap = { clear, tall, pitch, snapR, legTol, setback, moving };
  if (T.call >= 0xffffffff) { T.startAt.fill(0); T.endAt.fill(0); T.call = 0; }
  const call = ++T.call;
  const { X, Y, Z, I, J, K, W, G, parent, dir, seen, shut, startAt, startL, startS, endAt, endL, endS, heap, step, need, half, di, dj, dk } = T, D = g.D, nx = g.nx, ny = g.ny, nz = g.nz;
  const dF = space(from[0], from[1], from[2]), dT = space(to[0], to[1], to[2]);
  const starts = snapCandidates(g, T, from, dF, startAt, startL, call, snap), ends = snapCandidates(g, T, to, dT, endAt, endL, call, snap);
  if (!starts.length || !ends.length) return null;
  if (!anyLeg(T, space, lower, starts, startL, startS, from, dF, snap) || !anyLeg(T, space, lower, ends, endL, endS, to, dT, snap)) return null;
  // Seeded at the end with less room: a search aimed into a cramped spot explores far more.
  const back = !(dF < dT);
  const [seeds, sAt, sL, sS, sP, sD, sW] = back ? [ends, endAt, endL, endS, to, dT, false] : [starts, startAt, startL, startS, from, dF, true];
  const [gAt, gL, gS, gP, gD, gW] = back ? [startAt, startL, startS, from, dF, true] : [endAt, endL, endS, to, dT, false];
  const hx = gP[0], hy = gP[1], hz = gP[2], blocked = new Set(), ca = [0, 0, 0], cb = [0, 0, 0];
  // Off a point nearer the rock than `clear`, a tilted leg's need outgrows its room within millimeters, and refusing a
  // seed costs a whole search, so those legs are certified before it.
  if (sD < clear) for (const id of seeds) if (tiltNeed(X[id] - sP[0], Y[id] - sP[1], Z[id] - sP[2], clear, tall, pitch) > clear) certify(T, space, lower, sS, sP, sD, id, snap);
  let ids = null;
  for (let round = 0; round < rounds && !ids;) {
    if (T.gen >= 0xffffffff) { T.seen.fill(0); T.shut.fill(0); T.gen = 0; }
    const gen = ++T.gen;
    heap.size = 0;
    for (const id of seeds) {
      if (sS[id] === 2) continue;
      seen[id] = gen; G[id] = sW ? sL[id] * W[id] : sL[id]; parent[id] = -1;
      const ex = X[id] - hx, ey = Y[id] - hy, ez = Z[id] - hz;
      heap.push(id, G[id] + Math.sqrt(ex * ex + ey * ey + ez * ez));
    }
    let goal = -1;
    const nb = blocked.size, N = T.N;
    while (heap.size) {
      const u = heap.pop();
      // An id past the grid is the leg from cell u − N to the goal's point, popped once its whole route is the cheapest left.
      if (u >= N) { if (certify(T, space, lower, gS, gP, gD, u - N, snap)) { goal = u - N; break; } continue; }
      if (shut[u] === gen) continue;
      shut[u] = gen;
      const Gu = G[u];
      if (gAt[u] === call && gS[u] !== 2) heap.push(N + u, Gu + (gW ? gL[u] * W[u] : gL[u]));
      const i = I[u], j = J[u], k = K[u], Du = D[u], Wu = W[u];
      for (let o = 0; o < 26; o++) {
        const a = i + di[o], b = j + dj[o], e = k + dk[o];
        if (a < 0 || b < 0 || e < 0 || a >= nx || b >= ny || e >= nz) continue;
        const m = need[o], v = u + step[o];
        if (shut[v] === gen || !(D[v] > m) || !(Du > m)) continue;
        if (nb && blocked.has(u * 26 + o)) continue;
        const s = Gu + half[o] * (Wu + W[v]);
        if (seen[v] === gen && !(s < G[v])) continue;
        seen[v] = gen; G[v] = s; parent[v] = u; dir[v] = o;
        const ex = X[v] - hx, ey = Y[v] - hy, ez = Z[v] - hz;
        heap.push(v, s + Math.sqrt(ex * ex + ey * ey + ez * ez));
      }
    }
    if (goal < 0) return null;
    const path = [];
    for (let u = goal; u >= 0; u = parent[u]) path.push(u);
    // The found route's seed leg is certified; once one is refused, every seed is, so one more search settles it.
    if (!certify(T, space, lower, sS, sP, sD, path[path.length - 1], snap)) { for (const id of seeds) certify(T, space, lower, sS, sP, sD, id, snap); continue; }
    round++;
    let ok = true;
    for (let n = 1; n < path.length; n++) {
      // dir[a] is the move from its parent b to a. Traces run in travel direction, as route()'s do: their verdict can
      // depend on the end they start from.
      const a = path[n - 1], b = path[n], o = dir[a], m = need[o], [p, q] = back ? [a, b] : [b, a];
      ca[0] = X[p]; ca[1] = Y[p]; ca[2] = Z[p]; cb[0] = X[q]; cb[1] = Y[q]; cb[2] = Z[q];
      // The two ends' samples bound what never moves, else the trace does; the sand, which can rise after the build, is
      // certified on every edge either way.
      const L = g.slope ? g.slope[a] : 1, F = g.slopeFar ?? Infinity;
      if (((Math.min(D[a], F) + Math.min(D[b], F) - L * OFF26[o][3] * g.cell) / 2 - F32 >= m || traceLB(space, lower, ca, cb, m, 0, 0.001) >= m) && !(moving && !(moving(ca, cb) >= m))) continue;
      blocked.add(b * 26 + o); blocked.add(a * 26 + OPP26[o]); ok = false;
    }
    if (ok) ids = back ? path : path.reverse();
  }
  if (!ids) return null;
  const pts = ids.map((u) => [X[u], Y[u], Z[u]]), want = ids.map((u) => Math.min(wide, D[u]));
  const taut = pullStringLB(space, lower, pts, want, (a, b) => tiltNeed(b[0] - a[0], b[1] - a[1], b[2] - a[2], clear, tall, pitch), 0.002, moving);
  const points = [[from[0], from[1], from[2]], ...taut, [to[0], to[1], to[2]]];
  let length = 0, least = NaN;
  for (let i = 1; i < points.length; i++) length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1], points[i][2] - points[i - 1][2]);
  // minClear is read only for a launch's report, so it is measured then, against the space as it stands.
  const r = { points, length, legNeed: [NaN, NaN, ...(taut.needs ?? []), NaN], startLeg: Math.hypot(taut[0][0] - from[0], taut[0][1] - from[1], taut[0][2] - from[2]), endLeg: Math.hypot(taut[taut.length - 1][0] - to[0], taut[taut.length - 1][1] - to[1], taut[taut.length - 1][2] - to[2]) };
  return Object.defineProperty(r, 'minClear', { enumerable: true, get() {
    if (least === least) return least;
    least = taut.length === 1 ? space(taut[0][0], taut[0][1], taut[0][2]) : Infinity;
    for (let i = 1; i < taut.length; i++) least = Math.min(least, segmentMinLB(space, lower, taut[i - 1], taut[i]));
    return least;
  } });
}

/* segmentMin skipping, on the bound, stretches that sit LB_STEP or more above the least so far. */
export function segmentMinLB(space, lower, a, b, tol = 0.002) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L = Math.hypot(dx, dy, dz), e = Math.max(1e-6, tol);
  if (!(L < Infinity)) return -Infinity;
  let s = 0, least = Infinity;
  for (;;) {
    const t = L > 0 ? s / L : 0, x = a[0] + dx * t, y = a[1] + dy * t, z = a[2] + dz * t;
    let d = least < Infinity ? lower(x, y, z, least) : -Infinity;
    if (!(d - least >= LB_STEP)) {
      d = space(x, y, z);
      if (!(d > -Infinity)) return -Infinity;
      if (d < least) least = d;
    }
    if (s >= L) return least;
    const h = d - least + e;
    s = Math.min(L, s + (h > e ? h : e));
  }
}

export function pullStringLB(space, lower, pts, need, tilt = null, tol = 0.002, moving = null) {
  if (pts.length <= 2) return pts.map((p) => [...p]);
  // out.needs[k] is the need leg k (out[k] → out[k + 1]) was certified at, kept for a later re-check.
  const out = [[...pts[0]]], least = new Float64Array(pts.length);
  out.needs = [];
  let i = 0;
  while (i < pts.length - 1) {
    least[i] = need[i];
    for (let t = i + 1; t < pts.length; t++) least[t] = Math.min(least[t - 1], need[t]);
    let j = i + 1, got = tilt ? tilt(pts[i], pts[j]) : 0;
    for (let t = pts.length - 1; t > i + 1; t--) {
      const want = tilt ? Math.max(least[t] - tol, tilt(pts[i], pts[t])) : least[t] - tol;
      if (segmentClearanceLB(space, lower, pts[i], pts[t], want) >= want && !(moving && !(moving(pts[i], pts[t]) >= want))) { j = t; got = want; break; }
    }
    out.push([...pts[j]]);
    out.needs.push(got);
    i = j;
  }
  return out;
}

/* Whether a route leg from p to cell center c passes the start snap's test (snapCells' rule for one cell; the sand by opts.moving).
   Given g, c must also be a cell snapCells would offer from p: within snapR, under the setback, and roomy enough at its end. */
export function snapLegOK(space, lower, p, c, { clear, tall, pitch, legTol, snapR = Infinity, setback = clear, moving = null }, g = null) {
  const need = Math.max(0, Math.min(space(p[0], p[1], p[2]), clear) - legTol), dx = c[0] - p[0], dy = c[1] - p[1], dz = c[2] - p[2];
  if (g) {
    const ceil = g.ceilY ?? Infinity, id = cellIndex(g, c);
    if (id < 0 || !(ceil - p[1] >= setback) || !(snapCell(g, id, c[0], c[1], c[2], p, need, ceil, clear, tall, pitch, snapR, setback) >= 0)) return false;
  }
  const rise = tiltNeed(dx, dy, dz, clear, tall, pitch) - clear;
  return traceLB(space, lower, p, c, need, rise, 0.001) >= need && !(moving && !(moving(p, c, rise) >= need));
}

function cellIndex(g, c) {
  const i = Math.floor((c[0] - g.lo[0]) / g.cell), j = Math.floor((c[1] - g.lo[1]) / g.cell), k = Math.floor((c[2] - g.lo[2]) / g.cell);
  return i < 0 || j < 0 || k < 0 || i >= g.nx || j >= g.ny || k >= g.nz ? -1 : i + g.nx * (j + g.ny * k);
}

/* A lower bound on SandCollider.distance() along a→b less min(rise, the distance from a), exact but within 1e-9 cell of a
   triangle edge: each piece between cuts is read at its ends on every triangle touching them, whichever distance() picks. */
export function sandSegmentMin(hf, a, b, rise = 0) {
  const { heights: h, n, width: W, depth: Dp } = hf, dx = W / (n - 1), dz = Dp / (n - 1), E = 1e-9;
  const ax = a[0], ay = a[1], az = a[2], ex = b[0] - ax, ey = b[1] - ay, ez = b[2] - az, len = Math.hypot(ex, ey, ez);
  // Mirrors distance() in sand-collider.js: the bed rectangle, the clamp, and one triangle's reading.
  const read = (i, j, up, fx, fz, y) => {
    const u = fx - i, v = fz - j, A = h[j * n + i], B = h[j * n + i + 1], C = h[(j + 1) * n + i], D = h[(j + 1) * n + i + 1];
    const sx = up ? (D - C) / dx : (B - A) / dx, sz = up ? (C - A) / dz : (D - B) / dz;
    return (y - (up ? A + (D - C) * u + (C - A) * v : A + (B - A) * u + (D - B) * v)) / Math.hypot(sx, 1, sz);
  };
  const touching = (t) => at(t) - Math.min(rise, t * len);
  const at = (t) => {
    const x = ax + ex * t, y = ay + ey * t, z = az + ez * t;
    if (Math.abs(x) > W / 2 + E * dx || Math.abs(z) > Dp / 2 + E * dz) return Infinity;
    const fx = Math.max(0, Math.min(n - 1, (x + W / 2) / dx)), fz = Math.max(0, Math.min(n - 1, (z + Dp / 2) / dz));
    const i0 = Math.min(n - 2, Math.max(0, Math.floor(fx - E))), i1 = Math.min(n - 2, Math.max(0, Math.floor(fx + E)));
    const j0 = Math.min(n - 2, Math.max(0, Math.floor(fz - E))), j1 = Math.min(n - 2, Math.max(0, Math.floor(fz + E)));
    let m = Infinity;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const gap = (fz - j) - (fx - i);
      if (gap > -E) { const d = read(i, j, true, fx, fz, y); if (d < m) m = d; }
      if (gap < E) { const d = read(i, j, false, fx, fz, y); if (d < m) m = d; }
    }
    return m;
  };
  let least = Math.min(touching(0), touching(1));
  const cut = (f0, f1) => {
    if (f0 === f1) return;
    for (let k = Math.ceil(Math.min(f0, f1)); k <= Math.floor(Math.max(f0, f1)); k++) {
      const t = (k - f0) / (f1 - f0);
      if (t > 0 && t < 1) { const d = touching(t); if (d < least) least = d; }
    }
  };
  const x0 = (ax + W / 2) / dx, x1 = (b[0] + W / 2) / dx, z0 = (az + Dp / 2) / dz, z1 = (b[2] + Dp / 2) / dz;
  cut(x0, x1); cut(z0, z1); cut(x0 - z0, x1 - z1);
  if (rise > 0 && rise < len) least = Math.min(least, touching(rise / len));
  // The bed rectangle's sides, where distance() turns to Infinity.
  if (ex) { for (const e of [W / 2, -W / 2]) { const t = (e - ax) / ex; if (t > 0 && t < 1) least = Math.min(least, touching(t)); } }
  if (ez) for (const e of [Dp / 2, -Dp / 2]) { const t = (e - az) / ez; if (t > 0 && t < 1) least = Math.min(least, touching(t)); }
  return least;
}

/* findPerches' pose-free half: the surface point, normal, kind, and merge key under each cell within one pitch outside
   `surface`, and whether a top holds her in `space` (null for a face or when no space is given). */
export function perchCandidates(g, surface, space = null, k = SWIM_KNOBS) {
  const out = [], c = [0, 0, 0], n = [0, 0, 0];
  for (let id = 0; id < g.D.length; id++) {
    cellCenter(g, id, c);
    const d = surface(c[0], c[1], c[2], n);
    if (!(d > 0 && d <= g.cell)) continue;
    const l = Math.hypot(n[0], n[1], n[2]);
    if (!(l > 1e-6)) continue;
    const u = [n[0] / l, n[1] / l, n[2] / l], p = [c[0] - u[0] * d, c[1] - u[1] * d, c[2] - u[2] * d], kind = surfaceKind(u, k);
    if (!kind || p[1] < k.minY) continue;
    out.push({ p, u, kind, key: `${Math.round(p[0] / k.merge)},${Math.round(p[1] / k.merge)},${Math.round(p[2] / k.merge)}`, stand: kind === 'top' && space ? standable(surface, space, p, k) : null });
  }
  return out;
}

/* findPerches from its candidates, built with the same knobs; `lower` (a lower bound on space) settles the approach's
   room where it can. */
export function perchesFrom(cands, surface, space, reach, k = SWIM_KNOBS, lower = null) {
  const out = [], seen = new Set();
  for (const { p, u, kind, key, stand } of cands) {
    const a = [p[0] + u[0] * reach, p[1] + u[1] * reach, p[2] + u[2] * reach];
    if (a[1] > k.perchMaxY || seen.has(key)) continue;
    const room = !!lower && lower(a[0], a[1], a[2]) >= reach * 0.9 || space(a[0], a[1], a[2]) >= reach * 0.9;
    if (!room || (kind === 'top' && !(stand ?? standable(surface, space, p, k)))) continue;
    seen.add(key);
    out.push({ p: [...p], n: [...u], a, kind });
  }
  return out;
}

/* Shell positions P (count × 3) as a head-first swimmer threads a gap: { girth, the farthest vertex from her long axis
   through the vertex centroid; half, the farthest along it; axis }. */
export function bodyGirth(P) {
  const n = P.length / 3, c = [0, 0, 0], C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  if (!n) return { girth: 0, half: 0, axis: [1, 0, 0] };
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) c[a] += P[i * 3 + a] / n;
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a * 3 + b] += (P[i * 3 + a] - c[a]) * (P[i * 3 + b] - c[b]);
  let v = [1, 0.5, 0.25];
  for (let it = 0; it < 64; it++) {
    const w = [0, 1, 2].map((a) => C[a * 3] * v[0] + C[a * 3 + 1] * v[1] + C[a * 3 + 2] * v[2]), l = Math.hypot(w[0], w[1], w[2]);
    if (!(l > 1e-12)) break;
    v = w.map((x) => x / l);
  }
  let girth = 0, half = 0;
  for (let i = 0; i < n; i++) {
    const dx = P[i * 3] - c[0], dy = P[i * 3 + 1] - c[1], dz = P[i * 3 + 2] - c[2], t = dx * v[0] + dy * v[1] + dz * v[2];
    girth = Math.max(girth, Math.hypot(dx - t * v[0], dy - t * v[1], dz - t * v[2]));
    half = Math.max(half, Math.abs(t));
  }
  return { girth, half, axis: v };
}

/* What she would land on at surface point p with outward normal n (unit): 'top' to stand on, 'face' to climb, or null. */
export function surfaceKind(n, k = SWIM_KNOBS) {
  if (n[1] >= Math.cos(k.maxTilt)) return 'top';
  if (Math.abs(n[1]) <= Math.sin(k.faceTilt)) return 'face';
  return null;
}

/* Whether a top at s (normal n) holds her: `headroom` free above it in `space`, and `surface` solid within foot m around. */
export function standable(surface, space, s, k = SWIM_KNOBS) {
  const h = k.headroom / 2, n = [0, 0, 0];
  if (!(space(s[0], s[1] + h + 0.005, s[2], n) >= h)) return false;
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!(surface(s[0] + dx * k.foot, s[1] - 0.015, s[2] + dz * k.foot, n) <= 0.01)) return false;
  return true;
}

/* Tops she can stand on and faces she can climb on `surface` (the rock), roomy in `space`: { p on it, n, a her approach
   `reach` off it along n, kind }, merged within `merge`. */
export function findPerches(g, surface, space, reach, k = SWIM_KNOBS) {
  const out = [], seen = new Set(), c = [0, 0, 0], n = [0, 0, 0];
  for (let id = 0; id < g.D.length; id++) {
    cellCenter(g, id, c);
    const d = surface(c[0], c[1], c[2], n);
    if (!(d > 0 && d <= g.cell)) continue;
    const l = Math.hypot(n[0], n[1], n[2]);
    if (!(l > 1e-6)) continue;
    const u = [n[0] / l, n[1] / l, n[2] / l], p = [c[0] - u[0] * d, c[1] - u[1] * d, c[2] - u[2] * d];
    const kind = surfaceKind(u, k), a = [p[0] + u[0] * reach, p[1] + u[1] * reach, p[2] + u[2] * reach];
    if (!kind || p[1] < k.minY || a[1] > k.perchMaxY) continue;
    const key = `${Math.round(p[0] / k.merge)},${Math.round(p[1] / k.merge)},${Math.round(p[2] / k.merge)}`;
    if (seen.has(key)) continue;
    // Her approach keeps room around it, so she sinks onto the spot clear of any wall beside it.
    if (!(space(a[0], a[1], a[2]) >= reach * 0.9) || (kind === 'top' && !standable(surface, space, p, k))) continue;
    seen.add(key);
    out.push({ p, n: u, a, kind });
  }
  return out;
}

/* Course d held within pitchMax of level, then tipped by `tilt` (the rest angle of the axis aimed off her crown's plane), as her body's aim while the
   thrust follows d. Steeper than flatMin it keeps bearing `bear` (unit x, z) when given, so a straight-up climb doesn't spin her. Into out. */
export function levelPose(d, pitchMax, out = [0, 0, 0], bear = null, flatMin = 0.25, tilt = 0) {
  const f = Math.hypot(d[0], d[2]), l = Math.hypot(d[0], d[1], d[2]);
  let bx, bz;
  if (bear && !(f >= flatMin * l)) { bx = bear[0]; bz = bear[1]; }
  else if (f > 1e-6) { bx = d[0] / f; bz = d[2] / f; }
  else { out[0] = d[0]; out[1] = d[1]; out[2] = d[2]; return out; }
  const p = clamp(Math.atan2(d[1], f), -pitchMax, pitchMax) + tilt, c = Math.cos(p);
  out[0] = bx * c; out[1] = Math.sin(p); out[2] = bz * c;
  return out;
}

/* Spots linked within `link` m of each other, as groups { spots }: one per rock top. */
export function perchGroups(spots, link) {
  const parent = spots.map((_, i) => i), find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) {
    const a = spots[i].p, b = spots[j].p;
    if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= link) parent[find(i)] = find(j);
  }
  const by = new Map();
  spots.forEach((s, i) => { const r = find(i); if (!by.has(r)) by.set(r, { spots: [] }); by.get(r).spots.push(s); });
  return [...by.values()];
}

/* The waypoint the course at c aims for, from index i on: past each one she is within wpR of or beyond along its leg. */
export function nextWaypoint(pts, i, c, wpR) {
  while (i < pts.length - 1) {
    const w = pts[i], p = pts[i - 1] ?? w;
    if (Math.hypot(c[0] - w[0], c[1] - w[1], c[2] - w[2]) <= wpR) { i++; continue; }
    const sx = w[0] - p[0], sy = w[1] - p[1], sz = w[2] - p[2], L2 = sx * sx + sy * sy + sz * sz;
    if (L2 > 1e-12 && ((c[0] - p[0]) * sx + (c[1] - p[1]) * sy + (c[2] - p[2]) * sz) / L2 >= 1) { i++; continue; }
    break;
  }
  return i;
}

/* The point `look` m along the path ahead of c's nearest point on leg i (pts[i − 1] to pts[i]), into out; `off` gets c's
   offset from the leg across it. */
export function pursuit(pts, i, c, look, out = [0, 0, 0], off = null) {
  const a = pts[i - 1] ?? pts[i], b = pts[i], sx = b[0] - a[0], sy = b[1] - a[1], sz = b[2] - a[2], L = Math.hypot(sx, sy, sz);
  const t = L > 1e-9 ? clamp(((c[0] - a[0]) * sx + (c[1] - a[1]) * sy + (c[2] - a[2]) * sz) / (L * L), 0, 1) : 1;
  let px = a[0] + sx * t, py = a[1] + sy * t, pz = a[2] + sz * t, j = i, left = L * (1 - t), rem = look;
  if (off) {
    let ex = c[0] - px, ey = c[1] - py, ez = c[2] - pz;
    if (L > 1e-9) { const e = (ex * sx + ey * sy + ez * sz) / (L * L); ex -= e * sx; ey -= e * sy; ez -= e * sz; }
    off[0] = ex; off[1] = ey; off[2] = ez;
  }
  while (rem > left && j < pts.length - 1) { rem -= left; [px, py, pz] = pts[j]; j++; left = Math.hypot(pts[j][0] - px, pts[j][1] - py, pts[j][2] - pz); }
  const e = pts[j], q = j === i ? a : pts[j - 1], ex = e[0] - q[0], ey = e[1] - q[1], ez = e[2] - q[2], el = Math.hypot(ex, ey, ez), step = Math.min(rem, left);
  if (el > 1e-9) { px += (ex / el) * step; py += (ey / el) * step; pz += (ez / el) * step; }
  out[0] = px; out[1] = py; out[2] = pz;
  return out;
}

/* From c to waypoint i, then along the rest. */
export function pathLeft(pts, i, c) {
  const w = pts[i];
  let s = Math.hypot(w[0] - c[0], w[1] - c[1], w[2] - c[2]);
  for (let j = i + 1; j < pts.length; j++) s += Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1], pts[j][2] - pts[j - 1][2]);
  return s;
}

/* The index of route pts' last waypoint a crawl follows on the floor: the foot of its first leg past the start's that climbs
   more than rise × its flat run, else the last. */
export function routeFoot(pts, rise = 1) {
  for (let i = 2; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (b[1] - a[1] > rise * Math.hypot(b[0] - a[0], b[2] - a[2])) return i - 1;
  }
  return pts.length - 1;
}

export function flatLength(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]);
  return s;
}

/* The parachute's aim onto a surface of normal n: loco-para-core's paraAim with n for up (bear is a unit 3-vector here).
   Returns the reach weight. */
export function perchAim(rp, d, p, n, left, bear, { down, reachR, share, cos0, cos1 }, out = [0, 0, 0]) {
  const dn = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
  let ax = d[0] - dn * n[0], ay = d[1] - dn * n[1], az = d[2] - dn * n[2];
  let l = Math.hypot(ax, ay, az);
  if (!(l > 1e-6)) { ax = bear[0]; ay = bear[1]; az = bear[2]; l = Math.hypot(ax, ay, az) || 1; }
  ax /= l; ay /= l; az /= l;
  const c = Math.cos(down), s = Math.sin(down), bx = ax * c - n[0] * s, by = ay * c - n[1] * s, bz = az * c - n[2] * s;
  const sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const w = clamp(share, 0, 1) * (1 - sm(0, Math.max(1e-3, reachR), left)) * sm(cos0, cos1, ax * bear[0] + ay * bear[1] + az * bear[2]);
  const tx = p[0] - rp[0], ty = p[1] - rp[1], tz = p[2] - rp[2], tl = Math.hypot(tx, ty, tz);
  if (!(w > 0) || !(tl > 1e-6)) { out[0] = bx; out[1] = by; out[2] = bz; return 0; }
  const x = bx + (tx / tl - bx) * w, y = by + (ty / tl - by) * w, z = bz + (tz / tl - bz) * w, ol = Math.hypot(x, y, z) || 1;
  out[0] = x / ol; out[1] = y / ol; out[2] = z / ol;
  return w;
}
