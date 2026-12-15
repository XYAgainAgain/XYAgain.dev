
export const PUSH_KNOBS = {
  strokes: 2,             // Multiples of pulseShare/pulseHz (dial 1–3)
  minHolds: 2,
  wallY: 0.7,             // Absolute normal Y. Mirrors FLOOR_COS in loco-jet.js
  den: false,             // Allows floor and roof holds in confined water.
  denRoof: 0.35,          // m of roof clearance
  denInto: 0.1,           // Cosine of allowed push into the surface
  denFull: false,         // Use swim speed before room-based slowing.
};

/* Return one hold per arm. `any` allows floor and roof holds. `into` is a cosine. */
export function holdList(A, n, out = [], k = PUSH_KNOBS, any = false) {
  out.length = 0;
  for (let a = 0; a < n; a++) {
    const list = A.anchorList?.[a], c = A.anchorCount?.[a] ?? 0;
    let o = null;
    for (let i = 0; i < c && !o; i++) if (Math.abs(list[i].n[1]) < k.wallY) o = list[i];
    if (!o && any && c > 0) o = list[0];
    if (o) out.push({ a, p: [...o.p], n: [...o.n], into: Math.abs(o.n[1]) < k.wallY ? 0 : k.denInto });
  }
  return out;
}

export function holdsPass(holds, k = PUSH_KNOBS) { return holds >= k.minHolds; }

/* `n` and `d` are unit vectors. `into` is a cosine. */
export function pushShare(p, n, c, d, into = 0) {
  if (!(d[0] * n[0] + d[1] * n[1] + d[2] * n[2] > -into)) return 0;
  const x = c[0] - p[0], y = c[1] - p[1], z = c[2] - p[2], l = Math.hypot(x, y, z);
  return l > 1e-6 ? Math.max(0, (x * d[0] + y * d[1] + z * d[2]) / l) : 0;
}

/* Returns m/s². `tau` and `dt` are in s, `dv` in m/s, and `lin` in 1/s. */
export function pushAccel(t, tau, dv, along, lin, cap, vMax = Infinity, dt = 0) {
  if (!(tau > 0) || !(t >= 0) || t > tau || !(cap > 0) || !(along < vMax)) return 0;
  const keep = lin * Math.max(0, along), a = Math.max(0, dv) * (Math.PI / (2 * tau)) * Math.sin((Math.PI * t) / tau) + keep;
  const top = dt > 0 && Number.isFinite(vMax) ? (vMax - along) / dt + keep : Infinity;
  return Number.isFinite(a) ? Math.min(cap, a, top) : 0;
}

/* m/s². Mirrors the `supported` branch in loco-jet.js. */
export function coastDrag(s, supported, law, damping) {
  const v = Math.max(0, s);
  return supported ? damping * v : law(v);
}

