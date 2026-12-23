// 交接回执 · 声明式规格（唯一真相：字段清单只在这里，persona/文档只引用 kind）
// 维护见 docs/handoff-receipts.md。改规格只动本文件；引擎 tools/handoff/engine.mjs 通用。
//
// 字段类型：
//   id      短标识（≤40，无换行）
//   int     整数
//   range   页段 "p14-p15" / "1-85" / "无"
//   enum    枚举 values
//   text    单行文本（≤max）
//   md      多行文本（≤max）
//   path    路径串；exists:true 时须存在
//   paths   path 数组；exists:true 时每个须存在
//   list    字符串数组（每项≤max）
//   bool    布尔
//   rows    数组，每行按 row 子规格（未知列拒收）
// content:true 的字段免"指令防火墙"，只限长。

export const SCHEMAS = {
  'F1-collect': {
    from: 'coord', to: 'collector', mode: 'fill',
    fields: {
      region:     { type: 'id', required: true },
      mode:       { type: 'enum', values: ['一次读完'], required: true },
      course:     { type: 'text', max: 80, required: true },
      page_range: { type: 'range', multi: true, required: true },
      overlap:    { type: 'range', allowNone: true, multi: true, required: true },
      files:      { type: 'paths', exists: true, required: true },
      out:        { type: 'path', required: true },
      // 初界＝首次派工（概览与细采在同一回合里做完，不再有「等邻区放行」）；
      // 定界＝只有需要改页段时才发（含扩/缩），一次为限；补采＝补卡。
      // 旧名 概览/细采 编码的是已删掉的「放行门」两段式，改名避免「枚举说两轮、persona 说一轮」。
      phase:      { type: 'enum', values: ['初界', '定界', '补采'], required: false },
      debug:      { type: 'path', required: false },
    },
  },

  'F2-synth': {
    from: 'coord', to: 'synth', mode: 'fill',
    fields: {
      block:         { type: 'id', required: true },
      block_name:    { type: 'text', max: 40, required: true },
      page_range:    { type: 'range', multi: true, required: true },
      cards:         { type: 'paths', exists: true, required: true },
      extra:         { type: 'paths', exists: true, required: false },
      section_list:  { type: 'path', exists: true, required: true },
      out:           { type: 'path', required: true },
      core_question: { type: 'text', max: 60, required: true },
      cross_block_note: { type: 'text', max: 200, required: false },
      debug:         { type: 'path', required: false },
    },
  },

  'F3-solve': {
    from: 'synth', to: 'solve', mode: 'fill',
    fields: {
      block:     { type: 'id', required: true },
      unit:      { type: 'id', required: true },
      questions: { type: 'rows', required: true, min: 1, row: {
        no:   { type: 'id', required: true },
        page: { type: 'range', multi: true, required: true },
      } },
      cards:     { type: 'paths', exists: true, required: true },
      // stem 必填＝从 schema 层杜绝「解题自行出题」：统合必须从卡片里把题干提取出来交付。
      // 本块根本没题时不该唤醒解题（cards 无题 → 不 emit F3）。实测事故：stem 留空后，
      // 解题的「可按课件同类题型扩写变式」条款被当成授权，b6 一个零课件题的块产出了 8 道自拟题。
      stem:      { type: 'md', max: 2000, content: true, softBan: true, required: true },
      // figures：本题要用的课件图，填**图号**（`<区号>-U<n>-f<k>`，卡片 `[图] 图号=` 的原值），不是文件路径。
      // 为什么不能是路径：裁图改成「入选图定表后才按需裁」，而设计阶段就要派 F3——那时盘上还没有 FIG-*.png，
      // 路径式 exists:true 必假 → 带图例题的 F3 根本发不出去（管线卡死），退成 ["无"] 又静默丢图。
      // 必填＋allowNone：每道题都得表态——有图给图号数组，真没图给 `["无"]`（缺字段/空数组/哨兵混用都拒收）。
      figures:   { type: 'list', max: 24, min: 1, allowNone: true, required: true },  // list.max＝单条长度、list.min＝条数
      answer:    { type: 'md', max: 2000, content: true, required: false },
      // out 一律＝**本回执自己的路径**（派单回执），不是解题产物路径；产物路径由 unit 决定。
      // 实测 B1 统合把 out 写成 solve-to-synth-*.md，派单没落盘、spawn 指错文件 → crosscheck 判自解嫌疑。
      extra:     { type: 'paths', exists: true, required: false },
      out:       { type: 'path', required: true },
      debug:     { type: 'path', required: false },
    },
  },

  'F4-verify': {
    from: 'synth', to: 'verify', mode: 'fill',
    fields: {
      block:        { type: 'id', required: true },
      block_name:   { type: 'text', max: 40, required: true },
      page_range:   { type: 'range', multi: true, required: true },
      product:      { type: 'path', exists: true, required: true },
      cards:        { type: 'paths', exists: true, required: true },
      source_pdfs:  { type: 'paths', exists: true, required: true },
      section_list: { type: 'path', exists: true, required: true },
      // 复核三轮（2026-11-26 用户口径）：预审(r1 按体量适应抽检) → 确认(r2 核 r1 items＋单一目标抽取)
      // → 裁决(r3 核 r2 items 并下终局决断)。裁决 FAIL 即终局，不再有第四轮。
      // 旧的「补核／增量」仍不复用——那是审计删掉的重名状态。
      // **必填**：缺它则 requiredWhen 不触发、判据④「预审后成品被改」整条被跳过（2026-11-24 审计 P1：
      // 把 stale-pre 样本的 phase 删掉，整行判据消失、只剩「未填 phase 1」，读起来像从没跑过）。
      // 只对 emit 生效（check 不追溯，见 engine.mjs validateFacts 的 strict）。
      phase:        { type: 'enum', values: ['预审', '确认', '裁决'], required: true },
      // **预审轮**填：回执声明「我交给复核的是这个版本」。crosscheck 拿它比 R3 实际读到的 sha，
      // 不等＝回执发出后成品又被动过（演练实测 B3：预审发出 13 秒后又改了一遍 md）。
      // **确认轮不填**：那一轮的判据是「发出时刻 ≥ 产物最后修改时刻」（md ＋ 入选图列出的 figures），
      // 不比 sha——修复落在图上时 md 不动、sha 不变，比 sha 会把「改了图」判成「没改」。
      // 历史回执里有确认轮带 sha 的，本工具不再采集也不再要求（2026-11-24 审计 P2 纠口）。
      // **预审轮必填**（requiredWhen，emit 直接拦）——没有它，判据④「预审后成品被改」无从取证：
      // 实测 30 份预审 F4 里 26 份缺该字段，判据④ 在 5/6 课覆盖率 0（2026-11-24 审计 P2）。
      product_sha:  { type: 'text', max: 80, required: false, requiredWhen: { field: 'phase', equals: '预审' } },
      debug:        { type: 'path', required: false },
    },
  },

  // F5/R5 裁图轮：图不在细采时全裁，而是等统合「入选图」定表后按需派（只裁会被用到的）。
  // 不并入 F1/R1：那是「读一个页段、交一批卡」，裁图是「只读这些页的图、回填卡」——
  // 合成一个 kind 会让 phase 语义四不像，且 R1 的 units/coverage 字段与裁图无关。
  'F5-fig': {
    from: 'coord', to: 'collector', mode: 'fill',
    fields: {
      region:  { type: 'id', required: true },
      block:   { type: 'id', required: true },
      // 图号＝<区号>-U<n>[-<子>]-f<k>，与卡里 `图号=` 一字不差；区号在编号里，协调按首个 - 分组。
      figures: { type: 'list', max: 40, min: 1, required: true },
      cards:   { type: 'paths', exists: true, required: true },
      out:     { type: 'path', required: true },
      debug:   { type: 'path', required: false },
    },
  },

  'R5-fig': {
    from: 'collector', to: 'coord', mode: 'fill',
    fields: {
      region:    { type: 'id', required: true },
      block:     { type: 'id', required: true },
      requested: { type: 'int', required: true },
      cropped:   { type: 'int', required: true },
      // 只报失败项：裁好的图在哪由卡里的 `文件=` 说（卡是唯一真相，避免两本账）；
      // 协调据此报「实裁 K」并记台账，不转统合——统合自己按盘上文件判到没到。
      failed:    { type: 'rows', required: false, row: {
        figure: { type: 'id', required: true },
        reason: { type: 'text', max: 200, content: true, required: true },
      } },
      gaps:      { type: 'text', max: 400, content: true, required: false },
    },
  },

  'R1-collect': {
    from: 'collector', to: 'coord', mode: 'fill',
    fields: {
      region:      { type: 'id', required: true },
      src_kind:    { type: 'enum', values: ['主线', '横向元信息', '配套材料', '普通'], required: true },
      units:       { type: 'int', required: true },
      // 本回执＝「文本卡全部完成、图还没裁」：裁图改成按需（统合选出 入选图 才派），
      // 所以这里必须有候选图张数，否则协调不知道后面还有一批图要等、也无法报「候选/入选/实裁」。
      figs_pending:{ type: 'int', required: true },
      overview:    { type: 'path', exists: true, required: true },
      cards:       { type: 'path', exists: true, required: true },
      signal_cards:{ type: 'paths', exists: true, required: false },
      readability: { type: 'rows', required: true, min: 1, row: {
        file:  { type: 'id', required: true },
        grade: { type: 'enum', values: ['good', 'fair', 'unusable'], required: true },
      } },
      unread:      { type: 'text', max: 120, required: true },
      gaps:        { type: 'text', max: 400, content: true, required: false },
    },
  },

  // R2-solve：模板校验式（长内容，脚本只校验 md 分节，不生成）
  'R2-solve': { from: 'solve', to: 'synth', mode: 'validate',
    // 「图」是可选分节（persona 要求放在「题干」之后：图名＋一句说明＋属于第几步）。
    // 不在白名单里时，按 persona 写的回执会被判「未知分节」而整份退回——实测无人报错是因为
    // 模型恰好写成 `### 图`（h3），没被 `^##` 解析到；照 persona 写 `## 图` 就挂。
    sections: ['题干', '图', '综合思路', '答题步骤', '答题要点', '答案', '易错'] },

  'R3-verify': {
    from: 'verify', to: 'synth', mode: 'fill',
    fields: {
      block:   { type: 'id', required: true },
      verdict: { type: 'enum', values: ['PASS', 'FAIL'], required: true },
      // 未跑 ≠ 零发现：completed＝三条硬判据＋lint＋抽样都有结论；budget-stopped＝任一项没核完。
      // status≠completed 不得判 PASS；PASS 却缺 status → receipt-crosscheck 判未裁定（exit 1），FAIL 缺 status 仅软报。
      status:  { type: 'enum', values: ['completed', 'budget-stopped'], required: false },
      C:       { type: 'enum', values: ['ok', 'ng'], required: true },
      F:       { type: 'enum', values: ['ok', 'ng'], required: true },
      items:   { type: 'rows', required: false, row: {
        axis:    { type: 'enum', values: ['C', 'F'], required: true },
        loc:     { type: 'text', max: 120, required: true },
        problem: { type: 'text', max: 300, content: true, required: true },
        basis:   { type: 'text', max: 200, content: true, required: true },
        suggest: { type: 'text', max: 200, content: true, required: false },
      } },
      passed:  { type: 'list', max: 80, content: true, required: false },
      // SUSPECT 做实留痕（2026-12-18 审计 P1）：lint 报出的字串型嫌疑必须逐条落 verdict+basis。
      // 稳定 ID 取 check.mjs 的 rule（S1/S23/S25/S46/S50），与收口-check.txt 的 [Sxx] 对齐。
      // 无此字段＝没做实；crosscheck 按收口-check.txt 的 SUSPECT 规则集核覆盖（缺一条即未裁定）。
      suspect_disposition: { type: 'rows', required: false, row: {
        rule:    { type: 'enum', values: ['S1','S23','S25','S46','S50','S?'], required: true },
        loc:     { type: 'text', max: 80, required: true },
        verdict: { type: 'enum', values: ['成立','不成立'], required: true },
        basis:   { type: 'text', max: 200, content: true, required: true },
      } },
      round:   { type: 'int', required: false },
      // 预审轮记成品 sha256，两个用途：① 对账「统合声明交的那版 == 复核实际读的那版」；
      // ② 免确认轮判据的**第二半证据**（主判是产物最后修改时刻；sha 不单独决定，但**不符即否决**——
      // 防 cp -p / touch -r 把 mtime 停在过去。修复只落在图上时 md 的 sha 不变，故 sha 也判不了「有没有改图」）。
      product_sha: { type: 'text', max: 80, required: false },
      // 抽样可审计：防止再把「抽样处数」读成「单元百分比」而扩成全量（B4 实测 29.5min/轮）
      sampled: { type: 'list', max: 80, content: true, required: false },
    },
  },

  'R4-synth': {
    from: 'synth', to: 'coord', mode: 'fill',
    fields: {
      block:          { type: 'id', required: true },
      units:          { type: 'int', required: true },
      words:          { type: 'int', required: true },
      figs:           { type: 'int', required: true },
      product:        { type: 'path', exists: true, required: true },
      verify:         { type: 'enum', values: ['PASS', 'FAIL'], required: true },
      coverage_x:     { type: 'int', required: true },
      coverage_y:     { type: 'int', required: true },
      gaps:           { type: 'text', max: 400, content: true, required: false },
      summary_定位:   { type: 'text', max: 120, content: true, required: true },
      summary_主线:   { type: 'text', max: 120, content: true, required: true },
      summary_入口:   { type: 'text', max: 120, content: true, required: true },
      terms:          { type: 'text', max: 200, content: true, required: true },
    },
  },
  'D-audit': {
    from: 'dev', to: 'audit', mode: 'fill',
    fields: {
      changed_files: { type: 'list', max: 200, content: true, required: true },
      known_risks:   { type: 'list', max: 200, content: true, required: false },
      goal:          { type: 'text', max: 400, required: true },
    },
  },

  'R-audit': {
    from: 'audit', to: 'dev', mode: 'fill',
    fields: {
      verdict: { type: 'enum', values: ['PASS','FAIL'], required: true },
      items: { type: 'rows', required: false, row: {
        level:   { type: 'enum', values: ['P0','P1','P2'], required: true },
        file:    { type: 'text', max: 120, required: true },
        line:    { type: 'text', max: 20, required: false },
        problem: { type: 'text', max: 300, content: true, required: true },
        basis:   { type: 'text', max: 200, content: true, required: true },
        suggest: { type: 'text', max: 200, content: true, required: true },
      } },
      uncovered: { type: 'list', max: 200, content: true, required: true },
      summary:   { type: 'text', max: 600, content: true, required: false },
      // 审计员的自定预算（persona 要求开工时定一个时长/调用数、超了先缩减范围）。原先 persona
      // 写「写进 R-audit.timing」但 schema 没这个字段，等于让人写不进去——补上，别让好制度悬空。
      timing:    { type: 'md', max: 600, required: false },
    },
  },

  'D-grade': {
    from: 'dev', to: 'grade', mode: 'fill',
    fields: {
      product:          { type: 'path', exists: true, required: true },
      meta:             { type: 'path', exists: true, required: true },
      baseline:         { type: 'path', exists: true, required: false },
      process:          { type: 'paths', exists: true, required: false },
      collection_rerun: { type: 'bool', required: false },
      timing:           { type: 'md', max: 600, content: true, required: false },
      // 只写**四维内的观察重点**（如「这轮新写法的学习路径是否真被遵守」）。流程/正确性问题不进这里——
      // 实测被塞过「B1 缺 F3 派单自解嫌疑是否成立」「B5 FAIL 却交付能否接受」，那是第二漂移入口。
      focus:            { type: 'list', max: 120, content: true, required: false },
    },
  },

  'R-grade': {
    from: 'grade', to: 'dev', mode: 'fill',
    fields: {
      items: { type: 'rows', required: false, row: {
        level:   { type: 'enum', values: ['P0','P1','P2'], required: true },
        file:    { type: 'text', max: 160, required: true },
        problem: { type: 'text', max: 300, content: true, required: true },
        basis:   { type: 'text', max: 200, content: true, required: true },
        suggest: { type: 'text', max: 200, content: true, required: false },
      } },
      summary: { type: 'text', max: 600, content: true, required: false },
      // 四维评级**结构化**：原先压在 summary 散文里（245–324 字），跨轮比不了、出不了趋势。
      // 只对 emit 必填（requiredOnEmit）：老回执没有这个字段照样 check PASS。
      // 不加权重、不加总分——四维量纲不同（评级/分钟/计数），总分是伪精度，且会诱导刷分。
      dims: { type: 'rows', required: false, requiredOnEmit: true, row: {
        dim:   { type: 'enum', values: ['体系化与易学','基线比对','耗时','过程产物'], required: true },
        grade: { type: 'enum', values: ['优','良','中','差','N/A'], required: true },
        basis: { type: 'text', max: 120, content: true, required: true },
      } },
      compare: { type: 'md', max: 800, content: true, required: false },
      timing:  { type: 'md', max: 600, content: true, required: false },
      process: { type: 'md', max: 600, content: true, required: false },
    },
  },

  // 开卷成品评估：开发线 → 评估员。只读运行目录、源 PDF、成品与细目表，结论由评估员看盘得出。
  // 与 D-grade/R-grade、D-hwgrade/R-hwgrade 同处本文件；只加 kind，schema 号不动。
  'D-obgrade': {
    from: 'dev', to: 'ob-grade', mode: 'fill',
    fields: {
      run:                 { type: 'path', exists: true, required: true },
      pdf:                 { type: 'path', exists: true, required: true },
      product_root:        { type: 'path', exists: true, required: true },
      blueprint:           { type: 'path', exists: true, required: true },
      receipt_out:         { type: 'path', requiredOnEmit: true },
      baseline:            { type: 'path', exists: true },
      cases:               { type: 'path', exists: true },
      confirmed_blueprint: { type: 'path', exists: true, required: false },
      // 只写四维内的观察重点（检索命中/信息密度/分级执行/打印稳定）；流程/正确性问题不进这里。
      focus:               { type: 'text', max: 200, required: false },
    },
  },

  // 评估员 → 开发线：只读判定，不重做生产/复核。dims 至少四行；四个核心维度各出现一次，允许追加行记同维多条依据。
  'R-obgrade': {
    from: 'ob-grade', to: 'dev', mode: 'fill',
    fields: {
      verdict: { type: 'enum', values: ['PASS', 'FAIL'], required: true },
      items: { type: 'rows', required: false, row: {
        level:   { type: 'enum', values: ['P0','P1','P2'], required: true },
        dim:     { type: 'id', required: true },
        file:    { type: 'text', max: 160, required: true },
        problem: { type: 'md', max: 300, content: true, required: true },
        basis:   { type: 'md', max: 300, content: true, required: true },
      } },
      dims: { type: 'rows', required: true, min: 4, cover: 'dim', row: {
        dim:   { type: 'enum', values: ['检索命中','信息密度','分级执行','打印稳定'], required: true },
        grade: { type: 'enum', values: ['优','良','中','差','N/A'], required: true },
        basis: { type: 'text', max: 120, content: true, required: true },
      } },
      // 未核项必须表态：空数组＝都核过；不填＝沉默。
      uncovered: { type: 'list', max: 200, content: true, required: true },
      summary:   { type: 'text', max: 300, content: true, required: true },
    },
  },
};

// 指令防火墙：只对"元数据字段"（非 content）生效，命中即判违规。
export const BANNED_TOKENS = [
  '<details>', '</details>', '格式要求', '按模板', '按格式', '步骤模板', '校验', '复算',
  '请按', '按要求', '请输出', '硬约束', '要求如下', '只推演', '不出新题',
  '答题步骤', '综合思路', '以下进成品',
];

// content 事实型字段（如 stem/answer）的「软防火墙」：只挡“给别的角色定输出格式”的多嘴，
// 不误伤正常题面/答案内容（这类字段允许出现 答题步骤 等术语，但不得命令对方“按…节产出”）。
export const SOFT_BANNED_TOKENS = [
  '六节', '按「', '格式见', '请按', '按上述格式', '产出格式', '按模板', '按如下格式',
];
