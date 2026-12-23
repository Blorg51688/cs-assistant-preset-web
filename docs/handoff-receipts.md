# 交接回执（handoff receipt）· 维护手册

> 本文所有 `node tools/…`、`bash tools/…` 命令**均以 bundle 根（`cs-assistant-preset-web/`）为 cwd**；在别的目录执行请先 `cd` 过去。

> **机制与维护见本文。字段由资料线 `tools/handoff/schemas.mjs`、作业线 `tools/handoff/hw-schemas.mjs` 和开卷线 `tools/handoff/ob-schemas.mjs` 定义**（查现状：`node tools/handoff.mjs describe <kind>`）。本文件**不复制字段、不承载任何业务/内容规则**（成品规范在角色 persona 与 `cs-review-check`）。**想在此新增业务规则或字段清单 → 不要；改去对应源头**（否则重蹈 AGENTS.md 膨胀失漂的覆辙）。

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
| `tools/handoff/ob-schemas.mjs` | **开卷线规格（OB-*）** | 改开卷线规格只动这里 |
| `tools/handoff.test.mjs` + `tools/fixtures/handoff/` | 自测 + 真实反例 | 加 kind 时 |
| `tools/check.sh` 第 8 步 | 跑自测 + kind↔sample↔persona 一致性 | 否 |

开卷成品评估的 `D-obgrade` / `R-obgrade` 与 `D-grade` / `R-grade`、`D-hwgrade` / `R-hwgrade` 同在 `tools/handoff/schemas.mjs` 声明；不为它另立 schema 文件，字段仍以 `describe` 为准。

## 3. 回执生命周期
- **出站 fill 类**（任务包/结论）：发送方 `emit <kind> --in facts.json --out _meta/handoff/<from>-to-<to>-<key>.json`（`--key` 可省，默认取 `--out` 文件名）→ 打印路径 + `任务回执：<path>（只读结构化字段）`；**派发消息正文只有一行＝该回执文件的绝对路径，除此之外不得有任何文字**（不写「先 check」「记得」「只发路径」之类）。接收方已「除路径外忽略」仅作兜底，**发送方仍必须只发路径**。回执存 JSON（含公共头 kind/schema/from/to/key/created_at/forced?/facts）。
- **入参落 `_meta/handoff/tmp/`，回执落 `_meta/handoff/`**：`--in` 的临时 facts 文件放 `tmp/`（或直接 `--in -`/内联 JSON），不散落根目录；产物 md 统一按 `from-to-<块>-<单元>.md` 命名、键与文件名一律小写 `u<n>`。
- **回程 R2（长内容）**：按 `describe R2-solve` 的固定分节写 md（分节清单与顺序以 schemas 为准，本文件不复制）→ `check R2-solve <path>` 通过 → 只发路径。
  - 写法细则（主行 vs `>` 讲解、简答用答题要点、多题分块）见 `cs-res-solve` persona。
- **接收方**：`check <kind> <path>`；`PASS`→只读字段；`FORCED`→标记未干净；`FAIL`→拒收报错。
- **资料线轮次字段**以 `handoff describe <kind>` 为准。
  - `F1-collect` 的 `phase` 表示分区边界阶段，初界和定界各用独立回执；`F5-fig` 用区、块标识裁图派单。操作顺序见采集与协调根提示。
  - 新 `F4-verify` 必填 `phase`。预审由统合在派单写 `product_sha`，复核在 `R3-verify` 独立记录实读成品的摘要及判定。各轮的核查完成情况都写 `status`。适用场景与终局由 `cs-res-synth`「三轮上限」驱动，`cs-res-verify`「三轮」定义每轮职责，`receipt-crosscheck` 用文件和回执证据判收口。旧回执兼容见 §8。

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
| HW-job | parse→coord | fill | 作业包，来源和目标正交。网页目标作答框结构由解析层交接，题号在解析层定。 |
| HW-task | coord→worker | fill | 题面包，携带交付目标、用户约束和逐题答案路径 |
| HW-review | worker→verify | fill | 独立内容复核所需的题面、答案文件与图源码。工人用 `fmt` 交接答案源的机检证据 |
| HW-verdict | verify→worker | fill | 内容复核结论，绑定复核时的答案文件摘要 |
| HW-answer | worker→coord | fill | 逐题答案文件指针与复核状态，答案正文留在文件 |
| HW-report | coord→parse | fill | 交付状态与待人工信息，网页/文件目标分别收口 |
| D-hwgrade | dev→grade | fill | 作业收工成品评估发单给 `cs-hw-grade` |
| R-hwgrade | grade→dev | fill | `cs-hw-grade` 回传成品质量与覆盖结论 |
| D-obgrade | dev→ob-grade | fill | 开卷成品评估派单（只读运行目录、源 PDF、成品与细目表；已确认细目表和关注点可选） |

**开卷线可选字段（2026-12-13）**：六个 `OB-*` kind 都有可选 `debug`（调试运行目录绝对路径，空/缺省＝未启用＝完全忽略，逐层照抄；见 `cs-debug-format` 开卷线节）；`OB-write` 另有可选 `source_figures`（本区候选图清单路径，由 `ob-figures.mjs` 导出，编写员据此按图值判据选图）。
| R-obgrade | ob-grade→dev | fill | 开卷成品评估结论（verdict + 四维评级 + 未核项 + 总评；维度与字段细节以 `describe` 为准） |
| OB-plan / OB-plan-result | 开卷协调 ↔ 规划 | fill | 规划输入与细目、分区、模板、术语交接 |
| OB-write / OB-write-result | 开卷协调 ↔ 编写 | fill | 分区编写、点名返工与条目交接 |
| OB-verify / OB-verify-result | 开卷协调 ↔ 复核 | fill | 草稿复核与点名结论交接（`items[].disposition` = repair / discard / false-positive；后者＝脚本嫌疑经做实不成立，须带 basis；派单可选 `g3_suspects` 嫌疑清单与 `g3_hard` 硬项长句，复核只读、不写进 items；字段形状以 `describe OB-verify` 为准） |
| OB-planverify / OB-planverify-result | 开卷规划 ↔ 规划复核 | fill | r1 全量→r2 增量→r3 确认；只判结构性/分级，不判内容对错 |

新增 `g3_suspects`（派单可选）与 `false-positive`（复核裁决枚举）均为**非破坏追加**，schema=3 不变、无历史回执迁移（旧回执无这两个字段照常 check PASS）。`g3_hard`（2026-12-21，派单可选 list，载 G3 硬项长句）同为非破坏追加，旧回执无此字段照常 PASS。**

旧 `HW-answer` 回执的读法见 §8。字段、必填和枚举以 `node tools/handoff.mjs describe <kind>` 为准，作业线契约见 [答案 ADR](../../docs/adr/0001-作业线答案落文件-文件即真相源.md) 与 [来源×目标 ADR](../../docs/adr/0002-作业线来源×目标二维与文件交付.md)。

## 8. 版本与变更记录
- **2026-12-11（非破坏，不加 schema）· 新增开卷成品评估回执 `D-obgrade` / `R-obgrade`**：只在 `tools/handoff/schemas.mjs` 追加两个 kind，`SCHEMA_VERSION` 不动、引擎不动，无历史回执迁移。`D-obgrade` 由 dev 发往 `ob-grade`，只交路径与可选关注点；`R-obgrade` 由 `ob-grade` 回 dev，`verdict` / `dims` / `uncovered` / `summary` 必填，`dims` 至少 4 行且「检索命中 / 信息密度 / 分级执行 / 打印稳定」四维各出现一次，允许追加行记同维多条依据。**引擎边界**：`rows` 只机械保证行数与行内枚举，不做「按维度值覆盖」校验；四维齐全由评估员 persona 承担，不在 schema 层塞伪实现。自测补 2 个合规样本与 8 条反例（缺 dims、四维缺项、verdict 越界、items.level 越界、缺 uncovered、缺 summary、缺 pdf、focus 超长）+ 1 条追加行正例。
- **2026-11-24（加必填字段，bump 到 schema=3）· `R-grade` 四维评级结构化**：新增 `dims`（`rows[{dim,grade,basis}]`，`dim` ∈ `体系化与易学|基线比对|耗时|过程产物`，`grade` ∈ `优|良|中|差|N/A`，`basis` ≤120 字），标记 `requiredOnEmit`——**新回执必填、老回执不追溯**。原先四维评级压在 `summary` 散文里（245–324 字），跨轮比不了、出不了趋势。**不加权重、不加总分**：四维量纲不同（评级/分钟/计数），总分是伪精度且会诱导刷分；改为「分维红线」——`体系化与易学` < 良 ⇒ 本轮不达标（修规则的输入，不是交付门）。**引擎新增 `requiredOnEmit` 语义**：`effRequired = required || (strict && requiredOnEmit)`，emit 传 `strict:true`、check 传 `false`。**迁移**：无（旧回执继续 PASS，实测 5 份历史 `R-grade` 均无 `dims` 仍 check 通过）。
- **2026-11-24（非破坏，不加 schema）· `D-grade.focus` 限定范围**：只写**四维内的观察重点**；流程/正确性问题不进此字段（实测被塞过「B1 缺 F3 派单自解嫌疑」「B5 FAIL 却交付能否接受」，成品评估不该答）。
- **2026-11-24（破坏性：加必填，bump 到 schema=2）· F4-verify 取证字段收口**：`phase` 由可选→**必填**（缺它则 `product_sha` 的条件必填不触发、「预审后成品被改」整条判据被静默跳过）；`product_sha` 由可选→**预审轮条件必填**（`requiredWhen:{phase:'预审'}`）。**为什么算破坏性**：新写的回执缺这两个字段会被 `emit` 直接拒收（§6.1 第 4 条）。**老回执**：`check` 走 `strict:false`，不追溯执行 `requiredWhen`，历史 47 份 F4 回执照常 PASS——实测 6 课 32 份不会因 `product_sha` 变 FAIL。**迁移**：无（旧回执继续有效，新回执由 emit 强制）。
- **2026-11-23（非破坏，不加 schema）· 作业线入口二维化**：`HW-job` 增必填 `source`/`delivery`（枚举 网页/文件）与 `questions[].deliver`（可选自由文本，记该任务交付格式）；`url`/`tab`/`frames`/`boxes` 由必填改为**条件必填**（`delivery=网页`，引擎新增顶层 `requiredWhen`，无此声明的字段行为不变）；`HW-task` 增必填 `delivery`、`items[].figure` 降为**可选**（图信息统一进 `stem`，旧回执仍可 check）；`HW-report` 增必填 `delivery`、`submit` 枚举加 `不适用`；`HW-review`/`HW-answer` **不带目标维度**。**老回执**：无 `delivery` 的 `HW-job` 按 `网页` 处理（`hw-reconcile` 向后兼容），不报错。
- **2026-11-22 前的 `HW-answer`** 把实跑结果放在 `run`。现行回执用 `run` 记录运行目录，`run_mode` 记录实跑结果。查看旧 `_run/` 时按历史产物解释。旧回执走现行 `check` 会报「run 路径不存在」和「run_mode 必填缺失」。
- **schema=1**：初版，资料线 F1–F4 / R1–R4。
- **2026-11-23（非破坏，不加 schema）**：`F1-collect.phase` 枚举 `概览/细采` → `初界/定界`（旧名编码的是已删掉的「等邻区放行」两段式）；`R1-collect` 增**必填** `figs_pending`（文本完成轮必须报候选图数）；新增 `F5-fig` / `R5-fig`（入选图驱动的按需裁图）。**老回执**：`R1` 缺 `figs_pending` 会被 `check` 拒——历史目录按历史产物看待，不据此改成品。
- **2026-12-18（非破坏，不加 schema）**：`R3-verify` 增可选 `suspect_disposition`（rows：`rule`(S1/S23/S25/S46/S50/S?)、`loc`、`verdict`(成立/不成立)、`basis`）——lint 的字串型嫌疑（SUSPECT）逐条做实的留痕。`receipt-crosscheck` 按 `_meta/收口-check.txt` 的 `[Sxx]` 核覆盖：报出的规则在该块预审 R3 无做实记录＝未裁定（exit 1）；新式回执在案却缺 `收口-check.txt` 亦判违规（不得静默免检）。判据问句与正反例见 `check.mjs` 头部 SUSPECT 段。
- **2026-11-17（非破坏，不加 schema）**：`R3-verify` 增可选 `status`（`completed` / `budget-stopped`）。语义（何时填哪个、为何 `budget-stopped` 不得 PASS）以 `cs-res-verify` persona 为准；字段在 schema 层保持可选（老回执不破），但**判 `PASS` 却缺 `status` 时 `receipt-crosscheck` 判未裁定（exit 1）**——没有 status 就无法证明三条判据都核过（历史课程目录的老回执无 `status`，跑 crosscheck 会判未裁定，属预期；别据此改历史成品）。
- 破坏性变更：bump `schema` + 更新 fixtures + 此节记迁移 + 结构性改派 `subagent_audit`。

## 9. 治理与边界（防滥用，照 AGENTS.md 教训）
1. 字段以对应的 schema 为准。persona 和维护文档用 kind 与 `describe` 指向现行契约。
   - **两个 describe 分工不同，别混**：`node tools/handoff.mjs describe <kind>` 讲**派单/回执整张长什么样**（字段、必填、枚举、exists）；`node tools/ob-task.mjs describe <kind>` 讲**叶子这一侧要做什么**——上半是**派单契约**（它收到哪些文件；签发下级派单时填哪些字段），下半是**提交契约**（它要交哪些字段，含回执 schema 之外的 payload 主体如 `topics`/`entries`）。**叶子查契约用后者**；开发与文档核对 schema 用前者。
2. **本文件只讲机制/生命周期/扩展/治理**；**禁止在此堆业务或内容规范**。
3. **变更门禁**：改 schema → 更 fixtures → `handoff.test` + `check.sh` 全绿。
4. **防悬空**：`check.sh` 一致性测试保证 kind、样本、persona 引用三方对齐；未知 kind/schema 一律报错并列可用项。
5. 每次结构性改动后派 `subagent_audit`。

## 9b. 审计范围不可锁
- `D-audit.changed_files` 只是**起点/事实，不是范围上限**；审计仍全包补盲（责任重叠 / 角色遗留不需要在场的提示词 / 膨胀 / 复发），受**时间预算**而非范围预算约束，到点必报 `uncovered`。回执锁的是**结构**，不是**审计覆盖面**。

## 10. 自测/验收
`bash tools/check.sh`（含第 8 步）；`node tools/handoff.mjs list | describe <kind>`。
