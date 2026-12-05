import * as THREE from 'three/webgpu';
import { Fn, attribute, mix, uniform, renderGroup, positionLocal, normalLocal, positionGeometry, normalGeometry, mat4, vec4, instancedBufferAttribute } from 'three/tsl';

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
