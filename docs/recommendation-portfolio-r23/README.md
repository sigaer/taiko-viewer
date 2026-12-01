# R2.3 推荐详情

候选基线 `2e557d19964d4289c0b1f93b1d49a028a6d15957`。Viewer 后端通过专用 GET 读取 Snapshot v1，并在展开可见歌曲时请求 Action v2。服务端和浏览器均核对当前动作及冻结版本。推荐理由默认收起，首页继续使用轻量 Snapshot。

| 模块 | R2.2 详情 | R2.3 详情 |
| --- | --- | --- |
| PB | 当前成绩、稳定与挑战目标、分差、B4 等级 | 并列展示两个目标、模型估计与目标差距。个人残差注明模型、单位及方向，群体参考显示 Q25/Q50/Q75、独立人数与 ESS。 |
| FLAG | 下一档分数线、当前分数、分差、难度档 | 同时展示当前和目标徽章、原分数线来源指纹、局部及峰值负荷、同档参考与可达性。 |
| 专项 | 维度、训练阶段、部分负荷 | 分列训练判断、解析时间轴观测及模型解释；显示弱项匹配、前置条件和缺失状态。 |
| 皇冠 | 卡片当前状态／目标与部分差距 | 已取得皇冠、目标皇冠、完成条件、本谱成绩记录及支持该目标的证据分别展示。 |

详情仅消费经过封闭 Schema 验证的投影。目标、残差、样本量和分位数均由 Bot 提供。低样本或低可信度的统计以状态文字代替数值。静态标签、状态、分位数说明、技术维度和皇冠条件均提供中日文；Bot 撰写的原始推荐理由沿用投影文本。

## 契约与截图

- [Action v2 Schema](../../taiko_viewer/server/services/recommendation-portfolio/contracts/r23/recommendation-portfolio-action-v2.schema.json) 与[原 Snapshot v1 Schema](../../taiko_viewer/server/services/recommendation-portfolio/contracts/recommendation-portfolio-snapshot-v1.schema.json)
- [PB](screenshots/pb.png)、[FLAG](screenshots/flag.png)、[专项](screenshots/specialist.png)、[皇冠](screenshots/crown.png)。截图取自真实 Vue 组件在 Chromium 中的展开状态，使用合成成绩；默认收起行为另有断言。
- [新旧冻结详情对照及测试构建记录](validation.md)

接口沿用原路径。新版 Viewer 在动作 GET 上发送 `Accept: application/vnd.taiko.portfolio-action.v2+json`。旧 Bot 只返回 v1 时，Viewer 将详情标为不可用。Snapshot、详情认证、账号／绑定校验、曲库核实，以及单独确认的 GoalPicker 流程沿用 R2.2。
