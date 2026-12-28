# AGENTS.md

## Start here

- Use Node.js 24 LTS for local checks and packaging, matching CI and deployment.
- Before running Node-based checks, install from the committed lockfile with `npm ci`.
- Live or extension E2E work: before the first run in an environment, install its browser with `npx playwright install chromium`.
- Product behavior or `README.md` changes: read [README.md](./README.md).
- Packaging or release work: read [DEPLOYMENT.md](./DEPLOYMENT.md).
- Browser UI or integration changes: read [tests/manual-browser-check.md](./tests/manual-browser-check.md).
- Privacy, permissions, storage, or external communication changes: treat [PRIVACY_POLICY.md](./PRIVACY_POLICY.md) as the authoritative data-handling document and read [manifest.json](./manifest.json).
- Treat [package.json](./package.json) as the script/dependency source of truth and [manifest.json](./manifest.json) as the extension permission/runtime declaration.
- Keep developer workflow and verification guidance in this file; keep `README.md` focused on product behavior, user-facing claims, and pointers to the authoritative development and release documents.

## Repository layout

This is a Chrome Manifest V3 extension with no bundler; scripts share globals in load order.

- [manifest.json](./manifest.json): MV3 manifest declaring `storage` and `scripting` permissions, `https://sakura-checker.jp/*` host permission, service worker [background.js](./background.js), and `https://www.amazon.co.jp/*` content scripts.
- Content scripts (loaded in `manifest.json` order on `window`): [shared/asin-utils.js](./shared/asin-utils.js) (`AsinUtils`) -> [shared/sakura-contract.js](./shared/sakura-contract.js) (`SakuraContract`) -> [content/asin-extractor.js](./content/asin-extractor.js) (`AsinExtractor`) -> [content/ui-display.js](./content/ui-display.js) (`UiDisplay`) -> [content/sakura-checker.js](./content/sakura-checker.js) (`SakuraChecker`) -> [content.js](./content.js).
- Background service worker: [background.js](./background.js) loads [shared/asin-utils.js](./shared/asin-utils.js) (`AsinUtils`) -> [shared/sakura-contract.js](./shared/sakura-contract.js) (`SakuraContract`) -> [background/score-cache.js](./background/score-cache.js) (`ScoreCache`) -> [background/request-scheduler.js](./background/request-scheduler.js) (`RequestScheduler`) -> [background/rendered-score-client.js](./background/rendered-score-client.js) (`RenderedScoreClient`) -> [background/api-client.js](./background/api-client.js) (`ApiClient`) via `importScripts`.
- Tab-injected parser: [background/parser/parser-config.js](./background/parser/parser-config.js) (`SakuraParserConfig`, internal `extractionMode`: `"dom-first"` default or `"geometry-first"`), [background/parser/dom-visibility.js](./background/parser/dom-visibility.js) (`SakuraDomVisibility`), [background/parser/page-status.js](./background/parser/page-status.js) (`SakuraPageStatus`), [background/parser/extractors.js](./background/parser/extractors.js) (`SakuraScoreExtractors`), [background/parser/geometry-extractor.js](./background/parser/geometry-extractor.js) (`SakuraGeometryExtractor`), and [background/rendered-score-parser.js](./background/rendered-score-parser.js) (`RenderedScoreParser`) are not imported into the service worker; [background/rendered-score-client.js](./background/rendered-score-client.js) injects them (after `shared/asin-utils.js` and `shared/sakura-contract.js`) into temporary サクラチェッカー tabs via `chrome.scripting.executeScript` using `PARSER_SCRIPT_FILES`.
- Module and test loading: `shared/*.js`, `background/*.js`, and `background/parser/*.js` expose UMD exports for direct `require()` in Node tests; [background.js](./background.js), [content.js](./content.js), and `content/*.js` are executed in `node:vm` by [tests/background-flow.test.js](./tests/background-flow.test.js) and [tests/content-flow.test.js](./tests/content-flow.test.js). Parser unit tests parse static HTML fixtures with `happy-dom` (with script/external loading disabled).
- `tests/`: deterministic tests are listed explicitly in [package.json](./package.json) `scripts.test` because `tests/` also holds live/opt-in files ([tests/integration.test.js](./tests/integration.test.js), [tests/browser-compare.test.js](./tests/browser-compare.test.js)). Adding a new deterministic test file requires adding it to `scripts.test`. Fixtures live in `tests/fixtures.js` and `tests/fixtures/rendered-*.html`; manual checks live in [tests/manual-browser-check.md](./tests/manual-browser-check.md).
- `scripts/`: [create-extension-zip.js](./scripts/create-extension-zip.js) and [sync-version.js](./scripts/sync-version.js) handle packaging; [run-extension-e2e.js](./scripts/run-extension-e2e.js) and [run-browser-compare.js](./scripts/run-browser-compare.js) wrap browser checks; [upload-chrome-web-store.js](./scripts/upload-chrome-web-store.js) is invoked by CI deployment.
- Packaging allowlist: [scripts/create-extension-zip.js](./scripts/create-extension-zip.js) bundles `manifest.json`, `background.js`, `content.js`, `LICENSE`, `background/`, `content/`, `icons/`, and `shared/`. Adding a new top-level runtime file or directory requires updating both [scripts/create-extension-zip.js](./scripts/create-extension-zip.js) and [tests/extension-zip.test.js](./tests/extension-zip.test.js).
- Workflows: [.github/workflows/ci.yml](./.github/workflows/ci.yml) runs `npm ci` and `npm test` on PRs and pushes to `main` on Node 24; [.github/workflows/deploy.yml](./.github/workflows/deploy.yml) checks `package.json` version changes, runs `npm test` and `npm run zip`, and uploads via [scripts/upload-chrome-web-store.js](./scripts/upload-chrome-web-store.js).

## Runtime flow

Amazon content scripts extract the product ASIN and render the panel, then message `background.js`. The service worker checks the TTL-controlled local cache and, on a miss, opens an inactive サクラチェッカー tab to inspect rendered results: Base64-ASIN `itemsearch`, detail page, and—only when required—the Amazon product-URL fallback. The temporary tab is closed after inspection.

## Invariants and safety boundaries

- Keep external communication limited to サクラチェッカー. Never send Amazon page/review bodies or add telemetry.
- Preserve product-page-only score fetching and panel rendering; content scripts may load on other Amazon.co.jp pages but must remain inert there. Preserve cache validation/TTL, request coordination, temporary-tab cleanup, and cached-only `再取得` behavior.
- Do not broaden `manifest.json` permissions or host access without explicit justification.
- Keep deterministic gates free of live-site assumptions. `test:browser-compare` is opt-in investigation, never a required gate.
- Avoid runtime changes for documentation, CI, packaging, or dependency-only tasks.

## Commands

`package.json` is the source of truth for npm scripts:

| Command | Network | Purpose |
| --- | --- | --- |
| `npm ci` | Registry | Install dev dependencies from `package-lock.json` |
| `npx playwright install chromium` | Download | Install Playwright Chromium before live or E2E checks |
| `npm test` | Offline | Run all deterministic unit, flow, and ZIP packaging tests (CI gate) |
| `npm run test:package` | Offline | Run ZIP packaging and version-sync tests ([tests/extension-zip.test.js](./tests/extension-zip.test.js)) |
| `npm run test:live` | Live | Run serial Playwright smoke tests against サクラチェッカー ([tests/integration.test.js](./tests/integration.test.js)) |
| `npm run test:e2e-extension` | Live | Load the extension in Playwright Chromium against Amazon.co.jp ([scripts/run-extension-e2e.js](./scripts/run-extension-e2e.js)); writes screenshots to `output/playwright/` |
| `npm run test:browser-compare` | Live | Opt-in CDP pixel comparison ([scripts/run-browser-compare.js](./scripts/run-browser-compare.js)); never a required gate |
| `npm run test:deploy` | Live | Run `npm test`, `npm run test:live`, and `npm run test:e2e-extension` |
| `npm run sync-version` | Offline | Synchronize `manifest.json` `version` from `package.json` |
| `npm run zip` | Offline | Run `sync-version` and write `extension.zip` to repository root |

`npm run test:e2e-extension` supports `SAKURA_E2E_ASIN`, `SAKURA_E2E_URL`, `SAKURA_E2E_TIMEOUT_MS`, `SAKURA_E2E_EXPECT_SUFFIX`, and `PW_EXTENSION_HEADLESS=0`.

## Change verification

Apply every matching row. Verification is complete only when every required command and relevant manual scenario has passed or is explicitly reported as skipped with its reason and residual risk.

| Change | Required verification |
| --- | --- |
| Docs/manual checks only | Resolve every changed relative link; verify every changed command against `package.json` or workflows; trace every changed behavior, privacy, permission, storage, and network claim to code or `manifest.json` |
| JS/runtime or deterministic fixtures | `npm test` |
| Dependency/lockfile | `npm ci`, `npm test`, `npm audit`, `npm audit --omit=dev` |
| ZIP packaging implementation | `npm run test:package` (also included in `npm test`) |
| Live parser behavior | `npm run test:live` |
| Extension UI/integration | `npm run test:e2e-extension` plus relevant manual scenarios |
| Release/package workflow | `npm run test:deploy`, then `npm run zip` only when packaging is intended |

`npm run zip` synchronizes `manifest.json` from the `package.json` version and writes `extension.zip`. A `package.json` version change pushed to `main` triggers the deployment workflow, so do not bump versions or run release steps unless requested.

## Completion report

List changed files and runtime impact. Report verification as explicit pass and skip counts; name every command/scenario, and give a reason and residual risk for each skip. Do not commit unless asked.
