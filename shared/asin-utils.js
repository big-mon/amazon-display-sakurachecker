(function (root, factory) {
  const exportsObject = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObject;
  }
  root.AsinUtils = exportsObject;
})(typeof self !== "undefined" ? self : globalThis, function () {
  const AMAZON_ORIGIN = "https://www.amazon.co.jp";
  const ASIN_PATTERN = /^[A-Z0-9]{10}$/i;
  const PRODUCT_PATH_PATTERN = /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:[/?#]|$)/i;

  function normalizeAsin(value) {
    const candidate = typeof value === "string" ? value.trim() : "";
    if (!ASIN_PATTERN.test(candidate)) {
      return null;
    }

    return candidate.toUpperCase();
  }

  function isValidAsin(value) {
    return normalizeAsin(value) !== null;
  }

  function extractAsinFromPath(path) {
    const match = String(path || "").match(PRODUCT_PATH_PATTERN);
    return match ? match[1].toUpperCase() : null;
  }

  function extractAsinFromUrl(urlValue) {
    if (!urlValue || typeof urlValue !== "string") {
      return null;
    }

    try {
      const parsed = new URL(urlValue, AMAZON_ORIGIN);
      if (parsed.protocol !== "https:" || parsed.origin !== AMAZON_ORIGIN) {
        return null;
      }

      return extractAsinFromPath(parsed.pathname);
    } catch {
      return null;
    }
  }

  function buildAmazonProductUrl(asin) {
    const normalized = normalizeAsin(asin);
    return normalized ? `${AMAZON_ORIGIN}/dp/${normalized}` : null;
  }

  function normalizeAmazonProductUrl(urlValue, expectedAsin = null) {
    const rawValue = typeof urlValue === "string" ? urlValue.trim() : "";
    if (!rawValue) {
      return null;
    }

    try {
      const parsed = new URL(rawValue, AMAZON_ORIGIN);
      if (parsed.protocol !== "https:" || parsed.origin !== AMAZON_ORIGIN) {
        return null;
      }

      const extractedAsin = extractAsinFromPath(parsed.pathname);
      if (!extractedAsin) {
        return null;
      }

      if (expectedAsin) {
        const normalizedExpected = normalizeAsin(expectedAsin);
        if (!normalizedExpected || extractedAsin !== normalizedExpected) {
          return null;
        }
      }

      return parsed.href;
    } catch {
      return null;
    }
  }

  return {
    AMAZON_ORIGIN,
    isValidAsin,
    normalizeAsin,
    extractAsinFromPath,
    extractAsinFromUrl,
    buildAmazonProductUrl,
    normalizeAmazonProductUrl,
  };
});
