import { blend, keepPrevious } from './render-interp.js';
import { captureMode, maxShift, TELEPORT } from './render-interp-core.js';
import { renderOff, spanBlendOn, actBlendOn } from '../diag/view-options.js';

export function tankFrame({ params, tank, phys, preTick, diag, arms, mantle, mantleDrawn, mantleGeo, rootPrev, rootCur, bodyParts, attention, armView, tmp3, m4, rootMarkers, interp, captureRigid, drawBetween, syncRigid, sand, cameraRig, waterVisuals, glass, occupancy, wallOptics }) {
  // Headless runs skip drawing so the sim keeps real time; a screenshot asks for one frame.
  const headless = renderOff(params);
  let wantFrame = !headless, afterFrame = null, drawnTick = -1, drawnActs = 0, capturedActs = 0, refreshedActs = 0, span = 1, reseed = false, movedSeen = mantle.moved;
  const spanBlend = interp && spanBlendOn(params), actBlend = interp && actBlendOn(params);
  tank.renderOnce = () => new Promise((resolve) => { wantFrame = true; afterFrame = resolve; });
  let last = performance.now();
  function frame() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    // A rod reset leaves the rod unseeded until the tick that consumes it, so look before that tick runs.
    if (actBlend && diag.state.acts !== capturedActs) reseed ||= !!arms.rods?.some((r) => r && !r.started);
    if (!diag.state.paused) phys.step(dt, preTick);
    if (!wantFrame) return;
    if (headless) { wantFrame = false; }
    // Her shapes only change on a physics tick, so a frame between two ticks would rebuild them identically; a drawing
    // knob changed meanwhile shows on the next tick, at most 1/60 s later.
    const ticked = phys.stepTotal !== drawnTick;
    const reshaped = ticked || diag.state.paused || !!afterFrame;
    if (reshaped && interp) {
      // A teleport of her body snaps everything that is her; the toys each test for a jump.
      // spanblend blends a frame that ran both its ticks across the pair; actblend snaps only a rod reset or an explicit body move.
      const ticks = phys.stepTotal - drawnTick, paired = spanBlend && ticks === 2, acted = diag.state.acts !== capturedActs;
      const jumped = actBlend ? (acted && reseed) || mantle.moved !== movedSeen : acted;
      let snap = captureMode({ ticks: paired ? 1 : ticks, first: drawnTick < 0, paused: diag.state.paused, forced: !!afterFrame, acted: jumped }) === 'snap';
      capturedActs = diag.state.acts; reseed = false; movedSeen = mantle.moved;
      drawnTick = phys.stepTotal;
      mantle.sync();
      snap ||= maxShift(mantleDrawn, mantle.positions, mantle.shell.count) > TELEPORT;
      if (!snap) { keepPrevious(mantleGeo); rootPrev.set(rootCur); }
      mantleDrawn.set(mantle.positions);
      mantleGeo.attributes.position.needsUpdate = true;
      mantleGeo.computeVertexNormals();
      if (bodyParts) { attention.aimEyes(bodyParts); bodyParts.update(); bodyParts.capture(snap); }
      const mode = snap ? 'snap' : 'shift';
      tank.suckerView.update(mode);
      armView.update(mode);
      for (let r = 0; r < mantle.roots.length; r++) { mantle.rootWorld(r, tmp3); rootCur.set(tmp3, r * 3); }
      if (snap) { keepPrevious(mantleGeo); rootPrev.set(rootCur); }
      captureRigid(snap);
      span = !snap && paired ? 2 : 1;
    } else if (reshaped) {
      drawnTick = phys.stepTotal;
      mantle.sync();
      mantleGeo.attributes.position.needsUpdate = true;
      mantleGeo.computeVertexNormals();
      if (bodyParts) { attention.aimEyes(bodyParts); bodyParts.update(); }
      tank.suckerView.update();
      armView.update();
      for (let r = 0; r < mantle.roots.length; r++) {
        mantle.rootWorld(r, tmp3);
        m4.makeTranslation(tmp3[0], tmp3[1], tmp3[2]);
        rootMarkers.setMatrixAt(r, m4);
      }
      rootMarkers.instanceMatrix.needsUpdate = true;
      syncRigid();
    } else if (interp && !actBlend && diag.state.acts !== refreshedActs) {
      // A panel action between ticks (the ghost shown, a rod reset) redraws the arms at once. Her body, eyes, and siphon
      // wait for the tick, whose sim reads the siphon's pose, and that tick snaps everything through capturedActs.
      armView.update('snap');
      tank.suckerView.update('snap');
    } else if (interp && diag.state.acts !== refreshedActs) {
      armView.refreshShown();
      tank.suckerView.refreshShown();
    }
    refreshedActs = diag.state.acts;
    // Across a pair the previous state is two ticks back, so the drawn moment stays one tick behind the clock.
    if (interp) { blend.value = (span - 1 + phys.alpha) / span; drawBetween(blend.value); }
    sand?.update(dt);
    cameraRig.update(dt);
    waterVisuals.update(phys.time);
    glass.update();
    // The water's material patch is the only reader of the map, so it isn't drawn while the water is hidden. Only a tick
    // or a panel action (Tip, a rod reset, a knob) can move her or a toy, so other frames, paused ones too, keep the map.
    if (waterVisuals.enabled && occupancy) { occupancy.capture(phys.time, ticked || !!afterFrame || diag.state.acts !== drawnActs); drawnActs = diag.state.acts; }
    wallOptics.withoutPanes(() => glass.withoutShine(() => waterVisuals.beforeRender(phys.time)));
    wallOptics.render(phys.time);
    if (afterFrame) { const f = afterFrame; afterFrame = null; f(); }
    if (!headless) diag.frame(now);
  }
  return { frame, get last() { return last; }, set last(v) { last = v; } };
}
