const queued = [];
let taker = null;

/* Where a module leaves its panel controls. They wait here until something takes them. */
export function section(id) {
  const api = { add(action) { if (taker) taker(id, action); else queued.push([id, action]); return api; } };
  return api;
}

/* Empties the queue without watching for more. */
export const drainControls = () => queued.splice(0);

/* `take(id, action, waiting)` gets every control left so far, then each new one as it comes. */
export function takeControls(take) {
  for (const [id, action] of queued.splice(0)) take(id, action, true);
  taker = take;
}
