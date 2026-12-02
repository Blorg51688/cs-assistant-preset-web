# deck 与 dsh-prompt · 吸收矩阵（一次性调研，不参与生产加载）

> 目的：这两个插件「有哪些思想/执行规范值得进 cs 预设族」。判据是**解决真痛点**，不是补全度；同时把**不吸收的项连同理由**记下来，防止日后反复讨论。
> 状态：2026-11-17 调研。对象版本：`dsh-mattpocock-skills-deck@1.9.0-beta.33`（内含 mattpocock/skills v1.3.2 的 27 个技能，en+zh 双份）、`dsh-prompt@0.4.41`（24 条预制模板）。结论为「丙·判据级」，已落地项见 §3。

## 1. 两个插件是什么（一手：本机包自身）

| 插件 | 形态 | 给 agent 的东西 | 给人侧的东西 | 本工作区是否已在用 |
|---|---|---|---|---|
| deck | bundle 两行：`dsh-mattpocock-skills-deck`（宿主）+ `…/tools`（11 个 `deck_*` 工具） | `deck_context / deck_issue_{create,get,list,patch,report} / deck_map_{link,plan_create,snapshot} / deck_probe / deck_work_route`、`suggest_next_steps`；27 个技能 | 任务板、探索地图卡片墙、胶囊状态栏、技能面板、按工作区开关（`~/.dsh/mattskillsdeck/settings.yaml` 的 `deckTools`） | **是**：`.scratch/cs-preset-dual-line/map.md` + 工作区 `AGENTS.md` 的 issue-tracker / triage-labels 约定 |
| dsh-prompt | 纯 web 插件（client + `storageDomain`），无 agent 工具 | 无 | Prompt 按钮 / `/prompt` 触发源：24 条预制 + 自定义模板，一键注入输入框，`{{cursor}}` 定位光标 | **是**：`~/.dsh/storages/dsh_prompt.json` 的 usage 显示用过 `blindspot`×4、`adversarial`、`socratic`、`fivewhys`、`plan`、`quiz`、`refactor`… |

## 2. 一手来源

- deck 技能原文（中）：`~/.dsh/profiles/web/node_modules/dsh-mattpocock-skills-deck/bundled-skills-zh/<name>/SKILL.md`（技能机制另见 `writing-for-agents/SKILL-MECHANICS.md`）
- deck 技能可见性表：`shared/matt-skills.js`（27 条 `{name, level}`）
- deck 入口与开关：`cordis.patch.yml`（2 行 insert）、`~/.dsh/mattskillsdeck/settings.yaml`
- dsh-prompt 模板正文：`lib/client.js`（24 条，按 `domain × stage × action` 三维分类）
- dsh-prompt 存储：`lib/index.js` 文件头（`storageDomain.open(dsh_prompt)` → `<home>/storages/dsh_prompt.json`，`unit/global/tables` 三段，`tables.customs` 放自定义模板）
- cs 侧现状：`cordis.patch.yml`、`filters/tool-filter.mjs`、`tools/handoff.mjs`、`skills/cs-lessons/SKILL.md`、`skills/cs-teach/`

## 3. 吸收矩阵（每项只有一个落点；判据正文不在这里）

| 来源机制 | 唯一落点 | 动因（现象，不是判据） |
|---|---|---|
| `writing-for-agents`：完成判据 / 空操作 / 否定式 | `cordis.patch.yml:93`（cs-dev「成文三判据」） | 本轮三次返工全落这三类；定性测量见 §7 |
| `code-review`：规范轴 / 规格轴分离 | `cordis.patch.yml:131`（cs-dev「变更纪律」） | 计算机网络轮 `check.sh` 全绿而 `F3.answer` 0/20 |
| `grilling`：前沿 / 一轮问完 / 推荐答案 / 事实归我查 | `cordis.patch.yml:84`（cs-dev「触发」） | 未定前提直接落笔，用户连纠三次 |
| `snapshot（零丢失快照）` | 无（**已存在**） | 用户口令「思维对齐 · 成果沉淀」就是这条模板，不重复吸收 |
| `writing-for-agents`：指针 / 负载 / 信息层级 / 沉积 | `cordis.patch.yml:91`（cs-dev「写前四问」已有） | 已被覆盖，不重复 |

> 三条新判据的**文本只在 `cordis.patch.yml` 与 `cs-lessons`**；本文件只记「来源→落点→动因」，改判据时不改这里。

## 4. 明确不吸收（带理由）

| 项 | 理由 |
|---|---|
| `wayfinder` / `to-spec` / `to-tickets` / `triage` / `implement*` / `pr` | 票面与交付流程。用户手工管 `.scratch/…/map.md`，再引入票面＝双层流程 + 多一份状态要维护 |
| `code-review` 的**两个并行子代理** | 只取判据不取拓扑：cs 的审计/评估拓扑已定（叶子、单轴、只读），加并行轴＝2× 派发与合成去重 |
| `retro` 的七类候选 | 与 `measure-run` 收工评估的步骤 3（合并去重、分 P0/P1/P2、追因到角色/规则/工具）重叠；「检查优先于规则」已是 cs 的「有行为兜底才可删」 |
| `codebase-design` / `improve-codebase-architecture`（深模块词汇） | 代码域词汇跨域类比到角色边界，易形式主义；cs 已有「责任清晰·无重叠」+ 审计 9 项 |
| `domain-modeling`（GLOSSARY / ADR） | 工作区 `AGENTS.md` 明示「暂无 GLOSSARY/ADR，确有共享术语或架构决策时再建」 |
| `handoff` 技能 | cs 的 `tools/handoff.mjs` 更强（schema 校验、`emit --batch`、`created_at` 防手写、`receipt-crosscheck`） |
| `research` / `diagnosing-bugs` / `teach` / `prototype` / `tdd` / `wizard` / `wait-what` / `ask-matt` / `setup-matt-pocock-skills` / `grill-me` / `grill-with-docs` | 分别被 `cs-teach`、`measure-run` 日志排障、cs-dev 自带 web/bash 与 `docs/research/` 惯例覆盖；`grill-*` 只是 `grilling` 的入口变体 |
| deck 27 技能整包接入生产预设 | deck 是**工程开发**方法论；cs 的痛点在开发线与用户侧，生产角色（解析/协调/解题/复核/统合/采集）用不上，接了只是 catalog 噪声 |
| dsh-prompt 的 24 条模板本体 | 人侧思考框架。agent 侧已有更严格的审计/复核；唯一同构的 `snapshot` 已吸收 |
| dsh-prompt customs 做 cs 口令模板 | 本轮用户选「先不做」。需要时：先备份 `dsh_prompt.json`，**只增 `tables.customs`、不动 `global`/`usage`**；正文用 `{{cursor}}` 停在 `<课程>` 处 |

## 5. 与 cs 既有机制的对照

- **回执/交接**：deck `handoff` 是「对话压缩成一份文档」；cs 的回执是**结构化 schema + 机械校验**，方向不同且更硬。
- **地图**：deck `wayfinder` 产决定、不产交付物；cs 的 map 是**用户手工维护的范围与决定索引**，已够用。
- **技能可达性**：cs 各预设 `skill-filesystem` 均 `includeDefaultRoots:false` + `customSkillDirs`（bundle 的 `skills/`、`dev-skills/`），但**本会话（cs-dev）catalog 里能看到 deck 的 `grilling` / `writing-for-agents`** —— 说明 deck 技能由插件在运行时注册，不受文件系统根约束。

## 6. 待验证

1. deck 技能的注册机制（运行时 vs 文件系统根）：本会话实测 cs-dev 可见，但**未验证重启后是否稳定**；`cs-dev` 的 A3 段落已写成「原文见 `grilling`（可选，不复制）；不可达按本句。」，指针失效不会造成悬空。
2. 生产预设是否同样可见 deck 技能：未验证；**不影响本轮结论**（生产角色不引用 deck 技能）。

## 7. 落地记录（2026-11-17）

- 改动文件：`cordis.patch.yml`（cs-dev 三条、synth 返工口径、coord 合并时点、solve 归属自核）、`skills/cs-lessons/SKILL.md`（L97 + L96 两条追加）、`tools/gate-survival.sh`（一条判据的字串随措辞改名，条数不变）。
- 字数：cs-dev 5,653→6,004（+351）；synth 8,386→8,554；coord 7,353→7,449；solve 2,355→2,524。persona 合计 49,843→**50,627**。
- 门禁：`gate-survival.sh` 仍 **138 条**，本轮新增 0 条；`check.sh` 全绿。
- 未做：dsh-prompt 口令模板（用户选「先不做」）；减法抵消留给责任审计规划。
