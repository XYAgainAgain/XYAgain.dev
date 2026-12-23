/* Unit vector toward the lamp. The bake traces this direction, so a change here needs a new bake. */
export const LAMP_DIR = [0.4, 1.6, 0.9].map((v) => v / Math.hypot(0.4, 1.6, 0.9));

/* Shares 0–1, but `reach` is a gain on open water and `lift` is m off the surface, clear of the rock's cells. */
export const ROCK_LIGHT_KNOBS = { enabled: true, lamp: 1, ambient: 1, bounce: 0.45, reach: 1.6, crevice: 0.8, lift: 0.012 };

const MAGIC = [0x52, 0x4b, 0x4c, 0x54], VERSION = 1;
export const ROCK_LIGHT_HEADER = 64;

// FNV-1a, 32-bit
export function hashBytes(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  return h >>> 0;
}

export function packHeader({ nx, ny, nz, x0, y0, z0, h, vertices, rockHash, bodyBytes }) {
  const b = new Uint8Array(ROCK_LIGHT_HEADER), v = new DataView(b.buffer);
  b.set(MAGIC); v.setUint16(4, VERSION, true);
  [nx, ny, nz].forEach((n, i) => v.setUint16(8 + 2 * i, n, true));
  [x0, y0, z0, h].forEach((n, i) => v.setFloat64(16 + 8 * i, n, true));
  v.setUint32(48, vertices, true); v.setUint32(52, rockHash, true); v.setUint32(56, bodyBytes, true);
  return b;
}

export function readHeader(b) {
  for (let i = 0; i < 4; i++) if (b[i] !== MAGIC[i]) throw new Error('rock light: bad magic');
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), version = v.getUint16(4, true);
  if (version !== VERSION) throw new Error(`rock light: unknown version ${version}`);
  return {
    nx: v.getUint16(8, true), ny: v.getUint16(10, true), nz: v.getUint16(12, true),
    x0: v.getFloat64(16, true), y0: v.getFloat64(24, true), z0: v.getFloat64(32, true), h: v.getFloat64(40, true),
    vertices: v.getUint32(48, true), rockHash: v.getUint32(52, true), bodyBytes: v.getUint32(56, true),
  };
}

/* The inflated body is the volume's lamp plane, its open-water plane, then each of the four vertex channels as a plane. */
/* `volume` is RG bytes (lamp, open water); `vertex` is RGBA bytes (near shade, wide shade, worn edge, lamp). */
export function unpackBody(head, body) {
  const n = head.nx * head.ny * head.nz, m = 4 * head.vertices;
  if (body.length !== 2 * n + m) throw new Error('rock light: body size mismatch');
  const volume = new Uint8Array(2 * n), vertex = new Uint8Array(m);
  for (let i = 0; i < n; i++) { volume[2 * i] = body[i]; volume[2 * i + 1] = body[n + i]; }
  for (let c = 0; c < 4; c++) for (let i = 0; i < head.vertices; i++) vertex[4 * i + c] = body[2 * n + c * head.vertices + i];
  return { ...head, volume, vertex };
}

export async function decodeRockLight(file) {
  const head = readHeader(file), packed = file.subarray(ROCK_LIGHT_HEADER, ROCK_LIGHT_HEADER + head.bodyBytes);
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return unpackBody(head, new Uint8Array(await new Response(stream).arrayBuffer()));
}

/* Trilinear, 0–1; `channel` 0 is the lamp and 1 is open water. Mirrors the texture read in rock-light.js. */
export function sampleVolume(light, x, y, z, channel) {
  const { nx, ny, nz, h, volume } = light, at = (v, n) => Math.max(0, Math.min(n - 1, v));
  const fx = at((x - light.x0) / h, nx), fy = at((y - light.y0) / h, ny), fz = at((z - light.z0) / h, nz);
  const i = Math.min(nx - 2, fx | 0), j = Math.min(ny - 2, fy | 0), k = Math.min(nz - 2, fz | 0), u = fx - i, v = fy - j, w = fz - k;
  let sum = 0;
  for (let c = 0; c < 8; c++) {
    const a = c & 1, b = (c >> 1) & 1, d = c >> 2;
    sum += (a ? u : 1 - u) * (b ? v : 1 - v) * (d ? w : 1 - w) * volume[2 * (i + a + nx * (j + b + ny * (k + d))) + channel];
  }
  return sum / 255;
}
