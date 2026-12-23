---
name: self-drive-ob
description: 开卷线「自驱动实测」的队列协议：统一触发语「<线名>自驱动 <内容>；<自然语言额外要求>」，线名＝开卷线时加载本 skill，按 清场→跑→O5对账→评估(cs-ob-grade)→修规则→下一科 逐科推进，队尾派一次责任审计并执行下洗方案（与单科手动清场/评估并存，互不替代）。
---

# 自驱动队列协议 · 开卷线

> 只在用户说「**<线名>自驱动 <内容>；<自然语言额外要求>**」且线名＝开卷线时适用。单科手动实测走开卷线自身的收口流程，不套本协议。

## 0. 授权边界

「<线名>自驱动 <内容>；<自然语言额外要求>」（线名＝开卷线，内容＝科目清单）＝同时授权：① 对清单每科跑真实开卷线；② 每科收工派一次成品评估（emit D-obgrade → 收 R-obgrade）；③ 按问题修规则（persona / skills / tools / docs / 门禁，删除安全闸门仍须先问）；④ 队尾派一次责任审计（emit D-audit → 派 `subagent_audit` → 收 R-audit → 按 items 执行下洗方案并整改，见 §4）。A（3080）不重启；B 每轮由 driver 新起，天然加载新字节。

`；` 之后整段是**当轮口头要求**（自然语言注释，不是要登记成固定参数）：只影响本轮、不改默认；用户明说即覆写本协议任一条，包括「不派责任审计」（队尾 §4 整节跳过、报告写明）。**不为某个可能的口头要求预设具名开关**——它本就靠「明说覆写默认」生效。唯一不可覆盖：删除安全闸门。解析用 `parseObTrigger()` 的 `{subjects, extra}`。

## 1. 队列与开工检查

- 科目清单按空格 / `、` / `，` 分隔；名字原样保留，不猜不削。给不全的按 `开卷资料/` 下目录补全；补不全就报「没有这门科目」。出现次数＝任务份数，不去重。队首只写原文，不拼注释。
- 逐科检查 `开卷资料/<科目>/_source/` 存在且非空；任一不满足→动手前停，列可用科目。锁 `.self-drive/lock` 已存在→拒绝并发。
- 队列目录：`$HOME/dsh-workspaces/计科助手更新/.self-drive/<queue-id>/`（维护工作区，不进 bundle）。开卷线用 `node tools/self-drive-log.mjs append` 建 `queue.start` 与 `queue.plan`，**不用 `init`**（它按资料线校验科目）：

```sh
node tools/self-drive-log.mjs append --dir <队列目录> --event '{"event":"queue.start","trigger":"<触发语原文>","queueId":"<queue-id>"}'
node tools/self-drive-log.mjs append --dir <队列目录> --event '{"event":"queue.plan","total":1,"extra":"","items":[{"n":1,"course":"<科目>"}]}'
node tools/self-drive-log.mjs summary --dir <队列目录>
```

driver 自动记 clean.plan / clean.applied / boot.ready / freshness / session.create / prompt / wait.tick / evidence / course.done|fail；我补记 `item.done|fail` / `grade.dispatched` / `grade.received` / `fix.applied`（带 **scope**）/ `check.sh`（exit + scope）/ `audit.dispatched` / `audit.received` / `downwash.applied` / `stop` / `queue.done`。跑完先 `summary` 回放；这是 dev 流程记录，不是 `cs-debug-*` 生产调试。
- **scope 口径**：`fix.applied` 与 `check.sh` 记录必带 `scope`（full/hw/res/ob/dev）。子集绿只证明本线自验通过；触达共用文件或发布/队尾审计跑全量（详见 cs-dev persona 变更纪律：`cordis.patch.yml`「变更纪律」）。
- 首份任务前先跑一次 `ob-real --plan`，念一遍复制 / 删除 / 保留清单再真跑。清场默认重摄取：`_meta/` 全删，`_source/`、`科目参数.md`、`已确认细目表.md` 保留；每轮从清场起步，无复用开关。
- **演练科目「模拟测试」**（`开卷资料/模拟测试/`）与真实科目同层，触发语只写科目名；材料不存在先 `node tools/sim-ob.mjs "$HOME/dsh-workspaces/开卷资料"`（`--raw` 另造原生取源布局）。**用途＝结构性改动（persona / 工具 / 回执 / 门禁）后、真实科目首跑之前先跑一次**——检测放最便宜的位置，别拿真实科目当冒烟。它只验流程与材料处理分支，不产真实手册；名字本身即信号（角色不对小规模生疑），**但绝不给期望行为或规模提示**（给了就变成按引导演戏）。
- 不解析细目表确认。无 `已确认细目表.md` 照常跑，driver verdict 带 `blueprintNote: 细目表未经人确认`，收工报告照抄（规格 7.1）。

### 1.1 运行记录的四层落点

| 层 | 写什么 | 落点 |
|---|---|---|
| 维护流程 | 队列事件、driver 阶段、我的决策 | `<队列目录>/debug.jsonl`（`--debug-dir` **只写这里**） |
| 生产调试 | 四角色调试事件 | `<科目>/_meta/运行记录/<轮次>/debug/`（入口默认「启用debug」，脚本建目录并写派单回执，格式见 `cs-debug-format`） |
| 过程产物 | 草稿、渲染中间件、临时文件 | `<科目>/_meta/运行记录/tmp/`，禁裸 `tmp/` |
| 交付证据 | 回执、成品、机检输出 | `<科目>/_meta/回执/`、科目根 `开卷手册-<时刻>/开卷手册.pdf` |

维护 JSONL 只记流程四问（这一步发生了吗 / 花了多久 / 判据取了什么值 / 为什么停）；内容层细节留 `_meta/回执/` 与 `_meta/运行记录/`，不写第二份内容库。

## 2. 每份任务（一个循环）

1. **跑**：`node tools/preset-driver.mjs ob-real --course <科目> --queue-id <queueId> --queue-item <n> --debug-dir <队列目录> [--route <provider/model>] [--single-sheet] --json`
   - `--debug-dir` 只记录维护流程；入口默认「启用debug」，协调 `ob-run.mjs start --debug` 让脚本建目录并写 OB 派单回执 `debug`；`--single-sheet` 透传给 `cs-ob-coord`，由 persona 判「一纸开卷」并设 length-mode。
   - 入口路由显式给（默认 `magpie/group/role-fast`，本轮重推理可换 `role-reason`），driver 建 B 后断言首个 `request/header`，不靠 profile 默认值。
   - driver 内部：清场（先复制旧成品与已确认细目表到基线并校验、再删）→ 起 B → 新鲜度前置 → 建 `cs-ob-coord` → prompt（首行科目目录；第二行按 `obPrompt`，含「启用debug」）→ 等整棵会话树连续 2 轮 idle → O5 对账。
   - **一轮定论**：一份任务只跑一轮；修完不回头重跑，要验证修复就再写一次科目名（新的一份任务）。
   - **B 跑期间 A 零动作（硬）**：后台派发→这一回合就结束。不 `job_output` 轮询、不读科目树 / `debug.jsonl` / 会话日志、不派探针、不改规则（B 热加载，一改判据作废）。唤醒点是 **driver 退出**，不是 B 空闲；醒来第一件事才是评估。用户中途问起时只读核对并记 `note`。
2. **对账**：`node tools/ob-run.mjs audit --subject <科目根>`（O5）。这是权威盘点，不猜文件：科目根由 driver verdict 给出，audit 自己发现成品 PDF、回执与门禁输出；driver 不手动拼文件名。退出码 0 = 对账通过；非 0 与机检红项合并进 P0/P1/P2，不能直接进评估。
3. **评**：emit D-obgrade → 派 `cs-ob-grade`（发消息仅一行回执路径）→ 收 R-obgrade。字段按现有 schema 对齐：`run` / `pdf` / `product_root` / `blueprint` / `confirmed_blueprint`（可选）/ `focus` / **新增 `receipt_out`**（回执输出路径）/ 可选 `baseline`（旧成品 PDF 路径，评估时对比用）/ 可选 `cases`（检索用例路径，检索命中维取证用）。`receipt_out` 必填（唯一的输出路径）；其余路径字段必须是绝对路径且盘上存在。生产线不读基线，只有评估员读 `baseline`。开放委派不可用时不代笔评估：记 `grade.dispatched` 与 `stop {reason:'grade-unavailable'}`，留路径续评。
4. **并**：R-obgrade.items + O5 红项 + 指标异常，合并去重分 P0/P1/P2，每条追因到角色 / 规则 / 工具。
5. **修**：按追因改规则（persona / skill / tool / docs / 门禁），按 §1 scope 口径跑 `bash tools/check.sh [--line ob]`，记 `fix.applied`（含 **scope**）。成品 `开卷手册.pdf` 不手改，质量问题改来源或过程规则后重装配、重渲染、重过机检。
6. **记**：`item.done` 字段固定 `n` / `subject` / `verdict`（只 `pass` 或 `fail`）/ `elapsedS` / `机检红项` / `note`；未确认细目表用独立 `blueprintNote`，不揉进 verdict。回执统一落 `<科目>/_meta/回执/`。

## 3. 停止判断

**停**（记 `stop` 事件＋原因）：问题本轮无法修复（需用户决策 / 外部信息 / 重启 A）；同一科目连续两轮仍红（含跨队列）；`input-required`；清场复制失败 / 磁盘不足（绝不先删）；检测到用户手动跑同一科目；`cs-ob-grade` 不可委派；队尾 `subagent_audit` 不可委派（记 `stop {reason:'audit-unavailable'}`，留 D-audit 路径续派，不代笔审计结论）。
**不停**：可修复的 HARD / P0——修完、`check.sh` 绿、记一笔就进下一科；P1 / P2 记账后继续。

停下后续法：**介入续跑**只补证据链，成品零字节改动，旧回执移 `_superseded/` 并附 README，重跑环节新出回执；**重跑**当新任务从清场起；**放弃**记原因与裁定，科目目录留可复查状态。

## 4. 队尾：审计与下洗（用户本轮明说「不派责任审计」则整节跳过并写明）

各门都收工后派一次，不逐门派：

1. **备 facts**：`emit D-audit`——`changed_files` 写本轮**全部**改动（跨门累积，非上限）、`known_risks`、`goal`。审计的价值在跨多次改动才看得见的时效性问题与互斥矛盾；只报最后一门＝白派。
2. **派**：`subagent_audit`（消息正文只一行回执路径）→ 收 `R-audit`（`node tools/handoff.mjs check R-audit <path>`）。
3. **整改**：按 `R-audit.items` 逐条追因、修根因不修样本；每条记「改了什么 / 证据 / 同款副本已 grep 齐」；`bash tools/check.sh` 全绿。审计的 P0/P1 处理完才算队尾收口，P2 记账后继续。删安全闸门仍需先问。
4. **记事件**：`audit.dispatched` / `audit.received`（receipt 路径 + items 计数，不抄描述）/ `downwash.applied`（改了什么 + test）。

## 5. 结束报告

固定五段：① 每科一行（基线槽 / 成品 / O5 退出码 / 单轮耗时 / R-obgrade 四维）；② 本轮附加要求与实际生效；③ 修了哪些规则（before→after + 证据）；④ 队尾审计结论（R-audit verdict + P0/P1/P2 数与整改结果，跳过时写「未派审计（用户本轮明说）」）；⑤ 协议改进点（`summary` 回放）。队尾可选写 `$HOME/dsh-workspaces/计科助手更新/_meta/handoff/selfdrive-ob-<queueId>.md`（现象 / 证据 / 复现 / 建议），并追加 `protocol.defect` 事件到 debug.jsonl；只记本轮没能修的。

## 6. 验收与边界

跑完 n=1 应逐项对照：基线路径、成品 PDF、O5 audit 退出码、R-obgrade 四维、R-audit verdict 与下洗整改结果、`check.sh` exit 0。等价即合格；不等价先修协议，不扩到 n>1。

不做：不重启 A；不碰浏览器线路；不把基线当输入（基线只搬不读，评估时才读）；不因「跑完了」宣布成功（收工只认盘上证据 + O5 退出码）；不解析细目表确认（只记 `blueprintNote`）；不逐门派审计（队尾只一次）。
