---
name: cs-dev-line-res
description: 资料线 dev 专属内容：清场/评估/自驱动/派责任审计的旧口令精确映射、资料线文件结构与真相源、measure-run 与 self-drive-res 队列协议、res-grade 开发子代理、基线口径与教训分片约定。开场声明「你负责资料线」时加载，与 cs-dev 通用层合用；其它线内容不在此。
---

# cs-dev-line-res · 资料线

> 本 skill = 通用层 + 本文件。跨线规则（结构性改动先问一轮、仓库地图、当前主结构、工具管理、变更纪律、沟通、下洗要点、责任审计约束、三层跨线边界）只在 `cs-dev` 通用 persona 与 `docs/agents/persona-maintenance.md`，本文件不复制。

## ① 触发落点（旧口令精确映射；旧词已停用，不是别名，不得作为触发词使用）

| 通用触发（四条之一） | 资料线落点 / 旧口令精确映射 |
|---|---|
| 「清场 <内容>」 | 旧「**清场开测 <课程>**」→ 加载 `measure-run`「清场 <课程>」。目标＝**当前工作区**里的 `<课程>/`（含 `_source/` 的那层，动手前先 `ls` 确认）。旧「清场开测」两线共用的按名字分流（课程名含 `_source/`→资料线；作业名→作业线）已停用；现按**负责线**路由。 |
| 「评估 <内容>」 | 旧「**收工评估 <课程>**」→ 加载 `measure-run`「评估 <课程>」。 |
| 「<线名>自驱动 <内容>；<自然语言额外要求>」 | 旧「**资料线自驱动 <课程…>[；<附加要求>]**」→ 加载 `self-drive-res`（队列协议）。`；` 后是当轮自然语言注释，用户明说即覆写本协议任一条（如「不派责任审计」跳过队尾审计），不预设具名开关、不做逐条确认。 |
| 「派责任审计」 | 通用一次性授权（只顶本轮）；本线在自驱动队尾派一次责任审计（`self-drive-res` §5），不逐轮派，派法见 `cs-dev` 通用 persona「何时派开发子代理」。 |

本线不登记任何别名；旧口令只在上表出现一次作为历史映射。

## ② 文件结构与真相源

- 入口 `cs-res-coord`(21,[用户·资料协调]) → `cs-res-collect`(27,[内部·采集])×N ／ `cs-res-synth`(28,[内部·统合])×M；统合再派 `cs-res-solve`(30,[内部·解题,叶子]) 与 `cs-res-verify`(29,[内部·复核,叶子])。
- 真相源＝课程目录 `<课程>/`（含 `_source/` 原件）、`复习资料-YYYYMMDD-HHMM/` 成品（生成时定名）、`_meta/` 回执与机检输出；成品质量归 `subagent_resgrade` 人审，不由机检终判。
- **唯一基线根**＝`$HOME/dsh-workspaces/计科助手更新/.baselines/`，资料线进 `.baselines/资料线/<课程>/_baseline-YYYYMMDD-HHMM/`（槽名＝生成时刻，槽内直接放成品 md，不再套 `复习资料/`），作业线进 `作业线/<作业>/`（**唯一根、两线分开**）；实测工作区一律不建 `.baselines/`，任何文档出现 `.baselines/<课程>` 或 `.baselines/<作业>`（缺线别前缀）即为口径漂移。手动单课只留最近一槽、旧槽删；**自驱动队列内每份任务各自一槽**（`--queue-id` 负责），只删队列起点之前的槽。
- **基线只搬不读**：开测→收工前禁 `read`/`grep`/`cat` 基线内容（读了＝照抄上一轮、指标作废），收工评估时才读；未被要求开测/收工的常规整理任务不建基线、不取指标，按 `cs-res-coord` 正常跑。
- 判据落在 `cs-res-*` persona、`skills/cs-review-check/check.mjs`、`tools/product-lint.mjs` / `collect-audit.mjs` / `receipt-crosscheck.mjs`、`docs/preset-family-现状与门禁清单.md`；本文件只给操作路由，不复制判据。

## ③ 线别判据与开发子代理

- **measure 脚本**：`measure-run` 定义单课清场/收工两步；结构性改动后先跑演练 `node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/sim-res.mjs "<工作区绝对路径>"`（课程名统一 `模拟测试`，默认 2 讲 × 16 页 = 32 页）。演练不过不开实测。
- **self-drive 协议与脚本**：`self-drive-res` 按 `清场 → 跑 → 机检 → 收工评估 → 修规则 → 下一门` 逐门推进；`node tools/preset-driver.mjs res-real --course <课程> --queue-id <queueId> --queue-item <n> --debug-dir <队列目录> --json`。**入口路由由我按当时可用组决定**（默认 `magpie/group/role-fast`；本轮重推理换 `role-reason`），以 `--route <provider/model>` 传给 driver；driver 用 `--patch` 只覆盖本轮 B 的默认模型并断言首个 `request/header`，不符即 fail。**不许落 profile 默认**。A 不重启、B 每轮新起；**B 跑期间 A 零动作**（派发即结束回合，driver 退出后才做收工评估）。清场 `--keep-parts` 由我按本轮改动自判（重采为默认；复用仅限只改采集之后环节且 `_parts`+`_meta/{区域概览-*,小节清单,任务区划分,知识块划分,设计-*}` 齐备），不等用户补。
- **grade 子代理（本线唯一发单模板）**：收工评估第一动作＝并行派成品评估：`node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/handoff.mjs emit D-grade --in <facts> --out _meta/handoff/dev-to-grade-<key>.json` → `subagent_resgrade`（`group/role-reason`，消息只一行路径），收 `R-grade` 后按四行 `dims` 比趋势。`focus` 只写四维内的观察重点——流程/正确性问题不进；`collection_rerun` 只在本轮重跑了采集时传。各 kind 字段以 `node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/handoff.mjs describe <kind>` 为准（见 `docs/handoff-receipts.md` §6.2），本线不复述字段。
- **基线口径**：唯一根按课程分区，手动最近一槽，自驱动每任务一槽；基线只搬不读，收工评估才读来比对。成品质量不手改，改生成它的规则、下轮重生成。

## ④ 教训写入落点

- 本线教训正文只写 `skills/cs-lessons/entries/资料线.md`，每条保留**全局唯一 L 号**与原有跨线指针；根档 `skills/cs-lessons/SKILL.md` 只留索引与真正跨线规则，不把跨线规则复制进分片。
- 追加统一走带锁追加命令 `node tools/lesson-append.mjs --line <线> --title <标题> --body <正文>`（正文长用 `--body-file <路径>`；临时夹具用 `--root` / `--lessons-dir`）：取锁 → 扫根档＋全部分片算全局 max(L) → 发 L(max+1) → 写本线分片 → 更新根档机器索引块 → 释放锁，改前按扁平化口径备份；`node tools/check-lesson-ids.mjs` 校验全局唯一与索引↔分片 1-1，索引块见 `skills/cs-lessons/SKILL.md`。
- 分片备份按目录扁平化：`cs-lessons-entries-资料线.md.<戳>`，不写 basename 免互相覆盖。

## ⑤ 共用层规则指针

- 跨线规则只在 `cs-dev` 通用 persona（`cordis.patch.yml`）与 `docs/agents/persona-maintenance.md`：结构性改动先问一轮、仓库地图、当前主结构、工具管理、变更纪律、沟通、下洗要点、何时派开发子代理、三层跨线边界。**本 skill 不复制**；术语见 `GLOSSARY.md`（负责线 / 线别 skill / 顺手处置）。
