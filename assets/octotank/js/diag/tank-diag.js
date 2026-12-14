import { attachDebug } from './debug.js';
import { RodDiag } from './rod-diag.js';
import { SuckerDiag } from './sucker-diag.js';
import { BrainDiag } from './brain-diag.js';

export function debugTank({ ctx, scene, camera, renderer, bodyParts }) {
  const tank = attachDebug(ctx);
  tank.scene = scene; tank.camera = camera; tank.renderer = renderer; tank.bodyParts = bodyParts;
  if (bodyParts) tank.knobs.parts = bodyParts.knobs;
  return tank;
}

export function exposeTank({ tank, bench, attention, carry, den, loco, water }) {
  if (bench) { tank.bench = bench; tank.knobs.bench = bench.mount.k; }
  tank.attention = attention; if (attention) tank.knobs.attention = attention.knobs;
  tank.carry = carry;
  if (den) { tank.den = den; tank.knobs.den = den.knobs; }
  if (loco?.wander) { tank.travel = loco.wander.travel; tank.knobs.travel = loco.wander.travel.knobs; }
  if (loco?.hopMode) { tank.hop = loco.hopMode; tank.knobs.hop = loco.hopMode.knobs; }
  tank.water = water; tank.knobs.water = water.knobs;
}

export function attachDiags({ tank, ctx, bench, armView, arms, loco, brain }) {
  // Her intent chains stay hidden until asked for (O); the bench shows its ghost from the start.
  if (!bench) armView.ghost = false;
  if (bench) bench.view = armView;
  else if (arms._anyRod) tank.rods = ctx.rods = new RodDiag(arms, { view: () => armView });
  if (!bench) tank.suckers = ctx.suckers = new SuckerDiag(arms, { loco });
  if (brain) tank.brainDiag = ctx.brainDiag = new BrainDiag(tank);
}
