export function brainOn(params) {
  return params.get('brain') !== '0';
}

export function brainKnobs(params) {
  return { act: params.get('act') !== '0', keep: params.get('keep') !== '0', legible: params.get('legible') !== '0', zoom: params.get('zoom') !== '0', feel: params.get('feel') !== '0' };
}

export function attentionKnobs(params) {
  return params.get('curious') === '0' ? { curious: false } : {};
}

// Her touches place what they feel, a goal's blocked arms sit out its sends, and her reach points stay out of solids.
export function playFix(c, on) { c.arms.knobs.playFix = on; if (c.brain) { c.brain.brain.feltPos = on; if (c.brain.act) c.brain.act.knobs.playFix = on; } }

export function playFixControl(c) {
  return { name: 'Play fixes', label: () => `Play fixes: ${c.arms.knobs.playFix ? 'on' : 'off'}`, run: () => playFix(c, !c.arms.knobs.playFix) };
}

export const BRAIN_SWITCHES = {
  playfix: (c, p) => { if (p.get('playfix') === '0') playFix(c, false); },
};
