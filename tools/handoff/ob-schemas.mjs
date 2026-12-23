// 开卷线任务包与回执。字段由 handoff describe 公布，内容产物只传路径。
const requiredPath = { type: 'path', required: true };
const existingPath = { ...requiredPath, exists: true };
const existingPaths = { type: 'paths', exists: true, required: true };
const partition = { type: 'id', required: true };
const lengthMode = { type: 'enum', values: ['standard', 'single-sheet'], required: true };
const observations = { type: 'list', max: 300, required: true, content: true };
// 调试开关（2026-12-13 开卷线补 debug）：非空＝本轮启用调试，值为运行目录绝对路径；
// 逐层照抄传播，空/缺省＝未启用＝完全忽略（与资料线同口径，见 cs-debug-format）。
const debugDir = { type: 'path', required: false };
// 复核裁决的三种 disposition 是唯一真相：schema 与 ob-task 的提交格式串都从这里取，
// 避免「schema 改了、格式串没改」让叶子按旧枚举把合法误报当缺陷（2026-12-18 审计 P0）。
export const VERIFY_DISPOSITIONS = ['repair', 'discard', 'false-positive'];
const finding = {
  item: { type: 'id', required: true },
  problem: { type: 'text', max: 300, required: true, content: true },
  basis: { type: 'text', max: 300, required: true, content: true },
};

// **叶子必交的 payload 形状**（2026-12-20 契约零开销 · 审计 P0-A 整改）：
// 这些字段（topics/partitions/terms/entries…）**不在回执 schema 里**——它们是提交 JSON 的
// 主体，脚本读进来后展开成 blueprint/partitions/template/terms/entries 等产物文件。
// 契约必须讲出它们的形状，否则叶子照契约只交 schema 字段会被打回（实测：契约整块缺失 →
// 提交 100% 失败 → 只能去读源码找答案，正是本轮要消灭的开销）。
//
// 本表是 payload 形状的**唯一真相**：契约渲染、handler 校验都从这里取，
// 不再各写一份（手抄必然滞后——上一版的 formats 表就漏了整个 OB-plan-result）。
const topic = {
  id: { type: 'id', required: true },
  name: { type: 'text', required: true },
  priority: { type: 'enum', values: ['P1', 'P2', 'P3'], required: true },
  needs_answer: { type: 'bool', required: true },
  sources: { type: 'list', min: 1, max: 40, required: true, content: true },
  exam_action: { type: 'text', required: true, content: true },
  presentation: { type: 'enum', values: ['full', 'concise', 'terse', 'index', 'table'], required: true },
  figure: { type: 'enum', values: ['image', 'sketch'], required: false },
  references: { type: 'list', min: 0, max: 40, content: true, required: false },
};
const partitionRow = {
  id: { type: 'id', required: true },
  units: { type: 'list', min: 0, max: 200, content: true, required: true },
  topics: { type: 'list', min: 1, max: 100, content: true, required: true },
};
const entry = {
  id: { type: 'id', required: true },
  topic: { type: 'id', required: true },
  category: { type: 'enum', values: ['公式', '定义', '步骤', '实例', '规则', '原则', '局限', '答案'], required: true },
  // 类归属（可选，G 结构）：编写按细目表分区/概念簇填写；装配在 class 切换处输出独占行类标题，
  // 不进 internal.items 条目账；无 class 时草稿与旧版逐字节一致。
  class: { type: 'text', required: false, content: true },
  text: { type: 'text', required: true, content: true },
  sources: { type: 'list', min: 1, max: 40, content: true, required: true },
  sections: { type: 'rows', required: false, row: {
    name: { type: 'text', required: true },
    text: { type: 'text', required: true, content: true },
    table: { type: 'rows', required: false, row: { v: { type: 'text', required: true } } },
  } },
  table: { type: 'rows', required: false, row: { v: { type: 'text', required: true } } },
  figures: { type: 'rows', required: false, row: {
    id: { type: 'text', required: true },
    source: { type: 'text', required: true, content: true },
    note: { type: 'text', required: false, content: true },
  } },
  // 独立显示公式：KaTeX display 块，独占一行渲染（分式/矩阵/多级求和等，行内放不下的）。
  // 每条是一个公式字符串（不含 $$ 定界符，装配包上）；行内公式仍写在 text 里用 $…$。
  formulas: { type: 'list', max: 200, content: true, required: false },
};

// **脚本产物字段名**（2026-12-20 审计 P1 收敛）：这些字段在派单里叫 `<名>_out`（脚本给的落点），
// 在结果回执里叫 `<名>`（叶子原样带回）。两处必须同名成对，且引擎/生产侧多处要按同一份清单校验。
// 判据：新增同类产物字段只改这一处，别再在 ob-work / ob-production / ob-task 各抄一份。
export const OB_ARTIFACTS = {
  'OB-plan': ['blueprint', 'partitions', 'template', 'terms'],
  'OB-write': ['entries'],
};

// 叶子必交 payload 的形状。键＝派单 kind（不是 result kind）。
export const OB_PAYLOADS = {
  'OB-plan': {
    fields: {
      topics: { type: 'rows', min: 1, required: true, row: topic },
      partitions: { type: 'rows', min: 1, required: true, row: partitionRow },
      terms: { type: 'map', required: true },
      gaps: { type: 'list', max: 300, content: true, required: false },
    },
    note: '每道必答题独立主题，跨区引用用 references 指向主题 ID。',
  },
  'OB-write': {
    fields: {
      entries: { type: 'rows', min: 1, required: true, row: entry },
      gaps: { type: 'list', max: 300, content: true, required: false },
      deviations: { type: 'rows', min: 0, required: false, row: {
        topic: { type: 'id', required: true },
        kind: { type: 'enum', values: ['blocked', 'improved'], required: true },
        reason: { type: 'text', required: true, max: 300 },
      } },
    },
    note: '返工仅交点名条目、沿用原 ID；规划要求项（figure/needs_answer）没落地时用 deviations 声明，别沉默略过。层次用 sections/table，禁把换行缩进塞进 text。',
  },
  'OB-verify': {
    fields: {
      status: { type: 'enum', values: ['completed', 'incomplete'], required: true },
      checked: { type: 'list', min: 0, max: 40, content: true, required: true },
      unchecked: { type: 'list', max: 300, content: true, required: true },
      items: { type: 'rows', required: true, row: { ...finding, disposition: { type: 'enum', values: VERIFY_DISPOSITIONS, required: true } } },
      gaps: { type: 'list', max: 300, content: true, required: false },
    },
    note: 'checked＝已回源条目 ID，unchecked＝应核未核 ID；两处与 items[].item **合起来不许重复**，且都必须是本稿条目 id；unchecked 非空时 status 必须 incomplete；false-positive 的 problem 写「嫌疑：…」、basis 写清为何不成立。',
  },
  'OB-planverify': {
    fields: {
      round: { type: 'enum', values: ['r1', 'r2', 'r3'], required: true },
      status: { type: 'enum', values: ['completed', 'incomplete'], required: true },
      checked: { type: 'list', min: 0, max: 40, content: true, required: true },
      unchecked: { type: 'list', max: 300, content: true, required: true },
      items: { type: 'rows', required: true, row: { ...finding, disposition: { type: 'enum', values: VERIFY_DISPOSITIONS, required: true } } },
    },
    note: 'checked / unchecked / items[].item 三处的 id **合起来不许重复**，且都只能是本稿主题 id 或分区 id；unchecked 非空时 status 必须 incomplete（=未核不能算完成）；r3 只判「改动是否修妥、有无新错」，不再出新 repair。',
  },
};


export const OB_SCHEMAS = {
  'OB-plan': {
    from: 'ob-coord', to: 'ob-plan', mode: 'fill',
    fields: {
      run: existingPath,
      debug: debugDir,
      source_summary: existingPath,
      // 模型读 md（载体整改 2026-12-20）：同一 summary 的可读派生件；JSON 仍留给脚本。
      source_digest: { type: 'path', exists: true, requiredOnEmit: true },
      unit_list: { type: 'path', exists: true, requiredOnEmit: true },
      notes: { ...existingPaths, required: false },
      notes_doc: { type: 'path', exists: true, required: false },
      review_outlines: { ...existingPaths, required: false },
      review_outlines_doc: { type: 'path', exists: true, required: false },
      // 资料线信号 md（索引模式确定性提取的「考法行＋块级主题表」）：只作卡候选池与类候选骨架。
      // 不是源单元、不进 ingest 单元池；既有「资料线单元 id 禁填 topics.sources / partitions.units」硬门禁不变。
      resource_signals_doc: { type: 'path', exists: true, required: false },
      course_params: { ...existingPath, required: false },
      length_mode: lengthMode,
      reviewed_blueprint: { ...existingPath, required: false },
      blueprint_out: requiredPath,
      partitions_out: requiredPath,
      template_out: requiredPath,
      terms_out: requiredPath,
      receipt_out: requiredPath,
    },
  },
  'OB-plan-result': {
    from: 'ob-plan', to: 'ob-coord', mode: 'fill',
    fields: {
      run: existingPath,
      debug: debugDir,
      blueprint: existingPath,
      partitions: existingPath,
      template: existingPath,
      terms: existingPath,
      gaps: observations,
      // 规划复核留痕（2026-12-20）：r1 全量 → r2 增量 → r3 仅确认；两轮改动、r3 判决后不再改。
      self_check: { type: 'list', min: 1, max: 60, required: true, content: true },
      // handler 提交时强求 ≥1 轮（plan()），schema 必须同源声明 requiredOnEmit，别显示「可选」。
      plan_verify: { type: 'rows', min: 1, requiredOnEmit: true, row: {
        round: { type: 'enum', values: ['r1', 'r2', 'r3'], required: true },
        // **必须是指向 OB-planverify-result 回执的路径**，不是复核结论文字（2026-12-20 实测：
        // 模型把「r1 全量复核：…均通过」写进这里，checkPlan 拿它当路径 → 整轮 failed）。
        // 结论留在回执文件里，这里只放路径。
        receipt: { type: 'path', exists: true, requiredOnEmit: true },
        verdict: { type: 'enum', values: ['pass', 'fail'], required: true },
        // 本轮未解决的复核项（字符串），与 ob-production 的 unresolved 拼接口径一致；数量由 receipt 自行决定。
        unresolved: { type: 'list', min: 0, max: 300, content: true, required: false },
      } },
    },
  },
  // 规划复核（规划→规划复核，由规划自己派出）：r2/r3 带 targets 只核点名项。
  'OB-planverify': {
    from: 'ob-plan', to: 'ob-planverify', mode: 'fill',
    fields: {
      run: existingPath,
      debug: debugDir,
      blueprint: existingPath,
      blueprint_doc: { type: 'path', exists: true, requiredOnEmit: true },
      unit_list: existingPath,   // 单元清单 md（改名：原 unit_ids 叫 ids 却是 md 文件，模型误当 id 列表去别处找）
      round: { type: 'enum', values: ['r1', 'r2', 'r3'], required: true },
      targets: { type: 'list', min: 1, max: 40, content: true, requiredOnEmit: false },
      g0_suspects: { ...existingPath, required: false },
      receipt_out: requiredPath,
    },
  },
  'OB-planverify-result': {
    from: 'ob-planverify', to: 'ob-plan', mode: 'fill',
    fields: {
      run: existingPath,
      debug: debugDir,
      round: { type: 'enum', values: ['r1', 'r2', 'r3'], required: true },
      status: { type: 'enum', values: ['completed', 'incomplete'], required: true },
      checked: { type: 'list', max: 40, requiredOnEmit: true, content: true },
      unchecked: observations,
      items: { type: 'rows', required: true, row: {
        item: { type: 'id', required: true },
        problem: { type: 'text', max: 300, required: true, content: true },
        basis: { type: 'text', max: 300, required: true, content: true },
        disposition: { type: 'enum', values: VERIFY_DISPOSITIONS, required: true },
      } },
      receipt_out: requiredPath,
    },
  },
  'OB-write': {
    from: 'ob-coord', to: 'ob-write', mode: 'fill',
    fields: {
      run: existingPath,
      debug: debugDir,
      partition,
      sources: existingPaths,
      sources_doc: { type: 'path', exists: true, requiredOnEmit: true },
      slice_doc: { type: 'path', exists: true, requiredOnEmit: true },
      template_doc: { type: 'path', exists: true, requiredOnEmit: true },
      terms_doc: { type: 'path', exists: true, requiredOnEmit: true },
      figures_doc: { type: 'path', exists: true, required: false },
      source_figures: { ...existingPath, required: false },
      blueprint_slice: existingPath,
      template: existingPath,
      terms: existingPath,
      length_mode: lengthMode,
      entries_out: requiredPath,
      original: { ...existingPath, required: false },
      rework_items: { type: 'rows', min: 1, row: finding },
      receipt_out: requiredPath,
    },
  },
  'OB-write-result': {
    from: 'ob-write', to: 'ob-coord', mode: 'fill',
    fields: {
      run: existingPath,
      debug: debugDir,
      partition,
      entries: existingPath,
      gaps: observations,
      // 偏离规划必留痕（2026-12-20 用户裁定）：规划要求项（figure/needs_answer）未落地时，编写员声明
      // blocked（有困难降级）或 improved（有更好方案）；脚本据此对账，不留未声明的偏离。
      deviations: { type: 'rows', min: 0, row: {
        topic: { type: 'id', required: true },
        kind: { type: 'enum', values: ['blocked', 'improved'], required: true },
        reason: { type: 'text', required: true, max: 300 },
      } },
    },
  },
  'OB-verify': {
    from: 'ob-coord', to: 'ob-verify', mode: 'fill',
    fields: {
      run: existingPath,
      debug: debugDir,
      draft: existingPath,
      internal: { type: 'path', exists: true, requiredOnEmit: true },
      targets: { type: 'list', min: 1, max: 40, content: true },
      trace_gaps: { ...existingPaths, required: false },
      g3_suspects: { ...existingPath, required: false },
      g3_hard: { type: 'list', max: 400, content: true, required: false },
      deviations: { ...existingPath, required: false },
      blueprint: existingPath,
      blueprint_doc: { type: 'path', exists: true, requiredOnEmit: true },
      internal_doc: { type: 'path', exists: true, requiredOnEmit: true },
      sources: existingPaths,
      receipt_out: requiredPath,
    },
  },
  'OB-verify-result': {
    from: 'ob-verify', to: 'ob-coord', mode: 'fill',
    fields: {
      run: existingPath,
      debug: debugDir,
      gaps: { ...observations, required: false },
      status: { type: 'enum', values: ['completed', 'incomplete'], required: true },
      items: { type: 'rows', required: true, row: {
        ...finding,
        disposition: { type: 'enum', values: VERIFY_DISPOSITIONS, required: true },
      } },
      checked: { type: 'list', max: 40, requiredOnEmit: true, content: true },
      unchecked: observations,
    },
  },
};
