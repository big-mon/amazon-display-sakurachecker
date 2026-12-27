const test = require("node:test");
const assert = require("node:assert/strict");

const renderedScoreClient = require("../background/rendered-score-client.js");

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function runSearchScript(details, options = {}) {
  const requestSubmitCalls = options.requestSubmitCalls || [];
  const submitCalls = options.submitCalls || [];
  const hasInput = options.hasInput !== false;
  const hasForm = options.hasForm !== false;
  const hasRequestSubmit = options.hasRequestSubmit !== false;
  const hasSubmit = options.hasSubmit !== false;

  const input = hasInput
    ? {
        value: "",
        setAttribute(name, value) {
          const normalizedValue = String(value);
          if (name === "value") {
            this.value = normalizedValue;
          }
        },
      }
    : null;
  const readInputValue = () => (input ? input.value : null);
  const form = hasForm
    ? {
        requestSubmit: hasRequestSubmit
          ? () => {
              requestSubmitCalls.push(readInputValue());
            }
          : undefined,
        submit: hasSubmit
          ? () => {
              submitCalls.push(readInputValue());
            }
          : undefined,
      }
    : null;
  const previousDocument = global.document;

  global.document = {
    querySelector(selector) {
      if (selector === "#urlsearchForm") {
        return input;
      }
      if (selector === "#searchForm") {
        return form;
      }
      return null;
    },
  };

  try {
    return details.func(...details.args);
  } finally {
    global.document = previousDocument;
  }
}

function installChromeStub({
  completeDelayMs = 0,
  parserInjectionResponder,
  scriptResponder,
  simulateUrlSearchReload = true,
  shouldSimulateSearchReload,
}) {
  const listeners = new Set();
  const tabs = new Map();
  const createCalls = [];
  const removeCalls = [];
  const requestSubmitCalls = [];
  const submitCalls = [];
  let nextTabId = 1;
  let parserInjectionCalls = 0;
  let extractCalls = 0;
  const executeDetails = [];

  global.chrome = {
    runtime: {
      lastError: null,
    },
    tabs: {
      create(createProperties, callback) {
        createCalls.push(createProperties);
        const tab = {
          id: nextTabId,
          status: "loading",
          url: createProperties.url,
        };
        nextTabId += 1;
        tabs.set(tab.id, tab);

        setTimeout(() => {
          tab.status = "complete";
          for (const listener of listeners) {
            listener(tab.id, { status: "complete" }, tab);
          }
        }, completeDelayMs);

        callback(tab);
      },
      get(tabId, callback) {
        callback(tabs.get(tabId) || null);
      },
      remove(tabId, callback) {
        removeCalls.push(tabId);
        tabs.delete(tabId);
        callback();
      },
      onUpdated: {
        addListener(listener) {
          listeners.add(listener);
        },
        removeListener(listener) {
          listeners.delete(listener);
        },
      },
    },
    scripting: {
      executeScript(details, callback) {
        executeDetails.push(details);
        if (Array.isArray(details.files)) {
          parserInjectionCalls += 1;
          const injectionErrorMessage =
            typeof parserInjectionResponder === "function"
              ? parserInjectionResponder(details, parserInjectionCalls)
              : null;
          global.chrome.runtime.lastError = injectionErrorMessage
            ? { message: injectionErrorMessage }
            : null;
          callback([{ result: null }]);
          global.chrome.runtime.lastError = null;
          return;
        }
        extractCalls += 1;
        if (
          simulateUrlSearchReload &&
          Array.isArray(details.args) &&
          details.args.length === 1 &&
          typeof details.args[0] === "string" &&
          (typeof shouldSimulateSearchReload === "function"
            ? shouldSimulateSearchReload(details.args[0])
            : Boolean(details.args[0] && details.args[0].trim()))
        ) {
          const tab = tabs.get(details.target.tabId);
          if (tab) {
            tab.status = "loading";
            for (const listener of listeners) {
              listener(tab.id, { status: "loading" }, tab);
            }

            setTimeout(() => {
              tab.status = "complete";
              for (const listener of listeners) {
                listener(tab.id, { status: "complete" }, tab);
              }
            }, completeDelayMs);
          }
        }
        callback([
          {
            result: scriptResponder(details, extractCalls, {
              requestSubmitCalls,
              submitCalls,
            }),
          },
        ]);
      },
    },
  };

  return {
    createCalls,
    removeCalls,
    requestSubmitCalls,
    submitCalls,
    get extractCalls() {
      return extractCalls;
    },
    get parserInjectionCalls() {
      return parserInjectionCalls;
    },
    executeDetails,
    cleanup() {
      delete global.chrome;
    },
  };
}

test("fetchRenderedScore creates a temporary tab, polls, and closes it on success", async () => {
  const stub = installChromeStub({
    scriptResponder(_details, callCount) {
      if (callCount === 1) {
        return {
          ok: false,
          code: "not_ready",
          message: "Loading",
          retryable: true,
        };
      }

      return {
        ok: true,
        score: {
          kind: "visual-image",
          images: [{ src: "data:image/png;base64,AAAA", alt: "4" }],
          suffix: "/5",
        },
        verdict: null,
      };
    },
  });

  try {
    const result = await renderedScoreClient.fetchRenderedScore({
      asin: "B095JGJCC7",
      sourceUrl: "https://sakura-checker.jp/search/B095JGJCC7/",
      timeoutMs: 200,
      pollIntervalMs: 1,
    });

    assert.equal(result.ok, true);
    assert.equal(result.score.suffix, "/5");
    assert.equal(stub.createCalls.length, 1);
    assert.equal(stub.createCalls[0].active, false);
    assert.equal(stub.removeCalls.length, 1);
    assert.ok(stub.extractCalls >= 2);
    assert.deepEqual(stub.executeDetails[0].files, [...renderedScoreClient.PARSER_SCRIPT_FILES]);
    assert.deepEqual(stub.executeDetails[1].args, ["B095JGJCC7"]);
  } finally {
    stub.cleanup();
  }
});

test("fetchRenderedScore retries transient parser injection failures before polling", async () => {
  const stub = installChromeStub({
    parserInjectionResponder(_details, callCount) {
      if (callCount === 1) {
        return "The tab is still navigating.";
      }

      return null;
    },
    scriptResponder() {
      return {
        ok: true,
        score: {
          kind: "visual-image",
          images: [{ src: "data:image/png;base64,AAAA", alt: "4" }],
          suffix: "/5",
        },
        verdict: null,
      };
    },
  });

  try {
    const result = await renderedScoreClient.fetchRenderedScore({
      asin: "B095JGJCC7",
      sourceUrl: "https://sakura-checker.jp/search/B095JGJCC7/",
      timeoutMs: 200,
      pollIntervalMs: 1,
    });

    assert.equal(result.ok, true);
    assert.equal(stub.parserInjectionCalls, 2);
    assert.equal(stub.extractCalls, 1);
  } finally {
    stub.cleanup();
  }
});

test("fetchRenderedScore polls for the score with its own wait after parser injection", async () => {
  const stub = installChromeStub({
    parserInjectionResponder(_details, callCount) {
      if (callCount === 1) {
        return "The tab is still navigating.";
      }

      return null;
    },
    scriptResponder() {
      return {
        ok: true,
        score: {
          kind: "visual-image",
          images: [{ src: "data:image/png;base64,AAAA", alt: "4" }],
          suffix: "/5",
        },
        verdict: null,
      };
    },
  });

  try {
    const result = await renderedScoreClient.fetchRenderedScore({
      asin: "B095JGJCC7",
      sourceUrl: "https://sakura-checker.jp/search/B095JGJCC7/",
      timeoutMs: 200,
      renderTimeoutMs: 50,
      pollIntervalMs: 1,
    });

    assert.equal(result.ok, true);
    assert.equal(stub.parserInjectionCalls, 2);
    assert.equal(stub.extractCalls, 1);
  } finally {
    stub.cleanup();
  }
});

test("fetchRenderedScore closes the temporary tab after a render timeout", async () => {
  const stub = installChromeStub({
    scriptResponder() {
      return {
        ok: false,
        code: "not_ready",
        message: "Still loading",
        retryable: true,
      };
    },
  });

  try {
    const result = await renderedScoreClient.fetchRenderedScore({
      asin: "B095JGJCC7",
      sourceUrl: "https://sakura-checker.jp/search/B095JGJCC7/",
      timeoutMs: 25,
      pollIntervalMs: 1,
    });

    assert.equal(result.ok, false);
    assert.equal(result.code, "parse_error");
    assert.equal(stub.removeCalls.length, 1);
    assert.ok(stub.extractCalls > 1);
  } finally {
    stub.cleanup();
  }
});

test("fetchRenderedScore returns terminal extraction errors without retrying forever", async () => {
  const stub = installChromeStub({
    scriptResponder() {
      return {
        ok: false,
        code: "parse_error",
        message: "Broken markup",
        retryable: false,
      };
    },
  });

  try {
    const result = await renderedScoreClient.fetchRenderedScore({
      asin: "B095JGJCC7",
      sourceUrl: "https://sakura-checker.jp/search/B095JGJCC7/",
      timeoutMs: 200,
      pollIntervalMs: 1,
    });

    assert.equal(result.ok, false);
    assert.equal(result.code, "parse_error");
    assert.equal(result.message, "Broken markup");
    assert.equal(stub.removeCalls.length, 1);
    assert.equal(stub.extractCalls, 1);
  } finally {
    stub.cleanup();
  }
});

test("fetchRenderedScore returns the detail score from the same tab before URL search submits", async () => {
  const stub = installChromeStub({
    scriptResponder() {
      return {
        ok: true,
        score: {
          kind: "visual-image",
          images: [{ src: "data:image/png;base64,AAAA", alt: "4" }],
          suffix: "/5",
        },
        verdict: null,
      };
    },
  });

  try {
    const result = await renderedScoreClient.fetchRenderedScore({
      asin: "B0BJDY6D1W",
      sourceUrl: "https://sakura-checker.jp/search/B0BJDY6D1W/",
      urlSearchProductUrl: "https://www.amazon.co.jp/dp/B0BJDY6D1W",
      timeoutMs: 200,
      pollIntervalMs: 1,
    });

    assert.equal(result.ok, true);
    assert.equal(stub.createCalls.length, 1);
    assert.equal(stub.extractCalls, 1);
    assert.deepEqual(stub.executeDetails[0].files, [...renderedScoreClient.PARSER_SCRIPT_FILES]);
    assert.deepEqual(stub.executeDetails[1].args, ["B0BJDY6D1W"]);
    assert.deepEqual(stub.requestSubmitCalls, []);
    assert.deepEqual(stub.submitCalls, []);
  } finally {
    stub.cleanup();
  }
});

test("fetchRenderedScore can trigger a Sakura Checker product URL search after the detail read fails", async () => {
  const stub = installChromeStub({
    scriptResponder(details, callCount, submissionState) {
      if (
        Array.isArray(details.args) &&
        details.args.length === 1 &&
        typeof details.args[0] === "string" &&
        /amazon\.co\.jp\/dp\/B0BJDY6D1W/.test(details.args[0])
      ) {
        return runSearchScript(details, {
          requestSubmitCalls: submissionState.requestSubmitCalls,
          submitCalls: submissionState.submitCalls,
        });
      }

      if (callCount === 1) {
        return {
          ok: false,
          code: "not_found",
          message: "The product was not found on Sakura Checker.",
          retryable: false,
        };
      }

      return {
        ok: true,
        score: {
          kind: "visual-image",
          images: [{ src: "data:image/png;base64,BBBB", alt: "4" }],
          suffix: "/5",
        },
        verdict: null,
      };
    },
  });

  try {
    const result = await renderedScoreClient.fetchRenderedScore({
      asin: "B0BJDY6D1W",
      sourceUrl: "https://sakura-checker.jp/search/B0BJDY6D1W/",
      urlSearchProductUrl: "https://www.amazon.co.jp/dp/B0BJDY6D1W",
      timeoutMs: 200,
      pollIntervalMs: 1,
    });

    assert.equal(result.ok, true);
    assert.equal(stub.extractCalls, 3);
    assert.deepEqual(stub.executeDetails[0].files, [...renderedScoreClient.PARSER_SCRIPT_FILES]);
    assert.deepEqual(stub.executeDetails[1].args, ["B0BJDY6D1W"]);
    assert.deepEqual(stub.executeDetails[2].args, ["https://www.amazon.co.jp/dp/B0BJDY6D1W"]);
    assert.deepEqual(stub.executeDetails[3].files, [...renderedScoreClient.PARSER_SCRIPT_FILES]);
    assert.deepEqual(stub.executeDetails[4].args, ["B0BJDY6D1W"]);
    assert.deepEqual(stub.requestSubmitCalls, ["https://www.amazon.co.jp/dp/B0BJDY6D1W"]);
  } finally {
    stub.cleanup();
  }
});

test("fetchRenderedScore drains the reload wait when URL search submission fails", async () => {
  const stub = installChromeStub({
    simulateUrlSearchReload: false,
    scriptResponder(details, callCount) {
      if (
        Array.isArray(details.args) &&
        details.args.length === 1 &&
        typeof details.args[0] === "string" &&
        /amazon\.co\.jp\/dp\/B0BJDY6D1W/.test(details.args[0])
      ) {
        return {
          ok: false,
          message: "The Sakura Checker search form is not available.",
        };
      }

      if (callCount === 1) {
        return {
          ok: false,
          code: "not_found",
          message: "The product was not found on Sakura Checker.",
          retryable: false,
        };
      }

      return {
        ok: true,
        score: {
          kind: "visual-image",
          images: [{ src: "data:image/png;base64,AAAA", alt: "4" }],
          suffix: "/5",
        },
        verdict: null,
      };
    },
  });
  const unhandledRejections = [];
  const onUnhandledRejection = (error) => {
    unhandledRejections.push(error);
  };
  process.on("unhandledRejection", onUnhandledRejection);

  try {
    await assert.rejects(
      renderedScoreClient.fetchRenderedScore({
        asin: "B0BJDY6D1W",
        sourceUrl: "https://sakura-checker.jp/search/B0BJDY6D1W/",
        urlSearchProductUrl: "https://www.amazon.co.jp/dp/B0BJDY6D1W",
        timeoutMs: 25,
        pollIntervalMs: 1,
      }),
      /search form is not available/
    );

    await delay(40);
    assert.deepEqual(unhandledRejections, []);
  } finally {
    process.removeListener("unhandledRejection", onUnhandledRejection);
    stub.cleanup();
  }
});

test("fetchRenderedScore falls back to form.submit when requestSubmit is unavailable", async () => {
  const stub = installChromeStub({
    scriptResponder(details, callCount, submissionState) {
      if (
        Array.isArray(details.args) &&
        details.args.length === 1 &&
        typeof details.args[0] === "string" &&
        /amazon\.co\.jp\/dp\/B0BJDY6D1W/.test(details.args[0])
      ) {
        return runSearchScript(details, {
          requestSubmitCalls: submissionState.requestSubmitCalls,
          submitCalls: submissionState.submitCalls,
          hasRequestSubmit: false,
        });
      }

      if (callCount === 1) {
        return {
          ok: false,
          code: "not_found",
          message: "The product was not found on Sakura Checker.",
          retryable: false,
        };
      }

      return {
        ok: true,
        score: {
          kind: "visual-image",
          images: [{ src: "data:image/png;base64,AAAA", alt: "4" }],
          suffix: "/5",
        },
        verdict: null,
      };
    },
  });

  try {
    const result = await renderedScoreClient.fetchRenderedScore({
      asin: "B0BJDY6D1W",
      sourceUrl: "https://sakura-checker.jp/search/B0BJDY6D1W/",
      urlSearchProductUrl: "https://www.amazon.co.jp/dp/B0BJDY6D1W",
      timeoutMs: 200,
      pollIntervalMs: 1,
    });

    assert.equal(result.ok, true);
    assert.deepEqual(stub.requestSubmitCalls, []);
    assert.deepEqual(stub.submitCalls, ["https://www.amazon.co.jp/dp/B0BJDY6D1W"]);
  } finally {
    stub.cleanup();
  }
});

test("fetchRenderedScore rejects non-Sakura source URLs before creating a tab", async () => {
  const stub = installChromeStub({
    scriptResponder() {
      return { ok: true };
    },
  });

  try {
    await assert.rejects(
      renderedScoreClient.fetchRenderedScore({
        asin: "B095JGJCC7",
        sourceUrl: "https://evil.example/search/B095JGJCC7/",
        timeoutMs: 100,
        pollIntervalMs: 1,
      }),
      /non-Sakura Checker URL/
    );
    assert.equal(stub.createCalls.length, 0);
  } finally {
    stub.cleanup();
  }
});

test("fetchRenderedScore rejects non-Amazon product URLs before creating a tab", async () => {
  const stub = installChromeStub({
    scriptResponder() {
      return { ok: true };
    },
  });

  try {
    await assert.rejects(
      renderedScoreClient.fetchRenderedScore({
        asin: "B095JGJCC7",
        sourceUrl: "https://sakura-checker.jp/search/B095JGJCC7/",
        urlSearchProductUrl: "https://evil.example/dp/B095JGJCC7",
        timeoutMs: 100,
        pollIntervalMs: 1,
      }),
      /non-Amazon product URL/
    );
    assert.equal(stub.createCalls.length, 0);
  } finally {
    stub.cleanup();
  }
});

test("fetchRenderedScore fails fast when the temporary tab is closed during navigation", async () => {
  const removedListeners = new Set();
  const updatedListeners = new Set();
  const removeCalls = [];

  global.chrome = {
    runtime: { lastError: null },
    tabs: {
      create(createProperties, callback) {
        const tab = { id: 42, status: "loading", url: createProperties.url };
        callback(tab);
        setTimeout(() => {
          for (const listener of removedListeners) {
            listener(tab.id);
          }
        }, 5);
      },
      get(_tabId, callback) {
        callback({ id: 42, status: "loading" });
      },
      remove(tabId, callback) {
        removeCalls.push(tabId);
        callback();
      },
      onUpdated: {
        addListener(listener) {
          updatedListeners.add(listener);
        },
        removeListener(listener) {
          updatedListeners.delete(listener);
        },
      },
      onRemoved: {
        addListener(listener) {
          removedListeners.add(listener);
        },
        removeListener(listener) {
          removedListeners.delete(listener);
        },
      },
    },
    scripting: {
      executeScript(_details, callback) {
        callback([{ result: null }]);
      },
    },
  };

  try {
    const startedAt = Date.now();
    await assert.rejects(
      renderedScoreClient.fetchRenderedScore({
        asin: "B095JGJCC7",
        sourceUrl: "https://sakura-checker.jp/search/B095JGJCC7/",
        timeoutMs: 5000,
        pollIntervalMs: 1,
      }),
      /tab was closed/
    );
    assert.ok(Date.now() - startedAt < 1000);
    assert.deepEqual(removeCalls, [42]);
    assert.equal(updatedListeners.size, 0);
    assert.equal(removedListeners.size, 0);
  } finally {
    delete global.chrome;
  }
});
