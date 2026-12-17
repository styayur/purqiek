# purqiek

[English](../../README.md) · [简体中文](README.md)

一个本地优先的浏览器扩展：在你主动选择的页面上发现日历链接、内嵌事件与结构化事件数据，
把收集结果保存在本机，并导出一份经过审阅的发现包（Discovery Bundle）。

**v0.1.0 · Genesis** · Apache-2.0 · 站点：https://styayur.github.io/purqiek/

Purqiek 没有账户、没有服务器、没有遥测，也不在后台扫描。它只申请
`activeTab`、`scripting`、`storage`、`sidePanel` 四项权限，发布版清单的
host permissions 为空。

## v0.1.0 已实现

| 能力 | 状态 |
| --- | --- |
| 从弹窗或侧边栏显式扫描当前标签页 | 已实现 |
| 检测 ICS 链接、`text/calendar` alternate、`webcal` 链接、内嵌 `VCALENDAR` | 已实现 |
| 检测 JSON-LD（`Event`、数组、`@graph`、`EventSeries`）、Microdata、h-event | 已实现 |
| IndexedDB 本地收集；服务工作线程与服务重启后仍保留 | 已实现 |
| 同源 HTTP(S) ICS 获取，保存原始字节与 SHA-256 | 已实现，有限制 |
| 以 UID + RECURRENCE-ID 或页面内确定性 id 合并 | 已实现 |
| 冲突事件体作为变体保留，绝不覆盖 | 已实现 |
| 敏感 URL 识别、脱敏与拒绝获取 | 已实现 |
| 导出：发现包、事件 ICS、订阅源列表、原始文件 | 已实现 |
| 弹窗、侧边栏、静态产品站点 | 已实现 |
| 跨源 ICS 获取、`webcal://` 获取 | 未实现（只保留为链接） |
| 重复规则展开 | 不在范围内；不把规则展开为具体场次 |
| CalDAV、OAuth、账户、云同步、商店上架 | 不在范围内 |
| Chrome 应用商店 / Edge 加载项分发 | 不提供；仅提供解压加载的发布 ZIP |

完整边界见 [docs/SCOPE.md](../SCOPE.md)。

## 安装

1. 从 [v0.1.0 Release](https://github.com/styayur/purqiek/releases/tag/v0.1.0)
   下载 `purqiek-extension-v0.1.0.zip`。
2. 用同一 Release 中的 `SHA256SUMS.txt` 校验。
3. 解压 ZIP 并保留该目录。
4. 打开 `chrome://extensions` 或 `edge://extensions`，启用开发者模式，
   选择“加载已解压的扩展程序”，指向解压目录。

发布版没有必需的主机权限。扫描只读取当前页面及同源日历。跨源日历需在资源页主动授权后读取，可随时撤销，已归档的副本会保留。

## 使用

1. 打开一个列出活动或包含日历链接的页面。
2. 点击 Purqiek 图标，选择 **Scan this page**。
3. 在侧边栏查看资源、事件、访问状态、覆盖状态、诊断信息和 SHA-256 前缀。
4. 导出发现包、事件 ICS、订阅源列表或原始文件。

每个资源都会报告访问与覆盖状态：例如已获取或内嵌数据为 *parsed*，
仅发现的链接为 *not read*，浏览器阻止读取时为 *awaiting permission*。
`SENSITIVE_URL_NOT_FETCHED`、`CROSS_ORIGIN_NOT_FETCHED` 等诊断码会说明拒绝原因。

## 导出

| 导出 | 内容 |
| --- | --- |
| 发现包 | schema `purqiek-discovery/1`：资源、事件、证据、原始文件与 SHA-256、范围、警告、排除项 |
| 事件 ICS | 仅已收集事件；被排除事件会列出原因。floating 时间保持 floating，zoned 时间保留 `TZID`，不推断 UTC 时刻 |
| 订阅源列表 | 制表符分隔的资源 URL，仅链接 |
| 原始文件 | 实际获取的原始字节，绝不是重新序列化结果 |

发现包 schema 由配套项目
[styayur/zakruor](https://github.com/styayur/zakruor) 定义。Purqiek 保存一份
字节一致的副本，并在 `npm run check:schema` 与 CI 中校验 SHA-256。
两个项目保持独立仓库、独立发布。

## 隐私与安全

- 无账户、OAuth、遥测、分析、远程代码或第三方脚本。
- 不申请 `all_urls`、历史记录、Cookie、webRequest 或 downloads 权限。
- 扫描时只获取同源 HTTP(S) 日历文件；每次扫描最多 5 个，单文件上限 5 MB，超时 15 秒。
- 疑似包含凭据的 URL 会脱敏保存，且永不获取。
- **Clear collection** 会删除 IndexedDB 中的资源、事件与原始文件。

详见 [site/privacy.html](../../site/privacy.html) 与 [SECURITY.md](../../SECURITY.md)。

## 开发

```bash
npm ci
npm run typecheck
npm test                    # Vitest 单元与契约测试
npm run validate:manifest
npm run build               # dist/extension
npm run e2e                 # Playwright Chromium
npm run license-audit
npm run secret-scan
npm run check:schema        # 需要同级 Zakruor 检出或 ZAKRUOR_SCHEMA
npm run package:release     # release/*.zip + SHA256SUMS.txt
```

`package:release` 会构建扩展、校验版本一致性，并在 `release/` 下生成确定性
ZIP 与 `SHA256SUMS.txt`。缺少 Zakruor 参考时，`check:schema` 记为 NOT_TESTED；
CI 与发布检查使用 `--require-reference` 使其变为失败。

## 测试与证据

- 43 个 Vitest 测试覆盖检测、内嵌 ICS 解析、合并/冲突、导出、schema 校验、
  URL 脱敏、清单不变量与静态站点。
- 4 个 Playwright 测试在真实 Chromium 中运行：发布版零 host 权限且零网络请求；
  完整扫描 → 获取 → 存储 → 导出 → 重启流程；解压发布 ZIP 并以未打包扩展加载；
  离线渲染站点。
- 完整流程测试使用 `dist/extension-e2e`，仅添加
  `host_permissions: ["http://127.0.0.1/*"]`，以便自动化走同一套注入与获取代码。
  **该构建不是发布产物。** 发布版清单另行验证为零 host 权限。
- 联合验收使用 Purqiek 真实导出路径产生的发现包，交给 Zakruor 导入并转成 ICS，
  再由独立 iCalendar 解析器复核；不以手写理想 JSON 作为唯一证据。

## 限制

Purqiek 不是日历客户端：不订阅、不同步、不展开重复规则、不猜测缺失时区。
跨源与 `webcal://` 资源只保留为链接。完整矩阵见 [docs/SCOPE.md](../SCOPE.md)。

## 许可证

Apache-2.0，见 [LICENSE](../../LICENSE)。
