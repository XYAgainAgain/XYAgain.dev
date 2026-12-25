export function brainOn(params) {
  return params.get('brain') !== '0';
}

// She reads the light the screen shows, so ?rocklight=0 leaves her without it too.
export function darkOn(params) {
  return brainOn(params) && params.get('dark') !== '0' && params.get('rocklight') !== '0';
}

export function brainKnobs(params) {
  return { act: params.get('act') !== '0', keep: params.get('keep') !== '0', legible: params.get('legible') !== '0', zoom: params.get('zoom') !== '0', feel: params.get('feel') !== '0' };
}

export function attentionKnobs(params) {
  return params.get('curious') === '0' ? { curious: false } : {};
}

export function playFix(c, on) { c.arms.knobs.playFix = on; if (c.brain) { c.brain.brain.feltPos = on; if (c.brain.act) c.brain.act.knobs.playFix = on; } }

export function playFixControl(c) {
  return { name: 'Play fixes', switch: 'playfix', on: () => !!c.arms.knobs.playFix, label: () => `Play fixes: ${c.arms.knobs.playFix ? 'on' : 'off'}`, run: () => playFix(c, !c.arms.knobs.playFix) };
}

export const BRAIN_SWITCHES = {
  playfix: (c, p) => { if (p.get('playfix') === '0') playFix(c, false); },
};

export const BRAIN_SWITCH_INFO = {
  brain: { group: 'sw-brain', label: 'Her brain runs' },
  act: { group: 'sw-brain', label: 'Her brain turns goals into trips and arm work', needs: 'brain' },
  keep: { group: 'sw-brain', label: 'Favorites and collecting', needs: 'brain' },
  legible: { group: 'sw-brain', label: 'Readable reasons: play beats, careful inspections, resting breath, pupil marks', needs: 'brain' },
  zoom: { group: 'sw-brain', label: 'Zoomies', needs: 'brain' },
  feel: { group: 'sw-brain', label: 'Feeling wrap before a lift', needs: 'brain' },
  dark: { group: 'sw-brain', label: 'Notices light and dark', needs: 'brain' },
  curious: { group: 'sw-brain', label: 'Curious looks' },
  playfix: { group: 'sw-brain', label: 'Play fixes' },
};
