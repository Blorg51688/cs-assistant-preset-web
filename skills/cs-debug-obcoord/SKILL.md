---
name: cs-debug-obcoord
description: 计科助手开卷线协调层的调试采集规则。入口含「启用debug」（自驱动 driver 默认注入）时执行：用 `ob-run.mjs start --debug` 让脚本建目录并把 debug 写进派单回执，记录协调层独有的取源/派发/装配/复核/收口结果。格式见 cs-debug-format。未启用时忽略。
---

# 开卷线协调层调试

先读 `cs-debug-format`（格式/原则/运行目录见那里，本文件不重复）。

## 本层要做的
1. 开关：入口含「启用debug」（自驱动默认注入）→ `ob-run.mjs start` 带 `--debug`（脚本建 `<科目>/_meta/运行记录/<轮次>/debug/` 并把目录填进**每张派单回执的 `debug` 字段**）；协调从 `next` 的 `debug` 字段取该目录写 `运行日志.md`。driver `--debug-dir` 只写维护侧 `debug.jsonl`，不进 OB 回执。
2. 记本层事件（`obcoord` → `debug/obcoord.md`）：
   - `open`：只记回执/参数里没有的（本轮模式、篇幅、栏数、分区数）。
   - `ingest`：摄取退出码、单元数、图数；`unconvertible` 条数（>0 才记明细）。
   - `dispatch`：阶段 + 代理 id + 并发在跑数（不抄回执字段）。
   - `assemble`：收录条数、去重/裁剪数、真图行数/速描行数。
   - `render`：页数、PDF 字节。
   - `gate`：**只记 FAIL**（G0/G1/G3 退出码非 0 时记违规摘要）；全过写 `done` 一行。
   - `send`/`emit`：每次派发或回报按共享格式记（路径一行合规）。
   - `error`：脚本缺失、回执 FORCED、成品定稿失败。
3. 给用户的决策（手动模式）记一行 `report`：`ask=<决策名>; options=<n>`——**不抄问卷正文**。

失败安全：写盘失败记 `error` 后继续。
