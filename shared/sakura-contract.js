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
  const EMPTY_SVG_SPACER_DATA_URI_PATTERN = /^data:image\/svg\+xml((?:;[^,]*)?),(.*)$/i;
  const SVG_ROOT_SELF_CLOSING_PATTERN = /^<svg(?:\s+([^<>]*?))?\s*\/>$/i;
  const SVG_ROOT_PAIR_PATTERN = /^<svg(?:\s+([^<>]*?))?\s*>([\s\S]*?)<\/svg>$/i;
  const SVG_ATTRIBUTE_PATTERN = /^\s*([a-zA-Z][a-zA-Z0-9:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/;
  const SVG_NUMERIC_LENGTH_PATTERN = /^(\d+(?:\.\d+)?)(?:px)?$/i;
  const SVG_VIEWBOX_PATTERN =
    /^-?\d+(?:\.\d+)?[\s,]+-?\d+(?:\.\d+)?[\s,]+\d+(?:\.\d+)?[\s,]+\d+(?:\.\d+)?$/;
  const SVG_PRESERVE_ASPECT_RATIO_PATTERN = /^[a-z0-9\s]+$/i;
  const SVG_SAFE_SIMPLE_VALUE_PATTERN = /^[a-z0-9#.,%()\s/_+-]*$/i;
  const SVG_DANGEROUS_PATTERN =
    /<(?:script|foreignobject|iframe|object|embed|image|use|a|animate\w*|set|handler|style|text|tspan|feimage)\b|\bon[a-z]+\s*=|(?:javascript|vbscript|data)\s*:|\b(?:xlink:)?href\s*=|\burl\s*\(|<!(?:doctype|entity)/i;
  const SVG_PASSIVE_CONTAINER_TAGS = new Set(["g", "defs"]);
  const SVG_METADATA_TAGS = new Set(["title", "desc", "metadata"]);
  const SVG_PASSIVE_SHAPE_TAGS = new Set([
    "rect",
    "circle",
    "ellipse",
    "line",
    "polygon",
    "polyline",
    "path",
  ]);
  const SVG_ALLOWED_ROOT_ATTRS = new Set([
    "xmlns",
    "width",
    "height",
    "viewbox",
    "preserveaspectratio",
    "aria-hidden",
    "role",
    "focusable",
    "fill",
    "stroke",
    "opacity",
    "fill-opacity",
    "stroke-opacity",
    "version",
    "id",
    "class",
  ]);
  const SVG_ALLOWED_CHILD_ATTRS = new Set([
    "id",
    "class",
    "x",
    "y",
    "x1",
    "y1",
    "x2",
    "y2",
    "cx",
    "cy",
    "r",
    "rx",
    "ry",
    "width",
    "height",
    "d",
    "points",
    "fill",
    "fill-opacity",
    "stroke",
    "stroke-opacity",
    "stroke-width",
    "opacity",
    "transform",
    "aria-hidden",
    "role",
    "style",
  ]);
  const MAX_PASSIVE_SVG_DECODED_LENGTH = 1024;
  const MICRO_SVG_MAX_DIMENSION = 6;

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

  function decodeBase64(value) {
    const normalizedValue = String(value || "").replace(/\s+/g, "");
    if (!normalizedValue) {
      return "";
    }
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalizedValue) || normalizedValue.length % 4 !== 0) {
      return null;
    }
    if (typeof atob === "function") {
      return atob(normalizedValue);
    }
    if (typeof Buffer !== "undefined") {
      return Buffer.from(normalizedValue, "base64").toString("utf8");
    }

    return null;
  }

  function parseSvgLengthPx(value) {
    const match = String(value || "").trim().match(SVG_NUMERIC_LENGTH_PATTERN);
    if (!match) {
      return null;
    }
    const numeric = Number(match[1]);
    return Number.isFinite(numeric) ? numeric : null;
  }

  function parseSvgAttributes(attrsText, allowedSet) {
    const attrs = {};
    let remaining = String(attrsText || "").trim();

    while (remaining.length > 0) {
      const attrMatch = remaining.match(SVG_ATTRIBUTE_PATTERN);
      if (!attrMatch) {
        return null;
      }

      const attrName = attrMatch[1].toLowerCase();
      const attrValue = (attrMatch[2] !== undefined ? attrMatch[2] : attrMatch[3]).trim();
      if (!allowedSet.has(attrName)) {
        return null;
      }

      if (attrName === "xmlns") {
        if (attrValue.toLowerCase() !== "http://www.w3.org/2000/svg") {
          return null;
        }
      } else if (attrName === "width" || attrName === "height") {
        if (parseSvgLengthPx(attrValue) === null) {
          return null;
        }
      } else if (attrName === "viewbox") {
        if (!SVG_VIEWBOX_PATTERN.test(attrValue)) {
          return null;
        }
      } else if (attrName === "preserveaspectratio") {
        if (!SVG_PRESERVE_ASPECT_RATIO_PATTERN.test(attrValue)) {
          return null;
        }
      } else if (attrName === "aria-hidden" || attrName === "focusable") {
        if (attrValue !== "true" && attrValue !== "false") {
          return null;
        }
      } else if (attrName === "role") {
        if (attrValue !== "presentation" && attrValue !== "none" && attrValue !== "img") {
          return null;
        }
      } else if (attrName === "style") {
        if (/[<>@]|expression\s*\(|import/i.test(attrValue)) {
          return null;
        }
      } else if (!SVG_SAFE_SIMPLE_VALUE_PATTERN.test(attrValue)) {
        return null;
      }

      attrs[attrName] = attrValue;
      remaining = remaining.slice(attrMatch[0].length).trim();
    }

    return attrs;
  }

  function extractInlineStylePaint(styleText) {
    const paint = {};
    if (!styleText) {
      return paint;
    }

    for (const part of String(styleText).split(";")) {
      const colonIndex = part.indexOf(":");
      if (colonIndex === -1) {
        continue;
      }
      const key = part.slice(0, colonIndex).trim().toLowerCase();
      const value = part
        .slice(colonIndex + 1)
        .replace(/\s*!important\s*$/i, "")
        .trim();
      if (
        key === "fill" ||
        key === "fill-opacity" ||
        key === "stroke" ||
        key === "stroke-opacity" ||
        key === "opacity"
      ) {
        paint[key] = value;
      }
    }

    return paint;
  }

  function isZeroNumber(value) {
    if (value === undefined || value === null || value === "") {
      return false;
    }
    const numeric = Number(String(value).trim());
    return Number.isFinite(numeric) && numeric === 0;
  }

  function isInvisiblePaintValue(value) {
    if (value === undefined || value === null) {
      return false;
    }
    const normalized = String(value).trim().toLowerCase();
    if (normalized === "none" || normalized === "transparent") {
      return true;
    }
    const rgbaMatch = normalized.match(/^rgba\(\s*[^,]+,\s*[^,]+,\s*[^,]+,\s*([0-9.]+)\s*\)$/);
    return Boolean(rgbaMatch && Number(rgbaMatch[1]) === 0);
  }

  function mergePaintState(parentState, attrs) {
    const stylePaint = extractInlineStylePaint(attrs.style);
    const fill = stylePaint.fill !== undefined ? stylePaint.fill : attrs.fill;
    const fillOpacity =
      stylePaint["fill-opacity"] !== undefined ? stylePaint["fill-opacity"] : attrs["fill-opacity"];
    const stroke = stylePaint.stroke !== undefined ? stylePaint.stroke : attrs.stroke;
    const strokeOpacity =
      stylePaint["stroke-opacity"] !== undefined
        ? stylePaint["stroke-opacity"]
        : attrs["stroke-opacity"];
    const opacity = stylePaint.opacity !== undefined ? stylePaint.opacity : attrs.opacity;

    return {
      fill: fill !== undefined ? fill : parentState.fill,
      fillOpacity: fillOpacity !== undefined ? fillOpacity : parentState.fillOpacity,
      stroke: stroke !== undefined ? stroke : parentState.stroke,
      strokeOpacity: strokeOpacity !== undefined ? strokeOpacity : parentState.strokeOpacity,
      opacity: opacity !== undefined ? opacity : parentState.opacity,
    };
  }

  function isShapeVisuallyInvisible(tagName, paintState) {
    if (isZeroNumber(paintState.opacity)) {
      return true;
    }

    const fillInvisible =
      tagName === "line" ||
      isInvisiblePaintValue(paintState.fill) ||
      isZeroNumber(paintState.fillOpacity);
    const strokeInvisible =
      !paintState.stroke ||
      isInvisiblePaintValue(paintState.stroke) ||
      isZeroNumber(paintState.strokeOpacity);

    return fillInvisible && strokeInvisible;
  }

  function inspectPassiveSvgInnerBody(innerBody, rootPaintState) {
    const stack = [{ tag: "svg", paint: rootPaintState }];
    let hasVisibleShape = false;
    let index = 0;

    while (index < innerBody.length) {
      const nextTagIndex = innerBody.indexOf("<", index);
      const textSegment =
        nextTagIndex === -1 ? innerBody.slice(index) : innerBody.slice(index, nextTagIndex);

      if (textSegment.trim().length > 0) {
        const currentTag = stack[stack.length - 1].tag;
        if (!SVG_METADATA_TAGS.has(currentTag)) {
          return null;
        }
      }

      if (nextTagIndex === -1) {
        break;
      }

      const tagEndIndex = innerBody.indexOf(">", nextTagIndex + 1);
      if (tagEndIndex === -1) {
        return null;
      }

      const rawTag = innerBody.slice(nextTagIndex + 1, tagEndIndex).trim();
      index = tagEndIndex + 1;
      if (!rawTag) {
        return null;
      }

      if (rawTag.startsWith("/")) {
        const closingName = rawTag.slice(1).trim().toLowerCase();
        if (stack.length <= 1 || stack[stack.length - 1].tag !== closingName) {
          return null;
        }
        stack.pop();
        continue;
      }

      const selfClosing = rawTag.endsWith("/");
      const tagContent = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
      const tagMatch = tagContent.match(/^([a-zA-Z][a-zA-Z0-9-]*)(?:\s+([\s\S]*))?$/);
      if (!tagMatch) {
        return null;
      }

      const tagName = tagMatch[1].toLowerCase();
      const attrsText = tagMatch[2] || "";
      const isContainer = SVG_PASSIVE_CONTAINER_TAGS.has(tagName);
      const isMetadata = SVG_METADATA_TAGS.has(tagName);
      const isShape = SVG_PASSIVE_SHAPE_TAGS.has(tagName);
      if (!isContainer && !isMetadata && !isShape) {
        return null;
      }

      const attrs = parseSvgAttributes(attrsText, SVG_ALLOWED_CHILD_ATTRS);
      if (!attrs) {
        return null;
      }

      const currentPaint = mergePaintState(stack[stack.length - 1].paint, attrs);
      if (isShape && !isShapeVisuallyInvisible(tagName, currentPaint)) {
        hasVisibleShape = true;
      }

      if (!selfClosing) {
        stack.push({ tag: tagName, paint: currentPaint });
      }
    }

    if (stack.length !== 1) {
      return null;
    }

    return { hasVisibleShape };
  }

  function parsePassiveSvgDataUri(rawValue) {
    const match = String(rawValue || "").match(EMPTY_SVG_SPACER_DATA_URI_PATTERN);
    if (!match) {
      return null;
    }

    const params = match[1]
      .split(";")
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean);
    const isBase64 = params.includes("base64");
    const rawPayload = match[2];
    if (rawPayload.length > MAX_PASSIVE_SVG_DECODED_LENGTH * 3) {
      return null;
    }

    let decoded;
    try {
      decoded = isBase64 ? decodeBase64(rawPayload) : decodeURIComponent(rawPayload);
    } catch {
      return null;
    }

    if (typeof decoded !== "string" || decoded.length > MAX_PASSIVE_SVG_DECODED_LENGTH) {
      return null;
    }

    let sanitized = decoded.replace(/^\s*<\?xml\b[^?]*\?>/i, "");
    if (sanitized.includes("<!--")) {
      sanitized = sanitized.replace(/<!--[\s\S]*?-->/g, "");
      if (sanitized.includes("<!--") || sanitized.includes("-->")) {
        return null;
      }
    }

    sanitized = sanitized.trim();
    if (!sanitized || SVG_DANGEROUS_PATTERN.test(sanitized)) {
      return null;
    }

    let rootAttrsText = "";
    let innerBody = "";
    const selfClosingMatch = sanitized.match(SVG_ROOT_SELF_CLOSING_PATTERN);
    if (selfClosingMatch) {
      rootAttrsText = selfClosingMatch[1] || "";
    } else {
      const pairMatch = sanitized.match(SVG_ROOT_PAIR_PATTERN);
      if (!pairMatch) {
        return null;
      }
      rootAttrsText = pairMatch[1] || "";
      innerBody = pairMatch[2] || "";
    }

    const rootAttrs = parseSvgAttributes(rootAttrsText, SVG_ALLOWED_ROOT_ATTRS);
    if (!rootAttrs) {
      return null;
    }

    const rootPaintState = mergePaintState(
      {
        fill: "#000000",
        fillOpacity: "1",
        stroke: "none",
        strokeOpacity: "1",
        opacity: "1",
      },
      rootAttrs
    );
    const bodyInspection = inspectPassiveSvgInnerBody(innerBody, rootPaintState);
    if (!bodyInspection) {
      return null;
    }

    const svgWidth = rootAttrs.width !== undefined ? parseSvgLengthPx(rootAttrs.width) : null;
    const svgHeight = rootAttrs.height !== undefined ? parseSvgLengthPx(rootAttrs.height) : null;
    const isMicroSized =
      svgWidth !== null &&
      svgHeight !== null &&
      svgWidth <= MICRO_SVG_MAX_DIMENSION &&
      svgHeight <= MICRO_SVG_MAX_DIMENSION;

    return {
      isPassive: true,
      isVisuallyEmpty: !bodyInspection.hasVisibleShape,
      isMicroSized,
    };
  }

  function isPassiveSvgDataUri(value) {
    if (typeof value !== "string") {
      return false;
    }

    return Boolean(parsePassiveSvgDataUri(value.trim()));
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
    if (typeof value !== "string") {
      return false;
    }

    const trimmed = value.trim();
    if (trimmed === SPACER_GIF_SRC) {
      return true;
    }

    const parsedSvg = parsePassiveSvgDataUri(trimmed);
    return Boolean(parsedSvg && (parsedSvg.isVisuallyEmpty || parsedSvg.isMicroSized));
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
    isPassiveSvgDataUri,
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
