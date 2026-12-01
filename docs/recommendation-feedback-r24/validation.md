# R2.4 候选验收记录

2026-12-01。Viewer 使用独立候选工作区。QA 通过宿主的串行锁和内存隔离监督器运行，构建使用 run_build.sh 与候选离线构建脚本。隔离 QA 标识为 qa-03e8b9dde572。

| 验收对象 | 实际执行与结果 |
| --- | --- |
| 反馈与追踪 | 7 项通过。含独立自报、枚举、源切换、谱面身份、缺失分数、FLAG、皇冠、两组 V2 六维、指标分母和导出字段。原生成绩测试在私有临时目录写入两次合成 Publication，经真实租约读取，观察到 PB 从 900,000 升至 920,000，尝试仍为未报告 |
| H3 与 MySQL 8 | 1 项完整集成场景通过。实际 HTTP 经过四个 handler 和业务服务，测试会话和上游批次使用合成数据，事务运行在独立 MySQL 进程中。验证首写 Schema、Origin、身份、幂等键并发重放、同键改动作、CAS 竞争、换批新增拒绝、已有动作补报、双账号和绑定切换、两条历史事件、DDL 正反向 |
| Portfolio 与关联回归 | test:portfolio 63 项、test:goal 46 项全部通过。另核对历史 V1、Goal、Growth 12 个文件的字节摘要 |
| 浏览器 | Chromium 12 组检查通过，page error 为 0。含桌面、手机、深色、键盘、实际 Vue 表单与隔离 MySQL、历史编辑、研究 JSON 下载。普通推荐、全部六维、目标推荐可用。GoalPicker 的显式确认为测试中唯一 Goal 写入。活动 Goal、Daily Progress、Recent Growth 正常显示 |
| 构建 | 离线 TJA 校验、Annual 公共类型、Nuxt client、SSR、Nitro 产物全部通过。构建脚本只生成本地候选产物，沿用仓库原有 PWA 空 glob 和 reverse-OIDC bigint 提示 |

[117 项测试记录](evidence/tests.txt) · [浏览器检查](evidence/portfolio-browser-report.json) · [16 项页面对照](evidence/portfolio-sixteen-comparison.json) · [原功能字节摘要](evidence/portfolio-legacy-parity.json) · [构建记录](evidence/build.txt)

服务端严格 TypeScript 检查与 R2.3 使用相同参数对照，基线和候选均报告 241 项既有诊断，新增诊断为 0。该项按差异验收。

另以 6 个不同的合成动作复验导出，qa-593ee61e8cdc 的样本与提交的 JSON 逐字节一致。

## 真实 Publication 24

在独立 Bot R2.3 检出 9bdc502 执行原有冻结回归工具，对照 R2.2 提交 454d783 的 HTTP 回执。四模块各 4 项，16 项顺序、actionId、chartId、目标和分差一致，Action v2 的 evidenceRevision 16/16 匹配。重复读取时禁止生成或投递批次、禁止读取实时群体结果。封存批次与 Publication 字节摘要保持一致，新增事件为 0。此项仅转交脱敏验收收据给 Viewer。

[真实冻结收据 · qa-a672911411f4](evidence/publication24-parity.json)

## 复验入口

在 taiko_viewer 目录运行。原生成绩测试使用宿主已有、安装了 taiko_store.bridge 的 Python。MySQL 隔离脚本在 QA scratch 中初始化数据库，仅监听该目录的 Unix socket，实际库名和写入 opt-in 经过核对。可通过 MYSQL_BASEDIR 指定 MySQL 8 安装路径。

```bash
bash ../scripts/memory/run_qa.sh /usr/bin/env TAIKO_PYTHON_EXECUTABLE=/opt/taiko-bot/current/bin/python npm run test:feedback
bash ../scripts/memory/run_qa.sh /bin/bash scripts/verify_feedback_sql.sh --browser
bash ../scripts/memory/run_qa.sh /bin/bash -ec 'npm run test:portfolio && npm run test:goal && node scripts/verify_portfolio_legacy.mjs'
bash ../scripts/memory/run_build.sh node scripts/verify_portfolio_build.mjs
```
