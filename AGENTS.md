# AI 与开发者维护指南

先读 [README.md](README.md) 确认用户操作和部署方式，再按下表定位代码。此仓库只维护中文 SSV 门户的浏览器查看器和 Windows 安装工具。没有可直接登录的 ERP 实例、原厂应用或业务数据库。

## 从任务找到代码

| 任务 | 首先阅读 | 必须验证 |
| --- | --- | --- |
| 无按钮、重复按钮、嵌套页面 | [entry.js](entry.js) 的 attach 和 [loader.js](webviewer/loader.js) 的 findCubeButtonInDoc、injectReportButtonInDoc、historyEntries | 路径匹配、同源子页面、动态重绘后只出现一套按钮 |
| 查询后一直等待或打开错误文件 | loader.js 的 startQuery、watchCommand、download 和历史列表变化处理 | 只关联当前请求，处理无结果、多份新文件、登录页与超时，保留原下载 |
| 查看器空白、左侧菜单偏移 | loader.js 的 positionViewer 和 [viewer.css](webviewer/viewer.css) | 开关、缩放、全屏及退出全屏，门户横向位置保持不变 |
| 解压、乱码、指标或汇总错误 | [cus-engine.js](webviewer/cus-engine.js) 的 openCusBuffer、runPivot、queryRawPage、evaluateFormula | 用合成数据核对维度、总计、空值、筛选和分页 |
| 页面交互、Excel 导出 | [viewer.html](webviewer/viewer.html) 和 [viewer-app.js](webviewer/viewer-app.js) 的 loadCusBuffer、renderTable、exportRawExcel | 核对导出的实际行数、列名、排序和筛选结果 |
| 新入口、兼容版本、回退 | [setup.cmd](setup.cmd)、[deploy.ps1](deploy.ps1)、[build.mjs](build.mjs) | 检查、安装、回退各自的文件变化和失败路径 |

## 运行流程

~~~text
选定的门户脚本 + entry.js
  └─ 同源页面加载 loader.js
      ├─ 在线查看 → 触发原查询 → 接收本次结果或识别新增历史文件
      └─ 在线打开 → 读取选中的历史文件
          两条路径均由浏览器发起同源下载
          → 用 postMessage 将 ArrayBuffer 发送到 viewer.html
          → viewer-app.js 调用 cus-engine.js
          → 7z-wasm 解压 .cus，sql.js 读取报表内 SQLite
          → 透视 / 原始明细 / Excel
~~~

本地打开文件直接进入解析流程。引擎里的 SQL 查询针对浏览器内的报表副本。排查时不要连接生产数据库。保留下载的同源检查、消息来源与窗口校验、Ctrl 原下载行为以及原门户的权限控制。

## 复现与验收

在干净工作区运行以下命令，Node.js 版本建议 22 或更高。

~~~sh
npm ci --ignore-scripts
npm test
npm run build
~~~

- [自动测试](test/viewer.test.mjs) 目前覆盖入口匹配与去重、维度排序、公式优先级和源码中的绝对网络地址检查。测试通过无法证明真实页面能查到报表。
- 构建产物位于 `dist/bos-report-viewer/`。它包含 `assets.txt` 和依赖文件。修改源码后重新构建，勿直接修补 dist。构建会复制文件，不能依靠它清除旧产物。
- 需要验证部署时，在授权的临时项目副本记录入口 SHA-256。执行 Check 应无文件变化，Install 后应保留原件并出现查看器，Rollback 后入口哈希应与安装前相同。另测入口不匹配、重复安装、已安装资源被修改时能否拒绝操作。
- 页面验收按 README 的清单执行。分别报告自动测试、模拟门户、真实历史文件和真实新查询的结果。没有登录环境时明确标记未验证项。
- 发布前核对 package.json、package-lock.json、entry.js 的资源版本、loader.js 的激活日志、deploy.ps1 的备份目录和 README。检查暂存差异及文件清单。明确收到发布或部署指令后再操作对应目标。

## 诊断顺序

1. 先确认浏览器实际加载的 Fast 或 Common 入口。只看到服务器静态文件返回 200，仍需核对当前标签页的网络请求和激活日志。
2. 已激活但没有按钮时，检查报表所在文档和框架、原按钮触发函数、历史列表重绘。可在开发者工具元素面板搜索 `#bj-btn-online-view` 和 `.bj-history-open-btn`。
3. 有按钮但无数据时，分开验证历史打开和新查询。检查是否返回了登录页面、是否有多条新增记录、查看器是否发送 VIEWER_READY。不要自动选取未确认的历史文件。
4. 数据已显示时，用原始行数、透视汇总和导出行数判断是否完整。提供可复现的最小合成案例。

## 明细导出回归测试

从 1.1.1 开始，queryRawPage 保留浏览分页上限，buildRawWorkbook 通过独立游标读取全部明细。二者共用 prepareRawQuery。不要用单页结果代替导出结果。每批 2,000 条仅用于控制写入和让出界面的频率。

[明细回归测试](test/raw-export.test.mjs) 覆盖空结果、旧上限前后、Excel 读回、筛选排序和中途取消。运行百万行分表测试时，在 PowerShell 里设置环境变量后执行测试。

~~~powershell
$env:TEST_LARGE_XLSX = '1'
npm test
~~~

浏览器验收时检查取消后无下载、重新导出成功、所有工作表各有一行表头、总条数与筛选结果一致。

## 公开仓库边界

- 仅提交独立源码、文档、工具和合成测试。不得提交客户地址、凭据、会话、账号信息、真实报表、导出表格、截图、HAR、原厂脚本或安装备份。使用相对路径和占位数据。
- 不要通过关闭校验适配未知版本。先在受控副本比对差异并验证兼容性，再考虑加入经过验证的指纹。不要用另一台服务器的文件覆盖原有定制。
- 线上部署、覆盖升级和清理备份与修改 GitHub 文档是独立操作。遵守用户指定的范围，保留可验证的回退路径。
