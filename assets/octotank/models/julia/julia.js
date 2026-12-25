import * as THREE from 'three/webgpu';
import { attribute, cos, exp, float, fract, max, mix, positionLocal, sin, smoothstep, uniform, uv, vec3 } from 'three/tsl';

/* Julia the Glowspiral, in meters: +Z is her heading (the coil leads), +Y is up, and the origin is her bounding box's center. */

const TAU = Math.PI * 2;
const GROWTH = Math.log(3) / TAU;
export const JULIA = {
  /** Shell diameter in m; Glowspiral lore gives 5–30 cm */
  size: 0.15,
  /** sRGB; the steady glow, the lamps, and the optional glow light */
  teal: '#41ead4',
  glowGain: 1.69,
  /** A lub-dub of two bands running out along the coil from its center to the aperture, then a jittered rest */
  heart: {
    lub: '#8a3fe8',
    dub: '#f679e5',
    gap: 0.3, // s, lub start to dub start
    restMin: 3, // s, dub start to the next lub
    restMax: 5,
    travel: 0.7, // s for a band to cross the coil
    width: 0.06, // band half-width in coil share
    gain: 2.2, // band glow on the lines, relative to the steady teal
    wash: 1, // band glow across the whole shell, which also dims its cream under the band
    seed: 7,
  },
  sway: 2.69,
  lamps: 40,
  tentacleLength: 1.127,
  lightGain: 0.09, // cd
  lightSpread: 6.9,
};

function taper(geo, rings, sides) {
  const p = geo.getAttribute('position'), c = new THREE.Vector3(), v = new THREE.Vector3();
  for (let i = 0; i <= rings; i++) {
    const o = i * (sides + 1), s = i / rings, r = (1 - 0.62 * s) * Math.sqrt(Math.max(0, 1 - Math.max(0, (s - 0.94) / 0.06) ** 2));
    c.set(0, 0, 0);
    for (let j = 0; j < sides; j++) c.add(v.fromBufferAttribute(p, o + j));
    c.divideScalar(sides);
    for (let j = 0; j <= sides; j++) { v.fromBufferAttribute(p, o + j).sub(c).multiplyScalar(r).add(c); p.setXYZ(o + j, v.x, v.y, v.z); }
  }
  return geo;
}

function parts() {
  const NT = 150, NP = 24, turns = 2.6;
  const pos = [], uvs = [], idx = [];
  for (let i = 0; i <= NT; i++) {
    const t = -turns * TAU * (1 - i / NT);
    const R = Math.exp(GROWTH * t), a = -Math.PI / 2 - t;
    const c = [R * Math.cos(a), R * Math.sin(a)], e = [Math.cos(a), Math.sin(a)];
    for (let j = 0; j <= NP; j++) {
      const phi = (j / NP - 0.5) * TAU, rr = 0.52 * R * Math.cos(phi);
      pos.push(0.42 * R * Math.sin(phi), c[1] + e[1] * rr, c[0] + e[0] * rr);
      uvs.push(i / NT, j / NP);
    }
  }
  for (let i = 0; i < NT; i++) {
    for (let j = 0; j < NP; j++) {
      const a = i * (NP + 1) + j, b = a + NP + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  // The first whorl leaves a hole through the middle, which a button of shell closes.
  const button = new THREE.SphereGeometry(1, 16, 10), at = button.getAttribute('position'), first = pos.length / 3;
  for (let i = 0; i < at.count; i++) { pos.push(0.05 * at.getX(i), 0.09 * at.getY(i), 0.09 * at.getZ(i)); uvs.push(0, 0); }
  for (const i of button.index.array) idx.push(first + i);
  button.dispose();
  const shell = new THREE.BufferGeometry();
  shell.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  shell.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  shell.setIndex(idx);

  const tan = new THREE.Vector3(0, -GROWTH, -1).normalize(), radial = new THREE.Vector3(0, -1, 0);
  const up = new THREE.Vector3().crossVectors(tan, new THREE.Vector3(1, 0, 0)).normalize();
  const mouth = new THREE.Vector3(0, -1, 0).addScaledVector(tan, -0.1);
  const hood = new THREE.SphereGeometry(1, 18, 12);
  hood.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), up, tan).scale(new THREE.Vector3(0.36, 0.42, 0.22)).setPosition(mouth));

  const tentacles = [];
  for (let k = 0; k < 4; k++) {
    for (const side of [-1, 1]) {
      const a = (k / 3) * Math.PI * 0.85 + 0.25, len = 1.0 + 0.35 * Math.sin(k * 2.3) ** 2;
      const base = mouth.clone().addScaledVector(tan, 0.15).add(new THREE.Vector3(side * 0.22 * Math.sin(a), 0, 0)).addScaledVector(radial, 0.26 * Math.cos(a) - 0.05);
      const spread = new THREE.Vector3(side * 0.35 * Math.sin(a), 0, 0).addScaledVector(radial, 0.25 * Math.cos(a) + 0.15);
      const pts = [0, 0.5, 1].map((s) => base.clone().addScaledVector(tan, len * s).addScaledVector(spread, len * s * (0.6 + 0.4 * s)).add(new THREE.Vector3(0, -0.12 * s * s, 0)));
      tentacles.push(taper(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 28, 0.056, 8), 28, 8));
    }
  }
  return { shell, hood, tentacles };
}

/* Returns { group, light, uniforms, drive({ t, jet, tuck, reach }), beatStart(k), dispose() }. Her body sets where group is; drive animates it. */
export function createJulia({ size = JULIA.size, light = true } = {}) {
  const { shell, hood, tentacles } = parts();
  shell.computeBoundingBox();
  const sb = shell.boundingBox, shellSize = Math.max(sb.max.y - sb.min.y, sb.max.z - sb.min.z);
  const all = new THREE.Box3();
  for (const g of [shell, hood, ...tentacles]) { g.computeBoundingBox(); all.union(g.boundingBox); }
  const pivot = all.getCenter(new THREE.Vector3());
  let radius = 0;
  for (const g of [shell, hood, ...tentacles]) {
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) radius = Math.max(radius, Math.hypot(p.getX(i) - pivot.x, p.getY(i) - pivot.y, p.getZ(i) - pivot.z));
  }
  // Model units; sway amplitude and glow light range are shares of tileWorld
  const tileWorld = (2 * radius * 96) / 88;
  const swayFrom = pivot.z - sb.min.z + 0.05;
  const swayTo = pivot.z - Math.min(...tentacles.map((t) => t.boundingBox.min.z));
  const S = size / shellSize;

  // Past the shell's back edge, tentacles stretch by tentacleLength; s and w are read before the stretch
  for (const g of tentacles) {
    const p = g.getAttribute('position'), sw = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {
      const s = pivot.z - p.getZ(i), u = Math.min(1, Math.max(0, (s - swayFrom) / (swayTo - swayFrom)));
      sw[i * 2] = s;
      sw[i * 2 + 1] = u * u * (3 - 2 * u);
      if (s > swayFrom) p.setZ(i, pivot.z - (swayFrom + (s - swayFrom) * JULIA.tentacleLength));
    }
    g.setAttribute('aSway', new THREE.BufferAttribute(sw, 2));
  }
  const toMeters = new THREE.Matrix4().makeScale(S, S, S).multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
  for (const g of [shell, hood, ...tentacles]) { g.applyMatrix4(toMeters); g.computeVertexNormals(); g.computeBoundingBox(); g.computeBoundingSphere(); }

  const H = JULIA.heart, lin = (hex) => vec3(...new THREE.Color(hex).toArray());
  const uSway = uniform(0), uJet = uniform(0), uGain = uniform(JULIA.glowGain), uTuck = uniform(0), uReach = uniform(0);
  // Band head positions in coil share (x lub, z dub) and on/off (y, w)
  const uBands = uniform(new THREE.Vector4(-1, 0, -1, 0));
  const teal = lin(JULIA.teal), flash = exp(uJet.mul(-5)).mul(0.25).add(0.85);
  const glow = teal.mul(uGain).mul(flash);
  const bandAt = (at, pos, on) => { const d = at.sub(pos).div(H.width); return exp(d.mul(d).negate()).mul(on); };
  const tinted = (at) => {
    const a = bandAt(at, uBands.x, uBands.y), b = bandAt(at, uBands.z, uBands.w), band = max(a, b);
    return { col: mix(mix(teal, lin(H.lub), a), lin(H.dub), b).mul(uGain).mul(flash), band };
  };

  const sU = uv().x, phi = uv().y.sub(0.5).mul(TAU);
  const line = (k, w) => { const d = phi.sub(k).div(w); return exp(d.mul(d).negate()); };
  const flame = smoothstep(0.2, 0.75, sin(sU.mul(TAU * 13).add(cos(phi).mul(1.8)))).mul(smoothstep(0.72, 0.93, sU).oneMinus());
  const shellE = line(0, 0.16).add(line(1.1, 0.13)).add(line(-1.1, 0.13)).add(smoothstep(0.955, 0.992, sU)).add(0.05).min(1);
  const lamp = smoothstep(0.6, 0.95, cos(sU.mul(TAU * JULIA.lamps)).mul(0.5).add(0.5));
  const shellBand = tinted(sU), hoodBand = tinted(float(1));

  const mat = (opts) => Object.assign(new THREE.MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0 }), opts);
  const shellMat = mat({ side: THREE.DoubleSide });
  shellMat.colorNode = mix(vec3(0.88, 0.82, 0.7), vec3(0.5, 0.25, 0.14), flame.mul(0.85)).mul(shellBand.band.mul(-H.wash).add(1));
  shellMat.emissiveNode = shellBand.col.mul(shellE.mul(lamp.mul(shellBand.band.mul(2.5).add(0.6)).add(shellBand.band.mul(H.gain - 1)).add(1)).add(shellBand.band.mul(H.wash)));
  const hoodMat = mat({ roughness: 0.7 });
  hoodMat.colorNode = vec3(0.42, 0.22, 0.15);
  hoodMat.emissiveNode = hoodBand.col.mul(hoodBand.band.mul(H.gain - 1).add(1)).mul(0.4);
  const tentMat = mat({ roughness: 0.7 });
  tentMat.colorNode = vec3(0.72, 0.56, 0.46);
  tentMat.emissiveNode = glow.mul(smoothstep(0.7, 1, uv().x).mul(0.9).add(0.08));
  const sw = attribute('aSway', 'vec2');
  const ripple = sin(fract(sw.x.mul(0.9).sub(uSway).add(uJet)).mul(TAU));
  const amp = uJet.mul(0.6).add(0.4).mul(JULIA.sway * 0.05 * tileWorld * S);
  // Tucked, they draw in short; reaching, they fan out and hold still.
  const spread = sw.y.mul(uReach.mul(0.55).sub(uTuck.mul(0.45))).add(1), drawIn = sw.y.mul(uTuck).mul((swayTo - swayFrom) * S * 0.6);
  tentMat.positionNode = vec3(positionLocal.x.mul(spread), positionLocal.y.add(sw.y.mul(sw.y).mul(ripple).mul(amp).mul(uReach.mul(0.8).oneMinus())), positionLocal.z.add(drawIn));

  const group = new THREE.Group();
  group.name = 'julia';
  const named = (g, m, name) => Object.assign(new THREE.Mesh(g, m), { name });
  group.add(named(shell, shellMat, 'julia-shell'), named(hood, hoodMat, 'julia-hood'));
  tentacles.forEach((g, i) => group.add(named(g, tentMat, `julia-tentacle-${i}`)));
  let glowLight = null;
  if (light) {
    glowLight = new THREE.PointLight(new THREE.Color(JULIA.teal), JULIA.lightGain, (JULIA.lightSpread * tileWorld * S) / 2, 2);
    glowLight.name = 'julia-glow';
    group.add(glowLight);
  }

  const cycle = H.gap + (H.restMin + H.restMax) / 2, jitter = (H.restMax - H.restMin) / 4;
  const hash = (k) => { const x = Math.sin(k * 12.9898 + H.seed * 78.233) * 43758.5453; return x - Math.floor(x); };
  /* Start of heartbeat k in s; rests between beats fall in restMin–restMax */
  const beatStart = (k) => k * cycle + jitter * (2 * hash(k) - 1);
  /* Band head positions in coil share (0 center, 1 aperture), each on only while crossing */
  const heartbeat = (t) => {
    let k = Math.floor(t / cycle) + 1;
    while (beatStart(k) > t) k--;
    // The band runs 2 widths past each end, so it fades in and out instead of popping
    const since = t - beatStart(k), span = 1 + 4 * H.width;
    const band = (a) => { const p = a / H.travel; return p >= 0 && p <= 1 ? { pos: p * span - 2 * H.width, on: 1 } : { pos: -1, on: 0 }; };
    return { beat: k, since, lub: band(since), dub: band(since - H.gap) };
  };

  const drive = ({ t, jet = 0, tuck = 0, reach = 0 }) => {
    const heart = heartbeat(t);
    uSway.value = (t * 0.6) % 1;
    uJet.value = jet; uTuck.value = tuck; uReach.value = reach;
    uBands.value.set(heart.lub.pos, heart.lub.on, heart.dub.pos, heart.dub.on);
    return heart;
  };
  drive({ t: 0 });
  const dispose = () => { for (const g of [shell, hood, ...tentacles]) g.dispose(); for (const m of [shellMat, hoodMat, tentMat]) m.dispose(); };
  return { group, light: glowLight, uniforms: { gain: uGain }, drive, beatStart, dispose };
}
