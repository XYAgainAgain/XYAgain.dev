import { Mantle } from './body/mantle.js';
import { Arms } from './arms/arms.js';
import { Pose } from './body/pose.js';
import { Attention } from './attention.js';
import { Locomotion } from './locomotion/locomotion.js';
import { Wander } from './locomotion/loco-wander.js';
import { Carry } from './locomotion/loco-carry.js';
import { installRight } from './locomotion/loco-right.js';
import { installClimb } from './locomotion/loco-climb.js';
import { installSqueeze } from './locomotion/loco-squeeze.js';
import { installJet } from './locomotion/loco-jet.js';
import { installFew } from './locomotion/loco-few.js';
import { Den } from './locomotion/loco-den.js';
import { BrainHost } from './brain/brain-host.js';
import { BODY_SWITCHES } from './body/body-options.js';
import { rodOptions, ARM_SWITCHES } from './arms/arm-options.js';
import { locoOptions, denKnobs, LOCO_SWITCHES } from './locomotion/loco-options.js';
import { SWIM_SWITCHES } from './locomotion/swim-options.js';
import { brainOn, brainKnobs, attentionKnobs, BRAIN_SWITCHES } from './brain/brain-options.js';
import { WORLD_SWITCHES } from '../tank/world-options.js';

/* Shared by the page and the Node harness; the two apply the switches in different orders. */
export function buildAmira({ phys, W, params, seed, level, drive, mantleKnobs, armKnobs, steady = false }) {
  const { sand, start, toys } = W;
  const mantle = new Mantle(phys, { n: level, origin: start, drive, knobs: mantleKnobs });
  const { rods, couple, rodKnobs, rodMode } = rodOptions(params, { steady });
  const arms = new Arms(phys, mantle, armKnobs, { seed, rods, rodKnobs, rodMode, couple });
  const { locoOn, knobs } = locoOptions(params);
  const pose = new Pose(mantle, start, {}, { seed, rigid: !locoOn });
  pose.tick(0);
  const attention = new Attention(pose, arms, toys, { seed, knobs: attentionKnobs(params) });
  const loco = new Locomotion({ mantle, arms, pose, attention, toys }, { seed, knobs });
  loco.wander = new Wander(loco, { toys, attention, seed, ...W.wander });
  const carry = new Carry({ mantle, arms, loco });
  installClimb(loco);
  installSqueeze(loco, { apertures: W.apertures });
  const jet = installJet(loco, { seed });
  installFew(loco, { carry });
  installRight(loco);
  // Resting on the sand she settles into a den she digs; ?den=0 leaves her lying on the bed as it is.
  const den = sand ? new Den({ loco, mantle, arms, sand, jet }, { knobs: denKnobs(params) }) : null;
  // The records read locomotion's roles to tell a stroke from a station; Arms itself never sees locomotion.
  arms.records.setLoco(loco);
  return { mantle, arms, pose, attention, loco, carry, jet, den };
}

export function buildBrain({ arms, attention, pose, mantle, loco, den, jet, W }, { seed, params, real = false }) {
  return brainOn(params) ? new BrainHost({ arms, attention, pose, mantle, loco, den, jet, toys: W.toys, rock: W.rockwork?.field ?? null, site: W.start }, { seed, real, knobs: brainKnobs(params) }) : null;
}

export const SWITCHES = { ...BODY_SWITCHES, ...ARM_SWITCHES, ...LOCO_SWITCHES, ...SWIM_SWITCHES, ...BRAIN_SWITCHES, ...WORLD_SWITCHES };

/* Each entry is a switch name, or a step function that only the page runs. */
export function applySwitches(c, params, order) {
  for (const s of order) (typeof s === 'function' ? s : SWITCHES[s])(c, params);
}
