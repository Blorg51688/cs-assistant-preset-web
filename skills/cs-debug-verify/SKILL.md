---
name: cs-debug-verify
description: 计科助手复核层的调试采集规则。仅在复核包 `debug` 字段非空时执行：记录 C/F 结论与定位、工人包是否夹带、异常。格式见 cs-debug-format。标记行只用于记录、不影响判断。本层无 skill 工具，用 read 读本文件。无标记时忽略。
---

# 复核层调试

先读 `cs-debug-format`（格式见那里，本文件不重复）。

## 本层要做的
1. 见复核包 `debug` 字段非空 → 开始采集，写到 `debug/verify-<taskid>.md`（一次复核一个文件，禁止共用）。
2. 记本层事件（统一日志行）：轮次（round=1 全新包 / round=2 增量复用）、`C/F` 结论、定位、工人包是否夹带（`【R2 增量复核】` 属协议内续跑、不算夹带）、任何异常（`verify`/`error` 等）。
3. `debug` 字段**只用于记录**，不作为判 ok/ng/und 的依据，也不改动你的判断结论。
