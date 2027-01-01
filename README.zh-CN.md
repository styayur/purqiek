# purqiek

在 Chrome 中打开网页，手动扫描日历链接、内嵌日历和活动。在侧栏核对结果，选出需要的条目保存在本机，再导出收藏。

[下载 v1.0.0](https://github.com/styayur/purqiek/releases/tag/v1.0.0) · [网站](https://styayur.github.io/purqiek/) · [English](README.md)

## 安装

1. 下载 `purqiek-extension-v1.0.0.zip`，根据同页的 `SHA256SUMS.txt` 校验并解压。
2. 打开 `chrome://extensions`，启用开发者模式。
3. 选择“加载已解压的扩展程序”，选中解压目录并保留该目录。

[兼容性报告](docs/acceptance/v1.0.0/compatibility-report.md)记录了 Chrome 和 Chromium 的测试范围。Edge 尚未验证。

## 收集和导出

1. 打开活动页面，点击扩展图标，选择 **Scan this page**。
2. 在侧栏查看每项资源的读取状态、诊断和 SHA-256 前缀。发现链接不代表已读取内容。
3. 按标题、UID 或日期搜索，筛选冲突并查看历史版本。升级无法恢复已被覆盖的原始数据。
4. 选择来源，导出发现包、活动 ICS、订阅源列表或原始文件。

发现包默认仅含元数据。原始记录可能是 HTTP 响应正文、网页内嵌文本的 UTF-8 快照或来源不明的旧记录，分享前请检查隐私信息。发现包采用 [Zakruor](https://github.com/styayur/zakruor) 的 [Discovery v1 契约](docs/engineering/data-contract.md)。
活动 ICS 保留浮动时间和时区标识，不推断缺失时区，也不展开重复规则。扩展不提供订阅和同步。

## 权限与隐私

- 无账户、后台扫描、遥测或远程脚本。安装时无需授予站点权限。
- 扫描仅自动获取同源 HTTP(S) 日历，每次最多 5 个，单个上限 5 MiB，总计 10 MiB，每次请求超时 15 秒。
- v1.0.0 下载包不读取跨源日历，也不抓取 `webcal://` 链接。选择 **Open in calendar app** 后，链接将交由系统处理。
- 疑似含凭据的网址会脱敏且不获取。使用 **Clear collection** 删除本地资源、事件及原始文件。

## 开发版与下载包的区别

当前源码仍显示 1.0.0。只有[尚未发布的开发版](CHANGELOG.md#unreleased)可在 **Resources** 下为跨源日历选择 **Grant access**。同意授权后会立即请求该日历。请在清空集合前从该页撤销授权，也可在浏览器扩展设置中检查站点权限。撤销授权会保留已存副本。

[构建和测试步骤](README.md#development) · [工程说明](docs/engineering/candidate.md) · [历史范围（v0.1.0）](docs/SCOPE.md) · [隐私说明](site/privacy.html) · [安全](SECURITY.md) · [Apache-2.0](LICENSE)
