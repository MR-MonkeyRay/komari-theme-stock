# Settings, metrics, and URL reference

[← README](../README.md) · **English** ·
[简体中文](./reference.zh-CN.md) · [Development](./development.md)

This reference covers site settings, browser storage, metric calculations,
alert thresholds, keyboard navigation, and URL parameters for
[Komari Theme Stock](../README.md).

## Site settings (`komari-theme.json`)

Komari serves managed theme settings from `/api/public` under `theme_settings`.
Administrators edit them in **Theme Management → Settings**:

| Key | Options | Default | Overridable |
| --- | --- | :---: | :---: |
| `groupBy` | `大洲`, `后台分组`, `不分组` | `大洲` | No |
| `redUp` | `true`, `false` | `true` | Yes |
| `chartStyle` | `candle`, `line` | `candle` | Yes |
| `defaultRange` | `1h`, `6h`, `24h`, `3d`, `7d` | `24h` | Yes |
| `refreshSeconds` | `1s`, `2s`, `5s`, `10s`, `30s` | `10s` | Yes |

- **`groupBy`** (**Group nodes by**): Sets row grouping: `大洲` groups by
  continent from each node's country or flag, `后台分组` uses each node's Komari
  `group` field (empty values fall under **Ungrouped**), and `不分组` renders a
  single flat table.
- **`redUp`** (**Red rises by default**): Sets rise/fall colors: `true` uses
  East Asian colors (red rises, green falls) and `false` uses Western colors
  (green rises, red falls). High-load alerts stay red in both modes.
- **`chartStyle`** (**Default chart type**): Sets the default detail chart mode:
  `candle` renders OHLC candlesticks and `line` renders shaded bucket-average
  lines.
- **`defaultRange`** (**Default time range**): Sets the initial detail window.
  If Komari's `cpu.usage` retention is shorter than the configured range, the
  theme clamps to the longest covered range (`1h` through `24h` are always
  offered).
- **`refreshSeconds`** (**Default live refresh interval**): Controls live
  polling for `common:getNodesLatestStatus`. Polling pauses while the browser
  tab is hidden and refetches on window focus.

## Browser storage (`localStorage`)

Visitor overrides apply only to the current browser:

| Storage key | Default when unset | Purpose |
| --- | :---: | --- |
| `komari-theme-stock.prefs` | `{}` (site defaults) | Visitor display overrides (`version: 2`) |
| `komari-theme-stock.lang` | Auto (browser locale) | Active UI language code |
| `appearance` | `dark` | Theme mode (`dark`, `light`, or `system`) |

- **`komari-theme-stock.prefs`:** Stores only settings explicitly changed by
  the visitor (`redUp`, `chartStyle`, `defaultRange`, numeric `refreshSeconds`,
  plus visitor-only `showSparkline` and `showEvents`, which both default to
  `true`). Switching **Candles** or **Line** in the detail drawer's **CPU
  usage** chart bar also updates `chartStyle` here, while switching time ranges
  inside the drawer applies only until the drawer closes. Selecting **Reset**
  clears all display overrides (leaving UI language and appearance unchanged).
- **`komari-theme-stock.lang`:** Accepts `zh-CN`, `zh-TW`, `en`, `ja`, `ko`,
  `ru`, `de`, `fr`, `es`, `pt-BR`, or `id`. In auto mode, `zh-Hant`, `zh-HK`,
  and `zh-MO` resolve to `zh-TW` (other `zh-*` tags resolve to `zh-CN`), `pt-*`
  resolves to `pt-BR`, `zh-TW` falls back to `zh-CN`, and unsupported locales
  fall back to `en`.
- **`appearance`:** Shares this key with Komari's default theme and falls back
  to `dark` when unset or when browser storage access is blocked.

## Alert and color thresholds

| Signal | Amber warning | Red alert | Scope and notes |
| --- | --- | --- | --- |
| Resource cells | ≥ 70% | ≥ 85% | CPU, memory, and disk meters and percentages on the board |
| High-load count | CPU ≥ 80% or RAM ≥ 90% | — | Top overview count (online nodes only; excludes 1m load and disk) |
| Detail top banner | — | CPU ≥ 80% | Live CPU readout at the top of an online node's detail drawer |
| Status-bar ticker | CPU ≥ 80%, RAM ≥ 85%, Disk ≥ 85%, or expiring soon | Offline or expired | Expiring soon applies when auto-renew is off; expiry requires sign-in |
| Monthly quota | ≥ 75% | ≥ 90% | Shown when `traffic_limit > 0` |

Plan expiry alerts in the status bar use Komari's
`expire_notification_lead_days` setting (default 7 days). Plans within that
window (`0 < daysLeft <= leadDays`) show as neutral info when `auto_renewal` is
enabled and amber warning otherwise; expired plans (`daysLeft <= 0`) show in
red.

## Metric calculations

### 1-hour trend lines and live connection state

The board polls 60 one-minute `avg` buckets over the last hour every 60 seconds
for `cpu.usage`, `memory.used`, and `disk.used` (paused while a node drawer is
open or when **1-hour trend lines** is turned off).

- A sparkline renders once at least 2 samples exist; the delta (`live - mean`,
  in percentage points, pp) renders once at least 4 samples exist.
- Small moves stay neutral inside per-metric deadbands: ±0.5 pp for CPU,
  ±0.8 pp for memory, and ±1.0 pp for disk.
- The connection indicator switches from **Live** to **Stale** in the top bar
  (and from **Connected** to **Data is stale** in the footer) if more than
  `max(6, refreshSeconds * 3)` seconds pass without a fresh
  `common:getNodesLatestStatus` response.

### Candlesticks, line charts, coverage, and P95

Detail charts batch `max`, `min`, `last`, and `avg` queries across fixed target
bucket counts and refresh every `max(30, refreshSeconds * 10)` seconds:

| Range | Target buckets | Bucket width |
| :---: | :---: | :---: |
| `1h` | 60 | 1 minute |
| `6h` | 72 | 5 minutes |
| `24h` | 144 | 10 minutes |
| `3d` | 144 | 30 minutes |
| `7d` | 168 | 1 hour |

- **Candle open derivation:** Each bucket sets `close = last` (falling back to
  `avg`) and `open = clamp(prevClose ?? avg, low, high)`. Empty buckets reset
  `prevClose` so reporting gaps stay blank instead of bridging across outages.
- **Isolated samples:** Single-bucket samples with empty neighbors on both
  sides (including edge buckets) render a dot marker on line and area series so
  brief reports don't disappear.
- **Moving averages:** The CPU chart plots MA5 and MA20 on closing values (MA20
  only in **Line** mode), and the **Speed** sub-pane plots MA5 and MA10,
  resetting across gaps wider than 1.5 buckets. Phone viewports (860 px and
  narrower) hide MA5 on both panes.
- **Coverage and P95:** Coverage (**Coverage** in the chart header) drops
  leading empty buckets before the window's first sample and any incomplete
  trailing bucket, then divides non-empty buckets by completed slots (rounded
  to the nearest percent). P95 uses nearest-rank over bucket averages.

### Inferred node events

The **Node events** panel lists up to the 50 newest events inferred from
chart buckets and live status:

- **Rise:** CPU `close >= 80%` for 3 consecutive buckets.
- **Fall:** CPU `close < 75%` for 2 consecutive buckets after a rise.
- **Mem high:** Peak bucket within a contiguous run of memory `high >= 90%`.
- **Gap:** Contiguous empty buckets strictly between reported samples.
- **Offline:** Offline node with no live samples since its last report.

### 30-day daily availability

Komari doesn't store a separate online/offline event log, so the theme
estimates availability from hourly `cpu.usage` sample counts across up to 30
local calendar days:

- The theme compares each bucket against a sliding ±24-hour median full-bucket
  sample count so agent report-interval changes adapt within a day. Buckets
  reaching at least 95% of baseline count as 100% online.
- If a query crosses Komari's 600-hour hourly rollup cutoff and returns daily
  buckets (`interval_seconds >= 86400`), the client skips the oldest day and
  re-queries once to restore hourly resolution.
- Daily and overall summary percentages round down (`Math.floor`) so non-zero
  downtime never reaches 100%. Grades: **Normal** (≥ 99.8%), **Brief outage**
  (≥ 98%), **Partial outage** (≥ 90%), and **Major outage** (< 90%).
- On Komari versions earlier than 1.6 (where `NodeInfo.created_at` is absent),
  nodes added less than 30 days ago on a server with longer metric retention
  show pre-creation days as 0%.

### Traffic totals, quotas, and probe latency

- **Monthly and total traffic:** Sums `traffic.up` and `traffic.down` as
  `bucket.value * bucket.count` over the browser's local calendar month and
  since `created_at` (or since the oldest retained bucket on Komari earlier
  than 1.6, labeled **since `<date>`**).
- **Quota progress:** Evaluates current-month traffic against `traffic_limit`
  using `traffic_limit_type` (`sum`, `max`, `min`, `up`, or `down`).
- **Probe latency:** Plots per-task `avg` lines, a **Min–max** spread band when
  one target is selected, and 0–100% packet-loss bars (using the per-bucket
  maximum across visible tasks in **All** mode). Range stats (`latest`, `avg`,
  `min`, `max`, jitter `stddev`, and `loss`) come from
  `public:getPingMetricStats`.

## Search, keyboard shortcuts, and URLs

### Board search tokens

The search box matches case-insensitively against:

- Node name, region label, Komari group, and tags
- ISO 3166-1 alpha-2 country code (`HK`, `DE`; `UK` maps to `GB`)
- Continent and country prefix (`EU·DE`, `AS·HK`)
- 4-character short UUID hash shown on each row (such as `7C74`)

Clicking a sortable column header cycles through natural direction (`asc` for
name, `desc` for numeric columns), reverse direction, and default order.
Hovering the list or focusing a row with the keyboard holds the current row
order steady across background refreshes.

### Full keyboard shortcuts

| Context | Shortcut | Action |
| --- | :---: | --- |
| Board | <kbd>/</kbd> | Focus the search box |
| Search box | <kbd>↓</kbd> | Move focus to the first matching row |
| Search box | <kbd>Esc</kbd> | Clear search text, or blur when already empty |
| Board rows | <kbd>↑</kbd> <kbd>↓</kbd> | Move focus between node rows |
| Board rows | <kbd>Enter</kbd> | Open the focused node's detail drawer |
| Row or alert ticker | <kbd>Ctrl</kbd>/<kbd>⌘</kbd>/<kbd>Shift</kbd> + click or <kbd>Enter</kbd> | Open node details in a new browser tab (middle-click also works) |
| Node drawer | <kbd>[</kbd> or <kbd>]</kbd> | Step to the previous or next node in the order captured when opened |
| Focused chart | <kbd>←</kbd> <kbd>→</kbd> | Move across buckets with screen-reader readout |
| Focused chart | <kbd>Enter</kbd> | Pin or unpin the active bucket across all charts (after stepping with <kbd>←</kbd> <kbd>→</kbd>) |
| Availability strip | <kbd>←</kbd> <kbd>→</kbd> <kbd>Home</kbd> <kbd>End</kbd> | Move across daily bars (updates the open day card too) |
| Node drawer | <kbd>Esc</kbd> | Close open availability day, then clear chart pin, then close drawer |

### URL routes and query parameters

| Parameter | Values | Description |
| --- | --- | --- |
| `q` | Free text | Search filter on the board |
| `g` | Group key | Active continent or Komari group tab |
| `f` | `offline`, `hot` | Quick filter for offline or high-load nodes |
| `sort` | `<key>-asc` / `desc` | Keys: `name`, `uptime`, `cpu`, `ram`, `disk`, `load`, `net`, `month`, `total`, `seen` |
| `/instance/<uuid>` | Node UUID | Direct route to a node drawer (preserves board filters) |
