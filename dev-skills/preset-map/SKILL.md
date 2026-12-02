---
name: preset-map
description: 生成「计科助手 Web 版」预设族的结构图，用 archify 渲染成两份可交互、可导出的单文件 HTML：`-rich`（architecture，展示并行与多种情况副本）与 `-simple`（workflow，简洁节点间数据传输）。当用户要「画结构图 / 看预设怎么跑 / 展示预设结构」时使用。产物是结构快照，不是变更日志。
---

# preset-map · 两版结构图

## 规范边界
本技能只写「怎么把这两张图画好」，**不写业务语义**（谁派给谁、是否复用、经历几轮、有哪些情况）——每次读 `cordis.patch.yml`、persona、`filters/tool-filter.mjs`、`skills/` 自行判断。`tools/preset-map.mjs` 只是脚手架（facts + 渲染 + 注入），**不内置布局答案**。**本技能绝不写死任何项目内容**（角色、线路、委派、数据包名、并行数量都不写），一律靠 agent 读工程实时得出。

## 硬性默认（两版都适用）
- `visual_preset: "editorial"`（编辑风格，**默认**；用户点名才换）。
- **不要设 `animation`**（保持静态：打开不自动播放，鼠标悬停才出流光）。
- `quality_profile: "standard"`。
- 产物必须落到 **`<工作区>/human-docs/`**：`preset-map-rich.html`、`preset-map-simple.html`（从 bundle 根运行则写 `../human-docs/…`）。

## 两版分工
| 版 | 产物 | 画法 |
|---|---|---|
| `rich` | `human-docs/preset-map-rich.html` | architecture。左→右=代理深度、上→下=派出顺序、双向数据流。**能并行处至少拆出两个**；**用这些并行副本演示多种不同情况的预案**。 |
| `simple` | `human-docs/preset-map-simple.html` | workflow。每条线路单节点、左→右=深度，**只画委派关系：每条委派上级→下级连一条线**；不画数据传输/回流、不画并行（自动排线画数据流会绕远）。 |

## 第一步：读事实，建「深度树」
1. 跑 `node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/preset-map.mjs facts`，拿到每个预设的 `order / delegation(tool→preset) / tools / browser / skills`。
2. 用 `delegation` 建树：**根列 = 0，子 = 父列 + 1**；**同一个父派出的多个子 = 同一列**，按派出顺序从上到下排；**边只连「父→子」，并列兄弟之间不连**。
   - **深度只由「委派链长度」决定，与「数据流向」无关**：同父派出的子即使彼此有数据依赖（如 A 产出的片段给 B 用），也仍在**同一列**——用 y 位置或一条依赖连线表达，**不要因此把 B 放到更深一列**。
   - 例：父 P 派出子 A、B ⇒ A 与 B 同列（都 col = P+1）；某子再派出孙 ⇒ 孙再深一列。角色名/数量一律从工程读，本技能不写死。
3. 这张树就是两版的骨架：`col` = 深度（x 轴），同列多节点 = y 轴上下排（派出顺序）。

## 第二步：写 candidate（读 archify 技能拿 schema/示例）
- **rich（architecture）**：用 grid —— `layout:{mode:'grid',cols,cellW,cellH,gapX,gapY}`，`components` 给 `row`/`col`：`col`=深度、`row`=派出顺序（上早下晚）；同列放多个 `row` = 并行副本。要点：
  - **显式 `size:[~188,84]`**（默认 112px 装不下 sublabel，报 `layout/constraint`）。
  - **每条线路占独立纵向行带**（如作业线 r0–3、资料线 r4–9、开发线 r10–11），`boundaries` 按线路 `wraps`，**带间不得交错**。
  - **统合/派工副本的子代紧挨父副本**（同一父的第 n 个副本的下级放在相邻 row），别让子代跑到别的父旁边。
  - **能并行的每个角色都要 ≥2 副本**（入口层、协调层也算并行——不同作业/不同策略），副本用中性标签（组①/组②），并让不同副本演示不同情况。
  - `connections` 路由规则（实测定案）：
    - **同排的派发/回流对**（from 与 to 同 row）：`route:"straight"`——**必须写**，不写会自动端口展开到顶边、沿 region 顶走（`container-border-run`）。
    - **跨排边**：`fromSide/toSide`（派发 right→left、回流 left→right）+ `via` 两点折线，通道 x 每条边唯一；`via` 的 y 必须精确等于端口 y（行顶+高/2），且**同列多条下行竖线错开 x**（别共用一条竖通道）。
    - 派发+回流在同一对节点间的走廊重合视为「双向边」可接受（一实一虚、箭头相反）；**不同关系**之间的重合要消。
    - label 压组件时：`labelAt` 只认**落在路径上的点**（路径外的点会被忽略或把路由拉歪）；竖线上的 label 挪不开就**把整条通道平移**。
- **simple（workflow）**：`lanes`=线路，`nodes` 的 `lane`=线路、`col`=深度；`edges` **只画委派边（每条 delegation 一条，无 label）**。同列多节点用 `yOffset` 分开；长回边会被图例区拒（`legend-clearance`），别画、写进卡片。

## 双向（两版都要完整）
每条派发都要有对应回流，别只画一半（回执、状态、结果/结论等，**具体有哪些读工程决定，本技能不写死**）。rich 尤其要能看到「下去的是任务、回来的是结果/结论」。

## 连线必须「有名字、有身份」（不许裸线）
- **rich 每条边都要有 `label`**（数据包/结论名，具体叫什么读工程决定）——出现无 label 的边=不合格。（simple 只画委派线，此条不适用。）
- **派发与回流必须可区分**：派发 `variant:"emphasis"`，回流 `variant:"dashed"`（脚本会统一染成中性灰）。全是同一种 variant=不合格。

## 完整性（两版共同硬门槛）
- **facts 里的每个预设，两版都必须出现**：rich 可多副本，simple 必须恰好一节点。漏任何一个预设=不合格。
- rich 的**每条线路**都要有：`boundaries`（按线路分组）＋ ≥1 张 `cards`（线路怎么跑 + 数据包字段/工具分级，内容读工程提炼）；`cards:[]`=不合格。
- rich 的**每个可并行角色都要 ≥2 副本**（不只资料线，作业线同样适用）；副本用中性标签（组①/组②或 order）区分，并让不同副本演示不同情况。
- simple 的 `lanes` 用给人看的线路名（从工程提炼），不要漏美化的原始 id。

## 第三步：渲染 + 注入（脚本自动做回流灰 / 悬停流光 / 覆盖层置顶）
```bash
node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/preset-map.mjs render architecture rich.json   ../human-docs/preset-map-rich.html
node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/preset-map.mjs render workflow     simple.json ../human-docs/preset-map-simple.html
```
（`render` 默认 `--quality standard`。）

## 第四步：自检清单（不过就别交付）
- [ ] 两版 `visual_preset=editorial`、无 `animation`。
- [ ] 每个节点 `col` = 它在委派树里的深度；**同父兄弟同列**；边只父→子、兄弟不互连。
- [ ] 每层派发都有对应回流（双向完整）。
- [ ] rich：**每个**可并行角色（含入口/协调）≥2 副本且演示不同情况、三线行带不交错、子代挨父副本；simple：单节点、只画委派边。
- [ ] 产物在 `<工作区>/human-docs/`；`render` 通过、`bash tools/check.sh` 全绿。
- [ ] 所有边都有 `label`；派发=emphasis、回流=dashed，两种 variant 都在。
- [ ] facts 的每个预设两版都出现（rich 可多副本、simple 各一）；rich 有 boundaries + cards，作业线/资料线每个可并行角色 ≥2 副本。
- [ ] 截图核对：无端口重合、无共线段重叠、无溢出。

## archify 硬约束（避坑）
- 版面：architecture grid `gapX≤210、gapY≤64`（再大触发 1440×900 溢出 / 字号<6px → fail）；workflow 列距由渲染器固定，加宽节点不增列距。
- **workflow 反向边别用 `route`/`fromSide`/`via` 钉死**（会被判 `route-preset-conflict` / `explicit-pin-conflict` / `solver-budget-exhausted`）→ 改相邻链或写进卡片。
- 去重：每条边起终点端口唯一；同一直线上不得两条边共段（共用节点的多边用 `fromSide/toSide` 分侧）。

## 生成后注入（脚本自动，勿手改 html）
- 回流线统一 `var(--arrow)` 中性灰（默认数据库紫）。
- `data-motion="still"` 下恢复 `.intent-trace-flow` 动画（悬停流光）。
- `MutationObserver` 把 `.intent-trace-overlay` 移到 `<svg>` 末尾（否则被后续节点盖住，只有第一条边有流光）。

## 红线
- 不手改 `human-docs/*.html`；不把历史/变更日志写进图或 SKILL。
- 不为整齐删真实数据流；要删先在卡片说明。
- 事实变了（增删角色/改委派/工具）→ 两版 candidate 都重写；order 全局唯一接续。
