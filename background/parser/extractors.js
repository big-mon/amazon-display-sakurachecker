(function (root, factory) {
  const exportsObject = factory(
    root.SakuraContract,
    typeof module !== "undefined" && module.exports
      ? require("../../shared/sakura-contract.js")
      : null,
    root.SakuraDomVisibility,
    typeof module !== "undefined" && module.exports ? require("./dom-visibility.js") : null,
    root.SakuraPageStatus,
    typeof module !== "undefined" && module.exports ? require("./page-status.js") : null
  );
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObject;
  }
  root.SakuraScoreExtractors = exportsObject;
})(
  typeof self !== "undefined" ? self : globalThis,
  function (
    globalContract,
    nodeContract,
    globalVisibility,
    nodeVisibility,
    globalPageStatus,
    nodePageStatus
  ) {
    const Contract = globalContract || nodeContract;
    const Visibility = globalVisibility || nodeVisibility;
    const PageStatus = globalPageStatus || nodePageStatus;

    const ASIN_HREF_PATTERN = /(?:\/dp\/|\/gp\/product\/|\/search\/)([A-Z0-9]{10})(?:[/?#&]|$)/i;

    function createTextVerdict(lines) {
      const normalizedLines = Array.isArray(lines)
        ? lines.map(Visibility.normalizeText).filter(Boolean)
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

      return {
        kind: "visual-verdict",
        image,
        lines: textVerdict.lines,
      };
    }

    function pickHighestScored(candidates) {
      if (!candidates.length) {
        return null;
      }

      return candidates.reduce((best, candidate) => {
        if (!best) {
          return candidate;
        }
        if (candidate.score !== best.score) {
          return candidate.score > best.score ? candidate : best;
        }
        if (
          typeof candidate.tieBreaker === "number" &&
          typeof best.tieBreaker === "number" &&
          candidate.tieBreaker !== best.tieBreaker
        ) {
          return candidate.tieBreaker > best.tieBreaker ? candidate : best;
        }
        return best;
      }, null);
    }

    function getDocumentBaseUrl(context) {
      return (
        context.root.baseURI ||
        (context.root.location && context.root.location.href) ||
        (typeof location !== "undefined" ? location.href : null) ||
        null
      );
    }

    function isPlaceholderRatingImage(context, image) {
      if (!image || typeof image.getAttribute !== "function") {
        return false;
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

    function getRatingImages(context, ratingNodes) {
      const imageGroups = Array.from(ratingNodes, (ratingNode) => {
        const images = Array.from(ratingNode.querySelectorAll("img")).filter(
          (image) =>
            !isPlaceholderRatingImage(context, image) &&
            !Visibility.isSubtreeHidden(context, image, ratingNode)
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

    function anchorMatchesRequestedAsin(context, anchor) {
      if (!context.requestedAsinPattern || !anchor) {
        return false;
      }

      return context.requestedAsinPattern.test(
        String(anchor.getAttribute("href") || anchor.href || "")
      );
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

    // --- Strategy 1: Itemsearch list row (/itemsearch/) ---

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
      const scoreText = Visibility.normalizeText((scoreNode || {}).textContent || "");
      const scoreMatch = scoreText.match(/([0-9]+(?:\.[0-9]+)?)\s*\/\s*5/i);
      if (!scoreMatch) {
        const detailLink = Array.from(matchingCandidate.querySelectorAll("a[href]")).find(
          (anchor) => {
            const href = String(anchor.getAttribute("href") || anchor.href || "");
            if (!href || !/\/search\//i.test(href)) {
              return false;
            }

            return !context.requestedAsinPattern || context.requestedAsinPattern.test(href);
          }
        );

        if (detailLink) {
          return PageStatus.createFailure(
            "url_search_required",
            "Sakura Checker requires opening the product detail page for this itemsearch result.",
            false
          );
        }

        return null;
      }

      const sakuraPercentText = Visibility.normalizeText(
        (
          matchingCandidate.querySelector(
            ".item-info .item-sakura .is-size-7, .item-sakura .is-size-7"
          ) || {}
        ).textContent || ""
      );
      const levelText = Visibility.normalizeText(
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

    // --- Strategy 2: Legacy /5 visual card (.item-review-wrap / .item-info) ---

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

      Array.from(reviewWrap.querySelectorAll(".item-review-after, .item-review-level")).forEach(
        (section) => {
          if (
            cards.some((card) => card === section || card.contains(section)) ||
            !isOwnedByReviewWrap(section)
          ) {
            return;
          }

          let container = section;
          let parent = section.parentElement || section.parentNode;
          while (parent && parent !== reviewWrap) {
            if (
              cards.some((card) => parent.contains(card)) ||
              (typeof parent.querySelector === "function" &&
                (parent.querySelector(".item-image") ||
                  parent.querySelectorAll(".item-review-after").length > 1 ||
                  parent.querySelectorAll(".item-review-level").length > 1))
            ) {
              break;
            }
            container = parent;
            parent = parent.parentElement || parent.parentNode;
          }

          if (
            !seen.has(container) &&
            !cards.some((card) => card === container || card.contains(container))
          ) {
            seen.add(container);
            cards.push(container);
          }
        }
      );

      return cards;
    }

    function getVisibleWrapItemInfos(context, reviewWrap) {
      const itemInfos = getWrapItemInfos(reviewWrap);
      if (!itemInfos.length) {
        return null;
      }

      let detectedHiddenItem = false;
      const visibleItemInfos = itemInfos.filter((itemInfo) => {
        if (Visibility.isSubtreeHidden(context, itemInfo)) {
          detectedHiddenItem = true;
          return false;
        }

        return true;
      });

      return detectedHiddenItem ? visibleItemInfos : null;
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

    function hasLegacyScoreSignals(context, itemInfo) {
      return Boolean(
        itemInfo &&
        (getRatingImages(context, itemInfo.querySelectorAll("p.item-rating")).length ||
          itemInfo.querySelector(".item-rv-score"))
      );
    }

    function hasVisibleRequestedLegacyCard(context) {
      if (!context.requestedAsinPattern) {
        return false;
      }

      return Array.from(context.root.querySelectorAll(".item-review-wrap")).some((reviewWrap) => {
        if (!reviewWrapMatchesRequestedAsin(context, reviewWrap)) {
          return false;
        }

        return getWrapItemInfos(reviewWrap).some(
          (itemInfo) =>
            !Visibility.isSubtreeHidden(context, itemInfo) &&
            hasLegacyScoreSignals(context, itemInfo)
        );
      });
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

    function hasPendingRequestedLegacyCard(context) {
      if (!context.requestedAsinPattern) {
        return false;
      }

      return Array.from(context.root.querySelectorAll(".item-review-wrap")).some((reviewWrap) => {
        if (!reviewWrapMatchesRequestedAsin(context, reviewWrap)) {
          return false;
        }

        return (
          Boolean(reviewWrap.querySelector(".loader, .loading")) ||
          !reviewWrap.querySelector(".item-info")
        );
      });
    }

    function getLegacyCandidateData(context, itemInfo) {
      const reviewCountText = Visibility.normalizeText(
        (itemInfo.querySelector(".item-num .boldtxt") || {}).textContent || ""
      );
      const reviewCount = Number(reviewCountText.replace(/[^\d]/g, "")) || 0;
      const ratingNodes = itemInfo.querySelectorAll("p.item-rating");
      const images = getRatingImages(context, ratingNodes);
      if (!images.length) {
        return null;
      }

      const verdictRoot = itemInfo.querySelector(".item-review-level");
      const verdictImageNode = verdictRoot
        ? Array.from(
            verdictRoot.querySelectorAll(".item-rv-lv img, .item-rv-lv-image img, img")
          ).find(
            (image) =>
              !isPlaceholderRatingImage(context, image) &&
              !Visibility.isSubtreeHidden(context, image, verdictRoot)
          )
        : null;
      const verdictImage = getImagePayload(context, verdictImageNode);
      const verdictLines = Visibility.extractVisibleLines(
        context,
        verdictRoot && verdictRoot.querySelector(".item-rv-score"),
        { checkRootVisibility: false }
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
      if (Visibility.normalizeText(itemInfo.textContent).includes("/5")) {
        score += 5;
      }

      return {
        tieBreaker: reviewCount,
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
        if (!itemInfo || itemInfo.querySelector(".loader, .loading")) {
          return false;
        }

        const verdictLines = Visibility.extractVisibleLines(
          context,
          itemInfo.querySelector(".item-review-level .item-rv-score, .item-rv-score"),
          { checkRootVisibility: false }
        );
        if (!verdictLines.length) {
          return false;
        }

        const ratingNodes = itemInfo.querySelectorAll("p.item-rating");
        if (getRatingImages(context, ratingNodes).length) {
          return false;
        }

        const ratingText = Visibility.normalizeText(
          Array.from(ratingNodes, (ratingNode) => ratingNode.textContent || "").join(" ")
        );

        return !ratingText.includes("/5");
      });
    }

    function collectLegacyCandidates(context, allowAmbiguousMatches) {
      const candidates = Array.from(
        context.root.querySelectorAll(".item-review-wrap .item-info, .item-info")
      );
      let scopedCandidates = candidates.filter(
        (itemInfo) => !Visibility.isSubtreeHidden(context, itemInfo)
      );

      if (context.requestedAsin) {
        const matchingWraps = Array.from(
          context.root.querySelectorAll(".item-review-wrap")
        ).filter((reviewWrap) => reviewWrapMatchesRequestedAsin(context, reviewWrap));

        const exactCandidates = matchingWraps.flatMap((reviewWrap) =>
          getWrapItemInfos(reviewWrap).filter(
            (itemInfo) =>
              !Visibility.isSubtreeHidden(context, itemInfo) &&
              hasExactRequestedAsinMatch(context, itemInfo)
          )
        );

        if (exactCandidates.length) {
          scopedCandidates = exactCandidates;
        } else {
          const ambiguousWrapCandidates = matchingWraps.flatMap((reviewWrap) =>
            getWrapItemInfos(reviewWrap)
          );
          const visibleWrapCandidates = matchingWraps.flatMap(
            (reviewWrap) => getVisibleWrapItemInfos(context, reviewWrap) || []
          );
          const singleCardWrapCandidates = matchingWraps.flatMap((reviewWrap) => {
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

    function extractLegacyScore(context, options = {}) {
      const allowAmbiguousMatches = Boolean(options.allowAmbiguousMatches);
      const { candidates, scopedCandidates } = collectLegacyCandidates(
        context,
        allowAmbiguousMatches
      );
      const bestCandidate = pickHighestScored(
        scopedCandidates
          .map((itemInfo) => getLegacyCandidateData(context, itemInfo))
          .filter(Boolean)
      );

      if (!bestCandidate) {
        if (findUnavailableLegacyCandidate(context, scopedCandidates)) {
          return PageStatus.createFailure(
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
          return PageStatus.createFailure(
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

    // --- Strategy 3: Modern % summary (.sakura-alert / .sakura-num) ---

    function extractModernScore(context) {
      const alertRoots = Array.from(context.root.querySelectorAll(".sakura-alert")).filter(
        (alertRoot) => !Visibility.isSubtreeHidden(context, alertRoot)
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
            !isPlaceholderRatingImage(context, image) &&
            !Visibility.isSubtreeHidden(context, image, scoreRoot)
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
        ).find((image) => !Visibility.isSubtreeHidden(context, image, verdictScope));
        const verdictMsgNode = Array.from(verdictScope.querySelectorAll(".sakura-msg")).find(
          (node) => !Visibility.isSubtreeHidden(context, node, verdictScope)
        );
        const verdictImage = getImagePayload(context, verdictImageNode);
        const verdictLine = Visibility.normalizeText((verdictMsgNode || {}).textContent || "");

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

    // --- Strategy 4: Structural fallbacks (class-name resilient) ---

    function getValidatedDataImages(context, container) {
      const rawImages = Array.from(container.querySelectorAll("img")).filter(
        (image) =>
          !isPlaceholderRatingImage(context, image) &&
          !Visibility.isSubtreeHidden(context, image, container)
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
        const textLength = Visibility.normalizeText(current.textContent || "").length;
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

          return {
            rejected: false,
            matchesRequestedAsin: siblingCount === 1 && wrapperAsins.size === 1,
          };
        }

        wrapper = wrapper.parentElement || wrapper.parentNode;
        steps += 1;
      }

      return { rejected: false, matchesRequestedAsin: false };
    }

    function extractStructuralVerdict(context, card, ratingElement, imagePattern, textPattern) {
      const verdictImageNode = Array.from(card.querySelectorAll("img")).find((image) => {
        if (ratingElement.contains(image) || Visibility.isSubtreeHidden(context, image, card)) {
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
            Visibility.isSubtreeHidden(context, node, card)
          ) {
            return false;
          }

          const hasNestedMatchingChild = Array.from(node.querySelectorAll("p, span, div")).some(
            (child) =>
              !Visibility.isSubtreeHidden(context, child, card) &&
              textPattern.test(Visibility.normalizeText(Visibility.extractVisibleText(context, child)))
          );
          if (hasNestedMatchingChild) {
            return false;
          }

          const text = Visibility.normalizeText(Visibility.extractVisibleText(context, node));
          return text.length > 0 && text.length <= 50 && textPattern.test(text);
        });

        if (textNode) {
          verdictLines = Visibility.extractVisibleLines(context, textNode);
          break;
        }
      }

      return createVerdict(verdictImage, verdictLines);
    }

    function filterLeafElements(elements) {
      return elements.filter(
        (candidate) =>
          !elements.some((other) => other !== candidate && candidate.contains(other))
      );
    }

    function hasFivePointSlashText(text) {
      return (
        text.length > 0 &&
        text.length <= 80 &&
        /(?:^|[\s\d])[\/／]\s*[5５](?:\s|$|※|点|[^\d/／])/.test(text)
      );
    }

    function extractStructuralFivePointScore(context, options = {}) {
      const requireAsinMatch = Boolean(options.requireAsinMatch);
      const bodyRoot = context.root.body || context.root;
      if (!bodyRoot || typeof bodyRoot.querySelectorAll !== "function") {
        return null;
      }

      const ratingElements = filterLeafElements(
        Array.from(bodyRoot.querySelectorAll("p, div, span, li, section, article")).filter(
          (element) => {
            if (Visibility.isSubtreeHidden(context, element)) {
              return false;
            }

            const text = Visibility.normalizeText(Visibility.extractVisibleText(context, element));
            if (!hasFivePointSlashText(text)) {
              return false;
            }

            const dataImages = getValidatedDataImages(context, element);
            return Boolean(dataImages && dataImages.length >= 1 && dataImages.length <= 6);
          }
        )
      );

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
          const cardText = Visibility.normalizeText(Visibility.extractVisibleText(context, card));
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

      const best = pickHighestScored(scoredCandidates);
      if (!best) {
        return null;
      }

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

      const alt = Visibility.normalizeText(image.getAttribute("alt") || image.alt || "");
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

      const leafAlerts = filterLeafElements(
        Array.from(bodyRoot.querySelectorAll("p, div, span, section")).filter((element) => {
          if (Visibility.isSubtreeHidden(context, element)) {
            return false;
          }

          const text = Visibility.normalizeText(Visibility.extractVisibleText(context, element));
          if (!text.includes("サクラ度は") || text.length > 80) {
            return false;
          }

          const dataImages = getValidatedDataImages(context, element);
          return Boolean(dataImages && dataImages.length >= 1 && dataImages.length <= 4);
        })
      );

      const scoredCandidates = [];

      for (const alertElement of leafAlerts) {
        const dataImages = getValidatedDataImages(context, alertElement);
        if (!dataImages || !dataImages.length) {
          continue;
        }

        const visibleAlertText = Visibility.normalizeText(
          Visibility.extractVisibleText(context, alertElement)
        );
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

      const best = pickHighestScored(scoredCandidates);
      if (!best) {
        return null;
      }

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

    return {
      extractItemSearchScore,
      extractLegacyScore,
      hasVisibleRequestedLegacyCard,
      hasPendingVisibleRequestedLegacyCard,
      extractModernScore,
      extractStructuralFivePointScore,
      extractStructuralPercentScore,
      extractStructuralScore,
    };
  }
);
