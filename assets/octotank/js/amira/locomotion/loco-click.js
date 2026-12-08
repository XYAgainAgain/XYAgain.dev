/* A click after the page's raycast, so the Node harness clicks as the page does: { msg } for the status line and the
   trip (a desire, loco.go's handle, or null). */
export function clickDispatch(loco, p, { shift = false } = {}) {
  const where = p.map((v) => v.toFixed(2)).join(', ');
  if (!loco.knobs.go || !loco.goMode) {
    // The brain's hook wakes her; with no loco.go there is no wait to hold the trip for.
    loco.beforeCommand?.(p, { purpose: 'command', urgency: shift ? 0.9 : 0.3, source: 'click' });
    // A rock top, or anywhere while she is up off the floor, goes through the swim's chooser.
    const urgency = shift ? 0.9 : 0.3, swum = !!loco.swimMode?.on && loco.swimMode.ask(p, { urgency, source: 'click' });
    if (!swum) loco.want(p, { urgency, source: 'click' });
    if (typeof swum === 'string') return { msg: `no way up there: ${swum}`, trip: null };
    return { msg: `going to ${where}${shift ? ', hurried' : ''}${swum && loco.jetMode.kind === 'swim' && loco.jetMode.phase === 'thrust' ? ', swimming' : ''}`, trip: loco.desire };
  }
  if (shift) {
    const d = loco.goMode.override(p);
    return { msg: d ? `going to ${where}, hurried, crawling at once` : 'no place to go there', trip: d };
  }
  const r = loco.go(p, { purpose: 'command', source: 'click' });
  if (typeof r === 'string') return { msg: `no way there: ${r}`, trip: null };
  const q = loco.goMode.queued;
  return { msg: `going to ${where}${q?.h === r ? ` (${q.why ?? 'looking first'})` : ''}`, trip: r };
}
