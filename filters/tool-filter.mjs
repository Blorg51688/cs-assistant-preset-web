/**
 * cs-assistant-web：按预设裁掉架构上无关的宿主层工具。
 *
 * 为什么需要这个插件：工具注册表是分层的——Host 层（插件挂在 profile 的 ctx 上）、
 * 预设层（预设的 plugins 行）、agent 层，`view(scope)` 合并三层。宿主层注册的工具
 * 对每个预设都可见，**预设的行清单删不掉它们**（root-planner 实测过：curated set
 * 是行清单本身，但那只管得住自己注册的东西）。所以要裁宿主层，只能用
 * tools.restrict()。
 *
 * 机制：restrict() 挂在哪个 scope 上，就过滤那个 scope 的 inherited 面。放在 agent
 * 自己的 ctx 上，inherited = 全局层 + 预设祖先层，正好覆盖宿主工具；agent 自己的层
 * 被豁免（dsh-tools/lib/index.js 的注释说明那是给委派运行时用的）。restrict 只能点名
 * inherited 里的名字，写自己预设的工具名会抛 unknown global tool——所以下面每一档
 * 只列宿主层工具，预设自己注册的一律不写。
 *
 * 激活方式：`agent/created` 的 payload 带 agent，用 agent.ctx 调 restrict。范本是
 * dsh-subagent/lib/index.js:395，但 0.2.1 已把 toolFilter 从 tool-subagent 的 config
 * 里删掉（同文件 :355 直接抛错），所以只能自己写这一行。
 *
 * 为什么是 Host 层兄弟条目而不是预设子行：root-planner 记录过（cordis.patch.yml:
 * 496-499），预设子行 + 按 header 判断的组合实测不生效，改成 profile 级兄弟条目才
 * 生效。这里按 scope 归属判断（composedPreset），但激活时机的差异仍然成立——兄弟
 * 条目一个实例听所有 agent/created，才是「每个新 agent 一到就上锁」需要的形态。
 *
 * 判据：**只禁该预设的文档流程永远碰不到的工具。** 每一档都在下面注明理由，
 * 存疑的一律不禁（宁可多留一个工具，也不要让 agent 拿到 UNKNOWN_TOOL）。
 */

/**
 * 每个预设禁什么。prefixes 按前缀匹配，exact 精确匹配。
 *
 * 只列**继承层（全局 Host 层）工具名**——restrict 只认 inherited 名字；预设自己
 * `plugins:` 挂的（bash / fs / fs-search / skill / web / todo / ask_user / present / jobs /
 * office / mineru 等）都进本预设自身层，不在 inherited 面内 → 不写。
 *
 * 【2026-11-08 工具策略：低频工具「谁用谁加载」】office（word_/excel_/ppt_）、workflow、
 * schedule_、plugin_manager 等已从全局 bundles 停用——需要的预设在自己 `plugins:` 显式挂
 * （模板见 @local/dsh-standard-2-preset），撤全局后它们根本不进 inherited 面，DENY 它们＝
 * 「挡空气」，已移除。
 *
 * 【2026-11-27】mineru（read_pdf/async_parse_pdf）会从别的预设漏到没挂它的预设：按角色 DENY
 * （synth/solve 禁，verify/coord 留）。由来见 `cs-lessons` L203，场景 18b 钉住双向断言。
 *
 * 现仍在全局层、对每个预设都可见、需要 DENY 裁剪的只剩：
 *   deck_（dsh-mattpocock-skills-deck）、
 *   session_（experimental-session-search）、
 *   terminal_（experimental-terminal-bundle）、
 *   anysearch_（anysearch-dsh）、
 *   suggest_next_steps（随 deck 包）、
 *   browser_（browser-firefox，按 BROWSER_DENY_PRESETS / BROWSER_READONLY_PRESETS 分级）。
 *
 * 另注：`subagent`/`subagent_fork` 由 dsh-tool-subagent 装 agent 自身层，本 profile 的
 * restrict 对它们空转——production 角色「不调用它」靠 persona 纪律，不在 DENY 里假装禁。
 * 同理 `web_`/`jobs`/`present`/`plugin_manager` 的「不写 DENY」也依赖前提：web / jobs /
 * plugin_manager 保持全局 `disabled:true`、present 只在预设层挂、model-selection 保持开启——
 * 这些若哪天恢复全局启用，就需重新评估是否加回 DENY（否则会重新泄漏到每个预设）。
 */
const DENY = {
  // 解析层（[用户]入口）：只读页面 → 全量解析 → 派协调层 → 解析下一份。不填、不产出。
  // 来源=网页时枚举已打开页；来源=文件时读对话附件（仍保留只读 browser，供「文件→网页」定位作答框）。
  // 只读 browser（写类由 BROWSER_READONLY 裁）；禁 terminal_（起填充端点归 cs-hw-coord 的
  // cs-chaoxing-fill）、deck/session/anysearch。自带 fs/fs-search/skill；不挂 tool-web
  // （题面来自已打开页面，题干外链交 worker web_fetch）。
  'cs-hw-parse': {
    prefixes: ['deck_', 'session_', 'anysearch_', 'terminal_'],
    exact: [],
  },

  // 解题工人：拿题面包 → 解题 → 派复核 → 回报。用完即弃。
  // 禁 browser（BROWSER_DENY）、terminal_（persona 明令不留后台进程）、deck/session/anysearch；
  // 不挂 office（只交内容与内容格式，交付形式归协调）。不交谈 → 禁 suggest_next_steps。
  'cs-hw-worker': {
    prefixes: ['deck_', 'session_', 'terminal_', 'anysearch_'],
    // 不看图：题面图已由解析层转写成文字进 stem；工人产 .dot 源码（文本），复核读源码。
    exact: ['suggest_next_steps', 'read_image'],
  },

  // 复核员：正向重算 → 报三态。叶子，不产出、不查资料、不委派。
  // 不挂 tool-web（故无 web_*），不挂 office（故无 word_/excel_）。
  'cs-hw-verify': {
    prefixes: ['deck_', 'session_', 'terminal_', 'anysearch_'],
    // 不看图：题面图已由解析层转写成文字进 stem；工人产 .dot 源码（文本），复核读源码。
    exact: ['suggest_next_steps', 'read_image'],
  },

  // 协调层：分组 → 派工人 → 收答案 → 合卷 → 按目标交付（网页=填作答框 / 文件=渲染交付形式）→ 回报。
  // 保留 browser 读写（填作答框）、terminal_（起填充端点）、office（word_create/soffice 渲染 docx/pdf）；禁 deck/session/anysearch；
  // [内部]不交谈 → 禁 suggest_next_steps（与 worker/verify/res* 一致）。工具取并集：同一预设承载两种目标。
  'cs-hw-coord': {
    prefixes: ['deck_', 'session_', 'anysearch_'],
    exact: ['suggest_next_steps'],
  },

  // 资料协调（[用户]入口）：枚举/下载课件 → 派采集员 → 派统合 → 收口。自带 mineru
  // 挂 tool-web：统一联网检索，为成品补高质量信息源（见 L52）；取件仍走 browser 枚举直链 + bash curl。
  // 保留 browser 读写（取件）；禁 deck/session/anysearch/terminal_（不碰持久终端）。
  // **禁 suggest_next_steps**：与其余全部 cs 预设（含同为用户入口的 cs-hw-coord）一致——它产出「下一步建议」
  // 这类流程外输出，在收口阶段会挤进判据上下文（2026-11-25 审计口径不一致项）。
  'cs-res-coord': {
    prefixes: ['deck_', 'session_', 'anysearch_', 'terminal_'],
    exact: ['suggest_next_steps'],
  },

  // 资料采集（[内部]叶子）：读本地页段 → 抽复习用 md 片段。自带 office（word_read/excel_read）+ mineru。
  // 禁 deck/session/anysearch/terminal_；不交谈 → 禁 suggest_next_steps。bash/fs 自带。
  'cs-res-collect': {
    prefixes: ['deck_', 'session_', 'anysearch_', 'terminal_'],
    exact: ['suggest_next_steps'],
  },

  // 资料统合（[内部]）：读该块片段 → 重排缝合 → 派复核 → 出块 md。事实只走卡片与 figures/ 裁图 + tool-web（单元级补充检索）。
  // 禁 deck/session/anysearch/terminal_；不交谈 → 禁 suggest_next_steps；
  // **禁 mineru 家族**（read_pdf/async_parse_pdf）：不挂该插件也会被别预设的实例带进来（见文件头 2026-11-27），
  // 不 DENY 就等于「统合可以自己回源读页」——越界读源，且与「事实只来自卡片」的分工直接冲突。
  'cs-res-synth': {
    prefixes: ['deck_', 'session_', 'anysearch_', 'terminal_'],
    exact: ['suggest_next_steps', 'read_pdf', 'async_parse_pdf'],
  },

  // 资料复核（[内部]叶子）：只读成品+源页核对，不改写。自带 mineru（read_pdf 核对源页）。
  // 禁 deck/session/anysearch/terminal_；不交谈 → 禁 suggest_next_steps。
  'cs-res-verify': {
    prefixes: ['deck_', 'session_', 'anysearch_', 'terminal_'],
    exact: ['suggest_next_steps'],
  },

  // 资料成品评估（[内部]叶子）：只读成品+_meta，出 P0/P1/P2；不碰终端/云盘/视频、不交谈。
  'cs-res-grade': {
    prefixes: ['deck_', 'session_', 'anysearch_', 'terminal_'],
    exact: ['suggest_next_steps'],
  },

  // 作业成品评估（[内部]叶子）：只读运行目录+回执，出 pass/suspect/fail + P0/P1/P2；不重算、不碰终端/云盘/视频、不交谈。
  'cs-hw-grade': {
    prefixes: ['deck_', 'session_', 'anysearch_', 'terminal_'],
    exact: ['suggest_next_steps'],
  },

  // 责任审计（[内部]叶子）：只读审计责任划分/重叠/悬空/边界/时效；不碰终端/云盘/视频、不交谈。
  'cs-dev-audit': {
    prefixes: ['deck_', 'session_', 'anysearch_', 'terminal_'],
    exact: ['suggest_next_steps'],
  },

  // 资料解题（[内部]叶子）：按任务包推演课件经典题的题干/答案/思路/步骤，数值复算。
  // 禁 deck/session/anysearch/terminal_（不碰终端/视频/云盘）；不交谈 → 禁 suggest_next_steps；
  // **禁 mineru 家族**：解题只吃回执 `cards/stem`，回源读页＝越界（同 synth，见文件头 2026-11-27）。
  'cs-res-solve': {
    prefixes: ['deck_', 'session_', 'anysearch_', 'terminal_'],
    exact: ['suggest_next_steps', 'read_pdf', 'async_parse_pdf'],
  },

  // 开卷协调只在本地编排与派发。摄取、装配、Chromium 渲染和机检由脚本执行。
  // ask_user_question 是它向用户要决策的唯一形态（插件在 preset-cs-ob-coord.plugins 挂载），不得裁掉。
  'cs-ob-coord': {
    prefixes: ['deck_', 'session_', 'anysearch_', 'terminal_'],
    exact: ['suggest_next_steps', 'read_pdf', 'async_parse_pdf'],
  },

  // 开卷规划只读笔记、提纲和摄取脚本的单元摘要，写细目表、分区表与骨架。
  // 不读图（2026-12-13 审计 P1）：候选图/图值归编写与复核，规划看 ingest 的 images 路径即可。
  'cs-ob-plan': {
    prefixes: ['deck_', 'session_', 'anysearch_', 'terminal_'],
    exact: ['suggest_next_steps', 'read_pdf', 'async_parse_pdf', 'read_image'],
  },

  // 开卷编写只读派定分区的材料与任务包，写本区条目与回执。
  'cs-ob-write': {
    prefixes: ['deck_', 'session_', 'anysearch_', 'terminal_'],
    exact: ['suggest_next_steps', 'read_pdf', 'async_parse_pdf'],
  },

  // 开卷复核只读草稿、细目表和本地源，bash 用于读源和发回执。预设关闭自身 fs 写；
  // 这里同时挡住继承层可能出现的 write/edit。v1 源是 pptx/docx/txt，无须 MinerU。
  'cs-ob-verify': {
    prefixes: ['deck_', 'session_', 'anysearch_', 'terminal_'],
    exact: ['suggest_next_steps', 'read_pdf', 'async_parse_pdf', 'write', 'edit'],
  },

  // 开卷规划复核（2026-12-20）只读 blueprint 与单元清单，判结构性；写已结构性关闭，继承层一并挡。
  'cs-ob-planverify': {
    prefixes: ['deck_', 'session_', 'anysearch_', 'terminal_'],
    exact: ['suggest_next_steps', 'read_pdf', 'async_parse_pdf', 'write', 'edit'],
  },

  // 开卷成品评估（开发线，按需）只读运行目录、回执与成品，产出 pass/fail + P0/P1/P2。
  // 预设关闭自身 fs 写；继承层 write/edit 与 mineru 一并挡住，避免越权改成品或回源重做机检。
  'cs-ob-grade': {
    prefixes: ['deck_', 'session_', 'anysearch_', 'terminal_'],
    exact: ['suggest_next_steps', 'read_pdf', 'async_parse_pdf', 'write', 'edit'],
  },
}

// 开发维护预设 cs-dev：不设屏蔽。office/mineru/archify 等特征工具已改为「按预设显式挂载、
// 全局默认不加载」，不会漏进 dev；browser 是全局插件（按 BROWSER 分级），dev 保留全套用以
// 亲自核验各角色所见页面。故 dev 无 DENY、无 BROWSER 限制。

/**
 * browser_* 按角色分级（职责划分，不是省 token）：
 *   - 解析层 cs-hw-parse：只读（snapshot/screenshot/get_text/list_tabs/wait/follow_tab）
 *   - 协调层 cs-hw-coord：读写全给（开哈希页、填作答框、读回验证）
 *   - 工人 / 复核员：全禁（用户与解析层在用浏览器，子代理并行点击会互相打断）
 *   - 开卷线生产四角色与成品评估：全禁（本地生产/只读评估，渲染走脚本）
 */
const BROWSER_DENY_PRESETS = new Set([
  'cs-hw-worker', 'cs-hw-verify', 'cs-res-collect', 'cs-res-synth', 'cs-res-verify', 'cs-res-solve',
  'cs-res-grade', 'cs-hw-grade', 'cs-dev-audit',
  'cs-ob-coord', 'cs-ob-plan', 'cs-ob-write', 'cs-ob-verify', 'cs-ob-planverify', 'cs-ob-grade',
])
const BROWSER_READ_KEEP = new Set([
  'browser_snapshot',
  'browser_screenshot',
  'browser_get_text',
  'browser_list_tabs',
  'browser_wait',
  'browser_follow_tab',
  'browser_evaluate',
])
const BROWSER_READONLY_PRESETS = new Set(['cs-hw-parse'])

/** 需要 agentPresets 判断预设归属；需要 tools 读 restrictableNames 并上锁。 */
export const inject = ['agentPresets', 'tools']

/**
 * 这个 agent 的预设要不要上锁，返回它对应的禁用规则。
 * @param agent 刚创建的 agent。
 * @param presets agentPresets 服务。
 * @returns { presetId, rule } 或 undefined（不需要上锁）。
 */
function ruleFor(agent, presets) {
  const presetId = presets?.composedPreset?.(agent.ctx)
  if (presetId === undefined) return undefined
  const rule = DENY[presetId]
  const browserMode = BROWSER_DENY_PRESETS.has(presetId)
    ? 'none'
    : BROWSER_READONLY_PRESETS.has(presetId)
      ? 'read'
      : undefined
  if (rule === undefined && browserMode === undefined) return undefined
  return {
    presetId,
    prefixes: rule?.prefixes ?? [],
    exact: rule?.exact ?? [],
    browserMode,
  }
}

/**
 * 从一个 scope 的 restrictableNames 里挑出要禁的名字。
 *
 * restrict() 对未知名字是整体失败（一个名字不认识就抛错，整个过滤器作废），所以必须
 * 按当前实际可禁的集合筛。宿主插件增减、bundle 顺序变化都会让集合漂移，写死清单会在
 * 下次加插件时把整行炸掉。
 *
 * 传 agent.ctx 而不是 preset scope：两边算出的宿主名字相同，但 restrict() 最终挂在
 * agent 自己的 layer 上，读写用同一个 scope 才不会出现「读得到、写不进」的偏差。
 * @param tools ToolRuntime。
 * @param scope 上锁的 agent scope。
 * @param rule 该预设的禁用规则。
 * @returns 该 scope 上确实可禁的名字。
 */
function denyNames(tools, scope, rule) {
  const restrictable = tools.view(scope).restrictableNames
  const picked = []
  for (const name of restrictable) {
    if (rule.exact.includes(name) || rule.prefixes.some((prefix) => name.startsWith(prefix))) {
      picked.push(name)
      continue
    }
    if (!name.startsWith('browser_')) continue
    if (rule.browserMode === 'none') picked.push(name)
    else if (rule.browserMode === 'read' && !BROWSER_READ_KEEP.has(name)) picked.push(name)
  }
  return picked.sort()
}

/** logger 不一定有 error（Cordis 版本差异）；优先 error 级，退回 warn，绝不让记日志本身抛错。 */
function logError(ctx, message) {
  const logger = ctx.logger
  if (typeof logger?.error === 'function') logger.error(message)
  else logger?.warn?.(message)
}

export const name = 'cs-assistant-web/tool-filter'

/**
 * 给每个 CS 预设的 agent 按档上锁。
 *
 * 在 agent/created 时同步上锁：restrict() 是同步调用，效果写进该 agent 自己 layer 的
 * restrictions，从该 agent 第一次请求起就生效——不存在「先看到 schema、下一轮才消失」
 * 的窗口。
 *
 * 失败只告警不抛错：锁没上成不该让 agent 起不来，persona 纪律仍在兜底。
 * @param ctx 挂载这个插件的 context（Host 层兄弟条目，无 scope）。
 */
export function apply(ctx) {
  // 已经上过锁的 agent，避免重复 restrict（tools/change 会再次触发本函数）。
  const applied = new WeakSet()

  const tryLock = (agent) => {
    if (agent === undefined || applied.has(agent)) return
    const target = ruleFor(agent, ctx.get('agentPresets'))
    if (target === undefined) return // 预设尚未绑定，或与本插件无关——留待后续时机
    const tools = ctx.get('tools')
    if (tools === undefined) {
      ctx.logger.warn('cs-assistant-web/tool-filter: no tools service — lock not applied')
      applied.add(agent)
      return
    }
    const names = denyNames(tools, agent.ctx, target)
    if (names.length === 0) {
      ctx.logger.warn(`cs-assistant-web/tool-filter: no restrictable names for preset ${target.presetId}`)
      applied.add(agent)
      return
    }
    try {
      agent.ctx.tools.restrict({ deny: names })
    } catch (error) {
      ctx.logger.warn(`cs-assistant-web/tool-filter: restrict failed for ${target.presetId}: ${String(error)}`)
      applied.add(agent)
      return
    }
    // 复核：deny 的名字确实从可见集合里消失了才算锁上。restrict() 成功但没生效是最危险的情形
    // （persona 写着「结构性禁用」，模型会以为看不到，实际调得到），所以这里必须校验。
    const stillVisible = (() => {
      try {
        const visible = tools.view(agent.ctx).visible // Map<name, definition>；restrict 后不含被禁名
        return names.filter((n) => visible.has(n))
      } catch (error) {
        ctx.logger.warn(`cs-assistant-web/tool-filter: 无法复核 ${target.presetId} 的可见工具集: ${String(error)}`)
        return []
      }
    })()
    if (stillVisible.length > 0) {
      logError(
        ctx,
        `cs-assistant-web/tool-filter: ${target.presetId} 的 restrict 未生效，${stillVisible.length} 个工具仍可见（${stillVisible.slice(0, 6).join(', ')}${stillVisible.length > 6 ? ', …' : ''}）`,
      )
      applied.add(agent)
      return
    }
    ctx.logger.info(
      `cs-assistant-web/tool-filter: ${target.presetId} denied ${names.length} host tools (${names.slice(0, 6).join(', ')}${names.length > 6 ? ', …' : ''})`,
    )
    applied.add(agent)
  }

  // 时机一：agent 创建。此时预设可能已经绑定（子代理是 spawn 时带预设）。
  ctx.on('agent/created', ({ agent }) => {
    tryLock(agent)
  })

  // 时机二：预设绑定。根 agent 常常是「先建空白、后挂预设」，且 select() 是异步的，
  // agent/created 时 composedPreset 还是 undefined，只靠时机一会整个漏掉根代理
  // （实测：一次真实运行里根拿到 66 个工具、anysearch/deck_/browser_ 全在，锁根本没上）。
  ctx.on('agent-preset/selected', (sessionId) => {
    tryLock(ctx.get('agents')?.get?.(sessionId))
  })

  // 时机三：兜底。任何工具集变化后扫一遍活 agent，把还没锁上的补上。
  ctx.on('tools/change', () => {
    for (const agent of ctx.get('agents')?.list?.() ?? []) tryLock(agent)
  })
}
