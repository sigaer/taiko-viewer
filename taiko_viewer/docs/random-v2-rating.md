# Viewer 1.25.0 随机定数与实验 V2 Rating 候选验收记录

候选分支 `candidate/viewer-random-v2-rating`，起点 `fe75491a0eb54aa5664939c29959b5b236d01c89`。歌曲详情按难度展开随机定数，曲库从 `/songs/constants` 切换研究模式，个人对照入口为 `/tools/v2-random-rating`。

## 数据来源与质量

2026-12-02 直接读取指定实验目录根部的 manifest.json、summary.csv、skipped.csv。模型为 `ourtaiko-v2-62a3a597`。服务端私有配置为 `TAIKO_RANDOM_V2_EXPERIMENT_DIR`。三个固定文件使用只读描述符打开并拒绝符号链接。本次浏览器验收在独立的只读挂载中运行。后续若授权上线，可将同一数据源以只读绑定挂载交给 Viewer。details.json 和 run.log 无需开放。分页响应只返回所选模式的均值，查询单曲时才带分布。

| 核验项 | 方案所述批次 | 当前根目录（含 manifest 批准的修订） |
| --- | ---: | ---: |
| V2 谱面总数 | 6,160 | 6,160 |
| 已模拟 | 6,142 | 6,156 |
| 可用于实验计算 | 6,108 | 6,111 |
| 颜色无关指标异常 | 15 | 15 |
| 曲库音符冲突 | 19 | 27 |
| 额外的 P1 身份排除 | 0 | 3 |
| 未覆盖 | 18 | 4 |

从当前 manifest 批准的修订清单剔除追加的 14 张，即可复核原批次的 6,142 张及两类互不重叠的异常。修订补齐 11 张单人谱和 3 张 P1，11 张中有 8 张音符数冲突，故新增可用谱面为 3 张。剩余 4 张为歌曲 1474、1482 的 hard、oni，原因均为音符数过少。

检查每张谱面的两种模式、各八项统计的样本数均为 1,000，共 12,312,000 次既有模拟结果。文件大小、SHA-256、TJA 摘要、谱面键唯一性、已模拟与跳过清单的分区均通过校验。与 Viewer 当前导出的 V2 基准核对八项定数、音符数及曲库身份。比对模型选择的单人 course，若该来源携带 branch，则逐项比对；对不带 branch 的来源，通过实验 TJA 摘要、允许的 master/unbranched、权威八项基准及输入曲库摘要交叉核验。曲库变更触发版本不符标记，带标记的谱面只供展示。

| 内容 | SHA-256 |
| --- | --- |
| summary.csv（36,307,570 字节） | `560d717d2aa8cf2181b235576e0c2c880c16414000f3a24ab377a38fc4d75b36` |
| skipped.csv（235 字节） | `f1a46c5bda846237d899fc763f4bd4692092c228314c6365fdd3b48bff78cd3c` |
| 原始 V2 CSV | `af9c36cc95538e35f93313ffdff239e79f6a136a37eaeaa7520ed05c6c276abe` |
| 候选接口 datasetVersion（含当前曲库） | `bd8871d5da165bf9eb228f9cf732cb7bd9ad1c121c7b293cf9f7aac439e99a3d` |

研究概览对全部 6,156 张已模拟谱面等权统计主定数变化。其口径含有质量标记的谱面，个人实验的准入规则另见上表。

| 模式 | 逐谱面平均变化 | 上升 / 下降 / 不变 | 绝对变化最大 |
| --- | ---: | --- | --- |
| 小随 | +0.1547 | 61.58% / 8.43% / 29.99% | 自由 女子十二楽坊（100652，oni），+2.3081 |
| 大随 | +0.1771 | 61.66% / 8.37% / 29.97% | ゴー・ゴー・キッチン（100575，hard），+2.4194 |

## 成绩选项的来源

沿 score-read 合约、personal、taiko-domain/read、publication，以及 Kinoko、Hiroba 和手动写入链路核验。账号与绑定校验沿用 withPersonalScoreRead。从同一租约读取一次当前原始快照，保留成绩版本和映射前的重复项。Bot 的成绩图标读取 `option_flg` 的次序为倍速、Hidden、颠倒（mirror.png）、Random。自 1.26.0 起，当前成绩中的 `10` 和 `01` 分别表示小随和大随，第三项为 1 独立表示颠倒。仅颠倒使用原谱定数，小随或大随加颠倒使用同一随机档位的八项模拟均值。滚动倍速按成绩记录展示，1.27.1 起也纳入同样本原始 V2 与实验 V2，所用定数仅由 Random 档位决定。Hidden 仍单列为排除原因。

Kinoko 导入选中较高分或同分更新的一条时，选项随该成绩替换。新获胜成绩未提供选项时清除旧选项。既有快照按当前保存的值读取。缺项且未启用其他修饰的成绩按正常模式计分。Hiroba 和手动录入会补齐全默认数组，只有这种显式默认记录需要增量历史佐证。历史匹配检查同账号、曲目、难度、分数、判定、计数、选项及时间戳，每次最多检查最近 128 个匹配命名的文件。个人响应使用 `private, no-store`。

## 计算与回归

- 采用 `v2-center-20261010` 的计算内核。分母为权威原谱音符数，逐条检查难度、判定数量、75% 门槛及不可率。Dondaful 与五个特例有独立测试。
- A 使用全部可计算成绩和原谱定数，B/C 共用同一批正常成绩及通过选项与模拟质量校验的随机成绩。C 对小随或大随替换全部八项模拟均值。A/B/C 各自按规范曲目 ID 和难度择优，再对综合与每个维度独立排序取 Top20。
- FullScoreRef 由当前权威原谱曲库的满分结果计算，按原谱版本复用。Golden 覆盖 0、1、3、20、23 首、重复身份、不同维度排序、阈值退回和补偿。固定输入 3 首的综合为 15.438888888888888，20、23 首均为 14.581666666666667，断言容差为 1e-10。
- 原有计算器的 80 个样例分别对照已安装 Core 的 V1/V2 综合与六维，容差 1e-8。覆盖真实公开谱面的边界样例。新测试核验了不可信默认值、三种有效模式、其他选项、八项均值替换、输入成绩保持一致，以及无可信随机成绩时 B 与 C 各项完全相等。
- 隔离 SQL 与 Publication 测试账号验证 HTTP 鉴权、未绑定、登录、未知模式、证据补齐后的同样本差值、重新生成、数据源不可用、缺失谱面和质量异常。使用桌面 Chromium、Pixel 7 Chromium 与 iPhone 13 WebKit 设备模拟覆盖中日文及深浅色。未使用生产玩家账号或移动真机。
- 验证入口包括原始 V2 接口、B30、趋势、首页、个人页及歌曲详情。相关测试 78 项全部通过、零跳过，生产模式 Nuxt 构建及本地 Nitro 浏览器验收通过。原有开放接口导出的 V2 CSV 与权威基准文件的 SHA-256 相同。所有个人数据操作仅发生在一次性测试目录与测试数据库。

1.26.0 的换色回归测试使用同一套内置 OurTaiko V2 TJA 计算器，以固定种子生成一份 25% 换色样本和一份 50% 换色样本。原谱与两份样本各自逐音符交换 1/2、3/4。对照包含连续同色、交替、混合大小音符与空拍，八项输出逐项使用 1e-10 的相对或绝对容差核验。另验证六种随机与颠倒组合的定数及单曲 RT。

## 关闭与回滚

候选分支可独立保留，生产继续使用原版本。若在测试环境启用了实验，清空私有 `TAIKO_RANDOM_V2_EXPERIMENT_DIR` 及其 Nuxt 私有覆盖值，再通过该环境正常的进程生命周期重新加载配置，实验接口即返回已关闭状态。要同时撤去入口和页面，切回候选起点的 Viewer 版本，或在后续集成分支上 revert 这次提交。无需回填成绩、回滚数据库或还原定数文件。

## 文件变更清单

路径相对于 taiko_viewer/。以下包括实现、测试、版本元数据与本验收记录。

```text
components/rework/constants/RandomLibrary.vue
components/rework/song/DataSection.vue
components/rework/song/RandomConstants.vue
components/rework/tools/V2RandomRating.vue
docs/random-v2-rating.md
locales/ja.json
locales/zh.json
nuxt.config.ts
package-lock.json
package.json
pages/songs/[id].vue
pages/songs/constants.vue
pages/tools/v2-random-rating.vue
scripts/rework/random-v2-check.mjs
scripts/rework/shell-sql.mjs
server/api/account/charts/v2-random-rating.get.ts
server/api/content/random-v2-constants.get.ts
server/services/account/randomV2Calculation.ts
server/services/account/randomV2Evidence.ts
server/services/account/randomV2Top20.ts
server/services/account/v2RandomRating.ts
server/services/content/randomV2Catalog.ts
server/services/content/randomV2Constants.ts
server/services/content/randomV2Files.ts
server/services/content/v2Constants.ts
server/services/content/v2ConstantsModel.ts
tests/randomV2Dataset.test.mjs
tests/randomV2Rating.test.mjs
tests/reworkStage5.test.mjs
types/random-v2-rating.ts
utils/rework/navigation.ts
utils/rtCalculator.ts
```
