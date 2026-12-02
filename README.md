# BlackWhite

面向 [极简探针 Monitor](https://github.com/monitor-probe/monitor) 的独立状态页主题。一个页面查看服务器资源、网络质量、流量与续费状态。

![BlackWhite 桌面总览，使用测试节点](preview.png)

## 功能

- 节点总览支持搜索、状态和分组筛选、排序、收藏，以及标准卡片、紧凑卡片和列表。配色可选浅色、深色或跟随系统。
- 节点详情支持实时资源、历史趋势、多任务延迟和丢包、历史上传与下载量。对比页可选择最多八台节点。
- 资产页展示原始价格、计费周期、到期时间和当前配额。站长可手工配置汇率，供月均和年化统计使用。
- 节点报告支持下载离线 HTML、导出 JSON 和浏览器打印 PDF。报告包含历史观测、统计口径及配置快照。
- 站长可在主题内的设置页调整配色、默认布局和展示内容。设置存储在 Monitor Hub，浏览器内的显示偏好优先。

## 安装

在 Monitor 后台进入「主题」，选择「从 GitHub 安装」，填入 `https://github.com/imperatorwuming/monitor-probe-theme-blackwhite`，安装后启用 **BlackWhite**。

也可以从 [Releases](https://github.com/imperatorwuming/monitor-probe-theme-blackwhite/releases) 下载 `theme.tar.gz`。上传至后台并启用。手工部署时，将包解压至 `<themes-dir>/blackwhite/`，目录内应包含 `theme.json`、`preview.png` 和 `dist/`。

公开路由包括 `/`、`/node/:id`、`/node/:id/report`、`/compare`、`/assets` 和 `/settings`。反向代理需转发这些路径以及 `/assets/*` 和 `/api/*`，并允许 `/api/ws` 升级为 WebSocket。登录与节点权限由 Monitor Hub 管理。

## 数据

主题使用同源公开接口。持续开着页面时使用 WebSocket，连接中断时定时读取节点状态。历史范围由 Hub 保留期决定。周期累计流量读取 Hub 的计费周期计数，历史流量使用分桶平均速率和实际观测时长估算。延迟图使用分桶中位数，丢包图显示各桶丢包率。已登录的管理员可在详情查看管理数据，导出的报告使用公开配置和观测数据。

## 开发

需要 Node.js 22.12 或更新版本。已在 Monitor Hub 1.6.0 上验证。

```sh
npm ci
MONITOR_HUB=http://127.0.0.1:9911 npm run dev
npm test
npm run package
```

构建输出在 `dist/`。安装包和 SHA-256 校验文件位于 `release/`。主题接口见 [Monitor 主题开发文档](https://monitor-document.pages.dev/dev/theme)。
