import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';

// sRGB: a wall's top and bottom edge, the ceiling, and the floor
const ROOM = { high: 0x7f95a3, low: 0x141819, up: 0xc9dbe4, down: 0x0b0d0e };
const HEIGHTS = 32, ROUGHS = 16, RAYS = 64, TURNS = 3;

/* The room's glow blurred for each height (−1 to 1) and roughness (0–1), in linear RGBA rows by roughness. */
function sheenTable() {
  const srgb = Object.fromEntries(Object.entries(ROOM).map(([k, hex]) => [k, [hex >> 16, hex >> 8 & 255, hex & 255].map((c) => c / 255)]));
  const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const room = (x, y, z, w, out) => {
    const side = Math.max(Math.abs(x), Math.abs(z)), t = Math.abs(y) >= side ? 0 : (1 - y / side) / 2;
    for (let a = 0; a < 3; a++) out[a] += w * linear(Math.abs(y) >= side ? (y > 0 ? srgb.up : srgb.down)[a] : srgb.high[a] + (srgb.low[a] - srgb.high[a]) * t);
  };
  const table = new Float32Array(HEIGHTS * ROUGHS * 4);
  for (let r = 0, p = 0; r < ROUGHS; r++) for (let i = 0; i < HEIGHTS; i++, p += 4) {
    const alpha = ((r + 0.5) / ROUGHS) ** 2, ny = 2 * (i + 0.5) / HEIGHTS - 1, flat = Math.sqrt(1 - ny * ny), sum = [0, 0, 0];
    let total = 0;
    // The walls repeat every 90° and mirror at 45°, so a few turns stand in for all of them.
    for (let q = 0; q < TURNS; q++) {
      const turn = (q + 0.5) / TURNS * Math.PI / 4, n = [flat * Math.cos(turn), ny, flat * Math.sin(turn)], a = [-Math.sin(turn), 0, Math.cos(turn)];
      const b = [n[1] * a[2], n[2] * a[0] - n[0] * a[2], -n[1] * a[0]];
      for (let s = 0; s < RAYS; s++) {
        // GGX lobe seen head-on, the split-sum blur that a PMREM bakes
        const u = (s + 0.5) / RAYS, phi = s * Math.PI * (3 - Math.sqrt(5)), c = Math.sqrt((1 - u) / (1 + (alpha * alpha - 1) * u)), e = Math.sqrt(1 - c * c);
        const h = [0, 1, 2].map((k) => e * (Math.cos(phi) * a[k] + Math.sin(phi) * b[k]) + c * n[k]), l = [0, 1, 2].map((k) => 2 * c * h[k] - n[k]), w = 2 * c * c - 1;
        if (w > 0) { room(l[0], l[1], l[2], w, sum); total += w; }
      }
    }
    for (let k = 0; k < 3; k++) table[p + k] = sum[k] / total;
    table[p + 3] = 1;
  }
  return table;
}

/* `node(strength)` is an `envNode`: a small table in place of a reflection map, whose PMREM costs a long compile. Three applies `envMapIntensity` to maps only. */
export function snailSheen() {
  const map = new THREE.DataTexture(Uint16Array.from(sheenTable(), THREE.DataUtils.toHalfFloat), HEIGHTS, ROUGHS, THREE.RGBAFormat, THREE.HalfFloatType);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  // Three r185 asks an environment node for a direction and a blur through its build context.
  const node = (strength) => TSL.Fn((builder) => {
    const { getUV, getTextureLevel } = builder.context;
    return TSL.texture(map, TSL.vec2(getUV().y.mul(0.5).add(0.5), getTextureLevel())).level(0).rgb.mul(strength);
  })();
  return { map, node };
}
