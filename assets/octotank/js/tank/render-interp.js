import * as THREE from 'three/webgpu';
import { Fn, attribute, mix, uniform, renderGroup, positionLocal, normalLocal, positionGeometry, normalGeometry, mat4, vec4, instancedBufferAttribute } from 'three/tsl';
import { slerpQuat, TELEPORT } from './render-interp-core.js';

/* GPU-side blends between the last two physics ticks: geometry written once a tick keeps the previous tick's copy beside
   it, and every frame moves only `blend`. */

// 0 draws the previous tick, 1 the latest. In the render group it uploads once a pass, not once per object.
export const blend = uniform(1).setGroup(renderGroup);

/* Every attribute here changes only on a tick, so all four are static: three re-uploads a DynamicDrawUsage attribute on
   every pass of every frame (r185), needsUpdate or not. */
export function interpGeometry(geo) {
  for (const [name, prev] of [['position', 'prevPosition'], ['normal', 'prevNormal']]) {
    const src = geo.attributes[name].setUsage(THREE.StaticDrawUsage);
    geo.setAttribute(prev, new THREE.BufferAttribute(src.array.slice(), src.itemSize));
  }
  return geo;
}

/* Instancing and skinning assign normalLocal inside position setup the same way (r185). */
export function interpMaterial(mat) {
  mat.positionNode = Fn(() => {
    normalLocal.assign(mix(attribute('prevNormal', 'vec3'), normalLocal, blend));
    return mix(attribute('prevPosition', 'vec3'), positionLocal, blend);
  })();
  return mat;
}

/* Before a tick's write: its latest state becomes the previous one; after a snap: both are the latest. */
export function keepPrevious(geo) {
  const g = geo.attributes;
  g.prevPosition.array.set(g.position.array); g.prevPosition.needsUpdate = true;
  g.prevNormal.array.set(g.normal.array); g.prevNormal.needsUpdate = true;
}

/* A vertex in mesh space where it is drawn this frame; meshes without a blend give their latest tick's. */
export function drawnVertex(mesh, index, out) {
  mesh.getVertexPosition(index, out);
  const prev = mesh.geometry.attributes.prevPosition, b = mesh.userData.blend;
  if (!prev || !b) return out;
  const t = b.value, x = prev.getX(index), y = prev.getY(index), z = prev.getZ(index);
  return out.set(x + (out.x - x) * t, y + (out.y - y) * t, z + (out.z - z) * t);
}

/* Runs fn while the mesh's position attribute holds the drawn shape, so a raycast hits what is on screen. */
export function withDrawnShape(mesh, fn) {
  const pos = mesh.geometry.attributes.position, prev = mesh.geometry.attributes.prevPosition, b = mesh.userData.blend;
  if (!prev || !b) return fn();
  const latest = pos.array, drawn = mesh.userData.drawnScratch ??= new Float32Array(latest.length), t = b.value, P = prev.array;
  for (let i = 0; i < latest.length; i++) drawn[i] = P[i] + (latest[i] - P[i]) * t;
  pos.array = drawn;
  try { return fn(); } finally { pos.array = latest; }
}

/* Three applies instanceMatrix before positionNode (r185): positionLocal is the latest tick's, so the previous one is
   rebuilt from the raw geometry. */
export class InstancePrevious {
  constructor(mesh) {
    this.mesh = mesh;
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    this.array = mesh.instanceMatrix.array.slice();
    this.buffer = new THREE.InstancedInterleavedBuffer(this.array, 16, 1);
    const M = mat4(...[0, 4, 8, 12].map((o) => instancedBufferAttribute(this.buffer, 'vec4', 16, o)));
    mesh.material.positionNode = Fn(() => {
      normalLocal.assign(mix(M.mul(vec4(normalGeometry, 0)).xyz.normalize(), normalLocal.normalize(), blend));
      return mix(M.mul(vec4(positionGeometry, 1)).xyz, positionLocal, blend);
    })();
  }

  keep() {
    this.array.set(this.mesh.instanceMatrix.array.subarray(0, this.mesh.count * 16));
    this.buffer.needsUpdate = true;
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
  // The last two ticks' position and xyzw rotation of every body that can move.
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
  // Each frame: her and the toys a fraction t of the way from the previous tick's pose to the latest.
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
