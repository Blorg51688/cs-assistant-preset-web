# 调试自动化 driver 转正设计

> 2026-11-24 · 依据：`docs/research/开发调试自动化-可行化研究.md` §5.1（S0–S3 已验证）+ 原型 `.scratch/proto-freshness-gate/`（13 条钉死事实）。
> 状态：**设计稿，未实施**。实施前的两个拍板项见 §7。

## 1. 目标与非目标

**目标**：把「改 bundle → 重启 B → 跑真线路 → 机检给结论」固化成一条可重复命令；产物是**退出码 + verdict JSON**，失败轮能点名具体判据，而不是「看起来跑完了」。

**非目标**（刻意不纳入）：
- 不替用户填答、不跑浏览器线路（`delivery=网页`、网页来源枚举课件）——受「一条 bridge 一个连接」限制；
- 不重启 A（3080）——token 每进程随机 + stdout 归属，跨 A 重启的 driver 必须在其进程树外；
- 不新增门禁字串、不改任何生产 persona。

## 2. 形态（已验证组合）

| 组件 | 选择 | 依据 |
|---|---|---|
| driver 位置 | A 进程树之外（用户 shell / 后台 job），持有 B 的 PID 与 stdout | S0；C12 第 12 行 |
| 测试宿主 B | 同 DSH_HOME（**已定**），`--profile web --port 0 --no-open` | 用户 2026-11-24 决定；S0 实测 3–4.5s 出 URL |
| 驱动通道 | `/connect?token=` 换 v2 cookie + **Connection RPC 信封**（`payload:{args}`，`session.*` 再包 `request`） | S0/S2 实测；不用 `/ext/bridge`（抢扩展连接） |
| 新鲜度 | 每轮跑 `agentPresets/read` vs 磁盘**同 loader 方言** dump；默认 `--wait 10s` 收敛窗口；仍不齐则按方向处置（`ghost`＝只能重启；`stale`＝等待/重启） | S1 三轮连跑 exit 0；P0 实测：增改可 3–6s 热重载、删除不传播 |
| 收工 | **盘上证据 + 既有工具退出码**；`wait` 只做辅助（idle 后退避 ≥45s） | S3 教训 11–13 |

## 3. 模块与子命令

落点：`tools/preset-driver.mjs`（CLI）+ `tools/lib/remote-client.mjs`（boot/认证/RPC，S0+S2 已验证逻辑）。

```
freshness --preset cs-dev[,cs-res-coord,cs-hw-parse] [--json]
   每个预设：live（进程内 dump）vs disk（同方言 dump）→ 逐预设 equal/≠；exit 0/1。无模型调用。
run --workspace <workspaceId|path> --preset <id> --prompt <file|-> [--budget 40m] [--json]
   建会话（显式 preset + 断言返回值）→ prompt → wait 循环（idle 后退避）→ 返回到站原因与 records。
hw-file [--questions 2] [--json]
   sim-hw --file 造材料 → cs-hw-parse 会话 → 等盘上证据（T0 后新目录全扫描）→
   逐目录 hw-reconcile + 逐作业 handoff check HW-report → verdict。
res-local [--lectures 3] [--json]
   sim-res 造材料 → cs-res-coord 会话 → collect-audit + receipt-crosscheck + product-lint（HARD=0）。
```

**verdict JSON 契约**（所有子命令一致）：

```json
{ "at": "...", "stage": "hw-file", "preset": "cs-hw-parse", "sessionId": "...",
  "bundleHash": "...", "fresh": true,
  "runDirs": ["..."],
  "checks": [{ "cmd": "hw-reconcile", "target": "...", "exit": 0, "detail": "HARD 0 / WARN 1" }],
  "verdict": "pass" }
```

## 4. 必须固化的判据（逐条对应 13 条事实）

1. `session.create` **显式传 `agentPreset` 并断言返回值**（省略会静默落到 selectedDefault＝cs-dev）。
2. **不假设运行目录**：只按「T0 后新出现的目录」扫描，按作业名聚合；一 prompt 可能产 N 个目录，逐目录跑判据。
3. **idle ≠ 收工**：idle 后加 ≥45s 退避再查盘；收工信号取盘上证据（回执/成品），reason 只作辅助。
4. **退出走 finally + exitCode**，绝不在清场前 `process.exit`（会跳过 finally → 进程泄漏，S1 实测）。
5. **freshness 前置门禁**：每轮开跑前先验 B 加载字节 == 磁盘（`--wait` 收敛窗口内重试）；仍不齐则按方向：`ghost`（进程有、磁盘无）只有重启能清；`stale`（磁盘有、进程无）先等窗口再重启。**不得**把两种漂移混成一个 `fail`。
6. 收尾：SIGTERM → 等退出 ≤10s → SIGKILL 兜底；结束后 `pgrep` 校验无残留。
7. 磁盘探针（S1 自检用）必须落在**解析树内**（persona block scalar 同缩进），顶层注释对 dump 不可见。

## 5. 阶段与验收

| 阶段 | 内容 | 验收（机检） | 估 |
|---|---|---|---|
| **P0** | remote-client + `freshness` | 干净盘 exit 0；改一行 → exit 1 且点名预设；恢复 → 0；无残留进程；零模型调用 | ✅ 2026-11-24 完成（12 预设 3.7s；`stale`/`ghost` 方向判定已验；`--wait` 收敛已验证） |
| **P1** | `run` 通用会话（S2 复现） | 28s 量级到站；会话落指定 workspace；`session-tools-audit` PASS；verdict JSON 结构齐 | 0.5d |
| **P2** | `hw-file`（S3 复现）+ `hw-verify`（既有产物复检） | X/Y 两目录各自 `hw-reconcile` HARD 0；`handoff check HW-report` PASS ×2；verdict 列出全部判据 | ✅ 2026-11-24 完成（端到端 PASS：1 运行目录 HARD 0/WARN 0、X/Y 报告 PASS×2；`hw-verify` 对既有产物 PASS） |
| **P3** | `res-local` + `res-verify`（既有产物复检） | `collect-audit` 0 + `receipt-crosscheck` 0 + `product-lint` HARD 0；成品 md 结构齐 | ✅ 2026-11-24 产物侧验证通过（`res-verify`：三轴全过 / 回执五轴 0 违规 / product-lint 3 文件 HARD 0 WARN 0）；`res-local` 全自动收工判据待下轮（见 §5.3 教训 4） |
| **P4** | 集成 | check.sh 纳入纯函数单测；gate-survival 锚住该步；dev-skill `preset-driver` 与 cs-lessons L179 同步；cs-dev persona 触发区接入 | ✅ 2026-11-24 完成（12c 步进 check.sh；gate 314 条判据；变异验证：删步→MISSING、改坏判据→exit 1） |

合计 ≈3 天 + 集成。**P0–P4 已全部完成（2026-11-24）**。

### 5.4 P4 的落点

| 落点 | 内容 |
|---|---|
| `tools/check.sh` 第 **12c** 步 | `node tools/preset-driver.test.mjs`（纯函数、临时目录、不起 dsh 进程） |
| `tools/gate-survival.sh` | 4 条锚：`preset-driver.test.mjs` / `调试驱动判据`（check.sh 侧）、`递归找到 HW-report` / `漂移方向：stale` / `复习资料-<stamp>`（测试侧）、`DRIVER-*`（dev-skill 侧） |
| `dev-skills/preset-driver/SKILL.md` | 操作法：六子命令、怎么读 verdict、边界、6 条常见坑、验收 |
| `skills/cs-lessons/SKILL.md` **L179** | 事故原文：收工判据四次写错（只看已完成目录 / 只扫顶层 / `.facts.json` 当回执 / 成品名写死） |
| `cordis.patch.yml` cs-dev persona | 触发区加一条「验证改动生效 / 跑一轮线路拿机检结论 → `preset-driver`」；仓库地图补 `preset-driver`（+168 字节） |

**双向验证**：删掉 12c → `gate-survival` 报 `MISSING`（2 条）；把 `.facts.json` 判据改坏 → `check.sh` exit 1 且点名 `报告文件过滤器`。

### 5.2 P2 实测钉死的三条收工判据（驱动侧教训）

**P2 后的实现现状（2026-11-25 更新：`res-local` 已在下洗中删除，能力并入 `res-real`）**：`freshness` / `run` / `hw-file` / `hw-verify` / `res-local` / `boot` 六个子命令已落地（`tools/preset-driver.mjs` + `tools/lib/remote-client.mjs`）。预设清单**不硬编码**：`freshness` 从磁盘实时枚举 `cs-*`（本轮实测 13 个，含新增的 `cs-hw-grade`），新增预设自动纳入。

1. **收敛判据必须覆盖「所有」T0 后出现的运行目录，包括未完成的**。只看已具备证据的目录会误判收工——实测一轮里 Y 已完成、X 仍在跑，driver 按「已完成目录静默」判停，把 X 的协调层杀了。正确：所有目录都齐（report+交付）且**全体**静默（≥60s）才停。
2. **运行目录的位置与层级不可预知**：`_run/<stamp>-X`、`SIM-*/`、`SIM-*/X/` 三种都出现过；必须递归找 `回执/HW-report*.json`，不能假设层级或目录名。
3. **中间产物不是回执**：`HW-report-<work>.facts.json` 是写回执前的草稿，`handoff check` 会 FAIL；过滤须 `HW-report*.json` 且排除 `.facts.`。

4. **成品目录名不是单一形制**：实测演练课程产出 `复习资料/`（无时间戳后缀），而文档/历史约定是 `复习资料-YYYYMMDD-HHMM/`。判据必须两者都认（`复习资料` 或 `复习资料-*`），否则永远等不到成品。
5. **并发碰撞会毁掉整轮材料**：另一会话跑 `sim-res`（默认清旧 `SIM-*-资料演练`）会把我们正在用的课程目录删掉 → 会话报「环境被换掉」并 `ask_user_question`。驱动侧对策：`sim-*` 一律带 `--keep`，生成后立刻把目录改名到 `DRIVER-*`（`sim-*` 的清理只匹配 `SIM-*`），从此互不干扰。
6. **`input-required` 要把问题正文带进结论**：`session/state` 的 `pendingInput` 里有人工问题的原文；只报 `reason=input-required` 等于让人去翻日志。

另有一条**线路侧**的真实发现（不是驱动 bug）：17:11 那轮产出了 `HW-report status=部分`，原因是 HARD **C8 复核结论过期**——题 1 的答案文件在复核后被改过（sha 变化）。驱动的职责是如实点名该判据（已做到），该缺陷本身属作业线质量问题，应另行修（复核后不得再改答案文件）。

## 6. 风险与缓解

| 风险 | 缓解 |
|---|---|
| **storage 竞争**（同 home 双 host 写 `storages`，违反单写者假设） | B 短命、单轮串行、不并发；P0 起每轮记录 B 生命期；后续验证 `--patch` 分家 storages 的可行性 |
| **孤儿会话**：B 被 SIGTERM 时在跑的子代理树随进程消失，会话留账本（S3 实测） | verdict 记录根 sessionId + 子会话 id，供人工查；不自动重放 |
| **LLM 非确定性** | 判据只认形态/证据（reconcile/product-lint/回执），不判「答得对不对」；资料线成品质量归 `subagent_resgrade` 人审 |
| **B 写真实工作区** | 作业线只用 `sim-hw` 的 `_run/SIM-*`，资料线只用 `sim-res` 临时课程；不指向真实课程/作业目录 |
| **闸门自我弱化** | driver 不新增判据字串；P4 前不碰 check.sh；门禁完整性锚属另一议题（研究 §C14） |

## 7. 开工前需要拍板的两件事

1. **是否现在开建 P0**（`remote-client` + `freshness`）？推荐：是。0.5 天、零模型调用、可立即替代「手工重启 + 手工比对」。
2. **P4 是否把 driver 单测纳入 check.sh**？推荐：P0–P3 完成、单测稳定后再谈——它动的是门禁，按纪律先批后改。

## 8. 与既有约束的关系

- 「谁来改提示词」四约束不变：driver 只读 `/api`、只建会话，不编辑 bundle；独立审计仍在重启前、旧预设下跑（子代理从进程内注册表组合，源码保证）。
- 自指风险新增面：driver 自身代码若被同一轮改动，「编辑者不判 done」同样适用——P4 的验收判据要由外部（用户/审计）确认，不能由 driver 自己出。
