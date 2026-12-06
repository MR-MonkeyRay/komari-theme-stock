# Komari Theme Stock

[![CI](https://github.com/MR-MonkeyRay/komari-theme-stock/actions/workflows/ci.yml/badge.svg)](https://github.com/MR-MonkeyRay/komari-theme-stock/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/MR-MonkeyRay/komari-theme-stock)](https://github.com/MR-MonkeyRay/komari-theme-stock/releases/latest)
[![Komari](https://img.shields.io/badge/Komari-%3E%3D1.4.3-0EA5E9)](https://github.com/komari-monitor/komari)
[![License: MIT](https://img.shields.io/badge/License-MIT-22C55E)](./LICENSE)

[English](./README.md) · **简体中文**

**Komari Theme Stock** 是面向 [Komari](https://github.com/komari-monitor/komari)（`1.4.3+`）的行情终端风格监控主题，提供高密度报价表式节点总览、多图联动 OHLC 蜡烛图/折线图、多线路探测延迟与 30 天在线率缺测回溯。

[功能特性](#功能特性) · [安装启用](#安装启用) · [使用与快捷键](#使用与快捷键) · [配置说明](#配置说明) · [指标与告警口径](#指标与告警口径) · [部署与反向代理](#部署与反向代理) · [架构与目录](#项目架构与目录结构) · [本地开发与测试](#本地开发与测试) · [隐私与限制](#隐私与已知限制)

![桌面端节点总览：按大洲分组，展示近 1 小时趋势线、较均值涨跌与实时上下行吞吐](./docs/images/preview.png)

<details>
<summary>更多界面截图（深浅色节点详情抽屉与移动端视图）</summary>

![深色与浅色节点详情：CPU 蜡烛图、多线路网络延迟与 30 天每日在线率](./docs/images/detail.png)

![移动端视图：观察列表、单日离线时段详情与图表缺测起点定位](./docs/images/mobile.png)

</details>

## 功能特性

- **报价表式集群总览**：支持按大洲、Komari 后台分组或平铺展示；并列当前 CPU、内存、磁盘占用及近 1 小时趋势线与较 1 小时均值差值（`pp`）、1 分钟系统负载、实时网速及本月/累计流量。悬停或聚焦排序列表时锁定行序，打开详情抽屉时冻结背景看板。
- **多图时间轴联动分析**：详情抽屉在 `1h`、`6h`、`24h`、`3d`、`7d` 范围内联动 CPU、内存、磁盘、1 分钟系统负载（带逻辑核心数基准线与活跃 Swap 叠加线）和探测延迟，共享十字线、缩放区间与时间点定位。支持蜡烛图（`OHLC` + `MA5`/`MA20`）与带渐变填充的均值折线图切换，CPU 副图支持切换网速柱状图（`VOL`，含 `MA5`/`MA10`）或 `TCP`/`UDP` 连接数。
- **多目标延迟与丢包分布**：按探测任务绘制平均延迟曲线、单线路 `min–max` 波动带与 `0–100%` 丢包柱状图，并基于原始探测记录汇总最新值、均值、极值、抖动 `σ` 与丢包率。
- **30 天在线率与样本事件推断**：基于每小时上报样本数估算最多 30 个本地自然日的在线率与离线区间，支持从历史覆盖范围内的任意日期跳转至图表并锁定首段缺测起点；自动标记持续 CPU 升高、回落、内存高位与上报中断。
- **分角色运维视图与隐私保护**：已登录会话解锁隐藏节点（支持一键临时隐藏以便截图分享）、续费周期与到期倒计时、默认脱敏的 `IPv4`/`IPv6` 地址（`203.0.•.•` / `2001:db8:…`，支持显隐切换与复制完整地址）、Agent 版本及离线通知状态。客户端在写入缓存前自动剥离 Agent Token 与后台密钥。
- **无障碍、响应式与多语言分包**：支持完整键盘导航、屏幕阅读器逐时段播报、`prefers-reduced-motion` 动效降级、基于 View Transition 的深/浅/跟随系统配色切换，以及 11 种界面语言按需分包加载。

## 安装启用

**前置条件**：已部署 [Komari](https://github.com/komari-monitor/komari) `1.4.3` 或更高版本（推荐 `1.6+` 以获取节点创建时间 `created_at`）、具备后台管理员权限，且至少有一台节点正常上报。

### 方式一：通过 GitHub 仓库地址导入（推荐）

在 Komari 管理后台按以下步骤操作：

1. 打开 **主题管理 → 导入主题**。
2. 填入 `https://github.com/MR-MonkeyRay/komari-theme-stock`，依次点击 **检测 → 确认导入**（自动拉取最新 Release 构建包）。
3. 在 **Komari Theme Stock** 卡片上点击 **设为当前主题**。

### 方式二：手动上传 Release ZIP

按以下步骤手动安装发行包：

1. 从 [GitHub Releases](https://github.com/MR-MonkeyRay/komari-theme-stock/releases/latest) 下载 `komari-theme-stock-<version>.zip` 附件（切勿下载 GitHub 自动生成的 **Source code** 源码包）。
2. 进入 Komari 管理后台 **主题管理 → 上传主题**，上传 ZIP 并点击 **设为当前主题**。

启用后打开 Komari 首页，确认节点报价看板正常加载且点击任意节点可打开 `/instance/<uuid>` 详情抽屉。

## 使用与快捷键

结合首页看板与详情抽屉快速定位异常：

1. **筛选与排序节点**：点击顶部概览栏的 **离线** 数量或 **高负载节点** 卡片过滤异常机器；切换分组标签，点击表头按 `自然方向 → 反向 → 取消排序` 循环切换（名称列默认升序，数值列默认降序），或按节点名、地区、ISO 国家码（`HK`、`DE`，`UK` 自动映射为 `GB`）、`大洲·国家码`（`EU·DE`）、4 位 UUID 短哈希、分组或标签检索。
2. **联动排查峰值**：打开节点详情并选择时间范围（`1h`–`7d`），移动十字线对照同一时段的 CPU、上下行吞吐（或 `TCP`/`UDP` 连接数）、内存、磁盘、系统负载与各线路延迟；单击图表或按 `Enter` 可在所有图表上同步固定该时间点。
3. **回溯上报中断**：点击 **在线率** 条上的某一天查看当日在线率与估算离线区间。若当天落在图表历史保留范围内，点击 **在图表中查看** 即可将所有图表缩放至当天并自动固定首段缺测起点。

### 键盘快捷键

| 场景 | 按键 | 操作 |
| :--- | :--- | :--- |
| 首页看板 | `/` | 聚焦搜索框 |
| 搜索框内 | `↓` / `Esc` | 跳至首条匹配节点行 / 清空搜索词（为空时取消聚焦） |
| 节点列表 | `↑` `↓` / `Enter` | 上下切换聚焦节点行 / 打开当前节点的详情抽屉 |
| 节点行或底部告警条 | `Ctrl`/`⌘`/`Shift` + 点击或 `Enter`、鼠标中键 | 在新标签页打开节点详情 |
| 详情抽屉 | `[` / `]` | 按打开抽屉时的看板行序切换上一台 / 下一台节点 |
| 聚焦图表画布 | `←` `→` / `Enter` | 逐时段移动十字线并语音播报读数 / 固定或取消固定当前时段 |
| 在线率条 | `←` `→` `Home` `End` | 逐日移动焦点（已展开单日详情卡片时同步切换日期） |
| 详情抽屉 | `Esc` | 依次收起已展开的在线率日期详情、清除图表时间点固定、关闭详情抽屉 |

### URL 状态参数

看板状态实时同步至 URL 查询串，便于书签保存或分享筛选视图与深链接：

- `/?q=<关键词>&g=<分组>&f=offline|hot&sort=<字段>-<asc|desc>`：`sort` 字段支持 `name`、`uptime`、`cpu`、`ram`、`disk`、`load`、`net`、`month`、`total`、`seen`。
- `/instance/<uuid>`：直接打开指定节点详情抽屉，保留看板查询参数供返回列表与 `[` / `]` 翻页。

## 配置说明

### 站点全局设置（`komari-theme.json`）

在 Komari 管理后台 **主题管理 → 设置** 中配置全站默认值（由 `/api/public` 的 `theme_settings` 下发）：

| 配置键 | 可选值 | 默认值 | 允许访客覆盖 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `groupBy` | `大洲`、`后台分组`、`不分组` | `大洲` | 否 | 按节点所属大洲、节点的 Komari `group` 字段（空值归入 **未分组**）或单列表平铺展示。 |
| `redUp` | `true`、`false` | `true` | 是 | `true` 为红升绿降（东亚习惯），`false` 为绿升红降（欧美习惯）；高负载告警在两种模式下均保持红色。 |
| `chartStyle` | `candle`、`line` | `candle` | 是 | 详情页默认图表样式：`candle`（OHLC 蜡烛图）或 `line`（带渐变填充的时段均值折线图）。 |
| `defaultRange` | `1h`、`6h`、`24h`、`3d`、`7d` | `24h` | 是 | 详情页默认时间窗口；超出 `cpu.usage` 数据保留期时自动收缩至最长可用范围（保底提供 `24h`）。 |
| `refreshSeconds` | `1s`、`2s`、`5s`、`10s`、`30s` | `10s` | 是 | 实时节点状态轮询间隔（`common:getNodesLatestStatus`）；后台标签页自动暂停并在切回时立即刷新。 |

### 浏览器本地偏好（`localStorage`）

通过顶栏 **设置** 面板、详情页图表类型切换与配色开关调整当前浏览器的本地显示选项：

| 存储键 | 取值 | 说明 |
| :--- | :--- | :--- |
| `komari-theme-stock.prefs` | JSON（`{ state, version: 2 }`） | 仅持久化访客显式修改的字段（`redUp`、设置面板或详情页头部的 `chartStyle`、`defaultRange`、数值型 `refreshSeconds`，以及默认开启的 `showSparkline` 与 `showEvents`；详情抽屉内切换时间范围仅对当前抽屉临时生效）。点击 **恢复默认** 清空覆盖项并回到站点默认值。 |
| `komari-theme-stock.lang` | `zh-CN`、`zh-TW`、`en`、`ja`、`ko`、`ru`、`de`、`fr`、`es`、`pt-BR`、`id`（未设置 = 自动） | 界面语言；自动模式按浏览器区域匹配（`zh-Hant`/`zh-HK`/`zh-MO` → `zh-TW`，`pt-*` → `pt-BR`；`zh-TW` 回退 `zh-CN`，其余回退 `en`）。 |
| `appearance` | `dark`、`light`、`system` | 配色主题（未设置或存储受限时默认 `dark`），与 Komari 默认主题共用同一存储键。 |

## 指标与告警口径

| 指标或信号 | 代码计算规则 |
| :--- | :--- |
| **占用告警分级** | 进度条与单元格在 `>= 70%` 时呈琥珀色，`>= 85%` 时呈红色。 |
| **1h 趋势线与连接状态** | 每 `60s` 拉取 60 个 `1h` `avg` 桶（`>= 2` 个样本绘制趋势线；`>= 4` 个样本计算 `Δ = 实时值 − 均值`，平滑死区为 CPU `±0.5pp`、内存 `±0.8pp`、磁盘 `±1.0pp`）。超过 `max(6, refreshSeconds * 3)` 秒未获新状态时连接标记为 `stale`。 |
| **高负载节点** | 在线节点满足 `CPU >= 80%` 或 `内存 >= 90%`（不含 1 分钟系统负载与磁盘占用）。 |
| **底部告警轮播** | 汇总离线节点、在线且 `CPU >= 80%` / `内存 >= 85%` / `磁盘 >= 85%` 的节点，以及（仅登录可见）距到期不超过 `<= expire_notification_lead_days`（默认 `7` 天）或已过期的套餐。 |
| **流量配额进度** | 当 `traffic_limit > 0` 时按 `traffic_limit_type`（`sum`、`max`、`min`、`up`、`down`）统计当月流量；`>= 75%` 琥珀色、`>= 90%` 红色。 |
| **蜡烛图与折线图** | 单次批量请求 `max`/`min`/`last`/`avg` 聚合（`1h` 60、`6h` 72、`24h` 144、`3d` 144、`7d` 168 桶；每 `max(30, refreshSeconds * 10)` 秒刷新）。`open = clamp(prevClose ?? avg, low, high)`，跨空桶重置使断点留空；无相邻样本的孤立单桶样本在折线/面积系列上以圆点标记。 |
| **样本覆盖率与 P95** | 覆盖率预先裁剪窗口内首个有效样本之前的前导空桶，按已结束非空桶数除以已结束总槽位（剔除末尾未走完的当前桶）并四舍五入为百分比；`P95` 对各桶均值取最近秩（nearest-rank）分位数。 |
| **样本推断事件** | 按时间倒序最多保留 50 条：`升高`（CPU 末值连续 3 桶 `>= 80%`）、`回落`（升高后连续 2 桶 `< 75%`）、`内存高`（连续 `内存峰值 >= 90%` 区间的最高桶）、`缺测`（区间内部的连续空桶段）与 `离线`（最后上报后无实时样本）。 |
| **每日在线率** | 基于 `cpu.usage` 小时桶样本数对比前后 `±24h` 完整桶中位数基线估算最多 30 个本地自然日（`>= 95%` 计为满额；若跨过 Komari 600 小时归档边界返回日桶，自动跳过首日重查一次以恢复小时粒度）。单日比例向下截断（有缺测绝不进位为 `100%`）：`正常 >= 99.8%`、`短暂离线 >= 98%`、`部分离线 >= 90%`、`严重离线 < 90%`。 |
| **月度与累计流量** | 本月（本地自然月）与累计（自 `created_at` 起）上下行总量由 `traffic.up` / `traffic.down` 按 `bucket.value * bucket.count` 积分求和；受保留期截断时显示起算日期。 |
| **网络探测延迟** | 基于 `ping.latency_ms` / `ping.loss` 绘制各任务 `avg` 折线、单任务 `min–max` 范围带与 `0–100%` 丢包柱（**全部** 模式下取各可见任务当桶最大丢包率）；汇总统计（最新、均值、最低、最高、抖动 `stddev`、丢包率）取自 `public:getPingMetricStats`。 |

## 部署与反向代理

### 压缩与静态资源缓存

Komari 默认不为主题资源附加 `Cache-Control` 响应头，且不少默认 Nginx 配置的 `gzip_types` 缺少 `text/javascript` 与 `image/svg+xml`，会导致 Vite ES 模块与国旗 SVG 未压缩传输。开启对应 MIME 压缩并为 `/assets/` 下带 8 位内容哈希的文件设置不可变缓存：

```nginx
# 置于 http 或 server 层级
gzip on;
gzip_types text/plain text/css text/javascript application/javascript application/json image/svg+xml;

# 置于对应 server 块内
location ~* ^/assets/.+-[A-Za-z0-9_-]{8}\.(js|css|woff2|svg)$ {
    proxy_pass http://127.0.0.1:25774; # 与主站点保持同一 Komari 上游，并同步复制其 proxy_set_header 配置
    add_header Cache-Control "public, max-age=31536000, immutable";
}
```

Nginx `location` 块内一旦声明 `add_header` 会覆盖外层继承的所有 `add_header` 指令；若外层配置了 HSTS、CSP 等全站响应头，需在该 `location` 内一并重复声明。若前置 CDN，请同步开启 `text/javascript` 压缩。

### 子路径部署

默认发行包资源基准路径为 `/`。若 Komari 运行在二级子路径下，使用包含首尾斜杠的 `VITE_BASE_URL` 重新打包（若同时配置了上方 Nginx 缓存规则，需将 `^/assets/` 同步改为 `^/monitor/assets/`）：

```bash
VITE_BASE_URL=/monitor/ npm run package
```

## 项目架构与目录结构

纯前端 React 19 + TypeScript + Vite 单页应用。构建期由 `build/geo-plugin.ts` 预生成 ISO 大洲映射（`virtual:geo/countries`）与带国家坐标投影的点阵世界地图 SVG（`virtual:geo/world-map`），避免将 `world-countries` 与 `dotted-map` 打入浏览器产物。运行期首屏仅加载报价看板，`motion` 布局动画、详情抽屉、`lightweight-charts`、世界地图与非当前语言包均在独立 `CrashBoundary` 区域内按需异步分块加载。

- **公开接口**：`GET /api/public` 及 `POST /api/rpc2`（`public:getNodesInformation`、`common:getNodesLatestStatus`、`public:listMetricDefinitions`、`public:queryMetrics`、`public:getPublicPingTasks`、`public:getPingMetricStats`、`public:getMe`）。
- **已登录接口**（仅在 `public:getMe` 确认 `logged_in: true` 后请求，登出时立即取消并清空缓存）：`admin:listClients`、`admin:listOfflineNotifications`、`admin:getSettings`。

```text
komari-theme-stock/
├── build/geo-plugin.ts         # 构建期虚拟模块插件（ISO 大洲映射与预渲染点阵世界地图 SVG）
├── e2e/smoke.spec.ts           # Playwright Chromium 冒烟测试（覆盖桌面、移动视口与模拟场景）
├── mock/                       # 离线 Komari 1.6.2 模拟接口服务（plugin.ts）与 24 节点合成数据集
├── scripts/
│   ├── check-locales.mjs       # 校验全部 11 种语言包与 zh-CN 的键集、复数及占位符一致性
│   └── package-theme.mjs       # 将 dist/、komari-theme.json 与预览图打包为 release/*.zip
├── src/
│   ├── components/             # TopBar、IndexStrip、StatusBar、QuoteBoard、Settings、CrashBoundary、detail/
│   ├── i18n/                   # i18next 初始化与 11 个按需加载语言包
│   ├── lib/                    # JSON-RPC 客户端、React Query 数据层（api/）、K 线/在线率/流量/看板模型
│   └── styles/                 # 深浅色设计令牌、OKLCH 单位量级着色与多断点响应式样式
└── komari-theme.json           # Komari 主题清单与受管站点配置声明
```

## 本地开发与测试

需要 Node.js `^22.22.0 || ^24.0.0 || >=26.0.0`（[`.github/workflows/ci.yml`](./.github/workflows/ci.yml) 使用 Node.js `26`）。

```bash
npm ci
npm run dev:mock
```

`npm run dev:mock` 启动内置模拟服务（无需 Komari 后端），默认提供 23 台公开节点与 1 台隐藏节点（`HKG-05`，3 天后到期）：

- 点击顶栏 **登录**（`/admin/login`）切换至模拟管理员会话，或访问 `/__mock/logout` 退回访客视图。
- 访问 `/__mock/scenario/<名称>` 为当前浏览器设置边界测试场景 Cookie（`/__mock/scenario/default` 重置，`/__mock/scenario` 返回当前及可用场景 JSON）：
  - `short-retention`：设 `retention_days: 1` 并将历史指标裁剪为 24 小时（验证部分流量标记与时间范围收缩）。
  - `private`：开启 `private_site: true`，对未登录访客返回 `401` 并显示登录引导。
  - `empty`：返回零节点列表。
  - `rpc-error`：`common:getNodesLatestStatus` 返回 `-32603`，验证错误面板与重试流程。
  - `old-komari`：对 `public:queryMetrics` 与 `public:getPingMetricStats` 返回 `-32601`（`Method not found`），验证版本兼容提示条与图表错误态。

### 脚本与环境变量

| 命令 | 说明 |
| :--- | :--- |
| `npm run dev:mock` | 使用内置离线模拟数据启动 Vite 开发服务器 |
| `VITE_API_TARGET=http://127.0.0.1:25774 npm run dev` | 连接运行中的 Komari 实例开发，自动代理 `/api`（HTTP + WebSocket，剥离 `Origin` 头）与 `/themes`（`VITE_HOST` 指定监听地址，默认 `127.0.0.1`） |
| `npm run lint` | 运行 Oxlint 静态检查（CI 强制执行 `npm run lint -- --deny-warnings`） |
| `npm test` | 运行 Vitest 单元测试（`TZ=Asia/Shanghai` 下覆盖 `src/`、`build/`、`mock/`） |
| `npm run i18n:check` | 校验全部 11 种语言包与 `zh-CN` 的键、复数形式、`{{占位符}}` 与 `<标签>` 一致 |
| `npm run build` | 依次运行 `tsc -b`、`check-locales.mjs` 与 `vite build` 产出 `dist/` |
| `npm run preview` | 通过 `vite preview` 本地预览 `dist/` 生产构建产物 |
| `npm run e2e` | 基于 `vite preview --mode mock` 运行 Playwright Chromium 冒烟测试（缺少 `dist/` 时自动构建，修改代码后先运行 `npm run build`；支持 `PLAYWRIGHT_PORT` 默认 `5185` 与 `PLAYWRIGHT_WS_ENDPOINT`） |
| `npm run package` | 构建并生成 `release/komari-theme-stock-<version>.zip`（遵循 [Komari 主题包规范](https://komari-document.pages.dev/dev/theme)） |

`main` 分支推送或手动触发时，[`.github/workflows/ci.yml`](./.github/workflows/ci.yml) 依次执行静态检查、单元测试、打包与 Playwright 冒烟测试，读取 `komari-theme.json` 的 `version`，并在标签 `v<version>` 尚未发布时将 `release/komari-theme-stock-<version>.zip` 发布为 GitHub Release（若已存在同名未发布草稿则中止退出）。欢迎在通过上述检查后通过 [GitHub Issues](https://github.com/MR-MonkeyRay/komari-theme-stock/issues) 反馈问题或提交 PR。

## 隐私与已知限制

- **公开接口的续费字段可见性**：界面对未登录访客隐藏续费标签页，但 Komari 的 `public:getNodesInformation` 接口仍会在公开节点的响应中包含 `price`、`currency`、`billing_cycle` 与 `expired_at`。若续费金额需严格保密，请勿填写价格或在 Komari 中开启私有站点模式。
- **最低 Komari 版本要求**：历史图表、趋势线、探测统计与在线率依赖 Komari `1.4.3+` 的 JSON-RPC 指标存储接口。在缺少 `NodeInfo.created_at` 的 Komari `< 1.6` 实例上，累计流量从最早保留的流量桶起算（带 `<日期> 起` 部分统计标记），且当保留期长于节点实际创建时间时，创建不足 30 天的节点在创建前自然日的在线率会显示为 `0%`。
- **只读监控界面**：请在 Komari 管理后台配置节点、探测任务与告警通知规则；本主题为只读前端。

## 开源协议

基于 [MIT License](./LICENSE) 开源发布。
