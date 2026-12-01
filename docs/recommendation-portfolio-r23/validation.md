# Viewer 对照与验收

2026-12-01。Viewer 依据 Bot 公开的 Action v2 Schema、合成示例和冻结对照收据进行验证。Viewer 的构建、运行和测试只使用本仓库依赖与交接契约。

## 新旧详情对照

Bot 独立原始提交 `454d7837bb2b2d0a891138fd0b489ebec60f8637` 和 R2.3 候选 `9bdc502e4ab37190c8d4b48edd3b6eb1851a1670` 在 Publication 24 的同一真实冻结批次完成对照。原 Snapshot 和 16 条原详情的完整规范 JSON 摘要均一致；16 个动作的顺序、身份、目标、分差、训练阶段和皇冠状态均逐字段相同。第二次读取禁止使用实时 Cohort，16 条详情仍逐一相同。新增曝光、状态事件均为 0。原数据只在 Bot 独立验收中访问。[Bot 脱敏对照收据](https://github.com/sigaer/taiko-bot/blob/9bdc502e4ab37190c8d4b48edd3b6eb1851a1670/docs/recommendation-r23/frozen-comparison.json)

本仓库的浏览器另用合成 Snapshot 在首页和工具页核对 16 个动作的展示顺序、歌曲、分数目标及难度。浏览器测试渲染真实 SFC，调用隔离 H3 路由；账号、曲库、Publication 和上游 Bot 数据使用合成输入。客户端全程按需读取详情。[16 项逐项核对](evidence/portfolio-sixteen-comparison.json)

| 模块 | 首要验收点 |
| --- | --- |
| PB | 稳定目标 910,000 与 V1 稳定估计 913,200 分别呈现；挑战目标 920,000 与所选模型 PB 估计 922,500 分别呈现。残差 −26,000 由 Bot 计算。样本量不足时替换整组统计，DOM 无 Q25 数值。 |
| FLAG | 冻结官方线和当前徽章、下一档、分差同时显示；来源与难度适配依据可读。 |
| 专项 | 图谱解析计数、训练建议、模型负荷分别标注来源；前置技术缺失有明确文字。 |
| 皇冠 | 当前通关、目标全连、无不可的完成条件和当前记录分别呈现。 |

真实批次中未记录的挑战选模、部分谱面计数保留未提供；合成完整例用于展示有证据时的路径。

## 测试记录

隔离 QA `qa-a061d18201a5`。使用宿主已有的内存 QA 监督器与同一串行锁，独立私有 vault。

- `npm run test:portfolio` 共 63 项通过。范围涵盖严格 Schema、专用 GET、账号与绑定切换、展开时换批／Publication 或证据版本变化、旧详情拒绝、官方曲库及目标一致性、V1、GoalPicker、Daily Progress、Recent Growth。[测试清单](evidence/tests.txt)
- Chromium 10 组检查通过，page error 为 0。覆盖真实组件的桌面、手机、深色、默认折叠、按键盘 Enter 展开、四模块中日文字段、缺项与低样本状态、首页零详情请求、KeepAlive 与独立 GoalPicker 确认。[浏览器记录](evidence/portfolio-browser-report.json)
- 另核对 V1、Goal 与 Growth 的 12 个原有实现文件，逐字节一致。[回归收据](evidence/portfolio-legacy-parity.json)

本次验收使用隔离服务和合成登录上下文。生产 HTTPS／真实账号联调及部署均不在此次候选验收内。

## 候选构建

通过 `scripts/memory/run_build.sh node scripts/verify_portfolio_build.mjs`。使用隔离空数据目录，验证离线 TJA runtime、Annual 公共类型契约、Nuxt client、SSR 和 Nitro 构建。已检查 server 入口及公开客户端 JS，公开 JS 中未出现服务端 Token 或地址的环境变量名。原有的 reverse-OIDC bigint 构建目标和 PWA 空 glob 提示仍会输出。[构建记录](evidence/build.txt)
