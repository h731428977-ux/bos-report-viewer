# BOS Report Viewer

面向伯俊 BOS 2.0 中文 SSV 门户的非官方报表查看器。浏览器本地解析支持的 .cus 和 .sdb 文件，提供多维透视、明细分页、筛选和 Excel 导出。仅供有权维护相应系统的管理员使用。

## 使用方式

在报表查询页选择「在线查看 · 网页版」，或在已有 .cus 文件旁选择「在线打开」。按住 Ctrl 点击原文件名可保留门户原下载行为。也可以在查看器内打开本地文件。只打开可信来源的报表。

## 构建离线包

在开发机使用 Node.js 22 或更新版本，在干净的源码目录中执行以下命令。构建时需要从 npm 获取锁定版本的依赖。

~~~sh
npm ci --ignore-scripts
npm test
npm run build
~~~

仅把 dist/bos-report-viewer 整个目录复制到 Windows 服务器项目目录以外的位置。服务器无需 Node.js。源码压缩包本身没有构建后的依赖文件。

## 安装和回退

适用于 Windows PowerShell 4.0 及以上、解压式 nds.war 和现代 Chromium 浏览器。先在测试环境验证。项目根目录指直接包含 portal422 的文件夹。入口限定为 /html/nds/portal/ssv/index.jsp。

1. 在浏览器开发者工具中确认页面加载 portal_aio_zh_CN_min.js。双击构建目录中的 setup.cmd，选 C 检查，确认后选 I 安装，每次按提示输入项目根目录。R 用于回退。
2. 若实际加载的是独立 common.js，改用下方 PowerShell 方式，将 Fast 改为 Common。一次只选一种入口。检查仅验证本地文件版本和构建资源，无法判断网页实际加载了哪个脚本。
3. 停用旧版扩展，Ctrl + F5 刷新。验证历史预览、查询、原下载和页面布局。若有多个节点，逐台确认。
4. 备份在项目根目录 bos-viewer-backup-110。请保留并限制访问。回退后查看器文件移入备份目录。程序会拒绝未知版本、已有安装或备份，不能直接覆盖升级。

~~~powershell
$root = Read-Host '项目根目录'
.\deploy.ps1 -Root $root -Entry Fast -Mode Check
# 经管理员确认后执行
.\deploy.ps1 -Root $root -Entry Fast -Mode Install
# 仅在需要还原时执行下一行
# .\deploy.ps1 -Root $root -Mode Rollback
~~~

脚本只向匹配指纹的门户脚本末尾追加入口，新增 html/nds/cxtab/webviewer 静态资源目录。不会修改 Java 类、服务器配置或业务数据库。回退前会检查已安装的脚本和资源，若被改动请先人工比对。请勿将部署后的门户文件、备份、业务报表或浏览器网络记录提交到公开仓库。

## 数据与权限

- 不需要提供账号、口令、API 密钥或数据库连接。查询使用原门户功能，下载请求使用浏览器当前同源登录会话，访问控制由原系统执行。请使用受保护的网络连接。
- 报表数据在浏览器中处理。导出文件保存在用户本机。没有遥测服务。源码中包含通用相对路径、页面元素名、报表文件结构和兼容性指纹。
- 此项目不包含原厂门户程序、实际报表、客户配置或部署备份。旧版本或定制页面的兼容性需现场验证。

## 第三方依赖

构建脚本将以下库从 npm 复制到离线包，并将随包许可放在 licenses。公开源码仓库不含这些二进制文件。

- [7z-wasm](https://github.com/use-strict/7z-wasm) 用于解压，见 License.txt 和 unRarLicense.txt。不得使用其中的 unRAR 源代码开发兼容 RAR 的压缩程序。
- [sql.js](https://github.com/sql-js/sql.js) 用于读取报表内 SQLite 数据，见 MIT 许可。
- [SheetJS xlsx](https://www.npmjs.com/package/xlsx) 用于 Excel 导出，见 Apache-2.0 许可。
