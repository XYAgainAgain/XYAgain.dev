/* Returns { msg, trip }; trip is a desire, a loco.go handle, or null. */
export function clickDispatch(loco, p, { shift = false } = {}) {
  const where = p.map((v) => v.toFixed(2)).join(', ');
  if (!loco.knobs.go || !loco.goMode) {
    loco.beforeCommand?.(p, { purpose: 'command', urgency: shift ? 0.9 : 0.3, source: 'click' });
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
