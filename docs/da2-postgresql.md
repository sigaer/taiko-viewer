# Viewer #61 PostgreSQL 迁移与业务接入

Bot #33 同分支的 `da2` 统一运行迁移与版本管理。Viewer 的 `taiko_viewer/scripts/da2_identity` 包含 Identity 20 张源表和 Product 3 张源表的离线导入器，以及服务端运行表。下列业务入口已接入隔离 PostgreSQL。未部署，未切换生产写主。

## Wave 1.1–1.3 隔离运行

在两个同名分支工作树为同级目录、Bot 侧已安装基础设施及授权契约的专用测试实例中运行。使用 Node 24，Viewer 依赖由 `npm ci` 安装，Python 需具备 Bot CLI 的运行依赖和 `psycopg2`。从 `taiko_viewer` 运行，环境沿用 Bot 端隔离库的 `DA2_TEST_SOCKET`、`DA2_TEST_PORT`、`DA2_TEST_DB` 和 `TAIKO_ALLOW_TEST_DB_MUTATION=1`。

```sh
export NODE_ENV=test TZ=Asia/Shanghai
export PYTHONPATH="$PWD/../../taiko-bot:$PWD/scripts${PYTHONPATH:+:$PYTHONPATH}"
npm run test:da2
```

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

仍需实施的部分包括真实 Viewer 同水位导入、真实身份与凭据的切换复核、账号注册与密码重置、绑定写操作、私有资源授权与开发者私有 API、目标评估、年度报告生成、论坛发帖、UGC 投票、管理流量采集等。当前外部同步仅验证本地目标和模拟上游，目标评估返回 `evaluation-error`。未覆盖完整 HTTP/OIDC 客户端交互和线上切换。未接入的 MySQL 入口在隔离模式下拒绝访问。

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
