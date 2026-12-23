import { isRunning } from '../diag/scenarios.js';
import { blend, captureShell } from './render-interp.js';
import { captureMode } from './render-interp-core.js';
import { renderOff, spanBlendOn, actBlendOn } from '../diag/view-options.js';

export function tankFrame({ params, tank, phys, preTick, diag, arms, mantle, mantleDrawn, mantleGeo, rootPrev, rootCur, bodyParts, armView, tmp3, m4, rootMarkers, interp, captureRigid, drawBetween, syncRigid, sand, cameraRig, waterVisuals, glass, occupancy, wallOptics }) {
  // Headless runs present a frame only on explicit request.
  const headless = renderOff(params);
  let wantFrame = !headless, afterFrame = null, drawnTick = -1, drawnActs = 0, capturedActs = 0, refreshedActs = 0, span = 1, reseed = false, movedSeen = mantle.moved;
  const spanBlend = interp && spanBlendOn(params), actBlend = interp && actBlendOn(params);
  tank.renderOnce = () => new Promise((resolve) => { wantFrame = true; afterFrame = resolve; });
  let last = performance.now(), activeAt = null, resumes = tank.commands?.resumes;
  // Rod resets stay !started until arms.tick consumes them; sample just before.
  preTick.beforeArms = () => {
    if (interp) reseed ||= !!arms.rods?.some((r) => r && !r.started);
  };
  let pending = false, wasTicked = false, owed = false, view = null;
  const cameraStill = (camera) => {
    camera.updateMatrixWorld();
    const same = !!view?.equals(camera.matrixWorld);
    (view ??= camera.matrixWorld.clone()).copy(camera.matrixWorld);
    return same;
  };
  // Yield a macrotask between paired ticks so scenario awaits can queue commands.
  const between = () => isRunning() && new Promise((resolve) => setTimeout(() => resolve(!diag.state.paused && !globalThis.document?.hidden), 0));
  function advance(now) {
    if (pending || globalThis.document?.hidden) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (diag.state.paused) activeAt = null;
    else {
      if (resumes !== tank.commands?.resumes) {
        resumes = tank.commands.resumes;
        activeAt = null;
      }
      if (phys.stepTotal && activeAt !== null && now - activeAt > 2000) tank.commands.away(now - activeAt, Date.now());
      activeAt = now;
      const batch = phys.step(dt, preTick, between);
      if (batch?.then) {
        pending = true;
        return batch.then(() => draw(now, dt)).finally(() => { pending = false; });
      }
    }
    draw(now, dt);
  }
  function draw(now, dt) {
    if (!wantFrame || globalThis.document?.hidden) return;
    if (headless) { wantFrame = false; }
    // Shapes change only on ticks; uncaptured drawing edits wait until the next tick.
    const ticked = phys.stepTotal !== drawnTick;
    const reshaped = ticked || diag.state.paused || !!afterFrame;
    if (reshaped && interp) {
      // Body teleports snap all of her; toys test teleports individually.
      const ticks = phys.stepTotal - drawnTick, paired = spanBlend && ticks === 2, acted = diag.state.acts !== capturedActs;
      const jumped = mantle.moved !== movedSeen || reseed || (!actBlend && acted);
      let snap = captureMode({ ticks: paired ? 1 : ticks, first: drawnTick < 0, paused: diag.state.paused, forced: !!afterFrame, acted: jumped }) === 'snap';
      capturedActs = diag.state.acts; reseed = false; movedSeen = mantle.moved;
      drawnTick = phys.stepTotal;
      snap = captureShell(mantle, mantleGeo, rootPrev, rootCur, tmp3, snap);
      if (bodyParts) { bodyParts.update(); bodyParts.capture(snap); }
      const mode = snap ? 'snap' : 'shift';
      tank.suckerView.update(mode);
      armView.update(mode);
      captureRigid(snap);
      span = !snap && paired ? 2 : 1;
    } else if (reshaped) {
      drawnTick = phys.stepTotal;
      mantleDrawn.set(mantle.positions);
      mantleGeo.attributes.position.needsUpdate = true;
      mantleGeo.computeVertexNormals();
      if (bodyParts) { bodyParts.update(); }
      tank.suckerView.update();
      armView.update();
      for (let r = 0; r < mantle.roots.length; r++) {
        mantle.rootWorld(r, tmp3);
        m4.makeTranslation(tmp3[0], tmp3[1], tmp3[2]);
        rootMarkers.setMatrixAt(r, m4);
      }
      rootMarkers.instanceMatrix.needsUpdate = true;
      syncRigid();
    } else if (!interp && diag.state.acts !== refreshedActs) {
      armView.update();
      tank.suckerView.update();
    } else if (interp && !actBlend && diag.state.acts !== refreshedActs) {
      armView.update('snap');
      tank.suckerView.update('snap');
    } else if (interp && diag.state.acts !== refreshedActs) {
      armView.refreshShown();
      tank.suckerView.refreshShown();
    }
    refreshedActs = diag.state.acts;
    // Paired frames span two ticks, so drawn time trails the clock by one tick.
    if (interp) { blend.value = (span - 1 + phys.alpha) / span; drawBetween(blend.value); }
    sand?.update(dt);
    cameraRig.update(dt);
    tank.juliaView?.update(phys.time);
    waterVisuals.update(phys.time);
    glass.update();
    // Side passes skip a physics frame, never two in a row, to spread the load; a moving camera needs them at once.
    const wait = cameraStill(cameraRig.camera) && ticked && !wasTicked && !afterFrame && !diag.state.paused;
    wasTicked = ticked;
    owed ||= ticked || !!afterFrame || diag.state.acts !== drawnActs; drawnActs = diag.state.acts;
    if (!wait) {
      // Only water reads occupancy; skip capture when water is off or nothing moved.
      if (waterVisuals.enabled && occupancy) { occupancy.capture(phys.time, owed); owed = false; }
      wallOptics.withoutPanes(() => glass.withoutShine(() => waterVisuals.beforeRender(phys.time)));
    }
    wallOptics.render(phys.time, !wait);
    if (afterFrame) { const f = afterFrame; afterFrame = null; f(); }
    if (!headless) diag.frame(now);
  }
  return { frame: () => advance(performance.now()), advance, get last() { return last; }, set last(v) { last = v; } };
}
