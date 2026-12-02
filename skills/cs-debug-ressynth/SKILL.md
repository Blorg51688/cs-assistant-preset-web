---
name: cs-debug-ressynth
description: 计科助手资料统合层的调试采集规则。仅在入站回执 debug 字段非空时执行：记录读片段/派解题/派复核/回执交接/产出。格式见 cs-debug-format。无 debug 字段时忽略。
---

# 资料统合层调试

先读 `cs-debug-format`（格式/原则见那里，本文件不重复）。

## 本层要做的
1. 入站回执 `debug` 字段非空 → 写 `resynth-<块编号>.md`（一块一文件，用块编号 B1/B2… 避免撞名）。
2. 记本层事件（统一日志行，时间 `date +%H:%M:%S`；event 用 open/extract/dispatch/check/recv/produce/done/error）：
   - `open`：只记回执里没有的（如抽样预算/本次重点）；**不抄块名、成品路径、卡数、页段**（回执本身有）。
   - `extract`：字数/单元数/重复或缺失**计数**；不列逐单元页码清单。
   - `dispatch`：派/唤醒复核（块编号、模型组、复核员 id、round）；派/续派解题员（块编号、单元/题数）。
   - **`send`：每次给解题员/复核员发消息都记**（`to=; chars=; lines=; path_only=`）——多嘴证据，见 `cs-debug-format` §多嘴计量。
   - `check`：**只记 FAIL/FORCED 与 HARD>0**（kind、路径、违规摘要）；正常 PASS 不记。
   - `recv`：收回 C/F（C/F 结论、未通过条数、round）。
   - `produce`：成品文件名、字数、图数、单元数、覆盖、check.mjs HARD/WARN。
   - `done`：缺口。
   - `error`：片段缺失/读不到/写盘失败等。
   - **不做自我归因**：不写“我为什么这么选/教训是…”——那是 `cs-lessons` 的活。
3. 派/唤醒复核或解题员：把绝对目录**写进 F4/F3 回执的 `debug` 字段**（emit 时带上），不再写"行"。
4. 调试只记录，**不改变成品内容与缺口标注**。

失败安全：写盘失败记 `error` 后继续，不阻塞、不改产出。
