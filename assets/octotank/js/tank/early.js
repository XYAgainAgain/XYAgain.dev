import { seedFromUrl } from '../../../pond/js/rng.js';
import { benchOptions } from '../diag/bench-options.js';
import { threadOn } from '../diag/view-options.js';
import { worldName } from './world-options.js';
import { openWorker } from './worker-link.js';

/* What the tank starts with, and its physics thread. The page loads this first, on a separate script tag, so the thread gets a head start. */
export const params = new URLSearchParams(location.search);
export const { benchOn, twin } = benchOptions(params);
export const start = { query: params.toString(), seed: seedFromUrl(), epoch: Date.now(), world: benchOn ? 'divider' : worldName(params) };

let share = 0, hear = null;
/* `fn(share)` hears how far along the thread is, starting with where it is by then. */
export const onProgress = (fn) => { hear = fn; fn(share); };

// The bench and the drawing share objects, so it stays on the page.
export const threaded = !benchOn && threadOn(params);
export const workerP = threaded ? openWorker(start, (now) => { share = now; hear?.(now); }) : null;
