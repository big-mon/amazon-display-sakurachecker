(function () {
  const DEFAULT_ROOT_ID = "sakura-checker-result";
  const URL_POLL_INTERVAL_MS = 1000;

  function buildDetailUrl(asin) {
    if (window.SakuraContract && typeof window.SakuraContract.buildDetailUrl === "function") {
      return window.SakuraContract.buildDetailUrl(asin);
    }

    return asin ? `https://sakura-checker.jp/search/${asin}/` : null;
  }

  function getPanelRootId() {
    return (window.UiDisplay && window.UiDisplay.ROOT_ID) || DEFAULT_ROOT_ID;
  }

  class SakuraCheckerController {
    constructor() {
      this.currentAsin = null;
      this.inFlight = false;
      this.pendingRefresh = false;
      this.pendingForceRefresh = false;
      this.requestGeneration = 0;
      this.mutationObserver = null;
      this.pollIntervalId = null;
      this.popstateHandler = null;
    }

    init() {
      this.refreshForCurrentPage();
      this.observePageChanges();
    }

    destroy() {
      if (this.mutationObserver) {
        this.mutationObserver.disconnect();
        this.mutationObserver = null;
      }
      if (this.pollIntervalId !== null) {
        window.clearInterval(this.pollIntervalId);
        this.pollIntervalId = null;
      }
      if (this.popstateHandler && typeof window.removeEventListener === "function") {
        window.removeEventListener("popstate", this.popstateHandler);
        this.popstateHandler = null;
      }
    }

    getCurrentPageAsin() {
      return window.AsinExtractor ? window.AsinExtractor.extractProductASIN() : null;
    }

    getCurrentProductUrl(asin) {
      if (!asin) {
        return null;
      }

      const canonical = document.querySelector('link[rel="canonical"]');
      const canonicalHref = canonical && canonical.getAttribute("href");
      if (canonicalHref && window.AsinUtils) {
        try {
          const resolvedHref = new URL(canonicalHref, window.location.href).href;
          if (typeof window.AsinUtils.normalizeAmazonProductUrl === "function") {
            const normalizedCanonical = window.AsinUtils.normalizeAmazonProductUrl(
              resolvedHref,
              asin
            );
            if (normalizedCanonical) {
              return normalizedCanonical;
            }
          } else if (window.AsinUtils.extractAsinFromUrl(resolvedHref) === asin) {
            return resolvedHref;
          }
        } catch {
          // Fall back to the canonical /dp/<ASIN> URL when the link cannot be parsed.
        }
      }

      if (window.AsinUtils && typeof window.AsinUtils.buildAmazonProductUrl === "function") {
        return window.AsinUtils.buildAmazonProductUrl(asin);
      }

      return `https://www.amazon.co.jp/dp/${asin}`;
    }

    async refreshForCurrentPage({ forceRefresh = false } = {}) {
      if (!window.AsinExtractor || !window.UiDisplay) {
        return;
      }

      const asin = this.getCurrentPageAsin();
      if (!asin) {
        this.requestGeneration += 1;
        window.UiDisplay.remove();
        this.currentAsin = null;
        this.pendingRefresh = false;
        this.pendingForceRefresh = false;
        return;
      }

      if (this.inFlight) {
        this.pendingRefresh = true;
        this.pendingForceRefresh = this.pendingForceRefresh || forceRefresh;
        return;
      }

      const generation = this.requestGeneration + 1;
      this.requestGeneration = generation;
      this.currentAsin = asin;
      this.inFlight = true;
      this.pendingRefresh = false;
      this.pendingForceRefresh = false;

      const detailUrl = buildDetailUrl(asin);
      window.UiDisplay.renderLoading(detailUrl);
      const productUrl = this.getCurrentProductUrl(asin);
      let latestAsin = asin;

      try {
        const response = await chrome.runtime.sendMessage({
          action: "checkSakuraScore",
          asin,
          forceRefresh,
          productUrl,
        });

        latestAsin = this.getCurrentPageAsin();
        if (this.requestGeneration !== generation || latestAsin !== asin) {
          return;
        }

        if (response && response.ok) {
          window.UiDisplay.renderSuccess(response, {
            onRefresh: response.cached
              ? () => {
                  this.refreshForCurrentPage({ forceRefresh: true });
                }
              : null,
          });
        } else {
          window.UiDisplay.renderError(response);
        }
      } catch (error) {
        latestAsin = this.getCurrentPageAsin();
        if (this.requestGeneration !== generation || latestAsin !== asin) {
          return;
        }

        window.UiDisplay.renderError({
          ok: false,
          code: "network_error",
          message:
            error instanceof Error
              ? error.message
              : "Failed to talk to the background service worker.",
          sourceUrl: detailUrl,
        });
      } finally {
        this.inFlight = false;
        const pendingForceRefresh = this.pendingForceRefresh;
        const shouldRetry =
          this.pendingRefresh &&
          (pendingForceRefresh || latestAsin !== asin || !document.getElementById(getPanelRootId()));
        this.pendingRefresh = false;
        this.pendingForceRefresh = false;
        if (shouldRetry) {
          this.refreshForCurrentPage({ forceRefresh: pendingForceRefresh });
        }
      }
    }

    observePageChanges() {
      this.destroy();

      let previousUrl = window.location.href;
      const checkForPageChanges = () => {
        if (window.location.href !== previousUrl) {
          previousUrl = window.location.href;
          this.refreshForCurrentPage();
          return;
        }

        if (this.currentAsin && !document.getElementById(getPanelRootId())) {
          this.refreshForCurrentPage();
        }
      };

      this.mutationObserver = new MutationObserver(checkForPageChanges);
      this.mutationObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
      });

      if (typeof window.addEventListener === "function") {
        this.popstateHandler = checkForPageChanges;
        window.addEventListener("popstate", this.popstateHandler);
      }

      this.pollIntervalId = window.setInterval(checkForPageChanges, URL_POLL_INTERVAL_MS);
    }
  }

  window.SakuraChecker = new SakuraCheckerController();
})();
