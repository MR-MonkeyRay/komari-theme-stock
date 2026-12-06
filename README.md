# Komari Theme Stock

[![CI](https://github.com/MR-MonkeyRay/komari-theme-stock/actions/workflows/ci.yml/badge.svg)](https://github.com/MR-MonkeyRay/komari-theme-stock/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/MR-MonkeyRay/komari-theme-stock)](https://github.com/MR-MonkeyRay/komari-theme-stock/releases/latest)
[![Komari](https://img.shields.io/badge/Komari-%3E%3D1.4.3-0EA5E9)](https://github.com/komari-monitor/komari)
[![License: MIT](https://img.shields.io/badge/License-MIT-22C55E)](./LICENSE)

**English** · [简体中文](./README.zh-CN.md)

**Komari Theme Stock** is a stock-terminal-style monitoring theme for [Komari](https://github.com/komari-monitor/komari) (`1.4.3+`). It provides a high-density fleet quote board, synchronized per-node OHLC candlestick and line charts, multi-target network latency views, and 30-day availability gap tracking.

[Features](#features) · [Installation](#installation) · [Usage & shortcuts](#usage-and-keyboard-shortcuts) · [Configuration](#configuration) · [Metric definitions](#metric-and-alert-definitions) · [Deployment](#deployment) · [Architecture](#architecture-and-project-layout) · [Development](#local-development-and-testing) · [Limitations](#limitations-and-privacy)

![Desktop fleet quote board grouped by continent with 1-hour sparklines, resource deltas, and live throughput](./docs/images/preview.png)

<details>
<summary>More screenshots (dark/light node detail drawer &amp; mobile views)</summary>

![Dark and light node detail views with CPU candlesticks, probe latency, and 30-day availability](./docs/images/detail.png)

![Mobile fleet watchlist, daily offline intervals, and a reporting gap pinned in synchronized charts](./docs/images/mobile.png)

</details>

## Features

- **Quote-board fleet overview**: Groups nodes by continent, Komari group, or a flat list; shows live CPU, memory, and disk usage alongside 1-hour sparklines and percentage-point deltas (`pp`) from the 1-hour mean, 1-minute load, real-time throughput, and monthly/cumulative traffic. Hovering or focusing a sorted list holds row order steady, and opening a drawer freezes the background board.
- **Synchronized multi-pane charts**: Aligns CPU, memory, disk, 1-minute system load (with a logical-core reference line and active swap overlay), and probe latency across `1h`, `6h`, `24h`, `3d`, and `7d` ranges with shared crosshairs, zoom windows, and timestamp pinning. Switch between OHLC candlesticks (`MA5`/`MA20`) and shaded bucket-average lines, and toggle the CPU sub-pane between throughput volume (`VOL`, with `MA5`/`MA10`) and `TCP`/`UDP` connections.
- **Multi-target latency and packet loss**: Plots per-task mean latency lines, single-target `min–max` spread bands, and `0–100%` packet-loss histograms, paired with raw-probe summary stats (latest, mean, min, max, jitter `σ`, and loss).
- **30-day availability and event inference**: Estimates daily availability and offline intervals from hourly sample counts across up to 30 local calendar days, jumps directly from any chart-covered day to its first reporting gap, and annotates sustained CPU rises, recoveries, memory peaks, and sample gaps.
- **Role-aware admin views**: Signed-in sessions unlock hidden nodes (with a one-click temporary hide chip for clean screenshots), billing and expiry tracking, masked `IPv4`/`IPv6` addresses (`203.0.•.•` / `2001:db8:…`) with reveal and copy buttons, agent versions, and offline notification status. The client strips agent tokens and backend credentials before caching.
- **Accessible, responsive, and localized**: Full keyboard navigation, screen-reader bucket readouts, `prefers-reduced-motion` support, dark/light/system palettes with View Transition cross-fade, and 11 on-demand locale chunks.

## Installation

**Prerequisites**: A running [Komari](https://github.com/komari-monitor/komari) `1.4.3` or newer instance (`1.6+` recommended for node `created_at` timestamps), administrator access, and at least one reporting node.

### Option 1: Import from GitHub (recommended)

Follow these steps in the Komari admin console:

1. Open **Theme Management → Import Theme**.
2. Enter `https://github.com/MR-MonkeyRay/komari-theme-stock` and select **Check → Confirm Import** to fetch the packaged ZIP from the latest release.
3. On the **Komari Theme Stock** card, select **Set as Active Theme**.

### Option 2: Upload a release ZIP

Follow these steps to install manually:

1. Download `komari-theme-stock-<version>.zip` from [GitHub Releases](https://github.com/MR-MonkeyRay/komari-theme-stock/releases/latest) (do not download GitHub's **Source code** archive).
2. In the Komari admin console, open **Theme Management → Upload Theme**, upload the ZIP, and select **Set as Active Theme**.

Open the Komari home page to verify that the fleet quote board loads and clicking a row opens `/instance/<uuid>`.

## Usage and keyboard shortcuts

Use the board and detail drawer together to isolate anomalies:

1. **Triage the fleet**: Click the **Offline** count or **High load** cell in the top overview strip to filter problem nodes, switch group tabs, click column headers to cycle sort (`natural → reverse → unsorted`, where `name` starts ascending and numeric columns start descending), or search by node name, region, ISO country code (`HK`, `DE`, `UK` → `GB`), `continent·country` code (`EU·DE`), 4-character UUID hash, group, or tag.
2. **Correlate resource spikes**: Open a node, pick a time range (`1h`–`7d`), and move the crosshair across a spike to compare CPU, upload/download volume (or `TCP`/`UDP` connections), memory, disk, system load, and probe latency at the same bucket. Click or press `Enter` on a bucket to pin that timestamp across all charts.
3. **Inspect reporting gaps**: Select a bar on the **Availability** strip to view that day's online ratio and estimated offline windows. If the day falls within retained chart history, select **Show in charts** to zoom all charts to that day and pin the start of its first gap.

### Keyboard shortcuts

| Context | Key | Action |
| :--- | :--- | :--- |
| Board | `/` | Focus the search box |
| Search box | `↓` / `Esc` | Jump to the first matching node row / clear search text (or blur when empty) |
| Board list | `↑` `↓` / `Enter` | Move between node rows / open the focused node drawer |
| Board or alert ticker | `Ctrl`/`⌘`/`Shift` + click or `Enter`, middle-click | Open the node detail page in a new browser tab |
| Node drawer | `[` / `]` | Step to the previous / next node in the board's order when opened |
| Focused chart | `←` `→` / `Enter` | Step across buckets with screen-reader readout / pin or unpin the current bucket |
| Availability strip | `←` `→` `Home` `End` | Move focus across daily bars (updates the expanded day card when open) |
| Node drawer | `Esc` | Close opened availability day, then clear pinned timestamp, then close the drawer |

### URL parameters

Board state syncs with the URL so you can bookmark or share filtered views and deep links:

- `/?q=<search>&g=<group>&f=offline|hot&sort=<key>-<asc|desc>` — `key` accepts `name`, `uptime`, `cpu`, `ram`, `disk`, `load`, `net`, `month`, `total`, or `seen`.
- `/instance/<uuid>` — opens the node drawer directly while preserving board query parameters for back navigation and `[` / `]` paging.

## Configuration

### Site settings (`komari-theme.json`)

Set site-wide defaults in the Komari admin console under **Theme Management → Settings** (served via `/api/public` under `theme_settings`):

| Key | Options | Default | Visitor override | Description |
| :--- | :--- | :--- | :--- | :--- |
| `groupBy` | `大洲`, `后台分组`, `不分组` | `大洲` | No | Groups board rows by continent, by each node's Komari `group` field (empty groups fall under **Ungrouped**), or as one flat list. |
| `redUp` | `true`, `false` | `true` | Yes | `true` sets East Asian colors (red rises, green falls); `false` sets Western colors (green rises, red falls). High-load alerts remain red in both modes. |
| `chartStyle` | `candle`, `line` | `candle` | Yes | Default detail chart style: `candle` (OHLC candlesticks) or `line` (shaded bucket-average line). |
| `defaultRange` | `1h`, `6h`, `24h`, `3d`, `7d` | `24h` | Yes | Default chart time window; clamps to the longest range covered by `cpu.usage` retention (`24h` minimum). |
| `refreshSeconds` | `1s`, `2s`, `5s`, `10s`, `30s` | `10s` | Yes | Polling interval for live node status (`common:getNodesLatestStatus`); pauses in background tabs and refetches on focus. |

### Browser preferences (`localStorage`)

Customize per-browser display options from the top-bar **Settings** panel, the detail chart-type toggle, and the theme switch:

| Storage key | Values | Description |
| :--- | :--- | :--- |
| `komari-theme-stock.prefs` | JSON (`{ state, version: 2 }`) | Persists only fields explicitly changed by the visitor (`redUp`, `chartStyle` from Settings or the detail header, `defaultRange`, numeric `refreshSeconds`, plus `showSparkline` and `showEvents`, both `true` by default; switching time ranges inside the drawer stays temporary). Selecting **Reset** clears overrides back to site defaults. |
| `komari-theme-stock.lang` | `zh-CN`, `zh-TW`, `en`, `ja`, `ko`, `ru`, `de`, `fr`, `es`, `pt-BR`, `id` (unset = auto) | UI language. Auto mode matches browser locale (`zh-Hant`/`zh-HK`/`zh-MO` → `zh-TW`, `pt-*` → `pt-BR`; `zh-TW` falls back to `zh-CN`, others to `en`). |
| `appearance` | `dark`, `light`, `system` | Color theme (`dark` when unset or storage is blocked). Shared with Komari's default theme. |

## Metric and alert definitions

| Metric or signal | Rule in source |
| :--- | :--- |
| **Usage levels** | Meters and cells turn amber at `>= 70%` and red at `>= 85%`. |
| **1h sparklines & live status** | Polls 60 `1h` `avg` buckets every `60s` (`>= 2` samples to draw; `>= 4` samples for `Δ = live − mean`, with flat deadbands of CPU `±0.5pp`, RAM `±0.8pp`, Disk `±1.0pp`). Live connection status turns `stale` after `max(6, refreshSeconds * 3)`s without a fresh status response. |
| **High-load node** | Online node with `CPU >= 80%` or `RAM >= 90%` (excludes `1m` load average and disk usage). |
| **Alert ticker** | Lists offline nodes, online nodes with `CPU >= 80%`, `RAM >= 85%`, or `Disk >= 85%`, and (when signed in) plans expiring within `<= expire_notification_lead_days` (default `7` days) or already expired. |
| **Traffic quota** | Shown when `traffic_limit > 0`, evaluated against current-month traffic by `traffic_limit_type` (`sum`, `max`, `min`, `up`, `down`); turns amber at `>= 75%` and red at `>= 90%`. |
| **Candlesticks & line** | Built from batched `max`/`min`/`last`/`avg` queries (`1h`: 60, `6h`: 72, `24h`: 144, `3d`: 144, `7d`: 168 buckets; refreshed every `max(30, refreshSeconds * 10)`s). `open = clamp(prevClose ?? avg, low, high)` and resets across empty buckets so gaps stay blank; isolated single-bucket samples with no adjacent samples render as dots on line/area series. |
| **Coverage & P95** | Coverage trims leading empty buckets before the window's first sample, divides completed non-empty buckets by completed slots (excluding a trailing bucket still filling), and rounds to the nearest percent. `P95` uses nearest-rank over bucket averages. |
| **Inferred events** | Up to 50 newest events: `rise` (`CPU close >= 80%` for 3 consecutive buckets), `fall` (`CPU close < 75%` for 2 consecutive buckets after `rise`), `high-mem` (peak of contiguous `RAM high >= 90%` buckets), `gap` (interior empty-bucket run), and `offline` (no live samples since last report). |
| **Daily availability** | Up to 30 local calendar days from `cpu.usage` sample counts relative to a sliding `±24h` median baseline (`>= 95%` counts as full; skips the oldest day and re-queries once to restore hourly buckets if Komari returns daily buckets across its 600h rollup boundary). Day grades (floored, never rounded up to `100%`): `ok >= 99.8%`, `brief >= 98%`, `partial >= 90%`, `severe < 90%`. |
| **Traffic sums** | Monthly (local calendar month) and cumulative (since `created_at`) upload/download totals integrate `bucket.value * bucket.count` from `traffic.up` and `traffic.down`. Sums truncated by retention display their start date. |
| **Probe latency** | Per-task lines (`avg`), single-target `min–max` spread band, and `0–100%` loss bars (per-bucket max across visible probes in **All** mode) from `ping.latency_ms` / `ping.loss`; summary stats (`latest`, `avg`, `min`, `max`, jitter `stddev`, `loss`) come from `public:getPingMetricStats`. |

## Deployment

### Reverse proxy compression and caching

Komari serves theme files without `Cache-Control` headers, and many default Nginx configurations omit `text/javascript` and `image/svg+xml` from `gzip_types`, leaving Vite's ES module bundles and flag SVGs uncompressed. Enable compression for both MIME types and set immutable caching on 8-character content-hashed `/assets/` files:

```nginx
# At http or server level
gzip on;
gzip_types text/plain text/css text/javascript application/javascript application/json image/svg+xml;

# Inside your server block
location ~* ^/assets/.+-[A-Za-z0-9_-]{8}\.(js|css|woff2|svg)$ {
    proxy_pass http://127.0.0.1:25774; # match your Komari upstream and copy its proxy_set_header directives
    add_header Cache-Control "public, max-age=31536000, immutable";
}
```

In Nginx, `add_header` inside a `location` block overrides outer `add_header` directives—repeat any site-wide response headers (such as HSTS or CSP) inside that block. If a CDN fronts Komari, enable `text/javascript` compression there as well.

### Sub-path deployment

The release ZIP uses `/` as its asset base. If Komari runs under a URL sub-path, build a custom package with `VITE_BASE_URL` (include leading and trailing slashes, and update the Nginx `/assets/` prefix to `^/monitor/assets/` if used):

```bash
VITE_BASE_URL=/monitor/ npm run package
```

## Architecture and project layout

Built as a client-side React 19 + TypeScript Vite SPA. At build time, `build/geo-plugin.ts` precomputes ISO-to-continent mappings (`virtual:geo/countries`) and the dotted world map SVG with projected country pins (`virtual:geo/world-map`) so `world-countries` and `dotted-map` stay out of the browser bundle. At runtime, the entry chunk renders the quote board first and lazy-loads `motion` layout features, the detail drawer, `lightweight-charts`, the world map, and inactive locales inside isolated `CrashBoundary` regions.

- **Public endpoints**: `GET /api/public`, and `POST /api/rpc2` (`public:getNodesInformation`, `common:getNodesLatestStatus`, `public:listMetricDefinitions`, `public:queryMetrics`, `public:getPublicPingTasks`, `public:getPingMetricStats`, `public:getMe`).
- **Signed-in endpoints** (invoked only when `public:getMe` confirms `logged_in: true`, cancelled and purged on logout): `admin:listClients`, `admin:listOfflineNotifications`, and `admin:getSettings`.

```text
komari-theme-stock/
├── build/geo-plugin.ts         # Build-time virtual modules for ISO continents and precomputed SVG world map
├── e2e/smoke.spec.ts           # Playwright Chromium smoke tests across desktop, mobile, and mock scenarios
├── mock/                       # Offline Komari 1.6.2 mock server (plugin.ts) and 24-node synthetic fixture
├── scripts/
│   ├── check-locales.mjs       # Validates all 11 locale JSONs against zh-CN keys, plurals, and placeholders
│   └── package-theme.mjs       # Packs dist/, komari-theme.json, and preview image into release/*.zip
├── src/
│   ├── components/             # TopBar, IndexStrip, StatusBar, QuoteBoard, Settings, CrashBoundary, detail/
│   ├── i18n/                   # i18next setup and 11 lazy-loaded locale bundles
│   ├── lib/                    # RPC client, React Query hooks (api/), OHLC/uptime/traffic/board models
│   └── styles/                 # Dark/light CSS tokens, OKLCH unit-magnitude tinting, responsive layouts
└── komari-theme.json           # Komari theme manifest and managed site configuration schema
```

## Local development and testing

Requires Node.js `^22.22.0 || ^24.0.0 || >=26.0.0` ([`.github/workflows/ci.yml`](./.github/workflows/ci.yml) runs Node.js `26`).

```bash
npm ci
npm run dev:mock
```

`npm run dev:mock` serves 23 public synthetic nodes plus 1 hidden admin node (`HKG-05`, expiring in 3 days) without a Komari backend:

- Select top-bar **Log in** (`/admin/login`) to switch to the simulated admin session, or visit `/__mock/logout` to return to guest view.
- Visit `/__mock/scenario/<name>` to set a per-browser edge-case cookie (`/__mock/scenario/default` resets; `/__mock/scenario` returns active and available scenarios as JSON):
  - `short-retention`: sets `retention_days: 1` and trims history to 24 hours (partial traffic markers and clamped ranges).
  - `private`: enables `private_site: true`, returns `401` to unauthenticated guests, and shows the login prompt.
  - `empty`: returns zero nodes.
  - `rpc-error`: returns `-32603` on `common:getNodesLatestStatus` to exercise the error and retry panel.
  - `old-komari`: returns `-32601` (`Method not found`) for `public:queryMetrics` and `public:getPingMetricStats` to exercise the version compatibility notice and chart error states.

### Scripts and environment variables

| Command | Description |
| :--- | :--- |
| `npm run dev:mock` | Start Vite dev server against the built-in offline mock API |
| `VITE_API_TARGET=http://127.0.0.1:25774 npm run dev` | Start Vite dev server proxying `/api` (HTTP + WebSocket, `Origin` stripped) and `/themes` to a live Komari instance (`VITE_HOST` sets bind host, default `127.0.0.1`) |
| `npm run lint` | Run Oxlint static checks (CI enforces `npm run lint -- --deny-warnings`) |
| `npm test` | Run Vitest unit suites (`src/`, `build/`, `mock/` under `TZ=Asia/Shanghai`) |
| `npm run i18n:check` | Verify all 11 locale files match `zh-CN` keys, plural forms, `{{placeholders}}`, and `<tags>` |
| `npm run build` | Run `tsc -b`, `check-locales.mjs`, and `vite build` into `dist/` |
| `npm run preview` | Preview the production `dist/` bundle locally via `vite preview` |
| `npm run e2e` | Run Playwright Chromium smoke tests against `vite preview --mode mock` (auto-builds if `dist/` is absent; run `npm run build` first after code edits; supports `PLAYWRIGHT_PORT`, default `5185`, and `PLAYWRIGHT_WS_ENDPOINT`) |
| `npm run package` | Build and create `release/komari-theme-stock-<version>.zip` ([theme package spec](https://komari-document.pages.dev/dev/theme)) |

On `main` pushes and manual dispatches, [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) runs lint, unit tests, packaging, and Playwright smoke tests, reads `version` from `komari-theme.json`, and publishes `release/komari-theme-stock-<version>.zip` as GitHub Release `v<version>` if that release tag does not exist yet (aborting if an unpublished draft for that tag is present). Bug reports and pull requests are welcome via [GitHub Issues](https://github.com/MR-MonkeyRay/komari-theme-stock/issues) after passing the checks above.

## Limitations and privacy

- **Public API billing visibility**: The UI hides billing tabs from unauthenticated visitors, but Komari's `public:getNodesInformation` endpoint still includes `price`, `currency`, `billing_cycle`, and `expired_at` in responses for public nodes. If billing figures must remain confidential, leave prices unset or enable private site mode in Komari.
- **Minimum Komari version**: Historical charts, sparklines, probe stats, and availability require Komari `1.4.3+` JSON-RPC metric store methods. On Komari `< 1.6` (where `NodeInfo.created_at` is absent), cumulative traffic starts from the oldest retained bucket (marked partial with `since <date>`), and nodes younger than 30 days under longer retention show pre-creation days as `0%` on the availability strip.
- **Read-only monitoring UI**: Configure nodes, probes, and notification rules in the Komari admin console; this theme is read-only.

## License

Released under the [MIT License](./LICENSE).
