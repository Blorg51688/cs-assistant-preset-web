---
name: measure-hw
description: 计科助手作业线「实测两阶段」操作手册：开测 <作业>（清运行目录、默认不留基线）与收工评估 <作业>（四项指标取数、多嘴计量、与上一槽对比）。只写作与资料线 measure-run 的差异；作业线没有课程目录与成品 md，真相在网页作答区。当用户说「清场开测 <作业>」「开测 <作业>」或「收工评估 <作业>」时加载（「清场开测」与资料线同一口令，跟作业名即走本线）。
---
# 作业线实测两阶段

> 与资料线 `measure-run` **分开维护、判据互不干扰**：本文件只讲作业线特有的东西（运行目录、回执、网页作答区、四项指标）；通用方法论（怎么追因、怎么改规则）在 cs-dev persona。
>
> **只在本轮被明确要求「开测 / 收工评估」时适用**。常规作业任务不受本文件约束——不建基线、不取四项指标、不做对比，按 cs-hw-parse 正常跑即可（目录约定仍照工作区 `AGENTS.md`）。

## 事实基础（先认这个）

作业线的产物不是一份 md，而是三样：**网页作答框里的字**（最终真相）、**`<run>/回执/*.json`**（派发/作答/裁决的结构化记录）、**`<run>/答案/*.md`**（每题一份答案正文）。实测核对一律以这三样＋**原始会话 `tool/call`** 为准；`debug` 日志的自填时间戳**不可用于计时**。**`delivery=文件` 时「最终真相」换成 `<run>/交付/<任务>/` 的成品文件**（可读源仍在 `答案/`）。

运行目录：`_run/<YYYYMMDD-HHMM>-<作业名>/`，内含 `回执/`、`答案/`（画图题的 `figures/*.svg` 也在这里）、`台账.md`（首行是并行决策）、`答案汇总.md`、`图/`（解析层裁下的题图，下游只认这里）、`交付/`（文件目标成品：`<任务>/` 子目录）、`debug/`（启用 debug 时）。**运行目录里不该出现原始照片或整页截图**——那是越权，须报。

## 实测前先演练链路（可选但推荐）

真跑前想先验「四层链 + 唤醒纪律 + 回执闭环」而不动真实作业页：
```bash
node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/sim-hw.mjs "$PWD"
```
它造一份**离线可答、异构题**的 `HW-job`（异构是为了让协调层真分组；同质题会被合并单组，并行收割测不到），把打印出的回执路径交给 **`cs-hw-parse` 会话**开局即可。演练只验结构与调度，不验答案质量；收尾把 `_run/SIM-*/` 删掉。

### 「从文件输出到文件」真跑材料（附件给路径）

要测「来源=文件」的真实获取流程（解析层自己读附件建包），用 `--file`：
```bash
node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/sim-hw.mjs "$PWD" --file
```
它生成 `附件/X.md`、`附件/Y.txt`，并打印三行：两个附件的**绝对路径** + 一行触发行（`从文件输出到文件;f1为X资料;f2为Y资料;X交付多个文件;Y交付docx`）。把这三行原样发给 **`cs-hw-parse` 会话**——附件按**路径**给（不是上传），材料里只有题面、没有流程提示。X 一题要「源码+说明」两文件、Y 一题要 docx，用来测协调层的渲染与打包；参考答案只打到 stderr，供人工核对。

## 清场开测 <作业>（＝开测 <作业>）

1. **确认任务来源**：来源=网页 → 用户已在浏览器打开该作业页（不找入口）；来源=文件 → 用户给的附件路径可读（`ls` 一下，读不到就别开测）。
2. **上一轮默认清掉，不留基线**：作业一次性通过后不会再实测同一份，攒基线只占盘、还多一个被误读的风险源。**只有用户当轮明确说「留基线」**，才把上一轮运行目录整体移到 `$HOME/dsh-workspaces/计科助手更新/.baselines/作业线/<作业>/_baseline-<上一轮开工时间戳>/`；留则**一任务只留上一槽、旧槽删**。过程产物（回执/答案/debug/台账）随目录一起走，不在工作区根留副本。
3. **基线只搬不读**：本轮（开测→收工前）不许 `read`/`grep`/`cat` `.baselines/` 里任何内容——基线是对照物不是输入，读了就等于照抄上一轮、四项指标全废。收工评估时才读。
   - 复核（收工时跑）：先取真会话目录（**别手拼 `--<workspace>--`**，中文转义成 `~HEX`、手拼必命中 0 文件＝假清白）：
     ```bash
     d=$(node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/sessions-dir.mjs "$PWD")
     zstd -dc "$d"/*/session.v4.jsonl.zstd | grep '"type":"tool/call"' | grep '\.baselines'
     ```
     出现在收工评估之前的读取即记一条流程问题。**只认 `"type":"tool/call"`**（`"name":"read"` 也会出现在 `request/header` 的工具目录声明里，那是 schema 不是调用）。
   - 这条复核命令**不放工作区 `AGENTS.md`**：那份文件会注入到每个角色（含工人/复核叶子），把维护侧的操作塞进去等于教它们做不该做的事。
4. **记开工时刻（真实时钟）**：收工评估要按它给 `multitalk-audit --since`；用 `date '+%F %H:%M'` 记下来，不要事后凭 debug 推。
5. **触发**：由用户在解析层会话里说 `从<来源>输出到<目标>`（网页/文件；`从网页输出到网页`＝旧默认；要调试再加「启用debug」；补充规格如 `<任务>交付docx`）。
6. 报 before→after（移走/清空各列）；留了基线才报槽名（＝上一轮开工时刻）。

## 收工评估 <作业>

0. **第一动作＝并行派成品评估（每份作业一份；生产链不派）**：先 `emit D-hwgrade`（`run`/`job`/`delivery`，可选 `focus`）→ 派 `subagent_hwgrade`（`group/role-reason`，**消息正文只一行＝回执绝对路径**），**派完立刻回到下面第 1 步做自己的流程指标**——评估员查质量与自查流程并行，最后收 `R-hwgrade`（`check` 后只读 `items/summary/quality/coverage`）把 `items` 并入问题清单（P0/P1 记缺陷、P2 记观察）。评估员**不重算答案**，`suspect` 只作线索；要证伪仍由你用原始会话或独立复算。**质量结论只看回执，不读答案正文**——这就是隔离上下文的意义。

1. **四项指标取数**（全部机械可查，不靠读叙述）：
   - **首轮通过率**：**数 `debug/verify-*.md` 里 `round=1` 且 `c=ok` 的题 ÷ 总题数**。不要读 `HW-answer.vc`——它在复核之后才 emit，读到的是终轮结果，R2 返工被静默抹平（第六次作业 3 题里有 2 题走过 R2，但 `HW-answer` 全是 `vc=ok`）。`HW-verdict` 同名覆盖，最终也只剩末轮 `c=ok`，同样不可用。
   - **端到端墙钟**：从解析层会话的首个 `tool/call` 到 `HW-report` emit 的**原始会话事件时间**。
   - **漏题/漏填/错填**：`node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/hw-reconcile.mjs <run目录> --map <run目录>/dsh-fill-map.txt>`（fill 那步的产物）（C1 漏派 / C2 漏答 / C3 漏填 / C4 多余框 / C5 空答案）；「错填」＝`答案汇总.md` 里 `vc=ng` 且 `db=yes` 的行数（C6 验 `db` 有没有写入证据、C8 验复核结论是否过期）。**`delivery=文件` 时不带 `--map`**：C3/C4/C6 不适用，「漏填」改看 `交付/` 成品齐全与 C5 成品非空。
   - **人工返工次数**：`HW-report.manual` 非「无」的作业数 + `failed_boxes` 条目数。
2. **形态校验**：`node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/hw-lint.mjs <run目录>/答案`（HARD 应为 0；非 0 记流程问题；**仅网页目标，文件目标不跑 hw-lint**；**文件目标改用 `node …/hw-deliver-check.mjs <run目录>`**（生产 coord 收口已跑，收工评估再核一次；HARD 记缺陷、不手改成品的补；核 `交付清单.txt` 与交付夹「有且仅有」、散图/pycache/中间件）。
   - **交人工的图题要带路径**：`status=part` 且属结构/交图类的题，看 `answers[].figure` 有没有路径——有＝人工只需上传；没有＝工人没备图就把活推给人，记一条流程问题。
3. **多嘴计量**：`node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/multitalk-audit.mjs --workspace "$PWD" --since "<YYYY-MM-DD HH:MM>"`（**`--workspace` 传当前工作区绝对路径**；**带完整日期**）；产出违规条数与最长字节。
4. **基线只作档案，不可重跑对账**：`hw-reconcile` 的 `答案/*.md` 是**绝对路径**，运行目录一旦搬进 `.baselines/` 就失效——对基线跑 reconcile 会报一片 `C5 空答案` 进而触发 `C9`，那是假警，不是当年事实。基线只用于**按记录比对四项指标**。
4b. **对比上一槽（仅当留过基线）**：与 `$HOME/dsh-workspaces/计科助手更新/.baselines/作业线/<作业>/_baseline-*` 的四项指标比，差异逐条追因到**角色/规则/工具**。
5. **只改规则不改答案**：发现答案错，改生成它的规则、下轮重生成；**不手改 `答案/*.md`** 去"修好"，那等于伪造证据。
6. （已并入第 0 步——成品评估是收工评估的第一动作，与流程指标并行。）
7. 验收见 cs-dev persona「变更纪律」（`bash tools/check.sh` 全绿 + 针对性 fixture）。

## 两阶段都不许

- 用 `debug` 自填时间戳计时，或用「没有 debug 行」判断子代理死活（只认 `list_agents` 状态与产物 mtime）。
- 把运行目录/过程产物留在工作区根，或把基线放进 `_run/`。
- 手改答案文件或成品，把问题"修没"。