# Markdown 渲染平台潜力 × 教学理念（一次性调研，不参与生产加载）

> 问题：Obsidian（主）/ Typora / VS Code MPE / Quartz 有哪些**我们没用上**的能力，能显著提升「复习资料易学度」？每项能力对应哪条成熟教学理念？
> 状态：2026-11-20 只读调研。约束取自 `skills/cs-review-assemble/SKILL.md`、`cordis.patch.yml`（`cs-res-synth` 段）、`skills/cs-lessons/SKILL.md`（L58/L64/L70/L92/L95/L99/L103）、`docs/research/资料线-角色与理论吸收.md` §6。
> 证据标记：**【文档】**＝官方文档明写；**【待实测】**＝官方文档未覆盖，需 5 分钟本地验证后才可进规范。

## 1. 结论摘要

1. **最大的未用杠杆不是插件，是「交集语法」**：GitHub Alerts（`> [!NOTE]`）在 Obsidian、Typora（需开选项）、Quartz、GitHub 四处都渲染，是唯一零锁定的 admonition；现行规范里从没用过任何 admonition。
2. **`<details>` 折叠其实是「孤儿」且不保险**：自测类已被 L95 废除后它没有归宿；而 Obsidian 文档明写「HTML 块内不渲染 Markdown、HTML 块不能含空行」，CommonMark 又规定 `details` 是 Type 6 HTML 块**在首个空行处结束**——折叠能否包住表格/公式/标题属**未文档化行为**，必须实测（§3-R1）。
3. **纯 md 就能拿的三件套**：无标题 GFM alert 承载「注意/易错」【文档】、`\tag{n}` 公式编号 + 纯文本「见式 (n)」【文档】、表格前空行与 `\|` 转义（各渲染器要求不一，需实测）。
4. **Obsidian 独有的高价值项只有两个**：PDF 页嵌入（`![[x.pdf#page=42]]`，把「见课件 p42」变成可点的原图）与折叠 callout；两者都牺牲可移植性，属 P1。
5. **负收益明确**：Dataview / Bases / Canvas / Excalidraw / Graph / backlinks / 闪卡插件全部是「第二套维护线 + 单平台」，与「7 个自包含 .md」冲突（Canvas 嵌入还只显示形状、不显示卡片文字，官方文档明写）。
6. **教学机制上真正缺的是 retrieval practice 的「遮蔽」与 signaling 的「视觉分层」**，其余（worked example、subgoal、对比表、双编码）现行规范已覆盖。
7. 顺带漂移：`cs-review-assemble` 的 md 样例仍印着 `**一句话定位**：` 等标签，与 L103 相反，属待清理项（本次未改）。

## 2. 能力矩阵

### 2.1 Obsidian（主力阅读器）

「教学机制」缩写：RP=retrieval practice/testing effect，SR=spaced repetition，DC=dual coding，SIG=signaling，CLT=认知负荷，WE=worked example，SE=self-explanation，SGL=subgoal labeling，IL=interleaving，CM=concept map，AO=advance organizer，DD=desirable difficulties。

| 能力 | 教学机制 | 成品写法 | 限制 / 坑 | 来源 |
|---|---|---|---|---|
| Callouts/admonitions（`> [!type]`，可自定义类型、可折叠 `+`/`-`、可嵌套） | SIG（视觉分层）、CLT（分段） | `> [!warning]` 后直接写散文，不加中文标题 | 非标准语法；Typora 仅认 GitHub 的 5 种、且需在首选项开启；折叠标记 `-` 在 Typora/GFM 会显形；自定义类型要 CSS snippet（=依赖主题） | [Callouts](https://help.obsidian.md/Editing+and+formatting/Callouts)【文档】 |
| GFM Alerts 交集（`[!NOTE]/[!TIP]/[!IMPORTANT]/[!WARNING]/[!CAUTION]`） | 同上，且**跨 4 平台** | `> [!warning]\n> 只按 3NF 判会漏…` | Obsidian 把 `IMPORTANT` 映射成 `tip`、`CAUTION` 映射成 `warning` 的配色；GFM 规则「不得嵌套、每篇 1–2 个」 | [Obsidian Callouts](https://help.obsidian.md/Editing+and+formatting/Callouts)、[GitHub Alerts](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax#alerts)【文档】 |
| Blocks & block references（`^id` + `![[note#^id]]`） | 无（导航） | 不建议进正文 | **官方明写**：引用/表格/callout 的「局部」不支持块引用；块引用非标准、出 Obsidian 即失效 → 与 L70「禁裸锚点」同源理由 | [Internal links](https://help.obsidian.md/Linking+notes+and+files/Internal+links)【文档】 |
| Embeds/transclusion（`![[note]]`、`![[note#标题]]`、`![[note#^id]]`、图片带尺寸 `![[img\|100x145]]`、PDF 页/高度） | DC、CLT（省一次跳转） | `![[数据库原理-第04章.pdf#page=42&height=420]]` | wikilink 语法；Typora/MPE 显形为原文；**使成品依赖 vault 内别的文件**（拷走即断链）；嵌入 canvas 只显示形状不显示卡片文字 | [Embed files](https://help.obsidian.md/Linking+notes+and+files/Embed+files)【文档】 |
| 标题链接 `[[note#标题]]`、`[[## 关键词]]` 全库搜标题 | 导航/CM | 交叉引用仍用纯文本「见 2.3」 | wikilink 出 Obsidian 显形；中文标题 slug 各渲染器不一致（Markdown 链接版同样有风险） | [Internal links](https://help.obsidian.md/Linking+notes+and+files/Internal+links)【文档】 |
| Mermaid（flowchart/stateDiagram-v2/sequenceDiagram/classDiagram…，含 `class X internal-link` 让节点可点） | DC、CM、SIG | 现行已用；可补 `accTitle:` 无障碍题注 | 图内链接不进 graph view；`fill/classDef` 与主题冲突（L58 已禁）；Typora 需开 Diagrams | [Advanced formatting](https://help.obsidian.md/Editing+and+formatting/Advanced+formatting+syntax)、[Mermaid theming](https://mermaid.js.org/config/theming.html)、[Mermaid accessibility](https://mermaid.js.org/config/accessibility.html)【文档】 |
| LaTeX（**MathJax**，非 KaTeX）：`$…$`、`$$…$$`、`\tag{}`、`\newcommand` | DC、SIG | `$$ … \tag{7} $$` + 正文「见式 (7)」 | 宏/编号的跨阅读器表现不同（Typora 用 MathJax 有 `\label/\ref`；Quartz 默认 KaTeX **不支持 `\label`/`\ref`**）；`\tag` 两者都支持 | [Advanced formatting](https://help.obsidian.md/Editing+and+formatting/Advanced+formatting+syntax)、[MathJax macros](https://docs.mathjax.org/en/latest/input/tex/macros/index.html)、[KaTeX support table](https://katex.org/docs/support_table)【文档】 |
| Footnotes `[^1]`、行内 `^[…]` | CLT（把符号注解移出主视线）、elaborative interrogation（就地补「为什么」） | `$X\to Y$ 且 $Y\nrightarrow X$[^pfd]` | 行内脚注**只在 reading view** 生效（Live Preview 不渲染）；`[^1]` 是 GFM 也支持的，故可移植性尚可 | [Basic formatting](https://help.obsidian.md/Editing+and+formatting/Basic+formatting+syntax)【文档】 |
| Tables（GFM 管道表、`:--:` 对齐、`\|` 转义、单元格内可放行内公式/链接） | 对比辨析（现行已用）、CLT | 见 §2.2 片段 4 | **表格在首个空行处结束**（GFM 规定），表格前必须有空行【待实测四平台】；单元格内放链接需 `\|` 转义 | [Advanced formatting](https://help.obsidian.md/Editing+and+formatting/Advanced+formatting+syntax)、[GFM Tables](https://github.github.com/gfm/#tables-extension-)【文档】 |
| `<details>` 折叠 | RP（先做后看） | 见 §2.2 片段 2 | **Obsidian 明写「HTML 块内不渲染 Markdown」且「HTML 块不能含空行」**；`details` 属 CommonMark Type 6、在空行处结束 → 折叠体内能否放标题/表格/公式**未文档化**，须实测 | [HTML content](https://help.obsidian.md/Editing+and+formatting/HTML+content)、[CommonMark §4.6](https://spec.commonmark.org/0.31.2/#html-blocks)【文档】+【待实测】 |
| Properties/frontmatter（YAML，`tags`/`aliases`/`cssclasses`，可被搜索/Bases 消费） | 无直接机制（元数据） | 不建议进成品正文（属「过程痕迹」） | 属性里**不渲染 Markdown**；与 L52「成品不标来源分类」相抵 | [Properties](https://help.obsidian.md/Editing+and+formatting/Properties)【文档】 |
| Canvas（`.canvas` 白板） | CM | 不推荐（见 §4） | 独立文件格式，与 md 双轨；嵌入只显示形状 | [Canvas](https://help.obsidian.md/Plugins/Canvas)、[Embed files](https://help.obsidian.md/Linking+notes+and+files/Embed+files)【文档】 |
| Bases（属性数据库视图，`.base`） | 无 | 不推荐（见 §4） | 需 `.base` 文件 + 依赖属性齐整；纯 Obsidian | [Bases](https://help.obsidian.md/Plugins/Bases)【文档】 |
| Dataview / spaced-repetition / Excalidraw 社区插件 | SR、RP（理论上） | 不推荐进成品（见 §4） | 插件依赖 + 动态渲染，Typora/MPE 全失效；闪卡用 `#flashcards` 标签与 `==…==` cloze，与「成品干净」直接冲突 | [Dataview](https://github.com/blacksmithgu/obsidian-dataview)、[Spaced Repetition](https://github.com/st3v3nmw/obsidian-spaced-repetition)、[Excalidraw](https://github.com/zsviczian/obsidian-excalidraw-plugin)【文档】 |
| Outline / 折叠标题 / Graph view / Backlinks | 导航、CM | 读者端开关，**零 md 成本** | Graph/Backlinks 对「考点复习」无直接产出（见 §4） | [Outline](https://help.obsidian.md/Plugins/Outline)、[Graph view](https://help.obsidian.md/Plugins/Graph+view)、[Backlinks](https://help.obsidian.md/Plugins/Backlinks)【文档】 |
| Code blocks（语言标注 + Prism 高亮、四反引号可嵌套） | 无（工程课偶尔用） | 计科复习资料里仅用于展示伪代码 | 复制按钮未写入官方文档，不可作为卖点 | [Basic formatting](https://help.obsidian.md/Editing+and+formatting/Basic+formatting+syntax)【文档】 |

### 2.2 Typora / VS Code MPE / Quartz / Pandoc

| 能力 | 平台 | 教学机制 | 成品写法 | 限制 / 坑 | 来源 |
|---|---|---|---|---|---|
| `[toc]` 自动目录 | Typora | 导航（AO 的机械版） | 不写进成品（Obsidian 不认，会显形） | 语法各异：Typora `[toc]`、MPE `[TOC]`、Obsidian 无 | [Markdown Reference](https://support.typora.io/Markdown-Reference/)【文档】 |
| GitHub Alerts / Callouts | Typora | SIG | 与 Obsidian 共用 `> [!NOTE]` | **需在首选项手动开启** | [Markdown Reference](https://support.typora.io/Markdown-Reference/)【文档】 |
| 数学（MathJax）：`\def`/`\newcommand` 宏、`\label`+`\ref` 交叉引用、自动编号、physics/mhchem | Typora | DC、SIG | 示例见 §2.2-5（编号 + 纯文本引用更稳） | 行内 `$…$` **需开启**；Pandoc 风格定界规则（`$` 后不能空格）；v0.11+ 换行需 `\displaylines`；导出后部分命令丢失 | [Math](https://support.typora.io/Math/)【文档】 |
| 图（js-sequence / flowchart.js / mermaid 全家族：mindmap、timeline、quadrant、sankey…） | Typora | DC、CM | 用 `mermaid` 块即可（`graph LR` 与 `flowchart` 皆可） | 需开启 Diagrams；**Typora 自己建议「导出其它格式时用图片代替图代码」**；`%%{init}%%` 必须首行 | [Draw Diagrams](https://support.typora.io/Draw-Diagrams-With-Markdown/)【文档】 |
| 图片处理（拖入即复制、相对路径、缩放） | Typora | DC | 成品已接图（L109：课件位图进 `figures/`；结构图仍 mermaid） | 与「图片进 vault 即断链」问题同源 | [Images](https://support.typora.io/Images/)【文档】 |
| 导出 PDF/HTML/docx/epub | Typora | 打印复习 | 不写进 md，是最后一步操作 | Cap 版限制导出页数；数学/图在部分导出格式退化 | [Export](https://support.typora.io/Export/)【文档】 |
| `@import "x.md"` 拼接、csv→表格、`.dot`/`.puml`/`.mermaid` 外置图 | MPE | 合订本 | 不写进成品（MPE 专属语法） | 只在 MPE 预览里生效，出 MPE 即显形为原文 | [MPE file imports](https://shd101wyy.github.io/markdown-preview-enhanced/#/file-imports)【文档】 |
| Code Chunk（`{cmd=true}` 执行） | MPE | 无 | **不推荐**：成品若含可执行块，打开即有安全面 | 默认关闭、需显式开 `enableScriptExecution`；作者自述有被恶意 md 攻击的风险 | [MPE code chunk](https://shd101wyy.github.io/markdown-preview-enhanced/#/code-chunk)【文档】 |
| Presentation（reveal.js，`<!-- slide -->`） | MPE | 分块/分段（CLT） | 考前冲刺可另生一份，不进成品 | 与「7 个纯 md」目标偏离 | [MPE presentation](https://shd101wyy.github.io/markdown-preview-enhanced/#/presentation)【文档】 |
| Pandoc 导出（`--toc`、`--toc-depth`、`--number-sections`、`--pdf-engine`、`--lua-filter`、`raw_html`） | MPE/Pandoc | 打印版、可编号目录 | 见 §5-P2 命令 | `$$` 块内公式、`<details>`、表格在各 `--pdf-engine` 下表现不一；`raw_html` 是扩展、默认未必开 | [MPE pandoc](https://shd101wyy.github.io/markdown-preview-enhanced/#/pandoc)、[Pandoc MANUAL](https://pandoc.org/MANUAL.html)【文档】 |
| Obsidian Flavored Markdown 全兼容层（wikilink/embed/块引用/callout 折叠/highlight/comments/脚注） | Quartz | 检索、静态站 | 只需把 vault 丢给 Quartz 构建 | `preset:"legacy"` 用 Obsidian 解析器，其它插件语法失效；块级 `$$` **必须独占行**；`enableInHtmlEmbed` 才解析 HTML 内的 wikilink | [Obsidian compatibility](https://quartz.jzhao.xyz/features/obsidian-compatibility)、[LaTeX](https://quartz.jzhao.xyz/features/latex)【文档】 |
| 全文检索（Flexsearch，分词支持中日韩，去掉 Markdown 语法后建索引） | Quartz | RP（按关键词回查）、DD | 无需改 md | 需构建站点；Dataview 查询要经 Quartz Syncer 预渲染成静态内容 | [Full-text search](https://quartz.jzhao.xyz/features/full-text-search)【文档】 |

### 2.3 可直接粘进成品的片段

**① 无标题 alert 承载「注意/易错」（P0，四平台）**
```markdown
> [!warning]
> 只按 3NF 判「是否 BCNF」会漏掉主属性对候选键的传递依赖；判据见 4.2 的闭包算法。

（两处 alert 之间必须有正文，勿连续堆叠——GFM 明写「不得嵌套、每篇 1–2 个」。）

> [!tip]
> 考试给的是函数依赖集而非关系实例时，先求候选键再判范式，能少一半步骤。
```

**② 折叠（P1，两种写法按平台取舍）**
```markdown
### 例题：4.7 求属性闭包（课件 p42）

#### 题干
设 $R(A,B,C,D)$，$F=\{A\to B,\ B\to C\}$，求 $A^{+}$。

<details>
<summary>先自己做，再看综合思路与答案</summary>

#### 综合思路
从 $A^{+}=\{A\}$ 出发逐条匹配 $F$ 中的函数依赖，直到不动点。

#### 答案
$A^{+}=ABC$。

</details>
```
限制：`<details>` 内的 `####` 不进 Obsidian 大纲；表格必须整块搬进折叠体且前后留空行；**上线前按 §3-R1 实测**。Obsidian 侧更稳的替代是把 `#### 综合思路／答题步骤／答案` 整段包进折叠 callout（`> [!example]- …`），但每行要加 `>`。

**③ 公式编号 + 纯文本引用（P0，KaTeX/MathJax 都支持）**
```markdown
$$
R \bowtie_{A=B} S \;=\; \sigma_{A=B}(R\times S) \tag{7}
$$

式 (7) 说明笛卡尔积再选择与自然连接等价——这就是查询优化里「先选后连」的依据。
```

**④ 表格：前置空行 + 对齐 + 转义（P0）**
```markdown
判定顺序如下表（列不可省，缺一即判错）：

| 范式 | 判据 | 常考问法 |
|:--|:--|:--|
| 2NF | 无「非主属性对候选键的部分依赖」 | 给出实例问违反哪条 |
| 3NF | 无「非主属性对候选键的传递依赖」 | 给出分解问是否保持依赖 |
```

**⑤ 脚注承载符号注解（P1）**
```markdown
部分函数依赖记作 $X\to Y$ 且 $Y\nrightarrow X$[^pfd]。

[^pfd]: 若 $Y\subseteq X$ 则称平凡依赖，不参与 2NF 判定——这是最常见的误判点。
```

**⑥ Obsidian 专属：把「见课件 p42」变成可点原图（P1）**
```markdown
![[数据库原理-第04章.pdf#page=42&height=420]]

上图两处箭头方向极易记反：$R$ 侧指向 $S$ 侧表示外表；判据仍以第 4.3 节的替换规则为准。
```
限制：出 Obsidian 显形为原文；成品目录一旦脱离 `_source/` 即断链。

**⑦ 图的题注（P2，mermaid 无障碍语法）**
````markdown
```mermaid
flowchart TD
  accTitle: 2PL 加锁与释放锁时序
  T1[事务T1] -->|S锁X| R[(数据项X)]
```
````

## 3. 与现行规范的兼容性

| 编号 | 能力 | 与哪条规范冲突 | 判定 | 替代写法 |
|---|---|---|---|---|
| R1 | `<details>` 折叠 | L95 废除自测后「折叠」已无归属；lint 规则 10（自测未折叠 WARN）只剩兼容旧稿；`cs-review-assemble` 样例仍示范 `<details>` | **半失效**：不是冲突，是**孤儿**。Obsidian 文档明写「HTML 块内不渲染 Markdown / 不能含空行」，`details` 在 CommonMark 里于首个空行结束 → 折叠体的内容渲染**属未文档化行为** | 先按 §2.3-② 做 4 平台实测；若折叠体只能放纯 HTML，则改为折叠 callout（Obsidian/Quartz），或**接受「答案直接可见」**（内容不丢，只是失去先测后看） |
| R2 | `> [!warning] 易错`（带中文标题） | **L103**：正文禁止出现 `易错`／`考点信号` 这类元标签，也禁作标题 | **冲突** | 用**无标题** alert（`> [!warning]` 后直接散文）；GFM 自动渲染英文标题 Warning/Note，不是中文元标签 |
| R3 | wikilink 交叉引用 `[[04-xx#4.2]]`、块引用 `^id` | **L70**（禁裸锚点、禁生产内部编号、交叉引用写纯文本「见 2.3」）；块引用出 Obsidian 即失效 | **冲突，维持现状** | 交叉引用继续用纯文本；导航交给读者端 Outline（零 md 成本） |
| R4 | 新增图型（mindmap / timeline / quadrant） | 图规则「只用 flowchart / stateDiagram-v2 / sequenceDiagram / classDiagram」 | **冲突，不建议改**：mindmap 无带标签的边，不满足 Novak 概念图定义（关系要落在边上）；概念图用现有 `flowchart` + 边标签即可 | 保持 4 种图型；确需概念图时用 `flowchart` 给边加文字标签（关系落在边上，符合 Novak 定义） |
| R5 | `==highlight==` / `<u>` / `<span style>` | 成品干净、禁显形 HTML；且 `==…==` 同时是闪卡插件的 cloze 标记 | **冲突** | 强调用 `**加粗**`（GFM/Obsidian/Typora 一致）；不要用 `==` |
| R6 | 表格样式与空行 | 现行无此 lint；GFM 规定表格在首个空行结束 | **新增可判规则**（P0）：表格前一行必须空、「表格行内不得含内容列错位」 | 追加 lint 新号（不复用旧号），先 WARN 一轮再定 HARD |
| R7 | `\tag{n}` + 「见式 (n)」 | 与「页码不散标」「禁裸锚点」**不冲突**：编号在公式内、引用是纯文本 | **可用（P0）** | §2.3-③ |
| R8 | PDF 页嵌入 | 「成品自包含 + 干净」以及 L92「解题不读图」（图事实归采集、解题只推演） | **不冲突但有代价**：L92 约束的是解题员，读者端嵌入不违反；代价是新增对 `_source/` 的依赖 | 只在正文「照片/密集原图→标『见 文件 第N页』」的位置嵌入；正文仍须给 1–3 句判据（不许只丢一张图） |
| R9 | 折叠包住 `#### 综合思路/答案` | **L99** 例题体例唯一、例题与其小节不得同级（lint 规则 15 HARD） | **不冲突**（折叠 callout 内的 `####` 仍解析为标题，层级不变）；但 `<details>` 内的标题不进大纲 | 折叠 callout 版最安全；`<details>` 版须保持 `### 例题` 在外、`####` 在里 |
| R10 | Callout 密布 | 「正文以点/表/图为主」「禁大段散文（规则 23）」的反面：alert 过多会把提示变成噪音 | **需自律**：GFM 官方建议每篇 1–2 个 alert | 每块 alert ≤3 个，只给「最易失分」的点 |

另：`cs-review-assemble` 的 md 形制样例仍印着 `**一句话定位**：`／`**易错**：`，与 L103 相反。属**文档漂移**，本轮未改（不在本任务范围），建议下次改该 skill 时一并清掉。

## 4. 不推荐清单（看起来很美，别用）

| 项 | 为什么不 | 依据 |
|---|---|---|
| **Dataview / DataviewJS** | 动态查询只在装了插件的 Obsidian 里存在；导成 PDF、换 Typora、丢进 Quartz（要经 Obsidian Syncer 预渲染）全失效；且查询依赖 frontmatter 齐整 = 第二套维护线 | [Dataview README](https://github.com/blacksmithgu/obsidian-dataview) |
| **Bases（`.base` 视图）** | 同上，且多一个 `.base` 文件要同步；复习资料的「清单」价值已由 `## 块全景` + 学习路径覆盖 | [Bases](https://help.obsidian.md/Plugins/Bases) |
| **Canvas** | 独立格式、与 md 双轨；**嵌入 canvas 只显示形状、不显示卡片文字**（官方明写）→ 读者必须跳出正文 | [Embed files](https://help.obsidian.md/Linking+notes+and+files/Embed+files) |
| **Excalidraw 插件** | 需要插件 + `.excalidraw` 文件；mermaid 已能表达同一结构且是纯文本 diff-able | [Excalidraw plugin](https://github.com/zsviczian/obsidian-excalidraw-plugin) |
| **Graph view / Backlinks** | 对「备考」无直接产出：7 个文件、结构是线性的，图无从提供判据；backlinks 在单文件自包含成品里近乎为空 | [Graph view](https://help.obsidian.md/Plugins/Graph+view)、[Backlinks](https://help.obsidian.md/Plugins/Backlinks) |
| **Spaced Repetition / Anki 导出** | 要在成品里写 `#flashcards` 标签与 `==cloze==`，直接违反「成品干净」「禁内部标记」；且只有 Obsidian 认 | [Spaced Repetition](https://github.com/st3v3nmw/obsidian-spaced-repetition) |
| **MPE Code Chunk（可执行块）** | 成品里出现可执行代码 = 打开即攻击面；且只有 MPE 会执行，别处是死代码块 | [MPE code chunk](https://shd101wyy.github.io/markdown-preview-enhanced/#/code-chunk) |
| **自定义 callout 类型（CSS snippet）** | 换主题/换机器即失效，颜色语义由主题决定——与 L58「禁用自定义 fill，交给主题」同一理由 | [Callouts#Customize](https://help.obsidian.md/Editing+and+formatting/Callouts) |
| **`[toc]` / `[TOC]`** | 三平台三种语法、彼此显形；`## 块全景` 已是人工目录 | [Typora Markdown Reference](https://support.typora.io/Markdown-Reference/) |
| **PDF 页嵌入当「配图替代」** | 不是不推荐，是**别用来替代文字判据**：读者要的是「照着能核对层次/边界」，一张原图页不满足 | [Embed files](https://help.obsidian.md/Linking+notes+and+files/Embed+files) + L92/图规则 |

## 5. 优先级（收益／成本）

| 级别 | 项 | 收益（教学机制） | 成本 | 落地条件 |
|---|---|---|---|---|
| **P0-1** | 无标题 GFM alert（`> [!warning]`／`> [!tip]`）承载「易错」「注意」 | SIG + CLT：把最易失分点从段落里拎出来，四平台都渲染 | 改 `cs-res-synth` 呈现方式一句（「易错/边界写成 `> [!warning]` 无标题块」）+ 每块 ≤3 个的自律；lint 可加 WARN 查「alert 标题含元标签字样」 | 纯 md、与 L103 兼容（无中文标签） |
| **P0-2** | `\tag{n}` 公式编号 + 纯文本「见式 (n)」 | SIG + DD：跨节引用公式不再靠「上式」，复习时能回查 | 零成本（现有 `$…$` 规则内） | 纯 md；KaTeX 与 MathJax 均支持 |
| **P0-3** | 表格前空行、表格内 `\|` 转义 | 渲染正确性（不改就可能在 Obsidian 里不渲染） | 一条 lint 新规则（追加号，先 WARN） | 需先在 4 平台各测一次「无空行表格」 |
| **P0-4** | 阅读端开关：Outline 面板 + 折叠标题 | AO + CLT：7 万字文档靠大纲导航，不需要任何 md 标记 | 零 md 成本（写进 `human-docs/` 阅读指引，不进 persona） | 不涉及规范 |
| **P1-1** | ~~例题答案折叠~~ | **作废（2026-11-21 用户定）**：本族学习模型＝**看例题学标准做法，不做自测**，遮蔽/折叠/提取练习一律不采；例题答案直接可见 | — | 不采 |
| **P1-2** | PDF 页嵌入 `![[x.pdf#page=N]]` | DC：真实原图 + 可点跳转，替代「见课件 p42」 | 成品新增对 `_source/` 的依赖；Obsidian 专属 | 用户确认成品与 `_source/` 同 vault |
| **P1-3** | 脚注承载符号注解/出处 | CLT（注解移出主视线）+ elaborative interrogation（就地补「为什么」） | 低；`[^1]` GFM/Obsidian/Typora 均支持 | 与「页码集中对照表」不冲突（脚注讲符号，不讲页码） |
| **P1-4** | Quartz 静态站（全文检索 + TOC + callout 折叠） | RP（按词回查）+ 跨 7 文件检索 | 一次性建站；构建需 Obsidian 兼容语法 | 只在想「按关键词刷知识点」时值得 |
| **P2-1** | Pandoc 合订本：`pandoc 0*.md -f gfm --toc --toc-depth=2 --number-sections -o 复习资料.pdf --pdf-engine=xelatex` | 打印/带编号目录；考前纸质 | 需 xelatex + 中文字体；`$$` 与 `<details>` 的跨引擎表现要验 | 只在要纸质时 |
| **P2-2** | mermaid `accTitle`/`accDescr` 题注 | DC（图有文字替身） | 低，但 Obsidian 自带 mermaid 版本未必支持 | 需实测 |
| **P2-3** | MPE `@import` 合订预览 | 一次性看全 7 文件 | 零（不改成品） | 观察即可 |

## 6. 一手来源清单

**Obsidian 官方文档**
- Callouts（类型/别名/折叠/嵌套/自定义 CSS）：<https://help.obsidian.md/Editing+and+formatting/Callouts>
- Obsidian Flavored Markdown（支持哪些扩展）：<https://help.obsidian.md/obsidian-flavored-markdown>
- HTML content（**HTML 块内不渲染 Markdown；HTML 块不能含空行**）：<https://help.obsidian.md/Editing+and+formatting/HTML+content>
- Advanced formatting（表格、Mermaid、数学＝MathJax）：<https://help.obsidian.md/Editing+and+formatting/Advanced+formatting+syntax>
- Basic formatting（脚注、代码块、转义）：<https://help.obsidian.md/Editing+and+formatting/Basic+formatting+syntax>
- Internal links（标题链接、**块引用与其限制**）：<https://help.obsidian.md/Linking+notes+and+files/Internal+links>
- Embed files（**PDF `#page=`/`#height=`**、canvas 嵌入只显示形状）：<https://help.obsidian.md/Linking+notes+and+files/Embed+files>
- Properties：<https://help.obsidian.md/Editing+and+formatting/Properties>
- Canvas / Bases / Outline / Graph view / Backlinks / Search：<https://help.obsidian.md/Plugins/Canvas>、<https://help.obsidian.md/Plugins/Bases>、<https://help.obsidian.md/Plugins/Outline>、<https://help.obsidian.md/Plugins/Graph+view>、<https://help.obsidian.md/Plugins/Backlinks>、<https://help.obsidian.md/Plugins/Search>

**规范**
- CommonMark 0.31.2 §4.6 HTML blocks（`details` 属 Type 6，**在空行处结束**）：<https://spec.commonmark.org/0.31.2/#html-blocks>
- GFM 规范（表格扩展；`\|` 转义；表格在首个空行处结束）：<https://github.github.com/gfm/#tables-extension->
- GitHub Alerts（`[!NOTE]` 等 5 型；不得嵌套；每篇 1–2 个）：<https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax#alerts>

**数学**
- MathJax TeX 宏支持：<https://docs.mathjax.org/en/latest/input/tex/macros/index.html>
- KaTeX support table（`\label`、`\ref` **Not supported**；`\tag` 支持；`\def/\newcommand/\gdef` 支持）：<https://katex.org/docs/support_table>
- KaTeX options（`macros`、`trust` 才开放 `\htmlClass`）：<https://katex.org/docs/options>

**Mermaid**
- 主题与配色（自定义 `fill` 与主题冲突，对应 L58）：<https://mermaid.js.org/config/theming.html>
- 无障碍题注 `accTitle` / `accDescr`：<https://mermaid.js.org/config/accessibility.html>

**Typora**
- Math（MathJax、`\def/\newcommand`、`\label`+`\ref`、自动编号、行内 `$…$` 需开启、`\displaylines`）：<https://support.typora.io/Math/>
- Draw Diagrams（js-sequence / flowchart.js / mermaid 全家族 / `%%{init}%%` / 「导出建议用图片」）：<https://support.typora.io/Draw-Diagrams-With-Markdown/>
- Markdown Reference（`[toc]`、Callouts/GitHub Alerts 需开启、`==` 高亮、上下标）：<https://support.typora.io/Markdown-Reference/>
- Images / Export：<https://support.typora.io/Images/>、<https://support.typora.io/Export/>

**VS Code Markdown Preview Enhanced**
- File imports（`@import`、csv/dot/puml/mermaid、pdf→svg）：<https://shd101wyy.github.io/markdown-preview-enhanced/#/file-imports>
- Code chunk（`{cmd=true}`、`enableScriptExecution`、安全提示）：<https://shd101wyy.github.io/markdown-preview-enhanced/#/code-chunk>
- Pandoc（`--toc` 等：`pandoc_args` front-matter）：<https://shd101wyy.github.io/markdown-preview-enhanced/#/pandoc>
- Presentation（reveal.js、`<!-- slide -->`）：<https://shd101wyy.github.io/markdown-preview-enhanced/#/presentation>

**Quartz / Pandoc**
- Obsidian compatibility（callout 折叠、`==`、`%%`、脚注、块引用、`enableInHtmlEmbed`、Dataview 需 Syncer）：<https://quartz.jzhao.xyz/features/obsidian-compatibility>
- LaTeX（默认 KaTeX；`$$` 必须独占行）：<https://quartz.jzhao.xyz/features/latex>
- Full-text search（Flexsearch、日韩中分词、去 Markdown 后建索引）：<https://quartz.jzhao.xyz/features/full-text-search>
- Pandoc MANUAL（`--toc`、`--toc-depth`、`--number-sections`、`--pdf-engine`、`--lua-filter`、`raw_html`）：<https://pandoc.org/MANUAL.html>

**教学理念（全部 DOI/官方页已核可解析）**
- 提取练习／测试效应：Roediger & Karpicke 2006, *Psych. Science* <https://doi.org/10.1111/j.1467-9280.2006.01693.x>；Dunlosky et al. 2013, *PSPI*（十种学习法效用评级）<https://doi.org/10.1177/1529100612453266>；Karpicke & Blunt 2011, *Science*（提取练习优于概念图重学）<https://doi.org/10.1126/science.1199327>
- 间隔重复：Cepeda et al. 2006, *Psych. Bulletin* <https://doi.org/10.1037/0033-2909.132.3.354>
- 双编码：Paivio 1991, *Canad. J. Psych.* <https://doi.org/10.1037/h0084295>
- 多媒体学习原则（多媒体/接近/信号/连贯/冗余/分段）：Mayer 2021 *Multimedia Learning* 3rd ed. <https://doi.org/10.1017/9781316941355>；signaling 综述 Mayer 2017 <https://doi.org/10.1002/acp.3344>
- 范例学习（worked example）：Sweller & Cooper 1985, *Cognition & Instruction* <https://doi.org/10.1207/s1532690xci0201_3>
- 自我解释：Chi et al. 1994, *Cognitive Science* <https://doi.org/10.1207/s15516709cog1803_3>；Bisra et al. 2018 元分析 <https://doi.org/10.1007/s10648-018-9434-x>
- 子目标标注：Margulieux et al. 2012, *JEP: Applied* <https://doi.org/10.1037/a0028681>
- 交错练习：Rohrer & Taylor 2007 <https://doi.org/10.1007/s11251-006-9003-4>；Brunmair & Richter 2019 元分析 <https://doi.org/10.1037/bul0000209>
- 认知负荷理论：Sweller 1988, *Cognitive Science* <https://doi.org/10.1207/s15516709cog1202_4>；Sweller, van Merriënboer & Paas 2019 <https://doi.org/10.1007/s10648-019-09465-5>
- 概念图（关系必须标在边上）：Novak & Cañas, IHMC <https://cmap.ihmc.us/docs/theory-of-concept-maps>
- 先行组织者：Ausubel 1960 <https://doi.org/10.1037/h0045703>
- 合意困难（desirable difficulties）：Bjork & Bjork 2011, UCLA Bjork Lab <https://bjorklab.psych.ucla.edu/wp-content/uploads/sites/13/2016/04/EBjork_RBjork_2011.pdf>
