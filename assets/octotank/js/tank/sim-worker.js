// Dynamic imports: Firefox reports nothing when a module worker's static import is missing.
const parts = Promise.all([import('./start.js'), import('./host.js')]);
parts.catch(() => {});

/* The simulation on a separate thread. The first message starts it; the rest go to its host. */
let host = null;
onmessage = async ({ data }) => {
  if (host) { host.receive(data); return; }
  const emit = (m, transfer = []) => postMessage(m, transfer);
  try {
    const [{ startSim }, { Host }] = await parts;
    host = new Host(await startSim({ ...data, rest: async (share) => emit({ type: 'progress', share }) }), emit);
    emit({ type: 'opening', opening: host.opening() });
  } catch (err) { emit({ type: 'failed', error: err.message }); }
};
