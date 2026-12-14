# Viewer #61 首轮离线工具

使用同名迁移分支 Bot #33 的 `da2` 作为唯一基础设施与版本执行器。Viewer 的 `taiko_viewer/scripts/da2_identity` 维护 Identity 20 张源表、Product 开发者令牌和同步 3 张源表的迁移及候选 Repository。运行方式见 Bot 的 docs/da2-postgresql.md。没有修改 Nuxt、移动端、线上 MySQL 池、登录流程、版本或部署。

## 输入约定

- 先导出同一水位的完整表集，文件名为表名加 .jsonl，空表需提供空文件。输入仅限独立测试实例的合成快照。每行一个对象，字段取 ADR-001 的 source_columns.csv 全列，不能漏掉可空字段。按主键稳定排序。列名对应 SQL 目标列名去掉末尾的 `_document`，不接受多余字段、重复键、浮点 ID 或带时区的 DATETIME。时间为上海本地墙上时间，二进制为 Base64，原生 JSON 传解码值，旧文本中的 JSON 传原字符串。
- 主键和唯一约束带运行编号。无符号 64 位转 numeric(20,0) 并检查范围。issuer、subject 的二进制原值保存为 bytea。空字符串、空容器、文档 null、SQL NULL 各自保留。结构化值拆为带路径、序号和类型的节点，原始导出行受限留存并核对 SHA-256。导出表示不能证明 MySQL 接收前的报文字节。
- 数据库精确唯一约束配合用户名、邮箱和来源键的大小写、重音及尾空格碰撞初筛。初筛只能隔离，不等同于 MySQL 排序规则。上线前仍需校对源排序权重和所有唯一索引。
- 账号、绑定、QQ、验证、撤销、手动账号、授权策略及 OIDC 属 Identity。开发者令牌及同步日志回执属 Product。公开成绩令牌由 Bot.Score 管理。历史 web_user_score_tokens 属隔离档案，不恢复为有效令牌。禁止从本工具直接给另一域写表。
- `IdentityRepository` 只检查已验证分区，按会话哈希加事务锁。消费授权码和撤销分别保留回执。过期、已消费、缺会话、主体不符、撤销均拒绝。本轮只验证 Python 候选 Repository，尚未替换 TypeScript 适配器，也未完成全部授权策略或撤销传播。

详见 [身份差异报告](da2-identity-differences.md)。当前共同来源 587 项仍缺同水位行级证明。离线分析不授予运行权限。
