const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Window } = require("happy-dom");

const fixtures = require("./fixtures.js");
const renderedParser = require("../background/rendered-score-parser.js");

function parseDocument(html, url = "https://sakura-checker.jp/search/B08N5WRWNW/") {
  const window = new Window({
    url,
    settings: {
      disableJavaScriptEvaluation: true,
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      disableIframePageLoading: true,
    },
  });
  window.document.write(html);
  window.document.close();
  return window.document;
}

function parseLegacyImageCard(scoreSrc, verdictSrc = "/images/rv_level03.png") {
  return parseDocument(`
    <div class="item-review-wrap">
      <div class="item-info">
        <div class="item-review-box">
          <div class="item-review-after">
            <p class="item-rating"><span><img src="${scoreSrc}" alt="score"></span>/5</p>
          </div>
          <div class="item-review-level">
            <p class="item-rv-lv"><img src="${verdictSrc}" alt="verdict"></p>
            <p class="item-rv-score">Amazonと同等のスコア</p>
          </div>
        </div>
      </div>
    </div>
  `);
}

test("extractRenderedScore rejects an external rendered-card score image", () => {
  const document = parseLegacyImageCard("https://tracker.invalid/pixel.png");
  const result = renderedParser.extractRenderedScore(document);

  assert.equal(result.ok, false);
  assert.equal(result.score, undefined);
});

test("extractRenderedScore filters unsafe image URLs and normalizes supported Sakura URLs", () => {
  const rejectedUrls = [
    "//tracker.invalid/pixel.png",
    "http://sakura-checker.jp/images/score.png",
    "javascript:alert(1)",
    "blob:https://sakura-checker.jp/image-id",
    "chrome-extension://unsafe/image.png",
    "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
    "data:image/svg+xml,%3Csvg%3E",
    "data:text/html,%3Csvg%3E",
    "http://[invalid",
    "",
  ];

  for (const rejectedUrl of rejectedUrls) {
    const result = renderedParser.extractRenderedScore(parseLegacyImageCard(rejectedUrl));
    assert.equal(result.ok, false, rejectedUrl || "empty URL");
  }

  const acceptedUrls = [
    ["data:image/png;base64,AAAA", "data:image/png;base64,AAAA"],
    ["/images/score.png", "https://sakura-checker.jp/images/score.png"],
    ["//sakura-checker.jp/images/score.png", "https://sakura-checker.jp/images/score.png"],
    ["https://sakura-checker.jp/images/score.png", "https://sakura-checker.jp/images/score.png"],
  ];

  for (const [sourceUrl, expectedUrl] of acceptedUrls) {
    const result = renderedParser.extractRenderedScore(parseLegacyImageCard(sourceUrl));
    assert.equal(result.ok, true, sourceUrl);
    assert.equal(result.score.images[0].src, expectedUrl);
    assert.equal(result.verdict.image.src, "https://sakura-checker.jp/images/rv_level03.png");
  }
});

test("extractRenderedScore keeps a legacy /5 score retryable when any score image is unsafe", () => {
  const document = parseDocument(`
    <div class="item-review-wrap">
      <div class="item-info">
        <div class="item-review-box">
          <div class="item-review-after">
            <p class="item-rating"><span>
              <img src="data:image/png;base64,SAFE-1" alt="safe-1">
              <img src="https://tracker.invalid/pixel.png" alt="unsafe">
              <img src="data:image/png;base64,SAFE-2" alt="safe-2">
            </span>/5</p>
          </div>
          <div class="item-review-level">
            <p class="item-rv-score">Amazonと同等のスコア</p>
          </div>
        </div>
      </div>
    </div>
  `);
  const result = renderedParser.extractRenderedScore(document);

  assert.equal(result.ok, false);
  assert.equal(result.code, "not_ready");
  assert.equal(result.retryable, true);
});

test("extractRenderedScore omits an unsafe verdict image while preserving safe score content", () => {
  const result = renderedParser.extractRenderedScore(
    parseLegacyImageCard("data:image/png;base64,AAAA", "https://tracker.invalid/verdict.png")
  );

  assert.equal(result.ok, true);
  assert.deepEqual(result.score.images, [
    { src: "data:image/png;base64,AAAA", alt: "score" },
  ]);
  assert.deepEqual(result.verdict, {
    kind: "text-verdict",
    lines: ["Amazonと同等のスコア"],
  });
});

test("extractRenderedScore keeps the page-provided png when src is already decoded", () => {
  const existingPng =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAABGdBTUEAALGPC/xhBQAAACBjSFJNAAB6JgAAgIQAAPoAAACA6AAAdTAAAOpgAAA6mAAAF3CculE8AAAAMElEQVR42mP8z8BQz0AEYBxVSFNGAEY9U4YBRj1ThgFGPVNGgFHPlGGATgMAuRQWhGiG9R8AAAAASUVORK5CYII=";
  const document = parseDocument(`
    <!DOCTYPE html>
    <html lang="ja">
      <body>
        <div class="item-info">
          <p class="item-rating"><span><img src="${existingPng}" alt="page-score" hdu6azd_gwjze8="invalid" onload="var _s=this.getAttribute('hdU6azd_GWjZE8');var _n=75;var _m=73;"></span>/5</p>
        </div>
      </body>
    </html>
  `);
  const result = renderedParser.extractRenderedScore(document);

  assert.equal(result.ok, true);
  assert.equal(result.score.images[0].src, existingPng);
});

test("extractRenderedScore does not treat a spacer gif as a score image", () => {
  const document = parseDocument(`
    <!DOCTYPE html>
    <html lang="ja">
      <body>
        <div class="item-info">
          <p class="item-rating"><span><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="missing"></span>/5</p>
        </div>
      </body>
    </html>
  `);
  const result = renderedParser.extractRenderedScore(document);

  assert.equal(result.ok, false);
  assert.equal(result.score, undefined);
});

test("extractRenderedScore reads the visible /5 card instead of the sakura percent", () => {
  const expected = {
    B07TQ86781: {
      lines: ["Amazonと", "同等のスコア"],
      verdictImage: "https://sakura-checker.jp/images/rv_level01.png",
      imageCount: 4,
    },
    B095JGJCC7: {
      lines: ["Amazonと", "同等のスコア"],
      verdictImage: "https://sakura-checker.jp/images/rv_level01.png",
      imageCount: 5,
    },
    B0BZH6RDDW: {
      lines: ["Amazonより", "かなり低いスコア"],
      verdictImage: "https://sakura-checker.jp/images/rv_level04.png",
      imageCount: 4,
    },
  };

  for (const asin of Object.keys(expected)) {
    const html = fs.readFileSync(
      path.join(__dirname, "fixtures", `rendered-${asin}.html`),
      "utf8"
    );
    const document = parseDocument(html, `https://sakura-checker.jp/search/${asin}/`);
    const visibleCard = Array.from(document.querySelectorAll(".item-info")).find(
      (card) => !card.classList.contains("decoy-card")
    );
    const visibleSrcs = Array.from(visibleCard.querySelectorAll("p.item-rating img"))
      .map((image) => image.getAttribute("src"))
      .filter(Boolean);
    const result = renderedParser.extractRenderedScore(document, asin);

    assert.equal(result.ok, true, asin);
    assert.equal(result.score.suffix, "/5", asin);
    assert.equal(result.score.images.length, expected[asin].imageCount, asin);
    assert.deepEqual(
      result.score.images.map((image) => image.src),
      visibleSrcs,
      asin
    );
    assert.equal(result.score.images.some((image) => image.alt === "decoy-digit"), false, asin);
    assert.equal(result.score.images.some((image) => image.alt === "percent"), false, asin);
    assert.deepEqual(result.verdict.lines, expected[asin].lines, asin);
    assert.equal(result.verdict.image.src, expected[asin].verdictImage, asin);
  }
});

test("extractRenderedScore reads the legacy /5 product card with verdict", () => {
  const document = parseDocument(fixtures.realisticPageHtml);
  const result = renderedParser.extractRenderedScore(document);

  assert.equal(result.ok, true);
  assert.equal(result.score.suffix, "/5");
  assert.equal(result.score.images.length, 2);
  assert.ok(result.verdict);
  assert.equal(result.verdict.image.src, "https://sakura-checker.jp/images/rv_level03.png");
});

test("extractRenderedScore reads the itemsearch row for the requested ASIN", () => {
  const document = parseDocument(
    fixtures.itemSearchResultHtml,
    "https://sakura-checker.jp/itemsearch/?word=QjA5MUJHTUtZUw=="
  );
  const result = renderedParser.extractRenderedScore(document, "B091BGMKYS");

  assert.equal(result.ok, true);
  assert.equal(result.score.kind, "text");
  assert.equal(result.score.value, "1.93");
  assert.equal(result.score.suffix, "/5");
  assert.deepEqual(result.verdict.lines, ["危険", "サクラ度 90%"]);
});

test("extractRenderedScore reports when itemsearch asks for an Amazon product URL", () => {
  const document = parseDocument(
    fixtures.itemSearchNoResultsHtml,
    "https://sakura-checker.jp/itemsearch/?word=QjBCSkRZNkQxVw=="
  );
  const result = renderedParser.extractRenderedScore(document, "B0BJDY6D1W");

  assert.equal(result.ok, false);
  assert.equal(result.code, "url_search_required");
  assert.equal(result.retryable, false);
});

test("extractRenderedScore falls back to the product detail page when itemsearch only exposes a detail link", () => {
  const document = parseDocument(
    fixtures.itemSearchDetailLinkOnlyHtml,
    "https://sakura-checker.jp/itemsearch/?word=QjBENVJKNUJEWA=="
  );
  const result = renderedParser.extractRenderedScore(document, "B0D5RJ5BDX");

  assert.equal(result.ok, false);
  assert.equal(result.code, "url_search_required");
  assert.equal(result.retryable, false);
});

test("extractRenderedScore prefers the richest rendered product card", () => {
  const document = parseDocument(fixtures.comparisonHeavyProductHtml);
  const result = renderedParser.extractRenderedScore(document);

  assert.equal(result.ok, true);
  assert.equal(result.score.suffix, "/5");
  assert.deepEqual(
    result.score.images.map((image) => image.alt),
    ["score", "other", "plus"]
  );
  assert.ok(result.verdict);
  assert.equal(result.verdict.image.src, "https://sakura-checker.jp/images/rv_level01.png");
});

test("extractRenderedScore filters legacy cards by the requested ASIN", () => {
  const document = parseDocument(fixtures.targetedRenderedProductHtml);
  const result = renderedParser.extractRenderedScore(document, "B0TARGET42");

  assert.equal(result.ok, true);
  assert.equal(result.score.suffix, "/5");
  assert.deepEqual(
    result.score.images.map((image) => image.alt),
    ["target-digit"]
  );
  assert.ok(result.verdict);
  assert.equal(result.verdict.image.src, "https://sakura-checker.jp/images/rv_level03.png");
});

test("extractRenderedScore does not treat sibling cards as ASIN matches via the wrapper link", () => {
  const document = parseDocument(fixtures.wrapperScopedLegacyHtml);
  const result = renderedParser.extractRenderedScore(document, "B0TARGET42");

  assert.equal(result.ok, true);
  assert.equal(result.score.suffix, "/5");
  assert.deepEqual(
    result.score.images.map((image) => image.alt),
    ["target-only"]
  );
  assert.ok(result.verdict);
  assert.equal(result.verdict.image.src, "https://sakura-checker.jp/images/rv_level03.png");
});

test("extractRenderedScore preserves the best legacy card when wrapper-scoped siblings are ambiguous and no modern summary exists", () => {
  const document = parseDocument(fixtures.sameWrapReviewCountTiebreakHtml);
  const result = renderedParser.extractRenderedScore(document, "B095JGJCC7");

  assert.equal(result.ok, true);
  assert.equal(result.score.suffix, "/5");
  assert.deepEqual(
    result.score.images.map((image) => image.alt),
    ["distinct-large", "separator", "distinct-wide", "distinct-medium", "distinct-tail"]
  );
  assert.ok(result.verdict);
  assert.equal(result.verdict.image.src, "https://sakura-checker.jp/images/rv_level01.png");
});

test("extractRenderedScore uses the visible card when hidden comparison cards share the requested wrapper", () => {
  const hiddenComparisonImage = fixtures.sampleImageTag.replace(
    'alt="score"',
    'alt="hidden-score"'
  );
  const visibleTargetImage = fixtures.sampleImageTag.replace(
    'alt="score"',
    'alt="visible-target"'
  );
  const document = parseDocument(`
    <!DOCTYPE html>
    <html lang="ja">
      <body>
        <div class="item-review-wrap">
          <div class="item-image">
            <a href="https://www.amazon.co.jp/dp/B0TARGET42/?tag=sakurachecker-22"></a>
          </div>
          <div class="item-info hidden-comparison" style="display: none;">
            <div class="item-review-box">
              <div class="item-review-after">
                <p class="item-rating"><span>${hiddenComparisonImage}</span>/5</p>
              </div>
              <div class="item-review-level">
                <p class="item-rv-lv"><img src="/images/rv_level04.png" alt="hidden verdict"></p>
                <p class="item-rv-score">Hidden comparison score</p>
              </div>
            </div>
          </div>
          <div class="item-info visible-target">
            <div class="item-review-box">
              <div class="item-review-after">
                <p class="item-rating"><span>${visibleTargetImage}</span>/5</p>
              </div>
              <div class="item-review-level">
                <p class="item-rv-lv"><img src="/images/rv_level01.png" alt="visible verdict"></p>
                <p class="item-rv-score">Visible target score</p>
              </div>
            </div>
          </div>
        </div>
      </body>
    </html>
  `);
  const result = renderedParser.extractRenderedScore(document, "B0TARGET42");

  assert.equal(result.ok, true);
  assert.equal(result.score.suffix, "/5");
  assert.deepEqual(
    result.score.images.map((image) => image.alt),
    ["visible-target"]
  );
  assert.equal(result.verdict.image.src, "https://sakura-checker.jp/images/rv_level01.png");
});

test("extractRenderedScore waits for hidden requested legacy cards before using a modern summary", () => {
  const hiddenTargetImage = fixtures.sampleImageTag.replace(
    'alt="score"',
    'alt="hidden-target"'
  );
  const hiddenComparisonImage = fixtures.sampleImageTag.replace(
    'alt="score"',
    'alt="hidden-comparison"'
  );
  const document = parseDocument(`
    <!DOCTYPE html>
    <html lang="ja">
      <body>
        <div class="item-review-wrap">
          <div class="item-image">
            <a href="https://www.amazon.co.jp/dp/B0TARGET42/?tag=sakurachecker-22"></a>
          </div>
          <div class="item-info hidden-target" style="display: none;">
            <div class="item-review-box">
              <div class="item-review-after">
                <p class="item-rating"><span>${hiddenTargetImage}</span>/5</p>
              </div>
              <div class="item-review-level">
                <p class="item-rv-score">Hidden target score</p>
              </div>
            </div>
          </div>
          <div class="item-info hidden-comparison" style="display: none;">
            <div class="item-review-box">
              <div class="item-review-after">
                <p class="item-rating"><span>${hiddenComparisonImage}</span>/5</p>
              </div>
              <div class="item-review-level">
                <p class="item-rv-score">Hidden comparison score</p>
              </div>
            </div>
          </div>
        </div>
        <div class="sakuraBlock">
          ${fixtures.modernSakuraAlertMarkup}
          ${fixtures.modernSakuraRatingMarkup}
        </div>
      </body>
    </html>
  `);
  const result = renderedParser.extractRenderedScore(document, "B0TARGET42");

  assert.equal(result.ok, false);
  assert.equal(result.code, "not_ready");
  assert.equal(result.retryable, true);
});

test("extractRenderedScore waits when the only requested legacy card is hidden", () => {
  const hiddenTargetImage = fixtures.sampleImageTag.replace(
    'alt="score"',
    'alt="hidden-target"'
  );
  const document = parseDocument(`
    <!DOCTYPE html>
    <html lang="ja">
      <body>
        <div class="item-review-wrap">
          <div class="item-image">
            <a href="https://www.amazon.co.jp/dp/B0TARGET42/?tag=sakurachecker-22"></a>
          </div>
          <div class="item-info hidden-target" style="display: none;">
            <div class="item-review-box">
              <div class="item-review-after">
                <p class="item-rating"><span>${hiddenTargetImage}</span>/5</p>
              </div>
              <div class="item-review-level">
                <p class="item-rv-score">Hidden target score</p>
              </div>
            </div>
          </div>
        </div>
        <div class="sakuraBlock">
          ${fixtures.modernSakuraAlertMarkup}
          ${fixtures.modernSakuraRatingMarkup}
        </div>
      </body>
    </html>
  `);
  const result = renderedParser.extractRenderedScore(document, "B0TARGET42");

  assert.equal(result.ok, false);
  assert.equal(result.code, "not_ready");
  assert.equal(result.retryable, true);
});

test("extractRenderedScore falls back to the modern summary when wrapper-scoped legacy siblings are ambiguous", () => {
  const document = parseDocument(fixtures.ambiguousWrapperWithModernHtml);
  const result = renderedParser.extractRenderedScore(document, "B095JGJCC7");

  assert.equal(result.ok, true);
  assert.equal(result.score.suffix, "%");
  assert.equal(result.score.images.length, 1);
  assert.ok(result.verdict);
  assert.equal(result.verdict.image.src, "https://sakura-checker.jp/images/sakura_lv00.png");
});

test("extractRenderedScore waits when only unrelated legacy cards are rendered for the requested ASIN", () => {
  const document = parseDocument(fixtures.targetedRenderedLoadingHtml);
  const result = renderedParser.extractRenderedScore(document, "B0TARGET42");

  assert.equal(result.ok, false);
  assert.equal(result.code, "not_ready");
  assert.equal(result.retryable, true);
});

test("extractRenderedScore keeps retrying when a target card has a loader and only a loading verdict", () => {
  const document = parseDocument(fixtures.targetedRenderedLoadingWithVerdictHtml);
  const result = renderedParser.extractRenderedScore(document, "B0TARGET42");

  assert.equal(result.ok, false);
  assert.equal(result.code, "not_ready");
  assert.equal(result.retryable, true);
});

test("extractRenderedScore reports not_available for a rendered product card without any score", () => {
  const document = parseDocument(fixtures.targetedUnavailableProductHtml);
  const result = renderedParser.extractRenderedScore(document, "B0CPS3DZ3H");

  assert.equal(result.ok, false);
  assert.equal(result.code, "not_available");
  assert.equal(result.retryable, false);
});

test("extractRenderedScore propagates not_available from ambiguous wrapper-scoped matches", () => {
  const document = parseDocument(fixtures.wrapperScopedUnavailableLegacyHtml);
  const result = renderedParser.extractRenderedScore(document, "B0TARGET42");

  assert.equal(result.ok, false);
  assert.equal(result.code, "not_available");
  assert.equal(result.retryable, false);
});

test("extractRenderedScore does not let a sibling loader hide an exact unavailable target card", () => {
  const document = parseDocument(fixtures.wrapperScopedExactUnavailableWithSiblingLoaderHtml);
  const result = renderedParser.extractRenderedScore(document, "B0TARGET42");

  assert.equal(result.ok, false);
  assert.equal(result.code, "not_available");
  assert.equal(result.retryable, false);
});

test("extractRenderedScore prefers the modern summary over a pending legacy card", () => {
  const document = parseDocument(fixtures.targetedRenderedLoadingWithModernHtml);
  const result = renderedParser.extractRenderedScore(document, "B0TARGET42");

  assert.equal(result.ok, true);
  assert.equal(result.score.suffix, "%");
  assert.equal(result.score.images.length, 1);
  assert.ok(result.verdict);
  assert.equal(result.verdict.image.src, "https://sakura-checker.jp/images/sakura_lv00.png");
});

test("extractRenderedScore keeps a modern multi-image score retryable when any score image is unsafe", () => {
  const document = parseDocument(`
    <div class="sakuraBlock">
      <p class="sakura-alert">
        サクラ度は
        <span class="sakura-num">
          <img src="data:image/png;base64,SAFE-1" alt="safe-1">
          <img src="https://tracker.invalid/pixel.png" alt="unsafe">
          <img src="data:image/png;base64,SAFE-2" alt="safe-2">
        </span>
      </p>
    </div>
  `);
  const result = renderedParser.extractRenderedScore(document);

  assert.equal(result.ok, false);
  assert.equal(result.code, "not_ready");
  assert.equal(result.retryable, true);
});

test("extractRenderedScore falls back to the rendered modern summary when needed", () => {
  const document = parseDocument(fixtures.fixedRenderedModernHtml);
  const result = renderedParser.extractRenderedScore(document);

  assert.equal(result.ok, true);
  assert.equal(result.score.suffix, "%");
  assert.equal(result.score.images.length, 1);
  assert.ok(result.verdict);
  assert.equal(result.verdict.image.src, "https://sakura-checker.jp/images/sakura_lv00.png");
});

test("extractRenderedScore can use the modern summary even when unrelated legacy cards exist", () => {
  const document = parseDocument(
    fixtures.fixedRenderedModernWithUnrelatedLegacyHtml,
    "https://sakura-checker.jp/search/B0MODERN42/"
  );
  const result = renderedParser.extractRenderedScore(document, "B0MODERN42");

  assert.equal(result.ok, true);
  assert.equal(result.score.suffix, "%");
  assert.equal(result.score.images.length, 1);
  assert.ok(result.verdict);
  assert.equal(result.verdict.image.src, "https://sakura-checker.jp/images/sakura_lv00.png");
});

test("extractRenderedScore reports blocked for the service-unavailable response", () => {
  const document = parseDocument(
    fixtures.serviceUnavailableHtml,
    "https://sakura-checker.jp/search/B095JGJCC7/"
  );
  const result = renderedParser.extractRenderedScore(document, "B095JGJCC7");

  assert.equal(result.ok, false);
  assert.equal(result.code, "blocked");
  assert.equal(result.retryable, false);
});

test("extractRenderedScore keeps a score when block words are ordinary text or script content", () => {
  const html = fixtures.itemSearchResultHtml.replace(
    "</body>",
    `<p>forbidden captcha しばらく待ってから確認してください。</p>
     <script>The request is blocked.</script>
     </body>`
  );
  const document = parseDocument(
    html,
    "https://sakura-checker.jp/itemsearch/?word=QjA5MUJHTUtZUw=="
  );
  const result = renderedParser.extractRenderedScore(document, "B091BGMKYS");

  assert.equal(result.ok, true);
  assert.equal(result.score.kind, "text");
  assert.equal(result.score.value, "1.93");
  assert.equal(result.score.suffix, "/5");
});

test("extractRenderedScore reports blocked for rate-limit or captcha pages", () => {
  const document = parseDocument(
    fixtures.renderedBlockedHtml,
    "https://sakura-checker.jp/error/accessdenied/"
  );
  const result = renderedParser.extractRenderedScore(document, "B08N5WRWNW");

  assert.equal(result.ok, false);
  assert.equal(result.code, "blocked");
  assert.equal(result.retryable, false);
});

test("extractRenderedScore reports not_ready while the rendered card is still loading", () => {
  const document = parseDocument(fixtures.renderedLoadingHtml);
  const result = renderedParser.extractRenderedScore(document);

  assert.equal(result.ok, false);
  assert.equal(result.code, "not_ready");
  assert.equal(result.retryable, true);
});

test("extractRenderedScore uses a visible /5 card wrapped in display:contents among hidden decoys", () => {
  const decoyImage = fixtures.sampleImageTag.replace('alt="score"', 'alt="decoy-digit"');
  const visibleImage1 = fixtures.sampleImageTag.replace('alt="score"', 'alt="digit-3"');
  const visibleImage2 = fixtures.sampleImageTag.replace('alt="score"', 'alt="digit-9"');
  const document = parseDocument(
    `
      <!DOCTYPE html>
      <html lang="ja">
        <head>
          <style>
            .decoyCardA { display: none; }
            .decoyWrapB { display: none; }
            @media (max-width: 768px) {
              .visibleCard { display: none; }
            }
          </style>
        </head>
        <body>
          <div class="item-review-wrap">
            <div class="item-image">
              <a href="https://www.amazon.co.jp/dp/B0FPB67QBV?tag=sakurachecker-22"></a>
            </div>
            <div class="item-info decoyCardA">
              <div class="item-review-box">
                <div class="item-review-after">
                  <p class="item-rating"><span>${decoyImage}${decoyImage}${decoyImage}${decoyImage}</span>/5</p>
                </div>
                <div class="item-review-level">
                  <p class="item-rv-lv"><img src="/images/rv_level01.png" alt="decoy"></p>
                  <p class="item-rv-score">Amazonと<br>同等のスコア</p>
                </div>
              </div>
            </div>
            <div class="decoyWrapB">
              <div class="item-info">
                <div class="item-review-box">
                  <div class="item-review-after">
                    <p class="item-rating"><span>${decoyImage}</span>/5</p>
                  </div>
                  <div class="item-review-level">
                    <p class="item-rv-lv"><img src="/images/rv_level04.png" alt="decoy wrap"></p>
                    <p class="item-rv-score">Amazonより<br>かなり低いスコア</p>
                  </div>
                </div>
              </div>
            </div>
            <div style="display:contents">
              <div class="item-info visibleCard" data-nosnippet="">
                <div class="item-review-box">
                  <div class="item-review-after">
                    <p class="item-rating"><span>${visibleImage1}${visibleImage2}<img src="data:image/png;base64,HIDDEN" alt="hidden-digit" style="display:none"><img alt="" style="display:none"></span>/5</p>
                  </div>
                  <div class="item-review-level">
                    <p class="item-rv-lv"><img src="/images/rv_level02.png" alt=""></p>
                    <p class="item-rv-score">Amazonより<br>少し低いスコア</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </body>
      </html>
    `,
    "https://sakura-checker.jp/search/B0FPB67QBV/"
  );

  const result = renderedParser.extractRenderedScore(document, "B0FPB67QBV");

  assert.equal(result.ok, true);
  assert.equal(result.score.kind, "visual-image");
  assert.equal(result.score.suffix, "/5");
  assert.deepEqual(
    result.score.images.map((image) => image.alt),
    ["digit-3", "digit-9"]
  );
  assert.equal(result.verdict.image.src, "https://sakura-checker.jp/images/rv_level02.png");
  assert.deepEqual(result.verdict.lines, ["Amazonより", "少し低いスコア"]);
});

test("extractRenderedScore waits when wrapped legacy cards are hidden by an ancestor", () => {
  const hiddenTargetImage = fixtures.sampleImageTag.replace('alt="score"', 'alt="hidden-target"');
  const document = parseDocument(`
    <!DOCTYPE html>
    <html lang="ja">
      <body>
        <div class="item-review-wrap">
          <div class="item-image">
            <a href="https://www.amazon.co.jp/dp/B0TARGET42/?tag=sakurachecker-22"></a>
          </div>
          <div style="display: none;">
            <div class="item-info">
              <div class="item-review-box">
                <div class="item-review-after">
                  <p class="item-rating"><span>${hiddenTargetImage}</span>/5</p>
                </div>
                <div class="item-review-level">
                  <p class="item-rv-score">Hidden wrapped score</p>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div class="sakuraBlock">
          ${fixtures.modernSakuraAlertMarkup}
          ${fixtures.modernSakuraRatingMarkup}
        </div>
      </body>
    </html>
  `);

  const result = renderedParser.extractRenderedScore(document, "B0TARGET42");

  assert.equal(result.ok, false);
  assert.equal(result.code, "not_ready");
  assert.equal(result.retryable, true);
});

test("extractRenderedScore selects the visible sakuraBlock and alert among hidden decoys", () => {
  const decoyPercent = '<img src="data:image/png;base64,DECOYPER" alt="decoy-per">';
  const visiblePercent = '<img src="data:image/png;base64,REALPER" alt="real-per">';
  const document = parseDocument(`
    <!DOCTYPE html>
    <html lang="ja">
      <head>
        <style>
          .decoyBlock { display: none; }
        </style>
      </head>
      <body>
        <div class="sakuraBlock decoyBlock">
          <p class="sakura-alert" style="display:none;"><span class="sakura-num"><span class="sakura-num-per"></span></span></p>
          <p class="sakura-alert">サクラ度は<span class="sakura-num">${decoyPercent}<span class="sakura-num-per">${fixtures.sampleImageTag}</span></span>です。</p>
          <span class="sakura-msg">囮の判定です！</span>
          <p class="image sakura-rating"><img src="/images/sakura_lv04.png" alt="危険"></p>
        </div>
        <div class="sakuraBlock">
          <p class="sakura-alert" style="display:none;"><span class="sakura-num"><span class="sakura-num-per"></span></span></p>
          <p class="sakura-alert">サクラ度は<span class="sakura-num">${visiblePercent}<span class="sakura-num-per">${fixtures.sampleImageTag}</span></span>です。</p>
          <span class="sakura-msg">安全な商品です！</span>
          <p class="image sakura-rating"><img src="/images/sakura_lv00.png" alt="安全"></p>
        </div>
      </body>
    </html>
  `);

  const result = renderedParser.extractRenderedScore(document);

  assert.equal(result.ok, true);
  assert.equal(result.score.suffix, "%");
  assert.deepEqual(
    result.score.images.map((image) => image.alt),
    ["real-per"]
  );
  assert.equal(result.verdict.image.src, "https://sakura-checker.jp/images/sakura_lv00.png");
  assert.deepEqual(result.verdict.lines, ["安全な商品です！"]);
});

test("extractRenderedScore ignores blocked markers in HTML comments and hidden elements without a score card", () => {
  const noShellDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <!-- The request is blocked. -->
        <div style="display:none">The request is blocked.</div>
        <noscript>The request is blocked.</noscript>
        <p>Unrelated content without a score.</p>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B095JGJCC7/"
  );
  const noShellResult = renderedParser.extractRenderedScore(noShellDoc, "B095JGJCC7");

  assert.equal(noShellResult.ok, false);
  assert.equal(noShellResult.code, "parse_error");

  const html = fixtures.realisticPageHtml.replace(
    "<body>",
    `<body>
      <!-- The request is blocked. -->
      <div style="display:none">The request is blocked.</div>
      <noscript>The request is blocked.</noscript>`
  );
  const document = parseDocument(html, "https://sakura-checker.jp/search/B095JGJCC7/");
  const result = renderedParser.extractRenderedScore(document, "B095JGJCC7");

  assert.equal(result.ok, true);
  assert.equal(result.score.suffix, "/5");
  assert.equal(result.score.images.length, 2);
});

test("extractRenderedScore reports blocked before returning not_ready on short blocked pages with hidden cards", () => {
  const document = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <p>The request is blocked.</p>
        <div class="item-review-wrap">
          <div class="item-image">
            <a href="https://www.amazon.co.jp/dp/B0TARGET42/"></a>
          </div>
          <div class="item-info" style="display:none">
            <div class="item-review-level">
              <p class="item-rv-score">Amazonと同等のスコア</p>
            </div>
          </div>
        </div>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0TARGET42/"
  );

  const result = renderedParser.extractRenderedScore(document, "B0TARGET42");
  assert.equal(result.ok, false);
  assert.equal(result.code, "blocked");
  assert.equal(result.retryable, false);
});

test("extractRenderedScore does not treat partial clip-path inset as hidden", () => {
  const partialImg = fixtures.sampleImageTag.replace('alt="score"', 'alt="partial-visible"');
  const fullClippedImg = fixtures.sampleImageTag.replace('alt="score"', 'alt="fully-clipped"');

  const inlineDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <div class="item-review-wrap">
          <div class="item-image">
            <a href="https://www.amazon.co.jp/dp/B0CLIP0001/"></a>
          </div>
          <div class="item-info" style="clip-path: inset(50% 0);">
            <p class="item-rating"><span>${fullClippedImg}</span>/5</p>
          </div>
          <div class="item-info" style="clip-path: inset(50% 0 0 0);">
            <p class="item-rating"><span>${partialImg}</span>/5</p>
          </div>
        </div>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0CLIP0001/"
  );

  const inlineResult = renderedParser.extractRenderedScore(inlineDoc, "B0CLIP0001");
  assert.equal(inlineResult.ok, true);
  assert.deepEqual(
    inlineResult.score.images.map((image) => image.alt),
    ["partial-visible"]
  );

  const computedDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <div class="item-review-wrap">
          <div class="item-image">
            <a href="https://www.amazon.co.jp/dp/B0CLIP0002/"></a>
          </div>
          <div class="item-info full-clip">
            <p class="item-rating"><span>${fullClippedImg}</span>/5</p>
          </div>
          <div class="item-info half-clip">
            <p class="item-rating"><span>${partialImg}</span>/5</p>
          </div>
        </div>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0CLIP0002/"
  );

  Object.defineProperty(computedDoc, "defaultView", {
    configurable: true,
    value: {
      getComputedStyle(node) {
        if (node.classList && node.classList.contains("full-clip")) {
          return { display: "block", visibility: "visible", opacity: "1", clipPath: "inset(60% 0 40% 0)" };
        }
        if (node.classList && node.classList.contains("half-clip")) {
          return { display: "block", visibility: "visible", opacity: "1", clipPath: "inset(50% 0 0 0)" };
        }
        return { display: "block", visibility: "visible", opacity: "1", clipPath: "none" };
      },
    },
  });

  const computedResult = renderedParser.extractRenderedScore(computedDoc, "B0CLIP0002");
  assert.equal(computedResult.ok, true);
  assert.deepEqual(
    computedResult.score.images.map((image) => image.alt),
    ["partial-visible"]
  );
});

test("extractRenderedScore structural fallback ignores hidden marker text and unverified other-ASIN sections", () => {
  const img = fixtures.sampleImageTag;

  const hiddenSlashDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <p>${img}${img}${img}<span hidden>/5</span></p>
        <p><span style="display:none">サクラ度は</span>${img}${img}<span class="per-box"><img src="data:image/png;base64,PER" alt="%"></span></p>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0TARGET42/"
  );
  const hiddenSlashResult = renderedParser.extractRenderedScore(hiddenSlashDoc, "B0TARGET42");
  assert.equal(hiddenSlashResult.ok, false);
  assert.equal(hiddenSlashResult.code, "parse_error");

  const pendingWithOtherMultiCardDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <div class="item-review-wrap">
          <div class="item-image">
            <a href="https://www.amazon.co.jp/dp/B0TARGET42/"></a>
          </div>
          <div class="item-info" style="display:none">
            <div class="item-review-level">
              <p class="item-rv-score">Amazonと同等のスコア</p>
            </div>
          </div>
        </div>
        <section class="other-multi">
          <a href="/search/B0OTHER999/">他商品</a>
          <p>${img}${img}${img}/5</p>
          <p>${img}${img}${img}/5</p>
        </section>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0TARGET42/"
  );
  const pendingResult = renderedParser.extractRenderedScore(
    pendingWithOtherMultiCardDoc,
    "B0TARGET42"
  );
  assert.equal(pendingResult.ok, false);
  assert.equal(pendingResult.code, "not_ready");
  assert.equal(pendingResult.retryable, true);

  const otherPercentDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <section class="renamed-other-percent">
          <a href="/search/B0OTHER999/">他商品</a>
          <p>サクラ度は<span>${img}${img}<img src="data:image/png;base64,PER" alt="%"></span>です。</p>
        </section>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0TARGET42/"
  );
  const otherPercentResult = renderedParser.extractRenderedScore(otherPercentDoc, "B0TARGET42");
  assert.equal(otherPercentResult.ok, false);
  assert.equal(otherPercentResult.code, "parse_error");

  const otherBeforeTargetPercentDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <main>
          <section class="other-card">
            <a href="/search/B0OTHER999/">他商品</a>
            <p>サクラ度は<span><img src="data:image/png;base64,OTHER9" alt="other-9"><img src="data:image/png;base64,PER" alt="%"></span>です。</p>
            <span class="verdict">危険な商品です！</span>
            <p><img src="/images/sakura_lv04.png" alt="危険"></p>
          </section>
          <section class="target-card">
            <a href="/search/B0TARGET42/">対象商品</a>
            <p>サクラ度は<span><img src="data:image/png;base64,TARGET1" alt="target-1"><img src="data:image/png;base64,PER" alt="%"></span>です。</p>
            <span class="verdict">安全な商品です！</span>
            <p><img src="/images/sakura_lv00.png" alt="安全"></p>
          </section>
        </main>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0TARGET42/"
  );
  const otherBeforeTargetResult = renderedParser.extractRenderedScore(
    otherBeforeTargetPercentDoc,
    "B0TARGET42"
  );
  assert.equal(otherBeforeTargetResult.ok, true);
  assert.equal(otherBeforeTargetResult.score.suffix, "%");
  assert.deepEqual(
    otherBeforeTargetResult.score.images.map((image) => image.alt),
    ["target-1"]
  );
  assert.equal(
    otherBeforeTargetResult.verdict.image.src,
    "https://sakura-checker.jp/images/sakura_lv00.png"
  );
  assert.deepEqual(otherBeforeTargetResult.verdict.lines, ["安全な商品です！"]);

  const otherPercentWithTargetLinkOnlyDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <main>
          <section class="other-card">
            <a href="/search/B0OTHER999/">他商品</a>
            <p>サクラ度は<span><img src="data:image/png;base64,OTHER9" alt="other-9"><img src="data:image/png;base64,PER" alt="%"></span>です。</p>
          </section>
          <section class="target-card">
            <a href="/search/B0TARGET42/">対象商品</a>
            <p>まだ評価がありません</p>
          </section>
        </main>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0TARGET42/"
  );
  const otherPercentWithTargetLinkOnlyResult = renderedParser.extractRenderedScore(
    otherPercentWithTargetLinkOnlyDoc,
    "B0TARGET42"
  );
  assert.equal(otherPercentWithTargetLinkOnlyResult.ok, false);
  assert.equal(otherPercentWithTargetLinkOnlyResult.code, "parse_error");

  const otherFivePointWithTargetLinkOnlyDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <main>
          <section class="other-card">
            <a href="/search/B0OTHER999/">他商品</a>
            <p><span>${img}${img}${img}</span>/5</p>
            <p>100件の評価</p>
          </section>
          <section class="target-card">
            <a href="/search/B0TARGET42/">対象商品</a>
            <p>まだ評価がありません</p>
          </section>
        </main>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0TARGET42/"
  );
  const otherFivePointWithTargetLinkOnlyResult = renderedParser.extractRenderedScore(
    otherFivePointWithTargetLinkOnlyDoc,
    "B0TARGET42"
  );
  assert.equal(otherFivePointWithTargetLinkOnlyResult.ok, false);
  assert.equal(otherFivePointWithTargetLinkOnlyResult.code, "parse_error");
});

test("extractRenderedScore structural percent fallback preserves nested digits with literal percent and rejects ambiguous flat images", () => {
  const digit9 = '<img src="data:image/png;base64,D9" alt="digit-9">';
  const digit0 = '<img src="data:image/png;base64,D0" alt="digit-0">';
  const percentImg = '<img src="data:image/png;base64,PER" alt="%">';
  const unmarkedImg = '<img src="data:image/png;base64,UNK" alt="">';

  const nestedWithLiteralPercentDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <section class="renamed-summary">
          <p>サクラ度は<span>${digit9}<span>${digit0}</span></span>%</p>
        </section>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0PERLIT01/"
  );
  const nestedResult = renderedParser.extractRenderedScore(
    nestedWithLiteralPercentDoc,
    "B0PERLIT01"
  );
  assert.equal(nestedResult.ok, true);
  assert.equal(nestedResult.score.suffix, "%");
  assert.deepEqual(
    nestedResult.score.images.map((image) => image.alt),
    ["digit-9", "digit-0"]
  );

  const flatWithAltPercentDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <section class="renamed-summary">
          <p>サクラ度は<span>${digit9}${digit0}${percentImg}</span>です。</p>
        </section>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0PERALT01/"
  );
  const flatAltResult = renderedParser.extractRenderedScore(flatWithAltPercentDoc, "B0PERALT01");
  assert.equal(flatAltResult.ok, true);
  assert.equal(flatAltResult.score.suffix, "%");
  assert.deepEqual(
    flatAltResult.score.images.map((image) => image.alt),
    ["digit-9", "digit-0"]
  );

  const ambiguousFlatDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <section class="renamed-summary">
          <p>サクラ度は<span>${digit9}${digit0}${unmarkedImg}</span>です。</p>
        </section>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0PERAMB01/"
  );
  const ambiguousResult = renderedParser.extractRenderedScore(ambiguousFlatDoc, "B0PERAMB01");
  assert.equal(ambiguousResult.ok, false);
  assert.equal(ambiguousResult.code, "parse_error");
});

test("extractRenderedScore keeps a score or loading state when a decoy blocked text appears on a full page", () => {
  const withVisibleTrap = fixtures.realisticPageHtml.replace(
    "<body>",
    `<body><p>The request is blocked.</p>`
  );
  const scoredDoc = parseDocument(withVisibleTrap, "https://sakura-checker.jp/search/B095JGJCC7/");
  const scoredResult = renderedParser.extractRenderedScore(scoredDoc, "B095JGJCC7");
  assert.equal(scoredResult.ok, true);
  assert.equal(scoredResult.score.suffix, "/5");

  const padding = "サクラチェッカーの商品詳細ページの通常コンテンツ。".repeat(30);
  const loadingDoc = parseDocument(
    `<!DOCTYPE html><html lang="ja"><body>
      <form id="searchForm"></form>
      <p>${padding}</p>
      <p>The request is blocked.</p>
      <div class="item-review-wrap"><div class="loader"></div></div>
    </body></html>`,
    "https://sakura-checker.jp/search/B095JGJCC7/"
  );
  const loadingResult = renderedParser.extractRenderedScore(loadingDoc, "B095JGJCC7");
  assert.equal(loadingResult.ok, false);
  assert.equal(loadingResult.code, "not_ready");
  assert.equal(loadingResult.retryable, true);
});

test("extractRenderedScore uses layout and checkVisibility to filter offscreen and collapsed decoys while allowing display:contents", () => {
  const decoyImg = fixtures.sampleImageTag.replace('alt="score"', 'alt="decoy"');
  const realImg = fixtures.sampleImageTag.replace('alt="score"', 'alt="real"');
  const document = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <div class="item-review-wrap">
          <div class="item-image">
            <a href="https://www.amazon.co.jp/dp/B0LAYOUT01/"></a>
          </div>
          <div class="item-info offscreen-decoy">
            <p class="item-rating"><span>${decoyImg}</span>/5</p>
          </div>
          <div class="item-info checkvis-decoy">
            <p class="item-rating"><span>${decoyImg}</span>/5</p>
          </div>
          <div class="clipped-ancestor">
            <div class="item-info clipped-child">
              <p class="item-rating"><span>${decoyImg}</span>/5</p>
            </div>
          </div>
          <div class="contents-wrapper" style="display:contents">
            <div class="float-parent">
              <div class="item-info visible-card">
                <p class="item-rating"><span>${realImg}</span>/5</p>
                <div class="item-review-level">
                  <p class="item-rv-lv"><img src="/images/rv_level02.png" alt=""></p>
                  <p class="item-rv-score">Amazonより<br>少し低いスコア</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0LAYOUT01/"
  );

  const rects = new Map();
  const styles = new Map();
  const checkVis = new Map();
  const visibleRect = { left: 100, top: 100, right: 400, bottom: 250, width: 300, height: 150 };
  const zeroRect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };

  document.body.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800 });

  const offscreen = document.querySelector(".offscreen-decoy");
  rects.set(offscreen, { left: -9999, top: 100, right: -9699, bottom: 250, width: 300, height: 150 });

  const checkVisDecoy = document.querySelector(".checkvis-decoy");
  rects.set(checkVisDecoy, visibleRect);
  checkVis.set(checkVisDecoy, false);

  const clippedAncestor = document.querySelector(".clipped-ancestor");
  rects.set(clippedAncestor, zeroRect);
  styles.set(clippedAncestor, { display: "block", visibility: "visible", opacity: "1", overflow: "hidden" });

  const contentsWrapper = document.querySelector(".contents-wrapper");
  rects.set(contentsWrapper, zeroRect);
  styles.set(contentsWrapper, { display: "contents", visibility: "visible", opacity: "1", overflow: "visible" });
  checkVis.set(contentsWrapper, false);

  const floatParent = document.querySelector(".float-parent");
  rects.set(floatParent, { left: 100, top: 100, right: 400, bottom: 100, width: 300, height: 0 });
  styles.set(floatParent, { display: "block", visibility: "visible", opacity: "1", overflow: "visible" });

  const visibleCard = document.querySelector(".visible-card");
  rects.set(visibleCard, visibleRect);

  for (const el of document.querySelectorAll("*")) {
    el.getBoundingClientRect = () => rects.get(el) || visibleRect;
    el.checkVisibility = () => (checkVis.has(el) ? checkVis.get(el) : true);
  }

  Object.defineProperty(document, "defaultView", {
    configurable: true,
    value: {
      scrollX: 0,
      scrollY: 0,
      getComputedStyle(node) {
        return (
          styles.get(node) || {
            display: "block",
            visibility: "visible",
            opacity: "1",
            overflow: "visible",
          }
        );
      },
    },
  });

  const result = renderedParser.extractRenderedScore(document, "B0LAYOUT01");

  assert.equal(result.ok, true);
  assert.equal(result.score.suffix, "/5");
  assert.deepEqual(
    result.score.images.map((image) => image.alt),
    ["real"]
  );
  assert.equal(result.verdict.image.src, "https://sakura-checker.jp/images/rv_level02.png");
});

test("extractRenderedScore falls back to structural /5 extraction when class names change", () => {
  const decoyImg = fixtures.sampleImageTag.replace('alt="score"', 'alt="decoy-digit"');
  const otherImg = fixtures.sampleImageTag.replace('alt="score"', 'alt="other-digit"');
  const targetImg1 = fixtures.sampleImageTag.replace('alt="score"', 'alt="target-3"');
  const targetImg2 = fixtures.sampleImageTag.replace('alt="score"', 'alt="target-9"');
  const targetImg3 = fixtures.sampleImageTag.replace('alt="score"', 'alt="target-4"');
  const document = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <head>
        <style>
          .obfHidden { clip-path: inset(100%); }
          .obfScaled { transform: scale(0); }
        </style>
      </head>
      <body>
        <section class="renamed-other-product">
          <a href="https://www.amazon.co.jp/dp/B0OTHER999/">他商品</a>
          <div class="renamed-score"><span>${otherImg}${otherImg}${otherImg}</span>/5</div>
          <p>999件の評価</p>
        </section>
        <section class="renamed-main-product">
          <div class="renamed-media">
            <a href="https://www.amazon.co.jp/dp/B0FPB67QBV?tag=sakurachecker-22">製品詳細</a>
          </div>
          <div class="renamed-card obfHidden">
            <p><span>${decoyImg}${decoyImg}${decoyImg}</span>/5</p>
            <p>99件の評価</p>
          </div>
          <div class="renamed-card obfScaled">
            <p><span>${decoyImg}${decoyImg}${decoyImg}</span>/5</p>
            <p>88件の評価</p>
          </div>
          <div style="display:contents">
            <div class="renamed-card">
              <div class="renamed-after">
                <p><img src="/images/logo_s.png" alt="サクラチェッカー"></p>
                <p><span>${targetImg1}${targetImg2}${targetImg3}</span>/5</p>
                <p>217件の評価</p>
              </div>
              <div class="renamed-verdict">
                <p><img src="/images/rv_level02.png" alt=""></p>
                <p>Amazonより<br>少し低いスコア</p>
              </div>
            </div>
          </div>
        </section>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0FPB67QBV/"
  );

  const result = renderedParser.extractRenderedScore(document, "B0FPB67QBV");

  assert.equal(result.ok, true);
  assert.equal(result.score.kind, "visual-image");
  assert.equal(result.score.suffix, "/5");
  assert.deepEqual(
    result.score.images.map((image) => image.alt),
    ["target-3", "target-9", "target-4"]
  );
  assert.equal(result.verdict.image.src, "https://sakura-checker.jp/images/rv_level02.png");
  assert.deepEqual(result.verdict.lines, ["Amazonより", "少し低いスコア"]);
});

test("extractRenderedScore falls back to structural percent extraction when class names change", () => {
  const digit1 = '<img src="data:image/png;base64,D1" alt="digit-1">';
  const digit2 = '<img src="data:image/png;base64,D2" alt="digit-2">';
  const percentSign = '<img src="data:image/png;base64,PER" alt="percent-sign">';
  const document = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <section class="renamed-sakura-summary">
          <p class="renamed-alert">サクラ度は<span class="renamed-num">${digit1}${digit2}<span class="renamed-per">${percentSign}</span></span>です。</p>
          <span class="renamed-msg">安全な商品です！</span>
          <p><img src="/images/sakura_lv00.png" alt="安全"></p>
        </section>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0RENAMED1/"
  );

  const result = renderedParser.extractRenderedScore(document, "B0RENAMED1");

  assert.equal(result.ok, true);
  assert.equal(result.score.kind, "visual-image");
  assert.equal(result.score.suffix, "%");
  assert.deepEqual(
    result.score.images.map((image) => image.alt),
    ["digit-1", "digit-2"]
  );
  assert.equal(result.verdict.image.src, "https://sakura-checker.jp/images/sakura_lv00.png");
  assert.deepEqual(result.verdict.lines, ["安全な商品です！"]);
});

test("extractRenderedScore extracts a visible card with randomized classes among hidden .item-info decoys", () => {
  const decoyImg = fixtures.sampleImageTag.replace('alt="score"', 'alt="decoy-digit"');
  const realImg1 = fixtures.sampleImageTag.replace('alt="score"', 'alt="real-1"');
  const realImg2 = fixtures.sampleImageTag.replace('alt="score"', 'alt="real-2"');
  const realImg3 = fixtures.sampleImageTag.replace('alt="score"', 'alt="real-3"');

  const withReviewBoxDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <head><style>.decoyA { display: none; }</style></head>
      <body>
        <div class="item-review-wrap">
          <div class="item-image">
            <a href="https://www.amazon.co.jp/dp/B0921THFXZ/"></a>
          </div>
          <div class="item-info decoyA">
            <div class="item-review-box">
              <div class="item-review-after">
                <p class="item-rating"><span>${decoyImg}</span>/5</p>
              </div>
            </div>
          </div>
          <div class="yTrS3RX2unFzf5E1 B4eTNGBuKn4" data-nosnippet="">
            <div class="item-review-box">
              <div class="item-review-after">
                <p class="item-rating"><span>${realImg1}${realImg2}</span>/5</p>
              </div>
              <div class="item-review-level">
                <p class="item-rv-lv"><img src="/images/rv_level04.png" alt=""></p>
                <p class="item-rv-score">Amazonより<br>かなり低いスコア</p>
              </div>
            </div>
          </div>
        </div>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0921THFXZ/"
  );

  const withReviewBoxResult = renderedParser.extractRenderedScore(withReviewBoxDoc, "B0921THFXZ");
  assert.equal(withReviewBoxResult.ok, true);
  assert.equal(withReviewBoxResult.score.suffix, "/5");
  assert.deepEqual(
    withReviewBoxResult.score.images.map((image) => image.alt),
    ["real-1", "real-2"]
  );
  assert.equal(
    withReviewBoxResult.verdict.image.src,
    "https://sakura-checker.jp/images/rv_level04.png"
  );

  const fullyRandomizedVisibleCardDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <head><style>.decoyA { display: none; }</style></head>
      <body>
        <div class="item-review-wrap">
          <div class="item-image">
            <a href="https://www.amazon.co.jp/dp/B0921THFXZ/"></a>
          </div>
          <div class="item-info decoyA">
            <div class="item-review-box">
              <div class="item-review-after">
                <p class="item-rating"><span>${decoyImg}</span>/5</p>
              </div>
            </div>
          </div>
          <div class="randCard123" data-nosnippet="">
            <div class="randBox456">
              <p class="randRating789"><span>${realImg1}${realImg2}${realImg3}</span>/5</p>
              <p>589件の評価</p>
              <div class="randLevel000">
                <p><img src="/images/rv_level04.png" alt=""></p>
                <p>Amazonより<br>かなり低いスコア</p>
              </div>
            </div>
          </div>
        </div>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0921THFXZ/"
  );

  const fullyRandomizedResult = renderedParser.extractRenderedScore(
    fullyRandomizedVisibleCardDoc,
    "B0921THFXZ"
  );
  assert.equal(fullyRandomizedResult.ok, true);
  assert.equal(fullyRandomizedResult.score.suffix, "/5");
  assert.deepEqual(
    fullyRandomizedResult.score.images.map((image) => image.alt),
    ["real-1", "real-2", "real-3"]
  );
  assert.equal(
    fullyRandomizedResult.verdict.image.src,
    "https://sakura-checker.jp/images/rv_level04.png"
  );
});

test("extractRenderedScore structural fallback rejects unsafe score images", () => {
  const document = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <div class="renamed-card">
          <p><span><img src="data:image/png;base64,SAFE" alt="safe"><img src="https://tracker.invalid/pixel.png" alt="unsafe"></span>/5</p>
          <p>217件の評価</p>
        </div>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0UNSAFE01/"
  );

  const result = renderedParser.extractRenderedScore(document, "B0UNSAFE01");

  assert.equal(result.ok, false);
  assert.equal(result.code, "parse_error");
});

test("extractRenderedScore reports parse_error for unrelated markup", () => {
  const document = parseDocument("<!DOCTYPE html><html><body><p>No score here.</p></body></html>");
  const result = renderedParser.extractRenderedScore(document);

  assert.equal(result.ok, false);
  assert.equal(result.code, "parse_error");
  assert.equal(result.retryable, false);
});
