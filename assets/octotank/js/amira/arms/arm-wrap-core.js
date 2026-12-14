/* The wrap goal, THREE-free, which arm-core.js dispatches to: an arm reaching from its root to a feature and curling its
   distal part around it along a path laid off the surface (loco-perch-core.js wrapPath), suckers in. */

import { aimSuckersAt } from './arm-plant-core.js';

export const WRAP_KNOBS = {
  wrapBase: 0.5,          // the reach to the feature's stiffness, a share of stiffBehind
  wrapMid: 0.25,          // and the wrapped part's, falling to wrapTip at the tip so contact lays the tip down
  wrapTip: 0.04,
  wrapFace: 0.05,         // m into the feature from the wrap's middle that the suckers turn toward
};

function finite3(p) { return !!p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]); }

/* A wrap goal along path { pts, nrm, count } (points off the surface, the surface's normal at each), or null if any of it is junk. */
export function makeWrap(arm, path, k = WRAP_KNOBS) {
  if (!path || !(path.count >= 2) || !path.pts || !path.nrm) return null;
  const count = path.count, pts = Float64Array.from(path.pts.subarray(0, count * 3)), nrm = Float64Array.from(path.nrm.subarray(0, count * 3));
  for (let i = 0; i < count * 3; i++) if (!Number.isFinite(pts[i] + nrm[i])) return null;
  // The suckers are turned in at the wrap's middle: twist aimed nearer the root than that has no joints with room to turn.
  const n = arm.n, m = Math.floor(count / 2) * 3;
  return {
    kind: 'wrap', t: 0, pts, nrm, count, mid: m / 3, face: [pts[m] - nrm[m] * k.wrapFace, pts[m + 1] - nrm[m + 1] * k.wrapFace, pts[m + 2] - nrm[m + 2] * k.wrapFace],
    P: new Float64Array(n * 3), ci: 0, k,
  };
}

/* Into P: from root r straight to the path's first point, along the path, then on along its last direction, one segment length
   len[j] per point. Returns the point nearest the path's start by arc. */
export function wrapChain(r, pts, count, len, P) {
  const S = len.length;
  P[0] = r[0]; P[1] = r[1]; P[2] = r[2];
  let ax = r[0], ay = r[1], az = r[2], bx = pts[0], by = pts[1], bz = pts[2], q = 0, into = 0;
  let seg = Math.hypot(bx - ax, by - ay, bz - az);
  const start = seg;
  let arc = 0, ci = 0, best = Infinity;
  for (let j = 0; j < S; j++) {
    let want = len[j];
    while (want > seg - into && q < count - 1) {
      want -= seg - into;
      ax = bx; ay = by; az = bz;
      q++;
      bx = pts[q * 3]; by = pts[q * 3 + 1]; bz = pts[q * 3 + 2];
      seg = Math.hypot(bx - ax, by - ay, bz - az); into = 0;
    }
    into += want;
    const f = seg > 1e-9 ? into / seg : 0, o = (j + 1) * 3;
    P[o] = ax + (bx - ax) * f; P[o + 1] = ay + (by - ay) * f; P[o + 2] = az + (bz - az) * f;
    arc += len[j];
    if (Math.abs(arc - start) < best) { best = Math.abs(arc - start); ci = j + 1; }
  }
  return ci;
}

/* wrapChain as target bends within the joints' limits (each spilling forward), stiff on the reach, soft toward the tip, and the
   suckers turned into the feature at the wrap's middle. No FABRIK grip. */
export function wrapTargets(arm, T, K, dt) {
  const g = arm.goal, ak = arm.knobs, k = g.k, F = arm.frame, S = arm.n - 1, P = g.P;
  if (!finite3(F.p)) return 0;
  const ci = g.ci = wrapChain(F.p, g.pts, g.count, arm.len, P);
  arm.bendsFromPoints(P, T, S, arm.lim);
  // `from`, when set, is the chain point a lead laid along the arm hands over to the wrap at.
  const sb = ak.stiffBehind, from = Math.max(1, (g.from ?? ci) - 1);
  for (let j = 0; j < S; j++) {
    if (j < from) { K[j] = sb * k.wrapBase; continue; }
    const s = (j - from) / Math.max(1, S - 1 - from);
    K[j] = Math.max(ak.stiffIdle, sb * (k.wrapMid + (k.wrapTip - k.wrapMid) * s));
  }
  const q = g.mid * 3;
  let cm = ci, best = Infinity;
  for (let i = ci; i <= S; i++) { const e = Math.hypot(P[i * 3] - g.pts[q], P[i * 3 + 1] - g.pts[q + 1], P[i * 3 + 2] - g.pts[q + 2]); if (e < best) { best = e; cm = i; } }
  aimSuckersAt(arm, g.face, cm, dt);
  return 0;
}
