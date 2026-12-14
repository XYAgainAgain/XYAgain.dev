/* Arm-on-arm contact, THREE-free: segment bounds, closest points, and the pushes that keep arms from passing through each other. */

import { len3 } from './arm-chain-core.js';

/* Closest points between segments p0p1 and q0q1 (Ericson, Real-Time Collision Detection 5.1.9). Writes s and t,
   the parameters along each, into out[0], out[1]; returns the squared distance. */
export function segSegClosest(p0x, p0y, p0z, p1x, p1y, p1z, q0x, q0y, q0z, q1x, q1y, q1z, out) {
  const d1x = p1x - p0x, d1y = p1y - p0y, d1z = p1z - p0z;
  const d2x = q1x - q0x, d2y = q1y - q0y, d2z = q1z - q0z;
  const rx = p0x - q0x, ry = p0y - q0y, rz = p0z - q0z;
  const a = d1x * d1x + d1y * d1y + d1z * d1z, e = d2x * d2x + d2y * d2y + d2z * d2z, f = d2x * rx + d2y * ry + d2z * rz;
  let s, t;
  if (a <= 1e-14 && e <= 1e-14) { s = 0; t = 0; }
  else if (a <= 1e-14) { s = 0; t = clamp01(f / e); }
  else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-14) { t = 0; s = clamp01(-c / a); }
    else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z, den = a * e - b * b;
      s = den > 1e-14 ? clamp01((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp01(-c / a); } else if (t > 1) { t = 1; s = clamp01((b - c) / a); }
    }
  }
  out[0] = s; out[1] = t;
  const dx = p0x + d1x * s - q0x - d2x * t, dy = p0y + d1y * s - q0y - d2y * t, dz = p0z + d1z * s - q0z - d2z * t;
  return dx * dx + dy * dy + dz * dz;
}

function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }

const BLOCK = 4;

/* State for arm-on-arm contact: per-segment and per-block bounds, and for every segment pair the side each lay on
   last tick, which is what catches a crossing the closest points alone would read backward. */
export function makeArmContact(arms) {
  const count = arms.length, S = (arms[0]?.n ?? 1) - 1, NS = count * S, blocks = Math.ceil(S / BLOCK);
  return {
    count, S, NS, blocks,
    seg: new Float64Array(NS * 6), blk: new Float64Array(count * blocks * 6), box: new Float64Array(count * 6),
    side: new Int8Array(NS * NS), stamp: new Int32Array(NS * NS).fill(-2),
    // Segments whose sucker side lay against another arm (or another part of the same one) in the recording round.
    touch: new Uint8Array(NS), touchGap: 0.003, faceCos: 0,
    tick: 0, crossings: 0, pushes: 0, _st: [0, 0],
  };
}

function boundSegments(arms, st, pad) {
  const { S, blocks, seg, blk, box } = st;
  for (let a = 0; a < arms.length; a++) {
    const X = arms[a].X, R = arms[a].rad;
    const bo = a * 6;
    box[bo] = box[bo + 1] = box[bo + 2] = Infinity; box[bo + 3] = box[bo + 4] = box[bo + 5] = -Infinity;
    for (let b = 0; b < blocks; b++) {
      const k = (a * blocks + b) * 6;
      blk[k] = blk[k + 1] = blk[k + 2] = Infinity; blk[k + 3] = blk[k + 4] = blk[k + 5] = -Infinity;
    }
    for (let i = 0; i < S; i++) {
      const o = (a * S + i) * 6, r = Math.max(R[i], R[i + 1]) + pad, kb = (a * blocks + ((i / BLOCK) | 0)) * 6;
      for (let c = 0; c < 3; c++) {
        const p = X[i * 3 + c], q = X[i * 3 + 3 + c];
        const lo = (p < q ? p : q) - r, hi = (p > q ? p : q) + r;
        seg[o + c] = lo; seg[o + 3 + c] = hi;
        if (lo < blk[kb + c]) blk[kb + c] = lo;
        if (hi > blk[kb + 3 + c]) blk[kb + 3 + c] = hi;
        if (lo < box[bo + c]) box[bo + c] = lo;
        if (hi > box[bo + 3 + c]) box[bo + 3 + c] = hi;
      }
    }
  }
}

function overlaps(A, a, B, b) {
  return A[a] <= B[b + 3] && B[b] <= A[a + 3] && A[a + 1] <= B[b + 4] && B[b + 1] <= A[a + 4] && A[a + 2] <= B[b + 5] && B[b + 2] <= A[a + 5];
}

/* Touching segments are pushed apart along their closest points, so they slide; a pair that swapped sides since last
   tick goes back to its old side. mode 0 resolves, 1 also records sides, 2 only measures; returns the worst overlap. */
export function separateArms(arms, knobs, st, mode = 1) {
  const { S, NS, blocks, seg, blk, box, side, stamp } = st;
  const pin = knobs.pin, skip = knobs.selfSkip, margin = knobs.contactMargin, tick = st.tick, o = st._st;
  boundSegments(arms, st, margin / 2);
  if (mode === 1) st.touch.fill(0);
  let worst = 0;
  for (let a = 0; a < arms.length; a++) {
    const A = arms[a], X = A.X, RA = A.rad;
    for (let b = a; b < arms.length; b++) {
      if (!overlaps(box, a * 6, box, b * 6)) continue;
      const B = arms[b], Y = B.X, RB = B.rad;
      for (let ba = 0; ba < blocks; ba++) {
        for (let bb = a === b ? ba : 0; bb < blocks; bb++) {
          if (!overlaps(blk, (a * blocks + ba) * 6, blk, (b * blocks + bb) * 6)) continue;
          const i1 = Math.min(S, (ba + 1) * BLOCK), j1 = Math.min(S, (bb + 1) * BLOCK);
          for (let i = ba * BLOCK; i < i1; i++) {
            for (let j = bb * BLOCK; j < j1; j++) {
              if (a === b && j <= i + skip) continue;
              if (i < pin && j < pin) continue;
              if (!overlaps(seg, (a * S + i) * 6, seg, (b * S + j) * 6)) continue;
              const p = i * 3, q = j * 3;
              const d2 = segSegClosest(X[p], X[p + 1], X[p + 2], X[p + 3], X[p + 4], X[p + 5], Y[q], Y[q + 1], Y[q + 2], Y[q + 3], Y[q + 4], Y[q + 5], o);
              const s = o[0], t = o[1];
              const min = RA[i] * (1 - s) + RA[i + 1] * s + RB[j] * (1 - t) + RB[j + 1] * t;
              const d = Math.sqrt(d2);
              const near = d < min + margin;
              if (!near) continue;
              if (mode === 1 && d < min + st.touchGap && d > 1e-9) armTouch(st, A, a * S + i, i, X, p, B, b * S + j, j, Y, q, s, t, d);
              // The side B lies on across both segments' common normal: it flips only if one passed through the other.
              const ax = X[p + 3] - X[p], ay = X[p + 4] - X[p + 1], az = X[p + 5] - X[p + 2];
              const bx = Y[q + 3] - Y[q], by = Y[q + 4] - Y[q + 1], bz = Y[q + 5] - Y[q + 2];
              let cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
              const cl = len3(cx, cy, cz), crossOk = cl > 0.05 * len3(ax, ay, az) * len3(bx, by, bz);
              if (crossOk) { cx /= cl; cy /= cl; cz /= cl; }
              const sd = crossOk ? (Y[q] - X[p]) * cx + (Y[q + 1] - X[p + 1]) * cy + (Y[q + 2] - X[p + 2]) * cz : 0;
              // Only an X, closest points inside both segments, has a side: two arms lying side by side flip the
              // normal just by turning through parallel, and a tip slipping past the other's line goes around it.
              const inside = s > 0.02 && s < 0.98 && t > 0.02 && t < 0.98;
              const sign = inside ? (sd > 0 ? 1 : sd < 0 ? -1 : 0) : 0;
              const gid = (a * S + i) * NS + (b * S + j);
              const was = stamp[gid] === tick - 1 ? side[gid] : 0;
              const crossed = mode !== 2 && was !== 0 && sign !== 0 && sign !== was;
              let nx, ny, nz, dist;
              const vx = Y[q] + bx * t - X[p] - ax * s, vy = Y[q + 1] + by * t - X[p + 1] - ay * s, vz = Y[q + 2] + bz * t - X[p + 2] - az * s;
              if (crossed) { nx = was * cx; ny = was * cy; nz = was * cz; dist = vx * nx + vy * ny + vz * nz; st.crossings++; }
              else if (d < min) {
                if (d > 1e-9) { nx = vx / d; ny = vy / d; nz = vz / d; }
                else if (crossOk) { nx = cx; ny = cy; nz = cz; }
                else { nx = 0; ny = 1; nz = 0; }
                dist = d;
              }
              if (mode === 1) { side[gid] = crossed ? was : sign; stamp[gid] = tick; }
              if (nx === undefined) continue;
              const over = min - dist;
              if (over > worst) worst = over;
              if (mode === 2) continue;
              const wa0 = i < pin ? 0 : 1, wa1 = i + 1 < pin ? 0 : 1, wb0 = j < pin ? 0 : 1, wb1 = j + 1 < pin ? 0 : 1;
              const ga0 = 1 - s, ga1 = s, gb0 = 1 - t, gb1 = t;
              const den = wa0 * ga0 * ga0 + wa1 * ga1 * ga1 + wb0 * gb0 * gb0 + wb1 * gb1 * gb1;
              // A contact sitting almost on a pinned end would need an enormous push on the free one.
              if (den < 0.05) continue;
              // No point moves farther than the overlap itself, or a push near one end could throw it through a wall.
              const lam = Math.min(over / den, over / Math.max(wa0 * ga0, wa1 * ga1, wb0 * gb0, wb1 * gb1));
              X[p] -= nx * lam * wa0 * ga0; X[p + 1] -= ny * lam * wa0 * ga0; X[p + 2] -= nz * lam * wa0 * ga0;
              X[p + 3] -= nx * lam * wa1 * ga1; X[p + 4] -= ny * lam * wa1 * ga1; X[p + 5] -= nz * lam * wa1 * ga1;
              Y[q] += nx * lam * wb0 * gb0; Y[q + 1] += ny * lam * wb0 * gb0; Y[q + 2] += nz * lam * wb0 * gb0;
              Y[q + 3] += nx * lam * wb1 * gb1; Y[q + 4] += ny * lam * wb1 * gb1; Y[q + 5] += nz * lam * wb1 * gb1;
              st.pushes++;
            }
          }
        }
      }
    }
  }
  return worst;
}

/* Flag either segment whose sucker side, squared off its solved direction, faces the other across their closest points. */
function armTouch(st, A, ga, i, X, p, B, gb, j, Y, q, s, t, d) {
  const ax = X[p + 3] - X[p], ay = X[p + 4] - X[p + 1], az = X[p + 5] - X[p + 2];
  const bx = Y[q + 3] - Y[q], by = Y[q + 4] - Y[q + 1], bz = Y[q + 5] - Y[q + 2];
  const nx = (Y[q] + bx * t - X[p] - ax * s) / d, ny = (Y[q + 1] + by * t - X[p + 1] - ay * s) / d, nz = (Y[q + 2] + bz * t - X[p + 2] - az * s) / d;
  if (facing(A.SK, i, ax, ay, az, nx, ny, nz) > st.faceCos) st.touch[ga] = 1;
  if (facing(B.SK, j, bx, by, bz, -nx, -ny, -nz) > st.faceCos) st.touch[gb] = 1;
}

/* Cosine between segment j's sucker side, with its component along the solved direction (dx, dy, dz) removed, and unit n. */
export function facing(SK, j, dx, dy, dz, nx, ny, nz) {
  let sx = SK[j * 3], sy = SK[j * 3 + 1], sz = SK[j * 3 + 2];
  const dl2 = dx * dx + dy * dy + dz * dz;
  if (dl2 > 1e-18) { const c = (sx * dx + sy * dy + sz * dz) / dl2; sx -= c * dx; sy -= c * dy; sz -= c * dz; }
  const sl = len3(sx, sy, sz);
  return sl > 1e-9 ? (sx * nx + sy * ny + sz * nz) / sl : -1;
}
