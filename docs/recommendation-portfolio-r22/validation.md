# R2.2 Viewer 验证记录

日期：2026-12-01。候选基线 main `9461b2fd01ddfe96b1c15b6db3317e8435093e89`，分支 `feature/r22-recommendation-portfolio`。本轮没有部署、生产数据写入、合并 main 或创建 Release。

## 自动化测试

`qa-37a1be17d999`：**59 项通过**，详见 [测试记录](evidence/portfolio-tests.txt)。`npm run test:portfolio` 使用相同文件集合；必须在现有 `run_qa.sh` 内执行。原 Daily SSR 单测保留少量未注册设计系统子组件的测试夹具警告；真实浏览器检查注册完整组件，0 page error。

| 范围 | 已验证 |
|---|---|
| 服务间请求 | HTTPS 专用配置；固定 current/action GET；拒绝重定向；8 秒截止；256 KiB 响应上限；无 Cookie 转发；错误体和 Token 回显保护。 |
| 契约/白名单 | 原样使用交接 Draft 2020-12 Schema；16 卡与单曲样本验证；拒绝额外玩家字段、raw/path、重复 action、错误模块及跨模块证据。 |
| 绑定与权限 | 未登录无 Provider IO；浏览器 taikoId/userId/bindingId 被拒绝；当前绑定来自服务端；读取前后复验账号、绑定 ID、源类型和 Publication。 |
| 16 项一致性 | 模块配额与顺序、完整卡片/目标逐字段一致；songId/course 从 chartId 精确匹配；PB 简短文案保持原目标整数。 |
| 原生版本 | 不同 sourcePublicationId、sequence、无当前 Publication 或读中推进均拒绝展示旧推荐，返回 409 等待；没有 V1 fallback。 |
| 当前详情 | 只允许当前可见动作；未知、隐藏、旧批次和读取中换出动作均拒绝；完整 card/目标与 current 比对。 |
| 曲库 | 缺失目录/谱面、星级变化、下架、难度变化、读中版本变化均拒绝；里难度 course 5 与 10★ 分开校验；legacy_ids 不代换谱面。 |
| Cohort / 版本 | 无关曲库/Cohort 更新不改变冻结目标，不在 Viewer 重算。 |
| 客户端竞态 | 账号、绑定、同步 generation 变化立即清空；中止当前/详情请求；迟到结果丢弃；组件重叠共享请求不会被前一使用者卸载取消。 |
| Goal / Growth | 原 Surface 的 GoalPicker 打开、替换、CAS、完成/不可确认、失败和刷新恢复；Daily Progress 与 Recent Growth 的归属/去重、缺失状态；原 V1 工具账号竞态；版本信息投影。 |

浏览器最终凭据 `qa-4b55ca906c4d`，**10 组检查通过、0 page error**。使用 Chromium，一次一个页面，在同一内存隔离任务中启动/关闭专属 Vite 与 H3 listener。验证实际 Home Surface 和推荐页的桌面/手机/深色布局、默认组合模式、按需详情、理由默认收起、等待状态清空、GoalPicker 独立用户确认，以及普通推荐和全部六维的原请求参数。实际 KeepAlive 往返还验证首页与工具页恢复时重读同一批次，并回到组合模式。单曲目标、模块顺序、原 chartId、actionId 与 DOM 中的 songId/course 逐项核对。没有把静态 HTML 模拟图当作真实组件截图。

12 个既有 V1、Goal、Overview、Daily Progress、Recent Growth 相关实现文件与给定 main 基线逐字节相同，详见 [源码一致性证据](evidence/portfolio-legacy-parity.json)。Homepage Surface 的替换只涉及推荐展示和独立 Goal 入口，原目标交互继续经过行为测试。浏览器记录的上游读取仅 current/action，没有 Bot 变更调用；独立 GoalPicker 的一次用户确认才产生一次合成 PlayerGoal 操作。

对照报告见 [16 项逐项对照](sixteen-comparison.md)，截图见 [截图索引](screenshots.md)。浏览器记录和原实现源码比对记录保存在本目录 `evidence/`。

## 候选构建

在既有 `run_build.sh` 中执行 `scripts/verify_portfolio_build.mjs`，无部署动作。候选完整 Nuxt client、SSR、Nitro 及原 TJA runtime 构建通过；既有 Annual 公共 Schema 类型检查也通过。构建仅在该 worktree 生成忽略的 `.nuxt/.output/.tja-runtime`，没有替换任何运行产物。

- Nuxt 阶段约 **158.6 秒**；末次记录 Node RSS **3849 MiB**。
- 使用 MemoryHigh 4608 MiB / MemoryMax 5 GiB 的已有构建包装；新 QA 使用 2/3 GiB 包装。
- 构建和浏览器均使用临时空/合成运行数据；无真实数据库连接，构建外联由已有 no-egress preload 拒绝。
- Nitro 构建路由表包含两个新增 GET 路由。客户端产物中未发现 `BOT_PORTFOLIO_TOKEN` 或 `BOT_PORTFOLIO_BASE_URL`。
- 构建有既有 reverse-OIDC bigint target 与 PWA 空 payload glob 提示，无构建错误。没有为本功能扩大它们的改动范围。

完整原始构建日志保留在 `/var/tmp/taiko-viewer-r22-candidate-build.log`，可分享的关键结果见 [build-summary.json](evidence/build-summary.json)。

## 验证边界

Bot 侧依据仅为转交的 Schema、示例及 API 文档。API 测试使用真实 Viewer 路由处理器和业务校验，账号/Publication/曲库及 Bot 响应为隔离合成输入；不冒充真实服务间部署验收。浏览器验证实际 SFC 和路由页面，并未启动生产 Viewer 壳层或真实 SQL/登录服务。

本轮未配置真实服务 Token，未连接生产 Bot，也未访问其曝光账本。记录表明 Viewer 只发固定 GET、没有任何 Bot 变更调用；零曝光依赖上游已交接的只读 API 契约。跨服务公网 HTTPS、真实账号 Publication 与生产账本验收仍需在独立部署任务中完成。

现有 v1 白名单缺少个人残差、群体参考值与完整谱面结构数据，界面显示未提供。没有从 V1/V2 算法、其他玩家或内部文件拼补这些字段。
