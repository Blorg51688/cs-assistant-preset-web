#!/usr/bin/env node
// 成品确定性检查器（production-safe，不依赖 debug/日志）
// 用法: node "$DSH_PROFILE_DIR/node_modules/@local/dsh-cs-assistant-preset-web/skills/cs-review-check/check.mjs" <复习资料目录 或 单个.md> [--json]
// 规则一览（唯一真相；新增一律追加，不复用旧号）：
//   三档（2026-12-18，同步开卷线 L229「脚本只出嫌疑、复核做实」）：
//     HARD    ＝ 结构性缺陷，判的是「渲染会不会坏／文件在不在」，确定性事实、无判断空间 → 命中即退出码 1，闸门直接拦。
//     SUSPECT ＝ 字串型规则，判的是「这段文字像不像过程痕迹」，**有判断空间**（合法话术「数据来源：」与过程痕迹同形）→
//               命中不计退出码，只带定位报给复核。**「做实」＝判这条命中是否触犯了规则背后要防的那件事，不是再看一遍字面是否命中**
//               （字面命中必然成立，那样做实＝假绿换个位置）。逐条问：「这几个字在这里，是不是规则想拦的那种东西？」
//               成立 → 记 item 判 ng、回统合修；不成立（合法话术恰好同形）→ 记依据放行。**不为消嫌疑改字**（规则 50 的来历）。
//     WARN/INFO＝ 软建议，不计退出码，改不改由生产者按教学需要定。
//   SUSPECT 五类（rule ID 稳定，输出 `? [Sxx] L…`；做实＝判背后要防的事，不判字面。判据问句+正反例在此，persona/skill 不另抄）：
//     [S1]  过程痕迹 TRACE：防内部流程记号漏进成品。问「这是流程记号，还是正文该写的话？」
//           成立＝`[缺: p36]`／`[源:课件]`／`UNIT-14`／「占位初稿·收口时合并」；不成立＝讲调度算法时正文写「源节点」「缺页率」（词形同，非记号）。
//     [S46] 来源·页码：防内部溯源页码混进读者正文（映射只留 _meta）。问「这是页注/出处，还是正文口径？」
//           成立＝「来源：课件 p36」「（课件 p14）」「第 27 页」；不成立＝「数据来源：学生调查」「第 3 章第 2 节」（正文语义，非溯源标记）。
//           实测（2026-12-19 两课）：191+17 处命中的是进程编号 P1–P4、『课件 P3=11』里的 P3 → 判不成立（进程名不是页码）。
//     [S25] 写作提示标签：防给写作者的操作提示留在成品。问「这是脚手架，还是知识点名称恰好同形？」
//           成立＝`**一句话定位**：`／`**承接上文**，`／`**大白话**：`；不成立＝术语表把「边界」「怎么用」当被解释的知识点（非指令口吻）。
//     [S23] 例题内部标题：防目录层级把例题拆成多节（例题只到「题」一级）。问「这是例题内模块被拆成标题，还是例题结束后的正常小节？」
//           成立＝`### 例题`下`#### 题干`／`### 答案`；不成立＝例题结束后的`### 小结`／下一`##`节（不在例题块内）。
//     [S50] 机械替换残留：防为消页码做字符串手术毁掉正文。问「『见块内』是替换残留，还是正文本来就这么说？」
//           成立＝`f(见块内 )`／`Metro见块内olis`（字母/括号被切开）；不成立＝正文写「见块内图」（完整词组，非手术痕迹）。
//     （49 考点清单缺块按块标记计数、不读文字含义，仍 HARD；48 溯源与缺口.md 在成品目录是文件位置，仍 HARD。）
//     真实样本覆盖：S46 已有两课实测（正例：页注；反例：进程名/正文口径）；S1/S23/S25/S50 尚无真实触发样本，误报率待积累（勿据此说它们"没问题"）。
//   HARD：28 图引用不存在
//   WARN：15 大段无结构散文 / 24 同题重叠 / 26 标题紧贴上段 / 27a 表格前缺空行 /
//   HARD：27b 表格列数不一致（单元格 `|` 未转义；渲染必坏，2026-11-26 由 WARN 升档，人导术语表 L27 因此出过门） /
//         29 图宽>1200（WARN）／同节图表重复（**INFO**，未校准：实测 5 课 31 条、抽核 4 条全误报） / 30 大标题章号≠文件序号 / 31 `[!warning]` 语法与提示块>3 /
//         32 公式编号悬空或重复 / 33 图额（>8张/文件、>8MB/目录） / 34 INDEX 一致性＋行格式 / 35 例题步骤图贴位 /
//         36 文件级 ## 图 / 37 例题步骤号重复 / 38 例题题干 >1 张图 / 39 裸 * 强调误解析 /
//         40 INDEX 登记失真（含「待登记」形态，2026-12-09 补：INDEX 写待登记/他块/未引用而本目录其实引用了＝假缺口信号） /
//         42 00 承诺的标注记号未在正文出现（WARN，未校准）
//         45 跨块引用可核性（三档：45a 标题对不上 WARN ／ 45b 裸引用且节号不存在 WARN ／ 45c 裸引用节号存在 INFO）
//         41 00↔成品 .md 一一对应（悬空 HARD ／ 孤文件 HARD·2026-11-24 演练后升档）
//         1  过程痕迹 TRACE [S1]（嫌疑）：[缺:]/[源:]/UNIT-/占位初稿等，做实按头部 [S1]
//   规则 1–22 为早期条目（正文体例/编号等），此处不逐个重列，见代码内联注释。
//   **旧口径已废（2026-12-08）**：4 行内页码 WARN 与 4b「必须有页码对照表」HARD 一并删除——成品内零页码，
//   页码映射写 `_meta/页码映射-<块>.md`（溯源同理）。47 纯文本公式首轮为 WARN，校准后再定档。
//   校准状态：39/40 为 2026-11-21 新增，只在少数历史成品上验过（AI 基线/数字图像），待再积 3 课；
//   若某课出现误报，改判据或降级，别直接删（删了 fixture 白写）。
// 规则是「成品级」硬/软检查，供统合自检 与 协调收口 在【任何】跑里调用（debug 关闭时同样有效）。
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const target = args.find(a => !a.startsWith('--'));
const asJson = args.includes('--json');
if (!target) { console.error('用法: node "$DSH_PROFILE_DIR/node_modules/@local/dsh-cs-assistant-preset-web/skills/cs-review-check/check.mjs" <目录|文件> [--json]'); process.exit(2); }

const files = [];
const st = fs.statSync(target);
if (st.isDirectory()) {
  for (const f of fs.readdirSync(target).sort()) if (f.endsWith('.md')) files.push(path.join(target, f));
} else files.push(target);


// 读图片宽高（PNG/JPEG/GIF），读不出返回 null
function imageSize(p) {
  let b;
  try { b = fs.readFileSync(p); } catch { return null; }
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.length > 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return [b.readUInt16LE(6), b.readUInt16LE(8)];
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const mk = b[i + 1];
      if (mk >= 0xc0 && mk <= 0xcf && mk !== 0xc4 && mk !== 0xc8 && mk !== 0xcc)
        return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

const DIAG = /^(flowchart|graph|stateDiagram(-v2)?|sequenceDiagram|classDiagram|erDiagram|journey|gantt|pie|mindmap|timeline)\b/;
const TRACE = [
  [/\[缺[:：]/, '过程痕迹 [缺:]'],
  [/\[源[:：]/, '过程痕迹 [源:]'],
  [/〔推断〕|〔需人看〕|〔待核〕|〔本稿归纳〕/, '过程痕迹 〔推断/需人看/待核/本稿归纳〕'],
  // 半角方括号形：`[推断标注：…]` `[需人看…]` `[本稿归纳…]`——全角只是习惯，不是规则边界；漏这一形＝HARD0 假绿（数据库二跑实测）
  [/\[(?:推断|需人看|待核|本稿归纳)[^\]]*\]/, '过程痕迹 [推断…]/[需人看…]/[待核…]/[本稿归纳…]（半角方括号）'],
  [/(^|[^A-Za-z0-9._-])_meta\//, '指向内部 _meta/'],
  [/\bUNIT-\d+/, '内部编号 UNIT-xx'],
  [/(^|[^0-9A-Za-z])区0?\d{1,2}(?![0-9])/, '内部编号 区NN'],
  [/块\d+-[A-Z]\w*/, '内部卡片编号 块N-Cxx'],
  [/[xX]\/[yY]\s*节/, '未填占位符 x/y 节'],
  // 成品自述「还是草稿」＝交付物自己承认没写完；此前没有任何规则覆盖「占位自述」，它随 HARD 0 一起交付了（cs-lessons L180）。
  [/占位初稿|占位稿|待合并各块|收口时合并/, '未填占位（占位初稿／收口时合并）'],
  [/待核对|待最终核对|待补充确认/, '未填占位符（待核对）'],
  [/<\/content>|<\/?content>/, 'HTML/生成残留标签'],
  [/块\s*\d+\s*完成|覆盖\s*\d+\s*(?:小节|节)\b|基于补充材料|本稿基于/, '过程尾注（块N完成/覆盖N小节/基于补充材料）'],
  [/[(（]\s*\d{1,3}\s*[)）]\s*[一二三四五六七八九十]?\s*讲/, '内部课次编号（(27)讲 之类）'],
];

const warnedDirs = new Set();
const warnedIndex = new Set();
let hardTotal = 0, warnTotal = 0, infoTotal = 0, suspectTotal = 0;
const report = [];
// 字串型规则的级别：命中只报嫌疑，不计退出码（由复核做实，见头部「三档」）。
const SUSPECT = 'SUSPECT';

for (const file of files) {
  const s = fs.readFileSync(file, 'utf8');
  const lines = s.split('\n');
  const issues = [];
  const n = path.basename(file);

  // 1) 过程痕迹（硬）
  lines.forEach((ln, i) => {
    for (const [re, msg] of TRACE) if (re.test(ln)) issues.push({ level: SUSPECT, rule: 'S1', line: i + 1, msg, excerpt: ln.trim().slice(0, 60) });
  });

  // 2) 公式（硬）
  const dd = (s.match(/\$\$/g) || []).length;
  if (dd % 2 !== 0) issues.push({ level: 'HARD', line: null, msg: `$$ 数量为奇数(${dd})，可能有未闭合公式块` });
  if (/\\\[|\\\(/.test(s)) issues.push({ level: 'HARD', line: null, msg: '出现 \\[ 或 \\( 形式公式（应 $$ 或 $）' });
  const nsup = (s.match(/\^[0-9]+\^/g) || []);
  if (nsup.length) issues.push({ level: 'HARD', line: null, msg: `出现 ${nsup.length} 处 ^n^ 伪脚注` });

  // 3) mermaid（硬：围栏成对 + 块内有图型；禁 --- frontmatter）
  const fence = lines.filter(l => /^```/.test(l)).length;
  if (fence % 2 !== 0) issues.push({ level: 'HARD', line: null, msg: `代码围栏数量为奇数(${fence})，有未闭合块` });
  for (let i = 0; i < lines.length; i++) {
    if (/^```mermaid/.test(lines[i])) {
      let j = i + 1; const body = [];
      while (j < lines.length && !/^```/.test(lines[j])) { body.push(lines[j]); j++; }
      const nonEmpty = body.map(x => x.trim()).filter(Boolean);
      const first = nonEmpty[0] || '';
      if (first === '---') issues.push({ level: 'HARD', line: i + 1, msg: 'mermaid 首行为 --- frontmatter（应直接图型或用 %%{init}%%）' });
      const typeLine = nonEmpty.find(x => !x.startsWith('%%') && x !== '---');
      if (!typeLine || !DIAG.test(typeLine)) issues.push({ level: 'HARD', line: i + 1, msg: 'mermaid 块内未找到图型声明(flowchart/graph/...)' });
      // 禁自定义填充：浅底浅字在多数 md 渲染器里不可读
      if (body.some(x => /\bfill\s*:/.test(x)) || body.some(x => /^\s*classDef\b/.test(x) && /fill/.test(x))) {
        issues.push({ level: 'HARD', line: i + 1, msg: 'mermaid 使用自定义填充(fill)，浅底浅字在渲染器里不可读——去掉 style/classDef 的 fill，用默认主题' });
      }
    } else if (/^```(flowchart|graph|sequenceDiagram|stateDiagram|classDiagram|erDiagram|gantt|pie|mindmap|timeline)\b/.test(lines[i])) {
      issues.push({ level: 'HARD', line: i + 1, msg: '围栏标签错误：应写 ```mermaid，当前是 ```' + lines[i].replace(/^```/, '') + '（图不会渲染）' });
    }
  }
  // 裸图（未包 ```mermaid）：`%%{init}%%` 后紧跟图型行，且不在围栏内
  {
    let inFence = false;
    for (let i = 0; i < lines.length; i++) {
      if (/^```/.test(lines[i])) { inFence = !inFence; continue; }
      if (inFence) continue;
      if (/^\s*%%\{/.test(lines[i])) {
        let k = i + 1;
        while (k < lines.length && lines[k].trim() === '') k++;
        if (k < lines.length && DIAG.test(lines[k].trim())) issues.push({ level: 'HARD', line: i + 1, msg: 'mermaid 图未包 ```mermaid 围栏（%%{init}%% + 图型裸在正文里，不会渲染）' });
      } else if (DIAG.test(lines[i].trim()) && i > 0 && !/^```|^\s*$/.test(lines[i - 1])) {
        issues.push({ level: 'HARD', line: i + 1, msg: '疑似未包围栏的 mermaid 图型行（不会渲染）' });
      }
    }
  }

  // 46) 来源痕迹（硬，2026-12-08）：成品是给人读的教材，**不出现任何来源/页码**——
  //     页码映射与溯源只留 `_meta`（采集卡的 `[源:文件 p页]`、统合的 `_meta/页码映射-<块>.md`）。
  //     旧口径（4/4b：「页码集中到页码对照表」）已废：那仍把页码带进成品。
  {
    const src = [];
    lines.forEach((ln, i) => {
      if (/!\[|figures\/|\.png|\.jpe?g|^```|`[^`]*`/.test(ln)) return; // 图片引用与行内代码里的 p<数字> 是文件名，不是页码
      // 表格行**不再豁免**（2026-12-09 计算机系统结构Ⅱ 首跑：考点清单「条目｜依据」114 行页码全在表格里，
      // 豁免把它们全放行；术语表合法列用的是节号（2.2），根本不匹配 pN 模式——豁免保护的是不存在的场景）。
      const hits = [
        /来源\s*[：:]/,                                    // 来源：[课件原题 p36-p37]
        /课件\s*[pP]\s*\d+/,                              // 课件 p36 / 课件 pN
        /原页\s*[pP]\s*\d+/,
        /第\s*\d+\s*页/,
        /[（(]\s*[pP]\s*\d+(\s*[-–~]\s*[pP]?\s*\d+)?\s*[）)]/, // （课件 p36–p37）/（p12）
        /(?<![A-Za-z0-9_$\/-])[pP]\s?\d{1,3}(?![0-9A-Za-z])/, // 裸 p35 / p 35（排除文件名 p9-1、数学变量）
      ];
      if (hits.some((re) => re.test(ln))) src.push(i + 1);
      if (/^##\s*页码对照表/.test(ln)) src.push(i + 1);
    });
    if (src.length) issues.push({ level: SUSPECT, rule: 'S46', line: src[0], msg: `疑似来源/页码痕迹 ${src.length} 处（页码与出处只留 _meta；正文要指路就写「见 <节名>」）: 行 ${src.slice(0, 8).join(',')}` });
  }

  // 4c) 成品内链接不得带「复习资料/」前缀（自身目录内会失效）
  if (/\]\(复习资料[-0-9A-Za-z]*\//.test(s))
    issues.push({ level: 'HARD', line: null, msg: '链接写成「复习资料…/…」——成品就在该目录，加前缀会失效；改用同目录相对路径' });


  // 例题内部五模块＝独占一行的加粗行首标签（2026-12-15 起不再用 #### 标题：目录里粒度到「题」即可）。
  const EX_MODS = '题干|综合思路|答题步骤|答案|易错';
  const isExMod = (l) => new RegExp('^\\s*\\*\\*(?:' + EX_MODS + ')\\*\\*\\s*$').test(l);

  // 23) 例题体例：例题内部不得出现任何三/四级标题（persona 声明的范围＝机检范围）。
  //     2026-12-15：模块从 #### 改加粗标签后，旧判据只认 5 个模块名，`#### 图示`/`### 说明` 之类漏网。
  //     例题内本就不该有标题（目录里例题只到「题」一级），任意 #{3,4} 标题报 [S23] 嫌疑；例题标题行本身在上方已被 return 跳过。
  {
    let inEx = false;
    lines.forEach((ln, i) => {
      if (/^#{1,2}\s/.test(ln)) { inEx = false; return; }
      if (/^###\s+(例题|题\s|题[0-9]|Q\s*\d)/.test(ln) || /^\*\*(?:例题|习题|题)\s*\d*/.test(ln)) { inEx = true; return; }
      // 同级 `###` 标题：模块名（题干/答案/……）＝例题被拆成同级块，判 HARD；
      // 其它（如 `### 小结`）＝例题块结束，退出状态。两种都不是「例题内正文」，先于此处理。
      if (/^###\s/.test(ln)) {
        if (inEx && new RegExp('^###\\s*(?:' + EX_MODS + '|图)\\s*$').test(ln)) {
          issues.push({ level: SUSPECT, rule: 'S23', line: i + 1, msg: '例题内部用了标题（' + ln.trim().slice(0, 12) + '）——目录里例题只到「题」这一级；例题内不许有任何标题，模块用独占一行的加粗标签（如 **题干**），其余内容并入正文' });
        }
        inEx = false; return;
      }
      // 例题块内 `####` 标题——按新体例一律判 HARD（例题内不该有任何标题）。
      if (inEx && /^####\s/.test(ln))
        issues.push({ level: SUSPECT, rule: 'S23', line: i + 1, msg: '例题内部用了标题（' + ln.trim().slice(0, 12) + '）——目录里例题只到「题」这一级；例题内不许有任何标题，模块用独占一行的加粗标签（如 **题干**），其余内容并入正文' });
    });
  }


  // 24) 同一道题被展开两次（WARN）：例题块与它所在 ## 节正文的 6-gram 重叠率
  // 判据来自责任切分：正文只教方法，例题块是该题唯一展开处（见 cs-res-synth「同题只展开一次」）。
  {
    const EXAM_OVERLAP = 0.15;
    const sh = (t) => { const z = t.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, ''); const out = new Set(); for (let i = 0; i + 6 <= z.length; i++) out.add(z.slice(i, i + 6)); return out; };
    let secStart = 0;
    for (let i = 0; i < lines.length; i++) {
      if (/^##\s/.test(lines[i])) secStart = i;
      if (!/^###\s*例题/.test(lines[i])) continue;
      if (/概念题/.test(lines[i])) continue; // 概念题与正文判据段天然同词，整块豁免（误报率为 0 前提）
      let j = i + 1;
      while (j < lines.length && !/^#{2,3}\s/.test(lines[j])) j++;
      const B = sh(lines.slice(i, j).join('\n'));
      // 正文侧要排除「之前那些例题块」：相邻两道题共用同一套符号/节点名，会把前一道题的块算进正文 → 假阳性
      const preLines = [];
      let inPrev = false;
      for (let k = secStart; k < i; k++) {
        const l = lines[k];
        if (/^##\s/.test(l)) { inPrev = false; continue; }
        if (/^###\s*(例题|题(\s|\d))/.test(l)) { inPrev = true; continue; }
        if (inPrev && /^###\s/.test(l)) { inPrev = false; continue; }
        if (!inPrev) preLines.push(l);
      }
      const A = sh(preLines.join('\n'));
      if (B.size > 0) {
        let inter = 0; for (const g of B) if (A.has(g)) inter++;
        const r = inter / B.size;
        if (r >= EXAM_OVERLAP) issues.push({ level: 'WARN', line: i + 1, msg: `本节例题与正文重叠 ${(r * 100).toFixed(0)}%（同题可能被展开两次）：正文只留方法与一句级例子` });
      }
      i = j - 1;
    }
  }


  // 25) 成品正文不得展示写作提示标签（**SUSPECT [S25]**，2026-12-18 由 HARD 降级）；**例题块内不适用**——
  // 题干/综合思路/答题步骤/答案/易错是解题的产出结构，用户明确保留。
  // 2026-12-08 实测漏网：旧判据只认「**加粗**+冒号」，而真实成品写的是纯文本「一句话定位：」「承接上文，」「大白话：」。
  {
    const LABELS = '一句话定位|承接上文|核心定义|直觉类比|大白话|正例|非例|易混对比|怎么用|考点信号|边界';
    let inEx = false;
    lines.forEach((ln, i) => {
      if (/^##\s/.test(ln)) inEx = false;
      else if (/^###\s*例题/.test(ln)) inEx = true;
      else if (inEx && /^###\s/.test(ln)) inEx = false; // 例题块之后的 ### 正文：豁免必须结束
      if (inEx) return;
      const bold = ln.match(new RegExp('^\\*\\*(' + LABELS + ')[^*]*\\*\\*\\s*[：:]'));
      const head = ln.match(new RegExp('^#{2,4}\\s*(' + LABELS + ')\\s*$'));
      const plain = ln.match(new RegExp('^(?:[-*]\\s*)?(' + LABELS + ')\\s*[：:]'));
      const connect = ln.match(/^(?:[-*]\s*)?承接上文\s*[：:，,。]/);
      const hit = bold || head || plain || connect;
      const label = (hit && hit[1]) || '承接上文';
      if (hit) issues.push({ level: SUSPECT, rule: 'S25', line: i + 1, msg: `疑似写作提示标签「${label}」——内容要留、标签要去（见 cs-res-synth「呈现方式」）；例题块内的分节不受此限` });
    });
  }

  // 47) 纯文本公式（WARN，首轮校准）：例题的「答题步骤/答案」段里出现 `X = …` 却没有 `$`、也不是表格
  //     ——资料线不是作业线，公式要能渲染（cs-res-solve 已要求 LaTeX）。散文句（「CPI 越高越慢」）不算。
  {
    let inEx = false, sect = '', fence = false;
    let plain = [], weird = [];
    lines.forEach((ln, i) => {
      // 代码围栏内的 `=` 是代码不是算式：SQL 的 `WHERE name = 'x'`、C 的 `i = 0` 都不该被要求 LaTeX
      // （2026-12-14 数据库原理实测 36 行命中里 27 行在围栏内、7 行在行内代码里，真算式 0 条）。
      if (/^\s*```/.test(ln)) { fence = !fence; return; }
      if (/^##\s/.test(ln)) { inEx = false; sect = ''; }
      else if (/^###\s*例题/.test(ln)) inEx = true;
      else if (inEx && /^###\s/.test(ln)) inEx = false;
      // 围栏内先别 return：反例判据（围栏里出现数学公式）要能看见围栏内的行
      if (!inEx) return;
      const h = isExMod(ln) ? [ln, ln.replace(/\*/g, '').trim()] : null;
      if (h) { sect = h[1]; return; }
      if (!/答案|步骤/.test(sect)) return;
      if (/^\s*\|/.test(ln) || ln.includes('$') || !ln.trim()) return;
      if (fence) { if (/[\^_]|\\[a-zA-Z]+|×|÷|∑|∫/.test(ln) && !/\b(SELECT|FROM|WHERE|INSERT|UPDATE|DELETE|CREATE)\b/.test(ln)) weird.push(i + 1); return; }
      // 整行是 SQL/代码（反引号包住的关系式、编号项直接以行内代码起头）不算纯文本公式
      // 剥掉行内代码再判：`WHERE a = b` 里的等号是代码（SQL 谓词），不是要给读者看的关系式
      // （2026-12-14 实测：`'M'` 与 `a = b` 分别包在反引号里，配对正则跨不过中文分隔，须整段剥离）
      const bare = ln.replace(/`[^`]*`/g, '')
      if (/[=＝]/.test(bare) && /[A-Za-z0-9)\]}]\s*[=＝]\s*/.test(bare)) plain.push(i + 1);
    });
    if (plain.length) issues.push({ level: 'WARN', line: plain[0], msg: `例题算式未用 LaTeX（${plain.length} 行，如「X = …」）——资料线要能渲染，改 \$…\$` });
    if (weird.length) issues.push({ level: 'WARN', line: weird[0], msg: `代码围栏里出现数学公式（${weird.length} 行）——公式改 \$…\$ / \$\$…\$\$，围栏只留代码` });
  }

  // 49) 考点清单块覆盖（HARD，2026-12-14）：跨块汇总件必须覆盖每一个成品块。
  //     人工智能导论Ⅰ 实测：6 块只汇总 4 块（缺 03/05），A 级 148→60，而规则 25/42 都不看块覆盖 → HARD 0 假绿。
  {
    const list = files.find((f) => path.basename(f) === '考点清单.md')
    if (list && path.basename(file) === '考点清单.md') {
      const blocks = files.map((f) => path.basename(f)).filter((b) => /^\d\d-.+\.md$/.test(b) && !/^00-/.test(b))
      const txt = fs.readFileSync(list, 'utf8')
      // 只对「按块标记」的清单机械核覆盖（`**B1（01-…）**`）。按章节标题组织的清单（数据库原理式
      // 「第一章…第八章」）与块不是 1:1，机械判不了覆盖，只记 INFO 不误杀（2026-12-14 实测）。
      const marker = /\*\*B\d+（(\d\d)-/g
      const marked = new Set([...txt.matchAll(marker)].map((m) => m[1]))
      if (marked.size) {
        const missing = blocks.filter((b) => !marked.has(b.slice(0, 2)))
        if (missing.length) issues.push({ level: 'HARD', line: null, msg: `考点清单缺 ${missing.length}/${blocks.length} 块：${missing.map((b) => b.slice(0, 2)).join('、')}——跨块汇总必须每块都有小节（缺块＝该块 A 级考点不在清单里）` })
      } else if (blocks.length > 1) {
        issues.push({ level: 'INFO', line: null, msg: `考点清单未按块标记（**B<n>（NN-…）**），覆盖无法机械核——请协调按 _meta/考点清单-<块>.md 逐块对账` })
      }
    }
  }

  // 50) 机械替换残留（SUSPECT [S50]，2026-12-18 由 HARD 降级）：为满足「成品零页码」对正文做了字符级替换，
  //     把数学符号/专名里的字母 p 换成「见块内」（`f(见块内 )`、`Metro见块内 olis`）——符号与专名断裂。
  //     零页码只删「来源/页注」整句，不许改正文符号。
  {
    const hits = []
    lines.forEach((ln, i) => {
      if (/[A-Za-z0-9（(/]见块内|见块内\s*[（(]/.test(ln)) hits.push(i + 1)
    })
    if (hits.length) issues.push({ level: SUSPECT, rule: 'S50', line: hits[0], msg: `疑似机械替换残留 ${hits.length} 处（「见块内」贴在字母/括号上）——页码整句删除，不改数学符号与专名: 行 ${hits.slice(0, 5).join(',')}` })
  }

  // 51) 块公式不得粘在段落文字上（HARD，2026-12-15）：`$$…$$` 行紧贴**普通文字段落行**时，
  //     CommonMark 判为段落懒延续——公式不按数学渲染，以原始 `$$…$$` 文本出现在段落里。
  //     人工智能导论Ⅰ 实测：05 块两道「合式公式→子句集」例题答题步骤 1–7，说明行紧贴缩进
  //     `$$` 行，20 处公式全部不渲染；03 块 1 处。修复＝说明行与公式之间补空行。
  //     **合法、不判**：相邻块公式连写；标题/表格/分隔线后紧跟公式；列表项内的续行公式
  //     （上一行以冒号结尾的说明句除外——那正是要判的形态，数据库原理/人工智能导论Ⅰ 同型）。
  {
    // 列表说明行（`1. 消去…：`）也是段落文字：它紧贴公式同样触发懒延续
    const isTextPara = (l) => l.trim() !== '' && !/^\s*(#{1,6}\s|\||>|```|\$\$|<|[-*_]{3,})/.test(l)
    const glued = (idx) => idx >= 0 && idx < lines.length && isTextPara(lines[idx])
    const bad = []
    let inBlock = false
    lines.forEach((ln, i) => {
      if (/^\s*\$\$\s*$/.test(ln)) {
        if (!inBlock) { if (glued(i - 1)) bad.push(i + 1); inBlock = true }
        else { if (glued(i + 1)) bad.push(i + 2); inBlock = false }
      } else if (/^\s*\$\$.+\$\$\s*$/.test(ln)) {
        if (glued(i - 1)) bad.push(i + 1)
        if (glued(i + 1)) bad.push(i + 2)
      }
    })
    if (bad.length) issues.push({ level: 'HARD', line: bad[0], msg: `块公式粘在段落文字上 ${bad.length} 处——$$ 行与说明文字之间必须空行，否则按段落懒延续渲染、公式不显示: 行 ${[...new Set(bad)].slice(0, 6).join(',')}` })
  }

  // 52) 图路径必须是图片语法（HARD，2026-12-15 数字图像处理）：`figures/<名>.png` 以反引号/裸文本出现、
  //     不在 `![...](…)` 里 → 渲染器当普通文字，整块图一张都不显示。规则28 只认 `](...)` 语法，反引号路径漏网。
  //     合法（不判）：`![图注](figures/x.png)`；figures/INDEX.md 不在 files 里（只扫根 md），其路径无 `figures/` 前缀。
  {
    const bad = []
    lines.forEach((ln, i) => {
      // 本行所有图片语法里 figures/ 路径的区间，先扣掉
      const covered = []
      for (const m of ln.matchAll(/!\[[^\n]*?\]\(([^)\s]*figures\/[^)\s]+)(?:\s+"[^"]*")?\)/g)) {
        const a = m.index + m[0].indexOf(m[1]); covered.push([a, a + m[1].length])
      }
      for (const m of ln.matchAll(/figures\/[\w.-]+\.(?:png|jpe?g|svg|webp|gif)/gi)) {
        const a = m.index, b = a + m[0].length
        if (covered.some(([x, y]) => a >= x && b <= y)) continue
        bad.push(i + 1); break
      }
    })
    if (bad.length) issues.push({ level: 'HARD', line: bad[0], msg: `图路径写成文本/反引号（${bad.length} 行）——\`figures/xxx.png\` 不会渲染，必须写成图片语法 ![图注](figures/xxx.png): 行 ${[...new Set(bad)].slice(0, 8).join(',')}` })
  }

  // 48) 溯源属过程产物（HARD）：`溯源与缺口.md` 不得出现在成品目录（应在 `_meta/`）。
  if (files.some((f) => /^溯源与缺口\.md$/.test(path.basename(f))))
    issues.push({ level: 'HARD', line: null, msg: '成品目录含「溯源与缺口.md」——它是过程产物，应移入 _meta/（页码映射同理）' });



  // 26) 标题紧贴上段（WARN）：`##`–`####` 前一行非空，读起来是粘在上一段末尾。
  {
    lines.forEach((ln, i) => {
      // 2026-12-15 起例题内部没有标题，无需豁免；`### 例题：…` 自身照常受「标题前留空行」判定。
      if (i > 0 && /^#{2,4}\s/.test(ln) && lines[i - 1].trim()) issues.push({ level: 'WARN', line: i + 1, msg: `「${ln.trim().slice(0, 24)}」紧贴上一段——标题前留一行空行` });
    });
  }


  // 27) 表格排版：27a 表前缺空行（WARN）；27b 列数与表头不等（HARD——单元格里的 `|` 必须转义成 `\|`）
  {
    let fence = false, cols = null;
    lines.forEach((ln, i) => {
      if (/^\s*```/.test(ln)) { fence = !fence; return; }
      if (fence) return; // 围栏内不判
      if (!/^\s*\|/.test(ln)) { cols = null; return; }
      const prev = i > 0 ? lines[i - 1] : '';
      const isSep = /^\s*\|[\s:|-]+\|\s*$/.test(ln);
      if (isSep) { cols = ln.trim().replace(/^\||\|$/g, '').split('|').length; return; }
      const cells = ln.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/);
      if (cols !== null && !/^\s*\|/.test(prev.trim() === '' ? '|' : prev) && false) { /* noop */ }
      if (cols !== null && cells.length !== cols)
        // HARD（2026-11-26 升档）：列数与表头不等＝这行渲染必坏（多出/吞掉一格），机械精确、无歧义。
        // 此前是 WARN，于是 人导 交付的术语表 L27 带着未转义的 `|` 出了门（HARD 0 / WARN 6）。
        issues.push({ level: 'HARD', line: i + 1, msg: `表格列数不一致（本行 ${cells.length} 列，表头 ${cols} 列）——单元格里的 | 需转义成 \\|` });
      if (!isSep && prev.trim() && !/^\s*\|/.test(prev))
        issues.push({ level: 'WARN', line: i + 1, msg: '表格前没有空行（部分渲染器会当普通文本）' });
    });
  }

  // 28) 图引用必须存在（HARD）：md 里 `](figures/…)` 或 `![](...)` 的相对路径要能解析
  {
    const dir = path.dirname(file);
    const re = /!?\[[^\n]*?\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let m;
    while ((m = re.exec(s))) {
      const href = m[1];
      if (/^(https?:|mailto:|#)/.test(href)) continue;
      if (!/\.(png|jpe?g|svg|webp|gif)$/i.test(href)) continue;
      let abs = path.resolve(dir, href);
      try { abs = path.resolve(dir, decodeURI(href)); } catch { /* 裸 % 等非法转义：按原串解析，不崩 */ }
      if (!fs.existsSync(abs)) issues.push({ level: 'HARD', line: s.slice(0, m.index).split('\n').length, msg: `图片不存在：${href}（用相对于本 md 的路径，且文件要真的落盘）` });
    }
  }

  // 29) 图选材（WARN，未校准）：图宽超限 / 同节图表重复表达（整页比例判据已删：4:3 课件的合法裁图也≈4:3，实测 12/19 误报；段落按 ##–#### 切，例题里"题干图+答题步骤数值表"分属不同 #### 子节＝分层不误报）
  {
    const dir = path.dirname(file);
    const imgRe = /!?\[[^\n]*?\]\(([^)\s]+\.(?:png|jpe?g|webp))(?:\s+"[^"]*")?\)/gi;
    const figs = [];
    let m2;
    while ((m2 = imgRe.exec(s))) {
      const line = s.slice(0, m2.index).split('\n').length;
      let abs = null;
      try { abs = path.resolve(dir, decodeURI(m2[1])); } catch { abs = path.resolve(dir, m2[1]); }
      figs.push({ line, abs, idx: m2.index });
      const dim = abs && imageSize(abs);
      if (!dim) continue;
      const [w, h] = dim, r = h / w;
      if (w > 1200) issues.push({ level: 'WARN', line, msg: `图宽 ${w}px 超 1200（先 magick -resize 1200x\\>）` });
    }
    // 同节（##–#### 区间）内既有 ≥3 行表格又有图 → 重复表达（按 #### 子节切：例题题干图与答题步骤数值表分属两子节，不算同节）
    if (figs.length) {
      // 段落边界＝各级标题 ＋ 例题模块标签行（2026-12-15 起模块是加粗标签，不再是 ####）
      const heads = [...s.matchAll(new RegExp('^#{2,4}\\s+\\S|^\\s*\\*\\*(?:' + EX_MODS + ')\\*\\*\\s*$', 'gm'))].map((x) => x.index);
      const bounds = [...heads, s.length];
      for (let k = 0; k < bounds.length - 1; k++) {
        const seg = s.slice(bounds[k], bounds[k + 1]);
        const figIn = figs.filter((f) => f.idx >= bounds[k] && f.idx < bounds[k + 1]);
        if (!figIn.length) continue;
        const rows = (seg.match(/^\s*\|.*\|\s*$/gm) || []).length;
        // INFO（2026-11-23 降级）：机械判不了「图与表是否同一内容」——实测 5 课 31 条、抽核 4 条全误报
        // （七级层次结构图 vs 级别表、Sp=f(fe) 曲线 vs 公式表、2×2 四模式图 vs 模式表、三映射图 vs 映射表：
        //  图给形状/位置/拓扑，表给文字规则/数值）。仍输出作观察，不计入 WARN 总数、不影响 PASS。
        if (rows >= 3) issues.push({ level: 'INFO', line: figIn[0].line, msg: `本节既有 Markdown 表（${rows} 行）又贴了图——核对图是否给了表给不了的信息（空间/时序/拓扑）` });
      }
    }
  }

  // 30) 文件大标题的「第N章」必须与本文件序号一致（WARN）：成品章号与课件章号混用会指错归属
  {
    const mm = file.match(/(?:^|\/)(\d{1,2})-[^/]+\.md$/);
    const h1 = (s.match(/^#\s+(.+)$/m) || [, ''])[1];
    const cn = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 };
    const ch = h1.match(/第\s*([一二三四五六七八九十\d]{1,3})\s*章/);
    if (mm && ch) {
      const n = /^\d+$/.test(ch[1]) ? +ch[1] : (cn[ch[1]] ?? NaN);
      if (!Number.isNaN(n) && n !== +mm[1])
        issues.push({ level: 'WARN', line: 1, msg: `文件大标题写「${ch[0]}」但本文件是 ${mm[1]}（节号应为 ${+mm[1]}.x）——成品章号≠课件章号，读者会错认归属` });
    }
  }

  // 31) 提示块用法（WARN，未校准）：不用 `[!warning]`（部分阅读器原样显示）；每文件 ≤3 个
  {
    const hints = []
    lines.forEach((ln, i) => {
      if (/^\s*>\s*\[!/.test(ln))
        issues.push({ level: 'WARN', line: i + 1, msg: '用了 `[!warning]` 语法——部分阅读器会原样显示 `[!warning]`；改成 `> **注意**：…`／`> **易错**：…`' })
      if (/^\s*>\s*\*\*(注意|易错|提示|重点)\*\*/.test(ln)) hints.push(i + 1)
    })
    if (hints.length > 3)
      issues.push({ level: 'WARN', line: hints[0], msg: `本文件提示块 ${hints.length} 个（>3）——只留最易失分的 1–2 处，别凑数` })
  }

  // 37) 例题步骤号重复（WARN，未校准）：同一例题内「第 n 步」同号出现 ≥2 次＝步骤标签贴错
  {
    let inExam = false, cur = null
    const seen = new Map()
    lines.forEach((ln, i) => {
      if (/^###\s/.test(ln)) { inExam = /例题/.test(ln); cur = i + 1; seen.clear() }
      else if (/^##\s/.test(ln)) inExam = false
      if (!inExam) return
      for (const m of ln.matchAll(/第\s*([0-9一二三四五六七八九十]{1,3})\s*步/g)) {
        const k = m[1]
        // **引用课件步骤号**不算本成品自己的步骤标签：`课件图1-4 第 2 步`／`课件给出的第 2 步帧`／
        // `课件第 2 步「腾出空位」` 都是引文（2026-11-24 演练：4 条 WARN 全是这种，误报会把规则淹掉）。
        const before = ln.slice(Math.max(0, m.index - 20), m.index)
        if (/课件|图\s*[0-9一二三四五六]+\s*[-−]\s*[0-9]/.test(before)) continue
        if (seen.has(k) && (i + 1) - seen.get(k) > 2)
          issues.push({ level: 'WARN', line: i + 1, msg: `同一例题内「第 ${k} 步」重复出现（首次在 L${seen.get(k)}）——步骤标签贴错或阶段图重贴` })
        else if (!seen.has(k)) seen.set(k, i + 1)
      }
    })
  }

  // 32) 公式编号回查（WARN，未校准）：「见式 (n)」必须有对应 \tag{n}；编号不得重复
  {
    const tags = new Map()
    for (const m of s.matchAll(/\\tag\{(\d+)\}/g)) tags.set(+m[1], (tags.get(+m[1]) || 0) + 1)
    for (const [n, c] of tags) if (c > 1) issues.push({ level: 'WARN', line: null, msg: `公式编号 \\tag{${n}} 出现 ${c} 次（同文件内应唯一）` })
    for (const m of s.matchAll(/见式\s*[（(]\s*(\d+)\s*[）)]/g)) {
      const n = +m[1]
      if (!tags.has(n))
        issues.push({ level: 'WARN', line: s.slice(0, m.index).split('\n').length, msg: `「见式 (${n})」找不到对应的 \\tag{${n}}（悬空引用）` })
    }
  }

  // 33) 图额与体积（WARN，未校准）：单文件 >8 张图；figures/ 目录 >8MB
  {
    const dir = path.dirname(file)
    const imgs = [...s.matchAll(/!?\[[^\n]*?\]\(([^)\s]+\.(?:png|jpe?g|webp|gif))(?:\s+"[^"]*")?\)/gi)].map((m) => m[1])
    if (imgs.length > 8)
      issues.push({ level: 'WARN', line: null, msg: `本文件引用 ${imgs.length} 张图（>8）——超额按考点权重砍：先砍 C 级背景图、再砍与表重复的` })
    if (!warnedDirs.has(dir)) {
      let total = 0
      try {
        const figDir = path.join(dir, 'figures')
        if (fs.existsSync(figDir)) for (const f of fs.readdirSync(figDir)) {
          if (/\.(png|jpe?g|webp|gif)$/i.test(f)) total += fs.statSync(path.join(figDir, f)).size
        }
      } catch { /* 读不到就不报 */ }
      if (total > 8 * 1024 * 1024) {
        warnedDirs.add(dir)
        issues.push({ level: 'WARN', line: null, msg: `figures/ 共 ${(total / 1048576).toFixed(1)}MB（>8MB）——先砍非考点图，再 resize 1200px + 压缩` })
      }
    }
  }

  // 40) INDEX「用在哪节」登记失真（WARN，未校准）：写「他块登记/本块未引用/他块产物」的图，
  //     若在同目录某个 .md 里其实被引用了 → 该行登记是错的（并行各块各写一节 INDEX，合并后常失真）。
  {
    const dir = path.dirname(file)
    const idx = path.join(dir, 'figures', 'INDEX.md')
    if (fs.existsSync(idx) && !warnedIndex.has(idx + ':40')) {
      warnedIndex.add(idx + ':40')
      let mds = []
      try { mds = fs.readdirSync(dir).filter((f) => f.endsWith('.md')) } catch { mds = [] }
      const body = mds.map((f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8') } catch { return '' } }).join('\n')
      const bad = []
      for (const ln of fs.readFileSync(idx, 'utf8').split('\n')) {
        if (!/^\s*\|/.test(ln)) continue
        const cells = ln.trim().replace(/^\|/, '').split('|').map((c) => c.trim())
        const f = (cells[0] || '').replace(/`/g, '')
        if (!f || /^[-:\s]+$/.test(f) || f === '文件') continue
        const where = cells[2] || ''
        if (!/他块|本块未引用|未引用|待登记/.test(where)) continue
        if (body.includes(f)) bad.push(f)
      }
      if (bad.length) issues.push({ level: 'WARN', line: null, msg: `figures/INDEX.md 有 ${bad.length} 行写「他块/未引用/待登记」但这些图其实被本目录成品引用（登记失真）：${bad.slice(0, 5).join('、')}${bad.length > 5 ? ' …' : ''}` })
    }
  }

  // 34) figures/INDEX.md 一致性（WARN，未校准）：列了不存在的文件 / 有文件没列 / 行格式（未转义 | 数≠表头＝合并拼串）
  {
    const dir = path.dirname(file)
    const idx = path.join(dir, 'figures', 'INDEX.md')
    if (fs.existsSync(idx) && !warnedIndex.has(idx)) {
      const figDir = path.join(dir, 'figures')
      let actual = []
      try { actual = fs.readdirSync(figDir).filter((f) => f !== 'INDEX.md' && !/^\./.test(f)) } catch { actual = [] }
      const listed = new Set()
      for (const ln of fs.readFileSync(idx, 'utf8').split('\n')) {
        if (!/^\s*\|/.test(ln)) continue
        let c = ln.trim().replace(/^\|/, '').split('|')[0].trim().replace(/`/g, '')
        if (!c || /^[-:\s]+$/.test(c) || c === '文件') continue
        listed.add(c)
      }
      const missing = [...listed].filter((f) => !actual.includes(f))
      const unlisted = actual.filter((f) => !listed.has(f))
      warnedIndex.add(idx)
      if (missing.length) issues.push({ level: 'WARN', line: null, msg: `figures/INDEX.md 列了不存在的文件：${missing.slice(0, 5).join('、')}${missing.length > 5 ? ' …' : ''}` })
      if (unlisted.length) issues.push({ level: 'WARN', line: null, msg: `figures/ 有 ${unlisted.length} 个文件没列进 INDEX：${unlisted.slice(0, 5).join('、')}${unlisted.length > 5 ? ' …' : ''}` })
      // 行格式：每行「未转义 |」数须与表头一致（合并时把两行拼成一行→多列，渲染错列）
      const idxRaw = fs.readFileSync(idx, 'utf8').split('\n')
      const pipeCnt = (ln) => (ln.replace(/\\\|/g, '').match(/\|/g) || []).length
      let headPipes = 0
      for (const ln of idxRaw) if (/^\s*\|/.test(ln) && /文件/.test(ln)) { headPipes = pipeCnt(ln); break }
      if (headPipes) idxRaw.forEach((ln, i) => {
        if (!/^\s*\|/.test(ln) || /^\s*\|[\s:|-]+\|\s*$/.test(ln)) return
        const pc = pipeCnt(ln)
        if (pc !== headPipes) issues.push({ level: 'WARN', line: null, msg: `figures/INDEX.md 第 ${i + 1} 行有 ${pc} 个「|」，表头 ${headPipes} 个——合并时被拼串，渲染会错列` })
      })
    }
  }

  // 35) 例题步骤图贴位（WARN，未校准）：只查 `**答题步骤**` 段里的图要挨着「第 n 步」（模块为加粗标签，非 #### 标题）；
  //     题干/综合思路/答案里的题面图与整题示意不在此列（实测 6 处误报全是题干图）
  {
    let inExam = false, inStep = false
    lines.forEach((ln, i) => {
      if (/^###\s/.test(ln)) { inExam = /例题/.test(ln); inStep = false }
      else if (/^##\s/.test(ln)) { inExam = false; inStep = false }
      else if (isExMod(ln) || /^####\s/.test(ln)) inStep = /答题步骤/.test(ln)
      if (!inExam || !inStep) return
      if (!/!\[[^\n]*?\]\([^)]*\.(?:png|jpe?g|webp|gif)/i.test(ln)) return
      const near = lines.slice(Math.max(0, i - 4), i).join('\n')
      if (!/第\s*[0-9一二三四五六七八九十]{1,3}\s*步/.test(near))
        issues.push({ level: 'WARN', line: i + 1, msg: '例题里的图没有挨着「第 n 步」——阶段图应贴到对应步骤之后（整题示意请放 `## 图`）' })
    })
  }

  // 36) 图不分家（WARN，未校准）：不许在篇末另起文件级 `## 图` 把前面的图挪过去
  {
    lines.forEach((ln, i) => {
      if (/^##\s*图\s*$/.test(ln.trim()))
        issues.push({ level: 'WARN', line: i + 1, msg: '文件级 `## 图`：图应贴在所属小节或例题块内（例题内用加粗标签分节、图直接贴该步正文后），别在篇末另起图节把图挪走' })
    })
  }

  // 38) 题干图额（WARN，未校准）：例题「**题干**」段最多一张题面图（模块为加粗标签，非 #### 标题）；答案/最终图不许塞进题干
  {
    const blocks = s.split(/^###\s+/m)
    let offset = 0
    for (const b of blocks) {
      if (!/^例题/.test(b)) { offset += b.length; continue }
      // 名单刻意缺「题干」——这里找的是题干段的**结束边界**，把题干自己算进去就切不出内容；故不与 EX_MODS 合并。
      const m = b.match(/(?:\*\*题干\*\*|####\s*题干)([\s\S]*?)(?=\*\*(?:综合思路|答题步骤|答案|易错)\*\*|####|$)/)
      if (m) {
        const n = (m[1].match(/!\[[^\n]*?\]\([^)]*\.(?:png|jpe?g|webp|gif)/gi) || []).length
        if (n > 1) issues.push({ level: 'WARN', line: null, msg: `例题题干里有 ${n} 张图（应≤1：一张题面图；最终/答案图放答案节或最后一步）` })
      }
      offset += b.length
    }
  }

  // 5) 章节编号连续性（软）
  const secs = [];
  lines.forEach((ln, i) => { const m = ln.match(/^##\s+(\d+)\.\s/); if (m) secs.push({ num: +m[1], line: i + 1 }); });
  for (let k = 1; k < secs.length; k++) {
    if (secs[k].num === secs[k - 1].num) issues.push({ level: 'WARN', line: secs[k].line, msg: `章节编号重复 ## ${secs[k].num}.` });
    else if (secs[k].num > secs[k - 1].num + 1) issues.push({ level: 'WARN', line: secs[k].line, msg: `章节编号跳号 ${secs[k-1].num}→${secs[k].num}` });
    else if (secs[k].num < secs[k - 1].num) issues.push({ level: 'WARN', line: secs[k].line, msg: `章节编号倒序 ${secs[k-1].num}→${secs[k].num}` });
  }

  // 6) 重复二级标题（软）
  const h2 = {}; lines.forEach((ln, i) => { const m = ln.match(/^##\s+(.+?)\s*$/); if (m) (h2[m[1]] ||= []).push(i + 1); });
  for (const [t, ls] of Object.entries(h2)) if (ls.length > 1) issues.push({ level: 'WARN', line: ls[1], msg: `重复二级标题「${t}」×${ls.length}` });

  // 7) 题缺思路（软）
  const hasAns = /\*\*答案\*\*|答案[:：]|【答案】/.test(s);
  const hasSi = /思路/.test(s), hasStep = /步骤|答题要点/.test(s);
  if (hasAns && (!hasSi || !hasStep)) issues.push({ level: 'WARN', line: null, msg: `有题/答案但缺「思路」或「步骤/要点」分段（答案+思路+步骤或要点应齐）` });

  // 8) 答题步骤结构（软）：主行只写可照抄步骤；讲解用缩进引用(>)；禁 ↳ 假缩进；成品不出现复算/校验过程
  {
    const stepIdx = lines.findIndex(l => /^#{2,4}\s*答题步骤|\*\*答题步骤\*\*|答题步骤[:：]/.test(l));
    if (stepIdx >= 0) {
      let j = stepIdx + 1, steps = 0, expl = 0, teaching = 0, arrows = 0;
      while (j < lines.length && !/^\*\*/.test(lines[j].trim()) && !/^#{1,3}\s/.test(lines[j])) {
        const ln = lines[j];
        if (/^\s*\d+\./.test(ln)) { steps++; if (/(为什么|因为|依据|我们|注：|思路)/.test(ln)) teaching++; }
        else if (ln.includes('↳')) arrows++;
        else if (/^\s*>/.test(ln) || /^\s{2,}\S/.test(ln)) expl++;
        j++;
      }
      if (steps >= 3 && expl === 0) issues.push({ level: 'WARN', line: stepIdx + 1, msg: `答题步骤 ${steps} 步但无任何缩进讲解` });
      if (teaching > 0) issues.push({ level: 'WARN', line: stepIdx + 1, msg: `答题步骤主行混入教学词(${teaching}处)——主行只写可照抄步骤` });
      if (arrows > 0) issues.push({ level: 'WARN', line: stepIdx + 1, msg: `用「↳」假缩进(${arrows}处)——讲解应改为缩进引用(> 讲解：…)` });
    }
    if (/复算|校验[\/／]复算|\*\*校验\*\*/.test(s)) issues.push({ level: 'WARN', line: null, msg: '成品出现「复算/校验」等过程字样（教学资料不该有）' });
  }

  // 9) 题完整性（硬）：有答案无步骤且未标「简答」（题头标（简答）/答题要点 均认）
  {
    let inQ = false, start = -1, hasAns = false, hasSteps = false, isShort = false;
    const isHead = (l) => /^#{2,4}\s*(?:题(?![干号目])|例题|Q\s*\d+)|^\*\*(?:例|习题)(?!题)\s/.test(l);
    const isAnswer = (l) => /^#{2,4}\s*答案|\*\*答案\*\*|答案[:：]|^#{2,4}\s*答题要点|\*\*答题要点\*\*|答题要点[:：]/.test(l);
    const isStep = (l) => /^#{2,4}\s*答题步骤|\*\*答题步骤\*\*|\*\*步骤\*\*|^步骤[:：]/.test(l);
    const isShortMark = (l) => /（简答）|\(简答\)|（概念题）|\(概念题\)/.test(l);
    const flush = () => {
      if (!inQ) return;
      if (!hasAns) { issues.push({ level: 'HARD', line: start + 1, msg: '题无答案（非概念题必须给答案，缺则不得进成品）' }); return; }
      if (!hasSteps && !isShort) issues.push({ level: 'HARD', line: start + 1, msg: '题有答案但无答题步骤（非简答题必须给完整步骤；确为简答请标（简答））' });
    };
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (isHead(l)) { flush(); inQ = true; start = i; hasAns = hasSteps = isShort = false; }
      // 名单含「答题要点」——这是解题回执的分节名，比成品五模块多一个，故不与 EX_MODS 合并。
      else if (inQ && /^#{2,4}\s/.test(l) && !/^#{2,4}\s*(题干|综合思路|答题步骤|答题要点|答案|易错)\s*[（(]?/.test(l)) { flush(); inQ = false; continue; }
      if (!inQ) continue;
      if (isAnswer(l)) hasAns = true;
      if (isStep(l)) hasSteps = true;
      if (isShortMark(l)) isShort = true;
    }
    flush();
  }

  // 11) 裸 HTML 锚点（硬）：<a id="…"> 在多数 md 查看器里原样显形，禁；交叉链接 (#uN) 改纯文本
  {
    const anchorLines = [];
    lines.forEach((ln, i) => { if (/<a\s+id\s*=/.test(ln)) anchorLines.push(i + 1); });
    if (anchorLines.length) issues.push({ level: 'HARD', line: anchorLines[0], msg: `出现裸 HTML 锚点 <a id>×${anchorLines.length}（应删除，改用纯文本「见单元N」）: 行 ${anchorLines.slice(0,6).join(',')}` });
    if (/\]\(#[A-Za-z0-9_一-龥-]+\)/.test(s)) issues.push({ level: 'WARN', line: null, msg: '存在 (#…) 锚点式交叉链接（删锚点后会失效，改用纯文本「见单元N」）' });
  }

  // 知识点小节识别：新格式 `## 2.3 名称`（自然章号），兼容旧式 `## 单元3 · 名称`
  // 只认新格式「## 1.2 名称」；旧式「## 单元3 · 名称」不算合法小节（由 12a 判 HARD）
  const isSection = (ln) => /^##\s*\d+(?:\.\d+)*\.?\s+\S/.test(ln);
  const sectNum = (ln) => { const m = ln.match(/^##\s*(\d+(?:\.\d+)*)\.?\s+\S/); return m ? m[1] : null; };

  // 12) 标题禁内部词（硬）+ 章号连续（硬）
  {
    // 12a) 标题出现生产内部词（单元N / UNIT- / 区R / 块B / B1-B9）→ 硬：成品是给读者的
    const bad = [];
    lines.forEach((ln, i) => {
      if (!/^#{1,4}\s/.test(ln)) return;
      if (/单元\s*\d|UNIT-|区\s*R\s*\d|块\s*B\s*\d|(?:^|[^A-Za-z0-9+])B[1-9](?![0-9+A-Za-z])/.test(ln)) bad.push(i + 1);
    });
    if (bad.length) issues.push({ level: 'HARD', line: bad[0], msg: `标题出现生产内部编号（单元N / Bn / UNIT- / 区R）${bad.length} 处：成品标题应是知识点名（行 ${bad.slice(0,5).join(',')}）` });
    // 12b) 自然章号连续（如 2.1 → 2.2 → 3.1 的段号递增）
    const us = [];
    lines.forEach((ln, i) => { const n = sectNum(ln); if (n && n.includes('.')) us.push({ n, line: i + 1 }); });
    const major = (x) => +x.split('.')[0], minor = (x) => +x.split('.')[1];
    for (let k = 1; k < us.length; k++) {
      const a = us[k - 1], b = us[k];
      if (major(a.n) === major(b.n) && minor(b.n) !== minor(a.n) + 1)
        issues.push({ level: 'WARN', line: b.line, msg: `小节号不连续 ${a.n}→${b.n}` });
      if (major(b.n) < major(a.n))
        issues.push({ level: 'WARN', line: b.line, msg: `章号倒序 ${a.n}→${b.n}` });
    }
  }

  // 13) 题库表必须有全解（硬）：所有题都是「例题」（课件真题），一律给全解；
  //     实测坑：03 综合练习用「题号|题面」表列了 15 题但只详解 3 题 → 其余 12 题自练无法自检。
  //     判据只认字面「题号|题面」表头，避免误伤普通表格。
  {
    const hdr = lines.findIndex(l => /^\|\s*题号\s*\|\s*题面\s*\|/.test(l));
    if (hdr >= 0) {
      let rows = 0;
      for (let i = hdr + 1; i < lines.length; i++) {
        const l = lines[i];
        if (!/^\|/.test(l)) break;
        if (/^\|[\s:|-]+\|?\s*$/.test(l)) continue;       // 分隔行
        if (/^\|\s*(?:Q|题)\s*\d+/.test(l)) rows++;
      }
      // 与 rule 9 用同一题头识别：题号可是 Q1 / 习题3.2 / 例题：标题 / **例题**，不能只认纯数字
      const solved = lines.filter(l => /^#{2,4}\s*(?:题(?![干号目])|例题|Q\s*\d+)|^\*\*(?:例|习题)(?!题)\s/.test(l)).length;
      if (rows > solved) issues.push({ level: 'HARD', line: hdr + 1, msg: `题库表列了 ${rows} 题但只有 ${solved} 道全解（题＝例题须全解；无解请删表，概念题也须给答案）` });
    }
  }

  // 14) 体例：同文件单元标题层级一致（软）
  {
    const lv = new Set();
    lines.forEach(ln => {
      const m = ln.match(/^(#{1,4})\s*(\d+(?:\.\d+)*)\.?\s+\S/);
      if (!m) return;
      const depth = m[2].split('.').length;      // 1 → #，2 → ##，3 → ###
      const level = m[1].length;
      if (level !== depth) lv.add(`${m[2]} 用了 ${m[1]}`);
    });
    if (lv.size > 0) issues.push({ level: 'WARN', line: null, msg: `编号层级不匹配（段数应等#数）：${[...lv].slice(0,4).join('；')}` });
  }

  // 14b) 每节须有「承接上文」（软）：节首 600 字内应出现 承接/上一节/前文 之一。
  //     口径来自 cs-res-synth 十件套第 2 项（Merrill activation，每节必有）；
  //     实测 116 节里 3 节漏（本章小结/演进回顾类），复核也没抓——故给机械提示 + 复核判据兜。
  {
    const secs = [];
    lines.forEach((ln, i) => { const m = ln.match(/^##\s*\d+(?:\.\d+)+\s+\S/); if (m) secs.push(i); });
    const miss = [];
    for (let k = 0; k < secs.length; k++) {
      const end = k + 1 < secs.length ? secs[k + 1] : lines.length;
      const head = lines.slice(secs[k] + 1, end).join('\n').slice(0, 600);
      if (!/承接|上一节|前文|上文/.test(head)) miss.push(lines[secs[k]].replace(/^#+\s*/, '').slice(0, 28));
    }
    if (miss.length) issues.push({ level: 'WARN', line: null, msg: `${secs.length} 节里 ${miss.length} 节缺「承接上文」（节首 600 字内）；例：${miss.slice(0, 3).join('｜')}` });
  }

  // 15) 大段文字（软）：连续 >6 行「散文」（真正读起来的一坨）建议表格化/分点
  //     结构性行一律不算：代码围栏内、列表、表格、引用、标题、公式、分隔线、空行、
  //     各种编号写法（1. / 1） / （1） / (1) / ①..⑳）、树形图（├│└┌┐─）
  {
    const STRUCT = /^\s*(?:[-*+]\s|\d+[.)]\s|\d+[）)]|（\d+）|\(\d+\)|[①-⑳]|\||>|#{1,6}\s|\$\$|-{3,}|\s*$|[├│└┌┐┘┬┴┼─━])/;
    let run = 0, startLine = 0, reported = 0, inFence = false;
    const flush = () => {
      if (run > 6 && reported < 3) { issues.push({ level: 'WARN', line: startLine, msg: `大段连续散文 ${run} 行（建议改表格/图/分点）` }); reported++; }
      run = 0;
    };
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (/^\s*```/.test(l)) { inFence = !inFence; flush(); continue; }
      if (inFence) continue;                       // 围栏内的代码/图/伪码不算散文
      if (STRUCT.test(l)) { flush(); continue; }   // 结构性行：断开连续段
      if (l.trim().length < 40) { flush(); continue; } // 短行不可能构成"大段散文"
      if (run === 0) startLine = i + 1;
      run++;
    }
    flush();
  }

  // 16) 历史/人物/背景偏多（软）：非表格行的历史人物类词频过高
  {
    const HIST = /(世纪|公元|生卒|生平|学派|获.{0,4}奖|提出.{0,6}(概念|思想|定理)|年[，,]?\s*(提出|发明|创立|诞生))|(麦卡锡|明斯基|图灵|希尔勒|瑟尔|纽厄尔|西蒙|达尔文|霍兰)/;
    let hist = 0;
    lines.forEach(l => { if (!/^\s*\|/.test(l) && HIST.test(l)) hist++; });
    if (hist > 20) issues.push({ level: 'WARN', line: null, msg: `历史/人物类内容偏多（${hist} 行，非表格），统合应压缩为时间线表/≤2 句` });
  }

  // 17) 块首导航齐（软）：含单元的文件必须有 块全景 / 学习路径（命名统一，旧名「块结构图」不合规）
  // 范围＝**块成品**。旧判据借「## 页码对照表」认块（块成品必须带页码表）——2026-12-08 页码表从成品移除后，
  // 该借据随之失效（否则规则 17 恒不触发）。改用块的内禀特征认块：00 导览与合并件没有编号节，
  // 00 导览另有「课程全景」标题，两者都排除。
  const isOverview = /^#\s*.*课程全景|^##\s*课程全景/.test(s);
  const isMerged = /^#\s*(考点清单|术语表|溯源与缺口)/m.test(s);
  if (!isOverview && !isMerged && lines.some(l => isSection(l))) {
    if (!/^##\s*块全景\s*$/m.test(s)) issues.push({ level: 'WARN', line: null, msg: '缺「## 块全景」导航节（块首三件之一；旧名「块结构图」请改名）' });
    if (!/^##\s*学习路径\s*$/m.test(s)) issues.push({ level: 'WARN', line: null, msg: '缺「## 学习路径」导航节（块首三件之一：先学什么再学什么）' });
  }

  // 18) 学习路径顺序必须与正文同序（硬）：骨架没落地的机械判据
  //     旧版实测：节序与课件页序 1:1，学习路径只是开头一段导航文字、根本没驱动结构。
  //     只比「相对顺序」，不要求路径列全（可含本文档没有的节号，直接忽略）。
  if (/^##\s*学习路径\s*$/m.test(s)) {
    const bodyOrder = [];
    for (const ln of lines) { const n = sectNum(ln); if (n) bodyOrder.push(n); }
    if (bodyOrder.length >= 2) {
      const pathStart = lines.findIndex(l => /^##\s*学习路径\s*$/.test(l));
      let pathEnd = lines.length;
      for (let i = pathStart + 1; i < lines.length; i++) if (/^##\s/.test(lines[i])) { pathEnd = i; break; }
      // 只认「路径项的首个节号」：行文中「它是 1.8 设计方法的前提」这类**正向引用**不是顺序声明，
      // 全部收集会误杀（实测 01 的路径因此被判「1.8 在 1.5 之前」）。
      // 只认「路径列表项的首个节号」。刻意忽略列表外的行——主干路径常带一句
      // 「时间紧时按 A 级优先：4.2 → 4.4 → …」的**另一套排序**，把它算进来必误杀。
      const pathNums = [];
      let sawItem = false;
      for (let i = pathStart + 1; i < pathEnd; i++) {
        const item = lines[i].match(/^\s*(?:\d+[.、)]|[-*+])\s+(.*)$/);
        if (!item) continue;
        sawItem = true;
        const m = item[1].match(/(\d+(?:\.\d+)+)/);
        if (!m) continue;
        const num = m[1];
        if (bodyOrder.includes(num) && !pathNums.includes(num)) pathNums.push(num);
      }
      if (!sawItem) {   // 路径写成一整句散文时（无列表标记），退回「每行首个节号」
        for (let i = pathStart + 1; i < pathEnd; i++) {
          const m = lines[i].match(/(\d+(?:\.\d+)+)/);
          if (!m) continue;
          const num = m[1];
          if (bodyOrder.includes(num) && !pathNums.includes(num)) pathNums.push(num);
        }
      }
      const idx = pathNums.map(n => bodyOrder.indexOf(n));
      let bad = -1;
      for (let k = 1; k < idx.length; k++) if (idx[k] < idx[k - 1]) { bad = k; break; }
      if (bad > 0) {
        issues.push({ level: 'HARD', line: pathStart + 1,
          msg: `学习路径顺序与正文节序不一致：路径里「${pathNums[bad - 1]}」在「${pathNums[bad]}」之前，正文却是「${pathNums[bad]}」在前（骨架没驱动结构；改路径顺序或改正文顺序）` });
      }
    }
  }

  // 20) 同一二级节「直属」的易错形态必须一致（硬）
  //     只在**同一个 ## 节内、且不被 ### 子节包裹**的行之间比较：
  //     单元级的 `**易错**` 与「### 例题」内部的 `**易错**` 标签都是加粗形态（2026-12-15 例题体例），例题意错在子节内不计——
  //     首版把两者放一起比，在真实成品上误杀 3 个文件（审计 P0 指出）。
  {
    const mixed = [];
    const secs = [];
    let s2 = null, sub2 = false;
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      if (/^## /.test(ln)) { s2 = { bold: 0, head: 0, line: i + 1, title: ln.slice(3, 30) }; secs.push(s2); sub2 = false; continue; }
      if (/^### /.test(ln)) { sub2 = true; continue; }
      if (!s2 || sub2) continue;
      if (/^\*\*易错\*\*/.test(ln)) s2.bold += 1;
      else if (/^#{3,4}\s*易错\s*$/.test(ln)) s2.head += 1;
    }
    for (const c of secs) if (c.bold > 0 && c.head > 0) mixed.push(`L${c.line}「${c.title}」`);
    if (mixed.length) {
      issues.push({ level: 'HARD', line: null, msg: `同一节内「易错」形态混用（**易错** 与 ####/### 易错）：${mixed.slice(0, 3).join('；')}（体例键须统一；例题内部的易错标签属层级跟随，不计）` });
    }
  }

  // 21) 控制字符（硬）：写文件时被吞成 C0 控制符的转义（实测 `\approx` 变 \x07），
  //     渲染时整段公式静默缺字，人眼要逐字比对才发现。
  {
    const bad = [];
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g);
      if (m) bad.push({ line: i + 1, codes: [...new Set(m.map(c => 'x' + c.charCodeAt(0).toString(16).padStart(2, '0')))].join(',') });
    }
    if (bad.length) issues.push({ level: 'HARD', line: bad[0].line, msg: `出现 C0 控制字符 ${bad.length} 行（${bad.slice(0,4).map(b => 'L' + b.line + ':' + b.codes).join(' ')}）——多为转义被吞，公式会静默缺字` });
  }

  // 22) 答题步骤编号必须连续（硬）：跳号＝中间步骤被删或粘贴错位
  {
    let inSteps = false, expect = 0;
    const jumps = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      // 2026-12-15：例题模块改加粗标签后，`**答题步骤**` 不是标题——旧写法只看 `^#{2,4}` 会漏，规则静默失效。
      // 标题分支兼认两种体例（旧 #### / 新 **答题步骤**）；模块标签切换时同样重置 expect。
      if (/^#{2,4}\s/.test(l) || isExMod(l)) { inSteps = /答题步骤/.test(l); expect = 0; continue; }
      if (!inSteps) continue;
      const m = l.match(/^\s*(\d+)[.、)]\s+\S/);
      if (!m) continue;
      const n = +m[1];
      // 编号回落到 1：视为步骤块内嵌的子清单（「读法三条」这类），停止校验本块后续编号。
      if (n === 1 && expect > 1) break;
      expect += 1;
      if (n !== expect) { jumps.push(`L${i + 1} 期望 ${expect} 实得 ${n}`); expect = n; }
    }
    if (jumps.length) issues.push({ level: 'HARD', line: null, msg: `答题步骤编号跳号/重号：${jumps.slice(0,4).join('；')}` });
  }

  // 39) 裸 * 被当强调（WARN，未校准）：运算式裸写 A*B 会被 Markdown 当强调，渲染成斜体/变色
  //     （实测 04 流水线 A*B + A*C*D 整段变蓝）。排除 $$..$$、$..$、行内代码、加粗 **、转义 \*；
  //     再要求「≥2 个 *」且至少一个与拉丁字母/数字相邻（中文强调 *重复* 的 * 邻 CJK/标点，不误报）。
  {
    const hits = [];
    let inDisp = false;
    lines.forEach((ln, i) => {
      if (/^\s*```/.test(ln)) return;
      let t = ln;
      if (inDisp) { const k = t.indexOf('$$'); if (k < 0) return; t = t.slice(k + 2); inDisp = false; }
      t = t.replace(/\$\$[\s\S]*?\$\$/g, '');
      if ((t.match(/\$\$/g) || []).length % 2 === 1) { const k = t.indexOf('$$'); if (k >= 0) t = t.slice(0, k); inDisp = true; }
      t = t.replace(/\$[^$]*\$/g, '').replace(/`[^`]*`/g, '').replace(/\\\*/g, '').replace(/\*\*/g, '');
      const all = (t.match(/\*/g) || []).length;
      if (all < 2) return;
      if (!/\*[A-Za-z0-9]/.test(t)) return; // 只认「* 紧跟拉丁字母/数字」＝能当开标记；`A* 算法`/`A*算法` 的 * 后是空格/CJK 不开标记，不误报
      hits.push(i + 1);
    });
    if (hits.length) issues.push({ level: 'WARN', line: hits[0], msg: `裸 \`*\`（如 A*B）会被 Markdown 当强调、渲染成斜体/变色（${hits.length} 行：L${hits.slice(0, 5).join('/L')}${hits.length > 5 ? ' …' : ''}）——运算式用 \`$…$\` 包住或乘号用 \`×\`` });
  }

  // SUSPECT 按稳定 rule ID 聚合（2026-12-18 审计 P1：不许从 msg 反推类别——标签/标题不同就分家）。
  // 每个 push 点显式带 rule: 'S1'|'S23'|'S25'|'S46'|'S50'；HARD/WARN/INFO 不聚合。
  const aggregated = [];
  const suspectGroups = new Map();
  for (const it of issues) {
    if (it.level !== SUSPECT) { aggregated.push(it); continue; }
    const key = it.rule || 'S?'; // 稳定 ID；无 rule 的 SUSPECT 归 S? 暴露出来，别静默
    if (suspectGroups.has(key)) {
      const g = suspectGroups.get(key);
      g.lines.push(it.line); g.count++;
    } else {
      const g = { ...it, lines: [it.line], count: 1 };
      suspectGroups.set(key, g); aggregated.push(g);
    }
  }
  for (const g of suspectGroups.values()) {
    if (g.count <= 1) continue; // 单条（规则46/50 本就自带行号表）原样保留，别把「N 处」和行号吃掉
    const nums = [...new Set(g.lines.filter(x => x != null))];
    const suffix = ` 共 ${g.count} 行${nums.length ? '（L' + nums.slice(0, 8).join('/L') + (nums.length > 8 ? ' …' : '') + '）' : ''}`;
    g.msg = g.msg.trim() + suffix;
  }
  const hard = aggregated.filter(x => x.level === 'HARD').length;
  const suspect = aggregated.filter(x => x.level === SUSPECT).length;
  const info = aggregated.filter(x => x.level === 'INFO').length;
  const warn = aggregated.length - hard - suspect - info;
  hardTotal += hard; suspectTotal += suspect; warnTotal += warn; infoTotal += info;
  report.push({ file: n, hard, suspect, warn, info, issues: aggregated });
}


// 19) 目录内节号主号不得跨文件重复（硬）：跨文件交叉引用会变成歧义。
//     实测：一份成品里 01 用 1.x、05 也用 1.x（另一章的节），06 又用 5.x——
//     「见 1.5」在 01 是 Flynn 分类、在 05 是三条技术途径，读者无法判断。
if (files.length > 1) {
  const owner = new Map();
  const dup = [];
  for (const file of files) {
    const t = fs.readFileSync(file, 'utf8');
    const majors = new Set();
    for (const ln of t.split('\n')) {
      const m = ln.match(/^##\s*(\d+)\.\d+/);
      if (m) majors.add(m[1]);
    }
    for (const maj of majors) {
      if (owner.has(maj)) dup.push(`${maj}.x 同时出现在 ${owner.get(maj)} 与 ${path.basename(file)}`);
      else owner.set(maj, path.basename(file));
    }
  }
  if (dup.length) {
    report.push({ file: '(目录级)', hard: 1, warn: 0, issues: [{
      level: 'HARD', line: null,
      msg: `节号主号跨文件重复：${dup.slice(0, 4).join('；')}（交叉引用会歧义；各文件节号前缀应与文件序号一致）`,
    }] });
    hardTotal += 1;
  }
}

// 41) 00 与成品目录的 .md 链接必须一一对应（全硬）：悬空=HARD、孤文件=HARD（由来见 cs-lessons L180：
//     孤文件判得准却待在 WARN 档、被转述成条数照样交付，故升档）。`考点清单.md`/`溯源与缺口.md`
//     两种落位都合法——不钉目录，只钉不变式：00 链到的必须存在；成品目录里的必须被 00 链到。
if (st.isDirectory() && files.length > 1) {
  const idx = files.find(f => /^00-.*\.md$/.test(path.basename(f)));
  if (idx) {
    const t00 = fs.readFileSync(idx, 'utf8');
    const linked = new Set();
    for (const m of t00.matchAll(/\[[^\]]*\]\(([^)\s]+\.md)\)/g)) {
      const raw = m[1];
      let abs = path.resolve(path.dirname(idx), raw);
      try { abs = path.resolve(path.dirname(idx), decodeURI(raw)); } catch { /* 非法转义按原串 */ }
      if (!fs.existsSync(abs)) {
        report.push({ file: path.basename(idx), hard: 1, warn: 0, issues: [{ level: 'HARD', line: null, msg: `00 里的 .md 链接悬空：${raw}（同目录相对路径，且文件要真的落盘）` }] });
        hardTotal += 1;
      } else linked.add(path.basename(abs));
    }
    const orphans = files.map(f => path.basename(f)).filter(n => n !== path.basename(idx) && !linked.has(n));
    if (orphans.length) {
      // 孤文件＝读者打不开的交付物，机械判得准；判得准的结构缺陷不能待在 WARN 档（cs-lessons L180）。
      report.push({ file: '(目录级)', hard: 1, warn: 0, issues: [{ level: 'HARD', line: null, msg: `成品目录里有 ${orphans.length} 个 .md 没被 00 链到（交付里的孤文件）：${orphans.slice(0, 6).join(' / ')}——要么在 00 补链接，要么移出成品目录` }] });
      hardTotal += 1;
    }
  }
}

// 42) 00 承诺的「标注记号」必须在正文里真的出现（WARN，未校准）。由来见 cs-lessons L171：
//     00 承诺「推导补全」记号、正文 grep 零命中——导览承诺 vs 正文落地脱节，此前无规则在查。
// 目录级跑时自己找 00；单文件跑时靠 `--index=<00路径>` 显式给（统合写完 00 就能自查，
// 不用等到协调收口那一次——见 cs-lessons L171 的审计项：只留收口一次＝承诺落空照样交付）。
const argIdx = args.find(a => a.startsWith('--index='));
const explicitIdx = argIdx ? argIdx.slice('--index='.length) : null;
// `--index` 给了却读不到 → **必须明确报错并退出（exit 2）**，不能抛 ENOENT 栈、更不能静默跳过。
// 理由：静默跳过时输出跟「跑了且干净」一模一样，而模型发现带 --index 容易崩，最省事的做法
// 就是去掉它重跑——正好回到「规则 42 恒不触发」的原状（2026-11-24 审计 P1 实测）。
if (explicitIdx && !fs.existsSync(explicitIdx)) {
  console.error(`✗ --index 指向的文件不存在：${explicitIdx}`);
  console.error('  （规则 42 未运行——别当成通过。目录模式可省略 --index，会自动找 00-*.md。）');
  process.exit(2);
}
if (explicitIdx || (st.isDirectory() && files.length > 1)) {
  const idx = explicitIdx || files.find(f => /^00-.*\.md$/.test(path.basename(f)));
  if (idx) {
    const t00 = fs.readFileSync(idx, 'utf8');
    // 只认「看到『X』的标注/标记/记号」这类明确的记号承诺，不把泛引号当承诺。
    const promised = new Set();
    for (const m of t00.matchAll(/[「『]([^」』]{2,20})[」』]\s*的\s*(?:标注|标记|记号)/g)) promised.add(m[1]);
    if (promised.size) {
      const others = files.filter(f => f !== idx).map(f => ({ n: path.basename(f), t: fs.readFileSync(f, 'utf8') }));
      const missing = [...promised].filter((k) => !others.some((o) => o.t.includes(k)));
      if (missing.length) {
        // 目录级跑时 00 已在文件循环里出过一条 report；并到那一条上，不新开一条（否则同一文件出现两次）。
        const existing = report.find(r => r.file === path.basename(idx));
        const issue = { level: 'WARN', line: null, msg: `00 承诺了 ${missing.length} 个正文标注记号，但正文一次都没出现：${missing.map((k) => `「${k}」`).join(' / ')}——要么在正文按承诺标注，要么把 00 这句改成「补全项集中记在溯源与缺口」` };
        if (existing) { existing.issues.push(issue); existing.warn += 1; }
        else report.push({ file: path.basename(idx), hard: 0, warn: 1, issues: [issue] });
        warnTotal += 1;
      }
    }
  }
}

// —— 规则 45（WARN，未校准）：跨块引用必须「节号＋标题」成对，且能在目标块成品里对上。
// 由来见 cs-lessons L177/L159：规则在 persona 里早写了、但没有任何执行点——实测计网 06 五处
// 跨块节号全错（标题对、节号错），承接语把读者指到别的节。规则在、无人核＝等于没有。
//
// 判据刻意**不要求节号稳定**（节号会随重构重排）：只要求「节号存在」且「标题前 6 字互相包含」。
// 裸引用（只写 `B5 5.3` 不带标题）判**不可核**——强制补标题后覆盖率才能从 2/6 升到 6/6。
// 只在**目录模式**跑（跨块核对需要看见全部块）；单文件模式没有他块成品可比。
if (st.isDirectory() && files.length > 1) {
  const heads = new Map();   // 块号 -> Map(节号 -> 标题)
  for (const f of files) {
    const m = /^(\d{2})-/.exec(path.basename(f));
    if (!m) continue;
    const blk = Number(m[1]);
    const map = new Map();
    for (const h of fs.readFileSync(f, 'utf8').matchAll(/^## +(\d+(?:\.\d+)+) +(.+)$/gm)) map.set(h[1], h[2].trim());
    heads.set(blk, map);
  }
  const TITLE_REF = /B(\d+)\s*的?\s*(\d+(?:\.\d+){1,2})\s*[「『]([^」』]{2,30})[」』]/g;
  const BARE_REF = /B(\d+)\s*的?\s*(\d+(?:\.\d+){1,2})(?![0-9.「『])/g;
  for (const f of files) {
    const name = path.basename(f);
    const txt = fs.readFileSync(f, 'utf8');
    const bad = [], bare = [];
    for (const m of txt.matchAll(TITLE_REF)) {
      const blk = Number(m[1]), num = m[2], claim = m[3];
      const map = heads.get(blk);
      if (!map) continue;                       // 目标块不在本目录：不判（可能引用别的课程）
      const real = map.get(num);
      if (!real) { bad.push(`B${blk} ${num}「${claim}」→ 该块无 ${num} 节`); continue; }
      const a = claim.slice(0, 6), b = real.slice(0, 6);
      if (!a.includes(b) && !b.includes(a)) bad.push(`B${blk} ${num}「${claim}」→ 实际是「${real}」`);
    }
    // 带标题形态覆盖掉的字符区间先挖掉，再扫裸引用——否则 `B5 5.5.6「标题」` 会同时算进两边（实测重复计数）。
    let masked = txt;
    for (const m of txt.matchAll(TITLE_REF)) masked = masked.replace(m[0], ' '.repeat(m[0].length));
    const bareBad = [], bareOk = [];
    for (const m of masked.matchAll(BARE_REF)) {
      const blk = Number(m[1]), num = m[2];
      const map = heads.get(blk);
      if (!map) continue;                       // 目标块不在本目录：不判
      if (map.has(num)) bareOk.push(`B${blk} ${num}`); else bareBad.push(`B${blk} ${num}`);
    }
    // 三档，按「能不能机械判」分层——别把可判的和判不了的混成一个数：
    //   45a WARN：带标题但对不上（节号不存在 或 标题不符）＝真错，读者会被指到别的节。
    //   45b WARN：裸引用且**节号不存在**＝同样真错，纯机械可判（计网 B5 5.2.5 正是这一档）。
    //   45c INFO：裸引用但节号存在——存在性对了，只是没法核「是不是想指那一节」，软提醒。
    // 分层的理由：`00` 块导航表里有 `B4 4.1` 这类结构性引用，节号本来就对；
    // 一律 WARN 会把它们算成假警报。现存样本＝模拟测试课 00 的 3 条裸引用（B1 1.1/B2 2.1/B4 4.1，节号全对）。
    const issues = [];
    let info = 0;
    if (bad.length) issues.push({ level: 'WARN', line: null, msg: `跨块引用 ${bad.length} 处对不上：${bad.join('；')}——按目标块成品的真实节号与标题改` });
    if (bareBad.length) issues.push({ level: 'WARN', line: null, msg: `跨块引用 ${bareBad.length} 处节号不存在：${[...new Set(bareBad)].join('、')}——查目标块成品的真实节号` });
    if (bareOk.length) {
      issues.push({ level: 'INFO', line: null, msg: `跨块引用 ${new Set(bareOk).size} 处只写节号没带标题（${[...new Set(bareOk)].slice(0, 6).join('、')}${new Set(bareOk).size > 6 ? ' 等' : ''}）——存在性已核过，带标题才能核「是不是想指那一节」` });
      info = 1;
    }
    if (!issues.length) continue;
    const existing = report.find((r) => r.file === name);
    if (existing) { existing.issues.push(...issues); existing.warn += issues.filter((x) => x.level === 'WARN').length; existing.info = (existing.info || 0) + info; }
    else report.push({ file: name, hard: 0, warn: issues.filter((x) => x.level === 'WARN').length, info, issues });
    warnTotal += issues.filter((x) => x.level === 'WARN').length;
    infoTotal += info;
  }
}

if (asJson) { console.log(JSON.stringify({ target, files: report.length, hardTotal, suspectTotal, warnTotal, infoTotal, report }, null, 2)); }
else {
  for (const r of report) {
    const tag = r.hard ? `HARD×${r.hard}` : 'HARD 0';
    const stag = r.suspect ? ` | SUSPECT×${r.suspect}` : '';
    const itag = r.info ? ` | INFO×${r.info}` : '';
    console.log(`\n■ ${r.file}  [${tag}${stag} | WARN×${r.warn}${itag}]`);
    for (const it of r.issues) console.log(`  ${it.level === 'HARD' ? '✗' : it.level === SUSPECT ? '?' : it.level === 'INFO' ? 'ℹ' : '·'}${it.rule ? ' [' + it.rule + ']' : ''} L${it.line ?? '-'} ${it.msg}${it.excerpt ? '  « ' + it.excerpt + ' »' : ''}`);
    if (!r.issues.length) console.log('  ✓ 无问题');
  }
  const st = suspectTotal ? ` | SUSPECT ${suspectTotal}（不计入 PASS 判定，交复核逐条做实）` : '';
  console.log(`\n==== 合计: 文件 ${report.length} | HARD ${hardTotal}${st} | WARN ${warnTotal}${infoTotal ? ` | INFO ${infoTotal}（不计入 PASS 判定）` : ''} → ${hardTotal ? 'FAIL（有硬问题，不得交付）' : 'PASS（无硬问题）'} ====`);
}
process.exit(hardTotal ? 1 : 0);
