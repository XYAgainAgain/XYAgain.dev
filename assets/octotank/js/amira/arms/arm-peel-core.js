
/* Arc ratio of X[0..i] over rest length len0 (1 if degenerate). */
export function anatStretch(X, len0, i) {
  let x = 0, r = 0;
  for (let j = 0, p = 0; j < i; j++, p += 3) {
    x += Math.hypot(X[p + 3] - X[p], X[p + 4] - X[p + 1], X[p + 5] - X[p + 2]);
    r += len0[j];
  }
  const s = x / r;
  return r > 1e-9 && Number.isFinite(s) ? s : 1;
}

export function anatSpans(X, len0, n, out) {
  let x = 0, r = 0;
  out[0] = 1;
  for (let i = 1, p = 0; i < n; i++, p += 3) {
    x += Math.hypot(X[p + 3] - X[p], X[p + 4] - X[p + 1], X[p + 5] - X[p + 2]);
    r += len0[i - 1];
    out[i] = r > 1e-9 && Number.isFinite(x / r) ? x / r : 1;
  }
  return out;
}

/* Writes [worstIntentStrain, worstAnatStretch, worstAnatSeg] to out. Intent arc cancels commanded stretch and segment −1 means no seal. */
export function worstStretches(X, I, len0, sealed, S, out, base = null) {
  let x = 0, y = 0, r = 0, ws = 1, wa = 1, ja = -1;
  for (let j = 0, p = 0; j < S; j++, p += 3) {
    x += Math.hypot(X[p + 3] - X[p], X[p + 4] - X[p + 1], X[p + 5] - X[p + 2]);
    y += Math.hypot(I[p + 3] - I[p], I[p + 4] - I[p + 1], I[p + 5] - I[p + 2]);
    r += len0[j];
    if (!sealed[j]) continue;
    if (y > 1e-6) {
      let s = x / y;
      // Measure strain relative to minimum seen since seal birth (floored at 1).
      if (base) { if (s < base[j]) base[j] = s; s /= Math.max(1, base[j]); }
      if (s > ws) ws = s;
    }
    if (r > 1e-9 && x / r > wa) { wa = x / r; ja = j; }
  }
  out[0] = ws; out[1] = wa; out[2] = ja;
  return out;
}

/* Each seal must exceed both stretch measures on its own. Returns 1 if none qualify for measurement. */
export function worstBoth(X, I, len0, sealed, S) {
  let x = 0, y = 0, r = 0, worst = 1;
  for (let j = 0, p = 0; j < S; j++, p += 3) {
    x += Math.hypot(X[p + 3] - X[p], X[p + 4] - X[p + 1], X[p + 5] - X[p + 2]);
    y += Math.hypot(I[p + 3] - I[p], I[p + 4] - I[p + 1], I[p + 5] - I[p + 2]);
    r += len0[j];
    if (sealed[j] && y > 1e-6 && r > 1e-9) { const s = Math.min(x / y, x / r); if (s > worst) worst = s; }
  }
  return worst;
}

/* s; time to reach halfway to popStretch at `rate` (1/s), clamped to [peelFast·dt, peelTime]. */
export function emergencyTime(s, rate, dt, k) {
  const fast = Math.max(1, k.peelFast) * dt;
  const t = rate > 0 ? (0.5 * (k.popStretch - s)) / rate : Infinity;
  return Math.max(fast, Math.min(k.peelTime, t));
}

/* Sorts segs[0..n) descending (tip-first) in place and writes staggered start times into at. */
export function rippleOrder(segs, n, t0, stagger, at) {
  for (let a = 1; a < n; a++) {
    const v = segs[a];
    let b = a - 1;
    while (b >= 0 && segs[b] < v) { segs[b + 1] = segs[b]; b--; }
    segs[b + 1] = v;
  }
  for (let r = 0; r < n; r++) at[r] = t0 + r * Math.max(0, stagger);
  return segs;
}

export function relaxStep(R, lamMax, hi, rise, dt, k) {
  let on = false;
  const up = Math.max(0, k.dragRate) * dt, down = Math.max(0, k.dragRecover) * dt;
  for (let s = 0; s < R.length; s++) {
    if (s <= hi && rise) R[s] = Math.min(Math.max(0, lamMax[s] - 1), R[s] + up);
    else if (s > hi) R[s] = Math.max(0, R[s] - down);
    if (R[s] > 0) on = true;
  }
  return on;
}

export function commandedStretch(lam, len0, i) {
  let x = 0, r = 0;
  for (let j = 0; j < i; j++) { x += len0[j] * lam[j]; r += len0[j]; }
  return r > 1e-9 ? x / r : 1;
}
