---
name: cs-debug-resverify
description: 计科助手资料复核层的调试采集规则。仅在入站回执 debug 字段非空时执行：记录复核覆盖/结论/回传结果。格式见 cs-debug-format。无 debug 字段时忽略。
---

# 资料复核层调试

先读 `cs-debug-format`（格式/原则见那里，本文件不重复）。

## 本层要做的
1. 入站回执 `debug` 字段非空 → 写 `resverify-<块编号>-r<轮>.md`（**每块每轮一个文件**，块编号 B1… + 轮次 r1/r2）。
2. 记本层事件（统一日志行，时间 `date +%H:%M:%S`；event 用 open/extract/verify/check/done/error）：
   - `open`：**只记回执里没有的**（本轮抽样预算：抽几处/哪几单元、时间预算）；不抄块名、成品路径、卡数、页段。
   - `extract`：抽样处数与命中结果（**不列逐页页码清单**）。
   - `verify`：轮次、C/F 结论（C=ok/ng F=ok/ng）、未通过项定位与依据。
   - `check`：**只记 FAIL/FORCED**；PASS 不记。
   - **`send`：回报统合时也记一条**（`to=; chars=; lines=; path_only=`）——只发回执路径即为合规。
   - `done`：PASS/FAIL、C/F 汇总。
   - `error`：读不到成品/源/写盘失败等。
3. 调试只记录，**不改变 C/F 结论**。

失败安全：写盘失败记 `error` 后继续。
