/* Tank solids as arm chains probe them; THREE-free */

import { len3, finite3, len2 } from './arm-chain-core.js';

// SCAN_STEP (m) is the grid pitch a bounded field is sampled at; SCAN_MAX caps a runaway segment
const GOLDEN = (Math.sqrt(5) - 1) / 2, SEG_ITERS = 16, SCAN_STEP = 0.01, SCAN_MAX = 64, SCAN_ITERS = 10;

/* SDF world over boxes, spheres, capsules and cylinders (local +Y, as Jolt's), planes, and world-space fields; a field `bounded` by finite lo/hi is a solid of any shape */
export function makeSdfWorld(prims, { fixed = prims.length } = {}) {
  const ax = [0, 0, 0], ay = [0, 0, 0], az = [0, 0, 0];
  // Posed primitive plus world bounds: a far probe costs six compares
  const place = (p, c, q) => {
    p.c[0] = c[0]; p.c[1] = c[1]; p.c[2] = c[2];
    p.q[0] = q[0]; p.q[1] = q[1]; p.q[2] = q[2]; p.q[3] = q[3];
    p.flat = Math.abs(q[0]) + Math.abs(q[1]) + Math.abs(q[2]) < 1e-9;
    if (p.type === 'plane' || p.type === 'field') return;
    rot(q, 1, 0, 0, ax); rot(q, 0, 1, 0, ay); rot(q, 0, 0, 1, az);
    // World up in the primitive's axes: which box faces look down
    if (p.up) { p.up[0] = ax[1]; p.up[1] = ay[1]; p.up[2] = az[1]; }
    for (let i = 0; i < 3; i++) {
      const e = p.type === 'box' ? Math.abs(ax[i]) * p.h[0] + Math.abs(ay[i]) * p.h[1] + Math.abs(az[i]) * p.h[2] : p.type === 'capsule' ? Math.abs(ay[i]) * p.hh + p.r
        : p.type === 'cylinder' ? Math.abs(ay[i]) * p.hh + p.r * Math.sqrt(Math.max(0, 1 - ay[i] * ay[i])) : p.r;
      p.lo[i] = c[i] - e; p.hi[i] = c[i] + e;
    }
  };
  const P = prims.map((p, i) => {
    const o = { ...p, q: [0, 0, 0, 1], c: [0, 0, 0], flat: true, lo: [-Infinity, -Infinity, -Infinity], hi: [Infinity, Infinity, Infinity], sealed: null, loose: i >= fixed, up: [0, 1, 0] };
    const field = p.type === 'field' && p.bounded === true && finite3(p.lo) && finite3(p.hi);
    // Bounded: a segment can cut it between two clear points, unlike a half-space or the sand
    o.solid = i < fixed && (p.type === 'box' || p.type === 'capsule' || p.type === 'sphere' || field);
    // Field ≥ distance to this box outside it; distance()'s cull relies on that
    if (field) { o.lo = [p.lo[0], p.lo[1], p.lo[2]]; o.hi = [p.hi[0], p.hi[1], p.hi[2]]; }
    place(o, p.c ?? [0, 0, 0], p.q ?? [0, 0, 0, 1]);
    return o;
  });
  const loc = [0, 0, 0], g = [0, 0, 0];
  // A loose thing not afloat rests on the floor, so never pushes an arm down; the push turns sideways
  const noDown = () => {
    if (g[1] >= -0.3) return;
    g[1] = 0;
    const l = len2(g[0], g[2]);
    if (l > 1e-6) { g[0] /= l; g[2] /= l; } else { g[0] = 1; g[2] = 0; }
  };
  // Distance from p to (x, y, z), world gradient into g; raw drops the contact heuristics (sealed faces and caps, no-down) for the plain shape
  const sdf = (p, x, y, z, raw = false) => {
    if (p.type === 'field') return p.distance(x, y, z, g);
    if (p.type === 'plane') {
      g[0] = p.n[0]; g[1] = p.n[1]; g[2] = p.n[2];
      return x * p.n[0] + y * p.n[1] + z * p.n[2] - p.d;
    }
    const dx = x - p.c[0], dy = y - p.c[1], dz = z - p.c[2];
    if (p.type === 'sphere') {
      const l = len3(dx, dy, dz);
      if (l < 1e-12) { g[0] = 0; g[1] = 1; g[2] = 0; } else { g[0] = dx / l; g[1] = dy / l; g[2] = dz / l; }
      if (p.loose && !p.afloat && !raw) noDown();
      return l - p.r;
    }
    if (p.flat) { loc[0] = dx; loc[1] = dy; loc[2] = dz; } else rotInv(p.q, dx, dy, dz, loc);
    let d;
    if (p.type === 'box') {
      const ax = Math.abs(loc[0]) - p.h[0], ay = Math.abs(loc[1]) - p.h[1], az = Math.abs(loc[2]) - p.h[2];
      const ox = ax > 0 ? ax : 0, oy = ay > 0 ? ay : 0, oz = az > 0 ? az : 0;
      const out = len3(ox, oy, oz);
      if (out > 0) {
        d = out;
        g[0] = (loc[0] < 0 ? -ox : ox) / out; g[1] = (loc[1] < 0 ? -oy : oy) / out; g[2] = (loc[2] < 0 ? -oz : oz) / out;
      } else {
        // Inside: leave by the nearest face not sealed against another solid (a panel on the floor never pushes down)
        d = -Infinity;
        for (let k = 0; k < 3; k++) {
          for (let s = -1; s <= 1; s += 2) {
            if (!raw && p.sealed?.[k * 2 + (s > 0 ? 1 : 0)]) continue;
            if (!raw && p.loose && s * (p.flat ? (k === 1 ? 1 : 0) : p.up[k]) < -0.7) continue;
            const e = s * loc[k] - p.h[k];
            if (e > d) { d = e; g[0] = 0; g[1] = 0; g[2] = 0; g[k] = s; }
          }
        }
        if (d === -Infinity) {
          g[0] = 0; g[1] = 0; g[2] = 0;
          if (ax >= ay && ax >= az) { d = ax; g[0] = loc[0] < 0 ? -1 : 1; }
          else if (ay >= az) { d = ay; g[1] = loc[1] < 0 ? -1 : 1; }
          else { d = az; g[2] = loc[2] < 0 ? -1 : 1; }
        }
      }
    } else if (p.type === 'cylinder') {
      const l = len2(loc[0], loc[2]), side = l - p.r, end = Math.abs(loc[1]) - p.hh, o = side > 0 ? side : 0, u = end > 0 ? end : 0, out = len2(o, u);
      // Outside, to the nearest face or rim; inside, out through the nearest face.
      const s = out > 0 ? o / out : side > end ? 1 : 0, c = out > 0 ? u / out : side > end ? 0 : 1;
      if (l > 1e-12) { g[0] = s * loc[0] / l; g[2] = s * loc[2] / l; } else { g[0] = s; g[2] = 0; }
      g[1] = loc[1] < 0 ? -c : c;
      d = out > 0 ? out : Math.max(side, end);
    } else {
      // Past a butted end cap the capsule is a plain cylinder: leave sideways
      const cy = !raw && ((loc[1] > p.hh && p.sealed?.[1]) || (loc[1] < -p.hh && p.sealed?.[0])) ? loc[1] : Math.max(-p.hh, Math.min(p.hh, loc[1]));
      const vx = loc[0], vy = loc[1] - cy, vz = loc[2];
      const l = len3(vx, vy, vz);
      if (l < 1e-12) { g[0] = 1; g[1] = 0; g[2] = 0; } else { g[0] = vx / l; g[1] = vy / l; g[2] = vz / l; }
      d = l - p.r;
    }
    if (!p.flat) rot(p.q, g[0], g[1], g[2], g);
    if (p.loose && !p.afloat && !raw) noDown();
    return d;
  };
  // A box face or capsule end cap is sealed when the point just past its center is inside another primitive; only the first `fixed` primitives seal or are sealed
  const face = [0, 0, 0], F = P.slice(0, fixed);
  for (const p of F) {
    if (p.type === 'capsule') {
      p.sealed = [-1, 1].map((sgn) => {
        face[0] = 0; face[1] = sgn * (p.hh + p.r + 1e-3); face[2] = 0;
        if (!p.flat) rot(p.q, face[0], face[1], face[2], face);
        return F.some((o) => o !== p && sdf(o, p.c[0] + face[0], p.c[1] + face[1], p.c[2] + face[2]) < 0);
      });
      continue;
    }
    if (p.type !== 'box') continue;
    p.sealed = [false, false, false, false, false, false];
    for (let k = 0; k < 3; k++) {
      for (let s = -1; s <= 1; s += 2) {
        face[0] = 0; face[1] = 0; face[2] = 0;
        face[k] = s * (p.h[k] + 1e-3);
        if (!p.flat) rot(p.q, face[0], face[1], face[2], face);
        const x = p.c[0] + face[0], y = p.c[1] + face[1], z = p.c[2] + face[2];
        p.sealed[k * 2 + (s > 0 ? 1 : 0)] = F.some((o) => o !== p && sdf(o, x, y, z) < 0);
      }
    }
  }
  // collide()'s candidates by index: fixed planes in `flats` (n and d in `half`), the rest in `probes`
  const flats = new Int32Array(P.length), probes = new Int32Array(P.length), half = new Float64Array(P.length * 4);
  const flat = P.map((p, i) => i < fixed && p.type === 'plane'), field = P.map((p) => p.type === 'field');
  P.forEach((p, i) => { if (flat[i]) half.set([p.n[0], p.n[1], p.n[2], p.d], i * 4); });
  let nFlat = 0, nProbe = 0;
  const every = () => { nFlat = nProbe = 0; for (let i = 0; i < P.length; i++) { if (flat[i]) flats[nFlat++] = i; else probes[nProbe++] = i; } };
  every();
  // Tapered capsule's depth into solid p at t; concave in t on a convex shape, a butted-cap capsule included, as collide() has it
  const seg = { ax: 0, ay: 0, az: 0, dx: 0, dy: 0, dz: 0, ra: 0, dr: 0, x0: 0, x1: 0, y0: 0, y1: 0, z0: 0, z1: 0 };
  // g holds the normal only when `normal` is set
  const solidDist = (p, x, y, z, normal = false) => (!normal && p.scalar ? p.scalar(x, y, z) : sdf(p, x, y, z, p.type !== 'capsule'));
  const segDepth = (p, t, normal = false) => seg.ra + seg.dr * t - solidDist(p, seg.ax + seg.dx * t, seg.ay + seg.dy * t, seg.az + seg.dz * t, normal);
  const setSeg = (ax, ay, az, bx, by, bz, ra, rb) => {
    const R = Math.max(ra, rb);
    seg.ax = ax; seg.ay = ay; seg.az = az; seg.dx = bx - ax; seg.dy = by - ay; seg.dz = bz - az; seg.ra = ra; seg.dr = rb - ra;
    seg.x0 = Math.min(ax, bx) - R; seg.x1 = Math.max(ax, bx) + R; seg.y0 = Math.min(ay, by) - R; seg.y1 = Math.max(ay, by) + R;
    seg.z0 = Math.min(az, bz) - R; seg.z1 = Math.max(az, bz) + R;
  };
  const near = (p) => !(seg.x1 < p.lo[0] || seg.x0 > p.hi[0] || seg.y1 < p.lo[1] || seg.y0 > p.hi[1] || seg.z1 < p.lo[2] || seg.z0 > p.hi[2]);
  const seek = { t: 0, v: 0, f0: 0, f1: 0 }, top = { t: 0, v: 0 };
  const golden = (p, lo, hi, iters) => {
    const w = hi - lo;
    let c = hi - GOLDEN * w, d = lo + GOLDEN * w, fc = segDepth(p, c), fd = segDepth(p, d);
    for (let it = 0; it < iters; it++) {
      if (fc >= fd) { hi = d; d = c; fd = fc; c = hi - GOLDEN * (hi - lo); fc = segDepth(p, c); }
      else { lo = c; c = d; fc = fd; d = lo + GOLDEN * (hi - lo); fd = segDepth(p, d); }
    }
    top.t = fc >= fd ? c : d; top.v = Math.max(fc, fd);
  };
  const FS = new Float64Array(SCAN_MAX + 1);
  // A field may peak anywhere: samples, then golden section in each gap whose Lipschitz bound (≤ L + |dr| per unit t) could beat the best
  const scan = (p, tol) => {
    const L = len3(seg.dx, seg.dy, seg.dz), n = L > SCAN_STEP ? Math.min(SCAN_MAX, Math.ceil(L / SCAN_STEP)) : 1;
    let t = 0, v = (FS[0] = segDepth(p, 0));
    for (let k = 1; k <= n; k++) if ((FS[k] = segDepth(p, k / n)) > v) { v = FS[k]; t = k / n; }
    // cut() needs only a peak more than tol above both ends and zero.
    const floor = tol === null ? -Infinity : Math.max(0, FS[0], FS[n]) + tol;
    const slack = (L + Math.abs(seg.dr)) / (2 * n), kb = Math.round(t * n);
    // Gaps beside the deepest sample first, so the bound prunes the rest
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 1; k <= n; k++) {
        if ((pass === 0) !== (k === kb || k === kb + 1)) continue;
        if (!((FS[k - 1] + FS[k]) / 2 + slack > Math.max(v, floor))) continue;
        golden(p, (k - 1) / n, k / n, SCAN_ITERS);
        if (top.v > v) { v = top.v; t = top.t; }
      }
    }
    seek.t = t; seek.v = v; seek.f0 = FS[0]; seek.f1 = FS[n];
  };
  const deepest = (p, tol = null) => {
    if (p.type === 'field') { scan(p, tol); return; }
    golden(p, 0, 1, SEG_ITERS);
    let t = top.t, v = top.v;
    const f0 = segDepth(p, 0), f1 = segDepth(p, 1);
    if (f0 > v) { v = f0; t = 0; }
    if (f1 > v) { v = f1; t = 1; }
    seek.t = t; seek.v = v; seek.f0 = f0; seek.f1 = f1;
  };
  const api = {
    prims: P,
    hit: -1,
    skip: -1,              // one primitive collide() ignores, e.g. a held toy
    skipLo: 0, skipHi: Infinity, // skip applies to these arm points only; a probe naming none always skips
    segHit: -1, segT: 0,   // cut()'s solid and deepest t
    move(i, c, q) { place(P[i], c, q); },
    /* Narrows collide() to primitives whose bounds meet lo..hi until the next focus or unfocus */
    focus(lo, hi) {
      nFlat = nProbe = 0;
      for (let i = 0; i < P.length; i++) {
        const a = P[i].lo, b = P[i].hi;
        if (a[0] <= hi[0] && b[0] >= lo[0] && a[1] <= hi[1] && b[1] >= lo[1] && a[2] <= hi[2] && b[2] >= lo[2]) { if (flat[i]) flats[nFlat++] = i; else probes[nProbe++] = i; }
      }
    },
    unfocus: every,
    /* Deepest sphere penetration, normal out; `hit` is the source primitive or -1; `pt` is the probing arm point, for skip's range */
    collide(x, y, z, r, out, pt) {
      let best = 0, bi = -1;
      const skip = pt === undefined || (pt >= api.skipLo && pt <= api.skipHi) ? api.skip : -1;
      for (let k = 0; k < nFlat; k++) {
        const i = flats[k], o = i * 4;
        if (i === skip) continue;
        const pen = r - (x * half[o] + y * half[o + 1] + z * half[o + 2] - half[o + 3]);
        if (pen > best) { best = pen; bi = i; }
      }
      if (bi >= 0) { out[0] = half[bi * 4]; out[1] = half[bi * 4 + 1]; out[2] = half[bi * 4 + 2]; }
      for (let k = 0; k < nProbe; k++) {
        const i = probes[k];
        if (i === skip) continue;
        const p = P[i], lo = p.lo, hi = p.hi;
        if (x < lo[0] - r || x > hi[0] + r || y < lo[1] - r || y > hi[1] + r || z < lo[2] - r || z > hi[2] + r) continue;
        const pen = r - (field[i] ? p.distance(x, y, z, g, r, best, i < bi) : sdf(p, x, y, z));
        // Planes are tested first, so a tie must be handed to the lower index
        if (pen > best || (pen === best && i < bi)) { best = pen; bi = i; out[0] = g[0]; out[1] = g[1]; out[2] = g[2]; }
      }
      api.hit = bi;
      return best;
    },
    /* Depth a tapered capsule a (ra) to b (rb) cuts a bounded solid past its end spheres; -Infinity when none near. Normal into out, solid into segHit, place into segT; a field's cut under tol may read short */
    cut(ax, ay, az, bx, by, bz, ra, rb, out, tol = 0) {
      setSeg(ax, ay, az, bx, by, bz, ra, rb);
      let best = -Infinity, bi = -1, bt = 0;
      for (let i = 0; i < P.length; i++) {
        const p = P[i];
        if (!p.solid || !near(p)) continue;
        // A field's box can span the tank; cull by middle distance less half the length
        if (p.type === 'field' && solidDist(p, ax + seg.dx / 2, ay + seg.dy / 2, az + seg.dz / 2) - len3(seg.dx, seg.dy, seg.dz) / 2 > Math.max(ra, rb)) continue;
        deepest(p, tol > 0 ? tol : 0);
        const e = seek.v - Math.max(0, seek.f0, seek.f1);
        if (e > best) { best = e; bi = i; bt = seek.t; segDepth(p, bt, true); out[0] = g[0]; out[1] = g[1]; out[2] = g[2]; }
      }
      api.segHit = bi; api.segT = bt;
      return best;
    },
    /* Bounded solid i's signed depth along that capsule (negative: a gap), normal at the deepest or nearest point into out */
    depthTo(i, ax, ay, az, bx, by, bz, ra, rb, out) {
      const p = P[i];
      if (!p?.solid) return -Infinity;
      setSeg(ax, ay, az, bx, by, bz, ra, rb);
      deepest(p);
      segDepth(p, seek.t, true);
      out[0] = g[0]; out[1] = g[1]; out[2] = g[2];
      return seek.v;
    },
    gap(x, y, z, R) {
      let best = R;
      setSeg(x, y, z, x, y, z, R, R);
      for (let i = 0; i < P.length; i++) {
        const p = P[i];
        if (!p.solid || !near(p)) continue;
        const d = solidDist(p, x, y, z);
        if (d < best) best = d;
      }
      return best;
    },
    distance(x, y, z, out) {
      let best = Infinity;
      for (let i = 0; i < P.length; i++) {
        const p = P[i], lo = p.lo, hi = p.hi;
        const ox = x < lo[0] ? lo[0] - x : x > hi[0] ? x - hi[0] : 0;
        const oy = y < lo[1] ? lo[1] - y : y > hi[1] ? y - hi[1] : 0;
        const oz = z < lo[2] ? lo[2] - z : z > hi[2] ? z - hi[2] : 0;
        const lb = ox * ox + oy * oy + oz * oz;
        if (best <= 0 ? lb > 0 : lb >= best * best) continue;
        const d = sdf(p, x, y, z);
        if (d < best) { best = d; out[0] = g[0]; out[1] = g[1]; out[2] = g[2]; }
      }
      return best;
    },
    /* Plain signed distance and normal of one primitive, for a seal's surface */
    distanceTo(i, x, y, z, out) {
      const p = P[i];
      if (!p) return NaN;
      const d = sdf(p, x, y, z, true);
      out[0] = g[0]; out[1] = g[1]; out[2] = g[2];
      return d;
    },
  };
  return api;
}

function rot(q, x, y, z, out) {
  const [qx, qy, qz, qw] = q;
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + (qy * tz - qz * ty);
  out[1] = y + qw * ty + (qz * tx - qx * tz);
  out[2] = z + qw * tz + (qx * ty - qy * tx);
  return out;
}

function rotInv(q, x, y, z, out) {
  const qx = -q[0], qy = -q[1], qz = -q[2], qw = q[3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + (qy * tz - qz * ty);
  out[1] = y + qw * ty + (qz * tx - qx * tz);
  out[2] = z + qw * tz + (qx * ty - qy * tx);
  return out;
}
