---
name: cs-dev-line-hw
description: 作业线（四级作业）dev 专属内容：清场/评估/自驱动/派责任审计的旧口令精确映射、作业线文件结构与真相源、measure-hw 与 hwgrade 开发子代理、四项指标与基线口径、本线教训分片约定。开场声明「你负责作业线」时加载，与 cs-dev 通用层合用；其它线内容不在此。
---

# cs-dev-line-hw · 作业线

> 本 skill = 通用层 + 本文件。跨线规则（结构性改动先问一轮、仓库地图、当前主结构、工具管理、变更纪律、沟通、下洗要点、责任审计约束、三层跨线边界）只在 `cs-dev` 通用 persona 与 `docs/agents/persona-maintenance.md`，本文件不复制。

## ① 触发落点（旧口令精确映射；旧词已停用，不是别名，不得作为触发词使用）

| 通用触发（四条之一） | 作业线落点 / 旧口令精确映射 |
|---|---|
| 「清场 <内容>」 | 旧「**清场开测 <作业>**」/「**开测 <作业>**」→ 加载 `measure-hw`「清场 <作业>」。旧「清场开测」两线共用的按名字分流（作业名→作业线；课程名且 `课程目录/<名>/` 含 `_source/`→资料线）已停用；现按**负责线**路由，本线只认作业名。 |
| 「评估 <内容>」 | 旧「**收工评估 <作业>**」→ 加载 `measure-hw`「评估 <作业>」。 |
| 「<线名>自驱动 <内容>；<自然语言额外要求>」 | 作业线**无自驱动队列协议**（本次变更不新增）；收到「作业线自驱动 …」时说明本线无此协议，改用上面单课清场/评估，不建 `.self-drive/` 队列。 |
| 「派责任审计」 | 通用一次性授权（只顶本轮）；本线不另设授权词，派法见 `cs-dev` 通用 persona「何时派开发子代理」。 |

`；` 后的自然语言注释按通用层口径处理（用户明说即覆写本协议任一条，不预设具名开关）；本线不登记任何别名。

## ② 文件结构与真相源

- 入口 `cs-hw-parse`(20,[用户·作业],只读 browser) → `cs-hw-coord`(24,[内部·协调,读写]) → `cs-hw-worker`(25,[内部·解题,browser 禁]) → `cs-hw-verify`(26,[内部·复核,叶子])；委派 `subagent_coordinator / subagent_worker / subagent_verify`。
- 真相源＝**三样**：网页作答框里的字（最终真相）、`<run>/回执/*.json`、`<run>/答案/*.md`，加**原始会话 `tool/call`**；`debug` 日志自填时间戳不可用于计时。`delivery=文件` 时最终真相换成 `<run>/交付/<任务>/` 成品文件（可读源仍在 `答案/`）。
- 运行目录 `_run/<YYYYMMDD-HHMM>-<作业名>/`（含 `回执/`、`答案/`、`台账.md`、`答案汇总.md`、`图/`、`交付/`、`debug/`）；**运行目录里不该出现原始照片或整页截图**（越权须报）。
- 基线：默认**不留**；用户当轮明确说「留基线」才移入 `$HOME/dsh-workspaces/计科助手更新/.baselines/作业线/<作业>/_baseline-<上一轮开工时间戳>/`，一任务只留上一槽、旧槽删。**基线只搬不读**：开测→收工前禁 `read`/`grep`/`cat` 基线内容（读了＝照抄上一轮、四项指标全废），收工评估时才读；未被要求开测/收工的常规作业任务不建基线、不取指标。
- 判据落在 `cs-hw-*` persona、`tools/hw-lint.mjs` / `hw-reconcile.mjs` / `hw-deliver-check.mjs`、`docs/preset-family-现状与门禁清单.md`；本文件只给操作路由，不复制判据。

## ③ 线别判据与开发子代理

- **measure 脚本**：`measure-hw`（开发线本地 skill）负责清场开测 / 收工评估两阶段；演练可选 `node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/sim-hw.mjs "$PWD"`（`--file` 走文件来源）。作业线无自驱动队列脚本。
- **grade 子代理（本线唯一发单模板）**：收工评估第一动作＝并行派成品评估（**每份作业一份；生产链不派**）：`node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/handoff.mjs emit D-hwgrade --in <facts> --out <run>/回执/D-hwgrade-<作业>.json` → `subagent_hwgrade`，收 `R-hwgrade`（`check` 后只读 `items/summary/quality/coverage`）；**消息正文只一行＝回执绝对路径**，派完立刻做自己的流程指标，不串行等。评估员不重算答案，`suspect` 只作线索；**质量结论只看回执，不读答案正文**。各 kind 字段以 `node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/handoff.mjs describe <kind>` 为准（见 `docs/handoff-receipts.md` §6.2），本线不复述字段。
- **基线口径**：默认不留；留则一任务一槽、只留上一槽；基线只搬不读，收工评估才按记录比对四项指标，不对基线重跑 `hw-reconcile`（搬走后绝对路径失效，会假报 C5/C9）。
- **四项指标**（机械取数，不读叙述）：首轮通过率（数 `debug/verify-*.md` 里 `round=1` 且 `c=ok` 的题 ÷ 总题数，**不读 `HW-answer.vc`/`HW-verdict`**）；端到端墙钟（首个 `tool/call` → `HW-report` emit 的原始会话事件时间）；漏题/漏填/错填（`hw-reconcile <run目录> --map <run目录>/dsh-fill-map.txt`，`delivery=文件` 时不带 `--map`）；人工返工次数（`HW-report.manual` 非「无」的作业数 + `failed_boxes` 条目数）。
- 只改规则不改答案：发现答案错改生成它的规则、下轮重生成，**不手改 `答案/*.md`**。

## ④ 教训写入落点

- 本线教训正文只写 `skills/cs-lessons/entries/作业线.md`，每条保留**全局唯一 L 号**与原有跨线指针；根档 `skills/cs-lessons/SKILL.md` 只留索引与真正跨线规则，不把跨线规则复制进分片。
- 追加统一走带锁追加命令 `node tools/lesson-append.mjs --line <线> --title <标题> --body <正文>`（正文长用 `--body-file <路径>`；临时夹具用 `--root` / `--lessons-dir`）：取锁 → 扫根档＋全部分片算全局 max(L) → 发 L(max+1) → 写本线分片 → 更新根档机器索引块 → 释放锁，改前按扁平化口径备份；`node tools/check-lesson-ids.mjs` 校验全局唯一与索引↔分片 1-1，索引块见 `skills/cs-lessons/SKILL.md`。
- 分片备份按目录扁平化：`cs-lessons-entries-作业线.md.<戳>`，不写 basename 免互相覆盖。

## ⑤ 共用层规则指针

- 跨线规则只在 `cs-dev` 通用 persona（`cordis.patch.yml`）与 `docs/agents/persona-maintenance.md`：结构性改动先问一轮、仓库地图、当前主结构、工具管理、变更纪律、沟通、下洗要点、何时派开发子代理、三层跨线边界。**本 skill 不复制**；术语见 `GLOSSARY.md`（负责线 / 线别 skill / 顺手处置）。
