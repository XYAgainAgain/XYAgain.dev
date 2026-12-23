import { blend, captureShell } from './render-interp.js';
import { captureMode } from './render-interp-core.js';
import { renderOff, spanBlendOn, actBlendOn } from '../diag/view-options.js';

export function tankFrame({ params, tank, diag, pacer, mirror, mantleDrawn, mantleGeo, rootPrev, rootCur, bodyParts, armView, tmp3, m4, rootMarkers, interp, captureRigid, drawBetween, syncRigid, sandView, cameraRig, waterVisuals, glass, occupancy, wallOptics, dress }) {
  const { mantle } = mirror;
  // Headless runs present a frame only on explicit request.
  const headless = renderOff(params);
  let drawnTick = -1, drawnActs = 0, capturedActs = 0, refreshedActs = 0, span = 1, movedSeen = mantle.moved;
  const spanBlend = interp && spanBlendOn(params), actBlend = interp && actBlendOn(params);
  tank.renderOnce = () => pacer.picture();
  let last = performance.now(), activeAt = null, resumes = 0;
  let wasTicked = false, owed = false, view = null;
  const cameraStill = (camera) => {
    camera.updateMatrixWorld();
    const same = !!view?.equals(camera.matrixWorld);
    (view ??= camera.matrixWorld.clone()).copy(camera.matrixWorld);
    return same;
  };
  function advance(now) {
    if (globalThis.document?.hidden) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (diag.state.paused) activeAt = null;
    else {
      if (resumes !== diag.state.resumes) {
        resumes = diag.state.resumes;
        activeAt = null;
      }
      if (mirror.phys.stepTotal && activeAt !== null && now - activeAt > 2000) pacer.ask({ kind: 'away', duration: now - activeAt, epoch: Date.now() });
      activeAt = now;
    }
    const { edited, picture } = pacer.advance(dt);
    if (headless && !picture) return;
    draw(now, dt, edited);
    if (picture) pacer.shown();
  }
  function draw(now, dt, edited) {
    // Shapes change only on ticks; uncaptured drawing edits wait until the next tick.
    const { time, stepTotal } = mirror.phys, ticked = stepTotal !== drawnTick, reshaped = ticked || diag.state.paused || edited;
    if (reshaped && interp) {
      // Body teleports snap all of her; toys test teleports individually.
      const ticks = stepTotal - drawnTick, paired = spanBlend && ticks === 2, acted = diag.state.acts !== capturedActs;
      const jumped = mantle.moved !== movedSeen || mirror.rodReset || (!actBlend && acted);
      let snap = captureMode({ ticks: paired ? 1 : ticks, first: drawnTick < 0, paused: diag.state.paused, forced: edited, acted: jumped }) === 'snap';
      capturedActs = diag.state.acts; mirror.rodReset = false; movedSeen = mantle.moved;
      drawnTick = stepTotal;
      snap = captureShell(mantle, mantleGeo, rootPrev, rootCur, tmp3, snap);
      if (bodyParts) { bodyParts.update(); bodyParts.capture(snap); }
      const mode = snap ? 'snap' : 'shift';
      tank.suckerView.update(mode);
      armView.update(mode);
      captureRigid(snap);
      span = !snap && paired ? 2 : 1;
    } else if (reshaped) {
      drawnTick = stepTotal;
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
    if (interp) { blend.value = (span - 1 + pacer.alpha) / span; drawBetween(blend.value); }
    dress();
    sandView?.update(edited ? 1 : dt);
    cameraRig.update(dt);
    tank.juliaView?.update(time);
    waterVisuals.update(time);
    glass.update();
    // Side passes skip a frame with a new tick, never two in a row, to spread the load; a moving camera needs them at once.
    const wait = cameraStill(cameraRig.camera) && ticked && !wasTicked && !edited && !diag.state.paused;
    wasTicked = ticked;
    owed ||= ticked || edited || diag.state.acts !== drawnActs; drawnActs = diag.state.acts;
    if (!wait) {
      // Only water reads occupancy; skip capture when water is off or nothing moved.
      if (waterVisuals.enabled && occupancy) { occupancy.capture(time, owed); owed = false; }
      wallOptics.withoutPanes(() => glass.withoutShine(() => waterVisuals.beforeRender(time, edited)));
    }
    wallOptics.render(time, !wait, edited);
    if (!headless) diag.frame(now);
  }
  return { frame: () => advance(performance.now()), advance, get last() { return last; }, set last(v) { last = v; } };
}
