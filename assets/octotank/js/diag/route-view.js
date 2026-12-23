import * as THREE from 'three/webgpu';

const MARKERS = 64;

/* Dots along her last swim route, while the panel's Show route is on. */
export class RouteView {
  constructor(scene) {
    this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.008, 8, 6), new THREE.MeshBasicMaterial({ color: 0x7fe0ff }), MARKERS);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.userData.noContact = true;
    this.rev = -1;
    scene.add(this.mesh);
  }

  update({ marked, knobs }) {
    this.mesh.visible = !!knobs.show;
    if (!knobs.show || this.rev === marked.rev) return;
    const m = new THREE.Matrix4(), P = marked.points;
    this.rev = marked.rev;
    this.mesh.count = Math.min(MARKERS, P.length);
    for (let i = 0; i < this.mesh.count; i++) this.mesh.setMatrixAt(i, m.makeTranslation(P[i][0], P[i][1], P[i][2]));
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
