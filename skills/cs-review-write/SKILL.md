---
name: cs-review-write
description: 资料采集员「读源与抽取」的细化技巧（切单元判据 / 读图分诊 / 回退命令 / 引文与页码做法）。必用判据、卡结构、落盘铁律全在 cs-res-collect persona、每次必在；本 skill 只讲做法，不重复规则。
---
# 采集 · 读源与抽取（技巧）

> 规则在 `cs-res-collect` persona。这里只回答「怎么读、怎么抽」，冲突以 persona 为准。

## 切单元判据（persona 只给卡结构，这里给切法）
- 一个**可独立成题**的知识点 = 一个 `UNIT-<n>`。
- 按**节边界**切，不按页切；跨页的同一单元标 `[跨段:接前/后]`。
- 课件自带「定义/定理/算法/例题」小块时，优先照它的自然边界，别硬合并。

## 横向元信息源（课程总结 / 考纲 / 术语表）
- 判定：不产新知识、但对**多个块**的考点分级有发言权 → 概览首行写 `src_kind: 横向元信息`。
- 常规内容照常切成 `UNIT-<n>`；两类卡并存，`cards` 目录同时含 `UNIT-*.md` 与 `KS-*.md`。

## 读图分诊
- 判据唯一真相＝`cs-res-collect`「读图分诊（硬）」：文本层有字≠没图；**请求页段 vs 返回 `Page N` 的差集页＝无字页＝图页候选**，必须 `focus=["image"]`（复杂图 `view:page` 核原页）看图，没看过的页不能写「无图」。
- 图块挑大图/示意图；哪些不收（纯色底、转场页、装置图/方位示意/概念图等）见 `cs-res-collect` 的「不收的图」清单，本 skill 不复述。

## 裁图轮（收到 `F5-fig`）
按 `cs-res-collect` persona「裁图轮」决定哪些图能交，以及如何回填边／残／标／清。

### 两条命令（按源格式二选一）
- **PDF**：`tools/pdf-figure.mjs --pdf <归一PDF> --pages <页> --out _parts/<区> [--split [--no-merge]]`。一页并排图和参数表用 `--split`；阶段图用 `--split --no-merge` 找相对题面新增的区域。按 persona「整页框是硬停」处理工具标志。
- **原始 PPT/PPTX**：`tools/ppt-crop.mjs --deck <原始课件> --pdf <归一PDF> --pages <页> --out _parts/<区>`，按形状几何取框。检查四边是否有母版或分组形状带进来的相邻图元。
- PDF 非分区输出读 `figure` / `graphic` 和 `bbox_pt`（`graphic<0.3` 常为文字页）；分区输出读所选 `regions[].pt` 与同一区域的 `nearpage`（缺省不输出），序号对应 `FIG-<页>-<序号>.png`。普通 PDF 输出仅在标志为 true 时提供 `nearpage` / `fullpage`；PPT 路读 `bbox_in`，目前不输出近整页标志。取实际图框的返回值回填。
- 复杂图先数圈号、结点值、图例，换页重取 bbox。不用 `pdfimages` 或整页 `pdftoppm` 代替取框。

### 收紧与诊断
- 横幅/标题残留：`magick in.png -draw 'fill white rectangle 0,0,1500,120' out.png`（只在确定为装饰的区域盖白）；白边或底色：`magick in.png -fuzz 4% -trim +repage out.png`。覆盖后核关键值是否还读得出，按「图的质量归你」定级。
- 正文混入/标签切掉：按 persona 用工具重取框；`-extent` 补不回已切掉的文字。框内有连续正文句、独立公式/结论时，先辨它是否属于图注或图题。
- 源页读不清时，以 `pdftoppm -r 300 -png -f <页> -l <页> <pdf> /tmp/p<页>` 做诊断。诊断局部放大留在 `/tmp`；入卡 bbox 取自 PDF/PPT 工具的 JSON。
- 看四边、数标注，再试读关键信息（如树上那个 f 值是 5 还是 6）。档位和值域见 persona「图的质量归你」。

### 程序形态（PTC）
- 用 `await tools.bash({ command })` 获取裁图 JSON 和落盘。紧凑表保留选中区域的原 bbox 及工具给出的 `nearpage` / `fullpage`。
- `read_image` 的图在程序结束后才附着。在程序外读实图、判断四维并回填卡。

## 回退阶梯（read_pdf 失败时）
1. `pdftotext -f <a> -l <b> -layout -enc UTF-8`
2. 仍不行：`pdftoppm -r 150 -png` 出图后读图
3. 页码一律用 **PDF 物理页**；页脚与物理页不一致时标「物理页X＝页脚Y」。

## 抽取做法
- 每条事实 = **主张 + 原文连续片段引文 + `[源:文件 p页]`**；引文要连续，不要拼接改写。
- 公式保真抄，另起一句给符号含义（每个符号是什么）。
- 算法抄成可执行步骤，不自行加讲解。
- **只写观察，不写判断**：语义关系（因果/前提/包含/对比）与易错推断归统合；你只交原文引文＋源页。

## 其余一律查 persona
卡结构、图事实格式、落盘铁律（一卡一文件 ≤6KB）、`cards` 填目录、切图判据与命令、落图自核、边界归属与 `[跨区]` 标注 → 全在 `cs-res-collect` persona。
