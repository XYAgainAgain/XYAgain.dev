// Interior in meters.
export const TANK = { w: 2.0, h: 1.0, d: 1.0 };
export const WALL = 0.05;
// Points across and deep, shared by the simulation's grids and the drawing's.
export const SAND_GRID = { nx: 256, nz: 128 }, WAVE_GRID = { nx: 128, nz: 64 };
export const FIXED_DT = 1 / 60;
// Drop time beyond the substep cap to keep long frames from compounding.
export const MAX_SUBSTEPS = 2;
export const GRAVITY = -9.81;

// Arms and mantle cannot collide because root capsules overlap their pinned vertices.
export const LAYERS = { NON_MOVING: 0, TOYS: 1, MANTLE: 2, ARMS: 3, COUNT: 4 };

export function finite01(v, fallback) {
  const n = +v;
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;
}
