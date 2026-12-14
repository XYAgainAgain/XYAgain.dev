/* The feeling wrap, THREE-free: before a lift, the arm touching a thing coils on around it as far as its joints turn. */

import { PERCH_KNOBS, wrapPath, wrapOffset, turnCap } from '../locomotion/loco-perch-core.js';

export const FEEL_KNOBS = {
  segs: 3,              // sealed segments that make an inspect's wrap hold, or every segment the coil covers if fewer
  playSegs: 2,
  feelMax: 6,           // s
  lost: 1,              // s without a touch on the thing before a feel gives up
  playMax: 2,           // s
  arc: 0.8,             // share of arm length where a reach meant to wrap meets the thing; mid-arm joints can't coil a toy
  zone: 0.65,           // share of arm length past which a touch can start a coil
  raise: 1.4,           // rad each coiling joint may bend, as a fetch's folds raise theirs
  jointShare: 1,        // placed geometry, so past the muscle map's 0.7
  gap: -0.002,          // m; pressed in less than a perch's wrapGap, since a deeper press shoves a loose thing away
  mid: 0.25,            // the coil's stiffness at its start and tip, as WRAP_KNOBS' wrapMid and wrapTip
  tip: 0.04,
  minCover: 2,          // segments a coil must cover; fewer, the arm carries the thing as it touches it
  liftMax: 0.1,         // m a coil carries the thing toward her eye, at most
  liftSpeed: 0.03,      // m/s; slow enough for a grip's force to grow with the load
  setDown: 0.005,       // m above where it lay that the coil sets it back
};
const pathKnobs = () => ({ ...PERCH_KNOBS, jointShare: FEEL_KNOBS.jointShare, wrapGap: FEEL_KNOBS.gap });

/* The arm as it lies up to its touch (`lead`, nLead points past the root), then a coil from surface point s along t.
   { path, cover, mid, from, lead } or null; `arm` is { length, arc0, lim, rad(arc) }. */
export function feelPath(dist, lead, nLead, s, n, t, used, arm, k = pathKnobs()) {
  const left = arm.length - used;
  if (!(left > 0.03)) return null;
  const lim = Float64Array.from(arm.lim, (l, j) => (j > nLead ? Math.max(l, FEEL_KNOBS.raise) : l));
  const coil = wrapPath(dist, s, n, t, left, (l) => wrapOffset(arm.rad(used + l), k), k, (l) => turnCap(arm.arc0, lim, used, k, used + l + 0.02));
  const cover = coil && coil.count >= 2 ? coverSegs(arm.arc0, used, coil.len) : 0;
  if (cover < FEEL_KNOBS.minCover) return null;
  const count = nLead + coil.count, pts = new Float64Array(count * 3), nrm = new Float64Array(count * 3);
  pts.set(lead.subarray(0, nLead * 3), 0); pts.set(coil.pts.subarray(0, coil.count * 3), nLead * 3);
  for (let i = 0; i < nLead; i++) nrm.set(coil.nrm.subarray(0, 3), i * 3);
  nrm.set(coil.nrm.subarray(0, coil.count * 3), nLead * 3);
  return { path: { pts, nrm, count }, cover, mid: nLead + Math.floor(coil.count / 2), from: nLead + 1, lead: nLead };
}

function turn(q, x, y, z, out, o, inv = false) {
  const qx = inv ? -q[0] : q[0], qy = inv ? -q[1] : q[1], qz = inv ? -q[2] : q[2], w = q[3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[o] = x + w * tx + qy * tz - qz * ty; out[o + 1] = y + w * ty + qz * tx - qx * tz; out[o + 2] = z + w * tz + qx * ty - qy * tx;
}

/* Points `from` to `count` of pts and nrm in the frame of a thing at c turned by q, so a coil can ride it as it rolls. */
export function pinTo(pts, nrm, from, count, c, q) {
  const k = count - from, p = new Float64Array(k * 3), n = new Float64Array(k * 3);
  for (let i = 0; i < k; i++) {
    const o = (from + i) * 3;
    turn(q, pts[o] - c[0], pts[o + 1] - c[1], pts[o + 2] - c[2], p, i * 3, true);
    turn(q, nrm[o], nrm[o + 1], nrm[o + 2], n, i * 3, true);
  }
  return { p, n };
}

export function followTo(pin, pts, nrm, from, c, q) {
  const k = pin.p.length / 3;
  for (let i = 0; i < k; i++) {
    const o = (from + i) * 3;
    turn(q, pin.p[i * 3], pin.p[i * 3 + 1], pin.p[i * 3 + 2], pts, o);
    pts[o] += c[0]; pts[o + 1] += c[1]; pts[o + 2] += c[2];
    turn(q, pin.n[i * 3], pin.n[i * 3 + 1], pin.n[i * 3 + 2], nrm, o);
  }
}

export function coverSegs(arc0, from, len) {
  let n = 0;
  for (let j = 0; j < arc0.length - 1; j++) { const m = (arc0[j] + arc0[j + 1]) / 2; if (m >= from && m <= from + len) n++; }
  return n;
}

export const holdNeed = (cover, want) => Math.max(1, Math.min(want, cover));
