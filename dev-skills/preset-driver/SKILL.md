---
name: preset-driver
description: 计科助手预设族「调试驱动」的操作法：用一条命令跑完「验新鲜度 → 起测试宿主 B → 跑真线路 → 机械判据出结论」，不重启你自己的会话、不动生产进程。当需要验证 bundle 改动是否真的生效、或要跑一轮作业线/资料线并拿机检结论时加载。
---

# preset-driver：把「改 → 重启 → 跑 → 判」变成一条命令

> 定位：**调试流程的执行器**，不是规则制定者。判据以 `tools/preset-driver.mjs` 头注释为唯一真相；本文只讲怎么用、怎么读结果、哪里会骗你。

## 0. 为什么需要它

改完 bundle 后，「改动是否生效」和「线路是否跑通」这两件事过去靠人手工做：重启 `dsh web`、盯着会话、翻产物、再一条条跑校验脚本。三个环节都会骗人：

- **看文件 ≠ 进程状态**：运行中的进程会**部分热重载**配置（增改约 3–6s 传播，**删除不传播**），所以磁盘对了进程可能还带着已删字节（ghost），反之亦然。
- **会话 idle ≠ 任务完成**：多层委派下根回合先结束，子代理还在跑。
- **产物形状不是固定契约**：运行目录、成品目录名由角色自选，按「上一轮长成的样子」写判据必然错位（见 `cs-lessons` L179）。

## 1. 七个子命令

```sh
cd <bundle>            # $DSH_PROFILE_DIR/node_modules/@local/dsh-cs-assistant-preset-web

node tools/preset-driver.mjs freshness          # 零模型调用：进程内声明 vs 磁盘逐字节
node tools/preset-driver.mjs run --workspace 计科助手更新 --preset cs-dev --prompt - < 任务.txt
node tools/preset-driver.mjs hw-file            # 作业线：sim-hw --file → cs-hw-parse → 机检
node tools/preset-driver.mjs hw-verify --dir <运行目录> [--dir …]    # 只复检，不重跑
node tools/preset-driver.mjs res-verify --dir <课程目录>             # 只复检，不重跑
node tools/preset-driver.mjs res-real --course <课程|路径> [--queue-id <队列戳>]   # 资料线真跑：清场→B→机检（自驱动用）
node tools/preset-driver.mjs boot [--keep]      # 只起一个 B，打印 PID/URL
```

通用选项：`--json`（机器可读 verdict）· `--wait <秒>`（新鲜度收敛窗口，默认 10）· `--budget <分钟>`（**默认不设**：收口靠会话树 idle 连中两轮，不靠墙钟；只有调试想封顶时才传）· `--dsh <bin>` · `--queue-id <队列戳>`（自驱动队列：清场保留本队列内先前各槽，只删队列起点之前的——同课重复跑的证据才留得住）。

退出码：**0 = pass / 1 = fail（或漂移）/ 2 = 用法错**。



## 2. 怎么读结果

| 输出 | 含义 |
|---|---|
| `freshness: PASS` | 进程内声明与磁盘逐字节一致（窗口内收敛） |
| `DRIFT — cs-dev(stale)` | 磁盘有、进程没有 → 先等窗口；仍不齐则重启该进程 |
| `DRIFT — cs-dev(ghost)` | 进程有、磁盘没有（删掉的字节还在跑）→ **只有重启能清** |
| `reason=idle` + `evidence PASS` | 收工靠的是盘上证据，不是 idle |
| `reason=input-required` | 会话停下来问人了；verdict 里 `pendingInput` 是问题原文 |
| `⚠ 会话停在人工问题` | 同上，需人工决定后重跑或续跑 |

## 3. 边界（它故意不做什么）

- **不重启你的会话**：driver 只起停它自己 spawn 的 B（`--port 0`，非扩展探测端口），不碰 3080。要让自己加载新 persona，仍需你自己重启 `dsh web`。
- **不做浏览器线路**：`delivery=网页`、网页来源枚举课件都要求那条已登录的浏览器；`/ext/bridge` 一次只服务一个连接，脚本一接就顶掉 Firefox 扩展。
- **不判「答得对不对」**：只跑形态与证据类判据（`hw-reconcile` / `product-lint` / `receipt-crosscheck` / `handoff check`）。资料线成品质量归 `subagent_resgrade` 人审。
- **不写生产文件**：唯一的磁盘副作用是 `sim-*` 造材料（带 `--keep` 并立即改名 `DRIVER-*`，避免与并行的 `sim-*` 运行互删）。

## 4. 常见坑

1. **省略 `agentPreset` 会静默测错角色**：`session.create` 不传 preset 会落到 `selectedDefault`（本 profile = `cs-dev`），退出码全正常。driver 强制显式传并断言返回值（R1）。
2. **`session.*` 的 wire 参数要包两层**：`payload:{args:{request:{…}}}`。少一层 → `gateway/arguments-invalid: missing "request"`。
3. **idle 后 `wait` 立即返回**：不加退避会紧密空转（实测刷了半小时日志）。
4. **并发跑 `sim-*` 会互删目录**：`sim-res`/`sim-hw` 默认清同名旧 `SIM-*`。driver 已用 `--keep` + `DRIVER-*` 改名隔离；手工跑请照做。
5. **`.facts.json` 不是回执**：它是写回执前的草稿，`handoff check` 会 FAIL。
6. **成品目录两种形制**：`复习资料/` 与 `复习资料-<stamp>/` 都合法。

## 5. 验收

- 纯函数判据（回执过滤 / 目录发现 / 成品识别 / 漂移方向）由 `tools/preset-driver.test.mjs` 覆盖，已进 `check.sh` 第 **12c** 步（变异验证过：改坏判据 → check.sh exit 1）。
- 改动 driver 后至少跑：`node tools/preset-driver.test.mjs` + `bash tools/check.sh`。
- 真跑验证按需：`freshness`（4s，零模型调用）→ `run`（约 10s）→ `hw-file`（数十秒到数十分钟，耗模型调用）→ `res-real`（2 讲 32 页演练单轮实测 15 / 27 / 72 分钟，随块数与统合回合波动；`--json` 全程静默，结束才出 verdict）。
- **长跑期间不监测**：纪律只在 `self-drive-res` §2（谁跑谁守）；这里只记一句——进度由 driver 写进 `--debug-dir`，跑完 `summary` 回放。
