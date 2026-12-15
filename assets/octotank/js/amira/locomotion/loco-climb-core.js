import { LOCO_KNOBS, surfaceMode, clamp } from './locomotion-core.js';

/* THREE-free climb math; driven by loco-climb.js. */

export { surfaceMode };

export const CLIMB_KNOBS = {
  reachAhead: 0.35,       // m
  holdTol: 0.06,          // m
  snapMax: 0.15,          // m
  ellMinFloor: 0.08,      // m
  ellMinShare: 0.4,       // fraction of arm rest length
  behindTol: 0.02,        // m
  holdSafety: 3,          // multiple of weightN
  minWallHolds: 2,
  weightN: 0.7,           // N in water; Locomotion overrides from body
  domeWall: 0.25,
  pullStallT: 3,          // s
  wallStandMax: 0.12,     // m
  standH: 0.08,           // m
  wallReach: 0.2,         // m
  spareHolds: 1,
  stationSpan: 0,         // max root-to-foot elongation before release (0 = off)
  stationHold: true,
  stationRelease: 'never', // 'never' | 'spare'
};

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function ellMin(len0, seg, k = CLIMB_KNOBS) {
  let s = 0;
  for (let j = 0; j <= seg && j < len0.length; j++) s += len0[j];
  return Math.max(k.ellMinFloor, k.ellMinShare * s);
}

/* u runs hold → root, so ahead holds give negative rate. */
export function pullRate(speed, d, u) { return speed * dot(d, u); }

export function holdAhead(A, p, d) { return (A[0] - p[0]) * d[0] + (A[1] - p[1]) * d[1] + (A[2] - p[2]) * d[2]; }

// Only lost contact forces a release; the hold safety rule can defer other endings.
export function pullRelease({ ell, min, max = Infinity, ahead, lostT, grace, t, tMax }, k = CLIMB_KNOBS) {
  if (lostT > grace) return 'lost';
  if (ell <= min) return 'short';
  if (ell >= max) return 'full';
  if (ahead < -k.behindTol) return 'behind';
  if (t > tMax) return 'long';
  return null;
}

export function releaseSafe(force, holding, a, steep = true, k = CLIMB_KNOBS) {
  if (!steep) return true;
  let n = 0, f = 0;
  for (let i = 0; i < holding.length; i++) {
    if (i === a || !holding[i]) continue;
    n++;
    f += Math.max(0, force[i] || 0);
  }
  return n >= k.minWallHolds && f >= k.holdSafety * k.weightN;
}

/* Writes [holds, forceN, pulls] from live wall contacts near each held arm's anchor. */
export function liveHolds(a, held, seg, lists, counts, pulling = null, k = CLIMB_KNOBS, out = [0, 0, 0]) {
  out[0] = out[1] = out[2] = 0;
  for (let b = 0; b < held.length; b++) {
    if (b === a || !held[b]) continue;
    const list = lists[b], c = counts[b] ?? 0;
    let fb = 0;
    for (let i = 0; i < c; i++) { const o = list[i]; if (Math.abs(o.seg - seg[b]) <= 1 && !(o.n[1] > k.floorCos)) fb += Math.max(0, o.force || 0); }
    if (fb > 0) { out[0]++; out[1] += fb; if (pulling?.[b]) out[2]++; }
  }
  return out;
}

export function spanRelease(mode, h, steep, k = CLIMB_KNOBS) {
  if (mode !== 'spare') return false;
  if (!steep) return true;
  return h[0] >= k.minWallHolds && h[1] >= k.holdSafety * k.weightN && stationSpare(h[0] + 1, h[2], k);
}

/* Require active pull + spare so freed arm doesn't re-plant at the sagged spot. */
export function stationSpare(walls, pulls, k = CLIMB_KNOBS) { return pulls > 0 && walls > k.minWallHolds + k.spareHolds; }

export function supportNormal(anchorN, holding, fallback, out) {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < holding.length; i++) {
    if (!holding[i]) continue;
    x += anchorN[i * 3]; y += anchorN[i * 3 + 1]; z += anchorN[i * 3 + 2];
  }
  const l = Math.hypot(x, y, z);
  if (l > 1e-6 && Number.isFinite(l)) { out[0] = x / l; out[1] = y / l; out[2] = z / l; }
  else { out[0] = fallback[0]; out[1] = fallback[1]; out[2] = fallback[2]; }
  return out;
}

export function wallHolds(anchorN, holding, k = LOCO_KNOBS) {
  let n = 0;
  for (let i = 0; i < holding.length; i++) if (holding[i] && !(anchorN[i * 3 + 1] > k.floorCos)) n++;
  return n;
}

/* Arrival in wall plane (unit n), ignoring normal offset within nMax. */
export function arrivedWall(c, t, n, r, nMax = Infinity) {
  const vx = c[0] - t[0], vy = c[1] - t[1], vz = c[2] - t[2], along = vx * n[0] + vy * n[1] + vz * n[2];
  if (Math.abs(along) > nMax) return false;
  return Math.hypot(vx - along * n[0], vy - along * n[1], vz - along * n[2]) <= r;
}

export function pullUsefulness(n, up, d) {
  const a = dot(n, up), bx = n[0] - a * up[0], by = n[1] - a * up[1], bz = n[2] - a * up[2], l = Math.hypot(bx, by, bz);
  if (!(l > 1e-6)) return 0;
  return (bx * d[0] + by * d[1] + bz * d[2]) / l;
}

export function reachPoint(c, d, distance, out, nrm, k = CLIMB_KNOBS) {
  out[0] = c[0] + d[0] * k.reachAhead; out[1] = c[1] + d[1] * k.reachAhead; out[2] = c[2] + d[2] * k.reachAhead;
  if (!snap(out, distance, nrm, k)) return null;
  return holdAhead(out, c, d) > 0 ? out : null;
}

function snap(out, distance, nrm, k) {
  let moved = 0;
  for (let it = 0; it < 4; it++) {
    const s = distance(out[0], out[1], out[2], nrm);
    if (!Number.isFinite(s)) return false;
    out[0] -= nrm[0] * s; out[1] -= nrm[1] * s; out[2] -= nrm[2] * s;
    moved += Math.abs(s);
    if (Math.abs(s) < 1e-5) break;
  }
  return moved <= k.snapMax && Number.isFinite(out[0] + out[1] + out[2]);
}

/* Writes nearest non-floor surface point W and normal n; false on floor. */
export function wallAt(P, distance, W, n, k = LOCO_KNOBS) {
  const s = distance(P[0], P[1], P[2], n);
  if (!Number.isFinite(s) || n[1] > k.floorCos) return false;
  W[0] = P[0] - n[0] * s; W[1] = P[1] - n[1] * s; W[2] = P[2] - n[2] * s;
  return true;
}

/* Reach along wall plane toward T, avoiding turning off the glass near target. */
export function wallReachPoint(c, T, W, n, distance, out, nrm, k = CLIMB_KNOBS) {
  const h = (c[0] - W[0]) * n[0] + (c[1] - W[1]) * n[1] + (c[2] - W[2]) * n[2];
  if (!(h > -k.holdTol && h < k.reachAhead)) return null;
  const vx = T[0] - c[0], vy = T[1] - c[1], vz = T[2] - c[2], a = vx * n[0] + vy * n[1] + vz * n[2];
  let tx = vx - a * n[0], ty = vy - a * n[1], tz = vz - a * n[2];
  const l = Math.hypot(tx, ty, tz), hp = Math.max(0, h), s = Math.sqrt(k.reachAhead * k.reachAhead - hp * hp);
  if (!(l > 1e-6)) return null;
  tx /= l; ty /= l; tz /= l;
  out[0] = c[0] - n[0] * h + tx * s; out[1] = c[1] - n[1] * h + ty * s; out[2] = c[2] - n[2] * h + tz * s;
  if (!snap(out, distance, nrm, k)) return null;
  return (out[0] - c[0]) * tx + (out[1] - c[1]) * ty + (out[2] - c[2]) * tz > 0 ? out : null;
}

export function domeShare(walls, k = CLIMB_KNOBS) { return walls >= 2 ? clamp(k.domeWall, 0, 1) : 1; }
