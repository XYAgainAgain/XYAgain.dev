import * as THREE from 'three/webgpu';
import { TANK } from '../config.js';
import { isRunning } from '../diag/scenarios.js';
import { clickDispatch } from '../amira/locomotion/loco-click.js';

export function bindClicks({ renderer, camera, rigidMeshes, sand, bench, mantleMesh, loco, wallOptics, say }) {
  // Click to send her: the floor, a rock, the panel, or the back or side glass; Alt-click the front glass, which plain
  // clicks pass through (the camera sits beyond it). Shift crawls there at once.
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const clickable = rigidMeshes.filter(({ e }) => (e.tag === 'wall' && e.taste !== 'lid') || e.tag === 'panel' || e.tag === 'rock').map((r) => r.mesh);
  if (sand) clickable.push(sand.mesh);
  const inside = (p) => Math.abs(p.x) <= TANK.w / 2 + 0.005 && p.y >= -0.005 && p.y <= TANK.h + 0.005 && Math.abs(p.z) <= TANK.d / 2 + 0.005;
  if (bench) bench.bindPointer(renderer.domElement, camera, mantleMesh);
  renderer.domElement.addEventListener('click', (ev) => {
    if (bench?.takeClick() || isRunning() || (!bench && !loco.knobs.enabled)) return;
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    let hit = null;
    if (ev.altKey) {
      const o = ray.ray.origin, d = ray.ray.direction, t = Math.abs(d.z) > 1e-6 ? (TANK.d / 2 - o.z) / d.z : -1;
      if (t > 0) hit = new THREE.Vector3(o.x + d.x * t, o.y + d.y * t, TANK.d / 2);
      if (hit && !inside(hit)) hit = null;
    } else {
      wallOptics.bendRay(ray.ray);
      hit = ray.intersectObjects(clickable, false).map((h) => h.point).find(inside) ?? null;
    }
    if (!hit) { say('no place to go there'); return; }
    const p = [Math.max(-TANK.w / 2, Math.min(TANK.w / 2, hit.x)), Math.max(0, hit.y), Math.max(-TANK.d / 2, Math.min(TANK.d / 2, hit.z))];
    if (bench) { bench.reachTo(p); say(`reaching to ${p.map((v) => v.toFixed(2)).join(', ')}`); return; }
    say(clickDispatch(loco, p, { shift: ev.shiftKey }).msg);
  });
}
