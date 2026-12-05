<h1 align="center">Komari Theme Stock</h1>

<p align="center">A stock-terminal-style theme for <a href="https://github.com/komari-monitor/komari">Komari</a> that puts VPS fleet status and per-node metric history in one view.</p>

<p align="center"><a href="./README.md">English</a> | <a href="./README.zh-CN.md">简体中文</a></p>

<p align="center">
  <a href="https://github.com/MR-MonkeyRay/komari-theme-stock/actions/workflows/ci.yml"><img src="https://github.com/MR-MonkeyRay/komari-theme-stock/actions/workflows/ci.yml/badge.svg" alt="CI status"></a> <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22C55E?style=flat-square" alt="MIT license"></a>
</p>

## Highlights

- **Find nodes that need attention.** Filter the dashboard to offline or high-load nodes, or search and sort the fleet. The node list shows current CPU, memory and disk usage alongside one-hour trends, live network rates and traffic totals.
- **Compare resource and network changes.** Open a node to compare CPU, memory, disk and one-minute load on synchronized charts. The CPU chart aligns with upload and download rates; configured probes show latency, packet loss and jitter by task.
- **Investigate reporting gaps.** Open a day on the availability strip to see estimated offline intervals. When chart history covers that day, jump to it and pin the start of the first gap.

## Quick Install

You need an existing Komari 1.4.3 or newer instance and administrator access. For a useful dashboard on first launch, have at least one node reporting to Komari.

### Import from GitHub (recommended)

1. In the Komari admin panel, open **Theme Management → Import Theme**.
2. Paste `https://github.com/MR-MonkeyRay/komari-theme-stock`, then select **Check → Confirm Import**. Komari downloads the theme ZIP from the latest release.

### Upload a ZIP

1. Download the `komari-theme-stock-<version>.zip` asset from [GitHub Releases](https://github.com/MR-MonkeyRay/komari-theme-stock/releases/latest), not GitHub’s **Source code** archive.
2. In the Komari admin panel, open **Theme Management → Upload Theme** and select the ZIP.

After either method, select **Set as Active Theme** on the **Komari Theme Stock** card.

## Quick Start

1. Open the Komari home page. In **All nodes**, search by node name, region or tag, then open a node.
2. Select a time range in the CPU chart. Move the crosshair to a spike to compare CPU usage with upload and download rates at the same time.
3. To investigate missing reports, select a day under **Availability**. If **Show in charts** is available, select it to line up the charts with the selected day and the first reporting gap, if any.

## Screenshots

![Desktop dashboard with nodes grouped by continent, resource trends, and live network rates](./docs/images/preview.png)

![Light and dark node details with CPU candlesticks, network latency, and daily availability](./docs/images/detail.png)

![Mobile views showing the node list, a selected day with offline intervals, and the start of a gap pinned in the charts](./docs/images/mobile.png)

## Settings and metric definitions

- **Site and visitor settings:** In Komari’s theme settings, administrators can choose how nodes are grouped (by continent by default, by Komari group, or not at all) and set site-wide defaults for rise/fall colors, chart type (candlestick or line), default time range, and live refresh interval. Visitors can override display preferences, switch language, and choose light or dark appearance; visitor choices are stored in the current browser and reset back to the site defaults.
- **High load:** An online node counts as high-load at CPU usage of at least 80% or memory usage of at least 90%. This count does not use the one-minute system load value.
- **Availability and traffic:** Daily availability is estimated from hourly report counts for up to 30 days, subject to Komari’s data retention. Traffic totals that cover only part of the requested period are marked with their start date.
- **Billing privacy:** The theme only shows billing details to signed-in viewers, but Komari’s public node API can still return prices for public nodes. Leave prices unset if they must stay private on a public site.

## Deployment tips

If you run Komari behind a reverse proxy, make sure `text/javascript` and `image/svg+xml` are included in your compression types (many default nginx configs only list `application/javascript`, leaving the theme’s JS bundle and flag SVGs uncompressed). Komari also serves theme assets without cache headers, so giving the content-hashed files under `/assets/` (`name-<8-char hash>.ext`) a long immutable cache avoids redownloading them on every visit.

For nginx, set `gzip_types` at the `http` or `server` level and add a location for hashed assets reusing your existing `proxy_pass`:

```nginx
# At http or server level
gzip on;
gzip_types text/plain text/css text/javascript application/javascript application/json image/svg+xml;

# Inside your server block
location ~* ^/assets/.+-[A-Za-z0-9_-]{8}\.(js|css|woff2|svg)$ {
    proxy_pass http://127.0.0.1:25774; # same upstream as your existing location; copy its proxy_set_header lines too
    add_header Cache-Control "public, max-age=31536000, immutable";
}
```

Note that `add_header` inside a `location` block replaces any `add_header` directives inherited from outer levels, so repeat any site-wide headers (such as HSTS) there if you use them.

If you place a CDN in front of Komari, check that `text/javascript` is enabled in its compression list.

## Local development

Use Node.js 26, as in [CI](./.github/workflows/ci.yml). From the repository root:

```bash
npm ci
npm run dev:mock
```

Open the address printed by Vite to see 23 public mock nodes without a Komari backend. Select **Log in** to see the simulated admin view, or visit `/__mock/logout` to return to the guest view.

To test edge cases seen on real sites, switch the mock scenario per browser via `/__mock/scenario/<name>` (sets a cookie and redirects to `/`) or visit `/__mock/scenario/default` to clear it:

- `short-retention`: reports `retention_days: 1` and trims metric history to 1 day (partial traffic sums, shorter availability strip and ranges).
- `private`: sets `private_site: true` and denies guest API calls until you sign in.
- `empty`: returns no nodes.
- `rpc-error`: fails `common:getNodesLatestStatus` with a server error so the load-error panel shows.
- `old-komari`: answers JSON-RPC `-32601` (Method not found) for `public:queryMetrics` and `public:getPingMetricStats`.

To develop against a running Komari backend, use the Vite proxy. Replace the address if your backend listens elsewhere:

```bash
VITE_API_TARGET=http://127.0.0.1:25774 npm run dev
```

To run the Playwright browser smoke tests against the mock fixture (install Chromium once with `npx playwright install chromium` if needed):

```bash
npm run build
npm run e2e
```

`npm run e2e` reuses an existing `dist/` build when one is present, so build first after local edits. On a machine without a local Playwright browser, set `PLAYWRIGHT_WS_ENDPOINT` to a remote Playwright browser server (and optionally `PLAYWRIGHT_PORT` to change the preview server port):

```bash
PLAYWRIGHT_WS_ENDPOINT=ws://127.0.0.1:5199/e2e npm run e2e
```

Run `npm run package` to build an installable archive at `release/komari-theme-stock-<version>.zip`. See the [Komari theme development guide](https://komari-document.pages.dev/dev/theme) for the package format.

## License

[MIT](./LICENSE)
