importScripts(
  "shared/asin-utils.js",
  "shared/sakura-contract.js",
  "background/score-cache.js",
  "background/request-scheduler.js",
  "background/rendered-score-client.js",
  "background/api-client.js"
);

function isAuthorizedSender(sender) {
  if (!sender || !sender.id) {
    return true;
  }

  const runtimeId =
    typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id
      ? chrome.runtime.id
      : null;
  return !runtimeId || sender.id === runtimeId;
}

function normalizeRequestAsin(rawAsin) {
  if (self.AsinUtils && typeof self.AsinUtils.normalizeAsin === "function") {
    return self.AsinUtils.normalizeAsin(rawAsin);
  }

  return typeof rawAsin === "string" && /^[A-Z0-9]{10}$/i.test(rawAsin.trim())
    ? rawAsin.trim().toUpperCase()
    : null;
}

function normalizeRequestProductUrl(rawProductUrl, asin) {
  if (!rawProductUrl) {
    return undefined;
  }

  if (self.AsinUtils && typeof self.AsinUtils.normalizeAmazonProductUrl === "function") {
    return self.AsinUtils.normalizeAmazonProductUrl(rawProductUrl, asin) || undefined;
  }

  return typeof rawProductUrl === "string" ? rawProductUrl : undefined;
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request?.action !== "checkSakuraScore" || !isAuthorizedSender(sender)) {
    return false;
  }

  const asin = normalizeRequestAsin(request.asin);
  if (!asin) {
    sendResponse({
      ok: false,
      code: "invalid_asin",
      message: "A valid Amazon ASIN is required.",
      sourceUrl: null,
    });
    return false;
  }

  const productUrl = normalizeRequestProductUrl(request.productUrl, asin);

  self.ApiClient.checkSakuraScore({
    asin,
    forceRefresh: request.forceRefresh === true,
    productUrl,
  })
    .then((result) => sendResponse(result))
    .catch((error) => {
      sendResponse({
        ok: false,
        code: "network_error",
        message: error instanceof Error ? error.message : "Unexpected background error.",
        sourceUrl: self.ApiClient.buildDetailUrl(asin),
      });
    });

  return true;
});

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});
