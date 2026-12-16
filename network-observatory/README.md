# BlackWhite 网络观测

BlackWhite 的独立观测服务为极简探针主题提供三网线路、双栈测速、按线路和测点采样、BGP/RPKI、IP 质量、解锁、检测计划和历史报告。主题本身由 Monitor Hub 托管。观测服务和 VPS 测量端独立运行。

## 启动观测服务

下载同版本 Release 的 `BlackWhite-Network-Observatory-server.tar.gz` 与校验文件。解压后，使用 Node.js 22.12 或更新版本运行：

```sh
MONITOR_HUB=http://127.0.0.1:9911 \
BLACKWHITE_PUBLIC_ORIGIN=https://monitor.example.net \
BLACKWHITE_OBSERVATORY_DATA=/var/lib/blackwhite-observatory \
node server.mjs
```

服务默认绑定 `127.0.0.1:9912`。把公开站点同源的 `/blackwhite-observatory/` 路径完整转发到该地址。示例 Nginx 配置：

```nginx
location /blackwhite-observatory/ {
    proxy_pass http://127.0.0.1:9912;
    proxy_set_header Host $host;
    proxy_set_header Origin $http_origin;
}
```

其余路径继续由 Monitor Hub 处理。在 Monitor 后台「主题 → BlackWhite → 设置」启用「接入 BlackWhite 网络观测」。登录后，在 BlackWhite 工作室的「网络观测」管理计划和探测器。服务使用同源会话向 Monitor Hub 校验管理员权限。访客只可读取站长发布给公开节点的摘要，分享报告使用带有效期的单独链接。

公开节点的后台清单通过 Monitor 同源公开接口刷新。管理员打开工作室时会更新私有节点清单。若长期无人登录期间也要调度私有节点，可将有效的 Monitor 管理会话放在仅服务账户可读的文件中，并使用 `BLACKWHITE_MONITOR_SESSION_FILE` 指向该文件。文件内容格式为 `monitor_session=<token>`。会话过期后应更新文件。主题设置面向访客公开，凭证文件放在服务端即可。

## 接入测量端

查看工作室「探测器与测量点」生成的命令，用探测器凭证接入对应 VPS 或独立测量点。探测器通过出站 HTTP(S) 连接观测服务。命令中的观测节点标识由 Monitor 数字 ID 稳定生成。使用各版本 Release 的 runner 安装脚本和校验文件也可手工安装。

Linux 支持 systemd 和 OpenRC。完整 TcpQuality / NodeQuality 检测需要在目标机器显式启用执行器，消耗额外流量、CPU 和临时空间。行政管理、服务托管与探测发起均由站长控制。

## IP 与流媒体、AI 检测

使用 BlackWhite 1.2.0 的主题和观测服务，以及 1.18.0 探测器。可以重新运行已有的 IP 质量与流媒体解锁方案，也可以等待下一次定时执行。晶透卡片区分 IP 注册地和使用地，悬停可查看判定依据。原有轮次仍可查看。

检测会记录网页入口、地区限制、验证提示和限流。Claude 与 Meta AI 网页结果有待确认时，探测器会匿名核对服务接口。「接口可达」表示收到了预期的认证响应。「地区支持」来自地区名单。[Claude 地区名单](https://www.anthropic.com/legal/supported-regions)、[Gemini 网页地区名单](https://support.google.com/gemini/answer/13575153?hl=en)

在 BlackWhite 工作室的「网络观测 → 浏览器深度检测」勾选 VPS 并保存。默认全部关闭，从下次领取任务起生效，公开摘要范围由首页发布设置独立管理。选中的 VPS 需预装 Chromium 或 Chrome，并允许探测器以非 root 用户在浏览器沙箱内运行。浏览器通过临时配置读取公开页面。浏览器不可用时，报告仍会保存轻量检查结果。

## 验证

在仓库根目录运行 `npm run test:observatory`。构建服务和测量端分发包使用 `npm run package`。
