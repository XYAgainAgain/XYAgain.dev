/* Her rest without THREE or Jolt: how deep a settled body's free arms rest, which arms anchor, and which one keeps feeling. */

export const REST_KNOBS = {
  on: true,
  part: 0.6,             // rest weight a settled body's free arms build toward, between beats and while she watches
  build: 6,              // s, the time constant of that build once she settles
  curl: 1,               // share of the resting curl a resting arm keeps however it lies (arm-rod.js curl floor)
  curlBase: 0.2,         // rad per joint added along the whole arm, the perch's closeBase
  anchors: 2,            // free arms that hold the ground at firm intent while she rests
  anchorSegs: 3,         // segments on a floor (LOCO_KNOBS.floorCos) an arm needs before it can become an anchor
  anchorFrom: 0.9,       // rest weight an anchor reaches before it seals firm: the gathered rest's gatherTo
  anchorTask: 1,         // her weight in water the anchors hold between them, N per N
  denTouch: true,        // in her den once the dig lets her go, the curled arms seal at touch where they lie, as awake
  feelers: 1,            // free arms nearest her heading that stay awake and feel
  feelKeep: 0.25,        // lead by which another arm must beat the feeler to take its place
  feelRest: 0.25,        // the feeler's rest weight in her den: calm, still awake
  leave: true,           // on a queued trip the arms rest held let go of the ground in her look lead, so she launches free
};

export function depthStep(depth, dt, k = REST_KNOBS) {
  return k.build > 0 ? depth + (k.part - depth) * (1 - Math.exp(-dt / k.build)) : k.part;
}

/* The n feelers among cands (arm indices) by lead (larger leads), the current ones kept unless beaten by keep. */
export function pickFeelers(cands, lead, current, n, keep) {
  const score = (a) => lead[a] + (current.has(a) ? keep : 0);
  return new Set([...cands].sort((x, y) => score(y) - score(x) || x - y).slice(0, Math.max(0, n)));
}

/* Up to n anchors from cands ({ arm, segs } on a floor): a current one stays while it still touches, the rest filled by
   most segments at least min. */
export function pickAnchors(cands, current, n, min) {
  const out = new Set();
  for (const c of cands) if (current.has(c.arm) && c.segs > 0 && out.size < n) out.add(c.arm);
  for (const c of [...cands].sort((x, y) => y.segs - x.segs || x.arm - y.arm)) {
    if (out.size >= n) break;
    if (c.segs >= min) out.add(c.arm);
  }
  return out;
}
