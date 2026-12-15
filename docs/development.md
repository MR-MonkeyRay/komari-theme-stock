# Development and architecture

[← README](../README.md) · **English** ·
[简体中文](./development.zh-CN.md) · [Reference](./reference.md)

This guide covers local development, mock edge-case testing, build
architecture, Komari API usage, and packaging for
[Komari Theme Stock](../README.md).

## Local setup and offline mock server

Local builds require Node.js 22.22+ (22.x), 24.x, or 26+
(`^22.22.0 || ^24.0.0 || >=26.0.0` in `package.json`; CI runs on Node.js 26):

```bash
npm ci
npm run dev:mock
```

`npm run dev:mock` runs Vite with an in-process Komari 1.6.2 mock plugin
(`mock/plugin.ts`), serving 23 public nodes and 1 hidden admin node (`HKG-05`,
expiring in 3 days) without a Komari backend:

- Select **Log in** in the top bar (`/admin/login`) to switch to the simulated
  admin session, or visit `/__mock/logout` to return to the guest view.
- Visit `/__mock/scenario/<name>` to set a per-browser scenario cookie and
  redirect back to `/`. Visit `/__mock/scenario/default` to reset, or
  `/__mock/scenario` to inspect the active scenario as JSON:
  - `short-retention`: sets `retention_days: 1` and trims metric history to 24
    hours so partial-traffic badges and clamped ranges appear.
  - `private`: enables `private_site: true` and returns HTTP 401 to signed-out
    visitors, showing the **Log in to view** prompt.
  - `empty`: returns an empty node list.
  - `rpc-error`: fails `common:getNodesLatestStatus` with JSON-RPC `-32603` to
    exercise the load-error panel and retry flow.
  - `old-komari`: returns JSON-RPC `-32601` (`Method not found`) on
    `public:queryMetrics` and `public:getPingMetricStats` to exercise the
    Komari 1.4.3+ compatibility banner and chart retry states.

## Developing against a live Komari server

`npm run dev` proxies `/api` (HTTP and WebSocket, with the browser `Origin`
header stripped) and `/themes` to `http://127.0.0.1:25774` by default. Set
`VITE_API_TARGET` if your Komari server listens elsewhere:

```bash
VITE_API_TARGET=http://127.0.0.1:25774 npm run dev
```

## Scripts and environment variables

| Script | Purpose |
| --- | --- |
| `npm run dev:mock` | Start Vite against the built-in offline mock API |
| `npm run dev` | Start Vite and proxy `/api` and `/themes` to `VITE_API_TARGET` |
| `npm run lint` | Run Oxlint checks (CI enforces `-- --deny-warnings`) |
| `npm test` | Run Vitest unit tests under `TZ=Asia/Shanghai` |
| `npm run i18n:check` | Check all 11 locale files against `zh-CN` keys and placeholders |
| `npm run build` | Run `tsc -b`, `check-locales.mjs`, and `vite build` into `dist/` |
| `npm run preview` | Preview the production `dist/` build locally |
| `npm run e2e` | Run Playwright Chromium smoke tests against `vite preview --mode mock` |
| `npm run package` | Build and pack `release/komari-theme-stock-<version>.zip` |

| Environment variable | Default | Used by | Purpose |
| --- | :---: | --- | --- |
| `VITE_API_TARGET` | `http://127.0.0.1:25774` | `npm run dev` | Upstream Komari origin for `/api` and `/themes` |
| `VITE_HOST` | `127.0.0.1` | `npm run dev`, `dev:mock` | Dev server bind address |
| `VITE_BASE_URL` | `/` | `npm run build`, `package` | Public base path (with leading and trailing `/`) |
| `PLAYWRIGHT_PORT` | `5185` | `npm run e2e` | Local port for the mock preview server |
| `PLAYWRIGHT_WS_ENDPOINT` | — | `npm run e2e` | Remote Playwright WebSocket endpoint |

### Browser smoke tests

If you run browser tests locally, install Playwright's Chromium binary once:

```bash
npx playwright install chromium
npm run build
npm run e2e
```

`npm run e2e` builds automatically only when `dist/index.html` is missing, so
re-run `npm run build` after local source edits before running `npm run e2e`.

## Architecture and project layout

The theme is a client-side React 19 and TypeScript app bundled with Vite.

- **Build-time geo compilation:** `build/geo-plugin.ts` precomputes
  ISO-to-continent tables (`virtual:geo/countries`) and the dotted world-map
  SVG with projected country coordinates (`virtual:geo/world-map`) so
  `world-countries` and `dotted-map` never ship to browsers.
- **Lazy runtime chunks:** The entry bundle renders the quote board first, then
  loads `motion` layout animations, the node detail drawer,
  `lightweight-charts`, the world map, and non-active locales on demand inside
  isolated `CrashBoundary` wrappers.
- **Komari API boundaries:**
  - Public requests: `GET /api/public`, plus `POST /api/rpc2` calls to
    `public:getNodesInformation`, `common:getNodesLatestStatus`,
    `public:listMetricDefinitions`, `public:queryMetrics`,
    `public:getPublicPingTasks`, `public:getPingMetricStats`, and
    `public:getMe`.
  - Signed-in requests (enabled only after `public:getMe` confirms
    `logged_in: true`): `admin:listClients`, `admin:listOfflineNotifications`,
    and `admin:getSettings`. The client strips sensitive fields (`token` and
    notification credentials) before caching, and logging out cancels in-flight
    admin queries and purges privileged caches immediately.

```text
komari-theme-stock/
├── build/geo-plugin.ts      # Build-time continent map and dotted SVG world map
├── docs/                    # Reference docs, dev guide, and preview images
├── e2e/smoke.spec.ts        # Playwright Chromium desktop/mobile smoke suite
├── mock/                    # Offline Komari 1.6.2 mock server and 24-node data
├── scripts/
│   ├── check-locales.mjs    # Verifies 11 locale JSONs match zh-CN keys/plurals
│   └── package-theme.mjs    # Packs dist/, manifest, and preview into release/
├── src/
│   ├── components/          # Chrome, QuoteBoard, Settings, and detail/ panels
│   ├── i18n/                # i18next loader and 11 lazy locale bundles
│   ├── lib/                 # RPC client, React Query hooks, and metric models
│   └── styles/              # Dark/light tokens, OKLCH unit tints, layouts
└── komari-theme.json        # Komari theme manifest and site settings schema
```

## Packaging, CI, and contributing

Run the full check suite locally before opening a pull request:

```bash
npm run lint -- --deny-warnings
npm test
npm run package
npm run e2e
```

`scripts/package-theme.mjs` packs only `dist/`, `komari-theme.json`, and
`docs/images/preview.png` into `release/komari-theme-stock-<version>.zip` (per
the [Komari theme package spec](https://komari-document.pages.dev/dev/theme)),
so Markdown files under `docs/` don't add weight to release archives.

In [`.github/workflows/ci.yml`](../.github/workflows/ci.yml), pull requests,
pushes to `main`, and manual dispatches run the four checks above on Node.js
26. On `main`, if `komari-theme.json` carries a `version` with no matching
`v<version>` GitHub Release yet, CI publishes the packaged ZIP automatically
(and aborts if an unpublished draft release for that tag already exists).
Report bugs or propose changes via
[GitHub Issues](https://github.com/MR-MonkeyRay/komari-theme-stock/issues).
