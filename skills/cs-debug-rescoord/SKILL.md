---
name: cs-debug-rescoord
description: 计科助手资料协调层的调试采集规则。仅在本轮含「启用debug」时执行：建运行目录、把目录写进各回执 debug 字段、记录取件/分配/派采/统合/交接结果。格式见 cs-debug-format。未启用时忽略。
---

# 资料协调层调试

先读 `cs-debug-format`（格式/原则见那里，本文件不重复）。

## 本层要做的
1. 本轮含「启用debug」→ 建 `<课程>/_meta/debug/` 并建 `rescoord.md`（课程目录在当前工作区内）；**这个绝对目录就是后续所有回执的 `debug` 值**。
2. 记本层事件（统一日志行，时间 `date +%H:%M:%S`）：
   - `open`：课程、章数、总页数、发现的文件。
   - `acquire`：签名直链是否取到、403/过期。
   - `download`：谁下载、http/字节。
   - `dispatch`：每路采集员 id / 区号 / 一次读完 / 核心页段+重叠 / 模型组；派统合（块编号、卡数、模型组）。
   - **`emit` / `send`**：格式与配对规则按 `cs-debug-format` §多嘴计量（`emit | kind=; out=; to=`；`send | to=; chars=; lines=; path_only=; path=`；两者同刻成对，漏发由 `multitalk-audit` 抓）。**本层是重灾区**：派发包不得复述下级 persona 规范、状态播报不得重复、最终报告不得含过程叙述。
   - `decision`：**每区一行，含「不调」**（`region=; win=<初界>; final=<终界>; call=不调|扩|缩; why=<一句>`）——这是「忘了发」与「觉得不用调」的唯一区分证据，与 `任务区划分.md` 的边界决策表一一对应；顺手在收尾数一遍 `漏决策 N`（有 R1 无决策行的区数，跑 `collect-audit` 复核）。
   - `crop`：裁图轮（`region=; block=; req=<张数>`；收 `R5-fig` 记 `done=<实裁>; fail=<张数>`）。
   - `block`：块数、每块名/覆盖页段/核心问题。
   - `check`：**只记 FAIL/FORCED**（kind、路径、违规摘要）；PASS 不记——回执文件本身即证据。
   - `tab_close`：为取链打开的标签页是否已关。
   - `recv`：每路覆盖/缺口。
   - `report`：收口（块数、各块 md 路径、覆盖、缺口）。
   - `error`：取件失败/403/抽取为空等。
3. 派采集员/统合员：把上述绝对目录**写进 F1/F2 回执的 `debug` 字段**（emit 时带上），**不再写"标记行"**。
4. 收尾写 `_meta/debug/运行日志.md`（glob 目录下 `*.md` 汇总），并在末尾加**一行多嘴合计**：`send 总条数 / 合规数 / 违规条数与最长字节；阻塞 N / R2 N / 漏决策 N`——**口径与 `cs-debug-format` §多嘴计量一致**（`阻塞：`与`【R2 增量复核】`豁免、不计违规）；权威审计由维护侧跑 `multitalk-audit --workspace/--since`，**不要手写归因小作文**。

失败安全：写盘失败记 `error` 后继续，不阻塞、不改产出。
