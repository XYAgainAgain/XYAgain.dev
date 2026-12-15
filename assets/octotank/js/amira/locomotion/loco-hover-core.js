
export const HOVER_KNOBS = {
  hover: true,
  holdSlow: 0.12,         // m
  hoverCost: 0.05,        // Oxygen debt/s
  hoverBudget: 0.25,      // Oxygen debt per hold
  lookR: 0.2,             // m
  lookRise: 0.06,         // m
  pauseRate: 0.6,         // 1/s at full novelty
  pauseLeak: 0.3,         // 1/s
  armRoom: 0.04,          // m of clearance along the arm sweep
  armBack: 0.4,
  armDrop: 0.3,
};

export function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }

export function holdSpeed(dist, k = HOVER_KNOBS) { return clamp(dist / Math.max(1e-3, k.holdSlow), 0, 1); }

export function hoverRoom(q, back, space, k = HOVER_KNOBS) {
  const bl = Math.hypot(back[0], back[2]), bx = bl > 1e-6 ? back[0] / bl : 0, bz = bl > 1e-6 ? back[2] / bl : 0;
  for (const f of [1 / 3, 2 / 3, 1]) {
    const s = k.armBack * f;
    if (!(space(q[0] + bx * s, q[1], q[2] + bz * s) >= k.armRoom)) return false;
    if (!(space(q[0] + bx * s, q[1] - k.armDrop * f, q[2] + bz * s) >= k.armRoom)) return false;
  }
  return space(q[0], q[1] - k.armDrop, q[2]) >= k.armRoom;
}

/* Returns the first clear station, or null. `need` is body clearance in m. */
export function lookStation(p, c, space, need, ceil, k = HOVER_KNOBS, bearings = 12) {
  let fx = c[0] - p[0], fz = c[2] - p[2];
  const f = Math.hypot(fx, fz);
  if (f > 1e-6) { fx /= f; fz /= f; } else { fx = 1; fz = 0; }
  const base = Math.atan2(fz, fx);
  for (const dy of [k.lookRise, 0, 2 * k.lookRise, -k.lookRise, -2 * k.lookRise, -3 * k.lookRise]) {
    for (let i = 0; i < bearings; i++) {
      const step = Math.ceil(i / 2) * (i % 2 ? 1 : -1), th = base + (step * 2 * Math.PI) / bearings;
      const q = [p[0] + Math.cos(th) * k.lookR, p[1] + dy, p[2] + Math.sin(th) * k.lookR];
      if (q[1] <= ceil && space(q[0], q[1], q[2]) >= need && hoverRoom(q, [c[0] - q[0], 0, c[2] - q[2]], space, k)) return q;
    }
  }
  return null;
}

/* Pull and novelty are both 0–1. A pull of 1 triggers a pause. */
export function pausePull(pull, novelty, dt, k = HOVER_KNOBS) {
  const n = clamp(Number.isFinite(novelty) ? novelty : 0, 0, 1);
  const p = (Number.isFinite(pull) ? pull : 0) + (n > 0 ? k.pauseRate * n : -k.pauseLeak) * dt;
  return clamp(p, 0, 1);
}
