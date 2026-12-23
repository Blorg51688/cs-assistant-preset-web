---
name: preset-driver
description: 计科助手预设族「调试驱动」的操作法：用一条命令跑完「验新鲜度 → 起测试宿主 B → 跑真线路 → 机械判据出结论」，不重启你自己的会话、不动生产进程。当需要验证 bundle 改动是否真的生效、或要跑一轮作业线/资料线/开卷线并拿机检结论时加载。
---

# preset-driver：把「改 → 重启 → 跑 → 判」变成一条命令

> 定位：**调试流程的执行器**，不是规则制定者。判据以 `tools/preset-driver.mjs` 头注释为唯一真相；本文只讲怎么用、怎么读结果、哪里会骗你。

## 0. 为什么需要它

看文件 ≠ 进程状态（热重载有窗口，删除不传播）；会话 idle ≠ 整棵会话树完成；产物形态由角色自选，判据不能靠上一轮路径。driver 把这些换成新鲜度、整树 idle 和盘上证据。

## 1. 命令

```sh
cd <bundle>            # $DSH_PROFILE_DIR/node_modules/@local/dsh-cs-assistant-preset-web

node tools/preset-driver.mjs freshness          # 零模型调用：进程内声明 vs 磁盘逐字节
node tools/preset-driver.mjs run --workspace 计科助手更新 --preset cs-dev --prompt - < 任务.txt
node tools/preset-driver.mjs hw-file
node tools/preset-driver.mjs hw-verify --dir <运行目录> [--dir …]    # 只复检，不重跑
node tools/preset-driver.mjs res-verify --dir <课程目录>             # 只复检，不重跑
node tools/preset-driver.mjs res-real --course <课程|路径> [--queue-id <id>] [--queue-item <n>] [--keep-parts] [--plan] [--route <provider/model>] [--debug-dir <dir>] [--json]
node tools/preset-driver.mjs ob-real  --course <科目> [--queue-id <id>] [--queue-item <n>] [--plan] [--route <provider/model>] [--debug-dir <dir>] [--single-sheet] [--json]
node tools/preset-driver.mjs boot [--keep]      # 只起一个 B，打印 PID/URL
```

- 入口路由只给 `run` / `hw-file` / `res-real` / `ob-real` 传 `--route <provider/model>`（默认 `magpie/group/role-fast`）：driver 用 `--patch` 只覆盖这个 B，建会话后断言首个 `request/header`，不符即 fail。2026-12-16 落回用户手动 `gpt-6-2-sol` 导致两线 502 空转，不再依赖 profile 默认值。
- 通用选项：`--json` · `--wait <秒>`（新鲜度窗口，默认 10）· `--budget <分钟>`（默认不设，靠整树 idle 连中两轮）· `--dsh <bin>` · `--queue-id <戳>`（队列内保留同课各槽，只删起点之前的）。
- 开卷线选项：`--debug-dir <dir>` **只写维护层** `<dir>/debug.jsonl`，不进 OB 回执；入口默认含「启用debug」（与资料线同），协调用 `ob-run.mjs start --debug` 让脚本建目录并写 OB 派单回执 `debug`。`--single-sheet` **透传**给 `cs-ob-coord`（由 persona 判「一纸开卷」并给装配/机检传 length-mode），driver 不改判据、不替它选模式。
- 开卷机检由 `ob-run.mjs` 执行：`node tools/ob-run.mjs audit --subject <科目根>`；driver 不猜成品/回执文件，退出码即结论。
- 退出码：**0 = pass / 1 = fail（或漂移）/ 2 = 用法错**。

## 2. 怎么读结果

| 输出 | 含义 |
|---|---|
| `freshness: PASS` | 进程内声明与磁盘逐字节一致（窗口内收敛） |
| `DRIFT — cs-dev(stale)` | 磁盘有、进程没有 → 先等窗口；仍不齐则重启该进程 |
| `DRIFT — cs-dev(ghost)` | 进程有、磁盘没有（删掉的字节还在跑）→ **只有重启能清** |
| `reason=idle` + `evidence PASS` | 收工靠盘上证据，不是 idle |
| `reason=input-required` | 会话停下来问人了；verdict 里 `pendingInput` 是问题原文 |
| `⚠ 会话停在人工问题` | 同上，需人工决定后重跑或续跑 |

## 3. 边界（它故意不做什么）

- **不重启你的会话**：driver 只起停自己 spawn 的 B（`--port 0`），不碰 3080。要让自己加载新 persona，仍需你自己重启 `dsh web`。
- **不做浏览器线路**：`delivery=网页`、网页来源枚举课件都要求那条已登录的浏览器；`/ext/bridge` 一次只服务一个连接。
- **不判「答得对不对」**：只跑形态与证据类判据（`hw-reconcile` / `product-lint` / `receipt-crosscheck` / `handoff check` / `ob-run audit`）。资料线成品质量归 `subagent_resgrade` 人审，开卷线归 `cs-ob-grade`。
- **不写生产文件**：唯一的磁盘副作用是 `sim-*` 造材料（带 `--keep` 并立即改名 `DRIVER-*`，避免与并行运行互删）。

## 4. 常见坑

1. 省略 `agentPreset` 会静默测错角色：driver 强制显式传并断言返回值。
2. `session.*` 的 wire 参数要包两层：`payload:{args:{request:{…}}}`。
3. idle 后 `wait` 立即返回；不加退避会紧密空转。
4. 并发跑 `sim-*` 会互删目录；driver 已用 `--keep` + `DRIVER-*` 改名隔离。
5. `.facts.json` 不是回执，`handoff check` 会 FAIL。
6. 资料线成品目录 `复习资料/` 与 `复习资料-<stamp>/` 都合法；开卷线成品只认科目根下 `开卷手册-<时刻>/开卷手册.pdf`。
7. 把 `--debug-dir` 当生产 debug 用会让维护 JSONL 混进 OB 回执——两层必须用不同开关。

## 5. 验收

- 纯函数判据由 `tools/preset-driver.test.mjs` 覆盖，进 `check.sh` 第 **12c** 步。
- 改 driver 后至少跑：`node tools/preset-driver.test.mjs` + `bash tools/check.sh`。
- 真跑按需：`freshness`（4s，零模型）→ `run`（约 10s）→ `hw-file`（耗模型）→ `res-real` / `ob-real`（数十分钟，`--json` 结束才出 verdict）。长跑期间不监测：进度由 `--debug-dir` 的 `debug.jsonl` 回放，收工唤醒后才做评估。
