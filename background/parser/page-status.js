(function (root, factory) {
  const exportsObject = factory(
    root.SakuraDomVisibility,
    typeof module !== "undefined" && module.exports ? require("./dom-visibility.js") : null
  );
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObject;
  }
  root.SakuraPageStatus = exportsObject;
})(typeof self !== "undefined" ? self : globalThis, function (globalVisibility, nodeVisibility) {
  const Visibility = globalVisibility || nodeVisibility;
  const BLOCKED_PATH_PATTERN = /\/error\/(?:accessdenied|forbidden|blocked|captcha)\//i;
  const NOT_FOUND_PATH_PATTERN = /\/error\/notfound\//i;
  const ITEM_SEARCH_PATH_PATTERN = /\/itemsearch\/?/i;
  const PAGE_SHELL_SELECTOR = '.item-review-wrap, .sakuraBlock, #searchForm, [name="searchitem"]';
  const LOADING_SIGNAL_SELECTOR = ".loader, .loading, .item-review-wrap, .sakuraBlock";

  function createFailure(code, message, retryable) {
    return {
      ok: false,
      code,
      message,
      retryable,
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

  function hasSakuraPageShell(context) {
    return Boolean(context.root.querySelector(PAGE_SHELL_SELECTOR));
  }

  function detectBlockedPathname(context) {
    if (BLOCKED_PATH_PATTERN.test(currentPathname(context))) {
      return createFailure("blocked", "Sakura Checker temporarily blocked the request.", false);
    }

    return null;
  }

  function detectBlockedPageBody(context) {
    const pageText = Visibility.normalizeText(
      Visibility.extractVisibleText(context, context.root.body || context.root)
    );
    if (!pageText.includes("The request is blocked.")) {
      return null;
    }

    if (hasSakuraPageShell(context) && pageText.length > 500) {
      return null;
    }

    return createFailure("blocked", "Sakura Checker temporarily blocked the request.", false);
  }

  function detectMissingProduct(context) {
    if (NOT_FOUND_PATH_PATTERN.test(currentPathname(context))) {
      return createFailure("not_found", "The product was not found on Sakura Checker.", false);
    }

    return null;
  }

  function detectUrlSearchRequired(context) {
    if (!ITEM_SEARCH_PATH_PATTERN.test(currentPathname(context))) {
      return null;
    }

    const bodyText = Visibility.normalizeText(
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
    const hasLoadingSignals = Boolean(context.root.querySelector(LOADING_SIGNAL_SELECTOR));

    return createFailure(
      hasLoadingSignals ? "not_ready" : "parse_error",
      hasLoadingSignals
        ? "Rendered Sakura Checker score is not available yet."
        : "Could not locate a rendered Sakura Checker score.",
      hasLoadingSignals
    );
  }

  return {
    createFailure,
    currentPathname,
    hasSakuraPageShell,
    detectBlockedPathname,
    detectBlockedPageBody,
    detectMissingProduct,
    detectUrlSearchRequired,
    buildFallbackResult,
  };
});
