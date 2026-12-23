import { createRng } from '../../../pond/js/rng.js';

/* Multipliers on the tuned look, 1 = as tuned; brightness scales the albedo. */
export const ROCK_LOOK_KNOBS = { brightness: 1, relief: 1, edges: 1, rust: 1, silt: 1 };

export const GRAIN_SIZE = 64;

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

// Tiling Perlin noise with `cells` lattice cells across the volume
function addPerlin(out, size, cells, amp, rng) {
  const n = cells ** 3, G = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    const y = 2 * rng.next() - 1, a = 2 * Math.PI * rng.next(), r = Math.sqrt(1 - y * y);
    G[3 * i] = r * Math.cos(a); G[3 * i + 1] = y; G[3 * i + 2] = r * Math.sin(a);
  }
  const cell = new Int32Array(size), frac = new Float32Array(size), ease = new Float32Array(size);
  for (let i = 0; i < size; i++) { const f = (i + 0.5) * cells / size; cell[i] = Math.floor(f); frac[i] = f - cell[i]; ease[i] = fade(frac[i]); }
  const dot = (i, j, k, x, y, z) => { const g = 3 * (i % cells + cells * (j % cells + cells * (k % cells))); return G[g] * x + G[g + 1] * y + G[g + 2] * z; };
  for (let k = 0, p = 0; k < size; k++) for (let j = 0; j < size; j++) for (let i = 0; i < size; i++, p++) {
    const a = cell[i], b = cell[j], c = cell[k], x = frac[i], y = frac[j], z = frac[k], u = ease[i], v = ease[j], w = ease[k];
    const mix2 = (dk, zz) => {
      const p0 = dot(a, b, c + dk, x, y, zz), p1 = dot(a + 1, b, c + dk, x - 1, y, zz), p2 = dot(a, b + 1, c + dk, x, y - 1, zz), p3 = dot(a + 1, b + 1, c + dk, x - 1, y - 1, zz);
      const q0 = p0 + (p1 - p0) * u, q1 = p2 + (p3 - p2) * u;
      return q0 + (q1 - q0) * v;
    };
    const lo = mix2(0, z), hi = mix2(1, z - 1);
    out[p] += amp * (lo + (hi - lo) * w);
  }
}

// Hewn faces: every Voronoi block gets a random tilt, with a faint crack where two meet
function addFacets(out, size, cells, tilt, crack, rng) {
  const F = new Float32Array(6 * cells ** 3), wrap = (v) => (v + cells) % cells;
  for (let i = 0; i < F.length; i++) F[i] = i % 6 < 3 ? rng.next() : 2 * rng.next() - 1;
  for (let k = 0, p = 0; k < size; k++) for (let j = 0; j < size; j++) for (let i = 0; i < size; i++, p++) {
    const x = (i + 0.5) * cells / size, y = (j + 0.5) * cells / size, z = (k + 0.5) * cells / size, a = x | 0, b = y | 0, c = z | 0;
    let d1 = 9, d2 = 9, face = 0;
    for (let w = c - 1; w <= c + 1; w++) for (let v = b - 1; v <= b + 1; v++) for (let u = a - 1; u <= a + 1; u++) {
      const f = 6 * (wrap(u) + cells * (wrap(v) + cells * wrap(w))), dx = x - u - F[f], dy = y - v - F[f + 1], dz = z - w - F[f + 2], d = dx * dx + dy * dy + dz * dz;
      if (d < d1) { d2 = d1; d1 = d; face = F[f + 3] * dx + F[f + 4] * dy + F[f + 5] * dz; } else if (d < d2) d2 = d;
    }
    const gap = Math.min(1, (Math.sqrt(d2) - Math.sqrt(d1)) / 0.2);
    out[p] += tilt * face * gap - crack * (1 - gap) ** 2;
  }
}

// Gas-bubble pits: tiling spheres pressed into the height
function addPits(out, size, count, rng) {
  for (let s = 0; s < count; s++) {
    const cx = rng.next() * size, cy = rng.next() * size, cz = rng.next() * size, r = 1.6 + 3 * rng.next() ** 3, deep = 0.18 + 0.2 * rng.next();
    for (let k = Math.floor(cz - r); k <= cz + r; k++) for (let j = Math.floor(cy - r); j <= cy + r; j++) for (let i = Math.floor(cx - r); i <= cx + r; i++) {
      const d2 = ((i - cx) ** 2 + (j - cy) ** 2 + (k - cz) ** 2) / (r * r);
      if (d2 < 1) out[((i + size) % size) + size * (((j + size) % size) + size * ((k + size) % size))] -= deep * (1 - d2) ** 2;
    }
  }
}

/* Each volume is tiling RGBA bytes: the slope of its height along x, y, and z packed around 128, then the height. */
export function buildGrain(seed = 7, size = GRAIN_SIZE) {
  const rng = createRng(seed), H = new Float32Array(size ** 3);
  addPerlin(H, size, 4, 0.5, rng); addPerlin(H, size, 9, 0.28, rng); addPerlin(H, size, 19, 0.16, rng);
  addPits(H, size, 260, rng);
  return packVolume(H, size);
}

export function buildFacets(seed = 11, size = GRAIN_SIZE) {
  const rng = createRng(seed), H = new Float32Array(size ** 3);
  addFacets(H, size, 5, 1, 0.22, rng); addFacets(H, size, 11, 0.45, 0.05, rng);
  return packVolume(H, size);
}

export const buildVolumes = () => ({ grain: buildGrain(), facets: buildFacets() });

function packVolume(H, size) {
  let lo = Infinity, hi = -Infinity, steep = 0;
  for (const v of H) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const S = new Float32Array(3 * H.length), at = (i, j, k) => H[(i + size) % size + size * ((j + size) % size + size * ((k + size) % size))];
  for (let k = 0, p = 0; k < size; k++) for (let j = 0; j < size; j++) for (let i = 0; i < size; i++, p += 3) {
    S[p] = at(i + 1, j, k) - at(i - 1, j, k); S[p + 1] = at(i, j + 1, k) - at(i, j - 1, k); S[p + 2] = at(i, j, k + 1) - at(i, j, k - 1);
    steep = Math.max(steep, Math.abs(S[p]), Math.abs(S[p + 1]), Math.abs(S[p + 2]));
  }
  const out = new Uint8Array(4 * H.length);
  for (let p = 0; p < H.length; p++) {
    for (let a = 0; a < 3; a++) out[4 * p + a] = Math.round(127.5 + 127.5 * S[3 * p + a] / steep);
    out[4 * p + 3] = Math.round(255 * (H[p] - lo) / (hi - lo));
  }
  return out;
}
