(function (root, factory) {
  const exportsObject = factory(
    root.AsinUtils,
    typeof module !== "undefined" && module.exports ? require("../shared/asin-utils.js") : null,
    root.SakuraContract,
    typeof module !== "undefined" && module.exports
      ? require("../shared/sakura-contract.js")
      : null
  );
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObject;
  }
  root.ScoreCache = exportsObject;
})(
  typeof self !== "undefined" ? self : globalThis,
  function (globalAsinUtils, nodeAsinUtils, globalContract, nodeContract) {
    const AsinUtils = globalAsinUtils || nodeAsinUtils;
    const Contract = globalContract || nodeContract;
    const DEFAULT_TTL_MS = 12 * 60 * 60 * 1000;
    const DEFAULT_KEY_PREFIX = "score:";

    function createStorageAdapter() {
      function hasStorage() {
        return (
          typeof chrome !== "undefined" &&
          chrome.storage &&
          chrome.storage.local &&
          typeof chrome.storage.local.get === "function"
        );
      }

      function readLastError() {
        return typeof chrome !== "undefined" && chrome.runtime ? chrome.runtime.lastError : null;
      }

      function get(key) {
        if (!hasStorage()) {
          return Promise.resolve(null);
        }

        return new Promise((resolve) => {
          chrome.storage.local.get([key], (result) => {
            if (readLastError()) {
              resolve(null);
              return;
            }

            resolve(result && typeof result === "object" ? result[key] || null : null);
          });
        });
      }

      function set(key, value) {
        if (!hasStorage()) {
          return Promise.resolve();
        }

        return new Promise((resolve, reject) => {
          chrome.storage.local.set({ [key]: value }, () => {
            const runtimeError = readLastError();
            if (runtimeError) {
              reject(new Error(runtimeError.message || "Failed to store the Sakura Checker score."));
              return;
            }
            resolve();
          });
        });
      }

      function remove(key) {
        if (!hasStorage() || typeof chrome.storage.local.remove !== "function") {
          return Promise.resolve();
        }

        return new Promise((resolve) => {
          chrome.storage.local.remove(key, () => {
            void readLastError();
            resolve();
          });
        });
      }

      return {
        get,
        set,
        remove,
      };
    }

    function createScoreCache({
      storage = createStorageAdapter(),
      ttlMs = DEFAULT_TTL_MS,
      keyPrefix = DEFAULT_KEY_PREFIX,
    } = {}) {
      async function read(asin) {
        const normalizedAsin = AsinUtils.normalizeAsin(asin);
        if (!normalizedAsin) {
          return null;
        }

        const cacheKey = `${keyPrefix}${normalizedAsin}`;
        const cachedValue = await storage.get(cacheKey);
        if (!cachedValue) {
          return null;
        }

        const fetchedAt = Date.parse(cachedValue.fetchedAt);
        const cacheAgeMs = Date.now() - fetchedAt;
        if (Number.isFinite(cacheAgeMs) && cacheAgeMs > ttlMs) {
          await storage.remove(cacheKey);
          return null;
        }
        if (!Number.isFinite(cacheAgeMs) || cacheAgeMs < 0) {
          return null;
        }

        const normalizedCachedValue = Contract.normalizeSuccessPayload(cachedValue);
        if (!Contract.hasValidSuccessPayload(normalizedCachedValue)) {
          return null;
        }

        return {
          ...normalizedCachedValue,
          sourceUrl: Contract.buildDetailUrl(normalizedAsin),
        };
      }

      async function write(asin, payload) {
        const normalizedAsin = AsinUtils.normalizeAsin(asin);
        if (!normalizedAsin) {
          return;
        }

        const cacheKey = `${keyPrefix}${normalizedAsin}`;
        await storage.set(cacheKey, Contract.normalizeSuccessPayload(payload));
      }

      return {
        read,
        write,
      };
    }

    return {
      DEFAULT_TTL_MS,
      DEFAULT_KEY_PREFIX,
      createStorageAdapter,
      createScoreCache,
    };
  }
);
