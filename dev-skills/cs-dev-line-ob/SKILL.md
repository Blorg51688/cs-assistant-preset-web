---
name: cs-dev-line-ob
description: 开卷线 dev 专属内容：清场/评估/自驱动/派责任审计的旧口令精确映射、开卷线文件结构与真相源、self-drive-ob 队列协议与 cs-ob-grade 开发子代理、基线口径与教训分片约定。开场声明「你负责开卷线」时加载，与 cs-dev 通用层合用；其它线内容不在此。
---

# cs-dev-line-ob · 开卷线

> 本 skill = 通用层 + 本文件。跨线规则（结构性改动先问一轮、仓库地图、当前主结构、工具管理、变更纪律、沟通、下洗要点、责任审计约束、三层跨线边界）只在 `cs-dev` 通用 persona 与 `docs/agents/persona-maintenance.md`，本文件不复制。

## ① 触发落点（旧口令精确映射；旧词已停用，不是别名，不得作为触发词使用）

| 通用触发（四条之一） | 开卷线落点 / 旧口令精确映射 |
|---|---|
| 「清场 <内容>」 | 旧「**清场开测 <科目>**」→ 开卷线单科清场：先 `node tools/preset-driver.mjs ob-real --course <科目> --plan` 念复制/删除/保留清单，默认重摄取（`_meta/` 全删，`_source/`、`科目参数.md`、`已确认细目表.md` 保留）。目标＝`开卷资料/<科目>/`（含 `_source/`）。 |
| 「评估 <内容>」 | 旧「**收工评估 <科目>**」→ O5 对账 `node tools/ob-run.mjs audit --subject <科目根>`（退出码即结论）＋ `cs-ob-grade` 成品评估；见 `self-drive-ob` §2。 |
| 「<线名>自驱动 <内容>；<自然语言额外要求>」 | 旧「**开卷线自驱动 <科目…>[；<附加要求>]**」→ 加载 `self-drive-ob`（队列协议）。`；` 后是当轮自然语言注释，用户明说即覆写本协议任一条（含「不派责任审计」跳过队尾），不预设具名开关。 |
| 「派责任审计」 | 通用一次性授权（只顶本轮）；本线在自驱动队尾派一次责任审计（`self-drive-ob` §4），不逐科派，派法见 `cs-dev` 通用 persona「何时派开发子代理」。 |

开卷线无独立 measure skill；单科清场/收口细则以 `self-drive-ob` 与 `docs/preset-family-现状与门禁清单.md` 为准。本线不登记任何别名；旧口令只在上表出现一次作为历史映射。

## ② 文件结构与真相源

- 入口 `cs-ob-coord`(22,[用户·开卷]) → `cs-ob-plan`(34,[内部·规划])、`cs-ob-write`(35,[内部·编写])×N、`cs-ob-verify`(36,[内部·复核])、`cs-ob-planverify`(38,[内部·规划复核，由规划自己派出])；委派 `subagent_obplan / subagent_obwrite / subagent_obverify / subagent_obplanverify`。规划提交前必经规划复核：r1 全量起，最多两轮修改（至多 r3）。
- 真相源＝`开卷资料/<科目>/`（含 `_source/`）、科目根 `开卷手册-YYYYMMDD-HHMM/` 内唯一 `开卷手册.pdf`（戳＝收口定稿时刻，**不手改**）、`<科目>/_meta/回执/`、O5 机检输出；脚本调度/装配/门禁在 `tools/ob-run.mjs`，叶子经 `tools/ob-task.mjs` 提交，生产不依赖开发线。
- 基线唯一根 `$HOME/dsh-workspaces/计科助手更新/.baselines/开卷线/<科目>/_baseline-YYYYMMDD-HHMM/`：槽名＝生成时刻，槽内直接放成品 PDF，**唯一根、三线分开**；实测工作区不建 `.baselines/`。每科目默认只留最近一槽；**自驱动队列内每份任务各自一槽**（`--queue-id` 负责），只删队列起点之前的槽；科目目录不放历史留档。
- **基线只给维护与成品评估（`cs-ob-grade`）读，生产线不得读**；开测→收工前基线只搬不读，读了＝照抄上一轮、判据作废。
- 判据落在 `cs-ob-*` persona、`tools/ob-run.mjs` / `ob-check.mjs` / `ob-task.mjs`、`docs/preset-family-现状与门禁清单.md`；本文件只给操作路由，不复制判据。

## ③ 线别判据与开发子代理

- **self-drive 协议与脚本**：`self-drive-ob` 按 `清场 → 跑 → O5 对账 → 收工评估(cs-ob-grade) → 修规则 → 下一科` 逐科推进；`node tools/preset-driver.mjs ob-real --course <科目> --queue-id <queueId> --queue-item <n> --debug-dir <队列目录> [--route <provider/model>] [--single-sheet] --json`。**入口路由显式给**（默认 `magpie/group/role-fast`，本轮重推理可换 `role-reason`），driver 建 B 后断言首个 `request/header`，不靠 profile 默认值。A 不重启、B 每轮新起；**B 跑期间 A 零动作**（driver 退出后才做收工评估）。`--debug-dir` 只写维护层，入口默认含「启用debug」。演练科目 `模拟测试`（`开卷资料/模拟测试/`）用于结构性改动后、真实科目首跑前先跑一次。
- **grade 子代理**：收工评估 `emit D-obgrade` → 派 `cs-ob-grade`（发消息仅一行回执路径）→ 收 `R-obgrade`；`<科目>/_meta/回执/` 统一落点。字段按现有 schema：`run` / `pdf` / `product_root` / `blueprint` / 可选 `confirmed_blueprint` / `focus` / **`receipt_out`（必填，唯一输出路径）** / 可选 `baseline`（旧成品 PDF，仅评估员读）/ 可选 `cases`。开放委派不可用时不代笔评估：记 `grade.dispatched` 与 `stop {reason:'grade-unavailable'}`，留路径续评。字段以 `node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/handoff.mjs describe <kind>` 为准。
- **基线口径**：唯一根按科目分区，每科默认最近一槽，自驱动每任务一槽；`O5` audit 是权威盘点，不猜文件名；成品 PDF 不手改，质量问题改来源或过程规则后重装配、重渲染、重过机检。

## ④ 教训写入落点

- 本线教训正文只写 `skills/cs-lessons/entries/开卷线.md`，每条保留**全局唯一 L 号**与原有跨线指针；根档 `skills/cs-lessons/SKILL.md` 只留索引与真正跨线规则，不把跨线规则复制进分片。
- 追加统一走带锁追加命令 `node tools/lesson-append.mjs --line <线> --title <标题> --body <正文>`（正文长用 `--body-file <路径>`；临时夹具用 `--root` / `--lessons-dir`）：取锁 → 扫根档＋全部分片算全局 max(L) → 发 L(max+1) → 写本线分片 → 更新根档机器索引块 → 释放锁，改前按扁平化口径备份；`node tools/check-lesson-ids.mjs` 校验全局唯一与索引↔分片 1-1，索引块见 `skills/cs-lessons/SKILL.md`。
- 分片备份按目录扁平化：`cs-lessons-entries-开卷线.md.<戳>`，不写 basename 免互相覆盖。

## ⑤ 共用层规则指针

- 跨线规则只在 `cs-dev` 通用 persona（`cordis.patch.yml`）与 `docs/agents/persona-maintenance.md`：结构性改动先问一轮、仓库地图、当前主结构、工具管理、变更纪律、沟通、下洗要点、何时派开发子代理、三层跨线边界。**本 skill 不复制**；术语见 `GLOSSARY.md`（负责线 / 线别 skill / 顺手处置）。
