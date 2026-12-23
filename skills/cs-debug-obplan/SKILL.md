---
name: cs-debug-obplan
description: 计科助手开卷线规划层的调试采集规则。仅在 OB-plan 回执 debug 字段非空时执行：只记录规划层独有的读源范围、主题与分区取舍、回传结果。格式见 cs-debug-format。无 debug 字段时忽略。
---

# 开卷线规划层调试

先读 `cs-debug-format`（格式/原则见那里，本文件不重复）。

## 本层要做的
1. 入站 OB-plan 回执 `debug` 非空 → 写 `<debug>/obplan-<轮>.md`（`<debug>` 即回执给出的绝对路径；轮次 r1；收到 reviewed_blueprint 重派写 `-r1`，不覆盖首轮）。
2. 记本层事件（`obplan`）：
   - `open`：**只记回执里没有的**（题材数、分区数、篇幅模式预估）；不抄笔记全文、不列源文件名清单。
   - `extract`：读了几份信号材料（笔记/提纲/摘要）与页数区间，**不列逐页**。
   - `verify`：细目表自检结果（P1 覆盖数、主题互斥冲突数）。
   - `check`：**只记 FAIL/FORCED**。
   - `send`/`emit`：按共享格式（路径一行合规）。
   - `done`：主题数 / 分区数 / 缺口数。
   - `error`：读不到笔记/摘要、写盘失败。
3. 调试只记录，不改细目表内容与分级。

失败安全：写盘失败记 `error` 后继续。
