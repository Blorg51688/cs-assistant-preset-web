// 作业线交接回执 · 声明式规格（与资料线 schemas.mjs 物理分开：改这条线不许动那条线）
// 引擎通用（handoff/engine.mjs）；本文件只放「作业线六段传输」的字段清单。
// 分线纪律：kind 前缀一律 HW-；资料线 kind（F*/R*/D-*）不得在此出现，反之亦然。
//
// 字段类型与语义见 tools/handoff/schemas.mjs 头注释；本文件额外约定两条：
//   ① 每字段表态：可选字段也一律 required，真没有就写「无」；空数组＝沉默，引擎拒收。
//   ② 本线的题面/资料/要求字段多为「页面原文照录」，一律 content:true 免防火墙，且**不加 softBan**：
//      真实题面里就有「格式见附件」「按如下格式」这类字样，软防火墙会把它们判成多嘴，
//      逼着解析层改写题面——那比多嘴更糟。防多嘴靠的是「没有可以塞指令的字段」，不是靠词表。

export const HW_SCHEMAS = {
  // 作业包：解析层 → 协调层。一份作业一包，含作答框与题号映射。
  'HW-job': {
    from: 'parse', to: 'coord', mode: 'fill',
    fields: {
      work:       { type: 'id', required: true },
      run:        { type: 'path', exists: true, required: true },
      course:     { type: 'text', max: 80, required: true },
      source:     { type: 'enum', values: ['网页', '文件'], required: true },     // 题面来自哪：网页=已打开页；文件=对话附件
      delivery:   { type: 'enum', values: ['网页', '文件'], required: true },     // 成品去哪：网页=填作答框；文件=写 <run>/交付/
      // 填充契约只绑「交付=网页」：来源=文件、目标=网页时仍需这些定位作答框。
      url:        { type: 'text', max: 400, required: false, requiredWhen: { field: 'delivery', equals: '网页' } },
      tab:        { type: 'int', required: false, requiredWhen: { field: 'delivery', equals: '网页' } },
      frames:     { type: 'int', required: false, requiredWhen: { field: 'delivery', equals: '网页' } },   // 整页作答框总数（不是每框各一个）
      boxes:      { type: 'rows', required: false, requiredWhen: { field: 'delivery', equals: '网页' }, min: 1, row: {
        target:        { type: 'int', required: true },
        qnos:          { type: 'list', max: 20, min: 1, required: true },
      } },
      questions:  { type: 'rows', required: true, min: 1, row: {
        no:    { type: 'id', required: true },
        type:  { type: 'enum', values: ['选择', '判断', '填空', '简答', '计算', '编程'], required: true },
        fig:   { type: 'bool', required: true },
        stem:  { type: 'md', max: 6000, content: true, required: true },
        src:   { type: 'text', max: 200, required: true },
        doubt: { type: 'text', max: 200, required: true },
        deliver: { type: 'text', max: 80, required: false },   // 该任务交付格式（文件目标用；网页目标可留空或写「无」）
      } },
      extra_user:  { type: 'text', max: 300, content: true, required: true },
      extra_topic: { type: 'md', max: 800, content: true, required: true },
      debug:       { type: 'path', required: false },
    },
  },

  // 题面包：协调层 → 工人。一个题组一包；每题自带答案文件路径（一题一文件）。
  'HW-task': {
    from: 'coord', to: 'worker', mode: 'fill',
    fields: {
      work:  { type: 'id', required: true },
      run:   { type: 'path', exists: true, required: true },
      group: { type: 'id', required: true },
      delivery: { type: 'enum', values: ['网页', '文件'], required: true },   // 转抄自作业包：决定工人出「入框纯文本」还是「成品文件」
      user_rule: { type: 'text', max: 300, content: true, required: true },
      // budget（软约束，协调分组时自定，随题包下沉）：budget_time=本组目标墙钟分钟；budget_chars=纯文本答案的目标字符数。
      // 只是参考：工人仍按内容判据（最小实现/作答体）收敛，不按字数凑或砍。
      budget_time:  { type: 'text', max: 40, content: true, required: false },
      budget_chars: { type: 'text', max: 40, content: true, required: false },
      items: { type: 'rows', required: true, min: 1, row: {
        no:     { type: 'id', required: true },
        type:   { type: 'enum', values: ['选择', '判断', '填空', '简答', '计算', '编程'], required: true },
        fig:    { type: 'bool', required: true },
        stem:   { type: 'md', max: 6000, content: true, required: true },
        // figure 已废弃：图的信息由解析层写进 stem（见 cs-hw-parse「图形题」节），下游只读 stem。
        // 保留为可选仅为兼容旧回执，新回执不必填；下个破坏性窗口删。
        figure: { type: 'md', max: 3000, content: true, required: false },
        rule:   { type: 'text', max: 400, content: true, required: true },
        deliver: { type: 'text', max: 80, required: false },   // 转抄自作业包 questions[].deliver
        out:    { type: 'path', required: true },
      } },
      debug: { type: 'path', required: false },
    },
  },

  // 答案回执：工人 → 协调层。只给结论与指路；答案正文在文件里（answer 字段只放路径）。
  'HW-answer': {
    from: 'worker', to: 'coord', mode: 'fill',
    fields: {
      work:    { type: 'id', required: true },
      run:      { type: 'path', exists: true, required: true },   // 运行目录：六段逐层照抄
      group:   { type: 'id', required: true },
      status:  { type: 'enum', values: ['ok', 'part', 'fail'], required: true },
      checks:  { type: 'list', max: 10, min: 1, required: true },
      vf:      { type: 'enum', values: ['机判'], required: true },
      answers: { type: 'rows', required: true, min: 1, row: {
        no:     { type: 'id', required: true },
        path:   { type: 'path', exists: true, required: true },   // 该题可读源（网页目标=入框纯文本；文件目标=内容源 md/代码）
        vc:     { type: 'enum', values: ['ok', 'ng', 'und', '未复核'], required: true },
        figure: { type: 'path', exists: true, required: false },
      } },
      run_mode: { type: 'enum', values: ['样例通过', '编译通过', '未跑', '不适用'], required: true },   // 实跑结果
      run_note: { type: 'text', max: 200, content: true, required: true },
      doubt:   { type: 'text', max: 400, content: true, required: true },
      debug:   { type: 'path', required: false },
    },
  },

  // 复核包：工人 → 复核员。除题号与调试外，只有题面与待验答案两项。
  'HW-review': {
    from: 'worker', to: 'verify', mode: 'fill',
    fields: {
      no:     { type: 'id', required: true },
      run:    { type: 'path', exists: true, required: true },
      type:   { type: 'enum', values: ['选择', '判断', '填空', '简答', '计算', '编程'], required: true },
      stem:   { type: 'md', max: 6000, content: true, required: true },
      answer: { type: 'path', exists: true, required: true },
      // 图源码（graphviz .dot）：复核要读它判 C 轴（图是否与答案正文一致）并复验语法。
      figure: { type: 'path', exists: true, required: false },
      // F 轴来源：网页与文件目标都在交答案前跑 hw-lint；文件目标的成品形态由协调出件后跑
      // hw-deliver-check，不在复核包这个时点。
      fmt:    { type: 'enum', values: ['hw-lint', 'hw-deliver-check', '未判'], required: true },
      debug:  { type: 'path', required: false },
    },
  },

  // V 回执：复核员 → 工人。只给两轴结论与定位；格式轴由脚本机判时写「机判」。
  'HW-verdict': {
    from: 'verify', to: 'worker', mode: 'fill',
    fields: {
      no:     { type: 'id', required: true },
      run:    { type: 'path', exists: true, required: true },
      answer_sha: { type: 'text', max: 20, required: true },
      c:      { type: 'enum', values: ['ok', 'ng', 'und'], required: true },
      f:      { type: 'enum', values: ['机判'], required: true },
      locate: { type: 'text', max: 300, content: true, required: true },
      debug:  { type: 'path', required: false },
    },
  },

  // 状态报告：协调层 → 解析层。只报状态，不含答案正文。
  'HW-report': {
    from: 'coord', to: 'parse', mode: 'fill',
    fields: {
      work:         { type: 'id', required: true },
      run:          { type: 'path', exists: true, required: true },
      delivery:     { type: 'enum', values: ['网页', '文件'], required: true },   // 转抄自作业包；文件目标下 submit=不适用、failed_boxes=未交付任务号
      status:       { type: 'enum', values: ['完成', '部分', '待人工'], required: true },
      failed_boxes: { type: 'list', max: 20, required: true },
      manual:       { type: 'text', max: 300, content: true, required: true },
      conflict:     { type: 'text', max: 400, content: true, required: true },
      submit:       { type: 'enum', values: ['未提交', '已提交', '不适用'], required: true },
      debug:        { type: 'path', required: false },
    },
  },

  // 作业成品评估：开发线 → 评估员。只给运行目录与作业包，质量结论由评估员自己看盘得出。
  'D-hwgrade': {
    from: 'dev', to: 'grade', mode: 'fill',
    fields: {
      run:      { type: 'path', exists: true, required: true },
      job:      { type: 'path', exists: true, required: true },
      delivery: { type: 'enum', values: ['网页', '文件'], required: true },
      focus:    { type: 'list', max: 120, content: true, required: false },
    },
  },

  // 评估员 → 开发线：只读质量判定（不重算答案），按题给 pass/suspect/fail + 阻断项。
  'R-hwgrade': {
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
      quality: { type: 'rows', required: false, row: {
        no:    { type: 'text', max: 20, required: true },
        state: { type: 'enum', values: ['pass','suspect','fail'], required: true },
        note:  { type: 'text', max: 200, content: true, required: true },
      } },
      coverage: { type: 'md', max: 600, content: true, required: false },
    },
  },
};