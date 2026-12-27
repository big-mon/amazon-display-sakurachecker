(function (root, factory) {
  const exportsObject = factory(
    root.AsinUtils,
    typeof module !== "undefined" && module.exports ? require("./asin-utils.js") : null
  );
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObject;
  }
  root.SakuraContract = exportsObject;
})(typeof self !== "undefined" ? self : globalThis, function (globalAsinUtils, nodeAsinUtils) {
  const AsinUtils = globalAsinUtils || nodeAsinUtils;
  const SAKURA_ORIGIN = "https://sakura-checker.jp";
  const SPACER_GIF_SRC =
    "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  // Allow only raster data:image/* formats; explicitly reject SVG and non-image data URIs.
  const SAFE_DATA_IMAGE_PATTERN = /^data:image\/(?:png|jpe?g|gif|webp|avif)(?:;[^,]*)?,/i;

  function encodeBase64(value) {
    const normalizedValue = String(value || "");
    if (typeof btoa === "function") {
      return btoa(normalizedValue);
    }
    if (typeof Buffer !== "undefined") {
      return Buffer.from(normalizedValue, "utf8").toString("base64");
    }

    throw new Error("No Base64 encoder is available.");
  }

  function normalizeAsin(asin) {
    return AsinUtils && typeof AsinUtils.normalizeAsin === "function"
      ? AsinUtils.normalizeAsin(asin)
      : null;
  }

  function buildDetailUrl(asin) {
    const normalized = normalizeAsin(asin);
    return normalized ? `${SAKURA_ORIGIN}/search/${normalized}/` : null;
  }

  function buildItemSearchUrl(asin) {
    const normalized = normalizeAsin(asin);
    return normalized
      ? `${SAKURA_ORIGIN}/itemsearch/?word=${encodeBase64(normalized)}`
      : null;
  }

  function isSakuraOriginUrl(urlValue) {
    const rawValue = typeof urlValue === "string" ? urlValue.trim() : "";
    if (!rawValue) {
      return false;
    }

    try {
      const parsed = new URL(rawValue);
      return parsed.protocol === "https:" && parsed.origin === SAKURA_ORIGIN;
    } catch {
      return false;
    }
  }

  function isSpacerImageSrc(value) {
    return typeof value === "string" && value.trim() === SPACER_GIF_SRC;
  }

  function resolveSakuraImageUrl(value, baseUrl = SAKURA_ORIGIN) {
    const rawValue = typeof value === "string" ? value.trim() : "";
    if (!rawValue) {
      return null;
    }

    if (SAFE_DATA_IMAGE_PATTERN.test(rawValue)) {
      return rawValue;
    }

    if (/^data:/i.test(rawValue)) {
      return null;
    }

    try {
      const resolvedUrl = baseUrl ? new URL(rawValue, baseUrl) : new URL(rawValue);
      if (resolvedUrl.protocol !== "https:" || resolvedUrl.origin !== SAKURA_ORIGIN) {
        return null;
      }

      return resolvedUrl.toString();
    } catch {
      return null;
    }
  }

  function normalizeImage(image, baseUrl = SAKURA_ORIGIN) {
    if (!image || typeof image !== "object") {
      return null;
    }

    const src = resolveSakuraImageUrl(image.src, baseUrl);
    if (!src) {
      return null;
    }

    return {
      ...image,
      src,
    };
  }

  function normalizeScore(score, baseUrl = SAKURA_ORIGIN) {
    if (!score || typeof score !== "object" || score.kind !== "visual-image") {
      return score;
    }

    return {
      ...score,
      images: Array.isArray(score.images)
        ? score.images.map((image) => normalizeImage(image, baseUrl))
        : [],
    };
  }

  function normalizeVerdict(verdict, baseUrl = SAKURA_ORIGIN) {
    if (!verdict || typeof verdict !== "object") {
      return verdict || null;
    }

    const { image: _image, ...rest } = verdict;
    const normalizedImage = normalizeImage(verdict.image, baseUrl);
    return normalizedImage ? { ...rest, image: normalizedImage } : rest;
  }

  function normalizeSuccessPayload(payload, baseUrl = SAKURA_ORIGIN) {
    if (!payload || typeof payload !== "object" || payload.ok !== true) {
      return payload;
    }

    return {
      ...payload,
      score: normalizeScore(payload.score, baseUrl),
      verdict: normalizeVerdict(payload.verdict, baseUrl),
    };
  }

  function hasValidScoreImage(image) {
    return Boolean(
      image &&
      typeof image === "object" &&
      typeof image.src === "string" &&
      resolveSakuraImageUrl(image.src)
    );
  }

  function hasValidScorePayload(score) {
    if (!score || typeof score !== "object" || typeof score.suffix !== "string") {
      return false;
    }

    if (score.kind === "visual-image") {
      return Boolean(
        Array.isArray(score.images) &&
        score.images.length > 0 &&
        score.images.every(hasValidScoreImage)
      );
    }

    if (score.kind === "text") {
      return typeof score.value === "string" && score.value.trim().length > 0;
    }

    return false;
  }

  function hasValidSuccessPayload(payload) {
    return Boolean(payload && payload.ok === true && hasValidScorePayload(payload.score));
  }

  function isPercentScorePayload(payload) {
    return Boolean(payload && payload.score && payload.score.suffix === "%");
  }

  function createFailure(code, message, sourceUrl = null) {
    return {
      ok: false,
      code,
      message,
      sourceUrl,
    };
  }

  return {
    SAKURA_ORIGIN,
    SPACER_GIF_SRC,
    buildDetailUrl,
    buildItemSearchUrl,
    isSakuraOriginUrl,
    isSpacerImageSrc,
    resolveSakuraImageUrl,
    normalizeImage,
    normalizeScore,
    normalizeVerdict,
    normalizeSuccessPayload,
    hasValidScoreImage,
    hasValidScorePayload,
    hasValidSuccessPayload,
    isPercentScorePayload,
    createFailure,
  };
});
