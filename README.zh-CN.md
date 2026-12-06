<h1 align="center">Komari Theme Stock</h1>

<p align="center">面向 VPS 运维的 <a href="https://github.com/komari-monitor/komari">Komari</a> 主题，用行情终端式界面查看节点状态与历史指标。</p>

<p align="center"><a href="./README.md">English</a> | <a href="./README.zh-CN.md">简体中文</a></p>

<p align="center">
  <a href="https://github.com/MR-MonkeyRay/komari-theme-stock/actions/workflows/ci.yml"><img src="https://github.com/MR-MonkeyRay/komari-theme-stock/actions/workflows/ci.yml/badge.svg" alt="CI 状态"></a> <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22C55E?style=flat-square" alt="MIT 许可证"></a>
</p>

## 核心亮点

- **快速找到需要排查的节点。** 首页可筛选离线或高负载节点，也支持搜索和排序。节点列表并排显示 CPU、内存和磁盘的当前使用率与近 1 小时趋势，并列出实时网速和流量统计。
- **对照资源与网络变化。** 在节点详情的联动图表上比较 CPU、内存、磁盘和 1 分钟系统负载。CPU 与上下行速率共用时间轴；配置了探测任务后，可按任务查看延迟、丢包和抖动。
- **回溯上报中断。** 点开在线率条上的某一天，可以查看推算出的离线时段。如果历史图表覆盖当天，可跳转到当天并标记首段缺测的起点。

## 快速安装

需要 Komari 1.4.3 或更高版本的实例及管理员权限。要在启用后立即看到监控数据，请先确认至少有一台节点正在向 Komari 上报。

### 通过 GitHub 仓库地址导入（推荐）

1. 在 Komari 后台打开 **主题管理 → 导入主题**。
2. 粘贴 `https://github.com/MR-MonkeyRay/komari-theme-stock`，依次点 **检测 → 确认导入**。Komari 会从最新发布下载主题 ZIP。

### 手动上传 ZIP

1. 从 [GitHub Releases](https://github.com/MR-MonkeyRay/komari-theme-stock/releases/latest) 下载 `komari-theme-stock-<version>.zip` 附件，不要下载 GitHub 的 **Source code** 源码包。
2. 在 Komari 后台打开 **主题管理 → 上传主题**，选择下载的 ZIP。

导入或上传后，在 **Komari Theme Stock** 卡片上选择 **设为当前主题**。

## 快速开始

1. 打开 Komari 首页，在「全部节点」按节点名、地区或标签搜索并打开节点详情。
2. 在 CPU 图表选择时间范围，把十字线移到峰值处，对照同一时段的 CPU 使用率和上下行速率。
3. 排查缺测时，点开「在线率」条上的某一天。如果有「在图表中查看」按钮，点击后图表会定位到当天；有缺测时会标记首段缺测的起点。

## 界面预览

![桌面节点总览：按大洲分组，显示资源趋势和实时网速](./docs/images/preview.png)

![深色与浅色节点详情：CPU 蜡烛图、网络延迟与每日在线率](./docs/images/detail.png)

![移动端的三步排查：浏览节点、查看当天离线时段、在图表标记首段缺测起点](./docs/images/mobile.png)

## 设置与数据口径

- **站点与访客设置：** 管理员可在 Komari 主题设置中选择节点分组方式（默认按大洲、按 Komari 分组或不分组），并设置全站默认的升降配色、图表类型（蜡烛图或折线图）、默认时间范围和实时刷新间隔。访客可在页面设置中覆盖显示偏好、切换界面语言和深浅色外观；访客选择仅保存在当前浏览器，恢复默认后会回到站点默认值。
- **高负载节点：** 在线节点的 CPU 使用率达到 80%，或内存使用率达到 90%，即计入高负载节点。这个计数不使用 1 分钟系统负载值。
- **在线率与流量：** 每日在线率按小时上报样本数估算，最多显示 30 天，实际范围取决于 Komari 的数据保留期。流量统计只覆盖部分时段时，界面会标明起算日期。
- **续费信息与隐私：** 主题只向已登录用户显示续费信息，但 Komari 的公开节点接口仍可能返回公开节点的金额。若公开站点的金额需要保密，请不要填写。

## 部署建议

如果通过反向代理部署 Komari，请把 `text/javascript` 和 `image/svg+xml` 加入压缩类型（不少默认 nginx 配置只写了 `application/javascript`，会导致主题的 JS 入口和旗帜 SVG 以未压缩方式传输）。Komari 也不会为主题静态文件附带缓存头，为 `/assets/` 下带内容哈希的文件（`name-<8 位哈希>.ext`）设置长期不可变缓存可避免每次访问重新下载。

以 nginx 为例，在 `http` 或 `server` 层级配置 `gzip_types`，并在 `server` 块内为带哈希的资源复用现有的 `proxy_pass`：

```nginx
# 放在 http 或 server 层级
gzip on;
gzip_types text/plain text/css text/javascript application/javascript application/json image/svg+xml;

# 放在对应的 server 块内
location ~* ^/assets/.+-[A-Za-z0-9_-]{8}\.(js|css|woff2|svg)$ {
    proxy_pass http://127.0.0.1:25774; # 与现有 location 相同的 Komari 上游地址，proxy_set_header 等设置也一并照抄
    add_header Cache-Control "public, max-age=31536000, immutable";
}
```

注意：`location` 内的 `add_header` 会覆盖从外层（`http` / `server`）继承的所有 `add_header` 指令；如果外层配置了安全响应头（如 HSTS），需在此块内一并写上。

如果前方接入了 CDN，也请确认其压缩类型列表包含 `text/javascript`。

## 本地开发

使用与 [CI](./.github/workflows/ci.yml) 一致的 Node.js 26，在仓库根目录执行：

```bash
npm ci
npm run dev:mock
```

打开 Vite 打印的地址，即可查看 23 台公开模拟节点，无需 Komari 后端。点「登录」可查看模拟管理视图，访问 `/__mock/logout` 可回到访客视图。

如需复现真实站点的边界状态，可访问 `/__mock/scenario/<名称>` 在当前浏览器切换模拟场景（通过 Cookie 生效并跳回 `/`），访问 `/__mock/scenario/default` 恢复默认：

- `short-retention`：指标保留期为 `retention_days: 1`，查询仅返回 1 天内的数据（可查看部分时段流量提示及较短的在线率与时段范围）。
- `private`：启用 `private_site: true`，未登录请求会被拒绝并显示登录入口。
- `empty`：不返回任何节点。
- `rpc-error`：让 `common:getNodesLatestStatus` 返回服务端错误，以显示加载失败面板。
- `old-komari`：对 `public:queryMetrics` 和 `public:getPingMetricStats` 返回 JSON-RPC `-32601`（Method not found）。

要连接运行中的 Komari 后端，可通过 Vite 代理开发；如果后端监听地址不同，请替换下方地址：

```bash
VITE_API_TARGET=http://127.0.0.1:25774 npm run dev
```

运行基于模拟数据的 Playwright 浏览器冒烟测试（若本地尚未安装 Chromium，先执行 `npx playwright install chromium`）：

```bash
npm run build
npm run e2e
```

如果 `dist/` 已存在，`npm run e2e` 会直接复用现有构建，因此修改代码后请先重新构建。在没有本地 Playwright 浏览器的机器上，可将 `PLAYWRIGHT_WS_ENDPOINT` 设为远程 Playwright 浏览器服务的地址（如需更改预览端口，可同时设置 `PLAYWRIGHT_PORT`）：

```bash
PLAYWRIGHT_WS_ENDPOINT=ws://127.0.0.1:5199/e2e npm run e2e
```

运行 `npm run package` 生成可上传的主题包 `release/komari-theme-stock-<version>.zip`。主题包格式见 [Komari 主题开发指南](https://komari-document.pages.dev/dev/theme)。

## 许可证

[MIT](./LICENSE)
