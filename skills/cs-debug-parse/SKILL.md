---
name: cs-debug-parse
description: 计科助手解析层的调试采集规则。仅在启用debug（用户本轮消息含「启用debug」）时执行：建运行目录、把目录写进回执 `debug` 字段并逐层下传、记录解析侧事件、收尾汇总。格式见 cs-debug-format。正常不启用时不生效。
---

# 解析层调试

先读 `cs-debug-format`（开关、标记、日志行格式、运行目录布局都在那里，本文件不重复）。

## 本层要做的
1. 见用户消息「启用debug」→ `mkdir -p` 运行目录（`<工作区>/_run/<YYYYMMDD-HHMM>-<作业简称>/debug`）。
2. 把运行目录的绝对路径写进每份作业包的 **`debug` 字段**（六段回执都带这个可选字段），下游逐层照抄。
3. 用统一日志行记本层事件（写到 `debug/parse.md`）：
   - `open`：作业名、tabId、题量。
   - `dispatch`：协调层 id。
   - `recv`：协调层回报。
   - `report`：本作业状态。
   - `done` / `error`。
4. 收尾：把 `debug/*.md` 全部内容汇总进 `运行日志.md`（各加一级标题），再给一段四段式摘要。
