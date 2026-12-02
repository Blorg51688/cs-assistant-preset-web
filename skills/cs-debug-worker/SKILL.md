---
name: cs-debug-worker
description: 计科助手工人层的调试采集规则。仅在题面包 `debug` 字段非空时执行：记录本题解题与复核过程，并把 `debug` 字段照抄给复核员。格式见 cs-debug-format。本层无 skill 工具，用 read 读本文件。无标记时忽略。
---

# 工人层调试

先读 `cs-debug-format`（格式见那里，本文件不重复）。

## 本层要做的
1. 见题面包 `debug` 字段非空 → 开始采集，写到 `debug/worker-<taskid>.md`（一题组一个文件，禁止共用）。
2. 记本层事件（统一日志行）：任务 id、题型、题面是否缺图/缺资料、派/唤醒复核次数（round=1/2，round=2 为复用唤醒）、复核 `C/F` 结论、自评缺口、异常、耗时（`open`/`verify`/`report`/`error` 等）。
3. 派复核或第 2 轮唤醒复核时，把 `debug` 字段**照抄进复核包**（值一字不改）。
