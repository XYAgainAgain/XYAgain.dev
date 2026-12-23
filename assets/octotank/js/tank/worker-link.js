const QUIET = 60;   // s without a word while starting

/* The simulation in a worker. Resolves with the link once it has opened, or with null when it can't start. `progress(share)` hears how far along it is. */
export function openWorker(start, progress = () => {}) {
  return new Promise((resolve) => {
    let worker = null, timer = 0;
    const refuse = (why) => { clearTimeout(timer); console.warn(`Tank: no physics thread (${why}), so the page runs the physics.`); worker?.terminate(); resolve(null); };
    const wait = () => { clearTimeout(timer); timer = setTimeout(refuse, 1000 * QUIET, 'no word from it'); };
    try { worker = new Worker(new URL('./sim-worker.js', import.meta.url), { type: 'module' }); } catch (err) { refuse(err.message); return; }
    wait();
    // The page takes the link before it is ready to listen.
    let hear = null;
    const early = [], link = {
      opening: null,
      set hear(fn) { hear = fn; for (const m of early.splice(0)) fn(m); },
      send: (m, transfer = []) => worker.postMessage(m, transfer),
      close: () => worker.terminate(),
    };
    const got = (m) => {
      if (link.opening) { if (hear) hear(m); else early.push(m); return; }
      if (m.type === 'failed') { refuse(m.error); return; }
      wait();
      if (m.type === 'progress') progress(m.share);
      if (m.type === 'opening') { clearTimeout(timer); link.opening = m.opening; resolve(link); }
    };
    worker.onmessage = ({ data }) => got(data);
    worker.onmessageerror = () => got({ type: 'failed', error: 'unreadable message' });
    worker.onerror = (ev) => { ev.preventDefault(); got({ type: 'failed', error: ev.message || 'it would not load' }); };
    worker.postMessage(start);
  });
}
