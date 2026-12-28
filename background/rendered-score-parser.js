(function (root, factory) {
  const exportsObject = factory(
    root.AsinUtils,
    typeof module !== "undefined" && module.exports ? require("../shared/asin-utils.js") : null,
    root.SakuraParserConfig,
    typeof module !== "undefined" && module.exports
      ? require("./parser/parser-config.js")
      : null,
    root.SakuraPageStatus,
    typeof module !== "undefined" && module.exports ? require("./parser/page-status.js") : null,
    root.SakuraScoreExtractors,
    typeof module !== "undefined" && module.exports ? require("./parser/extractors.js") : null,
    root.SakuraGeometryExtractor,
    typeof module !== "undefined" && module.exports
      ? require("./parser/geometry-extractor.js")
      : null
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
    globalParserConfig,
    nodeParserConfig,
    globalPageStatus,
    nodePageStatus,
    globalExtractors,
    nodeExtractors,
    globalGeometryExtractor,
    nodeGeometryExtractor
  ) {
    const AsinUtils = globalAsinUtils || nodeAsinUtils;
    const ParserConfig = globalParserConfig || nodeParserConfig;
    const PageStatus = globalPageStatus || nodePageStatus;
    const Extractors = globalExtractors || nodeExtractors;
    const GeometryExtractor = globalGeometryExtractor || nodeGeometryExtractor;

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

    function resolveExtractionMode(options) {
      const overrideMode = options && options.extractionMode;
      if (ParserConfig && typeof ParserConfig.resolveExtractionMode === "function") {
        return ParserConfig.resolveExtractionMode(overrideMode);
      }

      return overrideMode === "geometry-first" ? "geometry-first" : "dom-first";
    }

    function extractRenderedScore(root, requestedAsin, options = {}) {
      const context = createContext(root, requestedAsin);
      if (!context) {
        return PageStatus.createFailure(
          "parse_error",
          "A DOM root is required to extract the rendered Sakura Checker score.",
          false
        );
      }

      const extractionMode = resolveExtractionMode(options);
      const isGeometryFirst = extractionMode === "geometry-first";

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

      // Optional geometry-first primary /5 attempt (configured via parser-config.js or options).
      if (isGeometryFirst && GeometryExtractor) {
        const geometricPrimary = GeometryExtractor.extractGeometricFivePointScore(context);
        if (geometricPrimary) {
          return geometricPrimary;
        }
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

        if (!isGeometryFirst && GeometryExtractor) {
          const geometricFivePoint = GeometryExtractor.extractGeometricFivePointScore(context, {
            requireAnchorMatch: true,
          });
          if (geometricFivePoint) {
            return geometricFivePoint;
          }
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

      // Default dom-first fallback: try anchored geometric /5 before dropping to % summary when no visible legacy card matched.
      if (
        !isGeometryFirst &&
        GeometryExtractor &&
        !Extractors.hasVisibleRequestedLegacyCard(context)
      ) {
        const geometricFivePoint = GeometryExtractor.extractGeometricFivePointScore(context, {
          requireAnchorMatch: true,
        });
        if (geometricFivePoint) {
          return geometricFivePoint;
        }
      }

      // Phase 4: Modern % summary and ambiguous legacy fallback.
      if (isGeometryFirst && GeometryExtractor) {
        const geometricPercent = GeometryExtractor.extractGeometricPercentScore(context);
        if (geometricPercent) {
          return geometricPercent;
        }
      }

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

      // Phase 5: Class-resilient structural fallback.
      const structural = Extractors.extractStructuralScore(context);
      if (structural) {
        return structural;
      }

      // Phase 6: Final geometric layout fallback (handles unanchored / fully obfuscated pages).
      if (!isGeometryFirst && GeometryExtractor) {
        const geometricFallback = GeometryExtractor.extractGeometricScore(context);
        if (geometricFallback) {
          return geometricFallback;
        }
      }

      return preferBlockedBodyOr(context, PageStatus.buildFallbackResult(context));
    }

    return {
      extractRenderedScore,
    };
  }
);
