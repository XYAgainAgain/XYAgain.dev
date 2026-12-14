import { len3 } from './arm-chain-core.js';
import { bodyRadius } from './arm-body-core.js';

/* The contact pieces an arm's chain and a rod arm's body chain share, over a chain state c: knobs, X, rad, frame, and the
   scratch and flags below. None of them re-seats a length or clamps a bend, so a rod's own dynamics keep those. */

/* Tell a world that can narrow its search (focus) which part of it chain c can touch: its points X, grown by pad. */
export function focusChain(c, world, pad) {
  if (!world?.focus) return;
  const X = c.X, lo = c._lo ??= [0, 0, 0], hi = c._hi ??= [0, 0, 0], F = c.frame.p;
  for (let a = 0; a < 3; a++) { lo[a] = F[a]; hi[a] = F[a]; }
  for (let i = 0; i < X.length; i += 3) {
    for (let a = 0; a < 3; a++) { const v = X[i + a]; if (v < lo[a]) lo[a] = v; else if (v > hi[a]) hi[a] = v; }
  }
  if (!Number.isFinite(lo[0] + lo[1] + lo[2] + hi[0] + hi[1] + hi[2])) { world.unfocus(); return; }
  for (let a = 0; a < 3; a++) { lo[a] -= pad; hi[a] += pad; }
  world.focus(lo, hi);
}

function markTouched(c, i) { if (i < c._hit) c._hit = i; if (c._touched) c._touched[i] = 1; }

/* A loose thing (a toy) that moved into the point pushes it out no more than one check's step at a time: the arm
   yields over a few ticks, pushing the toy away meanwhile, instead of being thrown off it at once. */
function yieldPen(c, i, pen, world) { return pen > 0 && world.loose ? Math.min(pen, c.rad[i] * c.knobs.sweepStep) : pen; }

// Whether penAt's deepest push was a berth's, and whether the last push in travelPoint's stop was (c._n keeps its
// normal), for a chain that keeps a _berth record of what berths account for in each point's correction.
let penBerth = false, nBerth = false;
function addBerth(b, i, n, s) { b[i * 3] += n[0] * s; b[i * 3 + 1] += n[1] * s; b[i * 3 + 2] += n[2] * s; }

/* Deepest penetration of point i's sphere at (x, y, z) into the world or her body, its outward normal into out. */
function penAt(c, i, x, y, z, world, body, out) {
  let best = 0;
  penBerth = false;
  if (world) { const p = yieldPen(c, i, world.collide(x, y, z, c.rad[i], out, i), world); if (p > 0) { best = p; penBerth = world.berthHit === true; } }
  if (body && i > 0) {
    const nb = c._nb ??= [0, 0, 0], p = body.collide(x, y, z, bodyRadius(c.rad[i], i, c.knobs.bodySkip), nb);
    if (p > best) { best = p; out[0] = nb[0]; out[1] = nb[1]; out[2] = nb[2]; penBerth = false; }
  }
  return best;
}

/* Point i's sphere at (x, y, z) pushed out of every solid it is in, a few rounds for a corner, into q; whether it moved. */
function outOf(c, i, x, y, z, world, body, q) {
  const n = c._n, bv = c._berth;
  let moved = false;
  for (let round = 0; round < 3; round++) {
    const pen = penAt(c, i, x, y, z, world, body, n);
    if (!(pen > 0)) break;
    nBerth = penBerth;
    if (penBerth && bv) addBerth(bv, i, n, pen);
    x += n[0] * pen; y += n[1] * pen; z += n[2] * pen; moved = true;
  }
  q[0] = x; q[1] = y; q[2] = z;
  return moved;
}

/* Push point i of chain c out of the world and her body; returns whether it moved, with the summed push direction in _push3. */
export function projectPoint(c, i, world, body) {
  const X = c.X, r = c.rad[i], nrm = c._n, acc = c._push3 ??= [0, 0, 0];
  acc[0] = 0; acc[1] = 0; acc[2] = 0;
  let any = false;
  for (let round = 0; round < 3; round++) {
    let moved = false;
    if (world) {
      const pen = yieldPen(c, i, world.collide(X[i * 3], X[i * 3 + 1], X[i * 3 + 2], r, nrm, i), world);
      if (pen > 0) {
        X[i * 3] += nrm[0] * pen; X[i * 3 + 1] += nrm[1] * pen; X[i * 3 + 2] += nrm[2] * pen;
        acc[0] += nrm[0]; acc[1] += nrm[1]; acc[2] += nrm[2]; moved = true;
        if (c._berth && world.berthHit === true) addBerth(c._berth, i, nrm, pen);
      }
    }
    if (body && i > 0) {
      const pen = body.collide(X[i * 3], X[i * 3 + 1], X[i * 3 + 2], bodyRadius(r, i, c.knobs.bodySkip), nrm);
      if (pen > 0) { X[i * 3] += nrm[0] * pen; X[i * 3 + 1] += nrm[1] * pen; X[i * 3 + 2] += nrm[2] * pen; acc[0] += nrm[0]; acc[1] += nrm[1]; acc[2] += nrm[2]; moved = true; }
    }
    if (!moved) break;
    any = true;
  }
  if (any) markTouched(c, i);
  return any;
}

/* Carry point i of chain c from (x, y, z) toward the place now in X, never into a solid: sampled at sweepStep of its
   radius, stopped at the first penetration, then slid along that surface with what is left of the move. */
export function travelPoint(c, i, world, body, x, y, z) {
  const k = c.knobs, X = c.X, o = i * 3, n = c._n, r = c.rad[i], q = c._q3 ??= [0, 0, 0];
  const tx = X[o], ty = X[o + 1], tz = X[o + 2];
  // A start something moved into (her body, a toy) is met by the first check along the way, as shallow as its move.
  let mx = tx - x, my = ty - y, mz = tz - z, hit = false, pen = 0;
  const step = Math.max(1e-3, r * k.sweepStep);
  for (let leg = 0; leg < k.sweepLegs; leg++) {
    const m = len3(mx, my, mz);
    let cnt = Math.max(1, Math.ceil(m / step));
    // A move longer than sweepMax checks goes only as far as it was checked; the rest is next tick's.
    if (cnt > k.sweepMax) { const f = k.sweepMax * step / m; mx *= f; my *= f; mz *= f; cnt = k.sweepMax; c._short = true; }
    let stopped = false;
    for (let s = 1; s <= cnt; s++) {
      const f = s / cnt, sx = x + mx * f, sy = y + my * f, sz = z + mz * f;
      pen = penAt(c, i, sx, sy, sz, world, body, n);
      if (!(pen > 0)) continue;
      const bv = c._berth;
      nBerth = penBerth;
      if (penBerth && bv) addBerth(bv, i, n, pen);
      // Out on the side it came in, then the rest of the move loses its part into the surface.
      x = sx + n[0] * pen; y = sy + n[1] * pen; z = sz + n[2] * pen;
      if (outOf(c, i, x, y, z, world, body, q)) { x = q[0]; y = q[1]; z = q[2]; }
      const rx = mx * (1 - f), ry = my * (1 - f), rz = mz * (1 - f), into = rx * n[0] + ry * n[1] + rz * n[2];
      mx = rx; my = ry; mz = rz;
      if (into < 0) {
        mx -= into * n[0]; my -= into * n[1]; mz -= into * n[2];
        // The cut belongs to the surface whose push came last, as its normal is the one cut along.
        if (nBerth && bv) addBerth(bv, i, n, -into);
      }
      stopped = true; hit = true;
      break;
    }
    if (!stopped) { x += mx; y += my; z += mz; mx = my = mz = 0; break; }
  }
  X[o] = x; X[o + 1] = y; X[o + 2] = z;
  if (hit) markTouched(c, i);
  return hit;
}

export { penAt };
