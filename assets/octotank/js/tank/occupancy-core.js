// THREE-free contact shadow math; mirrors occupancy.js TSL formulas.

export const OCCUPANCY_KNOBS = {
  enabled: true,
  resolution: 512,      // texels along x (square texels)
  hz: 0,                // 0 = every tick
  taps: 5,              // 1 or 5
  strength: 1,
  contactDirect: 0.25,  // 0–1; share dimming direct light
  fade: 0.08,           // m
  rockRoofs: true,
};

export const CONTACT_SHAPE = {
  sunk: 0.03,           // m below receiver
  near: 0.004,          // m
  far: 0.03,            // m
  rise: 0.06,
  outside: 0.015,       // m; outside silhouette
};
const DEFAULTS = { ...OCCUPANCY_KNOBS, ...CONTACT_SHAPE };

export const OCCUPANCY_RUNGS = {
  top: { enabled: true, resolution: 512, taps: 5, hz: 0 },
  middle: { enabled: true, resolution: 256, taps: 1, hz: 30 },
  floor: { enabled: false },
};

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export function occupancySize(resolution, w, d) {
  const width = Math.max(32, Math.min(2048, Math.round(resolution) || OCCUPANCY_KNOBS.resolution));
  return { width, height: Math.max(16, Math.round(width * d / w)) };
}

export function contactFalloff(gap, k = DEFAULTS) {
  if (!Number.isFinite(gap)) return 0;
  if (gap >= 0) { const t = 1 - clamp01(gap / k.fade); return t * t; }
  return smoothstep(-k.sunk, -k.sunk / 3, gap);
}

export function tapRadius(gap, coverage, k = DEFAULTS) {
  const inside = k.near + (k.far - k.near) * clamp01((Number.isFinite(gap) ? gap : 0) / k.rise);
  return k.outside + (inside - k.outside) * clamp01(coverage);
}

export function tapHeight(r, g) { return r > 1e-4 ? g / r : 0; }

// Returns 1 for unoccluded; taps are [coverage, height × coverage], center first.
export function contactFactor(y, taps, k = DEFAULTS) {
  let sum = 0;
  for (const [r, g] of taps) sum += clamp01(r) * contactFalloff(tapHeight(r, g) - y, k);
  return 1 - clamp01(k.strength) * sum / Math.max(1, taps.length);
}

// Sentinel > tank height (no overhang).
export const ROOF_NONE = 8;
// m above the roof underside used to separate receivers below from casters above
export const ROOF_MARGIN = 0.005;

// 1 per RGBA channel.
export const ROOF_SLOTS = 4;

// Overhang undersides are lowest first and ROOF_NONE padded; overflow drops the highest.
export function bakeRoofs(field) {
  const { nx, ny, nz, h, x0, y0, z0, codes: f } = field, roofs = new Float32Array(nx * nz * ROOF_SLOTS).fill(ROOF_NONE);
  let over = 0;
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
    const base = i + nx * ny * k, c = (i + nx * k) * ROOF_SLOTS;
    let n = 0;
    for (let j = 1; j < ny; j++) {
      const a = f[base + nx * (j - 1)], b = f[base + nx * j];
      if (!(a >= 0 && b < 0)) continue;
      if (n < ROOF_SLOTS) roofs[c + n] = y0 + (j - 1 + a / (a - b)) * h;
      n++;
    }
    if (n > ROOF_SLOTS) over++;
  }
  return { nx, nz, h, x0, z0, roofs, over };
}

export function roofBetween(baked, x, z, y, caster) {
  const i = Math.round((x - baked.x0) / baked.h), k = Math.round((z - baked.z0) / baked.h);
  if (!(i >= 0 && k >= 0 && i < baked.nx && k < baked.nz)) return false;
  const c = (i + baked.nx * k) * ROOF_SLOTS, m = ROOF_MARGIN;
  for (let s = 0; s < ROOF_SLOTS; s++) { const r = baked.roofs[c + s]; if (y < r + m && caster > r + m) return true; }
  return false;
}
