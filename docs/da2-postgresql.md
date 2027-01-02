# Viewer #61 PostgreSQL 迁移与业务接入

Bot #33 同分支的 `da2` 统一运行迁移与版本管理。Viewer 的 `taiko_viewer/scripts/da2_identity` 包含 Identity 20 张源表和 Product 3 张源表的离线导入器，以及服务端运行表。下列业务入口已接入隔离 PostgreSQL。未部署，未切换生产写主。

## Wave 1.1–1.3 隔离运行

在两个同名分支工作树为同级目录、Bot 侧已安装基础设施及授权契约的专用测试实例中运行。使用 Node 24，Viewer 依赖由 `npm ci` 安装，Python 需具备 Bot CLI 的运行依赖和 `psycopg2`。从 `taiko_viewer` 运行，环境沿用 Bot 端隔离库的 `DA2_TEST_SOCKET`、`DA2_TEST_PORT`、`DA2_TEST_DB` 和 `TAIKO_ALLOW_TEST_DB_MUTATION=1`。

```sh
export NODE_ENV=test TZ=Asia/Shanghai
export TAIKO_BOT_REPO="$(realpath "$PWD/../../taiko-bot")"
export PYTHONPATH="$TAIKO_BOT_REPO:$PWD/scripts${PYTHONPATH:+:$PYTHONPATH}"
npm run test:da2
```

在本机的嵌套目录里，请将上面的 `TAIKO_BOT_REPO` 设为 `/home/sigaer/taiko-bot`。使用已执行 `da2.bootstrap.prepare` 的一次性隔离库 `da2_wave1_test` 和该库的专用 Unix socket。运行前检查 `DA2_TEST_SOCKET`、`DA2_TEST_PORT` 和 `DA2_TEST_DB`，显式设置 `TAIKO_ALLOW_TEST_DB_MUTATION=1`。测试安装实际的曲库视图、账号迁移和访问授权，使用新库重跑。

测试入口为 `tests/da2Viewer.test.mjs`。缺少隔离 socket 时跳过，验收需确认没有跳过。测试自建 UUID 和合成用户，调用 H3 服务函数、数据库与真实 Python 子进程。测试只替换 Python 启动路径和上游取数，模拟一次进程回复丢失。未使用线上身份、Cookie、MySQL 连接或外部 API。禁止读取旧业务 JSON、SQLite 和成绩目录，同时禁止创建 MySQL 池。

| 业务入口 | 隔离验证 |
| --- | --- |
| Account DB / Identity | 密码登录、会话签发与注销、当前绑定和每日活跃 |
| OIDC | 浏览器会话、受限声明、授权同意、授权码 8 次并发消费仅 1 次成功、注销后拒绝使用 |
| Product / Developer API | 令牌验证及撤销、v1 公共元信息与曲库、别名、谱面、日配额为 2 时 6 次并发请求中 4 次被限流 |
| 同步 | 从 Control 加载分发目标并拒绝未配置目标。先提交空回执，Bot 校验绑定及回执，CLI 发布成绩，Viewer 在同一事务中写日志并补回执。重复请求复用日志，冷却期拒绝新请求。Bot 成功后丢弃回复，再断开连接重连，同请求和新请求均阻止重发 |
| Score | Viewer 通过 Bot bridge 分块读取当前成绩和历史，按字节数和摘要核验。写入后验证暂存值，换租约再读取已发布视图和历史 |
| Annual / Community / UGC / Admin | 年度准入与生成、渲染开关，版块公开帖子计数，谱面解析和停用拒绝，审计事件追加与筛选 |

`TAIKO_DA2_RUN_ID` 选择专用运行批次，连接仅允许本机私有 Unix socket、测试库、关闭 TCP 的专用集群。连接检查完成后按事务切换到对应域角色。业务运行仅接受已激活的 `runtime` 分区，未验证的迁移数据不会自动生效。跨域读取权限拒绝、运行编号漂移和丢失编号均已验证。环境中不设置该变量时保持现行服务行为，待切换验收后移除旧路径。

## Wave 2 业务入口与验证边界

在 `da2_wave1_test` 运行上述测试。隔离环境使用合成用户和成绩，关闭外部 Portfolio 调用。静态语言包、程序版本和 API 契约可读。测试对 Node 业务文件读取、SQLite 模块加载和 MySQL 建池设置拒绝钩子。此项验证的范围仅限下列调用链，不能证明整站可切换。真实历史导入与应用验收分开统计。

| 服务入口 | PostgreSQL 调用及合成断言 |
| --- | --- |
| 目标和成长 | `writePlayerGoal` 在成绩租约下通过 Identity 契约锁定用户及绑定，按 Score 契约查询谱面锁。两次并发创建只生成一个目标，旧版本取消返回 409，重新创建后成绩提升 50,000 分触发一次完成。重复评估结果一致。同步成功后调用原目标评估流程。 |
| 测量和历史 | `upsertGrowthMeasurement` 对同一成绩版本的六次并发写入只新增一行。上海日期的历史点拒绝覆盖，错误绑定拒绝写入。成长历史联合读取处于同一租约内的成绩及每日能力、Product 测量和目标完成事实。 |
| Score 当前只读 | 将封存的合成成绩迁移到 SLIM，通过 Viewer 桥读取成绩和空历史。缺少原生同步证据时不能核验成长目标。读事务不能升级为写事务，线上写入通道拒绝无凭据或绑定不匹配的请求。 |
| Community | 真实偏好、反馈与帖子浏览记录函数。关闭历史后不新增，开启后重复浏览不重复计数，清空生效。 |
| UGC | 难度投票、标签替换、技巧写入和软删除、帮助票、个人状态与公开摘要。失效标签回滚，不能自投，重复投票只计一次，删除后不可见。公开作者信息通过 Identity Repository 批量读取。 |
| Annual 与 Admin | 邀请验证绑定会话。四次并发兑换只消耗一次，另一个用户不能复用。验证年度权限、事件去重、问卷落库和管理提示等级单调递增。管理操作验证到 Repository，未调用线上管理员认证。 |
| OIDC | 从合成离线导出激活的 Interaction 更新后在 runtime 分区可重新读取。原始导出保持不变。多位数组下标、空键和转义键可回放，拒绝稀疏数组、错误类型、非法路径及无法精确表示的数字。 |

2026-12-14 本轮隔离测试通过 1 个组合场景，未跳过。三日成长历史读取 7 份合成快照，返回 2 条测量和 1 条完成事实。最早日期前缺基线，覆盖状态保持 partial。另有 139 项相关单测通过。使用临时解释器加载同分支 `taiko_store.bridge`，旧存储合成对照 `tests/growthRequestEvidence.test.mjs` 13 项通过，验证 Passport 输出和历史共享行为。

### 尚待收敛的存储

- `identity.document_node` 的运行时读写仍用于 `web_oidc_provider_objects.payload`。会话、主体、有效期、授权关系及消费状态有独立列。手动账号创建初始成绩以及服务授权和授权审计的 scopes、sources、principals 仍仅有离线节点映射，不能直接恢复授权。后续需将固定的授权集合及其成员次序落为关系表，并按 Score 契约引用初始版本。
- `product.document_node` 仍承载 `web_data_sync_logs` 的目标列表和各目标结果。回执独立存储请求、哈希和日志引用。原文的空格、键顺序可能与重建文本不同，旧回执若无法验签则阻断重发。下一步按日志与序号展开每个目标和结果，独立核对原始摘要及运行时回执。
- 目标正文、成长维度、年度事件元数据和反馈答案使用各域 SQL 表内的 JSONB。固定查询列、所有者、版本和唯一性已独立约束，后续要继续拆出稳定结构。数据库中的这些字段没有对应的运行时文件副本。
- MySQL 依赖仍包括注册及重置、绑定写入与删除、手动账号恢复、私有开发者资源、成长近期游标、年度报告生成与反应、论坛发帖、UGC 举报和审核、管理流量及分析。此处未授权任何旧数据删除。未接入入口在隔离模式下不能调用旧 MySQL 业务库。
- 旧文件调用仍需逐项处理，包括 `account/recommendation-tool.ts` 的评分输入路径、`tools/chartConfig.ts` 的分析 JSON、`content/persistentCache.ts` 的磁盘缓存和年度邀请码文件。现有测试未覆盖完整 HTTP 与 OIDC 客户端、真实凭据切换、远端同步、Portfolio 服务授权及冻结批次获取，也未覆盖所有成长计算和外部 Worker。

## 两域联合导入

在 Bot 根目录将 Viewer 的 taiko_viewer/scripts 加入 PYTHONPATH，运行 `python3 -m da2.bootstrap` 安装两仓版本及授权函数。使用同一快照号分别调用 `da2_identity.ingest`，随后对新业务 UUID 调用 `da2_identity.activation.promote(conn, identity_run, product_run, runtime_run)`。测试使用合成账号、绑定和开发者令牌经这条路径进入登录和同步业务，其余外围测试表按域独立准备。

分区必须齐全、状态已验证、差异为零。逐表重新计算 SQL 投影和原始导出摘要，任一失败同时回滚两域。水位字符串仅标识同批输入，无法独立证明采集时刻或账号归属。任何已出现会话撤销或授权码消费的离线批次拒绝首次激活。已激活源只能对应一个目标，重复调用不覆盖业务变更。该接口只在专用测试库内验证，不得用来恢复真实权限。跨域身份不进行自动合并。

## 输入约定

- 先导出同一水位的完整表集，文件名为表名加 .jsonl，空表需提供空文件。输入仅限独立测试实例的合成快照。每行一个对象，字段取 ADR-001 的 source_columns.csv 全列，不能漏掉可空字段。按主键稳定排序。列名对应 SQL 目标列名去掉末尾的 `_document`，不接受多余字段、重复键、浮点 ID 或带时区的 DATETIME。时间为上海本地墙上时间，二进制为 Base64，原生 JSON 传解码值，旧文本中的 JSON 传原字符串。
- 主键和唯一约束带运行编号。无符号 64 位转 numeric(20,0) 并检查范围。issuer、subject 的二进制原值保存为 bytea。空字符串、空容器、文档 null、SQL NULL 各自保留。结构化值拆为带路径、序号和类型的节点，原始导出行受限留存并核对 SHA-256。导出表示不能证明 MySQL 接收前的报文字节。
- 数据库精确唯一约束配合用户名、邮箱和来源键的大小写、重音及尾空格碰撞初筛。初筛只能隔离，不等同于 MySQL 排序规则。上线前仍需校对源排序权重和所有唯一索引。
- 账号、绑定、QQ、验证、撤销、手动账号、授权策略及 OIDC 属 Identity。开发者令牌及同步日志回执属 Product。公开成绩令牌由 Bot.Score 管理。历史 web_user_score_tokens 属隔离档案，不恢复为有效令牌。禁止从本工具直接给另一域写表。
- `IdentityRepository` 只检查已验证分区，按会话哈希加事务锁。消费授权码和撤销分别保留回执。过期、已消费、缺会话、主体不符、撤销均拒绝。TypeScript 适配器也核对会话和消费记录。全域授权策略与撤销传播仍需验收。

详见 [身份差异报告](da2-identity-differences.md)。当前共同来源 587 项仍缺同水位行级证明。离线分析不授予运行权限。

## 真实曲库与校准验证

已在隔离运行中联测 2,996 首歌曲、1,523 个评分条目、开发者 API 的 12,079 张谱面。原歌曲数据 8,773,476 字节，PG 查询上限调整为 16 MiB，仍限制为 10,000 行。V2 接口读取已发布 CSV 对应的 SQL 视图，检查表头、连续序号、谱面唯一性和有限数值。重新导出的 6,164 个定数条目与输入 CSV 字节摘要相同。此导出无法证明上游新鲜度和 TJA 分支，保留 stale 标记，不补造分支。动态刷新和谱面分支证据仍待迁移。

通过 `node scripts/prepare_tja_runtime.mjs` 核对锁定代码，再由 Bot 的 `da2.models.register_rating` 向指定曲库运行登记 13 个校准参数和可执行文件摘要。Viewer 在父进程读取参数，隔离计算器仅从管道接收参数头和谱面，不获取数据库凭据。计算器检查制品版本与参数完整性。测试命令为 `node --test tests/da2Rating.test.mjs tests/da2Published.test.mjs`，需另设该曲库的 TAIKO_DA2_RUN_ID、DA2_EXPECT_SONGS、DA2_EXPECT_RATINGS 和 DA2_EXPECT_V2_SHA256。缺少输入而跳过的测试不能算验收通过。
