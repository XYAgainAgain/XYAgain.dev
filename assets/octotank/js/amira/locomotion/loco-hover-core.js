/* Holding station midwater without THREE or Jolt. No source gives a hover's length or cost, so every number is design. */

export const HOVER_KNOBS = {
  hover: true,            // ?holdstation=0 or ?hover=0: no holds, pauses, or looks from midwater
  holdSlow: 0.12,         // m from the held spot where her wanted speed starts falling to 0
  hoverCost: 0.05,        // oxygen debt per second of holding
  hoverBudget: 0.25,      // debt one hold may add
  lookR: 0.2,             // m off a thing she hovers to look at it
  lookRise: 0.06,         // m above a thing she looks from, room allowing
  pauseRate: 0.6,         // 1/s a pause's pull builds at, times the novelty in view; at 1 she pauses
  pauseLeak: 0.3,         // 1/s
  armRoom: 0.04,          // m of room her held arms keep, out to armBack m along her way in and armDrop m under her
  armBack: 0.4,
  armDrop: 0.3,
};

export function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }

export function holdSpeed(dist, k = HOVER_KNOBS) { return clamp(dist / Math.max(1e-3, k.holdSlow), 0, 1); }

/* Room at q for her held arms lying level along `back`. */
export function hoverRoom(q, back, space, k = HOVER_KNOBS) {
  const bl = Math.hypot(back[0], back[2]), bx = bl > 1e-6 ? back[0] / bl : 0, bz = bl > 1e-6 ? back[2] / bl : 0;
  for (const f of [1 / 3, 2 / 3, 1]) {
    const s = k.armBack * f;
    if (!(space(q[0] + bx * s, q[1], q[2] + bz * s) >= k.armRoom)) return false;
    if (!(space(q[0] + bx * s, q[1] - k.armDrop * f, q[2] + bz * s) >= k.armRoom)) return false;
  }
  return space(q[0], q[1] - k.armDrop, q[2]) >= k.armRoom;
}

/* Where she hovers to look at thing p from c: the first of a fan around it, her side first, with `need` m of room under
   `ceil` and room for her arms. Null when none has it. */
export function lookStation(p, c, space, need, ceil, k = HOVER_KNOBS, bearings = 12) {
  let fx = c[0] - p[0], fz = c[2] - p[2];
  const f = Math.hypot(fx, fz);
  if (f > 1e-6) { fx /= f; fz /= f; } else { fx = 1; fz = 0; }
  const base = Math.atan2(fz, fx);
  for (const dy of [k.lookRise, 0, 2 * k.lookRise, -k.lookRise, -2 * k.lookRise, -3 * k.lookRise]) {
    for (let i = 0; i < bearings; i++) {
      // Nearest her bearing first, alternating sides outward.
      const step = Math.ceil(i / 2) * (i % 2 ? 1 : -1), th = base + (step * 2 * Math.PI) / bearings;
      const q = [p[0] + Math.cos(th) * k.lookR, p[1] + dy, p[2] + Math.sin(th) * k.lookR];
      if (q[1] <= ceil && space(q[0], q[1], q[2]) >= need && hoverRoom(q, [c[0] - q[0], 0, c[2] - q[2]], space, k)) return q;
    }
  }
  return null;
}

/* The pull 0–1 after dt at `novelty` 0–1 in view, 0 for none; at 1 she pauses. */
export function pausePull(pull, novelty, dt, k = HOVER_KNOBS) {
  const n = clamp(Number.isFinite(novelty) ? novelty : 0, 0, 1);
  const p = (Number.isFinite(pull) ? pull : 0) + (n > 0 ? k.pauseRate * n : -k.pauseLeak) * dt;
  return clamp(p, 0, 1);
}
