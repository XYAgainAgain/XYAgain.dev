import * as THREE from 'three/webgpu';
import { rockRaycast } from './rock-ray.js';
import { SuckerView } from '../amira/arms/sucker-view.js';
import { ArmView } from '../amira/arms/arm-view.js';
import { BodyParts } from '../amira/body/body-parts.js';
import { TankCamera } from './camera.js';
import { wallGeometry } from './geometry.js';
import { TankLights } from './lights.js';
import { Occupancy } from './occupancy.js';
import { blend, interpGeometry, interpMaterial } from './render-interp.js';
import { contactOn, interpOn, armGirth, capsulesShown } from '../diag/view-options.js';

export function createScene({ renderer, params, legacyPane, W }) {
  // A long lens keeps the exhibit readable from the front while preserving its depth.
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x06080d);
  const camera = new THREE.PerspectiveCamera(22, innerWidth / innerHeight, 0.05, 20);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  const lights = new TankLights(scene, renderer, { legacy: legacyPane });
  const occupancy = !contactOn(params) ? null : new Occupancy(renderer, scene, {}, { rock: W.rockwork?.field });
  return { scene, camera, lights, occupancy };
}

export function buildMeshes({ phys, W, params, mantle, bench, scene, seed, pose, jet }) {
  const mats = {
    floor: new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.9 }),
    wall: new THREE.MeshStandardMaterial({ color: 0x24324a, roughness: 0.9, transparent: true, opacity: 0.25, depthWrite: false }),
    panel: new THREE.MeshStandardMaterial({ color: 0x5a4a3e, roughness: 0.95 }),
    rock: new THREE.MeshStandardMaterial({ color: 0x4e4a46, roughness: 1 }),
    toy: new THREE.MeshStandardMaterial({ color: 0xe0b23c, roughness: 0.4, metalness: 0.1 }),
    arm: new THREE.MeshStandardMaterial({ color: 0xb9503f, roughness: 0.6 }),
  };
  const rigidMeshes = [];
  for (const e of phys.rigid) {
    if (e.tag === 'sand') continue;
    if (e.tag === 'wall') { if (e.pos[2] > 0) continue; }   // the front glass stays clear
    let geo;
    if (e.tag === 'wall') geo = wallGeometry(e);
    else if (e.kind === 'mesh') {
      const m = W.rockwork.field.mesh();
      geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
      geo.setIndex(new THREE.BufferAttribute(m.indices, 1));
    }
    else if (e.kind === 'box') geo = new THREE.BoxGeometry(e.size[0] * 2, e.size[1] * 2, e.size[2] * 2);
    else if (e.kind === 'sphere') geo = new THREE.SphereGeometry(e.size[0], 20, 14);
    else if (e.kind === 'capsule') geo = new THREE.CapsuleGeometry(e.size[1], e.size[0] * 2, 4, 10);
    else geo = new THREE.CylinderGeometry(e.size[1], e.size[1], e.size[0] * 2, 16);
    const mesh = new THREE.Mesh(geo, e.taste === 'floor' ? mats.floor : mats[e.tag] ?? mats.toy);
    // Rays on the rock come from the field: a mesh raycast would test every triangle.
    if (W.rockwork && e === W.rockwork.entry) mesh.raycast = rockRaycast(W.rockwork.field, geo.attributes.position.array);
    scene.add(mesh);
    const tint = e.water ? new THREE.MeshStandardMaterial({ color: e.water.tint, roughness: 0.4, metalness: 0.1 }) : null;
    rigidMeshes.push({ e, mesh, tint });
  }
  // Blended draws are a drawn-frame matter, so a headless page keeps the tick's pose.
  const interp = interpOn(params);
  const mantleGeo = new THREE.BufferGeometry();
  // Blended, the mesh needs a separate copy of the tick's shell: mantle.positions is rewritten inside the next tick.
  const mantleDrawn = interp ? new Float32Array(mantle.positions) : mantle.positions;
  mantleGeo.setAttribute('position', new THREE.BufferAttribute(mantleDrawn, 3));
  mantleGeo.setIndex(new THREE.BufferAttribute(mantle.shell.faces, 1));
  mantleGeo.computeVertexNormals();
  const mantleMat = new THREE.MeshStandardMaterial({ color: bench ? 0x9aa7ad : 0x8c5fb0, roughness: bench ? 0.6 : 0.35, metalness: 0.05, side: THREE.DoubleSide });
  if (interp) { interpGeometry(mantleGeo); interpMaterial(mantleMat); }
  const mantleMesh = new THREE.Mesh(mantleGeo, mantleMat);
  if (interp) mantleMesh.userData.blend = blend;
  mantleMesh.position.set(...mantle.origin);
  // Its bounding sphere is from the spawn pose and never follows her, so culling would hide her from a close camera.
  mantleMesh.frustumCulled = false;
  scene.add(mantleMesh);
  const bodyParts = bench ? null : new BodyParts(mantle, scene, {}, { seed });
  if (bodyParts) { pose.eyeKnobs = bodyParts.knobs; jet.parts = bodyParts; if (interp) bodyParts.interpolate(); }
  const rootMarkers = new THREE.InstancedMesh(new THREE.SphereGeometry(0.006, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffe08a }), mantle.roots.length);
  scene.add(rootMarkers);
  const m4 = new THREE.Matrix4(), tmp3 = [0, 0, 0];
  const rootPrev = new Float64Array(mantle.roots.length * 3), rootCur = new Float64Array(mantle.roots.length * 3);
  return { mats, rigidMeshes, interp, mantleGeo, mantleDrawn, mantleMesh, bodyParts, rootMarkers, m4, tmp3, rootPrev, rootCur };
}

export function buildViews({ tank, arms, mantle, scene, params, interp, rigidMeshes }) {
  tank.suckerView = new SuckerView(arms, scene, { interp });
  const armView = tank.armView = new ArmView(arms, mantle, scene, armGirth(params), { interp });
  tank.knobs.armView = armView.knobs;
  armView.capsuleMeshes = rigidMeshes.filter((r) => r.e.tag === 'arm').map((r) => r.mesh);
  armView.capsules = capsulesShown(params);
  return armView;
}

export function markCasters({ mantleMesh, armView, bodyParts, occupancy, rigidMeshes }) {
  // She and the toys cast the contact shadows and none of them receive them, both set before the water's first patch.
  const herMeshes = [mantleMesh, armView.tubeMesh, armView.webMesh, ...(bodyParts ? [...bodyParts.parts.map((p) => p.mesh), ...bodyParts.eyes.map((e) => e.pupil)] : [])];
  for (const mesh of [...herMeshes, armView.cups, armView.ghostMesh, ...armView.capsuleMeshes]) if (mesh) mesh.userData.noContact = true;
  if (occupancy) for (const mesh of [...herMeshes, ...rigidMeshes.filter(({ e }) => e.tag === 'toy').map((r) => r.mesh)]) occupancy.registerCaster(mesh);
}

export function buildCameraRig({ camera, renderer, mantleMesh, armView, bodyParts, rigidMeshes, sand, say, snails, tank }) {
  const cameraRig = new TankCamera(camera, renderer.domElement, {
    animals: [mantleMesh, armView.tubeMesh, armView.webMesh, ...(bodyParts?.parts.map((p) => p.mesh) ?? [])].filter(Boolean),
    scenery: [...rigidMeshes.filter(({ e }) => e.tag !== 'arm').map((r) => r.mesh), ...(sand ? [sand.mesh] : [])], say,
    critters: () => snails?.trackables ?? [],
  });
  tank.cameraRig = cameraRig; tank.knobs.camera = cameraRig.knobs;
  return cameraRig;
}
