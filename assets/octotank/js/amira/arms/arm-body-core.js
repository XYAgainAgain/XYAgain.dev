
import { len3 } from './arm-chain-core.js';

/* Ramps 0→r up to `ramp` so arm roots emerging from skin only keep centers outside. */
export function bodyRadius(r, i, ramp) { return i >= ramp ? r : (r * i) / ramp; }

/* Axis-aligned ellipsoid fitted to shell variance and shrunk inside all arm roots. */
export class BodyEllipsoid {
  constructor() { this.c = [0, 0, 0]; this.R = [1, 1, 1]; this.active = false; }

  fit(positions, count, origin, roots, scale) {
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < count; i++) { x += positions[i * 3]; y += positions[i * 3 + 1]; z += positions[i * 3 + 2]; }
    x /= count; y /= count; z /= count;
    let vx = 0, vy = 0, vz = 0;
    for (let i = 0; i < count; i++) {
      const a = positions[i * 3] - x, b = positions[i * 3 + 1] - y, c = positions[i * 3 + 2] - z;
      vx += a * a; vy += b * b; vz += c * c;
    }
    // Sphere shell variance is r²/3 per axis.
    const R = this.R, C = this.c;
    R[0] = Math.max(1e-3, Math.sqrt(3 * vx / count) * scale);
    R[1] = Math.max(1e-3, Math.sqrt(3 * vy / count) * scale);
    R[2] = Math.max(1e-3, Math.sqrt(3 * vz / count) * scale);
    C[0] = x + origin[0]; C[1] = y + origin[1]; C[2] = z + origin[2];
    let kMin = Infinity;
    for (let r = 0; r < roots.length; r += 3) {
      const k = len3((roots[r] - C[0]) / R[0], (roots[r + 1] - C[1]) / R[1], (roots[r + 2] - C[2]) / R[2]);
      if (k < kMin) kMin = k;
    }
    if (kMin < 1.02) { const f = Math.max(0.05, kMin / 1.02); R[0] *= f; R[1] *= f; R[2] *= f; }
    this.active = Number.isFinite(C[0] + C[1] + C[2] + R[0] + R[1] + R[2]);
    return this;
  }

  /* The ellipsoid distance bound has exact sign and is approximate near the surface. `normal()` uses the cached gradient. */
  distance(x, y, z) {
    if (!this.active) return Infinity;
    const C = this.c, R = this.R, g = this._g ??= [0, 0, 0];
    const dx = x - C[0], dy = y - C[1], dz = z - C[2];
    const k0 = len3(dx / R[0], dy / R[1], dz / R[2]);
    g[0] = dx / (R[0] * R[0]); g[1] = dy / (R[1] * R[1]); g[2] = dz / (R[2] * R[2]);
    const k1 = len3(g[0], g[1], g[2]);
    return k1 < 1e-12 ? -Math.min(R[0], R[1], R[2]) : (k0 * (k0 - 1)) / k1;
  }

  normal(out) {
    const g = this._g ?? [0, 1, 0], l = len3(g[0], g[1], g[2]);
    if (l > 1e-12) { out[0] = g[0] / l; out[1] = g[1] / l; out[2] = g[2] / l; } else { out[0] = 0; out[1] = -1; out[2] = 0; }
    return out;
  }

  /* Sphere penetration and outward normal into out (exact on axes, approximate off-axis). */
  collide(x, y, z, r, out) {
    if (!this.active) return 0;
    const C = this.c, R = this.R;
    const dx = x - C[0], dy = y - C[1], dz = z - C[2];
    const ax = R[0] + r, ay = R[1] + r, az = R[2] + r;
    const k = len3(dx / ax, dy / ay, dz / az);
    if (k >= 1) return 0;
    if (k < 1e-9) { out[0] = 0; out[1] = -1; out[2] = 0; return Math.min(ay, ax, az); }
    let gx = dx / (ax * ax), gy = dy / (ay * ay), gz = dz / (az * az);
    const gl = len3(gx, gy, gz);
    gx /= gl; gy /= gl; gz /= gl;
    const step = len3(dx, dy, dz) * (1 / k - 1);
    out[0] = gx; out[1] = gy; out[2] = gz;
    return step;
  }
}

/* Live skin collider; blends vertex-normal depth with `core` SDF (`distance`, `normal`) past skin reach. */
export class ShellBody {
  constructor(count, edge, core = new BodyEllipsoid()) {
    this.edge = edge;
    this.support2 = (2 * edge) ** 2;
    this.cell = Math.max(0.02, 2 * edge);
    this.W = new Float64Array(count * 3);
    this.N = new Float64Array(count * 3);
    this.hash = new SpatialHash(count, 2048);
    this.lo = [0, 0, 0]; this.hi = [0, 0, 0];
    this.core = core;
    this._n = [0, 0, 0];
    this.active = false;
  }

  fit(positions, faces, count, origin, roots, scale) {
    const W = this.W, N = this.N, lo = this.lo, hi = this.hi, cell = this.cell, h = this.hash;
    lo[0] = lo[1] = lo[2] = Infinity; hi[0] = hi[1] = hi[2] = -Infinity;
    for (let v = 0; v < count; v++) {
      for (let a = 0; a < 3; a++) {
        const p = W[v * 3 + a] = positions[v * 3 + a] + origin[a];
        if (p < lo[a]) lo[a] = p;
        if (p > hi[a]) hi[a] = p;
      }
    }
    N.fill(0);
    for (let f = 0; f < faces.length; f += 3) {
      const i = faces[f] * 3, j = faces[f + 1] * 3, k = faces[f + 2] * 3;
      const ux = W[j] - W[i], uy = W[j + 1] - W[i + 1], uz = W[j + 2] - W[i + 2];
      const vx = W[k] - W[i], vy = W[k + 1] - W[i + 1], vz = W[k + 2] - W[i + 2];
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      N[i] += cx; N[i + 1] += cy; N[i + 2] += cz;
      N[j] += cx; N[j + 1] += cy; N[j + 2] += cz;
      N[k] += cx; N[k + 1] += cy; N[k + 2] += cz;
    }
    for (let v = 0; v < count * 3; v += 3) {
      const l = len3(N[v], N[v + 1], N[v + 2]);
      if (l > 1e-18) { N[v] /= l; N[v + 1] /= l; N[v + 2] /= l; }
    }
    h.clear();
    this.active = Number.isFinite(lo[0] + lo[1] + lo[2] + hi[0] + hi[1] + hi[2]);
    if (this.active) for (let v = 0; v < count; v++) h.insert(v, Math.floor(W[v * 3] / cell), Math.floor(W[v * 3 + 1] / cell), Math.floor(W[v * 3 + 2] / cell));
    this.core.fit(positions, count, origin, roots, scale);
    return this;
  }

  collide(x, y, z, r, out) {
    if (!this.active) return 0;
    const lo = this.lo, hi = this.hi, m = r + this.edge;
    if (x < lo[0] - m || y < lo[1] - m || z < lo[2] - m || x > hi[0] + m || y > hi[1] + m || z > hi[2] + m) return 0;
    const W = this.W, N = this.N, h = this.hash, cell = this.cell, S2 = this.support2;
    const ix = Math.floor(x / cell), iy = Math.floor(y / cell), iz = Math.floor(z / cell);
    let sw = 0, nx = 0, ny = 0, nz = 0, sd = 0;
    for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) for (let oz = -1; oz <= 1; oz++) {
      for (let v = h.head[h.key(ix + ox, iy + oy, iz + oz)]; v !== -1; v = h.next[v]) {
        const dx = x - W[v * 3], dy = y - W[v * 3 + 1], dz = z - W[v * 3 + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= S2) continue;
        const q = 1 - d2 / S2, w = q * q, a = N[v * 3], b = N[v * 3 + 1], c = N[v * 3 + 2];
        sw += w; nx += w * a; ny += w * b; nz += w * c; sd += w * (dx * a + dy * b + dz * c);
      }
    }
    const l = len3(nx, ny, nz);
    const t = l > 1e-9 ? Math.min(1, sw) : 0;
    const d = t < 1 ? (t > 0 ? t * (sd / sw) : 0) + (1 - t) * this.core.distance(x, y, z) : sd / sw;
    const pen = r - d;
    if (!(pen > 0)) return 0;
    if (t > 0) { nx /= l; ny /= l; nz /= l; }
    if (t < 1) {
      const c = this.core.normal(this._n);
      nx = t * nx + (1 - t) * c[0]; ny = t * ny + (1 - t) * c[1]; nz = t * nz + (1 - t) * c[2];
    }
    const nl = len3(nx, ny, nz);
    if (!(nl > 1e-12)) return 0;
    out[0] = nx / nl; out[1] = ny / nl; out[2] = nz / nl;
    return pen;
  }
}

export class SpatialHash {
  constructor(capacity, buckets = 1024) {
    this.mask = buckets - 1;
    this.head = new Int32Array(buckets).fill(-1);
    this.next = new Int32Array(capacity);
    this.used = new Int32Array(capacity);
    this.nUsed = 0;
  }

  key(ix, iy, iz) { return ((ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791)) & this.mask; }

  clear() {
    for (let i = 0; i < this.nUsed; i++) this.head[this.used[i]] = -1;
    this.nUsed = 0;
  }

  insert(id, ix, iy, iz) {
    const k = this.key(ix, iy, iz);
    if (this.head[k] === -1) this.used[this.nUsed++] = k;
    this.next[id] = this.head[k];
    this.head[k] = id;
  }
}
