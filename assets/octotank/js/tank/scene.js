import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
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

export function createScene({ renderer, params, legacyPane, rock, rockLight = null }) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x06080d);
  const camera = new THREE.PerspectiveCamera(22, innerWidth / innerHeight, 0.05, 20);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  const lights = new TankLights(scene, renderer, { legacy: legacyPane, rockLight });
  const occupancy = !contactOn(params) ? null : new Occupancy(renderer, scene, {}, { rock });
  return { scene, camera, lights, occupancy };
}

/* The shared materials. Boxes wearing the floor, wall, and toy ones let those shaders build before the simulation answers. */
export function buildSamples(scene) {
  // `transparent` and `side` are picked to share shaders: each distinct lit one costs about 0.1 s in Firefox on Windows, and 0.7 s on a first Safari visit.
  const mats = {
    floor: new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.9, transparent: true }),
    wall: new THREE.MeshStandardMaterial({ color: 0x24324a, roughness: 0.9, transparent: true, opacity: 0.25, depthWrite: false }),
    panel: new THREE.MeshStandardMaterial({ color: 0x5a4a3e, roughness: 0.95 }),
    rock: new THREE.MeshStandardMaterial({ color: 0x4e4a46, roughness: 1 }),
    toy: new THREE.MeshStandardNodeMaterial({ roughness: 0.4, metalness: 0.1, side: THREE.DoubleSide }),
    arm: new THREE.MeshStandardMaterial({ color: 0xb9503f, roughness: 0.6 }),
  };
  // One material for every toy, colored by its mesh, so the shader is built only once.
  const plain = new THREE.Color(0xe0b23c);
  mats.toy.colorNode = uniform(plain.clone()).onObjectUpdate(({ object }) => object.userData.tint ?? plain);
  const samples = new THREE.Group();
  for (const key of ['floor', 'wall', 'toy']) {
    const box = new THREE.Mesh(new THREE.BoxGeometry(), mats[key]);
    box.userData.noContact = key === 'toy';
    samples.add(box);
  }
  scene.add(samples);
  return { mats, samples };
}

export function buildRock({ rock, rockLook, mats, scene }) {
  const m = rock.mesh(), geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
  geo.setIndex(new THREE.BufferAttribute(m.indices, 1));
  const mesh = new THREE.Mesh(geo, rockLook ? rockLook.dress(geo) : mats.rock);
  mesh.raycast = rockRaycast(rock, geo.attributes.position.array);
  scene.add(mesh);
  return mesh;
}

export function buildMeshes({ mirror, params, bench, scene, mats, samples, rockMesh }) {
  const { mantle, pose, jet, phys } = mirror;
  samples.removeFromParent();
  const rigidMeshes = [];
  for (const e of phys.rigid) {
    if (e.tag === 'sand' || e.tag === 'julia') continue;   // drawn by their views
    if (e.tag === 'wall') { if (e.pos[2] > 0) continue; }   // the front glass stays clear
    if (e.kind === 'mesh') { rigidMeshes.push({ e, mesh: rockMesh, tint: null }); continue; }
    let geo;
    if (e.tag === 'wall') geo = wallGeometry(e);
    else if (e.kind === 'box') geo = new THREE.BoxGeometry(e.size[0] * 2, e.size[1] * 2, e.size[2] * 2);
    else if (e.kind === 'sphere') geo = new THREE.SphereGeometry(e.size[0], 20, 14);
    else if (e.kind === 'capsule') geo = new THREE.CapsuleGeometry(e.size[1], e.size[0] * 2, 4, 10);
    else geo = new THREE.CylinderGeometry(e.size[1], e.size[1], e.size[0] * 2, 16);
    const mesh = new THREE.Mesh(geo, e.taste === 'floor' ? mats.floor : mats[e.tag] ?? mats.toy);
    if (e.tag === 'wall') mesh.renderOrder = -1;   // behind all see-through things, after the trim
    scene.add(mesh);
    rigidMeshes.push({ e, mesh, tint: e.water ? new THREE.Color(e.water.tint) : null });
  }
  const interp = interpOn(params);
  const mantleGeo = new THREE.BufferGeometry();
  // Separate buffer: mantle.positions is overwritten each tick.
  const mantleDrawn = new Float32Array(mantle.positions);
  mantleGeo.setAttribute('position', new THREE.BufferAttribute(mantleDrawn, 3));
  mantleGeo.setIndex(new THREE.BufferAttribute(mantle.shell.faces, 1));
  mantleGeo.computeVertexNormals();
  const mantleMat = new THREE.MeshStandardMaterial({ color: bench ? 0x9aa7ad : 0x8c5fb0, roughness: bench ? 0.6 : 0.35, metalness: 0.05, side: THREE.DoubleSide });
  if (interp) { interpGeometry(mantleGeo); interpMaterial(mantleMat); }
  const mantleMesh = new THREE.Mesh(mantleGeo, mantleMat);
  if (interp) mantleMesh.userData.blend = blend;
  mantleMesh.position.set(...mantle.origin);
  // Spawn-pose bounds don't follow her; disable culling.
  mantleMesh.frustumCulled = false;
  scene.add(mantleMesh);
  const bodyParts = bench ? null : new BodyParts(mantle, scene, {}, { seed: mirror.seed, eyeKnobs: pose.eyeKnobs });
  if (bodyParts) { jet.parts = bodyParts; if (interp) bodyParts.interpolate(); }
  const rootMarkers = new THREE.InstancedMesh(new THREE.SphereGeometry(0.006, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffe08a }), mantle.roots.length);
  scene.add(rootMarkers);
  const m4 = new THREE.Matrix4(), tmp3 = [0, 0, 0];
  const rootPrev = new Float64Array(mantle.roots.length * 3), rootCur = new Float64Array(mantle.roots.length * 3);
  return { rigidMeshes, interp, mantleGeo, mantleDrawn, mantleMesh, bodyParts, rootMarkers, m4, tmp3, rootPrev, rootCur };
}

export function buildViews({ tank, mirror: { arms, mantle }, scene, params, interp, rigidMeshes }) {
  tank.suckerView = new SuckerView(arms, scene, { interp });
  const armView = tank.armView = new ArmView(arms, mantle, scene, armGirth(params), { interp });
  tank.knobs.armView = armView.knobs;
  armView.capsuleMeshes = rigidMeshes.filter((r) => r.e.tag === 'arm').map((r) => r.mesh);
  armView.capsules = capsulesShown(params);
  return armView;
}

export function markCasters({ mantleMesh, armView, bodyParts, occupancy, rigidMeshes }) {
  // Set noContact and register casters before water's first material patch.
  const herMeshes = [mantleMesh, armView.tubeMesh, armView.webMesh, ...(bodyParts ? [...bodyParts.parts.map((p) => p.mesh), ...bodyParts.eyes.map((e) => e.pupil)] : [])];
  for (const mesh of [...herMeshes, armView.cups, armView.ghostMesh, ...armView.capsuleMeshes]) if (mesh) mesh.userData.noContact = true;
  if (occupancy) for (const mesh of [...herMeshes, ...rigidMeshes.filter(({ e }) => e.tag === 'toy').map((r) => r.mesh)]) occupancy.registerCaster(mesh);
}

export function buildCameraRig({ camera, renderer, mantleMesh, armView, bodyParts, rigidMeshes, sandView, say, snails, tank, juliaView = null }) {
  const cameraRig = new TankCamera(camera, renderer.domElement, {
    animals: [mantleMesh, armView.tubeMesh, armView.webMesh, ...(bodyParts?.parts.map((p) => p.mesh) ?? [])].filter(Boolean),
    scenery: [...rigidMeshes.filter(({ e }) => e.tag !== 'arm' && e.tag !== 'julia').map((r) => r.mesh), ...(sandView ? [sandView.mesh] : [])], say,
    critters: () => [...(snails?.view?.trackables ?? []), ...(juliaView?.parts ?? [])],
  });
  tank.cameraRig = cameraRig; tank.knobs.camera = cameraRig.knobs;
  return cameraRig;
}
