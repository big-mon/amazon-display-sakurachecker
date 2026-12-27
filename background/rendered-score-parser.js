(function (root, factory) {
  const exportsObject = factory(
    root.AsinUtils,
    typeof module !== "undefined" && module.exports ? require("../shared/asin-utils.js") : null,
    root.SakuraPageStatus,
    typeof module !== "undefined" && module.exports ? require("./parser/page-status.js") : null,
    root.SakuraScoreExtractors,
    typeof module !== "undefined" && module.exports ? require("./parser/extractors.js") : null
  );
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObject;
  }
  root.RenderedScoreParser = exportsObject;
})(
  typeof self !== "undefined" ? self : globalThis,
  function (
    globalAsinUtils,
    nodeAsinUtils,
    globalPageStatus,
    nodePageStatus,
    globalExtractors,
    nodeExtractors
  ) {
    const AsinUtils = globalAsinUtils || nodeAsinUtils;
    const PageStatus = globalPageStatus || nodePageStatus;
    const Extractors = globalExtractors || nodeExtractors;

    function escapeRegExp(value) {
      return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    function sanitizeRequestedAsin(requestedAsin) {
      if (!requestedAsin) {
        return null;
      }

      const normalized =
        AsinUtils && typeof AsinUtils.normalizeAsin === "function"
          ? AsinUtils.normalizeAsin(requestedAsin)
          : null;
      if (normalized) {
        return normalized;
      }

      const trimmed = String(requestedAsin).trim();
      return trimmed || null;
    }

    function buildRequestedAsinPattern(requestedAsin) {
      if (!requestedAsin) {
        return null;
      }

      return new RegExp(
        `(?:/dp/|/gp/product/|/search/|\\b)${escapeRegExp(requestedAsin)}(?:[/?#&]|$)`,
        "i"
      );
    }

    function createContext(root, requestedAsin) {
      if (!root || typeof root.querySelector !== "function") {
        return null;
      }

      const sanitizedAsin = sanitizeRequestedAsin(requestedAsin);
      return {
        requestedAsin: sanitizedAsin,
        requestedAsinPattern: buildRequestedAsinPattern(sanitizedAsin),
        root,
      };
    }

    function preferBlockedBodyOr(context, fallbackFailure) {
      return PageStatus.detectBlockedPageBody(context) || fallbackFailure;
    }

    function extractRenderedScore(root, requestedAsin) {
      const context = createContext(root, requestedAsin);
      if (!context) {
        return PageStatus.createFailure(
          "parse_error",
          "A DOM root is required to extract the rendered Sakura Checker score.",
          false
        );
      }

      // Phase 1: Preflight terminal URL status checks.
      const preflightFailure =
        PageStatus.detectBlockedPathname(context) || PageStatus.detectMissingProduct(context);
      if (preflightFailure) {
        return preflightFailure;
      }

      // Phase 2: Itemsearch page handling.
      const itemSearch =
        Extractors.extractItemSearchScore(context) ||
        PageStatus.detectUrlSearchRequired(context);
      if (itemSearch) {
        return itemSearch;
      }

      // Phase 3: Primary /5 card extraction (with hidden/pending card protection).
      const legacy = Extractors.extractLegacyScore(context);
      if (legacy && legacy.ok) {
        return legacy;
      }

      if (Extractors.hasPendingVisibleRequestedLegacyCard(context)) {
        const structuralFivePoint = Extractors.extractStructuralFivePointScore(context, {
          requireAsinMatch: true,
        });
        if (structuralFivePoint) {
          return structuralFivePoint;
        }

        return preferBlockedBodyOr(
          context,
          PageStatus.createFailure(
            "not_ready",
            "Rendered Sakura Checker product score card is not visible yet.",
            true
          )
        );
      }

      // Phase 4: Modern % summary and ambiguous legacy fallback.
      const modern = Extractors.extractModernScore(context);
      if (modern) {
        return modern;
      }

      const ambiguousLegacy = Extractors.extractLegacyScore(context, {
        allowAmbiguousMatches: true,
      });
      if (ambiguousLegacy && ambiguousLegacy.ok) {
        return ambiguousLegacy;
      }

      const nonOkLegacy = legacy && legacy.ok === false ? legacy : ambiguousLegacy;
      if (nonOkLegacy) {
        return preferBlockedBodyOr(context, nonOkLegacy);
      }

      // Phase 5: Class-resilient structural fallback and terminal page classification.
      const structural = Extractors.extractStructuralScore(context);
      if (structural) {
        return structural;
      }

      return preferBlockedBodyOr(context, PageStatus.buildFallbackResult(context));
    }

    return {
      extractRenderedScore,
    };
  }
);
