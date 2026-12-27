(function (root, factory) {
  const exportsObject = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObject;
  }
  root.RequestScheduler = exportsObject;
})(typeof self !== "undefined" ? self : globalThis, function () {
  const DEFAULT_MIN_REQUEST_INTERVAL_MS = 2000;
  const DEFAULT_MAX_REQUEST_JITTER_MS = 250;

  function defaultWait(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  function createRequestScheduler({
    minRequestIntervalMs = DEFAULT_MIN_REQUEST_INTERVAL_MS,
    maxRequestJitterMs = DEFAULT_MAX_REQUEST_JITTER_MS,
    waitImpl = defaultWait,
  } = {}) {
    let nextAllowedRequestAt = 0;
    let executionChain = Promise.resolve();
    const inFlight = new Map();

    async function waitForTurn({
      waitOverride = waitImpl,
      nowImpl = Date.now,
      randomImpl = Math.random,
    } = {}) {
      const now = nowImpl();
      const waitMs = Math.max(0, nextAllowedRequestAt - now);
      if (waitMs > 0) {
        await waitOverride(waitMs);
      }

      const randomValue = Math.min(1, Math.max(0, Number(randomImpl()) || 0));
      const jitterMs = Math.floor(randomValue * maxRequestJitterMs);
      nextAllowedRequestAt = nowImpl() + minRequestIntervalMs + jitterMs;
    }

    function enqueue(task) {
      const queuedTask = executionChain.then(task, task);
      executionChain = queuedTask.catch(() => {});
      return queuedTask;
    }

    function schedule(requestKey, task) {
      const normalizedKey = String(requestKey || "");
      if (inFlight.has(normalizedKey)) {
        return inFlight.get(normalizedKey);
      }

      const promise = enqueue(task).finally(() => {
        if (inFlight.get(normalizedKey) === promise) {
          inFlight.delete(normalizedKey);
        }
      });

      inFlight.set(normalizedKey, promise);
      return promise;
    }

    function reset() {
      nextAllowedRequestAt = 0;
      executionChain = Promise.resolve();
      inFlight.clear();
    }

    return {
      enqueue,
      schedule,
      waitForTurn,
      reset,
    };
  }

  return {
    DEFAULT_MIN_REQUEST_INTERVAL_MS,
    DEFAULT_MAX_REQUEST_JITTER_MS,
    createRequestScheduler,
  };
});
