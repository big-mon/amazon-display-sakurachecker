(function (root, factory) {
  const exportsObject = factory(
    root.SakuraContract,
    typeof module !== "undefined" && module.exports
      ? require("../../shared/sakura-contract.js")
      : null,
    root.SakuraDomVisibility,
    typeof module !== "undefined" && module.exports ? require("./dom-visibility.js") : null
  );
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObject;
  }
  root.SakuraGeometryExtractor = exportsObject;
})(
  typeof self !== "undefined" ? self : globalThis,
  function (globalContract, nodeContract, globalVisibility, nodeVisibility) {
    const Contract = globalContract || nodeContract;
    const Visibility = globalVisibility || nodeVisibility;

    const ASIN_HREF_PATTERN = /(?:\/dp\/|\/gp\/product\/|\/search\/)([A-Z0-9]{10})(?:[/?#&]|$)/i;
    const FIVE_POINT_VERDICT_IMAGE_PATTERN = /\/images\/rv_level\d+/i;
    const FIVE_POINT_VERDICT_TEXT_PATTERN = /Amazon(?:より|と)|スコア|評価件数不足|分析不可/;
    const PERCENT_VERDICT_IMAGE_PATTERN = /\/images\/sakura_lv\d+/i;
    const PERCENT_VERDICT_TEXT_PATTERN = /安全な商品|危険|注意|サクラ|合格|不合格/;
    const FIVE_POINT_SLASH_PATTERN = /(?:^|[\s\d])[\/／]\s*[5５](?:\s|$|※|点|[^\d/／])/;

    function getDocumentBaseUrl(context) {
      return (
        context.root.baseURI ||
        (context.root.location && context.root.location.href) ||
        (typeof location !== "undefined" ? location.href : null) ||
        null
      );
    }

    function getScrollOffsets(context) {
      const view =
        typeof Visibility.getWindowForContext === "function"
          ? Visibility.getWindowForContext(context)
          : null;
      return {
        x: (view && Number(view.scrollX)) || 0,
        y: (view && Number(view.scrollY)) || 0,
      };
    }

    function getPageRect(node, scroll) {
      if (!node || typeof node.getBoundingClientRect !== "function") {
        return null;
      }

      try {
        const rect = node.getBoundingClientRect();
        if (
          !rect ||
          !Number.isFinite(rect.width) ||
          !Number.isFinite(rect.height) ||
          rect.width <= 0 ||
          rect.height <= 0
        ) {
          return null;
        }

        const left = rect.left + scroll.x;
        const top = rect.top + scroll.y;
        const right = rect.right + scroll.x;
        const bottom = rect.bottom + scroll.y;
        return {
          left,
          top,
          right,
          bottom,
          width: rect.width,
          height: rect.height,
          centerX: left + rect.width / 2,
          centerY: top + rect.height / 2,
        };
      } catch {
        return null;
      }
    }

    function isPlaceholderImage(context, image) {
      if (!image || typeof image.getAttribute !== "function") {
        return true;
      }

      const src = image.getAttribute("src");
      if (src == null || String(src).trim() === "") {
        return true;
      }

      const trimmedSrc = String(src).trim();
      if (Contract.isSpacerImageSrc(trimmedSrc)) {
        return true;
      }

      const alt = Visibility.normalizeText(image.getAttribute("alt") || "");
      const isPercentAlt = /[%％]/.test(alt);
      if (
        !isPercentAlt &&
        typeof Visibility.isTinyLayoutBox === "function" &&
        Visibility.isTinyLayoutBox(context, image, 6)
      ) {
        if (/^data:image\//i.test(trimmedSrc) && Contract.resolveSakuraImageUrl(trimmedSrc)) {
          return true;
        }
        if (
          typeof Contract.isPassiveSvgDataUri === "function" &&
          Contract.isPassiveSvgDataUri(trimmedSrc)
        ) {
          return true;
        }
      }

      return false;
    }

    function getImagePayload(context, image) {
      if (!image) {
        return null;
      }

      const attributeSrc =
        typeof image.getAttribute === "function" ? image.getAttribute("src") : null;
      const initialSrc = attributeSrc !== null ? attributeSrc : image.src || "";
      if (Contract.isSpacerImageSrc(initialSrc)) {
        return null;
      }

      const src = Contract.resolveSakuraImageUrl(initialSrc, getDocumentBaseUrl(context));
      if (!src) {
        return null;
      }

      return {
        src,
        alt: image.getAttribute("alt") || image.alt || "",
      };
    }

    function isPercentMarkerGlyph(context, image) {
      if (!image || typeof image.getAttribute !== "function") {
        return false;
      }

      const alt = Visibility.normalizeText(image.getAttribute("alt") || image.alt || "");
      if (/^(?:%|％|percent(?:[-_\s]*sign)?)$/i.test(alt) || /[%％]/.test(alt)) {
        return true;
      }

      const parent = image.parentElement || image.parentNode;
      if (parent && parent.nodeType === 1) {
        const parentClass = String(parent.getAttribute("class") || "");
        if (
          /(?:^|[\s_-])(?:per|percent)(?:$|[\s_-])/i.test(parentClass) &&
          typeof parent.querySelectorAll === "function" &&
          Array.from(parent.querySelectorAll("img")).filter(
            (img) => !isPlaceholderImage(context, img) && !Visibility.isSubtreeHidden(context, img, parent)
          ).length === 1
        ) {
          return true;
        }
      }

      return false;
    }

    function createVerdict(image, lines) {
      const normalizedLines = Array.isArray(lines)
        ? lines.map(Visibility.normalizeText).filter(Boolean)
        : [];
      if (!normalizedLines.length) {
        return null;
      }

      if (!image) {
        return {
          kind: "text-verdict",
          lines: normalizedLines,
        };
      }

      return {
        kind: "visual-verdict",
        image,
        lines: normalizedLines,
      };
    }

    function extractAsinsFromNode(node) {
      const asins = new Set();
      if (!node || typeof node.querySelectorAll !== "function") {
        return asins;
      }

      Array.from(node.querySelectorAll("a[href]")).forEach((anchor) => {
        const href = String(anchor.getAttribute("href") || anchor.href || "");
        const match = href.match(ASIN_HREF_PATTERN);
        if (match) {
          asins.add(match[1].toUpperCase());
        }
      });

      return asins;
    }

    function findCommonAncestor(nodes, bodyRoot) {
      if (!nodes.length) {
        return bodyRoot;
      }

      let ancestor = nodes[0].parentElement || nodes[0].parentNode || bodyRoot;
      while (ancestor && ancestor !== bodyRoot) {
        if (nodes.every((node) => ancestor.contains(node))) {
          return ancestor;
        }
        ancestor = ancestor.parentElement || ancestor.parentNode;
      }

      return bodyRoot;
    }

    function hasUnsafeVisibleSiblingImage(context, container) {
      if (!container || typeof container.querySelectorAll !== "function") {
        return false;
      }

      const images = Array.from(container.querySelectorAll("img")).filter(
        (image) =>
          !isPlaceholderImage(context, image) && !Visibility.isSubtreeHidden(context, image, container)
      );
      return images.some((image) => !getImagePayload(context, image));
    }

    function collectVisibleDataGlyphs(context, bodyRoot, scroll) {
      const glyphs = [];

      for (const image of Array.from(bodyRoot.querySelectorAll("img"))) {
        if (isPlaceholderImage(context, image) || Visibility.isSubtreeHidden(context, image)) {
          continue;
        }

        const payload = getImagePayload(context, image);
        if (!payload || !/^data:image\//i.test(payload.src)) {
          continue;
        }

        const rect = getPageRect(image, scroll);
        if (!rect || rect.right <= 0 || rect.bottom <= 0) {
          continue;
        }

        if (rect.width < 2 || rect.width > 96 || rect.height < 16 || rect.height > 72) {
          continue;
        }

        glyphs.push({
          image,
          payload,
          rect,
          isPercentMarker: isPercentMarkerGlyph(context, image),
        });
      }

      return glyphs;
    }

    function rectsAlignHorizontally(firstRect, secondRect) {
      const verticalOverlap =
        Math.min(firstRect.bottom, secondRect.bottom) - Math.max(firstRect.top, secondRect.top);
      const minHeight = Math.min(firstRect.height, secondRect.height);
      const maxHeight = Math.max(firstRect.height, secondRect.height);
      if (verticalOverlap < minHeight * 0.5) {
        return false;
      }

      const bottomDiff = Math.abs(firstRect.bottom - secondRect.bottom);
      const centerDiff = Math.abs(firstRect.centerY - secondRect.centerY);
      return bottomDiff <= maxHeight * 0.45 || centerDiff <= maxHeight * 0.35;
    }

    function canJoinGlyphRun(prevGlyph, nextGlyph) {
      const maxHeight = Math.max(prevGlyph.rect.height, nextGlyph.rect.height);
      const minHeight = Math.min(prevGlyph.rect.height, nextGlyph.rect.height);
      const horizontalGap = nextGlyph.rect.left - prevGlyph.rect.right;

      if (horizontalGap < -6 || horizontalGap > Math.max(18, maxHeight * 0.75)) {
        return false;
      }

      if (!rectsAlignHorizontally(prevGlyph.rect, nextGlyph.rect)) {
        return false;
      }

      if (nextGlyph.isPercentMarker) {
        return minHeight / maxHeight >= 0.45;
      }

      return maxHeight / minHeight <= 1.35;
    }

    function buildClusterMetadata(context, items, bodyRoot) {
      const left = Math.min(...items.map((item) => item.rect.left));
      const top = Math.min(...items.map((item) => item.rect.top));
      const right = Math.max(...items.map((item) => item.rect.right));
      const bottom = Math.max(...items.map((item) => item.rect.bottom));
      const heights = items.map((item) => item.rect.height);
      const maxGlyphHeight = Math.max(...heights);
      const minGlyphHeight = Math.min(...heights);
      const commonAncestor = findCommonAncestor(
        items.map((item) => item.image),
        bodyRoot
      );

      // Walk up one level if commonAncestor is a tight inline wrapper (e.g., <span> inside <p>)
      // without absorbing unrelated images or product links.
      let tightContainer = commonAncestor;
      const parent =
        commonAncestor && commonAncestor !== bodyRoot
          ? commonAncestor.parentElement || commonAncestor.parentNode
          : null;
      if (
        parent &&
        parent !== bodyRoot &&
        parent.nodeType === 1 &&
        extractAsinsFromNode(parent).size === 0 &&
        Array.from(parent.querySelectorAll("img")).every(
          (img) => commonAncestor.contains(img) || isPlaceholderImage(context, img)
        ) &&
        Visibility.normalizeText(Visibility.extractVisibleText(context, parent)).length <= 80
      ) {
        tightContainer = parent;
      }

      const tightText = tightContainer
        ? Visibility.normalizeText(Visibility.extractVisibleText(context, tightContainer))
        : "";

      return {
        items,
        rect: {
          left,
          top,
          right,
          bottom,
          width: right - left,
          height: bottom - top,
          centerX: (left + right) / 2,
          centerY: (top + bottom) / 2,
        },
        maxGlyphHeight,
        minGlyphHeight,
        commonAncestor,
        tightContainer,
        tightText,
      };
    }

    function clusterGlyphsIntoRuns(context, glyphs, bodyRoot) {
      if (!glyphs.length) {
        return [];
      }

      const sorted = [...glyphs].sort(
        (a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left
      );
      const rowBands = [];

      for (const glyph of sorted) {
        const band = rowBands.find((candidateBand) =>
          candidateBand.some((member) => rectsAlignHorizontally(member.rect, glyph.rect))
        );
        if (band) {
          band.push(glyph);
        } else {
          rowBands.push([glyph]);
        }
      }

      const clusters = [];
      for (const band of rowBands) {
        band.sort((a, b) => a.rect.left - b.rect.left);
        let currentRun = [band[0]];

        for (let i = 1; i < band.length; i += 1) {
          const prev = currentRun[currentRun.length - 1];
          const next = band[i];
          if (canJoinGlyphRun(prev, next)) {
            currentRun.push(next);
          } else {
            clusters.push(currentRun);
            currentRun = [next];
          }
        }
        clusters.push(currentRun);
      }

      return clusters
        .filter((run) => run.length >= 1 && run.length <= 6)
        .map((run) => buildClusterMetadata(context, run, bodyRoot))
        .filter((cluster) => !hasUnsafeVisibleSiblingImage(context, cluster.commonAncestor));
    }

    function findHeroAnchor(context, bodyRoot, scroll) {
      if (!context.requestedAsinPattern) {
        return null;
      }

      const matchingAnchors = Array.from(bodyRoot.querySelectorAll("a[href]")).filter((anchor) => {
        const href = String(anchor.getAttribute("href") || anchor.href || "");
        return context.requestedAsinPattern.test(href);
      });

      const imageAnchors = [];
      const textAnchors = [];

      for (const anchor of matchingAnchors) {
        if (Visibility.isSubtreeHidden(context, anchor)) {
          continue;
        }

        const images = Array.from(anchor.querySelectorAll("img")).filter(
          (img) => !Visibility.isSubtreeHidden(context, img, anchor)
        );
        let foundLargeImage = false;
        for (const img of images) {
          const rect = getPageRect(img, scroll);
          if (rect && rect.width >= 50 && rect.height >= 50) {
            imageAnchors.push({ node: img, anchor, rect, kind: "product-image" });
            foundLargeImage = true;
          }
        }

        if (!foundLargeImage) {
          const rect = getPageRect(anchor, scroll);
          if (rect && rect.width >= 20 && rect.height >= 12) {
            textAnchors.push({ node: anchor, anchor, rect, kind: "asin-link" });
          }
        }
      }

      if (imageAnchors.length) {
        imageAnchors.sort(
          (a, b) =>
            a.rect.top - b.rect.top ||
            b.rect.width * b.rect.height - a.rect.width * a.rect.height
        );
        return imageAnchors[0];
      }

      if (textAnchors.length) {
        textAnchors.sort((a, b) => a.rect.top - b.rect.top);
        return textAnchors[0];
      }

      return null;
    }

    function evaluateClusterAsinScope(cluster, bodyRoot, allClusters, requestedAsinUpper) {
      if (!requestedAsinUpper) {
        return { rejected: false, matchesRequestedAsin: false };
      }

      let current = cluster.tightContainer || cluster.commonAncestor;
      let steps = 0;

      while (current && current !== bodyRoot && current.nodeType === 1 && steps < 6) {
        const asins = extractAsinsFromNode(current);
        if (asins.size > 0) {
          if (!asins.has(requestedAsinUpper)) {
            return { rejected: true, matchesRequestedAsin: false };
          }

          const containingClusters = allClusters.filter((other) =>
            current.contains(other.commonAncestor)
          ).length;
          return {
            rejected: false,
            matchesRequestedAsin: asins.size === 1 && containingClusters === 1,
          };
        }

        current = current.parentElement || current.parentNode;
        steps += 1;
      }

      return { rejected: false, matchesRequestedAsin: false };
    }

    function evaluateHeroSpatialMatch(clusterRect, heroAnchor) {
      if (!heroAnchor || !heroAnchor.rect) {
        return { matched: false, bonus: 0, layout: null };
      }

      const anchor = heroAnchor.rect;

      const isRightSide =
        clusterRect.left >= anchor.right - 24 &&
        clusterRect.left <= anchor.right + 680 &&
        clusterRect.top >= anchor.top - 80 &&
        clusterRect.bottom <= anchor.bottom + 160;
      if (isRightSide) {
        const dx = Math.max(0, clusterRect.left - anchor.right);
        const dy = Math.abs(clusterRect.centerY - anchor.centerY);
        return {
          matched: true,
          bonus: 260 - Math.min(80, Math.round(dx / 12 + dy / 8)),
          layout: "side-by-side",
        };
      }

      const isStackedBelow =
        clusterRect.top >= anchor.bottom - 20 &&
        clusterRect.top <= anchor.bottom + 340 &&
        clusterRect.right >= anchor.left - 160 &&
        clusterRect.left <= anchor.right + 420;
      if (isStackedBelow) {
        const dy = Math.max(0, clusterRect.top - anchor.bottom);
        return {
          matched: true,
          bonus: 220 - Math.min(80, Math.round(dy / 6)),
          layout: "stacked-below",
        };
      }

      return { matched: false, bonus: 0, layout: null };
    }

    function isPercentCluster(cluster) {
      const hasPercentMarker = cluster.items.some((item) => item.isPercentMarker);
      if (hasPercentMarker) {
        return true;
      }

      if (cluster.tightText.includes("サクラ度は") && /[%％]/.test(cluster.tightText)) {
        return true;
      }

      return false;
    }

    function findNearbyVerdictImage(context, bodyRoot, scroll, cluster, imagePattern, mode) {
      const candidates = [];

      for (const image of Array.from(bodyRoot.querySelectorAll("img"))) {
        if (
          cluster.commonAncestor.contains(image) ||
          Visibility.isSubtreeHidden(context, image)
        ) {
          continue;
        }

        const payload = getImagePayload(context, image);
        if (!payload || !imagePattern.test(payload.src)) {
          continue;
        }

        const rect = getPageRect(image, scroll);
        if (!rect) {
          continue;
        }

        if (mode === "five-point") {
          const isRight =
            rect.left >= cluster.rect.right - 30 &&
            rect.left <= cluster.rect.right + 460 &&
            rect.bottom >= cluster.rect.top - 100 &&
            rect.top <= cluster.rect.bottom + 140;
          const isBelow =
            rect.top >= cluster.rect.bottom - 10 &&
            rect.top <= cluster.rect.bottom + 180 &&
            Math.abs(rect.centerX - cluster.rect.centerX) <= 260;

          if (!isRight && !isBelow) {
            continue;
          }

          const distance = Math.hypot(
            rect.centerX - cluster.rect.centerX,
            rect.centerY - cluster.rect.centerY
          );
          candidates.push({ image, payload, rect, distance });
        } else {
          const dy = Math.abs(rect.centerY - cluster.rect.centerY);
          const dx = Math.abs(rect.centerX - cluster.rect.centerX);
          if (dy > 260 || dx > 480) {
            continue;
          }

          candidates.push({ image, payload, rect, distance: Math.hypot(dx, dy) });
        }
      }

      if (!candidates.length) {
        return null;
      }

      candidates.sort((a, b) => a.distance - b.distance);
      return candidates[0];
    }

    function findNearbyVerdictLines(
      context,
      bodyRoot,
      scroll,
      cluster,
      verdictImageMatch,
      textPattern,
      mode
    ) {
      const matches = [];

      for (const node of Array.from(bodyRoot.querySelectorAll("p, span, div"))) {
        if (
          node === cluster.commonAncestor ||
          cluster.commonAncestor.contains(node) ||
          node.contains(cluster.commonAncestor) ||
          Visibility.isSubtreeHidden(context, node)
        ) {
          continue;
        }

        const text = Visibility.normalizeText(Visibility.extractVisibleText(context, node));
        if (!text || text.length > 50 || !textPattern.test(text)) {
          continue;
        }

        if (mode === "percent" && (text.includes("サクラ度は") || text.startsWith("※"))) {
          continue;
        }

        const hasNestedMatchingChild = Array.from(node.querySelectorAll("p, span, div")).some(
          (child) =>
            !Visibility.isSubtreeHidden(context, child, node) &&
            textPattern.test(
              Visibility.normalizeText(Visibility.extractVisibleText(context, child))
            )
        );
        if (hasNestedMatchingChild) {
          continue;
        }

        const rect = getPageRect(node, scroll);
        if (!rect) {
          continue;
        }

        let priority = 0;
        let distance = Number.POSITIVE_INFINITY;

        if (verdictImageMatch) {
          const vRect = verdictImageMatch.rect;
          const isDirectlyBelowVerdictImage =
            rect.top >= vRect.bottom - 16 &&
            rect.top <= vRect.bottom + 90 &&
            rect.right >= vRect.left - 60 &&
            rect.left <= vRect.right + 60;
          if (isDirectlyBelowVerdictImage) {
            priority = 2;
            distance = Math.hypot(rect.centerX - vRect.centerX, rect.top - vRect.bottom);
          }
        }

        if (priority === 0) {
          const nearScore =
            mode === "five-point"
              ? rect.left >= cluster.rect.left - 80 &&
                rect.left <= cluster.rect.right + 480 &&
                rect.top >= cluster.rect.top - 80 &&
                rect.bottom <= cluster.rect.bottom + 220
              : Math.abs(rect.centerY - cluster.rect.centerY) <= 180 &&
                Math.abs(rect.centerX - cluster.rect.centerX) <= 460;
          if (!nearScore) {
            continue;
          }
          priority = 1;
          distance = Math.hypot(
            rect.centerX - cluster.rect.centerX,
            rect.centerY - cluster.rect.centerY
          );
        }

        matches.push({ node, priority, distance });
      }

      if (!matches.length) {
        return [];
      }

      matches.sort((a, b) => b.priority - a.priority || a.distance - b.distance);
      return Visibility.extractVisibleLines(context, matches[0].node);
    }

    function extractGeometricFivePointScore(context, options = {}) {
      if (!Visibility.hasActiveLayout(context)) {
        return null;
      }

      const bodyRoot = context.root.body || context.root;
      if (!bodyRoot || typeof bodyRoot.querySelectorAll !== "function") {
        return null;
      }

      const requireAnchorMatch = Boolean(options.requireAnchorMatch);
      const scroll = getScrollOffsets(context);
      const glyphs = collectVisibleDataGlyphs(context, bodyRoot, scroll);
      const clusters = clusterGlyphsIntoRuns(context, glyphs, bodyRoot);
      if (!clusters.length) {
        return null;
      }

      const requestedAsinUpper = context.requestedAsin
        ? String(context.requestedAsin).toUpperCase()
        : null;
      const heroAnchor = findHeroAnchor(context, bodyRoot, scroll);
      const scoredCandidates = [];

      for (const cluster of clusters) {
        if (isPercentCluster(cluster)) {
          continue;
        }

        // Primary /5 glyphs are rendered prominently (~24-40px), whereas related/ranking rows are ~15px.
        if (cluster.maxGlyphHeight < 20) {
          continue;
        }

        const asinScope = evaluateClusterAsinScope(
          cluster,
          bodyRoot,
          clusters,
          requestedAsinUpper
        );
        if (asinScope.rejected) {
          continue;
        }

        const spatialMatch = evaluateHeroSpatialMatch(cluster.rect, heroAnchor);
        const matchesHero = spatialMatch.matched || asinScope.matchesRequestedAsin;
        if (requireAnchorMatch && requestedAsinUpper && !matchesHero) {
          continue;
        }

        const verdictImageMatch = findNearbyVerdictImage(
          context,
          bodyRoot,
          scroll,
          cluster,
          FIVE_POINT_VERDICT_IMAGE_PATTERN,
          "five-point"
        );
        const verdictLines = findNearbyVerdictLines(
          context,
          bodyRoot,
          scroll,
          cluster,
          verdictImageMatch,
          FIVE_POINT_VERDICT_TEXT_PATTERN,
          "five-point"
        );
        const verdict = createVerdict(
          verdictImageMatch ? verdictImageMatch.payload : null,
          verdictLines
        );
        const hasSlashHint = FIVE_POINT_SLASH_PATTERN.test(cluster.tightText);

        // Require at least one hero/score confirmation so decorative data-URI images are never picked.
        const hasStrongVisualSignal = Boolean(
          verdict ||
          hasSlashHint ||
          (spatialMatch.matched && cluster.maxGlyphHeight >= 22) ||
          (asinScope.matchesRequestedAsin && cluster.items.length >= 2)
        );
        if (!hasStrongVisualSignal) {
          continue;
        }

        // When requestedAsin is known and a hero anchor exists, ignore far-away non-hero clusters
        // unless they are explicitly DOM-scoped to the requested ASIN.
        if (requestedAsinUpper && heroAnchor && !matchesHero) {
          continue;
        }

        let score = cluster.items.length * 10 + Math.min(40, Math.round(cluster.maxGlyphHeight));
        if (spatialMatch.matched) {
          score += spatialMatch.bonus;
        }
        if (asinScope.matchesRequestedAsin) {
          score += 180;
        }
        if (verdictImageMatch) {
          score += 120;
        }
        if (verdictLines.length) {
          score += 60;
        }
        if (hasSlashHint) {
          score += 40;
        }
        if (cluster.rect.top < 900) {
          score += 20;
        }

        scoredCandidates.push({
          score,
          top: cluster.rect.top,
          scorePayload: {
            kind: "visual-image",
            images: cluster.items.map((item) => item.payload),
            suffix: "/5",
          },
          verdict,
        });
      }

      if (!scoredCandidates.length) {
        return null;
      }

      scoredCandidates.sort((a, b) => b.score - a.score || a.top - b.top);
      const best = scoredCandidates[0];
      return {
        ok: true,
        score: best.scorePayload,
        verdict: best.verdict,
      };
    }

    function extractGeometricPercentScore(context) {
      if (!Visibility.hasActiveLayout(context)) {
        return null;
      }

      const bodyRoot = context.root.body || context.root;
      if (!bodyRoot || typeof bodyRoot.querySelectorAll !== "function") {
        return null;
      }

      const scroll = getScrollOffsets(context);
      const glyphs = collectVisibleDataGlyphs(context, bodyRoot, scroll);
      const clusters = clusterGlyphsIntoRuns(context, glyphs, bodyRoot);
      if (!clusters.length) {
        return null;
      }

      const requestedAsinUpper = context.requestedAsin
        ? String(context.requestedAsin).toUpperCase()
        : null;
      const scoredCandidates = [];

      for (const cluster of clusters) {
        if (!isPercentCluster(cluster)) {
          continue;
        }

        const asinScope = evaluateClusterAsinScope(
          cluster,
          bodyRoot,
          clusters,
          requestedAsinUpper
        );
        if (asinScope.rejected) {
          continue;
        }

        const digitItems = cluster.items.filter((item) => !item.isPercentMarker);
        const excludedPercentMarker = digitItems.length < cluster.items.length;
        const hasLiteralPercent = /[%％]/.test(cluster.tightText);
        if (!digitItems.length || (!excludedPercentMarker && !hasLiteralPercent)) {
          continue;
        }

        const verdictImageMatch = findNearbyVerdictImage(
          context,
          bodyRoot,
          scroll,
          cluster,
          PERCENT_VERDICT_IMAGE_PATTERN,
          "percent"
        );
        const verdictLines = findNearbyVerdictLines(
          context,
          bodyRoot,
          scroll,
          cluster,
          verdictImageMatch,
          PERCENT_VERDICT_TEXT_PATTERN,
          "percent"
        );
        const verdict = createVerdict(
          verdictImageMatch ? verdictImageMatch.payload : null,
          verdictLines
        );

        let score = digitItems.length * 10 + Math.min(40, Math.round(cluster.maxGlyphHeight));
        if (asinScope.matchesRequestedAsin) {
          score += 200;
        }
        if (verdictImageMatch) {
          score += 120;
        }
        if (verdictLines.length) {
          score += 60;
        }
        if (cluster.tightText.includes("サクラ度は")) {
          score += 40;
        }

        scoredCandidates.push({
          score,
          top: cluster.rect.top,
          scorePayload: {
            kind: "visual-image",
            images: digitItems.map((item) => item.payload),
            suffix: "%",
          },
          verdict,
        });
      }

      if (!scoredCandidates.length) {
        return null;
      }

      scoredCandidates.sort((a, b) => b.score - a.score || a.top - b.top);
      const best = scoredCandidates[0];
      return {
        ok: true,
        score: best.scorePayload,
        verdict: best.verdict,
      };
    }

    function extractGeometricScore(context, options = {}) {
      return (
        extractGeometricFivePointScore(context, options) ||
        extractGeometricPercentScore(context)
      );
    }

    return {
      extractGeometricFivePointScore,
      extractGeometricPercentScore,
      extractGeometricScore,
    };
  }
);
