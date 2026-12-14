/* Jets, the swim, and the few-arm gaits without THREE or Jolt: the oxygen debt, the thrust law, the steering field, the
   dome's share while she thrusts, being adrift, and the two-arm overlap. loco-jet.js and loco-few.js run them on her
   live body; every number is a knob on tank.knobs.loco. Newtons here are sim forces on the 0.89 kg soft body. */

export const JET_KNOBS = {
  jetUrgency: 0.85,       // a startle this urgent jets; a gentler one crawls away
  vJetMin: 0.45,          // m/s at jetUrgency: the measured mean jet, 45.3 cm/s (A. aculeatus, Huffard 2006)
  vJetMax: 1.0,           // m/s at urgency 1: 70.1 cm/s measured in A. aculeatus, 100 cm/s in O. vulgaris (Wells 1990)
  jetKv: 6,               // 1/s the thrust closes a speed error at, over what holds the speed against drag
  jetMaxN: 5.3,           // N: 6 m/s² of headroom on her drawn 0.89 kg, about 0.2 s to 1 m/s
  jetMeters: 3,           // m of jetting that spends the whole oxygen debt ("more than a few meters is impossible")
  jetRecover: 30,         // s the debt takes to clear from full; recovery after a jet is unmeasured
  jetReady: 0.5,          // debt above which no new jet starts
  jetRest: 3,             // s after a jet before the next may start, however short it was: the heart restarts
  jetMaxT: 6,             // s one jet may thrust
  jetHz: 1.5,             // mantle pulses per second and their depth; both unmeasured in Octopus
  jetDepth: 0.06,
  jetSpread: 0.35,        // rad the trailing arms open from the travel's axis
  trailStiff: 1,          // the trailing arms' base and tip stiffness, as shares of stiffBehind: a short tank's jet
  trailTip: 0.1,          // lasts well under a second, so the arms must swing back fast
  jetStop: 0.15,          // m from a surface ahead, plus jetCoast of her drag coast, where thrust ends
  jetCoast: 0.5,
  jetTouch: 0.01,         // m from a surface where a jet meant to reach it ('touch') stops thrusting: she arrives at speed
  jetAlign0: 0.3,         // cos of the thrust's angle off the course where thrust starts, and where it is full
  jetAlign1: 0.8,
  alignK: 30,             // 1/s² and 1/s: the steering spring on that angle, and its damper on the axis's swing
  alignD: 8,
  jetDome: 0.2,           // share of the righting dome left on while she thrusts, so steering can lay her mantle level
  spreadDown: 0.5,        // rad below level the parachute's arms aim as she sinks after a jet
  spreadSpeed: 0.2,       // m/s under which a coasting jet's trailing arms open into the parachute
  landGap: 0.1,           // m from the crown to the floor that counts as landed, below landSpeed m/s
  landSpeed: 0.12,
  landMax: 10,            // s a glide may last before she is called landed wherever she is
  adriftR: 0.2,           // m clear of everything, with no anchor, for adriftT s: adrift
  adriftT: 1.5,
  swimMin: 0.05,          // m/s at urgency 0 and 1: the measured swim, 10.8 mean and 20.2 max cm/s (Huffard 2006)
  swimMax: 0.2,
  swimDist: 0.6,          // m: adrift and calm, a target this close is swum to head-first
  swimDebt: 0.3,          // of the jet's oxygen cost per meter, for the gentler head-first swim
  swimDepth: 0.03,
};

/* The pulse and glide. Octopus pulse timing and drag are unmeasured; squid give the structure, the numbers are design. */
export const PULSE_KNOBS = {
  pulse: true,            // squeezes with coasts between them; false keeps one constant push
  pulseHz: 1.2,           // squeezes a second at least, no source (dial 0.6–2)
  pulseShare: 0.35,       // the squeeze's share of a cycle, no source
  pulseSwell: 1,          // how far the refill swells her past rest, as a share of the squeeze's swing, no source
  pulseStroke: 0.08,      // the most one squeeze ejects, of her drawn volume: a third of her as cavity, a quarter of it out
  funnelR: 0.0045,        // m, the funnel mouth's radius; mirrors siphonTip in body-parts.js
  pulseStart: 1.4,        // breathStart and breathFull while she pulses: the squeeze reaches the mantle's tip
  pulseFull: 0.6,
  pulseShow: 1,           // readability: multiplies how deep the squeeze looks, as breathShow does; 1 is real size
  pulseAccelMax: 6,       // m/s² one squeeze may push: jetMaxN over her drawn 0.89 kg
  pulseExtraMax: 0.5,     // m/s² of drag beyond the law a squeeze may make up, read off the coast before it
  cdJet: 0.4,             // drag coefficients mantle-first with the arms trailing, and head-first
  cdSwim: 0.6,
  entrainAlong: 0.2,      // water she carries moving along her length, of her mass; broadside it is the mantle's addedMass
  dragLin: 0.05,          // 1/s of skin friction under the quadratic drag, so a slow body settles
  rho: 1025,              // kg/m³, seawater
  pulseLift: true,        // false: one steady push with no source holds a swim up
  webShare: 0.3,          // of each cycle's lift, the closing web's with every arm stroking full size (design)
  liftHoldV: 0.05,        // m/s back toward her route's height, at most (design)
};

export const FEW_KNOBS = {
  fewHaste: 2,            // how much sooner a free arm restarts when only one or two are left
  fewOverlap: 0.15,       // s the other arm must have been planted before a walking arm lets go
  dabTime: 0.6,           // s a dabbing arm holds its touch
  dabTilt: 0.25,          // rad of tilt that calls a dab
  dabSeek: 1.2,           // s a dab has to find the floor
  hopMinT: 0.2,           // s a lone arm's push must last to count as a hop
};

export function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
export function smoothstep(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

/* The oxygen debt: meters jetted fill it at 1/jetMeters each, and at 1 the jet must end; out of a jet it drains at
   1/jetRecover per second. A new jet waits until the debt is under jetReady and jetRest has passed. */
export class OxygenDebt {
  constructor(k = JET_KNOBS) { this.k = k; this.debt = 0; this.restT = Infinity; this.jetting = false; }
  get ready() { return !this.jetting && this.debt <= this.k.jetReady && this.restT >= this.k.jetRest; }
  get spent() { return this.debt >= 1; }
  start() {
    if (!this.ready) return false;
    this.jetting = true;
    return true;
  }
  /* Meters moved while thrusting, at `cost` of a jet's price per meter; returns whether the debt is spent. */
  add(meters, cost = 1) {
    if (Number.isFinite(meters) && meters > 0) this.debt = Math.min(1, this.debt + (meters * cost) / this.k.jetMeters);
    return this.spent;
  }
  /* Returns whether the debt is spent. */
  owe(x) {
    if (Number.isFinite(x) && x > 0) this.debt = Math.min(1, this.debt + x);
    return this.spent;
  }
  end() { if (this.jetting) { this.jetting = false; this.restT = 0; } }
  tick(dt) {
    if (!(dt > 0) || this.jetting) return;
    this.debt = Math.max(0, this.debt - dt / this.k.jetRecover);
    this.restT += dt;
  }
}

/* The speed a jet of this urgency holds: the measured mean at jetUrgency, the top at 1. */
export function jetSpeed(urgency, k = JET_KNOBS) {
  const u = clamp((urgency - k.jetUrgency) / Math.max(1e-6, 1 - k.jetUrgency), 0, 1);
  return k.vJetMin + (k.vJetMax - k.vJetMin) * u;
}

export function swimSpeed(urgency, k = JET_KNOBS) { return k.swimMin + (k.swimMax - k.swimMin) * clamp(urgency, 0, 1); }

/* Thrust in newtons on mass M (kg) to hold speed vJet along the thrust against linear drag (1/s), with vAlong her
   speed along it now: drag's share held outright, the error closed at jetKv, never past jetMaxN, never backward. */
export function jetThrust(M, drag, vJet, vAlong, k = JET_KNOBS) {
  const F = M * k.jetKv * (vJet - (Number.isFinite(vAlong) ? vAlong : 0)) + M * drag * vJet;
  return Number.isFinite(F) ? clamp(F, 0, k.jetMaxN) : 0;
}

/* The swim's thrust as an acceleration (m/s², mass-free) along unit course d at velocity v: jetThrust's hold on vWant
   along d (never backward) and `side` (1/s) of damping on her drift off it, both times `gate`, plus `sink` (her net weight
   per kg) held up at `lift`, and `pull` (m/s², or null) times gate; capped at aMax. Written into out. `level` keeps only
   the steer's level part off courseNormal(d). */
export function swimThrust(d, v, vWant, drag, sink, { kv, side, aMax }, gate = 1, lift = 1, out = [0, 0, 0], pull = null, level = false) {
  const along = v[0] * d[0] + v[1] * d[1] + v[2] * d[2], fwd = Math.max(0, kv * (vWant - along) + drag * vWant) * gate, sg = side * gate;
  out[0] = d[0] * fwd - sg * (v[0] - along * d[0]);
  out[1] = d[1] * fwd - sg * (v[1] - along * d[1]) + sink * lift;
  out[2] = d[2] * fwd - sg * (v[2] - along * d[2]);
  if (pull) { out[0] += pull[0] * gate; out[1] += pull[1] * gate; out[2] += pull[2] * gate; }
  if (level) {
    const n = courseNormal(d, _n), e = out[0] * n[0] + out[1] * n[1] + out[2] * n[2];
    out[0] -= e * n[0]; out[2] -= e * n[2]; out[1] = 0;
  }
  const l = Math.hypot(out[0], out[1], out[2]);
  if (!Number.isFinite(l)) { out[0] = 0; out[1] = 0; out[2] = 0; }
  else if (l > aMax) { const f = aMax / l; out[0] *= f; out[1] *= f; out[2] *= f; }
  return out;
}

const _n = [0, 0, 0];

/* The unit normal to course d in its vertical plane, pointing up; zero for a vertical course. */
export function courseNormal(d, out = [0, 0, 0]) {
  const x = -d[1] * d[0], y = 1 - d[1] * d[1], z = -d[1] * d[2], l = Math.hypot(x, y, z);
  if (!(l > 1e-4)) { out[0] = 0; out[1] = 0; out[2] = 0; return out; }
  out[0] = x / l; out[1] = y / l; out[2] = z / l;
  return out;
}

/* Water's drag on her body as a deceleration (m/s²) at speed v: quadratic on area A (m²) at drag coefficient Cd, over
   her mass with the water she carries (Meff, kg), plus the dragLin floor. */
export function waterDrag(v, Cd, A, Meff, k = PULSE_KNOBS) {
  const s = Math.max(0, v);
  const a = (0.5 * k.rho * Cd * A * s * s) / Math.max(1e-6, Meff) + k.dragLin * s;
  return Number.isFinite(a) ? a : 0;
}

/* The water she carries, as a share of her mass, moving along unit dir with unit long axis a: `along` end-on, `side` broadside. */
export function entrained(a, dir, along, side) {
  const c = a[0] * dir[0] + a[1] * dir[1] + a[2] * dir[2];
  return along + (side - along) * clamp(1 - c * c, 0, 1);
}

/* A closed shell's outline area (m²) seen along unit d: half the sum of its faces' areas projected on d. Exact for a
   convex shell; a fold that hides itself counts twice. */
export function frontalArea(P, faces, d) {
  let s = 0;
  for (let f = 0; f < faces.length; f += 3) {
    const a = faces[f] * 3, b = faces[f + 1] * 3, c = faces[f + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    s += Math.abs((uy * vz - uz * vy) * d[0] + (uz * vx - ux * vz) * d[1] + (ux * vy - uy * vx) * d[2]);
  }
  return s / 4;
}

/* The share (1/s) of her velocity Jolt's linear damping c takes each step of dt, given back so it nets out: Jolt scales
   a soft body's particle velocities by 1 − c·dt per step. */
export function dampBack(c, dt) { return c > 0 && dt > 0 && c * dt < 1 ? c / (1 - c * dt) : 0; }

/* The Δv (m/s) a squeeze starting at speed v adds so a cycle of `period` s averages vWant under drag(v) (m/s²): the coast
   splits around vWant, the window's loss at its mean speed is added back, and the peak it aims for stays under vMax. */
export function pulseImpulse(v, vWant, drag, period, share, vMax = Infinity) {
  const c = clamp(share, 0.05, 0.95), top = Math.min(vWant + ((1 - c) * Math.max(0, drag(vWant)) * period) / 2, vMax);
  const dv = top - v + c * period * Math.max(0, drag((Math.max(0, v) + top) / 2));
  return Number.isFinite(dv) ? Math.max(0, dv) : 0;
}

/* Squeezes a second: the dial's rate, or faster when one stroke (pulseStroke of her volume vol, m³) can't eject what a
   cycle needs against a drag force F (N); a squeeze's impulse is ρV²/(A·t) through the funnel's mouth A over time t. */
export function pulseRate(F, vol, k = PULSE_KNOBS) {
  const A = Math.PI * k.funnelR * k.funnelR, flux = Math.sqrt(Math.max(0, F) * A * clamp(k.pulseShare, 0.05, 0.95) / k.rho), Vmax = k.pulseStroke * vol;
  const hz = Math.max(k.pulseHz, Vmax > 0 ? flux / Vmax : 0);
  return Number.isFinite(hz) ? clamp(hz, 0.1, 10) : k.pulseHz;
}

/* How deep a squeeze of impulse J (N·s) over `period` s looks, as the breath depth that swings her volume vol (m³) by
   the water it ejects, capped at pulseStroke. */
export function strokeDepth(J, period, vol, k = PULSE_KNOBS) {
  const A = Math.PI * k.funnelR * k.funnelR, t = clamp(k.pulseShare, 0.05, 0.95) * period, V = Math.sqrt(Math.max(0, J) * A * t / k.rho);
  const d = Math.min(V, k.pulseStroke * vol) / Math.max(1e-9, vol * (0.5 + 0.5 * clamp(k.pulseSwell, 0, 1)));
  return Number.isFinite(d) ? d : 0;
}

/* The mantle's opening at pulse phase p, any real (it wraps): 1 full as the squeeze starts, 0 squeezed out as it ends. */
export function refillOpen(p, share) {
  const c = clamp(share, 0.05, 0.95), q = p - Math.floor(p);
  return q < c ? (1 + Math.cos((Math.PI * q) / c)) / 2 : (1 - Math.cos((Math.PI * (q - c)) / (1 - c))) / 2;
}

/* What the arm pump has to command for one arm to swing as asked: per pulse, its swing against the command at the pulse's frequency
   gives its gain and lag, and the command takes the inverse (its gain up to pumpGainMax, its lead up to pumpLeadMax). */
export class PumpTune {
  constructor() { this.reset(); }
  reset() { this.gain = 1; this.lead = 0; this.H = null; this.drop(); }
  /* Forgets the pulse in progress, which a thrust that ends or a tuning switched off leaves partial. */
  drop() { this.q = -1; this._clear(); }
  _clear() { this.cr = this.ci = this.cs = this.yr = this.yi = this.ys = this.er = this.ei = 0; this.n = 0; }
  /* q: the pulse count, phase its clock, c the command (rad), y the arm's swing (rad); a pulse is learned once it ends. */
  sample(q, phase, c, y, k) {
    if (q !== this.q) { if (this.n >= 20) this._learn(k); this._clear(); this.q = q; }
    if (!Number.isFinite(y) || !Number.isFinite(c)) return;
    const t = 2 * Math.PI * phase, co = Math.cos(t), si = Math.sin(t);
    this.cr += c * co; this.ci -= c * si; this.cs += c; this.yr += y * co; this.yi -= y * si; this.ys += y; this.er += co; this.ei -= si; this.n++;
  }
  _learn(k) {
    const n = this.n, mc = this.cs / n, my = this.ys / n;
    const cr = this.cr - mc * this.er, ci = this.ci - mc * this.ei, yr = this.yr - my * this.er, yi = this.yi - my * this.ei, cm = cr * cr + ci * ci;
    if (!(cm > 1e-8)) return;
    // Least squares over the pulses so far, each older one weighted down by pumpLearn: a quiet pulse moves it little.
    const a = clamp(k.pumpLearn, 0, 1), H = (this.H ??= [0, 0, 0]);
    H[0] = H[0] * (1 - a) + yr * cr + yi * ci; H[1] = H[1] * (1 - a) + yi * cr - yr * ci; H[2] = H[2] * (1 - a) + cm;
    this.apply(H[0] / H[2], H[1] / H[2], k);
  }
  /* Gain and lead from a transfer (re, im) of command to swing. */
  apply(re, im, k) {
    const m = Math.hypot(re, im), lag = -Math.atan2(im, re) / (2 * Math.PI);
    this.gain = m > 0 ? clamp(1 / m, 1, k.pumpGainMax) : k.pumpGainMax;
    this.lead = clamp(lag, 0, k.pumpLeadMax);
  }
}

/* One clock for the squeeze she shows and the push she gets: phase [0, pulseShare) squeezes, the rest refills. tick(dt,
   plan) asks plan(clock) for each squeeze's Δv as it begins and returns the m/s due this tick, spread as a half sine. */
export class PulseClock {
  constructor(k = PULSE_KNOBS) { this.k = k; this.reset(); }

  /* Mid-refill at her rest volume, so the mantle doesn't jump and her first squeeze follows a swell; with `now`, at the
     end of a refill, so the first tick squeezes (an escape jet expels what she holds). */
  reset(now = false) {
    const c = clamp(this.k.pulseShare, 0.05, 0.95), e0 = this._e0();
    this.phase = now ? 1 - 1e-9 : c + (1 - c) * (Math.acos(clamp(1 - 1 / (1 - e0), -1, 1)) / Math.PI);
    this.hz = this.k.pulseHz; this.dv = 0; this.depth = 0; this.squeezes = 0;
    this.dvY = 0; this.dvW = 0; this.outY = 0; this.outW = 0;
    this.nY = [0, 0, 0]; this.nW = [0, 0, 0]; this.dG = [0, 0, 0];
  }

  _e0() { return 0.5 - 0.5 * clamp(this.k.pulseSwell, 0, 1); }

  // The half sine's share of a squeeze between phases a and b.
  _win(a, b) {
    const c = clamp(this.k.pulseShare, 0.05, 0.95);
    a = clamp(a, 0, c); b = clamp(b, 0, c);
    return (Math.cos((Math.PI * a) / c) - Math.cos((Math.PI * b) / c)) / 2;
  }

  // A half sine over [0, pumpClose): the web pushes as fast as the arms close.
  _winArm(a, b) {
    const c = clamp(this.k.pumpClose ?? 0.4, 0.05, 0.95);
    a = clamp(a, 0, c); b = clamp(b, 0, c);
    return (Math.cos((Math.PI * a) / c) - Math.cos((Math.PI * b) / c)) / 2;
  }

  /* Returns the forward m/s due. A plan may also set dvY, the squeeze's lift, due in outY. Each stroke starts with the arms'
     close on screen, pumpLag behind the squeeze, and planW(clock) sizes its lift then, due in outW. */
  tick(dt, plan, planW = null) {
    if (!(dt > 0)) return 0;
    const p0 = this.phase;
    let p1 = p0 + dt * this.hz, out = 0, y = 0, wrap = false;
    if (p1 >= 1) {
      const w0 = this._win(this.phase, 1);
      out += this.dv * w0; y += this.dvY * w0;
      this.squeezes++;
      const hz = this.hz, dv = plan ? plan(this) : 0;
      this.dv = Number.isFinite(dv) ? Math.max(0, dv) : 0;
      if (!(this.dvY >= 0)) this.dvY = 0;
      // The tick's time past the rollover runs at the new squeeze's rate.
      p1 = Math.min(this.hz === hz ? p1 - 1 : ((p1 - 1) / hz) * this.hz, 0.999);
      const w1 = this._win(0, p1);
      out += this.dv * w1; y += this.dvY * w1;
      wrap = true;
    } else { const w = this._win(this.phase, p1); out = this.dv * w; y = this.dvY * w; }
    this.phase = p1;
    this.outY = y;
    let wy = 0;
    if (planW || this.dvW > 0) {
      const a0 = p0 - (this.k.pumpLag ?? 0), a = a0 - Math.floor(a0), b = a + (wrap ? p1 + 1 : p1) - p0;
      if (b >= 1) {
        wy += this.dvW * this._winArm(a, 1);
        const w = planW ? planW(this) : 0;
        this.dvW = w > 0 ? w : 0;
        wy += this.dvW * this._winArm(0, b - 1);
      } else wy = this.dvW * this._winArm(a, b);
    }
    this.outW = wy;
    return out;
  }

  get squeezing() { return this.phase < clamp(this.k.pulseShare, 0.05, 0.95); }

  /* While the arms' close carries a stroke's planned lift. */
  get stroking() {
    const a = this.phase - (this.k.pumpLag ?? 0);
    return this.dvW > 0 && a - Math.floor(a) < clamp(this.k.pumpClose ?? 0.4, 0.05, 0.95);
  }

  /* The breathing muscles' phase (0 drawn in, 1 squeezed out): out over the squeeze, back in past rest on the refill. */
  get exhale() {
    const c = clamp(this.k.pulseShare, 0.05, 0.95), e0 = this._e0(), p = this.phase;
    if (p < c) return e0 + (1 - e0) * (1 - Math.cos((Math.PI * p) / c)) / 2;
    return 1 - (1 - e0) * (1 - Math.cos((Math.PI * (p - c)) / (1 - c))) / 2;
  }

  /* Water leaving through the funnel, 0–1: fastest mid-squeeze, none on the refill. */
  get outflow() {
    const c = clamp(this.k.pulseShare, 0.05, 0.95);
    return this.phase < c ? Math.sin((Math.PI * this.phase) / c) : 0;
  }
}

/* The angular acceleration (rad/s²) turning unit axis a toward unit course d: a spring on the angle between them,
   less a damper on w, the axis's own swing rate (its spin about itself is left alone). Written into out. */
export function steerAlpha(a, d, w, k, out) {
  let x = a[1] * d[2] - a[2] * d[1], y = a[2] * d[0] - a[0] * d[2], z = a[0] * d[1] - a[1] * d[0];
  const s = Math.hypot(x, y, z), c = a[0] * d[0] + a[1] * d[1] + a[2] * d[2], th = Math.atan2(s, c);
  if (s > 1e-9) { x /= s; y /= s; z /= s; }
  else if (c < 0) {
    // Facing straight away: turn about any axis across the thrust.
    x = Math.abs(a[1]) < 0.9 ? -a[2] : 0; y = Math.abs(a[1]) < 0.9 ? 0 : a[2]; z = Math.abs(a[1]) < 0.9 ? a[0] : -a[1];
    const l = Math.hypot(x, y, z) || 1;
    x /= l; y /= l; z /= l;
  } else { x = 0; y = 0; z = 0; }
  const wa = w[0] * a[0] + w[1] * a[1] + w[2] * a[2];
  out[0] = k.alignK * th * x - k.alignD * (w[0] - wa * a[0]);
  out[1] = k.alignK * th * y - k.alignD * (w[1] - wa * a[1]);
  out[2] = k.alignK * th * z - k.alignD * (w[2] - wa * a[2]);
  return out;
}

/* steerAlpha's turn split into a yaw about world up and a pitch about the level axis across a's bearing, so a turn
   between two courses pitched alike stays level instead of tipping over the top. A vertical a falls back to steerAlpha. */
export function yawPitchAlpha(a, d, w, k, out) {
  const fa = Math.hypot(a[0], a[2]), fd = Math.hypot(d[0], d[2]);
  if (!(fa > 1e-6) || !(fd > 1e-6)) return steerAlpha(a, d, w, k, out);
  let yaw = Math.atan2(d[0], d[2]) - Math.atan2(a[0], a[2]);
  if (yaw > Math.PI) yaw -= 2 * Math.PI; else if (yaw < -Math.PI) yaw += 2 * Math.PI;
  const pitch = Math.atan2(d[1], fd) - Math.atan2(a[1], fa), rx = -a[2] / fa, rz = a[0] / fa;
  const wa = w[0] * a[0] + w[1] * a[1] + w[2] * a[2];
  out[0] = k.alignK * pitch * rx - k.alignD * (w[0] - wa * a[0]);
  out[1] = k.alignK * yaw - k.alignD * (w[1] - wa * a[1]);
  out[2] = k.alignK * pitch * rz - k.alignD * (w[2] - wa * a[2]);
  return out;
}

/* Per-vertex accelerations α × (p − c) about her mass centroid c: a rigid turn's, so their net force is zero by
   construction and their torque is her own inertia times α. Positions P (count × 3), masses m; written into out. */
export function steerAccel(P, m, n, alpha, out) {
  let M = 0, cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < n; i++) { const w = m[i]; M += w; cx += w * P[i * 3]; cy += w * P[i * 3 + 1]; cz += w * P[i * 3 + 2]; }
  if (!(M > 0)) { out.fill(0, 0, n * 3); return out; }
  cx /= M; cy /= M; cz /= M;
  const ax = alpha[0], ay = alpha[1], az = alpha[2];
  for (let i = 0; i < n; i++) {
    const rx = P[i * 3] - cx, ry = P[i * 3 + 1] - cy, rz = P[i * 3 + 2] - cz;
    out[i * 3] = ay * rz - az * ry; out[i * 3 + 1] = az * rx - ax * rz; out[i * 3 + 2] = ax * ry - ay * rx;
  }
  return out;
}

/* Takes (1 − keep) of the righting dome's lift back out, added into acc's y; the dome nets to no force already. */
export function domeCancel(dome, righting, keep, acc) {
  const g = -(1 - clamp(keep, 0, 1)) * righting;
  if (!g) return acc;
  for (let i = 0; i < dome.length; i++) acc[i * 3 + 1] += g * dome[i];
  return acc;
}

/* The adrift clock: no anchor and nothing within adriftR of her crown, for adriftT seconds. */
export function adrift(st, dist, anchors, dt, k = JET_KNOBS) {
  st.t = anchors === 0 && Number.isFinite(dist) && dist > k.adriftR ? st.t + dt : 0;
  return st.t >= k.adriftT;
}

/* How far thrust may run before she must coast: jetStop plus jetCoast of the distance her drag coasts her from speed v. */
export function stopDistance(v, drag, k = JET_KNOBS) { return k.jetStop + k.jetCoast * Math.max(0, v) / Math.max(1e-3, drag); }

/* The first hit along a ray from p in unit direction d within range, by sphere tracing distance(x, y, z, nrm); Infinity
   if none. A hit is the surface within `skin`. */
export function rayHit(distance, p, d, range, skin = 0.004, nrm = [0, 0, 0]) {
  let s = 0;
  for (let it = 0; it < 64 && s <= range; it++) {
    const r = distance(p[0] + d[0] * s, p[1] + d[1] * s, p[2] + d[2] * s, nrm);
    if (!Number.isFinite(r)) return Infinity;
    if (r <= skin) return s;
    s += Math.max(r, 0.004);
  }
  return Infinity;
}

const VOLUNTARY = new Set(['full', 'blocked', 'help', 'long']);

/* Walking on two arms, one waits to let go until the other has held its plant fewOverlap seconds, so a foot is always
   down and each arm's duty stays over half. A lost anchor still lets go. */
export function overlapHolds(why, partnerPlantedT, k = FEW_KNOBS) {
  return VOLUNTARY.has(why) && !(partnerPlantedT >= k.fewOverlap);
}
