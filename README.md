<p align="center">
  <a href="#komari-theme-stock"><img src="./public/favicon.svg" width="64" height="64" alt="Komari Theme Stock logo"></a>
</p>

<h1 align="center">Komari Theme Stock</h1>

<p align="center">
  A stock-terminal theme for
  <a href="https://github.com/komari-monitor/komari">Komari</a> (1.4.3+) that
  puts VPS fleet status, synchronized per-node metric history, probe latency,
  and 30-day availability in one view.
</p>

<p align="center">
  <a href="https://github.com/MR-MonkeyRay/komari-theme-stock/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/MR-MonkeyRay/komari-theme-stock/ci.yml?branch=main&style=flat-square&label=CI" alt="CI status"></a>
  <a href="https://github.com/MR-MonkeyRay/komari-theme-stock/releases/latest"><img src="https://img.shields.io/github/v/release/MR-MonkeyRay/komari-theme-stock?style=flat-square&label=Release" alt="Latest release"></a>
  <a href="https://github.com/komari-monitor/komari"><img src="https://img.shields.io/badge/Komari-%3E%3D1.4.3-0EA5E9?style=flat-square" alt="Komari >= 1.4.3"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22C55E?style=flat-square" alt="MIT license"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="#highlights">Highlights</a> ·
  <a href="#installation">Installation</a> ·
  <a href="#quick-start-and-shortcuts">Quick&nbsp;start</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#settings-and-notes">Settings</a> ·
  <a href="#deployment">Deployment</a> ·
  <a href="#local-development">Local&nbsp;dev</a> |
  <a href="./docs/reference.md">Reference</a> ·
  <a href="./docs/development.md">Dev&nbsp;guide</a>
</p>

<p align="center">
  <img src="./docs/images/preview.png" alt="Desktop dashboard with nodes grouped by continent, 1-hour trend lines, and live network rates" width="100%">
  <br>
  <sub>Desktop board in dark mode (shown in Simplified Chinese; 11 UI languages
  included): continent tabs, 1-hour trend lines, and live throughput across 23
  nodes.</sub>
</p>

## Highlights

- **Find nodes that need attention.** Filter the board to offline or high-load
  nodes, group rows by continent or Komari group, and sort or search the fleet.
  Each row pairs current CPU, memory, and disk usage with 1-hour trend lines,
  live network speed, and traffic totals.
- **Compare resource spikes and latency on one timeline.** Open a node to line
  up CPU (candlesticks or line, paired with network speed or TCP/UDP
  connections), memory, disk, 1-minute load, and multi-target ping across `1h`
  to `7d` ranges.
- **Investigate reporting gaps over 30 days.** Select any day on the
  availability strip to inspect estimated offline windows. When chart history
  covers that day, jump straight to it and pin the start of the first gap.
- **Keep admin details out of public views.** Sign in to see hidden nodes (with
  a temporary hide toggle for screenshots), billing countdowns, masked
  IPv4/IPv6 addresses with reveal and copy actions, and offline notice status.

## Installation

You need [Komari][komari-url] 1.4.3 or newer (1.6+ recommended), administrator
access, and at least one reporting node for live data.

### Import from GitHub (recommended)

Import the latest release directly from the Komari admin panel:

1. Open **Theme Management → Import Theme**.
2. Paste `https://github.com/MR-MonkeyRay/komari-theme-stock` and select
   **Check → Confirm Import**. Komari downloads the prebuilt ZIP from the
   latest release.
3. On the **Komari Theme Stock** card, select **Set as Active Theme**.

### Upload a release ZIP

If your Komari server can't reach GitHub, upload the archive manually:

1. Download `komari-theme-stock-<version>.zip` from
   [GitHub Releases][release-url]. Don't use GitHub's **Source code**
   archive—it doesn't contain the built assets.
2. In the Komari admin panel, open **Theme Management → Upload Theme**, upload
   the ZIP, and select **Set as Active Theme**.

## Quick start and shortcuts

Explore the fleet from the board or drill into a single node:

1. On the home page, click the offline count under **Nodes · online / offline**
   or click **High load** in the top overview strip to filter the list, click
   column headers to sort, or press <kbd>/</kbd> to search by node name,
   region, country code (`HK`, `DE`), group, or tag.
2. Open a node and pick a time range (`1h` to `7d`). Move the crosshair across
   a spike to compare CPU, traffic, memory, disk, load, and ping at the same
   timestamp; click a chart (or step with <kbd>←</kbd> <kbd>→</kbd> and press
   <kbd>Enter</kbd>) to pin that bucket.
3. Select a bar under **Availability** to inspect a day's uptime and offline
   intervals. If **Show in charts** appears, select it to zoom all charts to
   that day and pin its first gap.

| Where | Key | Action |
| --- | :---: | --- |
| Board | <kbd>/</kbd> | Focus the search box |
| Search box | <kbd>↓</kbd> | Jump to the first matching node |
| Board list | <kbd>↑</kbd> <kbd>↓</kbd> then <kbd>Enter</kbd> | Move across rows and open the node drawer |
| Node drawer | <kbd>[</kbd> or <kbd>]</kbd> | Step to the previous or next node |
| Focused chart | <kbd>←</kbd> <kbd>→</kbd> then <kbd>Enter</kbd> | Step across periods and pin or unpin a timestamp |
| Node drawer | <kbd>Esc</kbd> | Close day details, clear a pin, or close the drawer |

Filter, sort, and drawer URLs stay in sync for sharing and bookmarks. See the
[settings and metrics reference](./docs/reference.md) for all shortcuts, search
tokens, and URL query parameters.

## Screenshots

<p align="center">
  <img src="./docs/images/detail.png" alt="Light and dark node detail views with CPU candlesticks, network latency, and daily availability" width="100%">
  <br>
  <sub>Light and dark node detail drawers: synchronized CPU candlesticks,
  multi-carrier ping, memory/disk/load history, and daily availability.</sub>
</p>

<p align="center">
  <img src="./docs/images/mobile.png" alt="Mobile views showing the node list, daily offline intervals, and a pinned reporting gap" width="100%">
  <br>
  <sub>Mobile workflow: browse the node list (01), inspect daily offline
  windows (02), and pin the start of the first reporting gap (03).</sub>
</p>

## Settings and notes

Administrators configure site-wide defaults in the Komari admin panel under
**Theme Management → Settings**:

| Key | Default | Overridable | What it controls |
| --- | :---: | :---: | --- |
| `groupBy` | `大洲` | No | Grouping: `大洲` (continent), `后台分组` (Komari group), or `不分组` (flat list) |
| `redUp` | `true` | Yes | Rise/fall colors: `true` for red rises, `false` for green rises (alerts stay red) |
| `chartStyle` | `candle` | Yes | Default detail chart style: `candle` (OHLC) or `line` (period average) |
| `defaultRange` | `24h` | Yes | Default time range (`1h`, `6h`, `24h`, `3d`, `7d`), clamped to metric retention |
| `refreshSeconds` | `10s` | Yes | Live polling interval (`1s`, `2s`, `5s`, `10s`, `30s`); pauses in background tabs |

Visitors can toggle **Dark**, **Light**, or **Auto** appearance in the top bar
and click **Settings** (**Display settings**) to pick from 11 UI languages or
override display preferences. Choices stay in the current browser, and
**Reset** restores the site's display defaults.

Keep these limitations in mind:

- **High-load count:** An online node counts as high-load at CPU ≥ 80% or
  memory ≥ 90%. One-minute load average and disk usage aren't part of this
  count.
- **Billing privacy:** The theme hides billing tabs unless you're signed in,
  but Komari's public node endpoint still returns price and expiry fields for
  public nodes. If billing fields must stay private, leave prices blank or turn
  on private site mode in Komari.
- **Komari versions:** Charts, trend lines, probe stats, and 30-day
  availability require Komari 1.4.3+. We recommend Komari 1.6+ so new nodes
  include `created_at` timestamps for cumulative traffic and availability start
  dates.

For exact alert thresholds, candlestick and availability formulas, and browser
storage keys, see the [settings and metrics reference](./docs/reference.md).

## Deployment

Komari doesn't send `Cache-Control` headers for theme assets, and many default
Nginx configs omit `text/javascript` and `image/svg+xml` from `gzip_types`,
leaving the JS bundle and flag SVGs uncompressed. Add both MIME types and cache
the content-hashed files under `/assets/` as immutable:

```nginx
# At http or server level
gzip on;
gzip_types text/plain text/css text/javascript application/javascript
           application/json image/svg+xml;

# Inside your server block (reuse your Komari upstream and proxy_set_header)
location ~* ^/assets/.+-[A-Za-z0-9_-]{8}\.(js|css|woff2|svg)$ {
    proxy_pass http://127.0.0.1:25774;
    add_header Cache-Control "public, max-age=31536000, immutable";
}
```

Adding `add_header` inside an Nginx `location` block drops outer `add_header`
directives, so repeat any site-wide headers (such as HSTS or CSP) in that
block. If you put a CDN in front of Komari, enable `text/javascript`
compression there too.

If you host Komari under a URL sub-path, build a custom ZIP with leading and
trailing slashes in `VITE_BASE_URL` (and adjust the Nginx `/assets/` prefix to
match):

```bash
VITE_BASE_URL=/monitor/ npm run package
```

## Local development

Use Node.js 22.22+ (22.x), 24.x, or 26+ ([CI](./.github/workflows/ci.yml) uses
Node.js 26):

```bash
npm ci
npm run dev:mock
```

Open `http://127.0.0.1:5173` to preview 23 public mock nodes and 1 hidden admin
node without a Komari backend. Run `npm run package` to build an installable
archive at `release/komari-theme-stock-<version>.zip` (see the
[Komari theme guide][theme-docs]).

Run `npm run lint` and `npm test` before submitting changes. For live-backend
proxying, mock scenarios, Playwright smoke tests, and architecture details, see
the [development and architecture guide](./docs/development.md). Bug reports
and pull requests are welcome via [GitHub Issues][issues-url].

## License

[MIT](./LICENSE)

[release-url]: https://github.com/MR-MonkeyRay/komari-theme-stock/releases/latest
[komari-url]: https://github.com/komari-monitor/komari
[theme-docs]: https://komari-document.pages.dev/dev/theme
[issues-url]: https://github.com/MR-MonkeyRay/komari-theme-stock/issues
