const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const knownAsins = ["B0921THFXZ", "B095JGJCC7"];
const retryDelaysMs = [1000, 3000];
const renderTimeoutMs = 30000;
const liveSmokeTestTimeoutMs =
  (retryDelaysMs.length + 1) * (renderTimeoutMs * 2) +
  retryDelaysMs.reduce((total, delayMs) => total + delayMs, 0) +
  10000;
const { PARSER_SCRIPT_FILES } = require("../background/rendered-score-client.js");
const parserScriptSource = PARSER_SCRIPT_FILES.map((relativeFile) =>
  fs.readFileSync(path.join(__dirname, "..", relativeFile), "utf8")
).join("\n;\n");

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function formatFailure(asin, result, error, diagnostics) {
  const parts = [`ASIN ${asin} live smoke failed.`];

  if (result) {
    parts.push(
      `Result: ${JSON.stringify({
        ok: result.ok,
        code: result.code,
        message: result.message,
        suffix: result.score ? result.score.suffix : null,
        imageCount: result.score ? result.score.images.length : null,
      })}`
    );
  }

  if (error) {
    parts.push(`Error: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (diagnostics) {
    parts.push(`Page: ${JSON.stringify(diagnostics)}`);
  }

  return parts.join(" ");
}

function isSupportedSuffix(value) {
  return value === "/5" || value === "%";
}

async function extractRenderedScore(page, asin) {
  return page.evaluate(
    ({ parserSource, asin: requestedAsin }) => {
      if (
        !window.RenderedScoreParser ||
        typeof window.RenderedScoreParser.extractRenderedScore !== "function"
      ) {
        (0, eval)(parserSource);
      }

      return window.RenderedScoreParser.extractRenderedScore(document, requestedAsin);
    },
    {
      parserSource: parserScriptSource,
      asin,
    }
  );
}

async function waitForRenderedScore(page, asin) {
  const startedAt = Date.now();
  let lastResult = null;

  while (Date.now() - startedAt < renderTimeoutMs) {
    const result = await extractRenderedScore(page, asin);
    if (result && result.ok) {
      return result;
    }

    lastResult = result;
    if (result && result.retryable) {
      await delay(250);
      continue;
    }

    return result;
  }

  return lastResult || {
    ok: false,
    code: "parse_error",
    message: "Timed out waiting for Sakura Checker to render the score.",
  };
}

async function runLiveSmokeWithRetry(asin) {
  let lastResult = null;
  let lastError = null;
  let lastDiagnostics = null;

  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    let browser = null;
    let page = null;
    let responseStatus = null;

    try {
      browser = await chromium.launch({ headless: true });
      page = await browser.newPage({
        locale: "ja-JP",
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
          "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
      });

      const response = await page.goto(`https://sakura-checker.jp/search/${asin}/`, {
        waitUntil: "domcontentloaded",
        timeout: renderTimeoutMs,
      });
      responseStatus = response ? response.status() : null;

      const result = await waitForRenderedScore(page, asin);
      lastResult = result;

      assert.equal(result.ok, true, formatFailure(asin, result));
      assert.equal(result.score.kind, "visual-image", formatFailure(asin, result));
      assert.equal(isSupportedSuffix(result.score.suffix), true, formatFailure(asin, result));
      assert.ok(result.score.images.length >= 1, formatFailure(asin, result));

      for (const image of result.score.images) {
        assert.match(image.src, /^data:image\//, formatFailure(asin, result));
      }

      return result;
    } catch (error) {
      lastError = error;

      if (page) {
        try {
          const bodyText = await page.locator("body").innerText({ timeout: 1000 });
          lastDiagnostics = {
            status: responseStatus,
            url: page.url(),
            title: await page.title(),
            body: bodyText.replace(/\s+/g, " ").slice(0, 500),
          };
        } catch (diagnosticError) {
          lastDiagnostics = {
            status: responseStatus,
            url: page.url(),
            error:
              diagnosticError instanceof Error
                ? diagnosticError.message
                : String(diagnosticError),
          };
        }
      }

      if (attempt === retryDelaysMs.length) {
        throw new Error(formatFailure(asin, lastResult, lastError, lastDiagnostics), {
          cause: error,
        });
      }

      await delay(retryDelaysMs[attempt]);
    } finally {
      if (browser) {
        await browser.close();
      }
    }
  }
}

for (const asin of knownAsins) {
  test(`live smoke returns rendered score images for ${asin}`, { timeout: liveSmokeTestTimeoutMs }, async () => {
    await runLiveSmokeWithRetry(asin);
  });
}
