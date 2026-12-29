(function (root, factory) {
  const exportsObject = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObject;
  }
  root.SakuraDomVisibility = exportsObject;
})(typeof self !== "undefined" ? self : globalThis, function () {
  const IGNORED_TEXT_TAGS = new Set(["#comment", "script", "style", "noscript", "template"]);
  // Strip invisible formatting / zero-width characters (e.g. U+2060 Word Joiner in "/⁠5").
  const INVISIBLE_FORMAT_CHARS_PATTERN =
    /[\u00ad\u034f\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

  function normalizeText(value) {
    return String(value || "")
      .replace(INVISIBLE_FORMAT_CHARS_PATTERN, "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function getWindowForContext(context) {
    return (
      (context.root.defaultView || null) ||
      (context.root.ownerDocument && context.root.ownerDocument.defaultView) ||
      (typeof window !== "undefined" ? window : null)
    );
  }

  function getComputedStyleForNode(context, node) {
    const view = getWindowForContext(context);
    if (!view || typeof view.getComputedStyle !== "function") {
      return null;
    }

    try {
      return view.getComputedStyle(node);
    } catch {
      return null;
    }
  }

  function hasActiveLayout(context) {
    if (typeof context.hasActiveLayout === "boolean") {
      return context.hasActiveLayout;
    }

    const probe = context.root.body || context.root.documentElement;
    if (!probe || typeof probe.getBoundingClientRect !== "function") {
      context.hasActiveLayout = false;
      return false;
    }

    try {
      const rect = probe.getBoundingClientRect();
      context.hasActiveLayout = Boolean(rect && (rect.width > 0 || rect.height > 0));
    } catch {
      context.hasActiveLayout = false;
    }

    return context.hasActiveLayout;
  }

  function parseClipPathInsetPercent(token) {
    const trimmed = String(token || "").trim();
    if (/^0+(?:\.0+)?(?:[a-z%]+)?$/i.test(trimmed)) {
      return 0;
    }

    const percentMatch = trimmed.match(/^([0-9]+(?:\.[0-9]+)?)%$/);
    if (!percentMatch) {
      return Number.NaN;
    }

    return Number(percentMatch[1]);
  }

  function isEmptyClipPath(clipPathValue) {
    const rawValue = String(clipPathValue || "");
    const insetMatch = rawValue.match(/inset\(\s*([^)]+)\)/i);
    if (!insetMatch) {
      return false;
    }

    const beforeRound = insetMatch[1].split(/\bround\b/i)[0].trim();
    if (!beforeRound) {
      return false;
    }

    const tokens = beforeRound.split(/\s+/).filter(Boolean);
    if (tokens.length < 1 || tokens.length > 4) {
      return false;
    }

    const values = tokens.map(parseClipPathInsetPercent);
    let top;
    let right;
    let bottom;
    let left;

    if (values.length === 1) {
      [top] = values;
      right = top;
      bottom = top;
      left = top;
    } else if (values.length === 2) {
      [top, right] = values;
      bottom = top;
      left = right;
    } else if (values.length === 3) {
      [top, right, bottom] = values;
      left = right;
    } else {
      [top, right, bottom, left] = values;
    }

    const verticalEmpty = Number.isFinite(top) && Number.isFinite(bottom) && top + bottom >= 100;
    const horizontalEmpty = Number.isFinite(left) && Number.isFinite(right) && left + right >= 100;
    return verticalEmpty || horizontalEmpty;
  }

  function hasEmptyClipPathDeclaration(declarations) {
    const styleText = String(declarations || "");
    const pattern = /(?:^|;)\s*clip-path\s*:\s*([^;]+)/gi;
    let match = pattern.exec(styleText);

    while (match) {
      const value = match[1].replace(/\s*!important\s*$/i, "");
      if (isEmptyClipPath(value)) {
        return true;
      }
      match = pattern.exec(styleText);
    }

    return false;
  }

  function isHiddenCssDeclaration(declarations) {
    const styleText = String(declarations || "");
    return (
      /(?:^|;)\s*display\s*:\s*none(?:\s*!important)?\s*(?:;|$)/i.test(styleText) ||
      /(?:^|;)\s*visibility\s*:\s*(?:hidden|collapse)(?:\s*!important)?\s*(?:;|$)/i.test(
        styleText
      ) ||
      /(?:^|;)\s*opacity\s*:\s*0+(?:\.0+)?(?:\s*!important)?\s*(?:;|$)/i.test(styleText) ||
      /(?:^|;)\s*content-visibility\s*:\s*hidden(?:\s*!important)?\s*(?:;|$)/i.test(styleText) ||
      /(?:^|;)\s*clip\s*:\s*rect\(\s*0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?\s*\)(?:\s*!important)?\s*(?:;|$)/i.test(
        styleText
      ) ||
      hasEmptyClipPathDeclaration(styleText) ||
      /(?:^|;)\s*transform\s*:\s*scale(?:3d|X|Y)?\(\s*0(?:\s*,|\s*\))/i.test(styleText)
    );
  }

  function isClippingOverflow(style) {
    return Boolean(
      style &&
      (style.overflow === "hidden" ||
        style.overflow === "clip" ||
        style.overflowX === "hidden" ||
        style.overflowX === "clip" ||
        style.overflowY === "hidden" ||
        style.overflowY === "clip")
    );
  }

  function isHiddenByInlineStyle(node) {
    if (!node || typeof node.getAttribute !== "function") {
      return false;
    }

    return isHiddenCssDeclaration(node.getAttribute("style") || "");
  }

  function getStylesheetHiddenClasses(context) {
    if (context.hiddenClasses) {
      return context.hiddenClasses;
    }

    const hiddenClasses = new Set();
    const styles = context.root.querySelectorAll ? context.root.querySelectorAll("style") : [];
    Array.from(styles).forEach((style) => {
      const text = String(style.textContent || "").replace(/\/\*[\s\S]*?\*\//g, "");
      let depth = 0;
      let tokenStart = 0;
      let currentSelector = null;

      for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (ch === "{") {
          if (depth === 0) {
            const selectorText = text.slice(tokenStart, i).trim();
            currentSelector = selectorText.startsWith("@") ? null : selectorText;
            tokenStart = i + 1;
          }
          depth += 1;
        } else if (ch === "}") {
          depth = Math.max(0, depth - 1);
          if (depth === 0) {
            if (currentSelector) {
              const declarations = text.slice(tokenStart, i);
              if (isHiddenCssDeclaration(declarations)) {
                currentSelector.split(",").forEach((selector) => {
                  const classMatch = selector
                    .trim()
                    .match(/^(?:[a-zA-Z0-9_-]+)?\.([A-Za-z0-9_-]+)$/);
                  if (classMatch) {
                    hiddenClasses.add(classMatch[1]);
                  }
                });
              }
            }
            currentSelector = null;
            tokenStart = i + 1;
          }
        }
      }
    });

    context.hiddenClasses = hiddenClasses;
    return hiddenClasses;
  }

  function isHiddenByStylesheetClass(context, node) {
    if (!node || !node.classList) {
      return false;
    }

    const hiddenClasses = getStylesheetHiddenClasses(context);
    return Array.from(node.classList).some((className) => hiddenClasses.has(className));
  }

  function isRenderedBoxHidden(context, node, style, isSelf) {
    if (!hasActiveLayout(context) || !style || style.display === "contents") {
      return false;
    }

    if (isSelf && typeof node.checkVisibility === "function") {
      try {
        if (
          node.checkVisibility({
            checkOpacity: true,
            checkVisibilityCSS: true,
          }) === false
        ) {
          return true;
        }
      } catch {
        // Ignore checkVisibility errors and continue with bounding-box checks.
      }
    }

    if (typeof node.getBoundingClientRect !== "function") {
      return false;
    }

    try {
      const rect = node.getBoundingClientRect();
      if (!rect) {
        return false;
      }

      if (isSelf) {
        if (rect.width <= 0 || rect.height <= 0) {
          return true;
        }

        const view = getWindowForContext(context);
        const scrollX = (view && Number(view.scrollX)) || 0;
        const scrollY = (view && Number(view.scrollY)) || 0;
        if (rect.right + scrollX <= 0 || rect.bottom + scrollY <= 0) {
          return true;
        }

        if (rect.width <= 1 && rect.height <= 1 && isClippingOverflow(style)) {
          return true;
        }
      } else if (
        isClippingOverflow(style) &&
        (rect.width <= 0 || rect.height <= 0 || (rect.width <= 1 && rect.height <= 1))
      ) {
        return true;
      }
    } catch {
      return false;
    }

    return false;
  }

  function isNodeHidden(context, node, options = {}) {
    if (!node || node.nodeType !== 1) {
      return false;
    }

    if (node.hidden || isHiddenByInlineStyle(node)) {
      return true;
    }

    const style = getComputedStyleForNode(context, node);
    if (style) {
      const opacity =
        style.opacity !== "" && style.opacity !== undefined ? Number(style.opacity) : 1;
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        style.visibility === "collapse" ||
        opacity === 0 ||
        style.contentVisibility === "hidden" ||
        style.clip === "rect(0px, 0px, 0px, 0px)" ||
        isEmptyClipPath(style.clipPath)
      ) {
        return true;
      }

      return isRenderedBoxHidden(context, node, style, Boolean(options.isSelf));
    }

    return isHiddenByStylesheetClass(context, node);
  }

  function isSubtreeHidden(context, node, stopAt = null) {
    let current = node;
    let isSelf = true;
    while (current && current !== stopAt && current !== context.root) {
      if (isNodeHidden(context, current, { isSelf })) {
        return true;
      }
      isSelf = false;
      current = current.parentElement || current.parentNode;
    }

    return false;
  }

  function isIgnoredTextNode(node) {
    if (!node) {
      return true;
    }

    const nodeName = String(node.nodeName || "").toLowerCase();
    return node.nodeType === 8 || IGNORED_TEXT_TAGS.has(nodeName);
  }

  function extractVisibleText(context, node) {
    if (!node) {
      return "";
    }

    if (node.nodeType === 3) {
      return node.textContent || "";
    }

    if (isIgnoredTextNode(node)) {
      return "";
    }

    if (node.nodeType === 1 && isNodeHidden(context, node, { isSelf: false })) {
      return "";
    }

    if (!node.childNodes || node.childNodes.length === 0) {
      return "";
    }

    return Array.from(node.childNodes)
      .map((child) => extractVisibleText(context, child))
      .join(" ");
  }

  function extractVisibleLines(context, node, { checkRootVisibility = true } = {}) {
    if (!node) {
      return [];
    }

    const lines = [""];

    function walk(current, isRoot) {
      if (!current) {
        return;
      }

      if (current.nodeType === 3) {
        lines[lines.length - 1] += current.textContent || "";
        return;
      }

      if (isIgnoredTextNode(current)) {
        return;
      }

      if (String(current.nodeName || "").toLowerCase() === "br") {
        lines.push("");
        return;
      }

      if (
        current.nodeType === 1 &&
        (!isRoot || checkRootVisibility) &&
        isNodeHidden(context, current, { isSelf: false })
      ) {
        return;
      }

      if (current.childNodes && current.childNodes.length) {
        Array.from(current.childNodes).forEach((child) => walk(child, false));
      }
    }

    walk(node, true);
    return lines.map(normalizeText).filter(Boolean);
  }

  function parseExactPxValue(rawValue) {
    const cleaned = String(rawValue || "").replace(/\s*!important\s*$/i, "").trim();
    const pxMatch = cleaned.match(/^([0-9]+(?:\.[0-9]+)?)(px)?$/i);
    if (!pxMatch) {
      return null;
    }

    const numericValue = Number(pxMatch[1]);
    return Number.isFinite(numericValue) && (numericValue === 0 || Boolean(pxMatch[2]))
      ? numericValue
      : null;
  }

  function parseInlineCssPixelDimension(styleText, propertyName) {
    const pattern = new RegExp(`(?:^|;)\\s*${propertyName}\\s*:\\s*([^;]+)`, "gi");
    let lastValue = null;
    let match = pattern.exec(styleText);

    while (match) {
      lastValue = parseExactPxValue(match[1]);
      match = pattern.exec(styleText);
    }

    return lastValue;
  }

  function isTinyLayoutBox(context, node, maxDimension = 6) {
    if (!node || node.nodeType !== 1) {
      return false;
    }

    if (typeof node.getAttribute === "function") {
      const styleText = node.getAttribute("style") || "";
      if (styleText) {
        const inlineWidth = parseInlineCssPixelDimension(styleText, "width");
        const inlineHeight = parseInlineCssPixelDimension(styleText, "height");
        if (
          inlineWidth !== null &&
          inlineHeight !== null &&
          inlineWidth <= maxDimension &&
          inlineHeight <= maxDimension
        ) {
          return true;
        }
      }
    }

    if (context) {
      const computedStyle = getComputedStyleForNode(context, node);
      if (computedStyle) {
        const computedWidth = parseExactPxValue(computedStyle.width);
        const computedHeight = parseExactPxValue(computedStyle.height);
        if (
          computedWidth !== null &&
          computedHeight !== null &&
          computedWidth > 0 &&
          computedHeight > 0 &&
          computedWidth <= maxDimension &&
          computedHeight <= maxDimension
        ) {
          return true;
        }
      }
    }

    if (context && hasActiveLayout(context) && typeof node.getBoundingClientRect === "function") {
      try {
        const rect = node.getBoundingClientRect();
        if (
          rect &&
          Number.isFinite(rect.width) &&
          Number.isFinite(rect.height) &&
          rect.width > 0 &&
          rect.height > 0 &&
          rect.width <= maxDimension &&
          rect.height <= maxDimension
        ) {
          return true;
        }
      } catch {
        return false;
      }
    }

    return false;
  }

  return {
    normalizeText,
    getWindowForContext,
    hasActiveLayout,
    isEmptyClipPath,
    isHiddenCssDeclaration,
    isTinyLayoutBox,
    isNodeHidden,
    isSubtreeHidden,
    extractVisibleText,
    extractVisibleLines,
  };
});
