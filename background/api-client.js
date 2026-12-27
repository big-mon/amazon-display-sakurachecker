(function (root, factory) {
  const exportsObject = factory(
    root.AsinUtils,
    typeof module !== "undefined" && module.exports ? require("../shared/asin-utils.js") : null,
    root.SakuraContract,
    typeof module !== "undefined" && module.exports
      ? require("../shared/sakura-contract.js")
      : null,
    root.ScoreCache,
    typeof module !== "undefined" && module.exports ? require("./score-cache.js") : null,
    root.RequestScheduler,
    typeof module !== "undefined" && module.exports ? require("./request-scheduler.js") : null,
    root.RenderedScoreClient,
    typeof module !== "undefined" && module.exports ? require("./rendered-score-client.js") : null
  );
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObject;
  }
  root.ApiClient = exportsObject;
})(
  typeof self !== "undefined" ? self : globalThis,
  function (
    globalAsinUtils,
    nodeAsinUtils,
    globalContract,
    nodeContract,
    globalScoreCache,
    nodeScoreCache,
    globalScheduler,
    nodeScheduler,
    globalClient,
    nodeClient
  ) {
    const AsinUtils = globalAsinUtils || nodeAsinUtils;
    const Contract = globalContract || nodeContract;
    const ScoreCacheModule = globalScoreCache || nodeScoreCache;
    const RequestSchedulerModule = globalScheduler || nodeScheduler;
    const RenderedScoreClient = globalClient || nodeClient;

    const BACKUP_ERROR_CODES = new Set([
      "not_found",
      "not_ready",
      "not_available",
      "url_search_required",
    ]);

    const scoreCache = ScoreCacheModule.createScoreCache();
    const requestScheduler = RequestSchedulerModule.createRequestScheduler();

    function buildDetailUrl(asin) {
      return Contract.buildDetailUrl(asin);
    }

    function buildSuccessPayload(asin, renderedResult) {
      return {
        ok: true,
        cached: false,
        fetchedAt: new Date().toISOString(),
        sourceUrl: Contract.buildDetailUrl(asin),
        score: renderedResult.score,
        verdict: renderedResult.verdict,
      };
    }

    function normalizeFetchFailure(asin, renderedResult) {
      return Contract.createFailure(
        renderedResult && renderedResult.code ? renderedResult.code : "parse_error",
        renderedResult && renderedResult.message
          ? renderedResult.message
          : "Could not extract a rendered Sakura Checker score.",
        Contract.buildDetailUrl(asin)
      );
    }

    // Only explicit retryable/missing failure codes trigger backup searches.
    function shouldRetryWithBackupSearch(renderedResult) {
      if (Contract.hasValidSuccessPayload(renderedResult)) {
        return false;
      }

      if (!renderedResult) {
        return true;
      }

      if (renderedResult.ok === false) {
        return BACKUP_ERROR_CODES.has(renderedResult.code);
      }

      return false;
    }

    async function attemptRenderedFetch(fetchRenderedScore, options, fallbackSourceUrl) {
      try {
        return Contract.normalizeSuccessPayload(await fetchRenderedScore(options));
      } catch (error) {
        return Contract.createFailure(
          "network_error",
          error instanceof Error ? error.message : "Failed to inspect Sakura Checker.",
          fallbackSourceUrl
        );
      }
    }

    async function fetchFreshScore({
      asin,
      productUrl,
      fetchRenderedScore,
      nowImpl,
      randomImpl,
      waitImpl,
    }) {
      const itemSearchUrl = Contract.buildItemSearchUrl(asin);
      const detailUrl = Contract.buildDetailUrl(asin);
      const safeProductUrl =
        AsinUtils.normalizeAmazonProductUrl(productUrl, asin) ||
        AsinUtils.buildAmazonProductUrl(asin);

      await requestScheduler.waitForTurn({
        waitOverride: waitImpl,
        nowImpl,
        randomImpl,
      });

      // Step 1: Try the lightweight Base64-ASIN itemsearch endpoint first.
      let result = await attemptRenderedFetch(
        fetchRenderedScore,
        {
          asin,
          sourceUrl: itemSearchUrl,
        },
        detailUrl
      );

      // Step 2: Fall back to detail page (+ Amazon product URL search form if needed).
      const canFallbackToUrlSearch =
        !Contract.hasValidSuccessPayload(result) &&
        result &&
        result.code !== "blocked" &&
        result.code !== "network_error" &&
        (result.code === "url_search_required" || shouldRetryWithBackupSearch(result));

      if (canFallbackToUrlSearch) {
        result = await attemptRenderedFetch(
          fetchRenderedScore,
          {
            asin,
            sourceUrl: detailUrl,
            urlSearchProductUrl: safeProductUrl,
          },
          detailUrl
        );
      }

      // Step 3: If only a % score was obtained, prefer the /5 detail view when available.
      if (Contract.isPercentScorePayload(result)) {
        const detailResult = await attemptRenderedFetch(
          fetchRenderedScore,
          {
            asin,
            sourceUrl: detailUrl,
          },
          detailUrl
        );
        if (
          Contract.hasValidSuccessPayload(detailResult) &&
          !Contract.isPercentScorePayload(detailResult)
        ) {
          result = detailResult;
        }
      }

      // Step 4: Final backup retry against itemsearch if still missing/unready.
      if (shouldRetryWithBackupSearch(result)) {
        result = await attemptRenderedFetch(
          fetchRenderedScore,
          {
            asin,
            sourceUrl: itemSearchUrl,
          },
          detailUrl
        );
      }

      if (!result || !result.ok) {
        return normalizeFetchFailure(asin, result);
      }

      if (!Contract.hasValidSuccessPayload(result)) {
        return Contract.createFailure(
          "parse_error",
          "The rendered Sakura Checker response did not include a usable score.",
          detailUrl
        );
      }

      const payload = buildSuccessPayload(asin, result);
      try {
        await scoreCache.write(asin, payload);
      } catch {
        // Cache writes are best-effort. A full local quota must not hide a fetched score.
      }
      return payload;
    }

    async function checkSakuraScore({
      asin,
      forceRefresh = false,
      productUrl,
      fetchRenderedScoreImpl,
      nowImpl,
      randomImpl,
      waitImpl,
    }) {
      const normalizedAsin = AsinUtils.normalizeAsin(asin);
      if (!normalizedAsin) {
        return Contract.createFailure("invalid_asin", "A valid Amazon ASIN is required.", null);
      }

      const detailUrl = Contract.buildDetailUrl(normalizedAsin);
      if (!RenderedScoreClient && typeof fetchRenderedScoreImpl !== "function") {
        return Contract.createFailure(
          "parse_error",
          "The rendered score client is not available in the background context.",
          detailUrl
        );
      }

      if (!forceRefresh) {
        const cachedValue = await scoreCache.read(normalizedAsin);
        if (cachedValue) {
          return { ...cachedValue, cached: true };
        }
      }

      const fetchRenderedScore =
        typeof fetchRenderedScoreImpl === "function"
          ? fetchRenderedScoreImpl
          : RenderedScoreClient.fetchRenderedScore;

      return requestScheduler.schedule(normalizedAsin, () =>
        fetchFreshScore({
          asin: normalizedAsin,
          productUrl,
          fetchRenderedScore,
          nowImpl,
          randomImpl,
          waitImpl,
        })
      );
    }

    function resetForTests() {
      requestScheduler.reset();
    }

    return {
      buildDetailUrl,
      checkSakuraScore,
      __testing: {
        reset: resetForTests,
        writeCache: scoreCache.write,
      },
    };
  }
);
