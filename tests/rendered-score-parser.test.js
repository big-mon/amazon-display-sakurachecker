const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Window } = require("happy-dom");

const fixtures = require("./fixtures.js");
const parserConfig = require("../background/parser/parser-config.js");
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

test("extractRenderedScore handles randomized card/box wrappers and invisible format characters in /5 and percent markers", () => {
  const decoyImg = fixtures.sampleImageTag.replace('alt="score"', 'alt="decoy-digit"');
  const realImg1 = fixtures.sampleImageTag.replace('alt="score"', 'alt="real-dash"');
  const realImg2 = fixtures.sampleImageTag.replace('alt="score"', 'alt="real-2"');
  const realImg3 = fixtures.sampleImageTag.replace('alt="score"', 'alt="real-3"');

  // Mirrors live Sakura Checker markup: both .item-info and .item-review-box classes are randomized
  // while .item-review-after/.item-review-level remain, and U+2060 Word Joiner is inserted into "/5".
  const randomizedBoxWithWordJoinerDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <head><style>.decoyA { display: none; }</style></head>
      <body>
        <div class="item-review-wrap">
          <div class="item-image">
            <a href="https://www.amazon.co.jp/dp/B0GFD6ZCY8?tag=sakurachecker-22"></a>
          </div>
          <div class="item-info decoyA">
            <div class="item-review-box">
              <div class="item-review-after">
                <p class="item-rating"><span>${decoyImg}</span>/5</p>
              </div>
              <div class="item-review-level">
                <p class="item-rv-lv"><img src="/images/rv_level01.png" alt=""></p>
                <p class="item-rv-score">Amazonと<br>同等のスコア</p>
              </div>
            </div>
          </div>
          <div class="XWu6JF46hc6t8IT7 EObqzBxet8V3" data-nosnippet="">
            <div class="lGsETE3P40">
              <div class="item-review-after">
                <p class="item-logo"><img src="/images/logo_s.png" alt="サクラチェッカー"></p>
                <p class="item-rating"><span>${realImg1}<img alt="" style="display:none"></span>/\u20605</p>
                <p class="item-num"><span class="boldtxt">- 件</span>の評価</p>
              </div>
              <div class="item-review-level">
                <p class="item-rv-lv item-rv-lv01"><img src="/images/rv_level04.png" alt=""></p>
                <p class="item-rv-score">Amazonより<br>かなり低いスコア</p>
              </div>
            </div>
          </div>
        </div>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0GFD6ZCY8/"
  );

  const randomizedBoxResult = renderedParser.extractRenderedScore(
    randomizedBoxWithWordJoinerDoc,
    "B0GFD6ZCY8"
  );
  assert.equal(randomizedBoxResult.ok, true);
  assert.equal(randomizedBoxResult.score.kind, "visual-image");
  assert.equal(randomizedBoxResult.score.suffix, "/5");
  assert.deepEqual(
    randomizedBoxResult.score.images.map((image) => image.alt),
    ["real-dash"]
  );
  assert.equal(
    randomizedBoxResult.verdict.image.src,
    "https://sakura-checker.jp/images/rv_level04.png"
  );
  assert.deepEqual(randomizedBoxResult.verdict.lines, ["Amazonより", "かなり低いスコア"]);

  // Structural /5 fallback also works when all classes are randomized AND U+2060 / U+200B are inserted.
  const fullyRandomizedWordJoinerDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <head><style>.decoyA { display: none; }</style></head>
      <body>
        <div class="item-review-wrap">
          <div class="item-image">
            <a href="https://www.amazon.co.jp/dp/B0GFD6ZCY8/"></a>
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
              <p class="randRating789"><span>${realImg1}${realImg2}${realImg3}</span>/\u2060\u200b5</p>
              <p>589件の評価</p>
              <div class="randLevel000">
                <p><img src="/images/rv_level04.png" alt=""></p>
                <p>Amazon\u2060より<br>かなり低いスコア</p>
              </div>
            </div>
          </div>
        </div>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0GFD6ZCY8/"
  );

  const fullyRandomizedResult = renderedParser.extractRenderedScore(
    fullyRandomizedWordJoinerDoc,
    "B0GFD6ZCY8"
  );
  assert.equal(fullyRandomizedResult.ok, true);
  assert.equal(fullyRandomizedResult.score.suffix, "/5");
  assert.deepEqual(
    fullyRandomizedResult.score.images.map((image) => image.alt),
    ["real-dash", "real-2", "real-3"]
  );
  assert.deepEqual(fullyRandomizedResult.verdict.lines, ["Amazonより", "かなり低いスコア"]);

  // Multi-card shared container keeps hidden and visible randomized cards separate.
  const sharedParentRandomizedCardsDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <head><style>.hiddenCard { display: none; }</style></head>
      <body>
        <div class="item-review-wrap">
          <div class="item-image">
            <a href="https://www.amazon.co.jp/dp/B0SHARED01/"></a>
          </div>
          <div class="shared-container">
            <div class="randHidden hiddenCard">
              <div class="item-review-after">
                <p class="item-rating"><span>${decoyImg}</span>/5</p>
              </div>
              <div class="item-review-level">
                <p class="item-rv-lv"><img src="/images/rv_level01.png" alt=""></p>
                <p class="item-rv-score">Hidden score</p>
              </div>
            </div>
            <div class="randVisible">
              <div class="item-review-after">
                <p class="item-rating"><span>${realImg2}</span>/\u20605</p>
              </div>
              <div class="item-review-level">
                <p class="item-rv-lv"><img src="/images/rv_level03.png" alt=""></p>
                <p class="item-rv-score">Amazonより<br>低いスコア</p>
              </div>
            </div>
          </div>
        </div>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0SHARED01/"
  );

  const sharedParentResult = renderedParser.extractRenderedScore(
    sharedParentRandomizedCardsDoc,
    "B0SHARED01"
  );
  assert.equal(sharedParentResult.ok, true);
  assert.equal(sharedParentResult.score.suffix, "/5");
  assert.deepEqual(
    sharedParentResult.score.images.map((image) => image.alt),
    ["real-2"]
  );
  assert.equal(
    sharedParentResult.verdict.image.src,
    "https://sakura-checker.jp/images/rv_level03.png"
  );

  // Structural percent fallback strips zero-width characters from "サクラ度は".
  const obfuscatedPercentDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <section class="renamed-sakura-summary">
          <p class="renamed-alert">サ\u200bクラ度\u2060は<span>${realImg2}<img src="data:image/png;base64,PER" alt="%"></span>です。</p>
          <span class="renamed-msg">サクラに\u2060注意！</span>
          <p><img src="/images/sakura_lv04.png" alt="危険"></p>
        </section>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0PERZWJ01/"
  );

  const obfuscatedPercentResult = renderedParser.extractRenderedScore(
    obfuscatedPercentDoc,
    "B0PERZWJ01"
  );
  assert.equal(obfuscatedPercentResult.ok, true);
  assert.equal(obfuscatedPercentResult.score.suffix, "%");
  assert.deepEqual(
    obfuscatedPercentResult.score.images.map((image) => image.alt),
    ["real-2"]
  );
  assert.deepEqual(obfuscatedPercentResult.verdict.lines, ["サクラに注意！"]);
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

function installMockLayout(document, rectMap, { hiddenNodes = new Set(), scrollX = 0, scrollY = 0 } = {}) {
  const defaultBodyRect = { left: 0, top: 0, right: 1280, bottom: 2400, width: 1280, height: 2400 };
  const fallbackRect = { left: 10, top: 10, right: 100, bottom: 30, width: 90, height: 20 };

  document.body.getBoundingClientRect = () => defaultBodyRect;

  for (const el of document.querySelectorAll("*")) {
    const rect = rectMap.get(el) || fallbackRect;
    el.getBoundingClientRect = () => rect;
    el.checkVisibility = () => !hiddenNodes.has(el);
  }

  Object.defineProperty(document, "defaultView", {
    configurable: true,
    value: {
      scrollX,
      scrollY,
      getComputedStyle(node) {
        if (hiddenNodes.has(node)) {
          return { display: "none", visibility: "visible", opacity: "1", overflow: "visible" };
        }
        return { display: "block", visibility: "visible", opacity: "1", overflow: "visible" };
      },
    },
  });
}

function makeRect(left, top, width, height) {
  return { left, top, width, height, right: left + width, bottom: top + height };
}

test("SakuraParserConfig defaults to dom-first and resolves valid extraction modes", () => {
  assert.equal(parserConfig.EXTRACTION_MODES.DOM_FIRST, "dom-first");
  assert.equal(parserConfig.EXTRACTION_MODES.GEOMETRY_FIRST, "geometry-first");
  assert.equal(parserConfig.DEFAULT_CONFIG.extractionMode, "dom-first");
  assert.equal(parserConfig.resolveExtractionMode(), "dom-first");
  assert.equal(parserConfig.resolveExtractionMode("geometry-first"), "geometry-first");
  assert.equal(parserConfig.resolveExtractionMode("dom-first"), "dom-first");
  assert.equal(parserConfig.resolveExtractionMode("invalid-mode"), "dom-first");
});

test("extractRenderedScore uses geometric layout fallback when classes and /5 text are completely obfuscated", () => {
  const document = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <div class="hero-section">
          <div class="hero-media">
            <a href="https://www.amazon.co.jp/dp/B0GEOM0001?tag=sakurachecker-22">
              <img class="hero-photo" src="https://m.media-amazon.com/images/I/product.jpg" alt="">
            </a>
          </div>
          <div class="item-info decoy-hidden">
            <p class="item-rating"><span><img class="decoy-img" src="data:image/png;base64,DECOY" alt="decoy"></span>/5</p>
          </div>
          <div class="obf-card-outer">
            <div class="obf-score-row">
              <img class="score-g1" src="data:image/png;base64,G1" alt="digit-3">
              <img class="score-g2" src="data:image/png;base64,G2" alt="dot">
              <img class="score-g3" src="data:image/png;base64,G3" alt="digit-8">
            </div>
            <div class="obf-verdict-box">
              <img class="verdict-icon" src="/images/rv_level02.png" alt="">
              <p class="verdict-label">Amazonより<br>少し低いスコア</p>
            </div>
          </div>
        </div>
        <div class="sakuraBlock">
          <p class="sakura-alert">サクラ度は<span class="sakura-num"><img class="pct-g1" src="data:image/png;base64,P9" alt="pct-9"><span class="sakura-num-per"><img class="pct-sign" src="data:image/png;base64,PER" alt="%"></span></span>です。</p>
          <span class="sakura-msg">危険な商品です！</span>
          <p class="sakura-rating"><img class="pct-verdict-icon" src="/images/sakura_lv04.png" alt=""></p>
        </div>
        <div class="related-ranking">
          <a href="/search/B0OTHER999/">関連商品</a>
          <p class="related-score">
            <img class="rel-g1" src="data:image/png;base64,R1" alt="rel-1">
            <img class="rel-g2" src="data:image/png;base64,R2" alt="rel-2">
          </p>
        </div>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0GEOM0001/"
  );

  const rectMap = new Map([
    [document.querySelector(".hero-photo"), makeRect(160, 386, 110, 150)],
    [document.querySelector(".score-g1"), makeRect(516, 453, 24, 30)],
    [document.querySelector(".score-g2"), makeRect(540, 453, 8, 30)],
    [document.querySelector(".score-g3"), makeRect(548, 453, 23, 30)],
    [document.querySelector(".verdict-icon"), makeRect(705, 414, 88, 88)],
    [document.querySelector(".verdict-label"), makeRect(695, 508, 120, 34)],
    [document.querySelector(".pct-g1"), makeRect(460, 873, 26, 36)],
    [document.querySelector(".pct-sign"), makeRect(486, 887, 21, 22)],
    [document.querySelector(".pct-verdict-icon"), makeRect(280, 946, 400, 74)],
    [document.querySelector(".rel-g1"), makeRect(98, 1766, 12, 15)],
    [document.querySelector(".rel-g2"), makeRect(110, 1766, 12, 15)],
  ]);
  const hiddenNodes = new Set([
    document.querySelector(".decoy-hidden"),
    document.querySelector(".decoy-img"),
  ]);
  installMockLayout(document, rectMap, { hiddenNodes });

  // Default dom-first mode falls back to geometric /5 (before dropping to % summary).
  const domFirstResult = renderedParser.extractRenderedScore(document, "B0GEOM0001");
  assert.equal(domFirstResult.ok, true);
  assert.equal(domFirstResult.score.kind, "visual-image");
  assert.equal(domFirstResult.score.suffix, "/5");
  assert.deepEqual(
    domFirstResult.score.images.map((img) => img.alt),
    ["digit-3", "dot", "digit-8"]
  );
  assert.equal(domFirstResult.verdict.image.src, "https://sakura-checker.jp/images/rv_level02.png");
  assert.deepEqual(domFirstResult.verdict.lines, ["Amazonより", "少し低いスコア"]);
});

test("extractRenderedScore geometric fallback supports mobile stacked layout and rejects unsafe or other-ASIN clusters", () => {
  const mobileDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <div class="mobile-hero">
          <a href="https://www.amazon.co.jp/dp/B0MOBILE01/">
            <img class="hero-photo" src="https://m.media-amazon.com/images/I/mobile.jpg" alt="">
          </a>
          <div class="mobile-score">
            <img class="m-g1" src="data:image/png;base64,M1" alt="m-4">
            <img class="m-g2" src="data:image/png;base64,M2" alt="m-dot">
            <img class="m-g3" src="data:image/png;base64,M3" alt="m-5">
          </div>
          <div class="mobile-verdict">
            <img class="m-vicon" src="/images/rv_level01.png" alt="">
            <p class="m-vtext">Amazonと<br>同等のスコア</p>
          </div>
        </div>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0MOBILE01/"
  );

  installMockLayout(
    mobileDoc,
    new Map([
      [mobileDoc.querySelector(".hero-photo"), makeRect(180, 420, 120, 150)],
      [mobileDoc.querySelector(".m-g1"), makeRect(107, 665, 24, 30)],
      [mobileDoc.querySelector(".m-g2"), makeRect(131, 665, 8, 30)],
      [mobileDoc.querySelector(".m-g3"), makeRect(139, 665, 23, 30)],
      [mobileDoc.querySelector(".m-vicon"), makeRect(296, 626, 88, 88)],
      [mobileDoc.querySelector(".m-vtext"), makeRect(290, 720, 110, 32)],
    ])
  );

  const mobileResult = renderedParser.extractRenderedScore(mobileDoc, "B0MOBILE01");
  assert.equal(mobileResult.ok, true);
  assert.equal(mobileResult.score.suffix, "/5");
  assert.deepEqual(
    mobileResult.score.images.map((img) => img.alt),
    ["m-4", "m-dot", "m-5"]
  );
  assert.equal(mobileResult.verdict.image.src, "https://sakura-checker.jp/images/rv_level01.png");

  // Unsafe sibling image in geometric cluster must be rejected.
  const unsafeDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <a href="https://www.amazon.co.jp/dp/B0UNSAFE02/">
          <img class="hero-photo" src="https://m.media-amazon.com/images/I/x.jpg" alt="">
        </a>
        <div class="score-row">
          <img class="safe-g" src="data:image/png;base64,SAFE" alt="safe">
          <img class="bad-g" src="https://tracker.invalid/pixel.png" alt="bad">
        </div>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0UNSAFE02/"
  );
  installMockLayout(
    unsafeDoc,
    new Map([
      [unsafeDoc.querySelector(".hero-photo"), makeRect(160, 386, 110, 150)],
      [unsafeDoc.querySelector(".safe-g"), makeRect(516, 453, 24, 30)],
      [unsafeDoc.querySelector(".bad-g"), makeRect(540, 453, 24, 30)],
    ])
  );

  const unsafeResult = renderedParser.extractRenderedScore(unsafeDoc, "B0UNSAFE02", {
    extractionMode: "geometry-first",
  });
  assert.equal(unsafeResult.ok, false);
  assert.equal(unsafeResult.code, "parse_error");
});

test("extractRenderedScore geometry-first mode runs geometric detection before DOM selectors while preserving preflight and fallback", () => {
  const document = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <div class="page-grid">
          <a href="https://www.amazon.co.jp/dp/B0MODE0001/">
            <img class="hero-photo" src="https://m.media-amazon.com/images/I/mode.jpg" alt="">
          </a>
          <div class="obf-hero-card">
            <div class="obf-digits">
              <img class="geo-1" src="data:image/png;base64,GEO1" alt="geo-4">
              <img class="geo-2" src="data:image/png;base64,GEO2" alt="geo-dot">
              <img class="geo-3" src="data:image/png;base64,GEO3" alt="geo-2">
            </div>
            <img class="geo-verdict" src="/images/rv_level01.png" alt="">
            <p class="geo-verdict-text">Amazonと<br>同等のスコア</p>
          </div>
          <div class="item-review-wrap">
            <div class="item-image">
              <a href="https://www.amazon.co.jp/dp/B0MODE0001/">リンク</a>
            </div>
            <div class="item-info dom-card">
              <div class="item-review-box">
                <div class="item-review-after">
                  <p class="item-rating"><span><img class="dom-1" src="data:image/png;base64,DOM1" alt="dom-1"></span>/5</p>
                </div>
                <div class="item-review-level">
                  <p class="item-rv-lv"><img class="dom-verdict" src="/images/rv_level04.png" alt=""></p>
                  <p class="item-rv-score">Amazonより<br>かなり低いスコア</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0MODE0001/"
  );

  installMockLayout(
    document,
    new Map([
      [document.querySelector(".hero-photo"), makeRect(160, 386, 110, 150)],
      [document.querySelector(".geo-1"), makeRect(516, 453, 24, 30)],
      [document.querySelector(".geo-2"), makeRect(540, 453, 8, 30)],
      [document.querySelector(".geo-3"), makeRect(548, 453, 23, 30)],
      [document.querySelector(".geo-verdict"), makeRect(705, 414, 88, 88)],
      [document.querySelector(".geo-verdict-text"), makeRect(695, 508, 120, 34)],
      // DOM card sits far below the hero image.
      [document.querySelector(".dom-1"), makeRect(516, 1500, 24, 30)],
      [document.querySelector(".dom-verdict"), makeRect(705, 1460, 88, 88)],
    ])
  );

  // In default dom-first mode, the DOM selector wins.
  const domFirstResult = renderedParser.extractRenderedScore(document, "B0MODE0001", {
    extractionMode: "dom-first",
  });
  assert.equal(domFirstResult.ok, true);
  assert.deepEqual(
    domFirstResult.score.images.map((img) => img.alt),
    ["dom-1"]
  );

  // In geometry-first mode, the hero-anchored geometric score wins first.
  const geoFirstResult = renderedParser.extractRenderedScore(document, "B0MODE0001", {
    extractionMode: "geometry-first",
  });
  assert.equal(geoFirstResult.ok, true);
  assert.equal(geoFirstResult.score.suffix, "/5");
  assert.deepEqual(
    geoFirstResult.score.images.map((img) => img.alt),
    ["geo-4", "geo-dot", "geo-2"]
  );
  assert.equal(geoFirstResult.verdict.image.src, "https://sakura-checker.jp/images/rv_level01.png");

  // Preflight blocked check still takes precedence in geometry-first mode.
  const blockedDoc = parseDocument(
    fixtures.renderedBlockedHtml,
    "https://sakura-checker.jp/error/accessdenied/"
  );
  const blockedResult = renderedParser.extractRenderedScore(blockedDoc, "B0MODE0001", {
    extractionMode: "geometry-first",
  });
  assert.equal(blockedResult.ok, false);
  assert.equal(blockedResult.code, "blocked");

  // Static DOM without active layout falls back cleanly to DOM extraction in geometry-first mode.
  const staticDoc = parseDocument(fixtures.realisticPageHtml);
  const staticResult = renderedParser.extractRenderedScore(staticDoc, "B095JGJCC7", {
    extractionMode: "geometry-first",
  });
  assert.equal(staticResult.ok, true);
  assert.equal(staticResult.score.suffix, "/5");
});

test("extractRenderedScore geometric fallback extracts percent score when classes and prefix text are removed", () => {
  const document = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <section class="obf-percent-block">
          <div class="obf-percent-row">
            <img class="p-d1" src="data:image/png;base64,P9" alt="digit-9">
            <img class="p-d2" src="data:image/png;base64,P5" alt="digit-5">
            <img class="p-sym" src="data:image/png;base64,PSYM" alt="%">
          </div>
          <p class="obf-percent-msg">サクラに注意！</p>
          <img class="obf-percent-icon" src="/images/sakura_lv90.png" alt="">
        </section>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0GEOPCT01/"
  );

  installMockLayout(
    document,
    new Map([
      [document.querySelector(".p-d1"), makeRect(460, 873, 26, 36)],
      [document.querySelector(".p-d2"), makeRect(486, 873, 26, 36)],
      [document.querySelector(".p-sym"), makeRect(512, 887, 21, 22)],
      [document.querySelector(".obf-percent-msg"), makeRect(420, 915, 140, 22)],
      [document.querySelector(".obf-percent-icon"), makeRect(280, 946, 400, 74)],
    ])
  );

  const result = renderedParser.extractRenderedScore(document, "B0GEOPCT01");
  assert.equal(result.ok, true);
  assert.equal(result.score.suffix, "%");
  assert.deepEqual(
    result.score.images.map((img) => img.alt),
    ["digit-9", "digit-5"]
  );
  assert.equal(result.verdict.image.src, "https://sakura-checker.jp/images/sakura_lv90.png");
  assert.deepEqual(result.verdict.lines, ["サクラに注意！"]);
});

test("extractRenderedScore ignores empty, invisible, and tiny SVG/raster spacers even with decoy alt text while rejecting dangerous SVGs and trackers", () => {
  const svgSpacer =
    "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='2'%20height='2'/%3E";
  const svgTransparentRectSpacer =
    "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='3'%20height='3'%3E%3C!--%20decoy%20--%3E%3Crect%20width='3'%20height='3'%20fill='none'/%3E%3C/svg%3E";
  const svgCssSizedPassiveSpacer =
    "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2010%2010'%3E%3Crect%20width='10'%20height='10'%20fill='%23fff'/%3E%3C/svg%3E";

  // 1. Legacy /5 card with obfuscated wrapper, Word Joiner /5, hidden empty img, and multiple SVG/raster spacers with decoy alt text.
  const legacyDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <head><style>.decoyHide { display: none; }</style></head>
      <body>
        <div class="item-review-wrap">
          <div class="item-image">
            <a href="https://www.amazon.co.jp/dp/B0SVGSPC01/"><img class="hero-photo" src="https://m.media-amazon.com/images/I/x.jpg" alt=""></a>
          </div>
          <div class="item-info decoyHide">
            <div class="item-review-box">
              <div class="item-review-after">
                <p class="item-rating"><span><img src="data:image/png;base64,DECOY" alt="decoy"></span>/5</p>
              </div>
            </div>
          </div>
          <div class="RandCard01 RandCard02">
            <div class="RandBox01">
              <div class="item-review-after">
                <p class="item-logo"><img src="/images/logo_s.png" alt="サクラチェッカー"></p>
                <p class="item-rating"><span><img class="svg-spacer-1" src="${svgTransparentRectSpacer}" alt="x1a2" style="width:3px;height:3px;margin-right:-3px"><img class="g1" src="data:image/png;base64,FOUR" alt="4"><img class="g2" src="data:image/png;base64,DOT" alt="."><img class="svg-spacer-2" src="${svgCssSizedPassiveSpacer}" alt="spacer-mid" style="width:4px;height:4px;margin-right:-4px"><img class="g3" src="data:image/png;base64,TWO" alt="2"><img class="g4" src="data:image/png;base64,NINE" alt="9"><img alt="" style="display:none"><img class="tiny-png" src="data:image/png;base64,TINY" alt="decoy-alt" style="width:3px;height:3px;margin-right:-3px"><img class="svg-spacer-3" src="${svgSpacer}" alt="tail" style="width:2px;height:2px;margin-right:-2px"></span>/\u20605</p>
              </div>
              <div class="item-review-level">
                <p class="item-rv-lv item-rv-lv01"><img class="verdict-img" src="/images/rv_level01.png" alt=""></p>
                <p class="item-rv-score">Amazonと<br>同等のスコア</p>
              </div>
            </div>
          </div>
        </div>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0SVGSPC01/"
  );

  const legacyResult = renderedParser.extractRenderedScore(legacyDoc, "B0SVGSPC01");
  assert.equal(legacyResult.ok, true);
  assert.equal(legacyResult.score.suffix, "/5");
  assert.deepEqual(
    legacyResult.score.images.map((img) => img.src),
    [
      "data:image/png;base64,FOUR",
      "data:image/png;base64,DOT",
      "data:image/png;base64,TWO",
      "data:image/png;base64,NINE",
    ]
  );
  assert.equal(legacyResult.verdict.image.src, "https://sakura-checker.jp/images/rv_level01.png");

  // Also verify geometry-first accepts the same container with multiple SVG + tiny raster spacers.
  installMockLayout(
    legacyDoc,
    new Map([
      [legacyDoc.querySelector(".hero-photo"), makeRect(160, 386, 110, 150)],
      [legacyDoc.querySelector(".svg-spacer-1"), makeRect(498, 480, 3, 3)],
      [legacyDoc.querySelector(".g1"), makeRect(500, 453, 22, 30)],
      [legacyDoc.querySelector(".g2"), makeRect(522, 453, 8, 30)],
      [legacyDoc.querySelector(".svg-spacer-2"), makeRect(530, 479, 4, 4)],
      [legacyDoc.querySelector(".g3"), makeRect(530, 453, 22, 30)],
      [legacyDoc.querySelector(".g4"), makeRect(552, 453, 22, 30)],
      [legacyDoc.querySelector(".tiny-png"), makeRect(574, 480, 3, 3)],
      [legacyDoc.querySelector(".svg-spacer-3"), makeRect(574, 481, 2, 2)],
      [legacyDoc.querySelector(".verdict-img"), makeRect(705, 414, 88, 88)],
      [legacyDoc.querySelector(".item-rv-score"), makeRect(695, 508, 120, 34)],
    ])
  );
  const geoResult = renderedParser.extractRenderedScore(legacyDoc, "B0SVGSPC01", {
    extractionMode: "geometry-first",
  });
  assert.equal(geoResult.ok, true);
  assert.equal(geoResult.score.suffix, "/5");
  assert.equal(geoResult.score.images.length, 4);

  // 2. Modern % alert with leading 2x2 empty SVG spacer and decoy alt.
  const modernDoc = parseDocument(
    `<!DOCTYPE html>
    <html lang="ja">
      <body>
        <div class="sakuraBlock">
          <div class="inner">
            <p class="sakura-alert" style="display:none;"><span class="sakura-num"><span class="sakura-num-per"></span></span></p>
            <p class="sakura-alert">サクラ度は<span class="sakura-num"><img src="${svgTransparentRectSpacer}" alt="noise" style="width:3px;height:3px;margin-right:-3px"><img src="data:image/png;base64,NINE" alt=""><img src="data:image/png;base64,ZERO" alt=""><span class="sakura-num-per"><img src="data:image/png;base64,PCT" alt="%"></span></span>です。</p>
            <span class="sakura-msg">サクラに注意！</span>
            <p class="sakura-rating"><img src="/images/sakura_lv90.png" alt=""></p>
          </div>
        </div>
      </body>
    </html>`,
    "https://sakura-checker.jp/search/B0SVGSPC02/"
  );

  const modernResult = renderedParser.extractRenderedScore(modernDoc, "B0SVGSPC02");
  assert.equal(modernResult.ok, true);
  assert.equal(modernResult.score.suffix, "%");
  assert.deepEqual(
    modernResult.score.images.map((img) => img.src),
    ["data:image/png;base64,NINE", "data:image/png;base64,ZERO"]
  );

  // 3. Dangerous SVGs, real-sized SVG glyphs, or tiny external trackers alongside safe PNGs must still be rejected.
  const unsafeCases = [
    {
      src: "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%3E%3Cscript%3Ealert(1)%3C/script%3E%3C/svg%3E",
      style: "width:2px;height:2px;margin-right:-2px",
    },
    {
      src: "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20onload='alert(1)'/%3E",
      style: "width:2px;height:2px;margin-right:-2px",
    },
    {
      src: "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='2'%20height='2'%3E%3Ctext%3E5%3C/text%3E%3C/svg%3E",
      style: "width:2px;height:2px;margin-right:-2px",
    },
    {
      src: "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='24'%20height='30'%3E%3Cpath%20d='M0%200h20v20z'/%3E%3C/svg%3E",
      style: "width:24px;height:30px",
    },
    {
      src: "https://tracker.invalid/pixel.png",
      style: "width:2px;height:2px;margin-right:-2px",
    },
  ];

  for (const { src: unsafeSrc, style } of unsafeCases) {
    const unsafeDoc = parseDocument(
      `<!DOCTYPE html>
      <html lang="ja">
        <body>
          <div class="item-review-wrap">
            <div class="item-info">
              <div class="item-review-box">
                <div class="item-review-after">
                  <p class="item-rating"><span>
                    <img src="data:image/png;base64,SAFE" alt="4">
                    <img src="${unsafeSrc}" alt="" style="${style}">
                  </span>/5</p>
                </div>
                <div class="item-review-level">
                  <p class="item-rv-score">Amazonと同等のスコア</p>
                </div>
              </div>
            </div>
          </div>
        </body>
      </html>`
    );
    const unsafeResult = renderedParser.extractRenderedScore(unsafeDoc);
    assert.equal(unsafeResult.ok, false, `Expected rejection for ${unsafeSrc}`);
  }
});
