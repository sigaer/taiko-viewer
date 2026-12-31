# OurTaiko 赛事 Rating 接入

Viewer 1.36.2 · 2026-12-31

## 双方约定

| 项目 | Viewer 的约定 |
| --- | --- |
| 模型 | `model` 固定为小写 `"v2"`，对应「A · 完整原始 V2」。更换模型前先与赛事方确认，新模型使用新的值 |
| 用户入口 | [开启或撤销授权](https://viewer.sakura-bot.cn/account/ourtaiko/rating) · [确认 OurTaiko 关联](https://viewer.sakura-bot.cn/account/ourtaiko/link) · [管理鼓众 ID](https://viewer.sakura-bot.cn/account/profile#account-bindings) |
| 已授权但没有当前有效绑定 | HTTP 409，`PLAYER_NOT_BOUND` |
| 成绩信息 | 成功时始终提供 `sampleCount` 和 `scoresUpdatedAt`，更新时间未知时为 `null` |
| 检查顺序 | 来源与服务凭据 → 格式与限流 → 本地关联 → 读取授权 → 当前绑定 → 当前成绩 |

首次打开两个入口时，未登录的用户会先登录 Viewer，登录后回到原页面。请使用报名所用的 OurTaiko 账号完成关联。关联成功后需要用户主动开启授权，随后回报名页再次点击获取。

## 后端请求

仅允许赛事网站后端使用 HTTPS 调用，不发送 `Origin`。服务 ID 和密钥通过安全渠道单独交接，只能用于此接口。请勿在浏览器、日志或代码仓库中保存凭据。

```http
POST https://viewer.sakura-bot.cn/api/partner/ourtaiko/rating
Content-Type: application/json
X-Service-ID: <服务 ID>
X-Service-Key: <服务密钥>

{"id":"0123456789abcdef0123456789abcdef"}
```

每次只提交当前登录选手的 OurTaiko 用户 ID，取自已验证的 OIDC `sub`。正文只包含 `id`，值须为 32 位小写十六进制字符串。请勿允许前端指定其他用户的 ID。

## 返回值

所有响应为 JSON，带有 `Cache-Control: no-store`。以下是使用合成成绩的响应示例。

```json
{
  "code": "OK",
  "message": "",
  "data": {
    "id": "0123456789abcdef0123456789abcdef",
    "rating": 11.3919,
    "model": "v2",
    "sampleCount": 1,
    "source": "manual",
    "scoresUpdatedAt": "2026-12-30T12:00:00.000Z"
  }
}
```

- `id` 原样返回。请核对 ID 和模型后再保存。Rating 为 0 到 100 的 JSON 数字，四舍五入到小数点后四位，末尾的零可能省略。
- `sampleCount` 是有效谱面去重后的总数，可能超过 20。有绑定但无有效成绩时返回 200，`rating` 为 `null`，`sampleCount` 为 0。请显示「待获取」，不要记为零分。
- `source` 依据当前绑定的账号类型区分。国服和 Hiroba 绑定为 `sync`，手动账号为 `manual`。这个字段不能证明每条成绩都未经编辑，也不能证明选手做过称号验证：从 QQ 迁移的绑定没有称号验证记录，同样会返回成绩。手动账号请标明「手动录入」，由主办方核实。
- `scoresUpdatedAt` 是当前成绩快照的更新时间，采用带时区的 ISO 8601 格式。请另存获取时间。查询不会启动同步，也不会返回鼓众 ID、联系方式、用户名或成绩明细。

## 异常处理

失败时 `data` 为 `null`，请按 `code` 处理。建议客户端超时为 10 秒。

| HTTP | code | 赛事网站操作 |
| --- | --- | --- |
| 400 | `REQUEST_INVALID` | 核对请求方法、媒体类型和 ID |
| 401 | `SERVICE_UNAUTHORIZED` | 核对服务凭据和启用状态 |
| 403 | `ORIGIN_INVALID` / `SERVICE_FORBIDDEN` | 检查服务器调用方式或服务权限 |
| 404 | `NOT_FOUND` | 引导选手确认关联。只有 Viewer 本地已确认的 `linked` 关系可用 |
| 403 | `CONSENT_REQUIRED` | 引导选手开启读取授权 |
| 409 | `PLAYER_NOT_BOUND` | 引导选手管理鼓众 ID |
| 429 | `RATE_LIMITED` | 10 分钟内每服务最多 600 次，每 ID 最多 10 次 |
| 503 | `UNAVAILABLE` | 正在处理、绑定发生变化或服务暂时不可用 |

429 和 503 均带 `Retry-After`，单位为秒。等待后由选手再次点击获取即可。切换当前绑定后，下次查询使用新绑定。原报名资料不会自动更新。

授权长期生效，可随时撤销。撤销后下一次查询会被拒绝。已保存的报名资料仍由赛事方保存，选手可以在报名截止前撤回报名来删除。请只用测试账号联调，双方确认报名页与 Viewer 的数值一致后再对选手开放。
