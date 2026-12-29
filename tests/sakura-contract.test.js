const test = require("node:test");
const assert = require("node:assert/strict");

const asinUtils = require("../shared/asin-utils.js");
const contract = require("../shared/sakura-contract.js");
const scoreCacheModule = require("../background/score-cache.js");
const schedulerModule = require("../background/request-scheduler.js");

test("AsinUtils normalizes valid ASINs and rejects malformed values", () => {
  assert.equal(asinUtils.normalizeAsin(" b095jgjcc7 "), "B095JGJCC7");
  assert.equal(asinUtils.isValidAsin("B095JGJCC7"), true);
  assert.equal(asinUtils.normalizeAsin("B095JGJCC"), null);
  assert.equal(asinUtils.normalizeAsin("B095JGJCC77"), null);
  assert.equal(asinUtils.normalizeAsin("../B095JGJCC7"), null);
  assert.equal(asinUtils.buildAmazonProductUrl("b095jgjcc7"), "https://www.amazon.co.jp/dp/B095JGJCC7");
  assert.equal(asinUtils.buildAmazonProductUrl("invalid"), null);
});

test("AsinUtils.normalizeAmazonProductUrl enforces HTTPS Amazon origin and expected ASIN", () => {
  assert.equal(
    asinUtils.normalizeAmazonProductUrl("https://www.amazon.co.jp/dp/B095JGJCC7?th=1", "B095JGJCC7"),
    "https://www.amazon.co.jp/dp/B095JGJCC7?th=1"
  );
  assert.equal(
    asinUtils.normalizeAmazonProductUrl("https://www.amazon.co.jp/dp/B091BGMKYS", "B095JGJCC7"),
    null
  );
  assert.equal(
    asinUtils.normalizeAmazonProductUrl("https://evil.example/dp/B095JGJCC7", "B095JGJCC7"),
    null
  );
  assert.equal(
    asinUtils.normalizeAmazonProductUrl("http://www.amazon.co.jp/dp/B095JGJCC7", "B095JGJCC7"),
    null
  );
});

test("SakuraContract validates URLs and allows only raster data URIs or HTTPS Sakura images", () => {
  assert.equal(contract.buildDetailUrl("b095jgjcc7"), "https://sakura-checker.jp/search/B095JGJCC7/");
  assert.equal(
    contract.buildItemSearchUrl("B095JGJCC7"),
    "https://sakura-checker.jp/itemsearch/?word=QjA5NUpHSkNDNw=="
  );
  assert.equal(contract.buildDetailUrl("invalid"), null);
  assert.equal(contract.buildItemSearchUrl("invalid"), null);

  assert.equal(contract.isSakuraOriginUrl("https://sakura-checker.jp/search/B095JGJCC7/"), true);
  assert.equal(contract.isSakuraOriginUrl("http://sakura-checker.jp/search/B095JGJCC7/"), false);
  assert.equal(contract.isSakuraOriginUrl("https://evil.example/"), false);
  assert.equal(contract.isSakuraOriginUrl("javascript:alert(1)"), false);

  assert.equal(contract.resolveSakuraImageUrl("data:image/png;base64,AAAA"), "data:image/png;base64,AAAA");
  assert.equal(contract.resolveSakuraImageUrl("data:image/webp;base64,AAAA"), "data:image/webp;base64,AAAA");
  assert.equal(contract.resolveSakuraImageUrl("data:image/svg+xml;base64,PHN2Zz4="), null);
  assert.equal(contract.resolveSakuraImageUrl("data:image/svg+xml,<svg/>"), null);
  assert.equal(
    contract.resolveSakuraImageUrl(
      "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='2'%20height='2'/%3E"
    ),
    null
  );
  assert.equal(contract.resolveSakuraImageUrl("/images/rv_level03.png"), "https://sakura-checker.jp/images/rv_level03.png");
  assert.equal(contract.resolveSakuraImageUrl("https://evil.example/a.png"), null);

  assert.equal(contract.isSpacerImageSrc(contract.SPACER_GIF_SRC), true);
  assert.equal(
    contract.isSpacerImageSrc(
      "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='2'%20height='2'/%3E"
    ),
    true
  );
  assert.equal(
    contract.isSpacerImageSrc(
      `data:image/svg+xml;charset=utf-8;base64,${Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2" viewBox="0 0 2 2"></svg>'
      ).toString("base64")}`
    ),
    true
  );
  assert.equal(
    contract.isSpacerImageSrc(
      "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='12'%20height='12'%3E%3C!--%20noise%20--%3E%3Crect%20width='12'%20height='12'%20fill='none'/%3E%3C/svg%3E"
    ),
    true
  );
  assert.equal(
    contract.isSpacerImageSrc(
      "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='12'%20height='12'%3E%3Cg%20opacity='0'%3E%3Cpath%20d='M0%200h10v10z'/%3E%3C/g%3E%3C/svg%3E"
    ),
    true
  );
  assert.equal(
    contract.isSpacerImageSrc(
      "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='3'%20height='3'%3E%3Crect%20width='3'%20height='3'%20fill='%23ffffff'/%3E%3C/svg%3E"
    ),
    true
  );
  assert.equal(
    contract.isSpacerImageSrc(
      "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='24'%20height='30'%3E%3Cpath%20d='M0%200h20v20z'/%3E%3C/svg%3E"
    ),
    false
  );
  assert.equal(
    contract.isSpacerImageSrc(
      "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%3E%3Cpath%20d='M0%200h2v2z'/%3E%3C/svg%3E"
    ),
    false
  );
  assert.equal(
    contract.isPassiveSvgDataUri(
      "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2010%2010'%3E%3Crect%20width='10'%20height='10'%20fill='%23fff'/%3E%3C/svg%3E"
    ),
    true
  );
  assert.equal(
    contract.isSpacerImageSrc(
      "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='2'%20height='2'%3E%3Ctext%3E5%3C/text%3E%3C/svg%3E"
    ),
    false
  );
  assert.equal(
    contract.isPassiveSvgDataUri(
      "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='2'%20height='2'%3E%3Ctext%3E5%3C/text%3E%3C/svg%3E"
    ),
    false
  );
  assert.equal(
    contract.isSpacerImageSrc(
      "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%3E%3Cscript%3Ealert(1)%3C/script%3E%3C/svg%3E"
    ),
    false
  );
  assert.equal(
    contract.isSpacerImageSrc(
      "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20onload='alert(1)'/%3E"
    ),
    false
  );
  assert.equal(
    contract.isSpacerImageSrc(
      "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='2'%20height='2'%3E%3Cimage%20href='https://evil.example/x.png'/%3E%3C/svg%3E"
    ),
    false
  );
  assert.equal(contract.isSpacerImageSrc("data:image/svg+xml,%3Csvg%3E"), false);
  assert.equal(contract.isSpacerImageSrc("data:image/png;base64,AAAA"), false);
  assert.equal(contract.isSpacerImageSrc("https://tracker.invalid/pixel.png"), false);
});

test("ScoreCache expires stale entries and ignores invalid ASINs", async () => {
  const store = new Map();
  const removed = [];
  const cache = scoreCacheModule.createScoreCache({
    ttlMs: 1000,
    storage: {
      async get(key) {
        return store.get(key) || null;
      },
      async set(key, value) {
        store.set(key, value);
      },
      async remove(key) {
        removed.push(key);
        store.delete(key);
      },
    },
  });

  await cache.write("invalid", { ok: true });
  assert.equal(store.size, 0);

  await cache.write("B095JGJCC7", {
    ok: true,
    fetchedAt: new Date(Date.now() - 5000).toISOString(),
    score: { kind: "text", value: "4.50", suffix: "/5" },
    verdict: null,
  });

  const expired = await cache.read("B095JGJCC7");
  assert.equal(expired, null);
  assert.deepEqual(removed, ["score:B095JGJCC7"]);
});

test("RequestScheduler deduplicates matching keys and serializes distinct keys", async () => {
  const scheduler = schedulerModule.createRequestScheduler({
    minRequestIntervalMs: 0,
    maxRequestJitterMs: 0,
  });
  const order = [];
  let releaseFirst;

  const first = scheduler.schedule("B08FIRST00", async () => {
    order.push("start:first");
    await new Promise((resolve) => {
      releaseFirst = resolve;
    });
    order.push("end:first");
    return "first-result";
  });
  const duplicate = scheduler.schedule("B08FIRST00", async () => {
    order.push("unexpected-duplicate");
    return "dup";
  });
  const second = scheduler.schedule("B08SECOND0", async () => {
    order.push("start:second");
    return "second-result";
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(order, ["start:first"]);
  assert.equal(first, duplicate);

  releaseFirst();
  const [r1, r2, r3] = await Promise.all([first, duplicate, second]);
  assert.equal(r1, "first-result");
  assert.equal(r2, "first-result");
  assert.equal(r3, "second-result");
  assert.deepEqual(order, ["start:first", "end:first", "start:second"]);
});
