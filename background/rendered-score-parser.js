(function (root, factory) {
  const exportsObject = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObject;
  }
  root.RenderedScoreParser = exportsObject;
})(typeof self !== "undefined" ? self : globalThis, function () {
  const SAKURA_ORIGIN = "https://sakura-checker.jp";

  function createFailure(code, message, retryable) {
    return {
      ok: false,
      code,
      message,
      retryable,
    };
  }

  function normalizeText(value) {
    return String(value || "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function createTextVerdict(lines) {
    const normalizedLines = Array.isArray(lines)
      ? lines.map(normalizeText).filter(Boolean)
      : [];
    if (!normalizedLines.length) {
      return null;
    }

    return {
      kind: "text-verdict",
      lines: normalizedLines,
    };
  }

  function createVerdict(image, lines) {
    const textVerdict = createTextVerdict(lines);
    if (!image || !textVerdict) {
      return textVerdict;
    }

    return { kind: "visual-verdict", image, lines: textVerdict.lines };
  }

  function buildRequestedAsinPattern(requestedAsin) {
    if (!requestedAsin) {
      return null;
    }

    return new RegExp(
      `(?:/dp/|/gp/product/|/search/|\\b)${requestedAsin}(?:[/?#&]|$)`,
      "i"
    );
  }

  function createContext(root, requestedAsin) {
    if (!root || typeof root.querySelector !== "function") {
      return null;
    }

    return {
      requestedAsin,
      requestedAsinPattern: buildRequestedAsinPattern(requestedAsin),
      root,
    };
  }

  function currentPathname(context) {
    try {
      if (context.root.location && context.root.location.pathname) {
        return context.root.location.pathname;
      }
    } catch {
      // Ignore DOM location access issues and fall back.
    }

    if (typeof location !== "undefined" && location.pathname) {
      return location.pathname;
    }

    try {
      if (context.root.baseURI) {
        return new URL(context.root.baseURI).pathname;
      }
    } catch {
      // Ignore baseURI parsing issues and fall back.
    }

    return "";
  }

  const SPACER_GIF_SRC =
    "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

  function isSpacerScoreSrc(value) {
    return typeof value === "string" && value.trim() === SPACER_GIF_SRC;
  }

  function resolveImageUrl(context, value) {
    const rawValue = typeof value === "string" ? value.trim() : "";
    if (!rawValue) {
      return null;
    }

    if (/^data:image\/[^,]+,/i.test(rawValue)) {
      return rawValue;
    }

    if (/^data:/i.test(rawValue)) {
      return null;
    }

    const baseUrl =
      context.root.baseURI ||
      ((context.root.location && context.root.location.href) || null) ||
      (typeof location !== "undefined" ? location.href : null);

    if (!baseUrl) {
      return null;
    }

    try {
      const resolvedUrl = new URL(rawValue, baseUrl);
      if (resolvedUrl.protocol !== "https:" || resolvedUrl.origin !== SAKURA_ORIGIN) {
        return null;
      }

      return resolvedUrl.toString();
    } catch {
      return null;
    }
  }

  function getImagePayload(context, image) {
    if (!image) {
      return null;
    }

    const attributeSrc =
      typeof image.getAttribute === "function" ? image.getAttribute("src") : null;
    const initialSrc = attributeSrc !== null ? attributeSrc : image.src || "";
    if (isSpacerScoreSrc(initialSrc)) {
      return null;
    }
    const src = resolveImageUrl(context, initialSrc);
    if (!src) {
      return null;
    }

    return {
      src,
      alt: image.getAttribute("alt") || image.alt || "",
    };
  }

  function isPlaceholderRatingImage(image) {
    if (!image || typeof image.getAttribute !== "function") {
      return false;
    }

    const src = image.getAttribute("src");
    if (src == null || String(src).trim() === "") {
      return true;
    }

    return isSpacerScoreSrc(src);
  }

  function getRatingImages(context, ratingNodes) {
    const imageGroups = Array.from(ratingNodes, (ratingNode) => {
      const images = Array.from(ratingNode.querySelectorAll("img")).filter(
        (image) =>
          !isPlaceholderRatingImage(image) &&
          !isSubtreeHidden(context, image, ratingNode)
      );
      if (!images.length) {
        return [];
      }

      const payloads = images.map((image) => getImagePayload(context, image));
      return payloads.every(Boolean) ? payloads : [];
    }).filter((group) => group.length);

    if (!imageGroups.length) {
      return [];
    }

    const richestGroup = imageGroups.reduce((bestGroup, currentGroup) =>
      currentGroup.length > bestGroup.length ? currentGroup : bestGroup
    );

    if (richestGroup.length > 1) {
      return richestGroup;
    }

    if (imageGroups.length > 1) {
      return imageGroups.flat();
    }

    return richestGroup;
  }

  function getVerdictLines(node) {
    if (!node) {
      return [];
    }

    return node.innerHTML
      .split(/<br\s*\/?>/i)
      .map((segment) => normalizeText(segment.replace(/<[^>]+>/g, " ")))
      .filter(Boolean);
  }

  function anchorMatchesRequestedAsin(context, anchor) {
    if (!context.requestedAsinPattern || !anchor) {
      return false;
    }

    return context.requestedAsinPattern.test(
      String(anchor.getAttribute("href") || anchor.href || "")
    );
  }

  function getWrapItemInfos(reviewWrap) {
    if (!reviewWrap || typeof reviewWrap.querySelectorAll !== "function") {
      return [];
    }

    const cards = [];
    const seen = new Set();

    function isOwnedByReviewWrap(node) {
      let current = node.parentElement || node.parentNode;
      while (current && current !== reviewWrap) {
        if (
          typeof current.matches === "function" &&
          (current.matches(".item-info") || current.matches(".item-review-wrap"))
        ) {
          return false;
        }
        current = current.parentElement || current.parentNode;
      }

      return current === reviewWrap;
    }

    Array.from(reviewWrap.querySelectorAll(".item-info")).forEach((itemInfo) => {
      if (isOwnedByReviewWrap(itemInfo) && !seen.has(itemInfo)) {
        seen.add(itemInfo);
        cards.push(itemInfo);
      }
    });

    Array.from(reviewWrap.querySelectorAll(".item-review-box")).forEach((reviewBox) => {
      if (
        cards.some((card) => card === reviewBox || card.contains(reviewBox)) ||
        !isOwnedByReviewWrap(reviewBox)
      ) {
        return;
      }

      if (!seen.has(reviewBox)) {
        seen.add(reviewBox);
        cards.push(reviewBox);
      }
    });

    return cards;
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

  function stylesheetHiddenClasses(context) {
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

    const hiddenClasses = stylesheetHiddenClasses(context);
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
      const opacity = style.opacity !== "" && style.opacity !== undefined ? Number(style.opacity) : 1;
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

  function getVisibleWrapItemInfos(context, reviewWrap) {
    const itemInfos = getWrapItemInfos(reviewWrap);
    if (!itemInfos.length) {
      return null;
    }

    let detectedHiddenItem = false;
    const visibleItemInfos = itemInfos.filter((itemInfo) => {
      if (isSubtreeHidden(context, itemInfo)) {
        detectedHiddenItem = true;
        return false;
      }

      return true;
    });

    if (!detectedHiddenItem) {
      return null;
    }

    return visibleItemInfos;
  }

  function hasLegacyScoreSignals(context, itemInfo) {
    return Boolean(
      itemInfo &&
        (getRatingImages(context, itemInfo.querySelectorAll("p.item-rating")).length ||
          itemInfo.querySelector(".item-rv-score"))
    );
  }

  function hasPendingVisibleRequestedLegacyCard(context) {
    if (!context.requestedAsinPattern) {
      return false;
    }

    return Array.from(context.root.querySelectorAll(".item-review-wrap")).some((reviewWrap) => {
      if (!reviewWrapMatchesRequestedAsin(context, reviewWrap)) {
        return false;
      }

      const itemInfos = getWrapItemInfos(reviewWrap);
      if (!itemInfos.some((itemInfo) => hasLegacyScoreSignals(context, itemInfo))) {
        return false;
      }

      const visibleItemInfos = getVisibleWrapItemInfos(context, reviewWrap);
      return Array.isArray(visibleItemInfos) && visibleItemInfos.length === 0;
    });
  }

  function reviewWrapMatchesRequestedAsin(context, reviewWrap) {
    if (!context.requestedAsinPattern || !reviewWrap) {
      return false;
    }

    return Array.from(reviewWrap.querySelectorAll("a[href]")).some((anchor) =>
      anchorMatchesRequestedAsin(context, anchor)
    );
  }

  function hasExactRequestedAsinMatch(context, itemInfo) {
    if (!context.requestedAsin) {
      return false;
    }

    const ownAnchors = Array.from(itemInfo.querySelectorAll("a[href]"));
    if (ownAnchors.some((anchor) => anchorMatchesRequestedAsin(context, anchor))) {
      return true;
    }

    return String(itemInfo.outerHTML || "").includes(context.requestedAsin);
  }

  function hasPendingRequestedLegacyCard(context) {
    if (!context.requestedAsinPattern) {
      return false;
    }

    return Array.from(context.root.querySelectorAll(".item-review-wrap")).some((reviewWrap) => {
      const anchors = Array.from(reviewWrap.querySelectorAll("a[href]"));
      if (!anchors.some((anchor) => anchorMatchesRequestedAsin(context, anchor))) {
        return false;
      }

      return Boolean(reviewWrap.querySelector(".loader, .loading")) ||
        !reviewWrap.querySelector(".item-info");
    });
  }

  function getLegacyCandidateData(context, itemInfo) {
    const reviewCountText = normalizeText(
      (itemInfo.querySelector(".item-num .boldtxt") || {}).textContent || ""
    );
    const reviewCount = Number(reviewCountText.replace(/[^\d]/g, "")) || 0;
    const ratingNodes = itemInfo.querySelectorAll("p.item-rating");
    const images = getRatingImages(context, ratingNodes);
    if (!images.length) {
      return null;
    }

    const verdictRoot = itemInfo.querySelector(".item-review-level");
    const verdictImage = getImagePayload(
      context,
      verdictRoot && verdictRoot.querySelector(".item-rv-lv img, .item-rv-lv-image img, img")
    );
    const verdictLines = getVerdictLines(
      verdictRoot && verdictRoot.querySelector(".item-rv-score")
    );

    let score = images.length * 10;
    if (verdictRoot) {
      score += 100;
    }
    if (itemInfo.querySelector(".item-rv-score")) {
      score += 50;
    }
    if (itemInfo.querySelector(".button-mini, .button.button-mini, .item-review-level a")) {
      score += 25;
    }
    if (verdictImage) {
      score += 15;
    }
    if (normalizeText(itemInfo.textContent).includes("/5")) {
      score += 5;
    }

    return {
      reviewCount,
      score,
      scorePayload: {
        kind: "visual-image",
        images,
        suffix: "/5",
      },
      verdict: createVerdict(verdictImage, verdictLines),
    };
  }

  function findUnavailableLegacyCandidate(context, itemInfos) {
    const candidates = Array.isArray(itemInfos) ? itemInfos : [];

    return candidates.find((itemInfo) => {
      if (!itemInfo) {
        return false;
      }

      if (itemInfo.querySelector(".loader, .loading")) {
        return false;
      }

      const verdictLines = getVerdictLines(
        itemInfo.querySelector(".item-review-level .item-rv-score, .item-rv-score")
      );
      if (!verdictLines.length) {
        return false;
      }

      const ratingNodes = itemInfo.querySelectorAll("p.item-rating");
      const ratingImages = getRatingImages(context, ratingNodes);
      if (ratingImages.length) {
        return false;
      }

      const ratingText = normalizeText(
        Array.from(ratingNodes, (ratingNode) => ratingNode.textContent || "").join(" ")
      );

      return !ratingText.includes("/5");
    });
  }

  function collectLegacyCandidates(context, allowAmbiguousMatches) {
    const candidates = Array.from(
      context.root.querySelectorAll(".item-review-wrap .item-info, .item-info")
    );
    let scopedCandidates = candidates.filter((itemInfo) => !isSubtreeHidden(context, itemInfo));

    if (context.requestedAsin) {
      const matchingWraps = Array.from(context.root.querySelectorAll(".item-review-wrap")).filter(
        (reviewWrap) => reviewWrapMatchesRequestedAsin(context, reviewWrap)
      );

      const exactCandidates = matchingWraps.flatMap((reviewWrap) =>
        getWrapItemInfos(reviewWrap).filter(
          (itemInfo) =>
            !isSubtreeHidden(context, itemInfo) &&
            hasExactRequestedAsinMatch(context, itemInfo)
        )
      );

      if (exactCandidates.length) {
        scopedCandidates = exactCandidates;
      } else {
        const ambiguousWrapCandidates = matchingWraps.flatMap((reviewWrap) =>
          getWrapItemInfos(reviewWrap)
        );
        const visibleWrapCandidates = matchingWraps.flatMap((reviewWrap) =>
          getVisibleWrapItemInfos(context, reviewWrap) || []
        );
        const singleCardWrapCandidates = matchingWraps
          .flatMap((reviewWrap) => {
            const itemInfos = getWrapItemInfos(reviewWrap);
            if (itemInfos.length !== 1) {
              return [];
            }

            const visibleItemInfos = getVisibleWrapItemInfos(context, reviewWrap);
            return Array.isArray(visibleItemInfos) ? visibleItemInfos : itemInfos;
          });

        if (visibleWrapCandidates.length) {
          scopedCandidates = visibleWrapCandidates;
        } else if (singleCardWrapCandidates.length) {
          scopedCandidates = singleCardWrapCandidates;
        } else if (allowAmbiguousMatches && ambiguousWrapCandidates.length) {
          scopedCandidates = ambiguousWrapCandidates;
        } else {
          scopedCandidates = [];
        }
      }
    }

    return {
      candidates,
      scopedCandidates,
    };
  }

  function pickBestLegacyCandidate(candidateDataList) {
    return candidateDataList.reduce((best, candidate) => {
      if (!best) {
        return candidate;
      }

      if (candidate.score !== best.score) {
        return candidate.score > best.score ? candidate : best;
      }

      return candidate.reviewCount > best.reviewCount ? candidate : best;
    }, null);
  }

  function extractLegacyScore(context, options = {}) {
    const allowAmbiguousMatches = Boolean(options.allowAmbiguousMatches);
    const { candidates, scopedCandidates } = collectLegacyCandidates(
      context,
      allowAmbiguousMatches
    );
    const bestCandidate = pickBestLegacyCandidate(
      scopedCandidates
        .map((itemInfo) => getLegacyCandidateData(context, itemInfo))
        .filter(Boolean)
    );

    if (!bestCandidate) {
      if (
        findUnavailableLegacyCandidate(context, scopedCandidates)
      ) {
        return createFailure(
          "not_available",
          "Sakura Checker has not published a score for this product yet.",
          false
        );
      }

      if (
        context.requestedAsin &&
        candidates.length &&
        !scopedCandidates.length &&
        hasPendingRequestedLegacyCard(context)
      ) {
        return createFailure(
          "not_ready",
          "Rendered Sakura Checker product card is not available yet.",
          true
        );
      }

      return null;
    }

    return {
      ok: true,
      score: bestCandidate.scorePayload,
      verdict: bestCandidate.verdict,
    };
  }

  function extractItemSearchScore(context) {
    const candidates = Array.from(context.root.querySelectorAll('[name="searchitem"]'));
    if (!candidates.length) {
      return null;
    }

    const matchingCandidate = candidates.find((candidate) => {
      if (!context.requestedAsinPattern) {
        return true;
      }

      return Array.from(candidate.querySelectorAll("a[href]")).some((anchor) =>
        anchorMatchesRequestedAsin(context, anchor)
      );
    });

    if (!matchingCandidate) {
      return null;
    }

    const scoreNode = matchingCandidate.querySelector(".item-info .item-rating, .item-rating");
    const scoreText = normalizeText((scoreNode || {}).textContent || "");
    const scoreMatch = scoreText.match(/([0-9]+(?:\.[0-9]+)?)\s*\/\s*5/i);
    if (!scoreMatch) {
      const detailLink = Array.from(matchingCandidate.querySelectorAll("a[href]")).find((anchor) => {
        const href = String(anchor.getAttribute("href") || anchor.href || "");
        if (!href || !/\/search\//i.test(href)) {
          return false;
        }

        return !context.requestedAsinPattern || context.requestedAsinPattern.test(href);
      });

      if (detailLink) {
        return createFailure(
          "url_search_required",
          "Sakura Checker requires opening the product detail page for this itemsearch result.",
          false
        );
      }

      return null;
    }

    const sakuraPercentText = normalizeText(
      (
        matchingCandidate.querySelector(".item-info .item-sakura .is-size-7, .item-sakura .is-size-7") ||
        {}
      ).textContent || ""
    );
    const levelText = normalizeText(
      (matchingCandidate.querySelector(".item-info .item-lv, .item-lv") || {}).textContent || ""
    );

    const verdictLines = [];
    if (levelText) {
      verdictLines.push(levelText);
    }
    if (sakuraPercentText) {
      verdictLines.push(`サクラ度 ${sakuraPercentText}`);
    }

    return {
      ok: true,
      score: {
        kind: "text",
        value: scoreMatch[1],
        suffix: "/5",
      },
      verdict: createTextVerdict(verdictLines),
    };
  }

  function extractModernScore(context) {
    const alertRoots = Array.from(context.root.querySelectorAll(".sakura-alert")).filter(
      (alertRoot) => !isSubtreeHidden(context, alertRoot)
    );

    for (const alertRoot of alertRoots) {
      const scoreRoot = alertRoot.querySelector(".sakura-num");
      if (!scoreRoot) {
        continue;
      }

      const percentRoot = scoreRoot.querySelector(".sakura-num-per");
      const scoreImages = Array.from(scoreRoot.querySelectorAll("img")).filter(
        (image) =>
          (!percentRoot || !percentRoot.contains(image)) &&
          !isPlaceholderRatingImage(image) &&
          !isSubtreeHidden(context, image, scoreRoot)
      );
      if (!scoreImages.length) {
        continue;
      }

      const images = scoreImages.map((image) => getImagePayload(context, image));
      if (!images.every(Boolean)) {
        return null;
      }

      const verdictScope =
        (typeof alertRoot.closest === "function" && alertRoot.closest(".sakuraBlock")) ||
        context.root;
      const verdictImageNode = Array.from(
        verdictScope.querySelectorAll(".sakura-rating img")
      ).find((image) => !isSubtreeHidden(context, image, verdictScope));
      const verdictMsgNode = Array.from(verdictScope.querySelectorAll(".sakura-msg")).find(
        (node) => !isSubtreeHidden(context, node, verdictScope)
      );
      const verdictImage = getImagePayload(context, verdictImageNode);
      const verdictLine = normalizeText((verdictMsgNode || {}).textContent || "");

      return {
        ok: true,
        score: {
          kind: "visual-image",
          images,
          suffix: "%",
        },
        verdict: createVerdict(verdictImage, verdictLine ? [verdictLine] : []),
      };
    }

    return null;
  }

  function extractAsinsFromNode(node) {
    const asins = new Set();
    if (!node || typeof node.querySelectorAll !== "function") {
      return asins;
    }

    const pattern = /(?:\/dp\/|\/gp\/product\/|\/search\/)([A-Z0-9]{10})(?:[/?#&]|$)/i;
    Array.from(node.querySelectorAll("a[href]")).forEach((anchor) => {
      const href = String(anchor.getAttribute("href") || anchor.href || "");
      const match = href.match(pattern);
      if (match) {
        asins.add(match[1].toUpperCase());
      }
    });
    return asins;
  }

  function getValidatedDataImages(context, container) {
    const rawImages = Array.from(container.querySelectorAll("img")).filter(
      (image) =>
        !isPlaceholderRatingImage(image) &&
        !isSubtreeHidden(context, image, container)
    );
    if (!rawImages.length) {
      return null;
    }

    const payloads = [];
    for (const image of rawImages) {
      const payload = getImagePayload(context, image);
      if (!payload) {
        return null;
      }
      if (/^data:image\//i.test(payload.src)) {
        payloads.push({ image, payload });
      }
    }

    return payloads;
  }

  function hasFivePointSlashText(text) {
    return (
      text.length > 0 &&
      text.length <= 80 &&
      /(?:^|[\s\d])\/\s*5(?:\s|$|※|点|[^\d/])/.test(text)
    );
  }

  function findStructuralFivePointElements(context, container) {
    if (!container || typeof container.querySelectorAll !== "function") {
      return [];
    }

    const candidates = Array.from(
      container.querySelectorAll("p, div, span, li, section, article")
    ).filter((element) => {
      if (isSubtreeHidden(context, element)) {
        return false;
      }

      const text = normalizeText(textExcludingScripts(context, element));
      if (!hasFivePointSlashText(text)) {
        return false;
      }

      const dataImages = getValidatedDataImages(context, element);
      return Boolean(dataImages && dataImages.length >= 1 && dataImages.length <= 6);
    });

    return candidates.filter(
      (candidate) =>
        !candidates.some((other) => other !== candidate && candidate.contains(other))
    );
  }

  function findEnclosingCard(
    element,
    bodyRoot,
    siblingElements,
    { maxTextLength = 600, maxDepth = 4 } = {}
  ) {
    let card = element;
    let current = element.parentElement || element.parentNode;
    let depth = 0;

    while (current && current !== bodyRoot && current.nodeType === 1 && depth < maxDepth) {
      const textLength = normalizeText(current.textContent || "").length;
      const siblingCount = siblingElements.filter((el) => current.contains(el)).length;
      const currentAsins = extractAsinsFromNode(current);
      if (textLength > maxTextLength || siblingCount > 1 || currentAsins.size > 1) {
        break;
      }

      card = current;
      current = current.parentElement || current.parentNode;
      depth += 1;
    }

    return card;
  }

  function evaluateCandidateAsinScope(card, bodyRoot, siblingElements, requestedAsinUpper) {
    if (!requestedAsinUpper) {
      return { rejected: false, matchesRequestedAsin: false };
    }

    const cardAsins = extractAsinsFromNode(card);
    if (cardAsins.size > 0) {
      if (!cardAsins.has(requestedAsinUpper)) {
        return { rejected: true, matchesRequestedAsin: false };
      }

      return { rejected: false, matchesRequestedAsin: cardAsins.size === 1 };
    }

    let wrapper = card.parentElement || card.parentNode;
    let steps = 0;
    while (wrapper && wrapper !== bodyRoot && wrapper.nodeType === 1 && steps < 4) {
      const siblingCount = siblingElements.filter((el) => wrapper.contains(el)).length;
      const wrapperAsins = extractAsinsFromNode(wrapper);
      if (wrapperAsins.size > 0) {
        if (!wrapperAsins.has(requestedAsinUpper)) {
          return { rejected: true, matchesRequestedAsin: false };
        }

        if (siblingCount === 1 && wrapperAsins.size === 1) {
          return { rejected: false, matchesRequestedAsin: true };
        }

        return { rejected: false, matchesRequestedAsin: false };
      }

      wrapper = wrapper.parentElement || wrapper.parentNode;
      steps += 1;
    }

    return { rejected: false, matchesRequestedAsin: false };
  }

  function getVisibleVerdictLines(context, node) {
    if (!node) {
      return [];
    }

    const lines = [""];
    function walk(current) {
      if (!current) {
        return;
      }

      if (current.nodeType === 3) {
        lines[lines.length - 1] += current.textContent || "";
        return;
      }

      const nodeName = String(current.nodeName || "").toLowerCase();
      if (
        current.nodeType === 8 ||
        nodeName === "#comment" ||
        nodeName === "script" ||
        nodeName === "style" ||
        nodeName === "noscript" ||
        nodeName === "template"
      ) {
        return;
      }

      if (nodeName === "br") {
        lines.push("");
        return;
      }

      if (current.nodeType === 1 && isNodeHidden(context, current, { isSelf: false })) {
        return;
      }

      if (current.childNodes && current.childNodes.length) {
        Array.from(current.childNodes).forEach(walk);
      }
    }

    walk(node);
    return lines.map(normalizeText).filter(Boolean);
  }

  function extractStructuralVerdict(context, card, ratingElement, imagePattern, textPattern) {
    const verdictImageNode = Array.from(card.querySelectorAll("img")).find((image) => {
      if (ratingElement.contains(image) || isSubtreeHidden(context, image, card)) {
        return false;
      }

      const payload = getImagePayload(context, image);
      return Boolean(payload && imagePattern.test(payload.src));
    });
    const verdictImage = getImagePayload(context, verdictImageNode);

    const searchScopes = [];
    if (verdictImageNode) {
      if (verdictImageNode.parentElement && card.contains(verdictImageNode.parentElement)) {
        searchScopes.push(verdictImageNode.parentElement);
      }
      const grandParent =
        verdictImageNode.parentElement && verdictImageNode.parentElement.parentElement;
      if (grandParent && card.contains(grandParent)) {
        searchScopes.push(grandParent);
      }
    }
    searchScopes.push(card);

    let verdictLines = [];
    for (const scope of searchScopes) {
      const textNode = Array.from(scope.querySelectorAll("p, span, div")).find((node) => {
        if (
          node === ratingElement ||
          ratingElement.contains(node) ||
          node.contains(ratingElement) ||
          isSubtreeHidden(context, node, card)
        ) {
          return false;
        }

        const hasNestedMatchingChild = Array.from(node.querySelectorAll("p, span, div")).some(
          (child) =>
            !isSubtreeHidden(context, child, card) &&
            textPattern.test(normalizeText(textExcludingScripts(context, child)))
        );
        if (hasNestedMatchingChild) {
          return false;
        }

        const text = normalizeText(textExcludingScripts(context, node));
        return text.length > 0 && text.length <= 50 && textPattern.test(text);
      });

      if (textNode) {
        verdictLines = getVisibleVerdictLines(context, textNode);
        break;
      }
    }

    return createVerdict(verdictImage, verdictLines);
  }

  function extractStructuralFivePointScore(context, options = {}) {
    const requireAsinMatch = Boolean(options.requireAsinMatch);
    const bodyRoot = context.root.body || context.root;
    const ratingElements = findStructuralFivePointElements(context, bodyRoot);
    if (!ratingElements.length) {
      return null;
    }

    const requestedAsinUpper = context.requestedAsin
      ? String(context.requestedAsin).toUpperCase()
      : null;

    const scoredCandidates = ratingElements
      .map((ratingElement) => {
        const dataImages = getValidatedDataImages(context, ratingElement);
        if (!dataImages || !dataImages.length) {
          return null;
        }

        const card = findEnclosingCard(ratingElement, bodyRoot, ratingElements);
        const asinScope = evaluateCandidateAsinScope(
          card,
          bodyRoot,
          ratingElements,
          requestedAsinUpper
        );
        if (asinScope.rejected) {
          return null;
        }

        const { matchesRequestedAsin } = asinScope;
        if (requireAsinMatch && requestedAsinUpper && !matchesRequestedAsin) {
          return null;
        }

        const verdict = extractStructuralVerdict(
          context,
          card,
          ratingElement,
          /\/images\/rv_level\d+/i,
          /Amazon(?:より|と)|スコア|評価件数不足|分析不可/
        );
        const cardText = normalizeText(textExcludingScripts(context, card));
        const hasContextSignal = Boolean(
          verdict ||
            /サクラチェッカー|件の評価|ランキング|スコア/.test(cardText) ||
            matchesRequestedAsin ||
            dataImages.length >= 3
        );
        if (!hasContextSignal) {
          return null;
        }

        let score = dataImages.length * 10;
        if (matchesRequestedAsin) {
          score += 200;
        }
        if (verdict && verdict.image) {
          score += 100;
        }
        if (verdict && verdict.lines && verdict.lines.length) {
          score += 50;
        }
        if (/件の評価/.test(cardText)) {
          score += 30;
        }
        if (/サクラチェッカー/.test(cardText)) {
          score += 20;
        }

        return {
          score,
          scorePayload: {
            kind: "visual-image",
            images: dataImages.map((entry) => entry.payload),
            suffix: "/5",
          },
          verdict,
        };
      })
      .filter(Boolean);

    if (!scoredCandidates.length) {
      return null;
    }

    const best = scoredCandidates.reduce((currentBest, candidate) =>
      candidate.score > currentBest.score ? candidate : currentBest
    );

    return {
      ok: true,
      score: best.scorePayload,
      verdict: best.verdict,
    };
  }

  function isPercentMarkerImage(image) {
    if (!image || typeof image.getAttribute !== "function") {
      return false;
    }

    const alt = normalizeText(image.getAttribute("alt") || image.alt || "");
    if (/^(?:%|％|percent(?:[-_\s]*sign)?)$/i.test(alt) || /[%％]/.test(alt)) {
      return true;
    }

    const parent = image.parentElement || image.parentNode;
    if (parent && parent.nodeType === 1) {
      const parentClass = String(parent.getAttribute("class") || "");
      if (/(?:^|[\s_-])(?:per|percent)(?:$|[\s_-])/i.test(parentClass)) {
        return true;
      }
    }

    return false;
  }

  function extractStructuralPercentScore(context) {
    const bodyRoot = context.root.body || context.root;
    if (!bodyRoot || typeof bodyRoot.querySelectorAll !== "function") {
      return null;
    }

    const requestedAsinUpper = context.requestedAsin
      ? String(context.requestedAsin).toUpperCase()
      : null;

    const alertCandidates = Array.from(
      bodyRoot.querySelectorAll("p, div, span, section")
    ).filter((element) => {
      if (isSubtreeHidden(context, element)) {
        return false;
      }

      const text = normalizeText(textExcludingScripts(context, element));
      if (!text.includes("サクラ度は") || text.length > 80) {
        return false;
      }

      const dataImages = getValidatedDataImages(context, element);
      return Boolean(dataImages && dataImages.length >= 1 && dataImages.length <= 4);
    });

    const leafAlerts = alertCandidates.filter(
      (candidate) =>
        !alertCandidates.some((other) => other !== candidate && candidate.contains(other))
    );

    const scoredCandidates = [];

    for (const alertElement of leafAlerts) {
      const dataImages = getValidatedDataImages(context, alertElement);
      if (!dataImages || !dataImages.length) {
        continue;
      }

      const visibleAlertText = normalizeText(textExcludingScripts(context, alertElement));
      const hasLiteralPercent = /[%％]/.test(visibleAlertText);
      const percentRoot = alertElement.querySelector(".sakura-num-per");
      let excludedPercentImage = false;
      const scoreEntries = dataImages.filter(({ image }) => {
        if ((percentRoot && percentRoot.contains(image)) || isPercentMarkerImage(image)) {
          excludedPercentImage = true;
          return false;
        }

        return true;
      });

      if (!scoreEntries.length || (!hasLiteralPercent && !excludedPercentImage)) {
        continue;
      }

      const scope = findEnclosingCard(alertElement, bodyRoot, leafAlerts, {
        maxTextLength: 400,
        maxDepth: 3,
      });

      const asinScope = evaluateCandidateAsinScope(
        scope,
        bodyRoot,
        leafAlerts,
        requestedAsinUpper
      );
      if (asinScope.rejected) {
        continue;
      }

      const verdict = extractStructuralVerdict(
        context,
        scope,
        alertElement,
        /\/images\/sakura_lv\d+/i,
        /安全な商品|危険|注意|サクラ|合格|不合格/
      );

      let score = scoreEntries.length * 10;
      if (asinScope.matchesRequestedAsin) {
        score += 200;
      }
      if (verdict && verdict.image) {
        score += 100;
      }
      if (verdict && verdict.lines && verdict.lines.length) {
        score += 50;
      }

      scoredCandidates.push({
        score,
        scorePayload: {
          kind: "visual-image",
          images: scoreEntries.map((entry) => entry.payload),
          suffix: "%",
        },
        verdict,
      });
    }

    if (!scoredCandidates.length) {
      return null;
    }

    const best = scoredCandidates.reduce((currentBest, candidate) =>
      candidate.score > currentBest.score ? candidate : currentBest
    );

    return {
      ok: true,
      score: best.scorePayload,
      verdict: best.verdict,
    };
  }

  function extractStructuralScore(context) {
    return (
      extractStructuralFivePointScore(context) ||
      extractStructuralPercentScore(context)
    );
  }

  function textExcludingScripts(context, node) {
    if (!node) {
      return "";
    }

    if (node.nodeType === 3) {
      return node.textContent || "";
    }

    const nodeName = String(node.nodeName || "").toLowerCase();
    if (
      node.nodeType === 8 ||
      nodeName === "#comment" ||
      nodeName === "script" ||
      nodeName === "style" ||
      nodeName === "noscript" ||
      nodeName === "template"
    ) {
      return "";
    }

    if (node.nodeType === 1 && isNodeHidden(context, node, { isSelf: false })) {
      return "";
    }

    if (!node.childNodes || node.childNodes.length === 0) {
      return "";
    }

    return Array.from(node.childNodes)
      .map((child) => textExcludingScripts(context, child))
      .join(" ");
  }

  function hasSakuraPageShell(context) {
    return Boolean(
      context.root.querySelector(
        '.item-review-wrap, .sakuraBlock, #searchForm, [name="searchitem"]'
      )
    );
  }

  function detectBlockedPathname(context) {
    const pathname = currentPathname(context);
    if (/\/error\/(?:accessdenied|forbidden|blocked|captcha)\//i.test(pathname)) {
      return createFailure(
        "blocked",
        "Sakura Checker temporarily blocked the request.",
        false
      );
    }

    return null;
  }

  function detectBlockedPageBody(context) {
    const pageText = normalizeText(
      textExcludingScripts(context, context.root.body || context.root)
    );
    if (!pageText.includes("The request is blocked.")) {
      return null;
    }

    if (hasSakuraPageShell(context) && pageText.length > 500) {
      return null;
    }

    return createFailure(
      "blocked",
      "Sakura Checker temporarily blocked the request.",
      false
    );
  }

  function detectMissingProduct(context) {
    if (/\/error\/notfound\//.test(currentPathname(context))) {
      return createFailure(
        "not_found",
        "The product was not found on Sakura Checker.",
        false
      );
    }

    return null;
  }

  function detectUrlSearchRequired(context) {
    if (!/\/itemsearch\/?/i.test(currentPathname(context))) {
      return null;
    }

    const bodyText = normalizeText(
      (context.root.body && context.root.body.textContent) || context.root.textContent || ""
    );

    if (
      bodyText.includes("商品名検索では商品が見つかりませんでした。") &&
      bodyText.includes("アマゾン製品URLでのURL検索をお試し下さい。") &&
      bodyText.includes("URLでは必ず検出できます。")
    ) {
      return createFailure(
        "url_search_required",
        "Sakura Checker asked for an Amazon product URL search.",
        false
      );
    }

    return null;
  }

  function buildFallbackResult(context) {
    const hasLoadingSignals = Boolean(
      context.root.querySelector(".loader, .loading, .item-review-wrap, .sakuraBlock")
    );

    return createFailure(
      hasLoadingSignals ? "not_ready" : "parse_error",
      hasLoadingSignals
        ? "Rendered Sakura Checker score is not available yet."
        : "Could not locate a rendered Sakura Checker score.",
      hasLoadingSignals
    );
  }

  function extractRenderedScore(root, requestedAsin) {
    const context = createContext(root, requestedAsin);
    if (!context) {
      return createFailure(
        "parse_error",
        "A DOM root is required to extract the rendered Sakura Checker score.",
        false
      );
    }

    const blockedPathname = detectBlockedPathname(context);
    if (blockedPathname) {
      return blockedPathname;
    }

    const missingProduct = detectMissingProduct(context);
    if (missingProduct) {
      return missingProduct;
    }

    const itemSearch = extractItemSearchScore(context);
    if (itemSearch) {
      return itemSearch;
    }

    const urlSearchRequired = detectUrlSearchRequired(context);
    if (urlSearchRequired) {
      return urlSearchRequired;
    }

    const legacy = extractLegacyScore(context);
    if (legacy && legacy.ok) {
      return legacy;
    }

    if (hasPendingVisibleRequestedLegacyCard(context)) {
      const structuralFivePoint = extractStructuralFivePointScore(context, {
        requireAsinMatch: true,
      });
      if (structuralFivePoint) {
        return structuralFivePoint;
      }

      const blockedBody = detectBlockedPageBody(context);
      if (blockedBody) {
        return blockedBody;
      }

      return createFailure(
        "not_ready",
        "Rendered Sakura Checker product score card is not visible yet.",
        true
      );
    }

    const modern = extractModernScore(context);
    if (modern) {
      return modern;
    }

    const ambiguousLegacy = extractLegacyScore(context, { allowAmbiguousMatches: true });
    if (ambiguousLegacy && ambiguousLegacy.ok) {
      return ambiguousLegacy;
    }

    if (legacy && legacy.ok === false) {
      const blockedBody = detectBlockedPageBody(context);
      if (blockedBody) {
        return blockedBody;
      }

      return legacy;
    }

    if (ambiguousLegacy) {
      const blockedBody = detectBlockedPageBody(context);
      if (blockedBody) {
        return blockedBody;
      }

      return ambiguousLegacy;
    }

    const structural = extractStructuralScore(context);
    if (structural) {
      return structural;
    }

    const blockedBody = detectBlockedPageBody(context);
    if (blockedBody) {
      return blockedBody;
    }

    return buildFallbackResult(context);
  }

  return {
    extractRenderedScore,
  };
});
