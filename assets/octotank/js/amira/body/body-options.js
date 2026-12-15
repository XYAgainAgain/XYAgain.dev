import { MANTLE_KNOBS } from './mantle.js';
import { SHELL_LEVELS } from './mantle-core.js';

export function bodyOptions(params) {
  const level = SHELL_LEVELS[params.get('verts') ?? '500'] ?? SHELL_LEVELS[500];
  const drive = ['pin', 'free'].includes(params.get('drive')) ? params.get('drive') : 'force';
  return { level, drive };
}

export function mantleOptions(params) {
  // Any mantle knob rides the query string by name (?forceK=2000&bend=none); iters and pa are short forms
  const mantleKnobs = {};
  const alias = { iters: 'iterations', pa: 'pressurePa' };
  for (const [key, raw] of params) {
    const name = alias[key] ?? key;
    // A bare ?pa would read as 0 Pa and override the per-level pressure; blanks are skipped
    if (!(name in MANTLE_KNOBS) || raw.trim() === '') continue;
    if (typeof MANTLE_KNOBS[name] === 'string') mantleKnobs[name] = raw;
    else if (Number.isFinite(+raw)) mantleKnobs[name] = +raw;
  }
  return mantleKnobs;
}

export const BODY_SWITCHES = {
  glide: (c, p) => { if (p.get('glide') === '0') { c.mantle.knobs.addedMass = 0; c.mantle.knobs.addedSpin = 0; } },
};

export const BODY_SWITCH_INFO = {
  glide: {
    group: 'sw-body',
    label: 'Water she drags',
    state: (c) => c.mantle.knobs.addedMass !== 0 || c.mantle.knobs.addedSpin !== 0,
    hint: 'Off sets both dials under Movement → Body and Water Drag to zero.',
  },
};
