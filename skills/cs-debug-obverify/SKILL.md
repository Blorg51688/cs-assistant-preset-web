---
name: cs-debug-obverify
description: 计科助手开卷线复核层的调试采集规则。仅在 OB-verify 回执 debug 字段非空时执行：只记录复核层独有的覆盖预算、repair-discard-false-positive 结论、未核项与回传结果。格式见 cs-debug-format。无 debug 字段时忽略。
---

# 开卷线复核层调试

先读 `cs-debug-format`（格式/原则见那里，本文件不重复）。

## 本层要做的
1. 入站 OB-verify 回执 `debug` 非空 → 写 `<debug>/obverify-<轮>.md`（`<debug>` 即回执给出的绝对路径；单实例单轮，轮次 r1）。
2. 记本层事件（`obverify`）：
   - `open`：**只记回执里没有的**（普通条目抽样预算：处数 / 覆盖分区数 / 时间预算）。
   - `verify`：答案核验数（应为全部成品级答案数）、普通条目核验处数、重复/矛盾点名数、未核项数。
   - `check`：**只记 FAIL/FORCED**。
   - `send`/`emit`：按共享格式（路径一行合规）。
   - `done`：status（completed/incomplete）、repair 数 / discard 数 / false-positive（脚本嫌疑做实不成立）数 / unchecked 数。
   - `error`：读不到草稿/源、写盘失败。
3. 调试只记录，**不改 C/F 结论与点名清单**。

失败安全：写盘失败记 `error` 后继续。
