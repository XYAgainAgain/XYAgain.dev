/* Pure rest logic: no THREE or Jolt. */

export const REST_KNOBS = {
  on: true,
  part: 0.6,             // rest weight the free arms build toward at ease
  build: 6,              // s, time constant of that build
  curl: 1,               // share of the resting curl kept (arm-rod.js curl floor)
  curlBase: 0.2,         // rad per joint, the perch's closeBase
  anchors: 2,
  anchorSegs: 3,         // segments on a floor (LOCO_KNOBS.floorCos) needed to anchor
  anchorFrom: 0.9,       // rest weight before an anchor seals firm: the gathered rest's gatherTo
  anchorTask: 1,         // N per N of her weight in water
  denTouch: true,        // in her den, curled arms seal at touch
  feelers: 1,
  feelKeep: 0.25,        // lead margin to displace the feeler
  feelRest: 0.25,        // the feeler's rest weight in her den
  leave: true,           // on a queued trip, held arms let go in her look lead
};

export function depthStep(depth, dt, k = REST_KNOBS) {
  return k.build > 0 ? depth + (k.part - depth) * (1 - Math.exp(-dt / k.build)) : k.part;
}

export function pickFeelers(cands, lead, current, n, keep) {
  const score = (a) => lead[a] + (current.has(a) ? keep : 0);
  return new Set([...cands].sort((x, y) => score(y) - score(x) || x - y).slice(0, Math.max(0, n)));
}

/* cands are { arm, segs } on a floor: a current anchor stays while it touches, the rest fill by most segs of at least min. */
export function pickAnchors(cands, current, n, min) {
  const out = new Set();
  for (const c of cands) if (current.has(c.arm) && c.segs > 0 && out.size < n) out.add(c.arm);
  for (const c of [...cands].sort((x, y) => y.segs - x.segs || x.arm - y.arm)) {
    if (out.size >= n) break;
    if (c.segs >= min) out.add(c.arm);
  }
  return out;
}
