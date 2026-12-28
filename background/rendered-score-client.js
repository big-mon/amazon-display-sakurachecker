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
  root.RenderedScoreClient = exportsObject;
})(
  typeof self !== "undefined" ? self : globalThis,
  function (globalAsinUtils, nodeAsinUtils, globalContract, nodeContract) {
    const AsinUtils = globalAsinUtils || nodeAsinUtils;
    const Contract = globalContract || nodeContract;

    const DEFAULT_TAB_TIMEOUT_MS = 15000;
    const DEFAULT_RENDER_TIMEOUT_MS = 3000;
    const DEFAULT_POLL_INTERVAL_MS = 250;
    const PARSER_SCRIPT_FILES = Object.freeze([
      "shared/asin-utils.js",
      "shared/sakura-contract.js",
      "background/parser/parser-config.js",
      "background/parser/dom-visibility.js",
      "background/parser/page-status.js",
      "background/parser/extractors.js",
      "background/parser/geometry-extractor.js",
      "background/rendered-score-parser.js",
    ]);

    function delay(milliseconds) {
      return new Promise((resolve) => setTimeout(resolve, milliseconds));
    }

    function createChromeError(defaultMessage) {
      const runtimeError =
        typeof chrome !== "undefined" && chrome.runtime ? chrome.runtime.lastError : null;
      if (runtimeError && runtimeError.message) {
        return new Error(runtimeError.message);
      }

      return new Error(defaultMessage);
    }

    function resolveTimeoutMs(value, fallback) {
      if (value === undefined || value === null) {
        return fallback;
      }

      const resolved = Number(value);
      return Number.isFinite(resolved) ? Math.max(0, resolved) : fallback;
    }

    function assertSakuraTabUrl(tab) {
      if (!tab || typeof tab.url !== "string" || !tab.url || tab.url === "about:blank") {
        return;
      }

      if (!Contract.isSakuraOriginUrl(tab.url)) {
        throw new Error("The Sakura Checker tab navigated outside sakura-checker.jp.");
      }
    }

    function tabsCreate(createProperties) {
      return new Promise((resolve, reject) => {
        if (
          typeof chrome === "undefined" ||
          !chrome.tabs ||
          typeof chrome.tabs.create !== "function"
        ) {
          reject(new Error("chrome.tabs.create is not available."));
          return;
        }

        chrome.tabs.create(createProperties, (tab) => {
          if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.lastError) {
            reject(createChromeError("Failed to create a Sakura Checker tab."));
            return;
          }

          if (!tab || typeof tab.id !== "number") {
            reject(new Error("The Sakura Checker tab did not return a valid tab ID."));
            return;
          }

          resolve(tab);
        });
      });
    }

    function tabsGet(tabId) {
      return new Promise((resolve, reject) => {
        if (
          typeof chrome === "undefined" ||
          !chrome.tabs ||
          typeof chrome.tabs.get !== "function"
        ) {
          reject(new Error("chrome.tabs.get is not available."));
          return;
        }

        chrome.tabs.get(tabId, (tab) => {
          if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.lastError) {
            reject(createChromeError("Failed to read the Sakura Checker tab state."));
            return;
          }

          resolve(tab);
        });
      });
    }

    function tabsRemove(tabId) {
      return new Promise((resolve) => {
        if (
          typeof chrome === "undefined" ||
          !chrome.tabs ||
          typeof chrome.tabs.remove !== "function"
        ) {
          resolve();
          return;
        }

        chrome.tabs.remove(tabId, () => {
          if (typeof chrome !== "undefined" && chrome.runtime) {
            void chrome.runtime.lastError;
          }
          resolve();
        });
      });
    }

    function executeScript(details, defaultMessage) {
      return new Promise((resolve, reject) => {
        if (
          typeof chrome === "undefined" ||
          !chrome.scripting ||
          typeof chrome.scripting.executeScript !== "function"
        ) {
          reject(new Error("chrome.scripting.executeScript is not available."));
          return;
        }

        chrome.scripting.executeScript(details, (injectionResults) => {
          if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.lastError) {
            reject(createChromeError(defaultMessage));
            return;
          }

          resolve(injectionResults);
        });
      });
    }

    async function injectParser(tabId) {
      await executeScript(
        {
          target: { tabId },
          files: [...PARSER_SCRIPT_FILES],
        },
        "Failed to prepare the Sakura Checker parser."
      );
    }

    async function injectParserWithRetry(tabId, options = {}) {
      const timeoutMs = resolveTimeoutMs(options.timeoutMs, DEFAULT_RENDER_TIMEOUT_MS);
      const pollIntervalMs = Number(options.pollIntervalMs || DEFAULT_POLL_INTERVAL_MS);
      const startedAt = Date.now();
      let lastError = null;

      while (Date.now() - startedAt < timeoutMs) {
        try {
          await injectParser(tabId);
          return;
        } catch (error) {
          lastError = error;
        }

        await delay(pollIntervalMs);
      }

      throw lastError || new Error("Timed out preparing the Sakura Checker parser.");
    }

    async function executeTabFunction(
      tabId,
      func,
      args = [],
      defaultMessage = "Failed to run a script."
    ) {
      const injectionResults = await executeScript(
        {
          target: { tabId },
          func,
          args,
        },
        defaultMessage
      );
      const firstResult = Array.isArray(injectionResults) ? injectionResults[0] : null;
      return firstResult ? firstResult.result : null;
    }

    function executeExtract(tabId, asin) {
      return executeTabFunction(
        tabId,
        (requestedAsin) => {
          if (
            typeof self === "undefined" ||
            !self.RenderedScoreParser ||
            typeof self.RenderedScoreParser.extractRenderedScore !== "function"
          ) {
            return {
              ok: false,
              code: "parse_error",
              message: "RenderedScoreParser.extractRenderedScore is not available.",
              retryable: false,
            };
          }

          return self.RenderedScoreParser.extractRenderedScore(document, requestedAsin);
        },
        asin ? [asin] : [],
        "Failed to inspect the rendered Sakura Checker page."
      );
    }

    function waitForTabNavigation(tabId, { requireReload = false, timeoutMs = DEFAULT_TAB_TIMEOUT_MS } = {}) {
      let cleanup = () => {};

      const promise = new Promise((resolve, reject) => {
        if (
          typeof chrome === "undefined" ||
          !chrome.tabs ||
          !chrome.tabs.onUpdated ||
          typeof chrome.tabs.onUpdated.addListener !== "function"
        ) {
          reject(new Error("chrome.tabs.onUpdated is not available."));
          return;
        }

        const hasOnRemoved = Boolean(
          chrome.tabs.onRemoved && typeof chrome.tabs.onRemoved.addListener === "function"
        );
        let settled = false;
        let sawLoading = !requireReload;
        let timeoutId = null;

        cleanup = () => {
          if (settled) {
            return;
          }

          settled = true;
          if (timeoutId !== null) {
            clearTimeout(timeoutId);
          }
          chrome.tabs.onUpdated.removeListener(handleUpdated);
          if (hasOnRemoved && typeof chrome.tabs.onRemoved.removeListener === "function") {
            chrome.tabs.onRemoved.removeListener(handleRemoved);
          }
        };

        function handleUpdated(updatedTabId, changeInfo, tab) {
          if (updatedTabId !== tabId) {
            return;
          }

          if (requireReload && changeInfo.status === "loading") {
            sawLoading = true;
            return;
          }

          if (sawLoading && (changeInfo.status === "complete" || (tab && tab.status === "complete"))) {
            cleanup();
            resolve(tab || { id: tabId, status: "complete" });
          }
        }

        function handleRemoved(removedTabId) {
          if (removedTabId !== tabId) {
            return;
          }

          cleanup();
          reject(new Error("The Sakura Checker tab was closed before loading completed."));
        }

        timeoutId = setTimeout(() => {
          cleanup();
          reject(
            new Error(
              requireReload
                ? "Timed out waiting for the Sakura Checker page to reload."
                : "Timed out waiting for the Sakura Checker tab to finish loading."
            )
          );
        }, timeoutMs);

        chrome.tabs.onUpdated.addListener(handleUpdated);
        if (hasOnRemoved) {
          chrome.tabs.onRemoved.addListener(handleRemoved);
        }

        if (!requireReload) {
          tabsGet(tabId)
            .then((tab) => {
              if (tab && tab.status === "complete") {
                cleanup();
                resolve(tab);
              }
            })
            .catch(() => {
              // Ignore read failures here and let the timeout or listener decide.
            });
        }
      });

      return {
        promise,
        cancel() {
          cleanup();
        },
      };
    }

    async function submitUrlSearch(tabId, productUrl, timeoutMs = DEFAULT_TAB_TIMEOUT_MS) {
      const reloadHandle = waitForTabNavigation(tabId, {
        requireReload: true,
        timeoutMs,
      });
      let submissionResult = null;

      try {
        submissionResult = await executeTabFunction(
          tabId,
          (submittedProductUrl) => {
            const input = document.querySelector("#urlsearchForm");
            if (!input) {
              return {
                ok: false,
                message: "The Sakura Checker search input is not available.",
              };
            }

            input.value = submittedProductUrl;
            input.setAttribute("value", submittedProductUrl);

            const form = document.querySelector("#searchForm");
            if (!form) {
              return {
                ok: false,
                message: "The Sakura Checker search form is not available.",
              };
            }

            if (typeof form.requestSubmit === "function") {
              form.requestSubmit();
              return { ok: true, method: "requestSubmit" };
            }

            if (typeof form.submit === "function") {
              form.submit();
              return { ok: true, method: "submit" };
            }

            return {
              ok: false,
              message: "The Sakura Checker search form could not be submitted.",
            };
          },
          [productUrl],
          "Failed to submit the Sakura Checker search."
        );
      } catch (error) {
        reloadHandle.cancel();
        throw error;
      }

      if (!submissionResult || submissionResult.ok !== true) {
        reloadHandle.cancel();
        throw new Error(
          submissionResult && submissionResult.message
            ? submissionResult.message
            : "Could not submit the Sakura Checker search."
        );
      }

      const reloadedTab = await reloadHandle.promise;
      assertSakuraTabUrl(reloadedTab);
    }

    async function pollExtractedScore(tabId, options = {}) {
      const timeoutMs = resolveTimeoutMs(options.timeoutMs, DEFAULT_RENDER_TIMEOUT_MS);
      const pollIntervalMs = Number(options.pollIntervalMs || DEFAULT_POLL_INTERVAL_MS);
      const asin = options.asin || null;
      const startedAt = Date.now();
      let lastResult = null;

      while (Date.now() - startedAt < timeoutMs) {
        try {
          const result = await executeExtract(tabId, asin);
          if (result && result.ok) {
            return result;
          }

          lastResult = result;
          if (result && result.retryable) {
            await delay(pollIntervalMs);
            continue;
          }

          if (result && result.code) {
            return result;
          }
        } catch (error) {
          lastResult = {
            ok: false,
            code: "network_error",
            message: error instanceof Error ? error.message : "Failed to inspect Sakura Checker.",
            retryable: true,
          };
        }

        await delay(pollIntervalMs);
      }

      return {
        ok: false,
        code: "parse_error",
        message:
          lastResult && lastResult.code === "not_ready"
            ? "Timed out waiting for Sakura Checker to render the score."
            : (lastResult && lastResult.message) ||
              "Could not extract a rendered Sakura Checker score.",
        retryable: false,
      };
    }

    async function inspectLoadedTab(tabId, { asin, timeoutMs, pollIntervalMs }) {
      await injectParserWithRetry(tabId, {
        timeoutMs,
        pollIntervalMs,
      });

      return pollExtractedScore(tabId, {
        asin,
        timeoutMs,
        pollIntervalMs,
      });
    }

    async function fetchRenderedScore({
      asin,
      sourceUrl,
      timeoutMs,
      loadTimeoutMs,
      renderTimeoutMs,
      pollIntervalMs,
      urlSearchProductUrl,
    }) {
      if (!Contract.isSakuraOriginUrl(sourceUrl)) {
        throw new Error("Refusing to open a non-Sakura Checker URL.");
      }

      const safeProductUrl = urlSearchProductUrl
        ? AsinUtils.normalizeAmazonProductUrl(urlSearchProductUrl)
        : null;
      if (urlSearchProductUrl && !safeProductUrl) {
        throw new Error("Refusing to submit a non-Amazon product URL.");
      }

      const effectiveLoadTimeoutMs = resolveTimeoutMs(
        loadTimeoutMs,
        resolveTimeoutMs(timeoutMs, DEFAULT_TAB_TIMEOUT_MS)
      );
      const effectiveRenderTimeoutMs = resolveTimeoutMs(
        renderTimeoutMs,
        resolveTimeoutMs(timeoutMs, DEFAULT_RENDER_TIMEOUT_MS)
      );
      let tab = null;

      try {
        tab = await tabsCreate({
          url: sourceUrl,
          active: false,
        });

        const loadedTab = await waitForTabNavigation(tab.id, {
          requireReload: false,
          timeoutMs: effectiveLoadTimeoutMs,
        }).promise;
        assertSakuraTabUrl(loadedTab);

        let extractionResult = await inspectLoadedTab(tab.id, {
          asin,
          timeoutMs: effectiveRenderTimeoutMs,
          pollIntervalMs,
        });

        if (safeProductUrl && (!extractionResult || !extractionResult.ok)) {
          await submitUrlSearch(tab.id, safeProductUrl, effectiveLoadTimeoutMs);
          extractionResult = await inspectLoadedTab(tab.id, {
            asin,
            timeoutMs: effectiveRenderTimeoutMs,
            pollIntervalMs,
          });
        }

        return extractionResult;
      } finally {
        if (tab && typeof tab.id === "number") {
          await tabsRemove(tab.id);
        }
      }
    }

    return {
      PARSER_SCRIPT_FILES,
      fetchRenderedScore,
    };
  }
);
