---
name: cs-debug-coord
description: 计科助手协调层的调试采集规则。仅在作业包 `debug` 字段非空时执行：记录分组/派工/收答/填入结果，并把 `debug` 字段照抄给工人。格式见 cs-debug-format。无标记时忽略。
---

# 协调层调试

先读 `cs-debug-format`（格式见那里，本文件不重复）。

## 本层要做的
1. 见作业包 `debug` 字段非空 → 开始采集，写到 `debug/coord-<作业id>.md`（一份作业一个文件，禁止多人共用）。
2. 记本层事件（统一日志行）：
   - `dispatch`：分组数、每组题号、工人 id、模型组。
   - `recv`：每份 `HW-answer` 的 `status`/`vf`/`answers[].vc` 与 `HW-verdict` 的 `c` 各记一行（只记结论，不抄答案正文）。
   - `fill`：作答框数。
   - `save`：`WRITTEN` 的 `status`/`db`，`SAVED` 的 `ok`/`stale`。
   - `report`：本作业状态；异常记 `error`。
3. 派工人时，把 `debug` 字段**照抄进每个题面包**（值一字不改）。
