# RecommendationFeedback v1

[私有单条反馈 JSON Schema](RecommendationFeedback-v1.schema.json) 适用于两个 PUT 的成功响应和反馈 GET 的每个 actions 元素。review 的私有条目额外包含 outcome。研究导出只取 review.research。

| 字段 | 含义 |
| --- | --- |
| feedbackId、version、revision | 服务端生成的 UUID、契约版本 1、从 1 开始的事件版本 |
| batchId、card | 原始冻结批次及动作。card 保留 actionId、chartId、module、songId、course、原成绩、目标、分差和挑战目标 |
| sourcePublicationId、sourceSequence、fingerprint | 生成推荐时的 Publication 与批次指纹 |
| evidenceRevision、actionDigest | Bot 的格式、目录、群体版本，以及完整冻结 Viewer Action v2 详情的 SHA-256。摘要按对象键排序，数组保留顺序，使用 UTF-8 的紧凑 JSON |
| feedbackStatus、reasonCodes | PENDING 尚未评价，ACCEPT 认可，ADJUST 希望调整，REJECT 拒绝。原因可多选，仅 ADJUST、REJECT 接受 |
| attemptStatus、triedAt | UNREPORTED、TRIED、NOT_TRIED。triedAt 为本次连续 TRIED 状态的首次服务端报告时间。评价修改保留尝试状态 |
| trainingCompleted | 仅专项 TRIED 可另报 true 或 false，null 表示未报告完成情况 |
| createdAt、updatedAt | UTC ISO 时间。首条事件创建时刻、最新事件提交时刻 |

原因枚举与界面文案一一对应。TARGET_TOO_HIGH 目标偏高、TARGET_TOO_LOW 目标偏低、WRONG_DIFFICULTY 难度不合适、ALREADY_ACHIEVED 已达成、NOT_RELEVANT 与需求无关、EVIDENCE_INSUFFICIENT 依据不足、NOT_INTERESTED 暂无兴趣、OTHER 其他。服务端拒收自由文本、额外字段及客户端指定的账号、绑定或 Publication。

## 私有账号 API

以下路径以 `/api/account/recommendation/portfolio` 为前缀。所有请求先执行 requireAccountUser，响应含 `Cache-Control: private, no-store` 和 `Vary: Cookie`。写请求使用同源 Origin 和 application/json。batchId 使用 32 位小写十六进制，actionId 使用 64 位小写十六进制。

| 方法与路径 | 返回 |
| --- | --- |
| GET /{batchId}/feedback | version、当前绑定的 context 校验值、已保存的 actions。未记录的动作通过 UI 呈现默认状态，读取不建记录 |
| PUT /{batchId}/actions/{actionId}/feedback | 保存评价及原因，返回当前记录 |
| PUT /{batchId}/actions/{actionId}/attempt | 保存自报尝试及可选专项完成情况，返回当前记录 |
| GET /{batchId}/review | version、context、私有 actions 及逐条 outcome、仅汇总的 research |
| GET /history | 当前账号和绑定最近 50 个有主动记录的批次，按该批次最近一项记录创建时间排序。已有 batchId 可直接读取 |

写入示例。下列占位值由客户端替换。context 从 GET 获取，幂等键在一次用户操作的网络重试间复用。

```json
{"revision":0,"context":"<当前 context>","idempotencyKey":"<随机 UUID>","feedbackStatus":"ADJUST","reasonCodes":["TARGET_TOO_HIGH"]}
```

```json
{"revision":1,"context":"<当前 context>","idempotencyKey":"<新随机 UUID>","attemptStatus":"TRIED","trainingCompleted":null}
```

首次写入传 revision 0。服务端在同一 Publication 读租约内验证当前绑定、可见批次和 Action v2，然后冻结原始详情及来源基线。后续只允许所有者在同一绑定更新已存在的动作。SQL 事务锁定账号和当前绑定，再检查幂等键、当前版本，并插入事件。相同 context、键、目标动作和规范请求重试，返回最新状态。重用键改变动作或请求、版本冲突及绑定切换返回 409。客户端重读后由用户确认。隐藏或已换批动作首次写入返回 404。非法字段返回 400，未登录 401，跨域写入 403，非 JSON 写入 415。上游不可用时首次登记失败，已有反馈仍可修改。

账号及绑定保存在私有主表。绑定校验还覆盖成绩账号、来源和手动账号。ACCEPT 只保存适配评价，ADJUST 保留原目标，REJECT 只作用于此条玩家反馈。该流程使用原有 Bot GET Bridge，无推荐曝光、刷新、换批或 PlayerGoal 写入。
