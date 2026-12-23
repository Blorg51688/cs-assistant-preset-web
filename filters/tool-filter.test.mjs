/**
 * tool-filter 单测：验证「按预设裁掉继承层（全局 Host 层）工具」的逻辑。
 *
 * 2026-11-08 工具策略变更后，继承层只剩全局 bundle 注册的几个家族：
 *   deck_ / session_ / terminal_ / anysearch_ / suggest_next_steps / browser_ / 少量上下文工具。
 * office（word_/excel_/ppt_）、mineru（read_pdf）、web_、workflow、schedule_、plugin_manager、
 * jobs、present 等已改为「谁用谁加载」（预设 plugins: 显式挂），不再进继承层——所以 DENY
 * 不得再点名它们（见场景 18 回归守卫）。HOST 样本据此重写为真实继承层。
 */
import assert from 'node:assert/strict'
import { apply } from './tool-filter.mjs'

/** 真实继承层（全局 Host 层）工具样本。预设自有工具不在其中（restrict 裁不到）。 */
const HOST = [
  // deck 家族（dsh-mattpocock-skills-deck，全局）
  'deck_context', 'deck_issue_create', 'deck_issue_get', 'deck_issue_list',
  'deck_issue_patch', 'deck_issue_report', 'deck_map_link', 'deck_map_plan_create',
  'deck_map_snapshot', 'deck_probe', 'deck_work_route',
  // session 家族（experimental-session-search，全局）
  'session_search', 'session_event_search', 'session_event_read', 'session_event_trace', 'session_trace',
  // terminal 家族（experimental-terminal-bundle，全局）
  'terminal_send', 'terminal_open', 'terminal_signal', 'terminal_read', 'terminal_close', 'terminal_list',
  // anysearch 家族（anysearch-dsh，全局）
  'anysearch_batch_search', 'anysearch_search', 'anysearch_capabilities',
  // deck 包附带的技能推荐气泡（全局）
  'suggest_next_steps',
  // browser 家族（browser-firefox，全局；按 BROWSER_* 分级）
  'browser_click', 'browser_snapshot', 'browser_navigate', 'browser_screenshot',
  'browser_get_text', 'browser_list_tabs', 'browser_wait', 'browser_follow_tab',
  'browser_open_tab', 'browser_type', 'browser_press', 'browser_scroll',
  'browser_evaluate', 'browser_close_tab', 'browser_back', 'browser_forward', 'browser_reload',
  // fs 继承层样本：预设自有的 fs 不受此处的 deny 影响。复核还需过滤可能继承的 write/edit。
  'read', 'write', 'edit', 'glob', 'grep', 'read_image',
  // mineru 家族（2026-11-27 实测：别的预设挂载后，工具会出现在没挂它的预设面前）
  'read_pdf', 'async_parse_pdf',
  // 全局上下文/记忆工具（本任务范围外，不应被误禁——只作噪声样本）
  'acp_cache', 'compress', 'decompress', 'search_context', 'working_directory',
]

/** 已从全局停用、改用「谁用谁加载」的家族——DENY 里绝不能再出现（场景 18 回归守卫）。 */
const DEAD_FAMILIES = [
  'ppt_create', 'ppt_read',
  'word_create', 'word_update', 'word_read',
  'excel_create', 'excel_update', 'excel_read',
  'web_search', 'web_fetch',
  'workflow', 'schedule_create', 'schedule_list',
  'plugin_manager', 'present', 'job_list', 'job_output',
  'subagent', 'subagent_fork',
]

const OPENBOOK_PRESETS = ['cs-ob-coord', 'cs-ob-plan', 'cs-ob-write', 'cs-ob-verify', 'cs-ob-planverify', 'cs-ob-grade']

function makeAgent({ id, presetId, restrictable }) {
  const calls = []
  const tools = {
    view: () => ({ restrictableNames: new Set(restrictable) }),
    restrict(filter) {
      calls.push(filter)
      return () => {}
    },
  }
  return { id, ctx: { tools }, calls, tools, presetId }
}

function makeCtx({ presetId, tools, logs, agents }) {
  const listeners = {}
  return {
    listeners,
    on(name, fn) { (listeners[name] ??= []).push(fn) },
    emit(name, ...a) { for (const fn of listeners[name] ?? []) fn(...a) },
    get(name) {
      if (name === 'agentPresets') return { composedPreset: () => presetId }
      if (name === 'tools') return tools
      if (name === 'agents') return agents
      return undefined
    },
    logger: { info: (m) => logs.info.push(m), warn: (m) => logs.warn.push(m) },
  }
}

const logs = { info: [], warn: [] }

function run(presetId, restrictable = HOST) {
  logs.info.length = 0
  logs.warn.length = 0
  const agent = makeAgent({ id: 'a', presetId, restrictable })
  const ctx = makeCtx({ presetId, tools: agent.tools, logs })
  apply(ctx)
  ctx.listeners['agent/created'][0]({ agent })
  return agent
}

// ── 场景 1：cs-hw-parse 只读 browser，禁 terminal_（起端点归 coord），保留 suggest，禁 deck/session/anysearch ──
{
  const agent = run('cs-hw-parse')
  assert.equal(agent.calls.length, 1, 'parse 应当上锁')
  const deny = agent.calls[0].deny
  assert.equal(deny.some((n) => n.startsWith('browser_')), true, 'parse 只保留只读 browser_*，写类必须禁')
  for (const keep of ['browser_snapshot', 'browser_screenshot', 'browser_get_text', 'browser_list_tabs', 'browser_wait', 'browser_follow_tab', 'browser_evaluate']) {
    assert.equal(deny.includes(keep), false, `parse 必须保留只读 ${keep}`)
  }
  for (const w of ['browser_open_tab', 'browser_navigate', 'browser_click', 'browser_type', 'browser_close_tab']) {
    assert.equal(deny.includes(w), true, `parse 必须禁写类 ${w}`)
  }
  assert.equal(deny.includes('deck_issue_create'), true, 'parse 不做工单管理')
  assert.equal(deny.includes('session_search'), true, 'parse 用落盘台账，不用会话检索')
  assert.equal(deny.includes('anysearch_search'), true, 'parse 不联网检索（题干外链交 worker web_fetch）')
  assert.equal(deny.includes('terminal_send'), true, 'parse 禁 terminal_*：起填充端点归 cs-hw-coord 的 cs-chaoxing-fill')
  assert.equal(deny.includes('suggest_next_steps'), false, 'parse 与用户对话，保留建议气泡')
  assert.equal(deny.includes('acp_cache'), false, '范围外的全局上下文工具不该误禁')
}

// ── 场景 2：cs-hw-worker 禁 browser_* + deck/session/terminal/anysearch + suggest_next_steps ──
{
  const agent = run('cs-hw-worker')
  const deny = agent.calls[0].deny
  assert.equal(deny.some((n) => n.startsWith('browser_')), true, 'worker 必须禁 browser_*')
  assert.equal(deny.includes('deck_issue_create'), true, 'worker 不做工单')
  assert.equal(deny.includes('session_search'), true, 'worker 不查会话')
  assert.equal(deny.includes('terminal_open'), true, 'worker 不留后台进程，禁 terminal_')
  assert.equal(deny.includes('anysearch_search'), true, 'worker 只需 web_search')
  assert.equal(deny.includes('suggest_next_steps'), true, 'worker 不与用户对话')
  for (const own of ['bash', 'read', 'write', 'edit', 'glob', 'grep', 'todo_write']) {
    assert.equal(deny.includes(own), false, `不能禁预设自有工具 ${own}`)
  }
}

// ── 场景 3：cs-hw-verify 叶子，禁 browser/deck/session/terminal/anysearch/suggest ──
{
  const agent = run('cs-hw-verify')
  const deny = agent.calls[0].deny
  assert.equal(deny.some((n) => n.startsWith('browser_')), true, 'verifier 必须禁 browser_*')
  assert.equal(deny.includes('deck_issue_create'), true)
  assert.equal(deny.includes('session_search'), true)
  assert.equal(deny.includes('terminal_open'), true)
  assert.equal(deny.includes('anysearch_search'), true)
  assert.equal(deny.includes('suggest_next_steps'), true, 'verifier 不与用户对话')
  assert.equal(deny.includes('bash'), false, 'verifier 保留 bash（局部编译核对）')
  assert.equal(deny.includes('read'), false, 'verifier 保留 read')
}

// ── 场景 4：无关预设完全不动 ────────────────────────────────────────────────
for (const pid of ['standard', 'root-planner', 'cordis', 'ptc']) {
  const agent = run(pid)
  assert.equal(agent.calls.length, 0, `${pid} 与本插件无关，不该上锁`)
}

// ── 场景 5：只挑得出来的名字才写进 deny（未知名字会让 restrict 整体失败）──
{
  const agent = run('cs-hw-worker', ['deck_context', 'deck_issue_get', 'bash', 'read'])
  const deny = agent.calls[0].deny
  assert.deepEqual(deny, ['deck_context', 'deck_issue_get'], '只禁实际存在的宿主工具')
}

// ── 场景 6：挑不到任何名字时告警，不调 restrict ─────────────────────────────
{
  const agent = run('cs-hw-worker', ['bash', 'read'])
  assert.equal(agent.calls.length, 0, '没有可禁名字就不调 restrict')
  assert.equal(logs.warn.length, 1)
  assert.match(logs.warn[0], /no restrictable names/)
}

// ── 场景 7：restrict 抛错时不让 agent 起不来 ───────────────────────────────
{
  logs.info.length = 0
  logs.warn.length = 0
  const agent = makeAgent({ id: 'a', presetId: 'cs-hw-worker', restrictable: HOST })
  agent.ctx.tools.restrict = () => { throw new Error('tools.restrict() names unknown global tools "x"') }
  const ctx = makeCtx({ presetId: 'cs-hw-worker', tools: agent.ctx.tools, logs })
  apply(ctx)
  ctx.listeners['agent/created'][0]({ agent }) // 不该抛
  assert.equal(logs.warn.length, 1)
  assert.match(logs.warn[0], /restrict failed/)
}

// ── 场景 8：tools 服务缺失时告警，不抛错 ───────────────────────────────────
{
  logs.info.length = 0
  logs.warn.length = 0
  const agent = makeAgent({ id: 'a', presetId: 'cs-hw-parse', restrictable: HOST })
  const ctx = makeCtx({ presetId: 'cs-hw-parse', tools: undefined, logs })
  apply(ctx)
  ctx.listeners['agent/created'][0]({ agent })
  assert.equal(logs.warn.length, 1)
  assert.match(logs.warn[0], /no tools service/)
}

// ── 场景 9：restrict 说成功但工具仍可见 → 必须报「未生效」（不许静默降级）──
{
  logs.info.length = 0
  logs.warn.length = 0
  const visible = new Map([['browser_click', {}], ['deck_context', {}]])
  const agent = {
    id: 'a',
    ctx: {
      tools: {
        view: () => ({ restrictableNames: new Set(['browser_click', 'deck_context']), visible }),
        restrict() { /* 假装成功，但 visible 不变——模拟没生效 */ },
      },
    },
  }
  const ctx = makeCtx({ presetId: 'cs-hw-worker', tools: agent.ctx.tools, logs })
  apply(ctx)
  ctx.listeners['agent/created'][0]({ agent })
  assert.equal(logs.warn.length >= 1, true, 'restrict 未生效必须留下日志')
  assert.match(logs.warn.join('\n'), /未生效/, '必须明确报「未生效」，不能静默')
}

// ── 场景 10：restrict 真生效（visible 缩小）→ 不报错，正常 info ──────────────
{
  logs.info.length = 0
  logs.warn.length = 0
  const visible = new Map([['browser_click', {}], ['deck_context', {}]])
  const agent = {
    id: 'a',
    ctx: {
      tools: {
        view: () => ({ restrictableNames: new Set(['browser_click', 'deck_context']), visible }),
        restrict({ deny }) { for (const n of deny) visible.delete(n) },
      },
    },
  }
  const ctx = makeCtx({ presetId: 'cs-hw-worker', tools: agent.ctx.tools, logs })
  apply(ctx)
  ctx.listeners['agent/created'][0]({ agent })
  assert.equal(logs.warn.length, 0, '真生效时不该有 warn')
  assert.equal(logs.info.length, 1, '应当有一条 info 记录')
  assert.match(logs.info[0], /denied 2 host tools/)
}

// ── 场景 11：根 agent 先建空白（预设未绑定）→ agent/created 时不上锁，
//             预设绑定后（agent-preset/selected）必须补上锁 ─────────────────
{
  logs.info.length = 0
  logs.warn.length = 0
  const agent = makeAgent({ id: 'root', presetId: 'cs-hw-parse', restrictable: HOST })
  let bound = undefined // 模拟「尚未绑定预设」
  const agentsSvc = { get: (id) => (id === 'root' ? agent : undefined), list: () => [agent] }
  const listeners = {}
  const ctx = {
    listeners,
    on(n, fn) { (listeners[n] ??= []).push(fn) },
    get(name) {
      if (name === 'agentPresets') return { composedPreset: () => bound }
      if (name === 'tools') return agent.tools
      if (name === 'agents') return agentsSvc
      return undefined
    },
    logger: { info: (m) => logs.info.push(m), warn: (m) => logs.warn.push(m) },
  }
  apply(ctx)
  listeners['agent/created'][0]({ agent })
  assert.equal(agent.calls.length, 0, '预设未绑定时不该上锁')
  bound = 'cs-hw-parse' // 绑定完成
  listeners['agent-preset/selected'][0]('root', 'cs-hw-parse')
  assert.equal(agent.calls.length, 1, '预设绑定后必须补上锁（这是真实运行里漏掉的路径）')
  assert.equal(agent.calls[0].deny.some((n) => n.startsWith('anysearch_')), true)
}

// ── 场景 12：tools/change 兜底会把还没锁的活 agent 补上，且不会重复 restrict ──
{
  logs.info.length = 0
  logs.warn.length = 0
  const agent = makeAgent({ id: 'a', presetId: 'cs-hw-worker', restrictable: HOST })
  const agentsSvc = { list: () => [agent], get: () => agent }
  const listeners = {}
  const ctx = {
    listeners,
    on(n, fn) { (listeners[n] ??= []).push(fn) },
    get(name) {
      if (name === 'agentPresets') return { composedPreset: () => 'cs-hw-worker' }
      if (name === 'tools') return agent.tools
      if (name === 'agents') return agentsSvc
      return undefined
    },
    logger: { info: (m) => logs.info.push(m), warn: (m) => logs.warn.push(m) },
  }
  apply(ctx)
  listeners['tools/change'][0]()
  listeners['tools/change'][0]()
  assert.equal(agent.calls.length, 1, '兜底扫一次就够，不能因 tools/change 反复 restrict')
}

// ── 场景 13：cs-dev 不设屏蔽——office/mineru/archify 已「按预设显式挂载、全局默认不加载」，
//    browser 是全局插件按 BROWSER 分级；dev 无 DENY、无 BROWSER 限制，不再上锁 ──
{
  const agent = run('cs-dev')
  assert.equal(agent.calls.length, 0, 'cs-dev 不再上锁（无需屏蔽）')
}

// ── 场景 14：cs-res-coord——保留 browser rw（取件），禁 deck/session/terminal/anysearch/suggest ──
{
  const agent = run('cs-res-coord')
  assert.equal(agent.calls.length, 1, 'rescoord 应当上锁')
  const deny = agent.calls[0].deny
  assert.equal(deny.some((n) => n.startsWith('browser_')), false, 'rescoord 保留浏览器（取件枚举/下载）')
  assert.equal(deny.includes('deck_issue_create'), true)
  assert.equal(deny.includes('session_search'), true)
  assert.equal(deny.includes('terminal_open'), true, 'rescoord 不需要持久终端')
  assert.equal(deny.includes('anysearch_search'), true)
  // 与其余全部 cs 预设一致（含同为用户入口的 cs-hw-coord）：不产出流程外的「下一步建议」
  assert.equal(deny.includes('suggest_next_steps'), true, 'rescoord 与其余 cs 预设一致，禁 suggest_next_steps')
  assert.equal(deny.includes('bash'), false, '预设自有 bash 不能禁')
}

// ── 场景 15：cs-res-collect 叶子——禁 browser/deck/session/terminal/anysearch/suggest，保留 bash/read ──
{
  const agent = run('cs-res-collect')
  const deny = agent.calls[0].deny
  assert.equal(deny.some((n) => n.startsWith('browser_')), true, '采集员必须禁 browser_*')
  assert.equal(deny.includes('deck_issue_create'), true)
  assert.equal(deny.includes('session_search'), true)
  assert.equal(deny.includes('terminal_open'), true)
  assert.equal(deny.includes('anysearch_search'), true)
  assert.equal(deny.includes('suggest_next_steps'), true, '采集员不与用户对话')
  assert.equal(deny.includes('bash'), false, '采集员保留 bash（pdftotext/pdftoppm）')
  assert.equal(deny.includes('read'), false)
}

// ── 场景 16：cs-res-synth 叶子——禁 browser/deck/session/terminal/anysearch/suggest，保留 bash/read/skill ──
{
  const agent = run('cs-res-synth')
  assert.equal(agent.calls.length, 1, 'ressynth 会被上锁')
  const deny = agent.calls[0].deny
  assert.equal(deny.some((n) => n.startsWith('browser_')), true, '统合员禁 browser_*')
  assert.equal(deny.includes('deck_issue_create'), true)
  assert.equal(deny.includes('terminal_open'), true)
  assert.equal(deny.includes('anysearch_search'), true)
  assert.equal(deny.includes('suggest_next_steps'), true)
  assert.equal(deny.includes('bash'), false, '统合员保留 bash（核对源页）')
  assert.equal(deny.includes('read'), false, '统合员保留 read（读片段/源页）')
  assert.equal(deny.includes('skill'), false, '统合员保留 skill 工具（读 cs-review-assemble）')
  assert.equal(deny.includes('subagent_resverify'), false, '统合员保留 subagent_resverify（派复核）')
}

// ── 场景 17：cs-res-verify 叶子——禁 browser/deck/session/terminal/anysearch/suggest，保留 bash/read ──
{
  const agent = run('cs-res-verify')
  assert.equal(agent.calls.length, 1, 'resverify 会被上锁')
  const deny = agent.calls[0].deny
  assert.equal(deny.some((n) => n.startsWith('browser_')), true, '复核员禁 browser_*')
  assert.equal(deny.includes('deck_issue_create'), true)
  assert.equal(deny.includes('terminal_open'), true)
  assert.equal(deny.includes('anysearch_search'), true)
  assert.equal(deny.includes('suggest_next_steps'), true)
  assert.equal(deny.includes('bash'), false, '复核员保留 bash（pdftotext 兜底）')
  assert.equal(deny.includes('read'), false, '复核员保留 read（读成品/片段）')
}

// ── 场景 18：回归守卫——DENY 不得再点名「已全局停用、改用谁用谁加载」的家族 ─────
//   造一个「假设这些也进了继承层」的样本；若 DENY 里还残留 word_/excel_/ppt_/web_/workflow/
//   schedule_/plugin_manager/job_/present/subagent* 等条目，就会被禁 → 断言失败。
//   正确状态：这些家族由各预设 plugins: 按需挂载，DENY 里一个都不出现。
for (const pid of ['cs-hw-parse', 'cs-hw-coord', 'cs-hw-worker', 'cs-hw-verify', 'cs-res-coord', 'cs-res-collect', 'cs-res-synth', 'cs-res-verify', 'cs-res-solve', 'cs-res-grade', 'cs-hw-grade', 'cs-dev-audit', ...OPENBOOK_PRESETS]) {
  const host = [...HOST, ...DEAD_FAMILIES]
  const agent = run(pid, host)
  const deny = agent.calls.length ? agent.calls[0].deny : []
  const leaked = DEAD_FAMILIES.filter((n) => deny.includes(n))
  assert.deepEqual(leaked, [], `[${pid}] DENY 仍在点名已全局停用的家族：${leaked.join(', ')}`)
}

// ── 场景 18b（2026-11-27）：mineru 家族按角色裁——统合/解题禁入，复核保留 ──
{
  for (const pid of ['cs-res-synth', 'cs-res-solve']) {
    const agent = run(pid)
    const deny = agent.calls.length ? agent.calls[0].deny : []
    assert.equal(deny.includes('read_pdf'), true, `[${pid}] 必须禁 read_pdf（只读卡片，不读源页）`)
    assert.equal(deny.includes('async_parse_pdf'), true, `[${pid}] 必须禁 async_parse_pdf（不自己解析源）`)
  }
  const verify = run('cs-res-verify')
  const vdeny = verify.calls.length ? verify.calls[0].deny : []
  assert.equal(vdeny.includes('read_pdf'), false, 'cs-res-verify 靠 read_pdf 核源页，不能禁')
}

// ── 场景 19：cs-hw-coord [内部]——禁 suggest/deck/session/anysearch，保留 browser 读写 + terminal_ + 委派 ──
{
  const agent = run('cs-hw-coord')
  assert.equal(agent.calls.length, 1, 'coord 会被上锁')
  const deny = agent.calls[0].deny
  assert.equal(deny.some((n) => n.startsWith('browser_')), false, 'coord 保留 browser 读写（填作答框、读回验证）')
  assert.equal(deny.includes('deck_issue_create'), true, 'coord 不做工单')
  assert.equal(deny.includes('session_search'), true, 'coord 不查会话')
  assert.equal(deny.includes('anysearch_search'), true, 'coord 不联网检索')
  assert.equal(deny.includes('suggest_next_steps'), true, 'coord [内部]不对话，禁建议气泡')
  assert.equal(deny.includes('terminal_open'), false, 'coord 保留 terminal_（起填充端点）')
}

// ── 场景 20：cs-res-solve 解题员叶子——禁 browser/deck/session/terminal/anysearch/suggest，保留 bash/read（数值复算） ──
{
  const agent = run('cs-res-solve')
  assert.equal(agent.calls.length, 1, 'ressolve 会被上锁')
  const deny = agent.calls[0].deny
  assert.equal(deny.some((n) => n.startsWith('browser_')), true, '解题员禁 browser_*')
  assert.equal(deny.includes('terminal_open'), true, '解题员禁持久终端')
  assert.equal(deny.includes('anysearch_search'), true)
  assert.equal(deny.includes('suggest_next_steps'), true)
  assert.equal(deny.includes('bash'), false, '解题员保留 bash（数值复算）')
  assert.equal(deny.includes('read'), false, '解题员保留 read（读卡片/源页）')
}

// ── 场景 21：cs-res-grade 成品评估叶子——只读、禁 browser/terminal/anysearch/suggest，保留 bash/read/mineru ──
{
  const agent = run('cs-res-grade')
  assert.equal(agent.calls.length, 1, 'res-grade 会被上锁')
  const deny = agent.calls[0].deny
  assert.equal(deny.some((n) => n.startsWith('browser_')), true, '成品评估员禁 browser_*')
  assert.equal(deny.includes('terminal_open'), true, '成品评估员禁持久终端')
  assert.equal(deny.includes('anysearch_search'), true)
  assert.equal(deny.includes('suggest_next_steps'), true)
  assert.equal(deny.includes('bash'), false, '成品评估员保留 bash（跑 check.mjs）')
  assert.equal(deny.includes('read'), false, '成品评估员保留 read（读成品）')
}

// ── 场景 22：cs-dev-audit 责任审计叶子——只读、禁 browser/terminal/anysearch/suggest，保留 bash/read/skill ──
{
  const agent = run('cs-dev-audit')
  assert.equal(agent.calls.length, 1, 'dev-audit 会被上锁')
  const deny = agent.calls[0].deny
  assert.equal(deny.some((n) => n.startsWith('browser_')), true, '责任审计员禁 browser_*')
  assert.equal(deny.includes('terminal_open'), true, '责任审计员禁持久终端')
  assert.equal(deny.includes('anysearch_search'), true)
  assert.equal(deny.includes('suggest_next_steps'), true)
  assert.equal(deny.includes('bash'), false, '责任审计员保留 bash（跑 check.sh）')
  assert.equal(deny.includes('skill'), false, '责任审计员保留 skill（读 dev-skills）')
}

// ── 场景 23：cs-hw-grade 作业成品评估叶子——只读、禁 browser/terminal/anysearch/suggest，保留 bash/read/office/mineru ──
{
  const agent = run('cs-hw-grade')
  assert.equal(agent.calls.length, 1, 'hw-grade 会被上锁')
  const deny = agent.calls[0].deny
  assert.equal(deny.some((n) => n.startsWith('browser_')), true, '作业成品评估员禁 browser_*')
  assert.equal(deny.includes('terminal_open'), true, '作业成品评估员禁持久终端')
  assert.equal(deny.includes('anysearch_search'), true)
  assert.equal(deny.includes('suggest_next_steps'), true)
  assert.equal(deny.includes('bash'), false, '作业成品评估员保留 bash（pdfinfo/pdftotext/py_compile 只读形态检查）')
  assert.equal(deny.includes('read'), false, '作业成品评估员保留 read（读答案/回执）')
}

// ── 场景 24：cs-hw-worker / cs-hw-verify 禁 read_image（题面图已由解析层转写成文字）──
{
  for (const pid of ['cs-hw-worker', 'cs-hw-verify']) {
    const agent = run(pid)
    assert.equal(agent.calls.length, 1, `${pid} 会被上锁`)
    assert.equal(agent.calls[0].deny.includes('read_image'), true, `${pid} 不看图（禁 read_image）`)
  }
}

// ── 场景 25：开卷线禁浏览器和无关宿主工具，复核与评估过滤继承的文件写工具 ──
{
  const prefixes = ['browser_', 'deck_', 'session_', 'terminal_', 'anysearch_']
  const exact = ['suggest_next_steps', 'read_pdf', 'async_parse_pdf']
  const common = HOST.filter((name) => exact.includes(name) || prefixes.some((prefix) => name.startsWith(prefix)))

  for (const pid of OPENBOOK_PRESETS) {
    const agent = run(pid)
    assert.equal(agent.calls.length, 1, `${pid} 必须上锁`)
    // 规划不读图（审计 P1）；复核与评估额外挡宿主层 write/edit。
    const extra = pid === 'cs-ob-plan' ? ['read_image']
      : ['cs-ob-verify', 'cs-ob-planverify', 'cs-ob-grade'].includes(pid) ? ['write', 'edit'] : []
    const expected = [...common, ...extra]
    assert.deepEqual(agent.calls[0].deny, expected.sort(), `${pid} 的宿主工具裁剪必须符合本地生产边界`)
  }
}

// ── 场景 26：开卷预设自有工具仍可用，继承层限制实际生效 ──
for (const [presetId, own, blocked] of [
  // coord 2026-12-13 挂 ask_user：手动模式的用户决策只走结构化问卷（不列路径清单/日志）。
  ['cs-ob-coord', ['bash', 'ask_user_question', 'subagent_obplan', 'subagent_obwrite', 'subagent_obverify'], ['browser_snapshot']],
  ['cs-ob-verify', ['bash'], ['browser_snapshot', 'write', 'edit']],
  ['cs-ob-planverify', ['bash'], ['browser_snapshot', 'write', 'edit']],
  ['cs-ob-grade', ['bash'], ['browser_snapshot', 'write', 'edit', 'read_pdf', 'async_parse_pdf']],
]) {
  const visible = new Map([...HOST, ...own].map((name) => [name, {}]))
  const agent = makeAgent({ id: 'ob', presetId, restrictable: HOST })
  agent.tools.view = () => ({ restrictableNames: new Set(HOST), visible })
  agent.tools.restrict = ({ deny }) => { for (const name of deny) visible.delete(name) }
  const scopedLogs = { info: [], warn: [] }
  const ctx = makeCtx({ presetId, tools: agent.tools, logs: scopedLogs })
  apply(ctx)
  ctx.emit('agent/created', { agent })

  for (const name of [...own, 'read', 'read_image', 'glob', 'grep']) {
    assert.equal(visible.has(name), true, `${presetId} 必须保留 ${name}`)
  }
  for (const name of blocked) {
    assert.equal(visible.has(name), false, `${presetId} 不应看见继承的 ${name}`)
  }
  assert.equal(scopedLogs.warn.length, 0, `${presetId} 上锁后无可见性告警`)
}

console.log('tool-filter: 27/27 scenarios passed')
