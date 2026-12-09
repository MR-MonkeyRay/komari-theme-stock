<p align="center">
  <a href="#komari-theme-stock"><img src="./public/favicon.svg" width="64" height="64" alt="Komari Theme Stock 图标"></a>
</p>

<h1 align="center">Komari Theme Stock</h1>

<p align="center">
  面向 VPS 运维的 <a href="https://github.com/komari-monitor/komari">Komari</a>（1.4.3+）监控主题，用行情终端式界面集中查看节点实时状态、联动历史图表、多线路延迟与近 30 天在线率。
</p>

<p align="center">
  <a href="https://github.com/MR-MonkeyRay/komari-theme-stock/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/MR-MonkeyRay/komari-theme-stock/ci.yml?branch=main&style=flat-square&label=CI" alt="CI 状态"></a>
  <a href="https://github.com/MR-MonkeyRay/komari-theme-stock/releases/latest"><img src="https://img.shields.io/github/v/release/MR-MonkeyRay/komari-theme-stock?style=flat-square&label=Release" alt="最新版本"></a>
  <a href="https://github.com/komari-monitor/komari"><img src="https://img.shields.io/badge/Komari-%3E%3D1.4.3-0EA5E9?style=flat-square" alt="Komari >= 1.4.3"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22C55E?style=flat-square" alt="MIT 许可证"></a>
</p>

<p align="center">
  <a href="./README.md">English</a> · <strong>简体中文</strong>
</p>

<p align="center">
  <a href="#核心亮点">核心亮点</a> ·
  <a href="#快速安装">快速安装</a> ·
  <a href="#快速上手与快捷键">快速上手</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#配置与注意事项">配置说明</a> ·
  <a href="#部署建议">部署建议</a> ·
  <a href="#本地开发">本地开发</a> |
  <a href="./docs/reference.zh-CN.md">参考文档</a> ·
  <a href="./docs/development.zh-CN.md">开发指南</a>
</p>

<p align="center">
  <img src="./docs/images/preview.png" alt="桌面节点总览：按大洲分组，并排显示近 1 小时趋势线与实时网速" width="100%">
  <br>
  <sub>桌面端深色总览：按大洲分组展示 23 台节点的实时占用、近 1 小时趋势线、实时网速与流量汇总。</sub>
</p>

## 核心亮点

- **快速找到需要排查的机器**：首页按大洲、Komari 分组或单列表展示节点，一键过滤离线或高负载机器。每行并排呈现 CPU、内存、磁盘当前使用率与近 1 小时趋势线，同时列出实时网速和月度、累计流量。
- **在同一时间轴对照资源与网络变化**：点开节点即可在 `1h` 至 `7d` 范围内联动查看 CPU（蜡烛图或折线图，下方可切「网速」或「连接」）、内存、磁盘、1 分钟系统负载与多线路探测延迟。
- **回溯近 30 天的上报中断**：点开「在线率」条上的某一天，可查看推算出的离线时段；若历史图表覆盖当天，点一下就能跳到当天并定位首段缺测的起点。
- **兼顾日常运维与公开分享**：登录后台账号后可查看隐藏节点（截图前可一键临时隐藏）、续费到期倒计时、默认打码的 IPv4 / IPv6 地址（可展开或直接复制）以及离线通知状态。

## 快速安装

需要已部署的 [Komari](https://github.com/komari-monitor/komari) 1.4.3 或更高版本（推荐 1.6+）及后台管理员权限。启用后若要立即看到监控数据，需确保至少有一台节点正在向 Komari 上报。

### 方式一：从 GitHub 导入（推荐）

1. 在 Komari 后台打开「主题管理 → 导入主题」。
2. 粘贴 `https://github.com/MR-MonkeyRay/komari-theme-stock`，依次点击「检测 → 确认导入」，Komari 会从最新 Release 自动下载打包好的主题 ZIP。
3. 在 **Komari Theme Stock** 卡片上点击「设为当前主题」。

### 方式二：手动上传 ZIP

如果服务器无法直接访问 GitHub，可手动上传主题包：

1. 从 [GitHub Releases](https://github.com/MR-MonkeyRay/komari-theme-stock/releases/latest) 下载 `komari-theme-stock-<version>.zip` 附件，不要下载 GitHub 自动生成的 **Source code** 源码包（不含构建产物）。
2. 在 Komari 后台打开「主题管理 → 上传主题」，上传该 ZIP 后点击「设为当前主题」。

## 快速上手与快捷键

在首页筛选全网节点，或点开单台机器联动排查：

1. 在首页顶部概览栏点击「节点 · 在线 / 离线」中的离线数字或点击「高负载节点」卡片过滤异常机器；点击表头排序，或按 <kbd>/</kbd> 搜索节点名、地区、国家代码（如 `HK`、`DE`）、分组或标签。
2. 点开节点后选择时间范围（`1h` 至 `7d`），把十字线移到峰值处对照同一时段的各项指标；单击图表（或在聚焦图表后按 <kbd>←</kbd> <kbd>→</kbd> 选定时段再按 <kbd>Enter</kbd>）可在所有图表上同步定位该时间点。
3. 排查断联时，点开「在线率」条上的某一天查看离线区间；若出现「在图表中查看」按钮，点击后图表会缩放到当天并定位首段缺测的起点。

| 位置 | 按键 | 作用 |
| --- | :---: | --- |
| 首页看板 | <kbd>/</kbd> | 聚焦搜索框 |
| 搜索框 | <kbd>↓</kbd> | 跳到第一条匹配节点 |
| 节点列表 | <kbd>↑</kbd> <kbd>↓</kbd> 后按 <kbd>Enter</kbd> | 上下切换节点行，回车打开详情抽屉 |
| 详情抽屉 | <kbd>[</kbd> 或 <kbd>]</kbd> | 切换上一台或下一台节点 |
| 聚焦图表 | <kbd>←</kbd> <kbd>→</kbd> 后按 <kbd>Enter</kbd> | 逐时段移动十字线，回车定位或取消定位 |
| 详情抽屉 | <kbd>Esc</kbd> | 依次收起单日在线率详情、清除图表定位、关闭抽屉 |

筛选条件、排序状态与当前节点路径会实时同步到网址，方便直接收藏或分享链接。完整的快捷键、搜索匹配规则与 URL 参数见[配置与指标参考](./docs/reference.zh-CN.md)。

## 界面预览

<p align="center">
  <img src="./docs/images/detail.png" alt="深色与浅色节点详情：CPU 蜡烛图、网络延迟与每日在线率" width="100%">
  <br>
  <sub>深浅双色节点详情：同屏联动 CPU 蜡烛图、多线路延迟曲线、内存、磁盘与负载历史及每日在线率。</sub>
</p>

<p align="center">
  <img src="./docs/images/mobile.png" alt="移动端视图：节点列表、单日离线时段与图表缺测起点定位" width="100%">
  <br>
  <sub>移动端断联回溯：浏览节点总览（01）、展开单日离线时段（02）、在图表中定位首段缺测起点（03）。</sub>
</p>

## 配置与注意事项

管理员可在 Komari 后台「主题管理 → 设置」中修改全站默认值：

| 配置键 | 默认值 | 可覆盖 | 作用 |
| --- | :---: | :---: | --- |
| `groupBy` | `大洲` | 否 | 首页分组方式：`大洲`、`后台分组`（读取节点的分组字段）或 `不分组` |
| `redUp` | `true` | 是 | 升降配色：`true` 红升绿降，`false` 绿升红降（高负载告警固定红色） |
| `chartStyle` | `candle` | 是 | 详情默认图表类型：`candle`（蜡烛图）或 `line`（均值折线图） |
| `defaultRange` | `24h` | 是 | 详情默认时间范围（`1h`、`6h`、`24h`、`3d`、`7d`），超保留期自动回退 |
| `refreshSeconds` | `10s` | 是 | 实时状态轮询间隔（`1s`、`2s`、`5s`、`10s`、`30s`），切到后台标签页时暂停 |

访客可在顶栏直接切换「深色」「浅色」或「自动」外观，并在「设置」（「显示设置」）中切换 11 种界面语言或调整显示偏好；修改仅保存在当前浏览器，点「恢复默认」可将显示偏好还原为站点设置。

日常使用时注意以下限制：

- **高负载节点口径**：在线节点满足 CPU ≥ 80% 或内存 ≥ 90% 即计入高负载节点，不包含 1 分钟系统负载和磁盘占用。
- **续费信息与隐私**：主题只向已登录用户显示「续费」栏，但 Komari 的公开节点接口仍会返回公开节点的价格与到期时间。若公开站点的金额需要保密，可留空价格或在后台开启私有站点。
- **Komari 版本要求**：历史图表、1 小时趋势线、延迟统计与 30 天在线率需要 Komari 1.4.3+；推荐升级至 1.6+，以便读取节点创建时间 `created_at` 作为累计流量与新节点在线率的起算点。

完整的告警阈值表、蜡烛图与在线率计算规则及 `localStorage` 存储键说明见[配置与指标参考](./docs/reference.zh-CN.md)。

## 部署建议

如果通过反向代理部署 Komari，建议把 `text/javascript` 和 `image/svg+xml` 加入压缩类型（不少默认 Nginx 配置只列了 `application/javascript`，会导致主题的 JS 模块与旗帜 SVG 未压缩传输）。此外，Komari 默认不为主题静态资源返回 `Cache-Control` 响应头，建议同时对 `/assets/` 下带 8 位内容哈希的文件开启长期不可变缓存，避免浏览器重复下载：

```nginx
# 放在 http 或 server 层级
gzip on;
gzip_types text/plain text/css text/javascript application/javascript
           application/json image/svg+xml;

# 放在对应的 server 块内（复用现有 Komari 上游地址与 proxy_set_header 配置）
location ~* ^/assets/.+-[A-Za-z0-9_-]{8}\.(js|css|woff2|svg)$ {
    proxy_pass http://127.0.0.1:25774;
    add_header Cache-Control "public, max-age=31536000, immutable";
}
```

Nginx 的 `location` 块内一旦写了 `add_header`，就会覆盖外层继承的所有 `add_header` 指令；若外层配了 HSTS、CSP 等安全响应头，需在该块内一并写上。前方接入 CDN 时，也需确认其压缩列表包含 `text/javascript`。

若 Komari 部署在二级子路径下，使用首尾带斜杠的 `VITE_BASE_URL` 重新打包（上方 Nginx 的 `/assets/` 路径前缀也需同步调整）：

```bash
VITE_BASE_URL=/monitor/ npm run package
```

## 本地开发

需要 Node.js 22.22+（22.x）、24.x 或 26+（[CI](./.github/workflows/ci.yml) 使用 Node.js 26）：

```bash
npm ci
npm run dev:mock
```

打开 `http://127.0.0.1:5173` 即可预览 23 台公开模拟节点与 1 台隐藏管理节点，无需连接真实 Komari 后端。运行 `npm run package` 会在 `release/komari-theme-stock-<version>.zip` 生成可上传的主题包（格式说明见 [Komari 主题开发指南](https://komari-document.pages.dev/dev/theme)）。

提交改动前先运行 `npm run lint` 与 `npm test`。连接真实后端联调、切换 5 种边界模拟场景、运行 Playwright 冒烟测试与目录架构说明见[开发与架构指南](./docs/development.zh-CN.md)。问题反馈与 Pull Request 欢迎提交至 [GitHub Issues](https://github.com/MR-MonkeyRay/komari-theme-stock/issues)。

## 许可证

[MIT](./LICENSE)
