const TURN = 12;   // ms of answers before the page gets a turn

// Three.js r185 waits a whole frame, ten times a shader, where scheduler.yield is missing (Safari).
if (!globalThis.scheduler?.yield) (globalThis.scheduler ??= {}).yield = () => new Promise((resolve) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); resolve(); };
  port2.postMessage(0);
});

/* Firefox's WebGL has no KHR_parallel_shader_compile, so Three.js would block the page on each link. This stand-in answers "not done" until the gate opens, while the driver works through the links. */
function answerLater({ gl, parallel }, gate) {
  if (!gl || parallel) return parallel;
  let began = 0;
  return { get COMPLETION_STATUS_KHR() {
    const now = performance.now();
    if (gate.open && !began) { began = now; setTimeout(() => { began = 0; }); }
    // Neither query waits for the link: DELETE_STATUS is false, and ATTACHED_SHADERS is 2 (truthy).
    return !gate.open || now - began > TURN ? gl.DELETE_STATUS : gl.ATTACHED_SHADERS;
  } };
}

/* Builds the shaders the first frame needs. The page writes one at a time and hands it over, and the driver builds them behind it. */
export class WarmUp {
  constructor({ renderer, scene, camera }) {
    Object.assign(this, { renderer, scene, camera, seen: new Set(), objects: [], jobs: [], line: Promise.resolve(), gate: { open: false }, built: 0, progress: () => {} });
    const { backend } = renderer, { parallel, createRenderPipeline: create } = backend;
    this.restore = () => Object.assign(backend, { parallel, createRenderPipeline: create });
    backend.parallel = answerLater(backend, this.gate);
    // Three.js asks for this partway through the builds and keeps the answer; by then Firefox would hold it behind every link in the queue.
    backend.capabilities?.getUniformBufferLimit();
    backend.createRenderPipeline = (...args) => { create.apply(backend, args); this.handed?.(); };
  }

  /* Queues these objects' shaders for the screen. Returns at once. */
  start(objects) {
    for (const object of objects) {
      const key = [[].concat(object.material).map((m) => m.uuid), Object.keys(object.geometry.attributes), !!object.isInstancedMesh].join();
      if (!this.seen.has(key)) { this.seen.add(key); this.objects.push(object); this._queue(object, null); }
    }
  }

  // Three.js reads the render target until it hands a shader over, so the target can change between two objects.
  _queue(object, target) {
    this.line = this.line.then(() => {
      const handed = new Promise((resolve) => { this.handed = resolve; });
      this.renderer.setRenderTarget(target);
      const job = this.renderer.compileAsync(object, this.camera, this.scene).then(() => { this.built++; return this.progress(); });
      this.jobs.push(job);
      return Promise.race([handed, job.catch(() => {})]);
    });
  }

  /* Queues all but `screenOnly` for each of the other targets, then waits for everything. */
  async finish({ screenOnly, targets, progress }) {
    const { renderer, jobs } = this, before = renderer.getRenderTarget();
    for (const target of targets) for (const object of this.objects) if (!screenOnly.includes(object)) this._queue(object, target);
    await this.line;
    renderer.setRenderTarget(before);
    this.progress = () => progress(this.built / jobs.length);
    this.gate.open = true;
    const failed = (await Promise.allSettled(jobs)).find((r) => r.status === 'rejected');
    this.restore();
    if (failed) console.warn('Tank: a shader failed to build ahead, so the first frames try again.', failed.reason);
  }
}

export function drawn(root) {
  const objects = [];
  root.traverseVisible((o) => { if (o.isMesh || o.isLine || o.isPoints) objects.push(o); });
  return objects;
}
