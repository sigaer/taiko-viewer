# BOT R2.2 Recommendation Portfolio 候选集成

基线：Viewer main `9461b2fd01ddfe96b1c15b6db3317e8435093e89`（1.21.0）。候选分支：`feature/r22-recommendation-portfolio`，候选版本 1.22.0。未部署、未合并 main、未创建 Release。

## 功能

首页主推荐与 `/tools/recommend` 默认「组合推荐」共用同一个快照状态及组件。四模块固定顺序为 PB、FLAG、专项、皇冠；每模块最多四项，保留上游短缺，不排序、补位或重算。首页每行展示原动作的曲名、精确难度和星级、简短目标，提供「查看全部推荐」入口。PB 的简短文案只格式化原 target；完整 goal 及全部目标数值保留在 DTO 中。

桌面按四模块分区，手机纵向排列。详情仅在用户展开某个动作时请求；一次只展开一个动作，推荐理由另行默认收起。失败或版本不一致会隐藏旧数据，明确展示等待、已变化、暂无推荐或不可用状态。页面与组件缓存恢复时重新读取当前快照，不把之前的结果继续当作当前批次。

普通推荐、全部六维选项、目标推荐及原 API 保留。首页「选择目标」是独立入口，继续使用原 GoalPicker、goalOptions、CAS 确认和活动 Goal 管理；Bot 动作不转为 PlayerGoal。GoalPicker 的「更多推荐」进入 `?mode=ordinary`，主页「查看全部推荐」进入默认组合模式。Daily Progress、Recent Growth 及原 Overview 的 Goal 数据来源保持原实现。

## 契约来源与证据边界

本轮只读取上轮交接目录的两份 JSON Schema、两份脱敏示例和 API README，并将原文保存在 [contracts](../../taiko_viewer/server/services/recommendation-portfolio/contracts/)。未读取或克隆 Bot 实现源码。原始 API README 中的相对验证链接属于原交接包，并不表示 Viewer 包含 Bot 测试实现。

| 材料 | SHA-256 |
|---|---|
| Snapshot Schema | `35c670fd9330aa94adb8425a826903f365bdc6eb7f802307a4f14084f89003d8` |
| Action Schema | `5b03e1e0bc9a9090b54c393a48bb6769da16217b72361a34832a4b517000a765` |
| 16 项样本 | `1b5edf719dc12b7fa995a42f153bc5b8c64cd15f5f8b47e38dafc0d920f0d7ff` |
| 单曲详情样本 | `188a93998658f38f0efdf23d268b47d9da820b60b4e246d47d1d7d734fbff3b2` |
| API 文档 | `6deedcb502cab4512bcb31686cf0a5b072f35d1e0f40655b99ec688f29b062b6` |

v1 白名单提供 PB 稳定/挑战目标与分差，FLAG 官方分数线及适配，专项维度/阶段/部分负荷，皇冠状态/目标/判定标量，以及理由、摘要和置信度。它**未提供个人残差、群体参考值或完整谱面结构证据**。Viewer 对缺失数据明确显示「本批次未提供」，没有自行补算，也没有读取原始 EvidenceBundle。新增这些数据需要由独立 Provider 后续扩展契约。

## 服务端配置

[环境变量示例](../../deploy/bot-portfolio.env.example)：

```text
BOT_PORTFOLIO_BASE_URL=https://bot-center.example.invalid
BOT_PORTFOLIO_TOKEN=<独立服务间凭据>
```

配置仅进入 Viewer 服务端进程环境。BASE_URL 必须是 HTTPS origin，不接受路径、query、fragment、嵌入凭据或 HTTP；TOKEN 为 32–256 位 URL-safe 随机字符串，禁止复用开发者或管理 Token。两项未配置时返回不可用状态，不回退 V1。没有新增 Nuxt public 配置，也没有修改生产环境或代理。

上游只发送 GET，固定访问交接文档中的 current/action 路径。仅带独立 Authorization 和 Accept，不转发浏览器 Cookie 或其他凭据。每次请求有 8 秒截止和 256 KiB 响应上限，不跟随重定向、不重试、不使用旧缓存；上游错误体、网络诊断和凭据不进入浏览器响应。成功体中意外回显服务 Token 也拒绝读取。

## Viewer API

| 方法 | 路径 |
|---|---|
| GET | `/api/account/recommendation/portfolio` |
| GET | `/api/account/recommendation/portfolio/{batchId}/actions/{actionId}` |

两条路由都使用 `requireAccountUser()`。账号 identity 只取该登录用户服务端当前绑定，不接受任何查询参数；浏览器传入 `taikoId`、`userId` 或 `bindingId` 一律 400。响应和错误带 `Cache-Control: private, no-store`、`Vary: Cookie`。

current 返回 Snapshot v1 字段，加 Viewer 自身的 `profileId`、`viewerCatalogRevision`；每张卡加 `songId`、`course`。详情返回白名单详情字段，加相同的 profile/Publication 绑定，card 使用同一谱面投影。上游原始额外字段被严格 Schema 拒绝，不做宽松清洗后继续返回。

请求读取当前绑定并捕获不可变身份，在现有原生 Publication 共享读租约内执行。严格核对当前 manifest 的 identity、commitId、sequence 与 Bot `sourcePublicationId/sourceSequence`；返回前复验绑定和 Publication。没有读取历史批次充当当前的路径。

用 Viewer 官方曲库核对 `chartId= song:{songId}:course:{1..5}`、该难度是否存在、星级和上架状态。不通过 legacy_ids 换成另一个 ID，也不会用鬼难度代替里难度。读取前后核对整个官方曲库的身份/标题/星级/上架版本，变动中的读取返回 409。已完成的无关曲库更新若仍能验证所有冻结谱面，只更新 Viewer 曲库版本，不改变 Bot 目标。Bot catalogRevision 作为原来源元数据保留，不猜测其摘要算法。

详情先读取当前快照确认 batchId/actionId 可见，再读取该动作白名单详情，核对完整 card 和目标，最后再次读取 current 防止读中换批；动作移出时拒绝旧详情。Cohort 仅保留为来源版本，Viewer 不获取 Cohort 或重新运行推荐算法。原 Overview/GoalPicker 和 V1 工具的既有计算职责没有移入此 Provider。

| HTTP | 状态/代码 | 行为 |
|---|---|---|
| 401 | Viewer 登录验证失败 | 不调用 Provider。 |
| 400 | BINDING_REQUIRED / INVALID_REQUEST | 提示绑定，或拒绝参数/无效动作 ID。 |
| 404 | PORTFOLIO_NOT_FOUND / ACTION_NOT_VISIBLE | 无当前推荐；详情已移出时隐藏旧快照。 |
| 409 | PUBLICATION_MISMATCH | 等待成绩与推荐同步，不展示旧批次。 |
| 409 | CATALOG_MISMATCH / PORTFOLIO_CHANGED / profile-changed | 清除旧快照与详情，要求重新读取。 |
| 502 | INVALID_PROVIDER_RESPONSE | 契约或白名单校验失败。 |
| 503 | PROVIDER_UNAVAILABLE / CATALOG_UNAVAILABLE / PORTFOLIO_UNAVAILABLE | 不展示缓存或原始错误体。 |

客户端共享状态按登录用户、当前绑定 identity/source、绑定 generation、成绩同步 generation 隔离。切换/同步会立即取消请求并清空旧快照与展开详情；迟到结果不能写回。并发组件共享读取，在最后一个使用者离开时取消未完成请求。重新读取只是 GET，不换批、不刷新模型、不记录 Bot 曝光。

## 验证与交付

详见 [验证记录](validation.md)、[16 项逐项对照](sixteen-comparison.md) 与 [截图索引](screenshots.md)。API 测试使用真实 H3 路由及完整服务逻辑，Bot 侧只使用交接样本。浏览器测试编译真实 Home Surface、推荐页和共享组件，以隔离合成账号驱动真实 H3 Portfolio API，使用已有设计系统、字体与本仓库图标。首页的其他数据是原 Viewer 合成夹具。

复验均须运行现有内存隔离包装：

```bash
bash scripts/memory/run_qa.sh /absolute/node --experimental-transform-types --test taiko_viewer/tests/portfolioProvider.test.ts taiko_viewer/tests/portfolioService.test.mjs taiko_viewer/tests/portfolioClient.test.mjs
# 浏览器脚本从 taiko_viewer 目录运行：
bash /absolute/repository/scripts/memory/run_qa.sh /absolute/node --experimental-transform-types scripts/verify_portfolio_browser.mjs
```

候选构建使用 `run_build.sh` 包装 `taiko_viewer/scripts/verify_portfolio_build.mjs`，只构建当前工作区。此脚本为构建提供临时空数据和不可连接的测试 DB host，关闭外联；既有 Annual 公共 Schema 检查在临时目录执行，可通过 `TAIKO_ANNUAL_SCHEMA_PATH` 指定公共 Schema。没有调用部署脚本或替换运行产物。

真实 Bot 服务与其账本没有在本轮被连接或读取；零曝光结论来自固定只读方法/路径验证及 HTTP 记录，不冒充生产账本验收。真实 Token、HTTPS 入口与跨服务部署联调需在双方独立候选准备完成后另行执行。
