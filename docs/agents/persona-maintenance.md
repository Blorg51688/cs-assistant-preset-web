# Persona maintenance

Rules for layering and compressing the system prompt of an agent preset (currently `cs-assistant-preset-web`).

本包有多条**并列路线**（作业线＝解析→协调→解题→复核，入口按 `从<来源>输出到<目标>` 二维触发、成品可落文件；资料线＝资料协调 `cs-res-coord` / 采集 `cs-res-collect` / 统合 `cs-res-synth` / 复核 `cs-res-verify`（另有解题 `cs-res-solve`、成品评估 `cs-res-grade`））。每条线各有自己的 `[用户]` 入口与 `[内部]` 子角色；下面的分层 / 压缩规则对每条线同样适用。资料线现行流程（2026-11-15 定）：
- **分区**：**区数看页数不看文件数**（`⌈总页数÷60⌉`，单区目标 60 页）；**章是原子**，按章顺序装桶、单章 >90 页才切两份、切点取中点并吸附节界；均衡 `最重÷最轻 ≤2.0` 是引导值不是闸门；任务区划分写入 `_meta/任务区划分.md`。
- **采集**：一人一区一次读完（先概览、后细采），**一卡一文件 ≤6KB**（防单次写超限致死）；`_parts/`+概览+小节清单+任务区划分齐全且规则未改时可**复用采集**、跳过重采。
- **统合**：按送料 DAG 派统合员，重排/去重/缝合，按需派解题员推演课件题。
- **复核**：C/F 双轴，**只有两轮：预审 → 确认**。预审出完整结论并记 `product_sha`；**预审 PASS 且成品未动即收口**，只有预审 FAIL 或成品在预审后被改才发 `phase=确认`（只确认上轮 items 是否修净、禁新增 items）。旧「补核/增量」两轮口径已废。
- **收口**：协调按清单逐项过（只认回执 / 覆盖字段 / 合并内部产物 / 台账回写 / 全局 lint HARD=0 / 确认轮顺序）；**协调无权裁定 PASS**。
- **活性判定**：只认 `list_agents` 状态——`running` 无论多久不碰；禁用「没有 debug 行」判死。
- 成品质量由 `cs-res-grade` 评估（含基线比对、耗时瓶颈、可选采集质量）。

This file describes **criteria and process**, not rules. Every executable rule has exactly one home; see the table below and do not create a second copy here.

## Where content belongs

| Reader / moment | Home |
|---|---|
| Every turn, every mode | the root `prefix` in `cordis.patch.yml` |
| One phase or one mode only | a skill |
| Decisions about maintaining the prompt | this file |
| Why a rule exists (incidents, cost) | `cs-assistant-preset-web/skills/cs-lessons/SKILL.md` |
| One line every session must see | `AGENTS.md` |

## When to extract into a skill

All three must hold:

1. **Phase- or mode-specific** — needed only in one phase (fill, exam, debug) or one mode.
2. **Already covered** — the target skill states it, or you add it in the same change.
3. **Safe to forget** — if the skill is not loaded, the agent has a fallback or fails safe.

Needed every run? Keep it in the root and make it shorter. Do not move it.

**Counter-example (rejected by the user):** page structure and question extraction were extracted into `cs-chaoxing-parse`. 题面清洗 is the first step of homework, exam and teaching modes alike, so that skill would always be loaded. A skill that is always loaded is not a skill — it is only a new way to forget. It was removed and the content was compressed back into the root.

**Same mistake repeated (2026-11-15):** the coordinator's 收口 checklist was extracted into `cs-res-closeout`. 收口 happens on **every** run, so that skill would always be loaded: no token saved, one new way to forget, plus two sources drifting. It was deleted and the 10-item checklist went back into the coordinator persona (~1,000 chars vs 2,512 before the extraction). **Test before extracting: does every run load it? If yes, it stays in the root and gets shorter.**

## Extraction is not compression

Extracting does not reduce tokens in a run: a loaded skill enters the context too. It buys a smaller always-on baseline and a single source of truth. Real savings come from deleting duplicates (the same rule written three to five times) and moving incident narratives out while keeping their one-line criterion.

## 审计（见 cs-dev / cs-dev-audit）

精简审计由开发预设 `cs-dev` 派只读子代理 `cs-dev-audit`（责任审计）执行：判据自带（覆盖硬门槛 / 安全闸门勾选 / 悬空引用 / 仅语义变动走 1 个场景；P0/P1 才看 diff 复核），它同时也是减法方案的规划者。静态验收用 `bash tools/check.sh`。

严重度：**P0** 会做错/卡死；**P1** 特定条件静默错；**P2** 冗余（可缓）。

## What must survive verbatim

Numbers and thresholds, command flags, field names, path conventions. "Same meaning, shorter" is acceptable for prose only.

**Closing clauses are the most fragile.** A rule can look present while its termination condition is gone. Both real misses in the 2026-10-28 pass were of this kind: the grace-period termination ("still no reply → record fail") and the dispatch-phase end marker. The first would hang one question forever and block the report; the second would silently lose question 7 of a 7-question job, and only above the concurrency cap.

## Verify before claiming done

一条命令：`bash cs-assistant-preset-web/tools/check.sh`（yaml / tool-filter / session-tools-audit / dump / skill 校验）。

dsh 运行时升级（版本变动）后，先做「版本升级核对」：逐个 `name:` 用 `createRequire(dshRoot/package.json).resolve` 验证可解析、逐键对照随附 `presets/*.patch.yml` 与各包 Config schema（`dump-config` 不 import 插件、不报 config 错），并同步 `engines.dsh` 与抬头注释，再跑 `check.sh`。（原 downwash 技能已删，此规程落于此处。）

运行时再跑 `node cs-assistant-preset-web/tools/session-tools-audit.mjs --latest` 对账「声明 vs 实际注册」——`--dump-config` 只证明声明，会话记录才证明注册（E1 教训：声明对、挂载错）。改前把旧文件备份到 `.scratch/backup/`（非 git）。

## 下洗/减法操作手册

「下洗」核心在 **`cs-dev` persona「下洗要点」**（下洗=减法；角色互信 / 责任无重叠 / 技能=方法论手册 / 提示词只留门禁），精简审计判据在 `cs-dev-audit`。原 `dev-skills/downwash` 技能已删除；skills 与检测脚本的时效性维护（旧 id / 工具名 / dev-only 路径清理、期望值更新）并入上述两处。

要点：每条被删内容必须有落点（迁 `cs-lessons` 或证明执行层已持有）；安全闸门默认保留，删前写清后果；改完 `bash tools/check.sh` 全绿 + 精简审计。

## Single-source matrix (2026-11-15)

Each rule domain has exactly one authoritative home. When adding a rule, fill this table first; if a second copy already exists, fix that instead of adding a third.

| Domain | Authoritative home | Producer | Checker | Other copies |
|---|---|---|---|---|
| Receipt fields | `tools/handoff/schemas.mjs` | — | engine | persona/docs only cite `describe` |
| Mechanical gates | `skills/cs-review-check/check.mjs` | — | synth / verify / coord / grade run it | that SKILL states *how to run*, not the rule list |
| Product writing (ten-piece set, figures, clean, steps) | `cs-res-synth` persona | synth | verify | `cs-review-assemble` keeps technique only |
| Card structure | `cs-res-collect` persona | collect | verify / synth | `cs-review-write` keeps technique only |
| 观察 vs 判断边界（采集交事实、语义归统合；采集不产表格；图交图型+全节点+边、画法归统合） | `cs-res-collect` persona | collect | synth / verify | `cs-review-write` keeps technique only |
| 分区粒度与切点（页数装桶、章是原子、中点吸附节界、只对同文件切点加重叠） | `cs-res-coord` persona | coord | audit | `docs/preset-family-现状与门禁清单.md` 同步 |
| 知识骨架与节序（骨架 DAG→拓扑序；学习路径节序必须与正文同序） | `cs-res-synth` persona | synth | `cs-review-check` 规则 18 | 机械判据只此一处 |
| Solve format | `cs-res-solve` persona + `validateR2` | solve | engine | receipts doc points to `describe` |
| Closeout checklist | `cs-res-coord` persona (**root, never a skill**) | coord | — | none |
| Incident history / why | `skills/cs-lessons` | dev | — | persona holds the criterion, not the story |
| Debug format | `cs-debug-format` | all | — | layer skills hold only their own events |
| Project state snapshot | `docs/preset-family-现状与门禁清单.md` | dev | — | must not contradict persona |
| Prompt-maintenance rules | this file | dev | — | — |

**Responsibility split for checks** (who is best placed):

| Check | Owner | Why |
|---|---|---|
| Mechanical format | lint tool | deterministic, cheap, no human re-scan |
| Coverage fields present | coord | only existence, never reads body |
| Coverage actually true | **`scope-audit --product`（机械）** | 落点小节号在成品存在即成立；verify 只读工具输出，不人读对照 |
| Fidelity spot-check / algorithm re-derivation | verify | only role with cards + source + independence |
| Unproven claims / weakened conditions / intra-block consistency | verify | downstream of solve, keeps producer/checker split |
| Block-level self-consistency | verify | sees the whole block |
| `00` facts | coord, constrained to "restate only what the overview already sourced" | 00 is coordinator's artifact; independent check belongs to grade |
| Card fidelity | synth records in `R4.gaps`, coord aggregates, grade samples | no dedicated role worth the cost |
| Dispatch-only-path discipline | `cs-debug-format` §多嘴计量 + `tools/multitalk-audit.mjs` | mechanical: `send` 事件记 chars/lines/path_only，审计器出合规率；不靠主观「啰嗦」 |
| Coverage truth (x/y) | `tools/scope-audit.mjs --product` | 落点小节号在成品存在 ⇒ 覆盖机械可查；复核不人读对照，协调只核字段有值 |

### 防「复核成为唯一质量防线」（2026-11-15）

- **抽样额必须写成「处数」，不能写成「单元的百分比」**：写成 `≥10% 单元` 会被读成"要覆盖那么多单元"，13 单元 ×10% 变成 15 单元逐句比对（B4 实测 29.5 分钟/轮）。
- **禁止「发现 N 处错就扩大抽样」**：复核的产出是「可信/不可信」，1 处实错已足以判 ng；穷举错项是统合的活，扩样等于替它重做。
- **一条判据一次回源**：多条判据要共用同一次回源（一次读判 7 项），否则 N 条判据 = N 倍通读成本。
- **开工先写预算**（抽样处数/回源页数/分钟上限），到点交「已核＋未核」；无预算的复核一定会膨胀。

## 谁可以结束回合（结构级硬约束，改 persona 前必查）

- **root（会话常驻，如解析层 / 资料协调层）**：派完下级 **park**（结束回合）——结算通知对 root 可靠。
- **中间层（后台子代理，如作业线协调层/工人、资料线统合）**：派完**留在回合内** `wait_agent` 收割，**只能在自身回执 emit 后结束**；派完即结束＝被拆除，下级结算永久丢失（不排队、不补投）。
- **叶子（复核员/解题员/采集员）**：没有 `send_message`，用最终回复交付，靠结算投给仍 ACTIVE 的父级。

写回「派完即结束」前先读 `cs-assistant-preset-web/docs/preset-family-现状与门禁清单.md` 的「唤醒纪律」条与 `cs-lessons` L142/L143。
