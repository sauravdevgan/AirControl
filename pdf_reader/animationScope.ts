/**
 * StPageFlip 2.0.7 starts a recursive RAF loop but destroy() does not stop it.
 * Capture only frames scheduled synchronously by this instance and by its own
 * callbacks. The browser API is restored before returning to any other code.
 * Cancelling this scope stops the loop on mode changes and React unmounts.
 */
export function createAnimationScope() {
  const schedule = window.requestAnimationFrame.bind(window);
  const frames = new Set<number>();
  let disposed = false;

  function run<T>(operation: () => T): T {
    const previous = window.requestAnimationFrame;
    window.requestAnimationFrame = callback => {
      if (disposed) return 0;
      const id = schedule(time => {
        frames.delete(id);
        if (!disposed) run(() => callback(time));
      });
      frames.add(id);
      return id;
    };
    try { return operation(); }
    finally { window.requestAnimationFrame = previous; }
  }

  return {
    run,
    dispose() {
      disposed = true;
      for (const id of frames) window.cancelAnimationFrame(id);
      frames.clear();
    },
  };
}
