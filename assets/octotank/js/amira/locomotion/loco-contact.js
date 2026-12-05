import { ContactReading } from './contact-core.js';
import { segAtArc } from './locomotion-core.js';
import { section } from '../../diag/panel.js';

/* contact-core.js on her body after the gait and the jet each tick, a jet's hold included; it only reads.
   loco.knobs.hybrid (?hybrid=0) turns it off with every hybrid slice. */
export function installContact(loco, jet = loco.jetMode) {
  loco.knobs.hybrid ??= true;
  const R = loco.contact = new ContactReading(loco.n), M = loco.mantle, f = { p: [0, 0, 0], n: [0, 0, 0], t: [0, 0, 0] };
  R.ms = 0;
  const arm = loco.arms.arms?.[0];
  if (arm?.rad0) R.knobs.lift = arm.rad0[segAtArc(arm.arc0, R.knobs.pullReach)];
  const root = (a, p, b) => {
    M.rootFrame(a, f);
    p[0] = f.p[0]; p[1] = f.p[1]; p[2] = f.p[2];
    b[0] = f.n[0]; b[1] = f.n[1]; b[2] = f.n[2];
  };
  const u = [0, 0, 0];
  const unit = (v) => {
    const l = v ? Math.hypot(v[0], v[1], v[2]) : 0;
    if (!(l > 0.5)) return null;
    u[0] = v[0] / l; u[1] = v[1] / l; u[2] = v[2] / l;
    return u;
  };
  // The course a jet, hop, or swim flies this tick (none once its glide slows), else the travel the gait solved this tick.
  const course = () => (jet?.busy ? unit(jet.course) : loco.desire && loco.state.mode === 'crawl' ? unit(loco.d3) : null);
  let moved = M.moved;
  const listen = (dt) => {
    const t0 = performance.now();
    const on = loco.knobs.hybrid && R.knobs.on;
    // An explicit move of her body (Tip her) is no motion: no spot keeps its age across it.
    if (M.moved !== moved) { moved = M.moved; R.clear(); }
    R.read(dt, root, on ? course() : null, loco.arms.sdf?.distance ?? null);
    R.ms = performance.now() - t0;
  };
  listen.reset = () => R.clear();
  loco.listeners.add(listen);
  section('loco').add({
    name: 'Contact',
    label: () => (!(loco.knobs.hybrid && R.knobs.on) ? 'Contact: off' : R.has ? `Contact: pull ${R.pull}, push ${R.push}` : 'Contact: no course'),
    run: () => { R.knobs.on = !R.knobs.on; },
  });
  return R;
}
