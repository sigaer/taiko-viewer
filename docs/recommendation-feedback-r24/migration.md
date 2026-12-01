# Viewer 数据库迁移与回滚

候选验收使用单独的 MySQL 8 数据目录和本地 Unix socket。上线时由 Viewer 数据库管理员在已核对的 Viewer 账号库中执行 [up.sql](../../taiko_viewer/scripts/sql/recommendation-feedback/up.sql)。前置表为使用 BIGINT UNSIGNED 主键的 InnoDB web_user_accounts、web_taiko_bindings。应用运行账号需要新表的 SELECT、INSERT 权限。请求处理不执行 DDL。

1. 先用 SELECT DATABASE() 和 SHOW CREATE TABLE 核对库、父表和已有同名表。保存迁移前的 schema。新表存在时应核对列、类型、外键和唯一索引，CREATE IF NOT EXISTS 只能跳过同名表。
2. 先建立 web_recommendation_feedback，再建立 web_recommendation_feedback_events。MySQL DDL 分步提交，若第二步失败，排除原因后可重跑。主表唯一键为账号、绑定、context、批次和动作。事件按 feedback_id、revision 唯一，context 与幂等键另有唯一约束。
3. 验证两表定义、外键和索引后再启用应用版本。首次反馈主表行和首事件在同一事务写入。主表的 frozen JSON 保存完整动作和观察基线，历史状态写入事件表。重读取每条记录最大 revision。删除绑定或账号时，关联私有记录按外键级联清理。
4. 回滚应用时可先撤回 R2.4 入口，保留两表以便恢复。需要撤销表结构时，先停写并一致性备份两张表、核对行数，再按 [down.sql](../../taiko_viewer/scripts/sql/recommendation-feedback/down.sql) 的子表、父表顺序删除。该脚本会删除全部反馈和事件。恢复时依次建表、恢复父表和子表，并核对每条记录连续的 revision、唯一键和行数。

验收脚本在临时库执行两次 up、真实写入、down 和重新建表，临时服务通过退出钩子关闭。生产迁移需另行安排。
