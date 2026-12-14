import { WATER_KNOBS } from '../water/buoyancy-core.js';

export const WORLDS = ['rockwork', 'divider'];

export function worldName(params, fallback = 'rockwork') {
  const w = params.get('world');
  return WORLDS.includes(w) ? w : fallback;
}

export const ROCK_COLLIDERS = ['single', 'chunks'];

/* ?rock=single: the rock as a plain mesh body. The default hands it over as culled pieces; one piece covers the grid. */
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
export const wantSnails = (params) => params.get('snails') !== '0';

export const WORLD_SWITCHES = {
  tunnel: (c, p) => { if (p.get('tunnel') === '0' && c.loco) c.loco.knobs.tunnels = false; },
};
