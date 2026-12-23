// THREE-free triplanar sand math; mirrors sand-view.js TSL nodes.

export const SAND_LOOK = {
  tileSize: 0.35,    // m
  relief: 0.45,
  triplanar: 'on',   // 'on' | 'walls' (top + stronger side) | 'off' (top only)
  roughFloor: 0.6,   // min roughness; 0 = raw map
  // Blend exponent; sharp enough that 33° slopes stay on the top projection.
  sharpness: 8,
};
// normal.y cutoff for top-only projection, fading sides in over FLAT_RAMP.
export const FLAT_CUT = 0.96;
export const FLAT_RAMP = 0.04;
export const AO_INTENSITY = 0.35;
export const RAW_ROUGHNESS = 0.95;

export const TRIPLANAR_RUNGS = { top: { triplanar: 'on' }, middle: { triplanar: 'walls' }, floor: { triplanar: 'off' } };
export const TRIPLANAR_MODES = { off: 0, walls: 1, on: 2 };

const smoothstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const normalize = (v) => { const l = Math.hypot(...v) || 1; return v.map((a) => a / l); };

export function triplanarWeights(n, { triplanar = 'on', flatCut = FLAT_CUT, ramp = FLAT_RAMP, sharpness = SAND_LOOK.sharpness } = {}) {
  const [x, y, z] = normalize(n), k = sharpness, ax = Math.abs(x) ** k, ay = Math.abs(y) ** k, az = Math.abs(z) ** k, sum = Math.max(1e-8, ax + ay + az);
  const side = triplanar === 'off' ? 0 : 1 - smoothstep(flatCut - ramp, flatCut, y);
  let wx = ax / sum * side, wz = az / sum * side;
  if (triplanar === 'walls') { if (wx >= wz) wz = 0; else wx = 0; }
  return [wx, 1 - wx - wz, wz];
}

export function roughnessRange(roughFloor = SAND_LOOK.roughFloor) {
  return roughFloor > 0 ? [Math.min(1, roughFloor), 1] : [0, RAW_ROUGHNESS];
}

// Whiteout normal blend (t in [-1, 1]): X → (z, y), Z → (x, y), Y → (x, −z).
export const whiteoutX = (t, N, s) => normalize([N[0] * Math.abs(t[2]), N[1] + t[1] * s, N[2] + t[0] * s]);
export const whiteoutZ = (t, N, s) => normalize([N[0] + t[0] * s, N[1] + t[1] * s, N[2] * Math.abs(t[2])]);
export const whiteoutY = (t, N, s) => normalize([N[0] + t[0] * s, N[1] * Math.abs(t[2]), N[2] - t[1] * s]);

export const aoOf = (r, intensity = AO_INTENSITY) => (r - 1) * intensity + 1;
