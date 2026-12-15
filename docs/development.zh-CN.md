# 本地开发与项目架构

[← 返回首页](../README.zh-CN.md) · [English](./development.md) · **简体中文** · [参考文档](./reference.zh-CN.md)

本文介绍 [Komari Theme Stock](../README.zh-CN.md) 的本地开发环境、离线模拟场景、目录架构、Komari 接口边界及打包发布流程。

## 本地启动与离线模拟服务

本地构建需要 Node.js 22.22+（22.x）、24.x 或 26+（`package.json` 约束为 `^22.22.0 || ^24.0.0 || >=26.0.0`，CI 使用 Node.js 26）：

```bash
npm ci
npm run dev:mock
```

`npm run dev:mock` 通过内置的 Komari 1.6.2 模拟插件（`mock/plugin.ts`）提供 23 台公开节点与 1 台隐藏节点（`HKG-05`，3 天后到期），无需部署真实后端即可开发调试：

- 点击顶栏「登录」（`/admin/login`）可切换到模拟管理员视角，访问 `/__mock/logout` 退回访客视角。
- 访问 `/__mock/scenario/<名称>` 可在当前浏览器写入场景 Cookie 并跳回首页，用于复现真实站点的边界状态（访问 `/__mock/scenario/default` 恢复默认，访问 `/__mock/scenario` 查看当前场景 JSON）：
  - `short-retention`：将 `retention_days` 设为 `1` 并把历史数据裁剪为 24 小时，用于验证部分时段流量提示及时间范围自动回退。
  - `private`：开启 `private_site: true`，未登录请求返回 HTTP 401 并显示「登录后查看」入口。
  - `empty`：不返回任何节点，用于验证空列表状态。
  - `rpc-error`：让 `common:getNodesLatestStatus` 返回 JSON-RPC `-32603` 错误，用于验证加载失败面板与重试按钮。
  - `old-komari`：对 `public:queryMetrics` 和 `public:getPingMetricStats` 返回 JSON-RPC `-32601`（`Method not found`），用于验证 Komari 1.4.3+ 版本提示条与图表重试状态。

## 连接真实 Komari 后端联调

`npm run dev` 默认会将 `/api`（含 HTTP 与 WebSocket，并移除浏览器 `Origin` 头）以及 `/themes` 代理到 `http://127.0.0.1:25774`；若后端监听在其他地址，可通过 `VITE_API_TARGET` 覆盖：

```bash
VITE_API_TARGET=http://127.0.0.1:25774 npm run dev
```

## 脚本命令与环境变量

| 命令 | 用途 |
| --- | --- |
| `npm run dev:mock` | 使用内置离线模拟接口启动 Vite 开发服务器 |
| `npm run dev` | 启动 Vite 开发服务器并将 `/api` 与 `/themes` 代理至 `VITE_API_TARGET` |
| `npm run lint` | 运行 Oxlint 静态检查（CI 强制附加 `-- --deny-warnings`） |
| `npm test` | 在 `TZ=Asia/Shanghai` 时区下运行 Vitest 单元测试 |
| `npm run i18n:check` | 校验全部 11 种语言包与源语言 `zh-CN` 的键、复数及占位符一致性 |
| `npm run build` | 依次执行 `tsc -b`、`check-locales.mjs` 与 `vite build` 产出 `dist/` |
| `npm run preview` | 本地预览 `dist/` 生产构建产物 |
| `npm run e2e` | 基于 `vite preview --mode mock` 运行 Playwright Chromium 冒烟测试 |
| `npm run package` | 构建并生成主题安装包 `release/komari-theme-stock-<version>.zip` |

| 环境变量 | 默认值 | 适用阶段 | 作用 |
| --- | :---: | --- | --- |
| `VITE_API_TARGET` | `http://127.0.0.1:25774` | `npm run dev` | 代理 `/api` 与 `/themes` 的后端地址 |
| `VITE_HOST` | `127.0.0.1` | `npm run dev`、`dev:mock` | 开发服务器监听地址 |
| `VITE_BASE_URL` | `/` | `npm run build`、`package` | 资源基准路径（子路径需带首尾 `/`） |
| `PLAYWRIGHT_PORT` | `5185` | `npm run e2e` | 冒烟测试预览服务器监听端口 |
| `PLAYWRIGHT_WS_ENDPOINT` | — | `npm run e2e` | 远程 Playwright 服务的 WebSocket 地址 |

### 浏览器冒烟测试

若在本机运行浏览器冒烟测试，首次需安装 Playwright Chromium：

```bash
npx playwright install chromium
npm run build
npm run e2e
```

`npm run e2e` 仅在缺少 `dist/index.html` 时自动触发构建；修改源码后需先执行 `npm run build` 再跑冒烟测试。

## 架构与目录结构

主题是基于 React 19、TypeScript 与 Vite 构建的纯前端单页应用：

- **构建期地理数据预编译**：`build/geo-plugin.ts` 在打包阶段预生成 ISO 国家到大洲的映射表（`virtual:geo/countries`）以及带国家坐标点的点阵世界地图 SVG（`virtual:geo/world-map`），避免把 `world-countries` 与 `dotted-map` 打进浏览器产物。
- **运行期按需分块**：首屏入口只渲染节点列表；`motion` 布局动画、节点详情抽屉、`lightweight-charts` 图表库、世界地图与非当前界面语言包均按需异步加载，并由独立的 `CrashBoundary` 隔离局部渲染异常。
- **Komari 接口边界与缓存清理**：
  - 公开请求：`GET /api/public`，以及 `POST /api/rpc2` 下的 `public:getNodesInformation`、`common:getNodesLatestStatus`、`public:listMetricDefinitions`、`public:queryMetrics`、`public:getPublicPingTasks`、`public:getPingMetricStats`、`public:getMe`。
  - 登录态请求（仅在 `public:getMe` 确认 `logged_in: true` 后发起）：`admin:listClients`、`admin:listOfflineNotifications`、`admin:getSettings`。前端在写入缓存前会直接剔除 Agent `token` 与后台通知密钥；一旦检测到退出登录，会立即中止在途管理请求并清空特权缓存。

```text
komari-theme-stock/
├── build/geo-plugin.ts      # 构建期大洲映射与点阵世界地图虚拟模块插件
├── docs/                    # 配置指标参考、开发文档与界面截图资源
├── e2e/smoke.spec.ts        # Playwright Chromium 桌面与移动端冒烟测试
├── mock/                    # 离线 Komari 1.6.2 模拟接口与 24 节点测试数据
├── scripts/
│   ├── check-locales.mjs    # 校验 11 种语言包与 zh-CN 的键集和占位符对齐
│   └── package-theme.mjs    # 将 dist/、主题清单与预览图打包为 release/*.zip
├── src/
│   ├── components/          # 顶底栏、节点看板、显示设置及 detail/ 详情面板
│   ├── i18n/                # i18next 初始化与 11 个按需加载语言包
│   ├── lib/                 # JSON-RPC 客户端、React Query 数据层与指标模型
│   └── styles/              # 深浅色设计令牌、OKLCH 流量单位着色与响应式布局
└── komari-theme.json        # Komari 主题清单与后台设置项定义
```

## 打包、CI 与参与贡献

提交 Pull Request 前需先在本地跑通完整检查：

```bash
npm run lint -- --deny-warnings
npm test
npm run package
npm run e2e
```

`scripts/package-theme.mjs` 遵循 [Komari 主题包规范](https://komari-document.pages.dev/dev/theme)，仅将 `dist/`、`komari-theme.json` 与 `docs/images/preview.png` 打入 `release/komari-theme-stock-<version>.zip`，因此 `docs/` 下的 Markdown 文档不会增加发行包体积。

[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) 会在 Pull Request、`main` 分支推送及手动触发时基于 Node.js 26 执行上述四项检查。在 `main` 分支上，若 `komari-theme.json` 中的 `version` 尚无对应的 `v<version>` GitHub Release，工作流会自动发布主题 ZIP（若检测到同名未发布草稿则会报错中止）。问题反馈与功能建议可提交至 [GitHub Issues](https://github.com/MR-MonkeyRay/komari-theme-stock/issues)。
