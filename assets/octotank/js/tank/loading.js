const PAINT_EVERY = 50;   // ms

/* Without its markup, every call does nothing. */
export function createLoading(root) {
  const bar = root?.querySelector('progress'), share = root?.querySelector('.loading-share');
  let painted = -Infinity, over = false;
  return {
    /* Shows 0–1, then lets the page paint, at most every PAINT_EVERY ms. */
    async to(value) {
      if (!root || over) return;
      // A fallback starts over, but the line never goes back.
      const percent = Math.max(bar.value, Math.round(100 * value));
      bar.value = percent; share.textContent = `${percent}%`;
      if (performance.now() - painted < PAINT_EVERY) return;
      // A hidden tab gets no animation frames, so a timer backs one up.
      await new Promise((resolve) => { setTimeout(resolve, 100); requestAnimationFrame(() => setTimeout(resolve, 0)); });
      painted = performance.now();
    },
    done() {
      if (!root || over) return;
      over = true;
      root.classList.add('done');
      setTimeout(() => root.remove(), 600);
    },
  };
}
