import * as THREE from 'three/webgpu';
// Namespace import: Node headless stubs lack named three/tsl exports.
import * as TSL from 'three/tsl';
import { TANK, SAND_GRID } from '../config.js';
import { section } from '../diag/sections.js';
import { SAND_LOOK, FLAT_CUT, FLAT_RAMP, AO_INTENSITY, TRIPLANAR_MODES, roughnessRange } from './sand-look-core.js';

// Triplanar TSL nodes; top projection uses planar UV + normalMap for ?triplanar=0 parity.
export function sandNodes(maps, u) {
  const { Fn, texture, uv, positionLocal, normalWorldGeometry, normalMap, transformDirection, cameraViewMatrix, vec3, vec4, float, If, mix, select, smoothstep, dFdx, dFdy } = TSL;
  const weights = () => {
    const n = normalWorldGeometry, a = n.abs().pow(vec3(u.sharpness)), w = a.div(a.x.add(a.y).add(a.z).max(1e-8));
    const side = float(1).sub(smoothstep(float(FLAT_CUT - FLAT_RAMP), float(FLAT_CUT), n.y)).mul(u.sides.min(1));
    const wx = w.x.mul(side), wz = w.z.mul(side), walls = u.sides.lessThan(1.5), keepX = wx.greaterThanEqual(wz);
    const x = select(walls.and(keepX.not()), float(0), wx), z = select(walls.and(keepX), float(0), wz);
    return vec3(x, float(1).sub(x).sub(z), z);
  };
  // Assign gradients inside Fn before If; first reads inside the branch would emit derivatives Naga rejects.
  const projections = () => {
    const p = positionLocal.mul(u.invTile), uvX = p.zy.toVar(), uvZ = p.xy.toVar(), gx = vec4(0).toVar(), gz = vec4(0).toVar();
    gx.assign(vec4(dFdx(uvX), dFdy(uvX))); gz.assign(vec4(dFdx(uvZ), dFdy(uvZ)));
    return { w: weights().toVar(), top: uv().mul(u.invTile), uvX, uvZ, gx, gz };
  };
  const blend = (map, pick) => Fn(() => {
    const { w, top, uvX, uvZ, gx, gz } = projections();
    const result = pick(texture(map, top)).mul(w.y).toVar();
    If(w.x.greaterThan(0), () => { result.addAssign(pick(texture(map, uvX).grad(gx.xy, gx.zw)).mul(w.x)); });
    If(w.z.greaterThan(0), () => { result.addAssign(pick(texture(map, uvZ).grad(gz.xy, gz.zw)).mul(w.z)); });
    return result;
  })();
  const normal = Fn(() => {
    const { w, top, uvX, uvZ, gx, gz } = projections(), N = normalWorldGeometry, s = u.relief;
    const result = normalMap(texture(maps.normal, top), u.relief2).mul(w.y).toVar();
    If(w.x.greaterThan(0), () => {
      const t = texture(maps.normal, uvX).grad(gx.xy, gx.zw).xyz.mul(2).sub(1);
      result.addAssign(transformDirection(vec3(N.x.mul(t.z.abs()), N.y.add(t.y.mul(s)), N.z.add(t.x.mul(s))), cameraViewMatrix).mul(w.x));
    });
    If(w.z.greaterThan(0), () => {
      const t = texture(maps.normal, uvZ).grad(gz.xy, gz.zw).xyz.mul(2).sub(1);
      result.addAssign(transformDirection(vec3(N.x.add(t.x.mul(s)), N.y.add(t.y.mul(s)), N.z.mul(t.z.abs())), cameraViewMatrix).mul(w.z));
    });
    return result.normalize();
  })();
  return {
    color: blend(maps.albedo, (s) => s.rgb),
    roughness: mix(u.roughLo, u.roughHi, blend(maps.roughness, (s) => s.g)),
    // Apply AO intensity manually; aoNode bypasses material.aoMapIntensity.
    ao: blend(maps.ao, (s) => s.r).sub(1).mul(AO_INTENSITY).add(1),
    normal,
  };
}

const DRAWN_STEP = 1e-5;   // m: a smaller height change waits, so slow healing doesn't resend the bed

/* Flat until `take` hands it the bed. Reads the field's `h` and `version`, and clears `dirty` once drawn. */
export class SandView {
  constructor() {
    const { nx, nz } = SAND_GRID;
    this.field = { width: TANK.w, depth: TANK.d, nx, nz, dx: TANK.w / (nx - 1), dz: TANK.d / (nz - 1), h: new Float32Array(nx * nz), version: 0, dirty: null, knobs: { minimum: 0 } };
    this.knobs = { ...SAND_LOOK };
    this.meshTime = 0;
    this.metrics = { meshMs: 0 };
  }

  async mount(scene, textureSize = 1024) {
    const url = new URL('../../textures/', import.meta.url), response = await fetch(new URL('manifest.json', url));
    if (!response.ok) throw new Error(`Sand manifest: ${response.status}`);
    const manifest = await response.json(), folder = manifest.tiers[textureSize] ?? manifest.tiers[1024], loader = new THREE.TextureLoader();
    this.textures = Object.fromEntries(await Promise.all(Object.entries(manifest.sand).map(async ([key, path]) => {
      const texture = await loader.loadAsync(new URL(folder + path, url).href);
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.colorSpace = key === 'albedo' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texture.anisotropy = 4;
      return [key, texture];
    })));
    const height = this.textures.height.image, canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(height, 0, 0, 128, 128); this.detail = context.getImageData(0, 0, 128, 128).data;
    const { uniform } = TSL;
    this.u = {
      invTile: uniform(1 / this.knobs.tileSize), relief: uniform(this.knobs.relief), relief2: uniform(new THREE.Vector2(this.knobs.relief, this.knobs.relief)),
      sides: uniform(TRIPLANAR_MODES.on), roughLo: uniform(0), roughHi: uniform(1), sharpness: uniform(SAND_LOOK.sharpness),
    };
    const material = this.material = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0 });
    const nodes = sandNodes(this.textures, this.u);
    material.colorNode = nodes.color; material.roughnessNode = nodes.roughness; material.aoNode = nodes.ao; material.normalNode = nodes.normal;
    this.look();
    const f = this.field, geometry = new THREE.PlaneGeometry(f.width, f.depth, f.nx - 1, f.nz - 1);
    this.micro = new Float32Array(f.h.length);
    geometry.rotateX(-Math.PI / 2);
    const uv = geometry.attributes.uv, positions = geometry.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, positions.getX(i) + f.width / 2, f.depth / 2 - positions.getZ(i));
    geometry.boundingBox = new THREE.Box3(new THREE.Vector3(-f.width / 2, 0, -f.depth / 2), new THREE.Vector3(f.width / 2, 0.15, f.depth / 2));
    geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
    this.mesh = new THREE.Mesh(geometry, material); this.mesh.name = 'Deformable pebbly sand'; scene.add(this.mesh);
    this.edges = [];
    this.spans = new Int32Array(f.nz * 2);
    for (let i = 0; i < f.nx; i++) this.edges.push(i);
    for (let j = 1; j < f.nz; j++) this.edges.push(j * f.nx + f.nx - 1);
    for (let i = f.nx - 2; i >= 0; i--) this.edges.push((f.nz - 1) * f.nx + i);
    for (let j = f.nz - 2; j > 0; j--) this.edges.push(j * f.nx);
    const side = new THREE.BufferGeometry(), sidePositions = new Float32Array(this.edges.length * 6), sideUV = new Float32Array(this.edges.length * 4), indices = [];
    let distance = 0;
    for (let i = 0; i < this.edges.length; i++) {
      const p = this.edges[i], next = (i + 1) % this.edges.length, x = positions.getX(p), z = positions.getZ(p);
      if (i) distance += Math.hypot(x - sidePositions[(i - 1) * 6], z - sidePositions[(i - 1) * 6 + 2]);
      sidePositions.set([x, 0, z, x, 0, z], i * 6); sideUV.set([distance, 0, distance, 0], i * 4);
      indices.push(i * 2, next * 2, i * 2 + 1, next * 2, next * 2 + 1, i * 2 + 1);
    }
    // The bed's attributes in the bed's order, so both use one shader.
    side.setAttribute('position', new THREE.BufferAttribute(sidePositions, 3));
    side.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(sidePositions.length), 3));
    side.setAttribute('uv', new THREE.BufferAttribute(sideUV, 2)); side.setIndex(indices);
    this.skirt = new THREE.Mesh(side, material); this.skirt.name = 'Sand bed edges'; this.skirt.frustumCulled = false; scene.add(this.skirt);
    // Slight overlap keeps sand edges in front of scenery caps at the glass plane.
    for (const mesh of [this.mesh, this.skirt]) mesh.scale.set(1 + 0.0015 / f.width, 1, 1 + 0.0015 / f.depth);
    this.installControls();
    return this;
  }

  take(field) {
    this.field = field;
    this.sync(true);
    // Both go up whole.
    for (const key of ['position', 'normal']) this.mesh.geometry.attributes[key].clearUpdateRanges();
  }

  detailAt(x, z) {
    const size = this.knobs.tileSize, u = ((x + this.field.width / 2) / size % 1 + 1) % 1, v = ((this.field.depth / 2 - z) / size % 1 + 1) % 1;
    const fx = u * 128 - 0.5, fz = (1 - v) * 128 - 0.5, i = Math.floor(fx), j = Math.floor(fz), a = fx - i, b = fz - j;
    const at = (x, y) => this.detail[(((y + 128) % 128) * 128 + (x + 128) % 128) * 4] / 255 - 0.5;
    return ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b) * 0.003 * this.knobs.relief;
  }

  look() {
    const k = this.knobs, u = this.u;
    if (!u) return;
    const tile = Number.isFinite(k.tileSize) && k.tileSize > 0 ? k.tileSize : 0.35, relief = Number.isFinite(k.relief) ? k.relief : 0;
    u.invTile.value = 1 / tile; u.relief.value = relief; u.relief2.value.set(relief, relief);
    u.sides.value = TRIPLANAR_MODES[k.triplanar] ?? TRIPLANAR_MODES.on;
    u.sharpness.value = Number.isFinite(k.sharpness) ? Math.max(1, k.sharpness) : SAND_LOOK.sharpness;
    [u.roughLo.value, u.roughHi.value] = roughnessRange(k.roughFloor);
  }

  sync(force = false) {
    if (!this.mesh) return;
    const started = performance.now(), f = this.field, style = `${this.knobs.tileSize}/${this.knobs.relief}`;
    this.look();
    if (style !== this.style) {
      const positions = this.mesh.geometry.attributes.position.array;
      for (let p = 0; p < this.micro.length; p++) this.micro[p] = this.detailAt(positions[p * 3], positions[p * 3 + 2]);
      this.style = style; force = true;
    }
    if (!force && this.version === f.version) return;
    const b = force || !f.dirty ? { x0: 0, x1: f.nx - 1, z0: 0, z1: f.nz - 1 } : f.dirty;
    const p = this.mesh.geometry.attributes.position, normal = this.mesh.geometry.attributes.normal, a = p.array, spans = this.spans;
    const x0 = Math.max(0, b.x0 - 1), x1 = Math.min(f.nx - 1, b.x1 + 1), z0 = Math.max(0, b.z0 - 1), z1 = Math.min(f.nz - 1, b.z1 + 1);
    let edge = force, moved = false;
    for (let j = z0; j <= z1; j++) {
      let lo = f.nx, hi = -1;
      for (let i = x0; i <= x1; i++) {
        const v = j * f.nx + i, y = Math.max(f.knobs.minimum, f.h[v] + this.micro[v]);
        if (!force && Math.abs(y - a[v * 3 + 1]) <= DRAWN_STEP) continue;
        a[v * 3 + 1] = y; hi = i;
        if (i < lo) lo = i;
      }
      spans[j * 2] = lo; spans[j * 2 + 1] = hi;
      if (hi < 0) continue;
      moved = true; edge ||= lo === 0 || hi === f.nx - 1 || j === 0 || j === f.nz - 1;
      p.addUpdateRange((j * f.nx + lo) * 3, (hi - lo + 1) * 3);
    }
    this.version = f.version; f.dirty = null;
    if (!moved) { this.metrics.meshMs = performance.now() - started; return; }
    // A vertex's normal reads its four neighbors, so it follows any of them.
    for (let j = Math.max(0, z0 - 1); j <= Math.min(f.nz - 1, z1 + 1); j++) {
      let lo = f.nx, hi = -1;
      for (let k = Math.max(z0, j - 1); k <= Math.min(z1, j + 1); k++) if (spans[k * 2 + 1] >= 0) { lo = Math.min(lo, spans[k * 2] - 1); hi = Math.max(hi, spans[k * 2 + 1] + 1); }
      if (hi < 0) continue;
      lo = Math.max(0, lo); hi = Math.min(f.nx - 1, hi);
      for (let i = lo; i <= hi; i++) {
        const left = j * f.nx + Math.max(0, i - 1), right = j * f.nx + Math.min(f.nx - 1, i + 1);
        const back = Math.max(0, j - 1) * f.nx + i, front = Math.min(f.nz - 1, j + 1) * f.nx + i;
        const x = (a[right * 3 + 1] - a[left * 3 + 1]) / ((right - left) * f.dx), z = (a[front * 3 + 1] - a[back * 3 + 1]) / ((front - back) / f.nx * f.dz), length = Math.sqrt(x * x + 1 + z * z);
        normal.setXYZ(j * f.nx + i, -x / length, 1 / length, -z / length);
      }
      normal.addUpdateRange((j * f.nx + lo) * 3, (hi - lo + 1) * 3);
    }
    p.needsUpdate = normal.needsUpdate = true;
    if (edge) {
      const side = this.skirt.geometry, sideP = side.attributes.position, sideUV = side.attributes.uv;
      for (let i = 0; i < this.edges.length; i++) { const y = a[this.edges[i] * 3 + 1]; sideP.setY(i * 2, y); sideUV.setY(i * 2, y); }
      sideP.needsUpdate = sideUV.needsUpdate = true; side.computeVertexNormals();
    }
    this.metrics.meshMs = performance.now() - started;
  }

  update(dt) {
    this.meshTime += dt;
    if (this.meshTime < 1 / 30) return;
    this.sync(); this.meshTime %= 1 / 30;
  }

  installControls() {
    const controls = section('sand');
    this.actions = [
      ...[
        ['Texture scale', 'tileSize', [0.25, 0.35, 0.5, 0.65, 0.75, 1], (v) => `${Math.round(v * 100)} cm`],
        ['Pebble relief', 'relief', [0, 0.2, 0.3, 0.45, 0.6, 0.8, 1], (v) => `${v}×`],
        ['Roughness floor', 'roughFloor', [0, 0.3, 0.45, 0.6, 0.75], (v) => (v ? `${v}` : 'off (raw map)')],
        ['Triplanar sharpness', 'sharpness', [2, 4, 8, 16], (v) => `${v}`],
      ].map(([name, key, values, format]) => ({ type: 'range', name, values, get: () => this.knobs[key], label: () => `${name}: ${format(this.knobs[key])}`,
        set: (value) => { this.knobs[key] = value; this.sync(); } })),
      { name: 'Triplanar sand', switch: 'triplanar',
        value: () => this.knobs.triplanar === 'off' ? '0' : this.knobs.triplanar === 'walls' ? 'walls' : '',
        pick: (value) => { this.knobs.triplanar = value === '0' ? 'off' : value === 'walls' ? 'walls' : 'on'; this.look(); },
        label: () => `Triplanar: ${this.knobs.triplanar}`,
        run: () => { const modes = ['on', 'walls', 'off']; this.knobs.triplanar = modes[(modes.indexOf(this.knobs.triplanar) + 1) % modes.length]; this.look(); } },
    ];
    for (const action of this.actions) controls.add(action);
  }

  dispose() {
    this.mesh?.removeFromParent(); this.skirt?.removeFromParent(); this.mesh?.geometry.dispose(); this.skirt?.geometry.dispose();
    this.material?.dispose(); for (const texture of Object.values(this.textures ?? {})) texture.dispose();
    for (const action of this.actions ?? []) if (action.button) action.button.disabled = true;
  }
}
