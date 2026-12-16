# BlackWhite

面向 [极简探针 Monitor](https://github.com/monitor-probe/monitor) 的服务器监控与资产工作台。

![BlackWhite 晶透亮色节点总览，使用测试节点](preview.png)

## 安装

在 Monitor 后台打开「主题」，选择「从 GitHub 安装」，填入 `https://github.com/imperatorwuming/monitor-probe-theme-blackwhite` 并启用 **BlackWhite**。

也可以在 [Releases](https://github.com/imperatorwuming/monitor-probe-theme-blackwhite/releases/latest) 下载 `theme.tar.gz`，上传至后台。手工安装时，将包解压到 `<themes-dir>/blackwhite/`。

## 主题功能

- **十种外观**。浅色、深色、跟随系统、光域未来、原生亮色和暗色、原生密集、极光玻璃、晶透亮色和暗色。节点工作台保留标准、大卡片、紧凑和列表视图，各外观按自身布局显示。
- **节点总览**。资源、配额、今日流量、到期与运维事项汇总，支持收藏、组合搜索、分组、多维标签、排序和保存视图。
- **实例工作台**。历史负载、上下行流量、按任务的延迟和丢包、节点资料、续费和流量周期。
- **多节点比较**。可选择多台节点、多项指标、监控任务以及自定义时间范围，查看对齐趋势、排名和统计摘要。
- **全面报告**。资源、网络、流量、资产、异常与证据六章内容，支持前一等长区间对照、离线 HTML、数据 JSON、浏览器打印 PDF。
- **BlackWhite 工作室**。管理员可统一配置外观、时区、设备视图、背景、资源汇总、资产、标签、保存视图和首页延迟任务。站点设置由 Monitor Hub 持久化。

## 网络观测

安装标准主题后即可使用 Monitor 原生延迟与丢包数据。要运行三网双栈路线和测速、IP 质量、流媒体解锁、BGP/RPKI、完整 TcpQuality / NodeQuality 测评或定时检测，请部署 [BlackWhite 网络观测服务](network-observatory/README.md)。启用接入后，检测计划、测量点、路线与测速详情、公开摘要、逐轮检查、分享和高清报告附件均在主题中操作。

晶透卡片展示双栈 IP 的注册地和使用地，以及流媒体和 AI 服务的分层检测依据。管理员可按 VPS 启用 Claude 与 Meta AI 的浏览器复核。

扩展服务和测量端安装包随 Release 单独发布。主题的原生安装、实时状态、历史指标和公开权限仍由 Monitor Hub 管理。

## 数据口径

- 实时快照通过 WebSocket 刷新，断线时使用节点列表接口兜底。节点公开可见性、地址和私有备注遵循 Hub 权限。
- 资源历史按 Hub 保留期请求。流量配额使用当前计费周期用量，自定义区间流量根据平均速率和实际观测分钟估算。
- 原生延迟图采用 Hub 分桶中位数与丢包比例。报告中的样本量指采样桶，历史覆盖指有读数的时段。
- 资产页使用站长填写的汇率。测量证据与当前配置在报告里分别呈现。导出的报告默认脱敏。

## 开发与验证

需要 Node.js 22.12 或更新版本。安装与浏览器流程已在 Monitor Hub 1.6.0 上验证。

```sh
npm ci
MONITOR_HUB=http://127.0.0.1:9911 npm run dev
npm run lint
npm test
npm run test:observatory
npm run package
```

可用 Chrome 或 Playwright Chromium 运行 `npm run test:browser`。测试目标为装有当前主题的测试 Hub，`MONITOR_TEST_URL` 可覆盖地址。默认测试需要两台公开节点和一个近期有样本的 Ping 任务。节点名、ID 和任务名可通过 `MONITOR_TEST_NODE`、`MONITOR_TEST_OTHER_NODE`、`MONITOR_TEST_NODE_ID`、`MONITOR_TEST_OTHER_NODE_ID`、`MONITOR_TEST_PING` 覆盖。配置 `MONITOR_TEST_COOKIE_FILE` 可额外检查保存设置和管理视图。

下列路径应由 Hub 提供 SPA 回退。首页、`/instance/:id`、`/instance/:id/report`、`/compare`、`/network-observatory`。数字 ID 入口 `/node/:id` 及其报告路由可继续访问。反代应允许 `/api/ws` 升级连接。

构建产物位于 `release/`。主题接口、压缩包规格及数据字段见 [Monitor 主题开发文档](https://monitor-document.pages.dev/dev/theme)。光域未来地球素材的授权见 [素材许可](public/luminous-assets-license.txt)。
