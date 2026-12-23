import { WATER_KNOBS } from '../water/buoyancy-core.js';

export const WORLDS = ['rockwork', 'divider'];

export function worldName(params, fallback = 'rockwork') {
  const w = params.get('world');
  return WORLDS.includes(w) ? w : fallback;
}

export const ROCK_COLLIDERS = ['single', 'chunks'];

// 'single' = one mesh body; 'chunks' = culled pieces.
export function rockCollider(params, fallback = 'chunks') {
  const r = params.get('rock');
  return ROCK_COLLIDERS.includes(r) ? r : fallback;
}

export function toyOptions(params) {
  const floaters = +(params.get('floaters') ?? WATER_KNOBS.floaters) || 0;
  const count = Math.max(0, Math.min(80, +(params.get('toys') ?? 12) || 0));
  return { floaters, count };
}

export function sandOptions(params) {
  return params.get('sand') === '0' ? null : { seed: Number.isFinite(Number(params.get('sandseed'))) && params.has('sandseed') ? Number(params.get('sandseed')) : 420 };
}

export function layoutOptions(params, layoutKnobs) {
  if (params.has('gap')) layoutKnobs.gapH = +params.get('gap') || layoutKnobs.gapH;
  if (params.get('bullnose') === '0') layoutKnobs.bullnose = false;
}

export const tunnelsOn = (params) => params.get('tunnel') !== '0';
export const toysInDen = (params) => params.get('toyden') === '1';
export const waterOn = (params) => params.get('water') !== '0';
export const wantJulia = (params) => params.get('julia') === '1';
export const wantSnails = (params) => params.get('snails') !== '0';

export const WORLD_SWITCHES = {
  tunnel: (c, p) => { if (p.get('tunnel') === '0' && c.loco) c.loco.knobs.tunnels = false; },
};

export const WORLD_SWITCH_INFO = {
  world: { group: 'sw-world', label: 'World', pick: [['', 'Rockwork', 'rockwork'], ['divider', 'Divider']] },
  rock: { group: 'sw-world', label: 'Rock collider', pick: [['', 'Culled pieces', 'chunks'], ['single', 'One mesh']] },
  water: { group: 'sw-world', label: 'Seawater physics' },
  sand: { group: 'sw-world', label: 'Sand bed' },
  julia: { group: 'sw-world', label: 'Julia the Glowspiral', on: '1', hint: 'Applies to the rockwork world.' },
  snails: { group: 'sw-world', label: 'Snails' },
  snailmove: { group: 'sw-world', label: 'Snail body motion' },
  snaillook: { group: 'sw-world', label: 'Snail look', pick: [['', 'Model', 'model'], ['old', 'Old']] },
  toyden: { group: 'sw-world', label: 'Toys start in her den', on: '1' },
  armtoys: { group: 'sw-world', label: 'Arm-on-toy contact through Jolt', on: '1' },
  toys: { group: 'sw-world', label: 'Toy count', shown: true },
  floaters: { group: 'sw-world', label: 'Floater count', shown: true },
  sandseed: { group: 'sw-world', label: 'Sand seed', shown: true },
  gap: { group: 'sw-world', label: 'Divider gap', shown: true },
  bullnose: { group: 'sw-world', label: 'Rounded divider lips', hint: 'Applies to the divider world.' },
  tunnel: { group: 'sw-move', label: 'Tunnel passages', hint: 'Off removes passage routes and trips through them.' },
  seed: { group: 'sw-setup', label: 'Seed', shown: true },
};
