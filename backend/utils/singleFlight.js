'use strict';

/**
 * In-flight promise coalescer ("single-flight"): when N callers ask for the same key simultaneously (e.g. a cold map
 * cell or trending listing card right after a catalog swap), only one loader runs and all N await the shared promise.
 * Failures are never cached: the key is removed as soon as the promise settles.
 */
function createSingleFlight() {
  const inFlight = new Map();

  function run(key, fn, { onCoalesced = null } = {}) {
    const existing = inFlight.get(key);
    if (existing) {
      if (onCoalesced) onCoalesced();
      return existing;
    }
    const promise = Promise.resolve().then(fn).finally(() => {
      if (inFlight.get(key) === promise) inFlight.delete(key);
    });
    inFlight.set(key, promise);
    return promise;
  }

  return {
    run,
    size: () => inFlight.size,
  };
}

module.exports = { createSingleFlight };
