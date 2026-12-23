import * as THREE from 'three/webgpu';
import { Fn, attribute, mix, uniform, renderGroup, positionLocal, normalLocal, positionGeometry, normalGeometry, mat4, vec4, instancedBufferAttribute } from 'three/tsl';
import { maxShift, slerpQuat, TELEPORT } from './render-interp-core.js';

// 0–1 (prev → latest); renderGroup uploads once per pass.
export const blend = uniform(1).setGroup(renderGroup);

// Use StaticDrawUsage: Three r185 re-uploads DynamicDrawUsage every pass.
export function interpGeometry(geo) {
  for (const [name, prev] of [['position', 'prevPosition'], ['normal', 'prevNormal']]) {
    const src = geo.attributes[name].setUsage(THREE.StaticDrawUsage);
    geo.setAttribute(prev, new THREE.BufferAttribute(src.array.slice(), src.itemSize));
  }
  return geo;
}

// Three r185 assigns normalLocal inside positionNode.
export function interpMaterial(mat) {
  mat.positionNode = Fn(() => {
    normalLocal.assign(mix(attribute('prevNormal', 'vec3'), normalLocal, blend));
    return mix(attribute('prevPosition', 'vec3'), positionLocal, blend);
  })();
  return mat;
}

// The latest shape becomes both ticks: a jump, with nothing to blend from.
export function keepPrevious(geo) {
  const g = geo.attributes;
  g.prevPosition.array.set(g.position.array); g.prevPosition.needsUpdate = true;
  g.prevNormal.array.set(g.normal.array); g.prevNormal.needsUpdate = true;
}

/* Swaps attribute objects so only the new tick is sent. Refetch them afterward, then write `position` and `normal` and flag both for upload. */
export function shiftPrevious(geo) {
  for (const [name, prev] of [['position', 'prevPosition'], ['normal', 'prevNormal']]) {
    const latest = geo.attributes[name], spare = geo.attributes[prev];
    spare.array.set(latest.array);
    geo.setAttribute(name, spare); geo.setAttribute(prev, latest);
  }
}

export function captureShell(mantle, geo, rootPrev, rootCur, tmp3, snap) {
  snap ||= maxShift(geo.attributes.position.array, mantle.positions, mantle.shell.count) > TELEPORT;
  if (!snap) { shiftPrevious(geo); rootPrev.set(rootCur); }
  const drawn = geo.attributes.position;
  drawn.array.set(mantle.positions);
  drawn.needsUpdate = true;
  geo.computeVertexNormals();
  for (let r = 0; r < mantle.roots.length; r++) { mantle.rootWorld(r, tmp3); rootCur.set(tmp3, r * 3); }
  if (snap) { keepPrevious(geo); rootPrev.set(rootCur); }
  return snap;
}

export function drawnVertex(mesh, index, out) {
  mesh.getVertexPosition(index, out);
  const prev = mesh.geometry.attributes.prevPosition, b = mesh.userData.blend;
  if (!prev || !b) return out;
  const t = b.value, x = prev.getX(index), y = prev.getY(index), z = prev.getZ(index);
  return out.set(x + (out.x - x) * t, y + (out.y - y) * t, z + (out.z - z) * t);
}

// The drawn position array is borrowed only for the synchronous raycast callback.
export function withDrawnShape(mesh, fn) {
  const pos = mesh.geometry.attributes.position, prev = mesh.geometry.attributes.prevPosition, b = mesh.userData.blend;
  if (!prev || !b) return fn();
  const latest = pos.array, drawn = mesh.userData.drawnScratch ??= new Float32Array(latest.length), t = b.value, P = prev.array;
  for (let i = 0; i < latest.length; i++) drawn[i] = P[i] + (latest[i] - P[i]) * t;
  pos.array = drawn;
  try { return fn(); } finally { pos.array = latest; }
}

// Three r185 uploads an InstancedMesh's matrices one draw late unless they are an interleaved buffer that the material reads.
export function instanceBuffer(mesh) {
  return mesh.instanceMatrix = new THREE.InstancedInterleavedBuffer(mesh.instanceMatrix.array, 16, 1);
}

export const instanceNode = (buffer) => mat4(...[0, 4, 8, 12].map((o) => instancedBufferAttribute(buffer, 'vec4', 16, o)));

/* Two instance buffers take turns holding the latest tick, so only the new one is sent. `instanceMatrix` holds it every other tick; read `array` for it. Scales must be uniform. */
export class InstancePrevious {
  constructor(mesh) {
    this.mesh = mesh;
    const first = instanceBuffer(mesh);
    this.buffers = [first, new THREE.InstancedInterleavedBuffer(first.array.slice(), 16, 1)];
    this.at = 0;
    this.second = uniform(0).setGroup(renderGroup);
    const [A, B] = this.buffers.map(instanceNode);
    mesh.material.positionNode = Fn(() => {
      const share = mix(blend, blend.oneMinus(), this.second), normal = (M) => M.mul(vec4(normalGeometry, 0)).xyz.normalize();
      normalLocal.assign(mix(normal(B), normal(A), share));
      return mix(B.mul(vec4(positionGeometry, 1)).xyz, A.mul(vec4(positionGeometry, 1)).xyz, share);
    })();
  }

  get array() { return this.buffers[this.at].array; }

  shift() {
    const latest = this.array;
    this.at = 1 - this.at; this.second.value = this.at;
    this.array.set(latest.subarray(0, this.mesh.count * 16));
  }

  // `both` drops the previous tick: a jump, with nothing to blend from.
  send(both) {
    const used = this.mesh.count * 16;
    if (both) this.buffers[1 - this.at].array.set(this.array.subarray(0, used));
    for (const b of both ? this.buffers : [this.buffers[this.at]]) { b.clearUpdateRanges(); b.addUpdateRange(0, used); b.needsUpdate = true; }
  }
}

export function rigidDraw({ rigidMeshes, interp, mantle, rootMarkers, m4, rootPrev, rootCur, bodyParts, tank }) {
  const syncRigid = (all = false) => {
    for (const { e, mesh } of rigidMeshes) {
      if (e.motion === 'static' && !all) continue;
      const p = e.body.GetPosition(), q = e.body.GetRotation();
      mesh.position.set(p.GetX(), p.GetY(), p.GetZ());
      mesh.quaternion.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
      if (e.scale) mesh.scale.set(e.scale[0], e.scale[1], e.scale[0]);
    }
  };
  syncRigid(true);
  // Packed [prev, cur] xyz and xyzw per moving body.
  const moving = interp ? rigidMeshes.filter(({ e }) => e.motion !== 'static').map((r) => ({ ...r, p: new Float64Array(6), q: new Float64Array(8), qt: [0, 0, 0, 0], still: false })) : [];
  const captureRigid = (snap) => {
    for (const r of moving) {
      const { e, mesh, p, q } = r;
      if (!snap) { p.copyWithin(0, 3, 6); q.copyWithin(0, 4, 8); }
      const bp = e.body.GetPosition(), bq = e.body.GetRotation();
      p[3] = bp.GetX(); p[4] = bp.GetY(); p[5] = bp.GetZ();
      q[4] = bq.GetX(); q[5] = bq.GetY(); q[6] = bq.GetZ(); q[7] = bq.GetW();
      if (snap || Math.hypot(p[3] - p[0], p[4] - p[1], p[5] - p[2]) > TELEPORT) { p.copyWithin(0, 3, 6); q.copyWithin(0, 4, 8); }
      if (e.scale) mesh.scale.set(e.scale[0], e.scale[1], e.scale[0]);
      r.still = p[0] === p[3] && p[1] === p[4] && p[2] === p[5] && q[0] === q[4] && q[1] === q[5] && q[2] === q[6] && q[3] === q[7];
      if (r.still) { mesh.position.set(p[3], p[4], p[5]); mesh.quaternion.set(q[4], q[5], q[6], q[7]); }
    }
  };
  const drawBetween = (t) => {
    for (const { mesh, p, q, qt, still } of moving) {
      if (still || !mesh.visible) continue;
      mesh.position.set(p[0] + (p[3] - p[0]) * t, p[1] + (p[4] - p[1]) * t, p[2] + (p[5] - p[2]) * t);
      slerpQuat(qt, 0, q, 0, q, 4, t);
      mesh.quaternion.set(qt[0], qt[1], qt[2], qt[3]);
    }
    for (let r = 0; r < mantle.roots.length; r++) {
      const o = r * 3;
      m4.makeTranslation(rootPrev[o] + (rootCur[o] - rootPrev[o]) * t, rootPrev[o + 1] + (rootCur[o + 1] - rootPrev[o + 1]) * t, rootPrev[o + 2] + (rootCur[o + 2] - rootPrev[o + 2]) * t);
      rootMarkers.setMatrixAt(r, m4);
    }
    rootMarkers.instanceMatrix.needsUpdate = true;
    bodyParts?.draw(t);
    tank.suckerView.draw(t);
  };
  return { syncRigid, captureRigid, drawBetween };
}
