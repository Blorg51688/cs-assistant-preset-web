# 交接回执（handoff receipt）· 维护手册

> 本文所有 `node tools/…`、`bash tools/…` 命令**均以 bundle 根（`cs-assistant-preset-web/`）为 cwd**；在别的目录执行请先 `cd` 过去。

> **唯一权威的"机制与维护"说明。字段清单的唯一真相在 `tools/handoff/schemas.mjs`**（查现状：`node tools/handoff.mjs describe <kind>`）。本文件**不复制字段、不承载任何业务/内容规则**（成品规范在角色 persona 与 `cs-review-check`）。**想在此新增业务规则或字段清单 → 不要；改去对应源头**（否则重蹈 AGENTS.md 膨胀失漂的覆辙）。

## 1. 为什么存在
「多嘴」：角色派活/回传时把**方法/格式/职责**塞进自由文本任务包 → 接收方误当真、污染产物。解决 = 三件套（缺一不可）：
1. **脚本按 schema 生成/校验回执**，拒多余字段（含"指令防火墙"）；
2. **接收方 `check` 后只认结构化字段、忽略其余文字**（真正的锁）；
3. **发送方只发"回执路径"**。

## 2. 组成
| 文件 | 作用 | 改动频率 |
|---|---|---|
| `tools/handoff.mjs` | 瘦 CLI：`list` / `describe` / `emit` / `check` | 少 |
| `tools/handoff/engine.mjs` | 通用引擎：校验/渲染/防火墙/R2 校验/force | 很少（改要谨慎） |
| `tools/handoff/schemas.mjs` | **声明式规格：kind→字段（唯一真相）** | 改规格只动这里 |
| `tools/handoff/hw-schemas.mjs` | **作业线规格（六段 HW-*）**；与资料线物理分开，改一条线不碰另一条 | 改作业线规格只动这里 |
| `tools/handoff.test.mjs` + `tools/fixtures/handoff/` | 自测 + 真实反例 | 加 kind 时 |
| `tools/check.sh` 第 8 步 | 跑自测 + kind↔sample↔persona 一致性 | 否 |

## 3. 回执生命周期
- **出站 fill 类**（任务包/结论）：发送方 `emit <kind> --in facts.json --out _meta/handoff/<from>-to-<to>-<key>.json`（`--key` 可省，默认取 `--out` 文件名）→ 打印路径 + `任务回执：<path>（只读结构化字段）`；**派发消息正文只有一行＝该回执文件的绝对路径，除此之外不得有任何文字**（不写「先 check」「记得」「只发路径」之类）。接收方已「除路径外忽略」仅作兜底，**发送方仍必须只发路径**。回执存 JSON（含公共头 kind/schema/from/to/key/created_at/forced?/facts）。
- **入参落 `_meta/handoff/tmp/`，回执落 `_meta/handoff/`**：`--in` 的临时 facts 文件放 `tmp/`（或直接 `--in -`/内联 JSON），不散落根目录；产物 md 统一按 `from-to-<块>-<单元>.md` 命名、键与文件名一律小写 `u<n>`。
- **回程 R2（长内容）**：按 `describe R2-solve` 的固定分节写 md（分节清单与顺序以 schemas 为准，本文件不复制）→ `check R2-solve <path>` 通过 → 只发路径。
  - 写法细则（主行 vs `>` 讲解、简答用答题要点、多题分块）见 `cs-res-solve` persona。
- **接收方**：`check <kind> <path>`；`PASS`→只读字段；`FORCED`→标记未干净；`FAIL`→拒收报错。
- **`phase` 字段（资料线可选，标同种回执的轮次用途）**：
  - `F1-collect`：`初界` / `定界` / `补采`（`初界`＝首次派工，概览与细采在同一回合里做完；`定界`＝**只在需要改页段时**才发、一次为限，采集员在跑、这条消息它下一步就读到；`补采`＝补卡）。
  - `F5-fig`：**无 phase**——裁图轮每次派单对应一个 `(区, 块)`，文件名已区分（`-裁图-<块>.json`）。
  - `F4-verify`：`预审` / `确认` / `裁决`（枚举以 `schemas.mjs` 为准）。**三轮上限、按需确认**：`预审`(r1，按体量适应抽检＝质量门)→`确认`(r2，核 r1 items＋单一目标抽取)→`裁决`(r3，核 r2 items 并下终局)；预审必做并记 `product_sha`；仅当预审 FAIL 或成品在预审后被改才发确认轮（预审 PASS 且成品未动 → 免确认直接收口），确认 FAIL 或成品在确认后被改才发裁决轮。**裁决 FAIL＝终局**：统合之后即便又修、又自检通过也如实报 FAIL、不派 r4。**「被改」的主判＝产物（md ＋ `入选图-<块>.md` 列出的 figures）最后修改时刻晚于预审回执发出时刻**；**md 的 sha 是第二半**（只在明确不符时否决，防 `cp -p`/`touch -r` 把 mtime 停在过去）。单比 sha 会漏掉「修复只落在图上」的情形（md 不动、sha 不变），单比 mtime 又会被改时间骗过——两半都要。确认/裁决轮**只回答「上轮 `items` 是否逐条修净」（确认另加 1 处目标抽取）、禁止扩大核查范围**（未核项仍列）、必须出 `verdict`；末轮 PASS（确认轮或裁决轮，按演进规则）才算收口，仍 FAIL 则如实记 FAIL 交人工。`R3-verify.status`（`completed` / `budget-stopped`、未核不得 PASS）语义见 `cs-res-verify` persona。

## 4. 字段类型
`id`(短标识) · `int` · `range`(页段/无) · `enum`(枚举) · `text{max}`(单行) · `md{max}`(多行) · `path`/`paths`(路径,可 `exists`) · `list`(字符串数组) · `bool` · `rows[子规格]`(表格行)。
- `content:true` 的字段**免"指令防火墙"、仅限长**；其余字段（含 `list` 数组的每一项、`rows` 行的各非 content 子字段）扫码指令 token（`<details>`/格式/模板/校验/复算/请按/只推演…）→ 命中判违规。
- **content 软防火墙**：标 `softBan` 的事实型字段（如 `F3-solve.stem`）额外扫“给别的角色定输出格式”的多嘴词（`六节`/`按「`/`格式见`/`请按`/`按上述格式`/`产出格式`），命中判违规——防统合员借题面夹带格式指令。

## 5. 失败 / 反馈 / 强制
- **创建时即校验**：`emit`/`check` 失败 → stderr 打**字段级**错误、**不写文件、exit≠0**；创建者按红字改后重跑，通过才交接。
- **强制**：`--force --reason "<一句>"` → 回执头写 `forced/force_reason/violations[]`，另写 `_meta/handoff/_force.log`；接收方 `check` 返回 `FORCED`；收口/成品评估记红旗、不计 PASS。→ 强制永久留痕、不可静默。

## 6. 如何扩展（给未来开发对话）
### 6.1 改某个 kind 的字段
1. 改 `schemas.mjs` 该 kind；2. 同步 `handoff.test.mjs` 的 `GOOD`/反例；3. 跑 `node tools/handoff.test.mjs` 与 `bash tools/check.sh`；4. **破坏性变更**（删/改名/加必填）→ `schema` 号 +1，并在 §8 记迁移。
### 6.2 新增一个 kind（含别的线路）
1. `schemas.mjs` 加条目（`from/to/mode/fields`；fill 或 validate）；2. `handoff.test.mjs` 的 `GOOD` 加样本（validate 加 md 样本）+ 至少 1 反例；3. 对应 persona 里用 `emit/check <kind>` **只引用不复述字段**；4. `check.sh` 的一致性测试自动校验「kind↔sample↔persona 引用」三方对齐；5. §7 加一行说明。
### 6.3 命名空间
新线用前缀（`hw-`/`exam-`…）；引擎与线路无关，加线不碰引擎。

## 7. 当前 kind（简表；字段以 `describe` 为准）
| kind | 方向 | mode | 用途 |
|---|---|---|---|
| F1-collect | coord→collector | fill | 采集任务区（`-初界.json` 定起点；`-定界.json` **有才发**、是执行依据；两份**文件名必须分开**——同名后者覆盖前者；`page_range` 逐段与 `files` 一一对应） |
| F2-synth | coord→synth | fill | 统合块任务 |
| F3-solve | synth→solve | fill | 解题任务（**`stem` 必填**：题干只能由统合交付，没有它根本发不出去——这是「解题不得自拟题」的结构性保证；本块无题时不派解题。**`figures` 必填**：填**图号**（`<区>-U<n>-f<k>`，非路径——裁图在入选图之后才发生）、真无图给 `["无"]`——缺字段与 `[]` 都拒收，`["无"]` 混图号也拒收；解题只能引清单内、且必须是同一块的图） |
| F4-verify | synth→verify | fill | 复核任务 |
| R1-collect | collector→coord | fill | 采集回报——**在「文本卡全部完成」时发**（不是采集结束）：`cards` 已在盘、`figs_pending` 报候选图数，图仍是卡里的 `裁剪=待裁` 占位 |
| R2-solve | solve→synth | validate | 解题回传（分节） |
| R3-verify | verify→synth | fill | 复核结论 |
| R4-synth | synth→coord | fill | 统合回报 |
| F5-fig | coord→collector | fill | 裁图派单（统合的「入选图」定表之后按区发）：`figures`＝图号列表、`block`＝哪块要；**只裁这些**，别的一概不裁 |
| R5-fig | collector→coord | fill | 裁图回执（`requested/cropped/failed`）——**只给协调记账**，不转统合：统合在贴图步按盘上 `文件=` 判到没到 |
| D-audit | dev→audit | fill | 派审计（changed_files 是**起点非上限**） |
| R-audit | audit→dev | fill | 审计结论（items + **uncovered 必填**） |
| D-grade | dev→grade | fill | 派成品评估 |
| R-grade | grade→dev | fill | 评估结论 |
| HW-job | parse→coord | fill | 作业包（`run`＝运行目录，逐层照抄；`source`/`delivery`∈{网页,文件} 定来源与目标；`url/tab/frames/boxes` **仅 `delivery=网页` 时必填**（引擎 `requiredWhen`）；`questions[].no` 是最终答案前缀，**由解析层一次定死**；`questions[].deliver` 记该任务交付格式） |
| HW-task | coord→worker | fill | 题面包（每题 `out`＝答案文件；`user_rule` 抄用户额外要求；`delivery` 决定工人交入框纯文本还是结构化源；`items[].figure` 不必填（图信息在 `stem`）） |
| HW-answer | worker→coord | fill | 答案回执（`answers[].{no,path,vc}`；**答案正文不进回执**；`run` 是运行目录路径、`run_mode/run_note` 记实跑结果） |
| ⚠ 旧回执 | — | — | **2026-11-22 前产出的 `HW-answer` 把实跑结果放在 `run`，与现 schema（`run`=运行目录、`run_mode`=实跑结果）不兼容**：`check` 会报「run 路径不存在」+「run_mode 必填缺失」。回放旧 `_run/` 时按历史产物看待，不要当「回执不合规」处理 |
| HW-report | coord→parse | fill | 状态报告（状态/失败框/待人工/冲突/提交/`delivery`；文件目标下失败框＝未交付任务号、提交＝`不适用`） |
| HW-review | worker→verify | fill | 复核包（`no/run/type/stem/answer`；**不带目标维度**——复核与目标无关；多一个字段＝夹带） |
| HW-verdict | verify→worker | fill | V 回执（`c` 内容轴、`f` 恒 `机判`、`answer_sha` 绑定当次答案文件） |

## 8. 版本与变更记录
- **2026-11-24（加必填字段，bump 到 schema=3）· `R-grade` 四维评级结构化**：新增 `dims`（`rows[{dim,grade,basis}]`，`dim` ∈ `体系化与易学|基线比对|耗时|过程产物`，`grade` ∈ `优|良|中|差|N/A`，`basis` ≤120 字），标记 `requiredOnEmit`——**新回执必填、老回执不追溯**。原先四维评级压在 `summary` 散文里（245–324 字），跨轮比不了、出不了趋势。**不加权重、不加总分**：四维量纲不同（评级/分钟/计数），总分是伪精度且会诱导刷分；改为「分维红线」——`体系化与易学` < 良 ⇒ 本轮不达标（修规则的输入，不是交付门）。**引擎新增 `requiredOnEmit` 语义**：`effRequired = required || (strict && requiredOnEmit)`，emit 传 `strict:true`、check 传 `false`。**迁移**：无（旧回执继续 PASS，实测 5 份历史 `R-grade` 均无 `dims` 仍 check 通过）。
- **2026-11-24（非破坏，不加 schema）· `D-grade.focus` 限定范围**：只写**四维内的观察重点**；流程/正确性问题不进此字段（实测被塞过「B1 缺 F3 派单自解嫌疑」「B5 FAIL 却交付能否接受」，成品评估不该答）。
- **2026-11-24（破坏性：加必填，bump 到 schema=2）· F4-verify 取证字段收口**：`phase` 由可选→**必填**（缺它则 `product_sha` 的条件必填不触发、「预审后成品被改」整条判据被静默跳过）；`product_sha` 由可选→**预审轮条件必填**（`requiredWhen:{phase:'预审'}`）。**为什么算破坏性**：新写的回执缺这两个字段会被 `emit` 直接拒收（§6.1 第 4 条）。**老回执**：`check` 走 `strict:false`，不追溯执行 `requiredWhen`，历史 47 份 F4 回执照常 PASS——实测 6 课 32 份不会因 `product_sha` 变 FAIL。**迁移**：无（旧回执继续有效，新回执由 emit 强制）。
- **2026-11-23（非破坏，不加 schema）· 作业线入口二维化**：`HW-job` 增必填 `source`/`delivery`（枚举 网页/文件）与 `questions[].deliver`（可选自由文本，记该任务交付格式）；`url`/`tab`/`frames`/`boxes` 由必填改为**条件必填**（`delivery=网页`，引擎新增顶层 `requiredWhen`，无此声明的字段行为不变）；`HW-task` 增必填 `delivery`、`items[].figure` 降为**可选**（图信息统一进 `stem`，旧回执仍可 check）；`HW-report` 增必填 `delivery`、`submit` 枚举加 `不适用`；`HW-review`/`HW-answer` **不带目标维度**。**老回执**：无 `delivery` 的 `HW-job` 按 `网页` 处理（`hw-reconcile` 向后兼容），不报错。
- **schema=1**：初版，资料线 F1–F4 / R1–R4。
- **2026-11-23（非破坏，不加 schema）**：`F1-collect.phase` 枚举 `概览/细采` → `初界/定界`（旧名编码的是已删掉的「等邻区放行」两段式）；`R1-collect` 增**必填** `figs_pending`（文本完成轮必须报候选图数）；新增 `F5-fig` / `R5-fig`（入选图驱动的按需裁图）。**老回执**：`R1` 缺 `figs_pending` 会被 `check` 拒——历史目录按历史产物看待，不据此改成品。
- **2026-11-17（非破坏，不加 schema）**：`R3-verify` 增可选 `status`（`completed` / `budget-stopped`）。语义（何时填哪个、为何 `budget-stopped` 不得 PASS）以 `cs-res-verify` persona 为准；字段在 schema 层保持可选（老回执不破），但**判 `PASS` 却缺 `status` 时 `receipt-crosscheck` 判未裁定（exit 1）**——没有 status 就无法证明三条判据都核过（历史课程目录的老回执无 `status`，跑 crosscheck 会判未裁定，属预期；别据此改历史成品）。
- 破坏性变更：bump `schema` + 更新 fixtures + 此节记迁移 + 结构性改派 `subagent_audit`。

## 9. 治理与边界（防滥用，照 AGENTS.md 教训）
1. **单一真相 = `schemas.mjs`**；persona/本文件只引用 kind，**禁止复制字段清单**（复制→漂移→冲突）。
2. **本文件只讲机制/生命周期/扩展/治理**；**禁止在此堆业务或内容规范**。
3. **变更门禁**：改 schema → 更 fixtures → `handoff.test` + `check.sh` 全绿。
4. **防悬空**：`check.sh` 一致性测试保证 kind、样本、persona 引用三方对齐；未知 kind/schema 一律报错并列可用项。
5. 每次结构性改动后派 `subagent_audit`。

## 9b. 审计范围不可锁
- `D-audit.changed_files` 只是**起点/事实，不是范围上限**；审计仍全包补盲（责任重叠 / 角色遗留不需要在场的提示词 / 膨胀 / 复发），受**时间预算**而非范围预算约束，到点必报 `uncovered`。回执锁的是**结构**，不是**审计覆盖面**。

## 10. 自测/验收
`bash tools/check.sh`（含第 8 步）；`node tools/handoff.mjs list | describe <kind>`。
