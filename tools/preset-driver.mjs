#!/usr/bin/env node
/**
 * preset-driver — 开发调试自动化的第一段：**新鲜度门禁**（P0）。
 *
 * 回答一个问题：**某个 dsh web 进程加载的预设字节，是不是磁盘上的最新版？**
 * 做法：进程内 `agentPresets/read`（注册表把 plugins 按 loader 方言 dump）对
 *       磁盘 `cordis.patch.yml` 同一预设块按**同方言** dump，逐预设逐字节比对。
 *       不消耗模型调用、不建会话、不写任何生产文件。
 *
 * 用法：
 *   node tools/preset-driver.mjs freshness                     # 启动一个临时 B，比对全部 cs-* 预设
 *   node tools/preset-driver.mjs freshness --preset cs-dev,cs-res-coord
 *   node tools/preset-driver.mjs freshness --url <带 token 的 dsh web URL>   # 附着已启动实例
 *   node tools/preset-driver.mjs boot [--keep]                 # 只启动并打印 PID/URL（调试用）
 *   node tools/preset-driver.mjs run --workspace <id|路径> --preset <id> --prompt <file|-> [--route <provider/model>] [--budget 15] [--no-audit] [--json]
 *   node tools/preset-driver.mjs hw-file [--workspace 自动作业] [--route <provider/model>] [--budget <分钟，默认不设>] [--json]
  node tools/preset-driver.mjs hw-verify --dir <运行目录> [--dir <...>] [--json]   # 只复检既有产物
  node tools/preset-driver.mjs res-verify --dir <课程目录> [--json]
  node tools/preset-driver.mjs res-real --course <课程|路径> [--queue-id <id>] [--queue-item <n>] [--keep-parts] [--plan] [--route <provider/model>] [--budget <分钟，默认不设>] [--debug-dir <dir>] [--json]
  node tools/preset-driver.mjs ob-real --course <科目> [--queue-id <id>] [--queue-item <n>] [--plan] [--route <provider/model>] [--budget <分钟，默认不设>] [--debug-dir <dir>] [--single-sheet] [--json]
 *
 * 选项：--patch-file <cordis.patch.yml>（默认本 bundle）· --dsh <bin> ·
 *       --json（机器可读 verdict）· --keep-host（freshness 收工后保留 B）· --timeout <ms>
 *
 * 退出码：0 全部一致 · 1 有漂移（或启动/附着失败）· 2 用法错误。
 *
 * 判据（编号唯一、只追加）：
 *   F1 每个被审预设在**进程内**的声明 dump，与磁盘同预设块的同方言 dump **逐字节相等**。
 *   F2 被审集合非空；`--preset` 点名的预设必须存在于磁盘（否则是拼错，不是漂移）。
 *   F3 收工：B 收到 SIGTERM 后干净退出；driver 不因 process.exit 跳过清场（finally + exitCode）。
 *   F4 漂移方向可判：磁盘有/进程没有 = `stale`（等待窗口内可能收敛）；进程有/磁盘没有 = `ghost`
 *      （实测删除不随热重载传播，只有重启能清）；默认 `--wait 10` 秒内收敛即 PASS。
 *
 * run 判据（P1）：
 *   R1 建会话必须显式传 `agentPreset` 并断言返回的 `agentPreset` —— 省略会静默落到
 *      selectedDefault（本 profile = cs-dev），测错角色而退出码全正常。
 *   R2 等完成用 `session/wait` 循环：`timeout` 是正常返回值（不是失败），循环到 `idle`/`input-required`。
 *   R3 收工后跑 `session-tools-audit <sessionId>`（默认开）：真实会话的委派工具必须与声明一致。
 *
 * hw-file 判据（P2）：
 *   H1 新鲜度前置：B 加载的预设字节必须与磁盘一致（F1，10s 收敛窗口）；不齐则拒绝跑。
 *   H2 收工取**盘上证据**：`_run/` 下 T0 后新出现的**每个**运行目录（非 SIM-*），
 *      `回执/HW-report*` 存在且 `交付/` 非空；idle 只作辅助（idle∧证据未齐 → 退避继续等）。
 *   H3 逐目录机检：`hw-reconcile <dir>` exit 0；每个 `HW-report` 过 `handoff check`。任一红即 fail。

 *
 * res-real 判据（自驱动单轮）：
 *   A1 清场：成品目录**先复制**到基线槽并校验文件数、再删原件（搬走，课程目录不留成品）；
 *      复制不完整即中止（不删任何东西）。
 *   A2 新鲜度前置（F1）。
 *   A3 会话：cs-res-coord + 显式 preset 断言；prompt = 课程目录一行 + `整理资料 <课程>，启用debug`。
 *   A4 收口＝会话树连续 2 轮 idle（每轮先 `session/wait` 再 `session/list` 看全树）；预算 90 分钟兜底。
 *   A5 机检 + 指标（collect-audit / receipt-crosscheck / product-lint / multitalk / wake-stall / 单图 read_image 次数）。
 *
 * ob-real 判据（开卷线自驱动单轮，编号接续 A）：
 *   O1 清场：每个成品目录 开卷手册-<戳>/ 先复制到 .baselines/开卷线/<科目>/_baseline-<戳>/ 并校验（文件数+字节），
 *      全部成功后才删科目根成品目录、清过程产物（_meta/* 全删、其它 _ 前缀、根污染）；复制不完整即中止（不删任何东西）。
 *      _source/、科目参数.md、已确认细目表.md 永不删；默认只留最近一槽，--queue-id 起点之后的槽全留。
 *   O2 新鲜度前置（F1）。
 *   O3 会话：cs-ob-coord + 显式 preset 断言；prompt 首行科目目录、第二行「开卷资料 <科目>，启用debug」；
 *      不解析细目表确认（自驱动不等确认，按规格 7.1 记「细目表未经人确认」）。
 *   O4 收口＝整棵会话树连续 2 轮 idle（复用 treeIdle / tickDecision）。
 *   O5 收口机检：只调 node tools/ob-run.mjs audit --subject <科目根> [--single-sheet]；
 *      audit exit 0 + JSON 才算过（清单完整、G0/G1/G2/G3、预期回执与 PDF 全过）。driver 不再猜最新、
 *      不再重跑旧机检；非 idle（运行错误／输入未完成／预算到点）立即停机，不审计、不归档。
 *   --debug-dir 只写维护日志；生产 debug 由入口「启用debug」触发（自驱动默认注入），与资料线同。
 *
 * 边界（有意不覆盖）：
 *   - skills/ 与 docs/ 是**热加载**，不进预设 dump —— 本门禁只覆盖"预设声明"字节；
 *   - 附着模式要求 URL 带 token（launchToken 每进程随机，只经 stdout 打印一次）；
 *   - 检查正在跑的 A（3080）需要 `/ext/bridge`（会短暂顶掉 Firefox 扩展），P0 不做。
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  DEFAULT_COURSE_WS, BASELINE_ROOT, parseCourseQueue, resolveCourses,
  productDirs as resProductDirs, planClean, applyClean, keepPartsMarker,
} from './lib/res-line.mjs'
import {
  DEFAULT_OB_WS, parseObTrigger, resolveSubjects, obProductDirs,
  planObClean, applyObClean, slotDirForOb, obProductStamp, obTreeStats,
  obSlotContentStats,
} from './lib/ob-line.mjs'
import { fileURLToPath } from 'node:url'
import { isMain } from './lib/is-main.mjs'
import {
  bootWeb, diskPresetDump, diskPresetIds, mintCookie, rpc, stopChild,
} from './lib/remote-client.mjs'
import {
  DEFAULT_ENTRY_ROUTE, parseRoute, writeRouteOverlay, assertSessionRoute,
} from './lib/entry-route.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_BUNDLE = path.resolve(here, '..')

function usage(msg) {
  if (msg) console.error(`preset-driver: ${msg}`)
  console.error(`用法:
  node tools/preset-driver.mjs freshness [--preset <id[,id]>] [--url <带 token 的 URL>] [--wait <秒>] [--json]
  node tools/preset-driver.mjs run --workspace <id|路径> --preset <id> --prompt <file|-> [--budget 15] [--no-audit] [--json]
  node tools/preset-driver.mjs hw-file [--workspace 自动作业] [--route <provider/model>] [--budget <分钟，默认不设>] [--json]
  node tools/preset-driver.mjs hw-verify --dir <运行目录> [--dir <...>] [--json]   # 只复检既有产物
  node tools/preset-driver.mjs res-verify --dir <课程目录> [--json]
  node tools/preset-driver.mjs res-real --course <课程|路径> [--queue-id <id>] [--queue-item <n>] [--keep-parts] [--plan] [--route <provider/model>] [--budget <分钟，默认不设>] [--debug-dir <dir>] [--json]
  node tools/preset-driver.mjs ob-real --course <科目> [--queue-id <id>] [--queue-item <n>] [--plan] [--route <provider/model>] [--budget <分钟，默认不设>] [--debug-dir <dir>] [--single-sheet] [--json]
  node tools/preset-driver.mjs boot [--keep] [--keep-host] [--json]`)
  process.exit(2)
}

/** 入口路由：给这个 B 挂一份 patch overlay（默认 role-fast），不写 profile、不影响 A。 */
function entryRouteFor(opts) {
  const route = opts.route ?? DEFAULT_ENTRY_ROUTE
  const dir = opts.debugDir ?? fs.mkdtempSync(path.join(process.env.TMPDIR ?? process.env.TEMP ?? '/tmp', 'drv-route-'))
  const patch = writeRouteOverlay(dir, route)
  return { route, patch }
}

/** 建会话后断言实际路由（读首个 request/header），零模型调用；不符即抛，省下一次 10 分钟空转。 */
async function assertEntryRoute(opts, sessionId, route, checks, code) {
  const got = await assertSessionRoute({ sessionId, expect: route })
  if (opts.debugDir) dlog(opts.debugDir, 'route.assert', { expect: route, actual: got.actual, ok: got.ok })
  const shown = got.actual ? `${got.actual.provider}/${got.actual.model}` : '未取到 request/header'
  checks.push({ cmd: 'entry-route', target: sessionId, exit: got.ok ? 0 : 1, detail: `${shown} (期望 ${route})` })
  if (!got.ok) throw new Error(`${code} 失败：入口路由不符，期望 ${route}，实际 ${shown}（默认值可能又落回不可用线路）`)
  return got
}

function parseArgs(argv) {
  const opts = { cmd: argv[0], json: false, keep: false, keepHost: false, timeoutMs: 90_000 }
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--json') opts.json = true
    else if (a === '--keep') opts.keep = true
    else if (a === '--keep-host') opts.keepHost = true
    else if (a === '--preset') opts.presets = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    else if (a === '--url') opts.url = argv[++i]
    else if (a === '--dsh') opts.dsh = argv[++i]
    else if (a === '--patch-file') opts.patchFile = argv[++i]
    else if (a === '--timeout') opts.timeoutMs = Number(argv[++i]) || 90_000
    else if (a === '--wait') opts.waitSec = Number(argv[++i]) || 10
    else if (a === '--workspace') opts.workspace = argv[++i]
    else if (a === '--cwd') opts.cwd = argv[++i]
    else if (a === '--prompt') opts.prompt = argv[++i]
    else if (a === '--queue-id') opts.queueId = argv[++i]
    else if (a === '--queue-item') opts.queueItem = Number(argv[++i]) || null
    else if (a === '--budget') opts.budgetMin = Number(argv[++i]) || null   // 不传＝不设墙钟上限
    else if (a === '--no-audit') opts.noAudit = true
    else if (a === '--dir') (opts.verifyDirs ??= []).push(argv[++i])
    else if (a === '--course') opts.course = argv[++i]
    else if (a === '--keep-parts') opts.keepParts = true
    else if (a === '--plan') opts.plan = true
    else if (a === '--debug-dir') opts.debugDir = argv[++i]
    else if (a === '--single-sheet') opts.singleSheet = true
    else if (a === '--route') opts.route = argv[++i]
    else if (a === '-h' || a === '--help') usage()
    else usage(`未知参数 ${a}`)
  }
  return opts
}

function firstDiff(a, b) {
  if (a === b) return null
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i
  return n
}

/** 漂移方向：磁盘有而进程没有 = stale（可能仍在热重载窗口）；进程有而磁盘没有 = ghost（只能重启清）。 */
export function driftDirection(disk, live) {
  // 多重集包含判断：disk ⊆ live ⇒ 进程多出来的行 = ghost；live ⊆ disk ⇒ 进程缺行 = stale
  const count = (text) => {
    const m = new Map()
    for (const line of text.split('\n')) m.set(line, (m.get(line) ?? 0) + 1)
    return m
  }
  const missing = (from, into) => {
    for (const [line, n] of from) if ((into.get(line) ?? 0) < n) return true
    return false
  }
  const d = count(disk), l = count(live)
  const liveMissing = missing(d, l) // disk 有、live 缺
  const liveExtra = missing(l, d) // live 有、disk 缺
  if (!liveMissing && liveExtra) return 'ghost'
  if (liveMissing && !liveExtra) return 'stale'
  return 'both'
}

/** 逐预设比对 live vs disk；`waitSec` 内轮询收敛。返回 { results, pending }。 */
async function comparePresets(url, cookie, patchFile, ids, waitSec) {
  const deadline = Date.now() + waitSec * 1000
  let results = [], pending = []
  while (true) {
    results = []; pending = []
    for (const id of ids) {
      const disk = diskPresetDump(patchFile, id)
      const live = String((await rpc(url, 'agentPresets/read', { agentPreset: id }, { cookie })).content ?? '').trimEnd()
      const off = firstDiff(disk, live)
      results.push({ id, equal: off === null, diskBytes: disk.length, liveBytes: live.length, diffAt: off, ...(off === null ? {} : { direction: driftDirection(disk, live) }) })
      if (off !== null) pending.push(id)
    }
    if (pending.length === 0 || Date.now() >= deadline) return { results, pending }
    await new Promise((r) => setTimeout(r, 2000))
  }
}

async function freshness(opts) {
  const patchFile = path.resolve(opts.patchFile ?? path.join(DEFAULT_BUNDLE, 'cordis.patch.yml'))
  if (!fs.existsSync(patchFile)) usage(`patch 文件不存在：${patchFile}`)
  const allIds = diskPresetIds(patchFile)
  const want = opts.presets ?? allIds
  const missing = want.filter((id) => !allIds.includes(id))
  if (missing.length) usage(`--preset 点名的预设不存在于磁盘：${missing.join(', ')}`)
  if (want.length === 0) usage('磁盘上没有任何 cs-* 预设可审（F2）')

  let child = null
  let attached = false
  let url = opts.url
  let bootMs = null
  let failed = false
  // 失败原因随结论回显：旧版只打 stderr，结论行照写 PASS（2026-12-13「0/18 · PASS」假绿）。
  let failReason = null
  const waitSec = opts.waitSec ?? 10
  const results = []

  try {
    if (url) {
      attached = true
      await mintCookie(url) // 先验凭证；失败就是附着失败
    } else {
      const b = await bootWeb({ dsh: opts.dsh, cwd: DEFAULT_BUNDLE, timeoutMs: opts.timeoutMs })
      child = b.child
      url = b.url
      bootMs = b.ms
      if (b.probePort) console.error(`preset-driver: 注意端口 ${b.port} 在 Firefox 扩展探测列表内，可能抢走 A 的浏览器桥`)
      await mintCookie(url)
    }

    const cookie = await mintCookie(url)
    // 先快照一轮；有漂移就轮询（配置增改可能被运行中进程在数秒内热重载）
    const { results: rs, pending } = await comparePresets(url, cookie, patchFile, want, waitSec)
    results.push(...rs)
    failed = pending.length > 0
  } catch (err) {
    failReason = String(err?.message ?? err)
    console.error(`preset-driver: freshness 失败 — ${failReason}`)
    failed = true
  } finally {
    if (child) {
      const clean = await stopChild(child)
      if (!clean) console.error('preset-driver: B 未在 SIGTERM 后退出，已 SIGKILL 兜底（请人工确认无残留）')
      if (opts.keepHost) console.error('preset-driver: --keep-host 只对 boot 有意义，freshness 已正常收工')
    }
  }

  // 假绿守卫（2026-12-13 实测）：附着模式下曾出现「0 个预设 · PASS」——一个也没比就判过。
  // 比较结果数必须等于应比数，否则 drift，并把「只比了 N/M」写进结论行。
  const shortfall = results.length !== want.length
  if (shortfall) failed = true
  const drift = results.filter((r) => !r.equal)
  const verdict = {
    at: new Date().toISOString(),
    stage: 'freshness',
    attached,
    patchFile,
    patchFileMtime: fs.statSync(patchFile).mtime.toISOString(),
    bootMs,
    presets: results,
    verdict: failed ? 'drift' : 'pass',
    shortfall,
    failReason,
  }
  if (opts.json) {
    console.log(JSON.stringify(verdict, null, 2))
  } else {
    console.log(`freshness: ${results.length}/${want.length} 个预设 · 磁盘 ${path.basename(patchFile)}（mtime ${verdict.patchFileMtime}）`)
    if (shortfall) console.error(`preset-driver: 只比了 ${results.length}/${want.length} 个预设——进程未返回其余预设的声明，按 drift 计（不比 = 不算通过）`)
    for (const r of results) {
      const hint = r.direction === 'ghost' ? '  ← ghost：进程持有磁盘已删除的字节，只有重启能清'
        : r.direction === 'stale' ? '  ← stale：磁盘有而进程没有（热重载未生效/已超窗口），重启' : ''
      console.log(`  ${r.equal ? 'PASS' : 'FAIL'}  ${r.id}  disk=${r.diskBytes}B live=${r.liveBytes}B${r.equal ? '' : `  first diff @${r.diffAt}${hint}`}`)
    }
    if (attached) console.log('  （附着模式：未启动新实例）')
    else console.log(`  （B 启动 ${bootMs}ms，收工 SIGTERM）`)
    console.log(drift.length || shortfall
      ? `freshness: DRIFT — ${drift.length ? drift.map((r) => `${r.id}(${r.direction ?? '?'})`).join(', ') : ''}` +
        `${shortfall ? `${drift.length ? '；' : ''}只比了 ${results.length}/${want.length} 个预设` : ''}` +
        `${failReason ? `；原因：${failReason}` : ''}` +
        `（不比或比不齐都不算通过；等满 ${waitSec}s 仍不齐 → 重启该进程）`
      : `freshness: PASS — 进程内声明与磁盘逐字节一致（等待窗口 ${waitSec}s 内收敛）`)
  }
  return failed ? 1 : 0
}

// ── P1：run 通用会话 ─────────────────────────────────────────────
function workspaceLedger() {
  const file = path.join(process.env.HOME ?? '', '.dsh/storages/workspace.json')
  if (!fs.existsSync(file)) throw new Error(`工作区账本不存在：${file}`)
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

/** --workspace 接受 id / 绝对路径 / 标题 / 路径末段；返回 { workspaceId, title }。 */
function resolveWorkspace(want) {
  if (!want) throw new Error('run 需要 --workspace <id|路径>')
  const data = workspaceLedger()
  const workspaces = Object.entries(data.tables?.workspaces ?? {}).map(([id, w]) => ({ id, ...w }))
  const hit = workspaces.find((w) => w.id === want)
    ?? workspaces.find((w) => w.path === want)
    ?? workspaces.find((w) => w.title === want)
    ?? workspaces.find((w) => path.basename(w.path ?? '') === want)
  if (!hit) throw new Error(`工作区未登记：「${want}」。可用：${workspaces.map((w) => w.title).join(' / ')}`)
  return { workspaceId: hit.id, title: hit.title }
}

function readPrompt(where) {
  const text = where === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(where, 'utf8')
  if (!text.trim()) throw new Error('prompt 为空：网关要求非空白文本')
  return text.trim()
}

/** 从 wait.output.records（event 信封）提最终 assistant 文本。 */
function replyText(records) {
  for (const r of records) {
    const msg = r?.event?.data?.message
    if (!msg || msg.role !== 'assistant') continue
    const text = (msg.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n')
    if (text.trim()) return text.trim()
  }
  return ''
}

async function driveSession(url, token, { sessionId, budgetMs = null, timeoutMs = 30_000 }) {
  const t0 = Date.now()
  let last = null
  while (budgetMs == null || Date.now() - t0 < budgetMs) {
    last = await rpc(url, 'session/wait', { request: { sessionId, timeoutMs } }, { cookie: token })
    if (last.reason !== 'timeout') return { last, elapsedMs: Date.now() - t0 }
  }
  throw new Error(`--budget ${Math.round(budgetMs / 60000)} 分钟到点仍未到站（最后 reason=timeout）`)
}

async function runCmd(opts) {
  if (!opts.presets || opts.presets.length !== 1) usage('run 需要单个 --preset <id>')
  const preset = opts.presets[0]
  if (!opts.prompt) usage('run 需要 --prompt <file|->')
  let ws
  try { ws = opts.cwd ? { workspaceId: undefined, title: opts.cwd } : resolveWorkspace(opts.workspace) }
  catch (err) { usage(err.message) }
  const prompt = readPrompt(opts.prompt)
  // run 子命令的墙钟上限同样默认不设：会话该跑多久由它自己的收口决定，不由墙钟决定
  const budgetMs = opts.budgetMin == null ? null : opts.budgetMin * 60_000

  let child = null
  let sessionId = null
  let failed = false
  const checks = []
  let reason = null, elapsedMs = 0, reply = ''

  try {
    const er = entryRouteFor(opts)
    const b = await bootWeb({ dsh: opts.dsh, cwd: DEFAULT_BUNDLE, timeoutMs: opts.timeoutMs, patch: er.patch })
    child = b.child
    const url = b.url
    const cookie = await mintCookie(url)

    // R1：显式 preset + 断言返回（防静默落 selectedDefault）
    const created = await rpc(url, 'session/create', {
      request: opts.cwd ? { cwd: opts.cwd, agentPreset: preset } : { workspaceId: ws.workspaceId, agentPreset: preset },
    }, { cookie })
    sessionId = created.sessionId
    checks.push({ cmd: 'session/create', exit: created.agentPreset === preset ? 0 : 1, detail: `agentPreset=${created.agentPreset}` })
    if (created.agentPreset !== preset) throw new Error(`R1 失败：create 返回 preset=${created.agentPreset}，期望 ${preset}`)

    await rpc(url, 'session/prompt', {
      request: { requestId: `drv-${randomUUID()}`, sessionId, mode: 'queue', content: [{ type: 'text', text: prompt }], clientTimeZone: 'Asia/Shanghai' },
    }, { cookie })
    checks.push({ cmd: 'session/prompt', exit: 0, detail: `${prompt.length}B` })
    await assertEntryRoute(opts, sessionId, er.route, checks, 'R1')

    const { last, elapsedMs: e } = await driveSession(url, cookie, { sessionId, budgetMs })
    reason = last.reason
    elapsedMs = e
    checks.push({ cmd: 'session/wait', exit: 0, detail: `reason=${reason} ${Math.round(e / 1000)}s records=${last.output?.records?.length ?? 0}` })
    reply = replyText(last.output?.records ?? [])

    // R3：真实会话对账（默认开）
    if (!opts.noAudit) {
      let out = '', code = 1
      try {
        out = execFileSync('node', [path.join(DEFAULT_BUNDLE, 'tools/session-tools-audit.mjs'), sessionId], { encoding: 'utf8', cwd: DEFAULT_BUNDLE })
        code = 0
      } catch (e) { out = String(e.stdout ?? '') + String(e.stderr ?? ''); code = e.status ?? 1 }
      checks.push({ cmd: 'session-tools-audit', exit: code, detail: out.trim().split('\n').filter(Boolean).slice(-1)[0] ?? '' })
    }
    if (checks.some((c) => c.exit !== 0)) failed = true
  } catch (err) {
    console.error(`preset-driver: run 失败 — ${err?.message ?? err}`)
    failed = true
  } finally {
    if (child) {
      const clean = await stopChild(child)
      if (!clean) console.error('preset-driver: B 未在 SIGTERM 后退出，已 SIGKILL 兜底')
    }
  }

  const verdict = {
    at: new Date().toISOString(), stage: 'run', preset,
    workspace: ws.title, sessionId, reason, elapsedMs, reply,
    checks, verdict: failed ? 'fail' : 'pass',
  }
  if (opts.json) console.log(JSON.stringify(verdict, null, 2))
  else {
    console.log(`run: preset=${preset} workspace=${ws.title} session=${sessionId}`)
    for (const c of checks) console.log(`  ${c.exit === 0 ? 'PASS' : 'FAIL'}  ${c.cmd}${c.detail ? `  (${c.detail})` : ''}`)
    if (reply) console.log(`  reply: ${reply.slice(0, 400).replaceAll('\n', ' ')}`)
    console.log(`  ${failed ? 'run: FAIL' : 'run: PASS'} — reason=${reason ?? 'n/a'} ${Math.round(elapsedMs / 1000)}s`)
  }
  return failed ? 1 : 0
}

// ── P2：hw-file（作业线 · 来源=文件 / 交付=文件）────────────────
function runBaseOf(workspacePath) { return path.join(workspacePath, '_run') }
const isSim = (name) => name.startsWith('SIM-')
/** 真回执 = HW-report*.json；排除 `.facts.json` 中间产物（实测会被误认成回执）。 */
export const isReportFile = (f) => /^HW-report.*\.json$/.test(f) && !f.includes('.facts.')
export function hasReport(dir) {
  const rd = path.join(dir, '回执')
  return fs.existsSync(rd) && fs.readdirSync(rd).some(isReportFile)
}
export function reportFiles(dir) {
  const rd = path.join(dir, '回执')
  return fs.existsSync(rd) ? fs.readdirSync(rd).filter(isReportFile) : []
}
export function hasDeliver(dir) {
  const dd = path.join(dir, '交付')
  return fs.existsSync(dd) && fs.readdirSync(dd).length > 0
}
/** 递归找「回执/HW-report*」所在目录：解析层可能把运行根放在 _run/<stamp> 目录、SIM 目录、SIM 下作业子目录，不能假设层级。 */
export function findReportDirs(base, sinceMs) {
  const out = []
  const walk = (dir, depth) => {
    if (depth > 4) return
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    const rd = entries.find((e) => e.isDirectory() && e.name === '回执')
    if (rd) {
      const reports = reportFiles(dir)
      if (reports.length) out.push({ dir, reports })
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue
      if (['附件', '回执', '答案', '交付', '图', 'tmp', 'debug'].includes(e.name)) continue
      walk(path.join(dir, e.name), depth + 1)
    }
  }
  walk(base, 0)
  return out
    .filter((x) => { try { return fs.statSync(x.dir).mtimeMs > sinceMs - 5000 } catch { return false } })
    .sort((a, b) => fs.statSync(a.dir).mtimeMs - fs.statSync(b.dir).mtimeMs)
}
function newestMtime(dirs) {
  return dirs.reduce((m, d) => Math.max(m, fs.statSync(d).mtimeMs), 0)
}
function execCheck(cmd, args) {
  try { return { cmd, target: args[args.length - 1], exit: 0, detail: execFileSync(cmd, args, { encoding: 'utf8', cwd: DEFAULT_BUNDLE, timeout: 120_000 }).trim() } }
  catch (e) { return { cmd, target: args[args.length - 1], exit: e.status ?? 1, detail: (String(e.stdout ?? '') + String(e.stderr ?? '')).trim() } }
}

async function hwVerifyCmd(opts) {
  const dirs = (opts.verifyDirs ?? []).map((d) => path.resolve(d))
  if (!dirs.length) usage('hw-verify 需要至少一个运行目录')
  const checks = []
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) { checks.push({ cmd: 'exists', target: dir, exit: 1, detail: '目录不存在' }); continue }
    const rec = execCheck('node', [path.join(DEFAULT_BUNDLE, 'tools/hw-reconcile.mjs'), dir])
    checks.push({ cmd: 'hw-reconcile', target: dir, exit: rec.exit, detail: rec.detail.split('\n').filter(Boolean).slice(-1)[0] ?? '' })
    for (const f of reportFiles(dir)) {
      const chk = execCheck('node', [path.join(DEFAULT_BUNDLE, 'tools/handoff.mjs'), 'check', 'HW-report', path.join(dir, '回执', f)])
      checks.push({ cmd: 'handoff check', target: path.join(dir, '回执', f), exit: chk.exit, detail: chk.detail.split('\n')[0] ?? '' })
    }
  }
  const failed = checks.some((c) => c.exit !== 0)
  const verdict = { at: new Date().toISOString(), stage: 'hw-verify', dirs, checks, verdict: failed ? 'fail' : 'pass' }
  if (opts.json) console.log(JSON.stringify(verdict, null, 2))
  else {
    for (const c of checks) console.log(`  ${c.exit === 0 ? 'PASS' : 'FAIL'}  ${c.cmd}  ${path.basename(c.target)}${c.detail ? `  (${c.detail.slice(0, 140)})` : ''}`)
    console.log(`  hw-verify: ${failed ? 'FAIL' : 'PASS'}`)
  }
  return failed ? 1 : 0
}

/** 跑 sim 生成器并用 --keep；随后把 SIM-* 材料目录改名到 DRIVER-*（避免后续 sim-* 运行的默认清理删我们的）。 */
function runSim(tool, wsPath, { lectures } = {}) {
  const args = [path.join(DEFAULT_BUNDLE, tool), wsPath, '--keep']
  if (lectures) args.push('--lectures', String(lectures))
  const out = execFileSync('node', args, { encoding: 'utf8' })
  const lines = out.split('\n').filter(Boolean)
  const simDir = (() => {
    const p = lines.find((l) => l.startsWith('/') && l.includes('/_run/SIM-'))
    if (!p) throw new Error(`${tool} 输出解析失败`)
    // 附件/课程路径都在 SIM 目录内，取 _run 下那一段
    const m = p.match(/^(.*\/_run\/SIM-[^/]+)/)
    if (!m) throw new Error(`${tool} 输出里找不到 SIM 目录`)
    return m[1]
  })()
  const stamp = path.basename(simDir)
  const driverDir = path.join(path.dirname(simDir), stamp.replace(/^SIM-/, 'DRIVER-'))
  fs.renameSync(simDir, driverDir)
  return { out, simDir, driverDir }
}

async function hwFileCmd(opts) {
  const wsPath = (opts.workspace === '自动作业' || !opts.workspace) ? '/home/blorg/dsh-workspaces/自动作业' : path.resolve(opts.workspace)
  // 墙钟预算不是收工判据：树 idle 连中两轮就已经判定「跑完或卡住」，机检负责分开；
  // 硬砍一刀只会把「本来能暴露问题」的一次实测变成废品（2026-11-26 实测：预算到点截断，5 块只收 2 块）。
  // --budget 仍可显式传，传了才当上限（调试用），默认 = null 表示等到树 idle 为止。
  const budgetMs = opts.budgetMin == null ? null : opts.budgetMin * 60_000
  const patchFile = path.join(DEFAULT_BUNDLE, 'cordis.patch.yml')
  const ids = diskPresetIds(patchFile)
  const checks = []
  let child = null, sessionId = null, failed = false, runDirs = [], reason = null
  const T0 = Date.now()

  try {
    // H1 新鲜度前置（10s 收敛窗口）
    const { driverDir, out: hwOut } = runSim('tools/sim-hw.mjs', wsPath)
    const trigger = hwOut.split('\n').filter(Boolean).find((l) => l.startsWith('从文件输出到文件'))
    if (!trigger) throw new Error('sim-hw 输出解析失败')
    const mats = { attach: [path.join(driverDir, '附件/X.md'), path.join(driverDir, '附件/Y.txt')], trigger }

    const er = entryRouteFor(opts)
    const b = await bootWeb({ dsh: opts.dsh, cwd: DEFAULT_BUNDLE, timeoutMs: opts.timeoutMs, patch: er.patch })
    child = b.child
    dlog(opts.debugDir, 'boot.ready', { port: b.port, ms: b.ms })
    const url = b.url
    const cookie = await mintCookie(url)
    const fresh = await comparePresets(url, cookie, patchFile, ids, opts.waitSec ?? 10)
    dlog(opts.debugDir, 'freshness', { presets: ids.length, pending: fresh.pending })
    checks.push({ cmd: 'freshness', target: 'cs-*', exit: fresh.pending.length ? 1 : 0, detail: fresh.pending.length ? `drift: ${fresh.pending.join(',')}` : `${ids.length} presets equal` })
    if (fresh.pending.length) throw new Error(`H1 失败：B 加载的预设与磁盘不一致（${fresh.pending.join(',')}）`)

    const created = await rpc(url, 'session/create', { request: { workspaceId: resolveWorkspace('自动作业').workspaceId, agentPreset: 'cs-hw-parse' } }, { cookie })
    sessionId = created.sessionId
    checks.push({ cmd: 'session/create', target: sessionId, exit: created.agentPreset === 'cs-hw-parse' ? 0 : 1, detail: `agentPreset=${created.agentPreset}` })

    const prompt = [...mats.attach, mats.trigger].join('\n')
    await rpc(url, 'session/prompt', { request: { requestId: `hw-${randomUUID()}`, sessionId, mode: 'queue', content: [{ type: 'text', text: prompt }], clientTimeZone: 'Asia/Shanghai' } }, { cookie })
    checks.push({ cmd: 'session/prompt', target: sessionId, exit: 0, detail: `${prompt.length}B` })
    await assertEntryRoute(opts, sessionId, er.route, checks, 'H2')

    // H2 收工：盘上证据为准；idle 后退避再等（子代理结算会唤醒根）
    const base = runBaseOf(wsPath)
    // 收敛判据：**所有** T0 后出现的运行目录（含未完成的）都静默，且每个都有 report+交付。
    // 只看「已完成目录」的 mtime 会把仍在跑的作业误判收工（实测：X 还在跑、Y 已完成 → 杀早了）。
    // 候选运行目录：递归（SIM 内外都认）。实测运行根可能落 _run/<stamp>、SIM/、SIM/X，
    // 不能只扫顶层非 SIM 目录。
    const candidates = () => {
      const out = []
      const walk = (dir, depth) => {
        if (depth > 3) return
        let entries
        try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
        const has = (n) => entries.some((e) => e.isDirectory() && e.name === n)
        const isRun = has('回执') || has('交付') || has('答案')
        if (isRun && dir !== base) {
          try { if (fs.statSync(dir).mtimeMs > T0 - 5000) out.push(dir) } catch { /* gone */ }
        }
        for (const e of entries) {
          if (!e.isDirectory()) continue
          if (['附件', '回执', '答案', '交付', '图', 'tmp', 'debug'].includes(e.name)) continue
          walk(path.join(dir, e.name), depth + 1)
        }
      }
      walk(base, 0)
      return out
    }
    const snapshot = () => {
      const rows = candidates().map((d) => ({
        dir: d, hasReport: hasReport(d), hasDeliver: hasDeliver(d),
        mtime: Math.max(fs.statSync(d).mtimeMs, ...['回执', '答案', '交付', 'tmp'].map((x) => { try { return fs.statSync(path.join(d, x)).mtimeMs } catch { return 0 } })),
      }))
      return { rows, maxMtime: rows.reduce((m, r) => Math.max(m, r.mtime), 0) }
    }
    // 收口＝整棵会话树连续 2 轮都不在运行（同 res-real：树 idle 线无关，比文件静默窗可靠）
    let idleStreak = 0
    while (budgetMs == null || Date.now() - T0 < budgetMs) {
      const last = await rpc(url, 'session/wait', { request: { sessionId, timeoutMs: 30_000 } }, { cookie })
      if (last.reason === 'input-required') { reason = 'input-required'; break }
      if (last.reason === 'idle') {
        reason = 'idle'
        const snap = snapshot()
        runDirs = snap.rows.map((r) => r.dir)
        const t = await treeIdle(url, cookie, sessionId)
        idleStreak = t.idle ? idleStreak + 1 : 0
        if (t.idle && idleStreak >= 2) break
        await new Promise((r) => setTimeout(r, 30_000)) // 退避：idle 后 wait 立即返回，防紧密空转
      }
    }
    const finalSnap = snapshot()
    const evidence = finalSnap.rows.filter((r) => r.hasReport && r.hasDeliver)
    const incomplete = finalSnap.rows.filter((r) => !(r.hasReport && r.hasDeliver))
    checks.push({ cmd: 'evidence', target: base, exit: (evidence.length && !incomplete.length) ? 0 : 1,
      detail: `${evidence.length} 个目录证据齐${incomplete.length ? `；未完成：${incomplete.map((r) => `${path.basename(r.dir)}(report=${r.hasReport},交付=${r.hasDeliver})`).join(' ')}` : ''}` })
    if (!evidence.length || incomplete.length) throw new Error(`H2 失败：会话树已停止但运行目录证据不齐${budgetMs == null ? '' : '（或 --budget 到点）'}（HW-report + 交付非空）`)

    // H3 逐目录机检
    for (const { dir } of evidence) {
      const reports = reportFiles(dir)
      const rec = execCheck('node', [path.join(DEFAULT_BUNDLE, 'tools/hw-reconcile.mjs'), dir])
      checks.push({ cmd: 'hw-reconcile', target: dir, exit: rec.exit, detail: rec.detail.split('\n').filter(Boolean).slice(-1)[0] ?? '' })
      for (const f of reports) {
        const chk = execCheck('node', [path.join(DEFAULT_BUNDLE, 'tools/handoff.mjs'), 'check', 'HW-report', path.join(dir, '回执', f)])
        checks.push({ cmd: 'handoff check', target: path.join(dir, '回执', f), exit: chk.exit, detail: chk.detail.split('\n')[0] ?? '' })
      }
    }
  } catch (err) {
    console.error(`preset-driver: hw-file 失败 — ${err?.message ?? err}`)
    failed = true
  } finally {
    if (child) { const clean = await stopChild(child); if (!clean) console.error('preset-driver: B SIGKILL 兜底') }
  }
  if (checks.some((c) => c.exit !== 0)) failed = true
  const verdict = { at: new Date().toISOString(), stage: 'hw-file', workspace: '自动作业', sessionId, reason, runDirs, checks, verdict: failed ? 'fail' : 'pass' }
  if (opts.json) console.log(JSON.stringify(verdict, null, 2))
  else {
    console.log(`hw-file: workspace=自动作业 session=${sessionId ?? 'n/a'} reason=${reason ?? 'n/a'}`)
    for (const c of checks) console.log(`  ${c.exit === 0 ? 'PASS' : 'FAIL'}  ${c.cmd}  ${c.target ? path.basename(c.target) : ''}${c.detail ? `  (${c.detail.slice(0, 160)})` : ''}`)
    for (const d of runDirs) console.log(`  runDir: ${d}`)
    console.log(`  hw-file: ${failed ? 'FAIL' : 'PASS'}`)
  }
  return failed ? 1 : 0
}

// ── 收口判据的共用件（res-real / hw-file 用会话树 idle；hw-file 用它排序成品）────
/**
 * 会话树闭包：根会话 + 全部子孙（`session/list` 的 parentSessionId 链）。
 * 判「收口」不能只看根会话 idle——子代理跑在自己的会话里（2026-11-25 实测：子代理在跑时
 * 根会话也 `running:true`，子代理一结束两者同时转 false；但「根回合结束等子代理回消息」那种
 * 形状会让根先 idle，所以必须把子孙一起算）。
 */
export function collectTree(rows, rootId) {
  const byParent = new Map()
  for (const r of rows ?? []) {
    if (!r?.parentSessionId) continue
    if (!byParent.has(r.parentSessionId)) byParent.set(r.parentSessionId, [])
    byParent.get(r.parentSessionId).push(r)
  }
  const out = []
  const seen = new Set()
  const walk = (id) => {
    if (!id || seen.has(id)) return
    seen.add(id)
    const self = (rows ?? []).find((r) => r.sessionId === id)
    if (self) out.push(self)
    for (const k of byParent.get(id) ?? []) walk(k.sessionId)
  }
  walk(rootId)
  return out
}

/**
 * wait.tick 该不该落盘：**只在状态变化或心跳时记**。
 * 目的：队列日志只回答「流程对不对 / 哪一步慢 / 为什么停」，不是生产过程的逐秒录像——
 * 2026-11-25 实测一次 30 分钟跑产生 46 条 tick，占日志 72%，全是同值重复。
 * 记的条件：首条 · 在跑的会话数变 · 成品数变 · 树刚变 idle · 每 10 分钟心跳。
 */
export function tickDecision(prev, cur, { heartbeatS = 600 } = {}) {
  if (!prev) return true
  if (prev.running !== cur.running) return true
  if (prev.products !== cur.products) return true
  if (prev.idleStreak === 0 && cur.idleStreak > 0) return true
  if (cur.elapsedS - prev.elapsedS >= heartbeatS) return true
  return false
}

/** 整棵树是否都不在运行（根 + 子孙）；返回 {idle, rows}。 */
export async function treeIdle(url, cookie, rootId) {
  const value = await rpc(url, 'session/list', { _request: {} }, { cookie })
  const rows = value?.items ?? value ?? []
  const tree = collectTree(rows, rootId)
  return { idle: tree.length > 0 && tree.every((r) => r.running === false), rows: tree }
}

function treeMaxMtime(root, depth = 4) {
  let max = 0
  const walk = (d, k) => {
    if (k > depth) return
    let entries
    try { entries = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    try { max = Math.max(max, fs.statSync(d).mtimeMs) } catch { /* gone */ }
    for (const e of entries) {
      const p = path.join(d, e.name)
      try { max = Math.max(max, fs.statSync(p).mtimeMs) } catch { continue }
      if (e.isDirectory()) walk(p, k + 1)
    }
  }
  walk(root, 0)
  return max
}
/** 成品目录：`复习资料/` 或 `复习资料-<stamp>/` 都认（实测演练课程用前者），且至少一个 .md。 */
export function findProductDirs(courseDir) {
  if (!fs.existsSync(courseDir)) return []
  return fs.readdirSync(courseDir)
    .filter((d) => d === '复习资料' || d.startsWith('复习资料-'))
    .map((d) => path.join(courseDir, d))
    .filter((p) => {
      try { return fs.statSync(p).isDirectory() && fs.readdirSync(p).some((f) => f.endsWith('.md')) } catch { return false }
    })
}

async function resVerifyCmd(opts) {
  const course = opts.verifyDirs?.[0]
  if (!course) usage('res-verify 需要 --dir <课程目录>')
  const courseDir = path.resolve(course)
  if (!fs.existsSync(courseDir)) usage(`课程目录不存在：${courseDir}`)
  const checks = []
  const ca = execCheck('node', [path.join(DEFAULT_BUNDLE, 'tools/collect-audit.mjs'), courseDir])
  checks.push({ cmd: 'collect-audit', target: courseDir, exit: ca.exit, detail: ca.detail.split('\n').filter(Boolean).slice(-1)[0] ?? '' })
  const rc = execCheck('node', [path.join(DEFAULT_BUNDLE, 'tools/receipt-crosscheck.mjs'), courseDir])
  checks.push({ cmd: 'receipt-crosscheck', target: courseDir, exit: rc.exit, detail: rc.detail.split('\n').filter(Boolean).slice(-1)[0] ?? '' })
  for (const dir of findProductDirs(courseDir)) {
    const pl = execCheck('node', [path.join(DEFAULT_BUNDLE, 'tools/product-lint.mjs'), dir])
    checks.push({ cmd: 'product-lint', target: dir, exit: pl.exit, detail: pl.detail.split('\n').filter(Boolean).slice(-1)[0] ?? '' })
  }
  const failed = checks.some((c) => c.exit !== 0)
  if (opts.json) console.log(JSON.stringify({ at: new Date().toISOString(), stage: 'res-verify', courseDir, checks, verdict: failed ? 'fail' : 'pass' }, null, 2))
  else {
    for (const c of checks) console.log(`  ${c.exit === 0 ? 'PASS' : 'FAIL'}  ${c.cmd}  ${path.basename(c.target)}${c.detail ? `  (${c.detail.slice(0, 160)})` : ''}`)
    console.log(`  res-verify: ${failed ? 'FAIL' : 'PASS'}`)
  }
  return failed ? 1 : 0
}

// ── 资料线自驱动单轮：res-real ─────────────────────────────
function countTree(dir) {
  let n = 0
  const walk = (d, k) => {
    if (k > 5) return
    let es
    try { es = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of es) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p, k + 1); else n++ }
  }
  walk(dir, 0)
  return n
}
function collectMetrics(courseDir, workspace, sinceMs) {
  const since = new Date(sinceMs)
  const p2 = (n) => String(n).padStart(2, '0')
  const day = `${since.getFullYear()}-${p2(since.getMonth() + 1)}-${p2(since.getDate())}`
  const hm = `${p2(since.getHours())}:${p2(since.getMinutes())}`
  const iso = `${day}T${hm}`
  const metrics = { multitalk: null, wakeStall: null, figureReads: null, notes: [] }
  const run = (cmd, args) => {
    try { return { code: 0, out: execFileSync(cmd, args, { encoding: 'utf8', cwd: DEFAULT_BUNDLE, timeout: 180_000 }) } }
    catch (e) { return { code: e.status ?? 1, out: String(e.stdout ?? '') + String(e.stderr ?? '') } }
  }
  const mt = run('node', [path.join(DEFAULT_BUNDLE, 'tools/multitalk-audit.mjs'), '--workspace', workspace, '--since', `${day} ${hm}`])
  metrics.multitalk = { exit: mt.code, tail: mt.out.trim().split('\n').filter(Boolean).slice(-2) }
  let sd = null
  try { sd = execFileSync('node', [path.join(DEFAULT_BUNDLE, 'tools/sessions-dir.mjs'), workspace], { encoding: 'utf8', cwd: DEFAULT_BUNDLE }).trim() } catch { metrics.notes.push('sessions-dir 失败') }
  if (sd) {
    const ws = run('node', [path.join(DEFAULT_BUNDLE, 'tools/wake-stall.mjs'), sd, '--since', iso])
    metrics.wakeStall = { exit: ws.code, tail: ws.out.trim().split('\n').filter(Boolean).slice(-2) }
    // 单图 read_image 次数 + 统合 magick 试修：一次扫描算两样，口径见 scanSessionMetrics 注释
    // （sessions-dir 已是**会话根**，会话目录就在它下面一层；多套一层会永远取不到文件）。
    try {
      const fig = new Map()
      for (const dir of fs.readdirSync(sd)) {
        const f = path.join(sd, dir, 'session.v4.jsonl.zstd')
        if (!fs.existsSync(f) || fs.statSync(f).mtimeMs < sinceMs) continue
        const txt = execFileSync('zstd', ['-dc', f], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
        // 只数**本轮这门课**的会话：会话根是整个 课程资料 工作区，别的课/别的活动也在里面，
        // 不筛课程名会把别处的 magick / read_image 算到本轮头上（2026-11-27 首跑实测）。
        const sc = scanSessionMetrics(txt, courseDir)
        if (sc.skipped) continue
        // 按 preset 分桶：每角色每图各有自己的「软 4 / 硬 10」预算，三角色各看 4/4/3 次同一张图
        // 谁都没违规；把它们合计成 11 会误报 figure-repeat（2026-11-27 审计 P1）。
        for (const [name, n] of sc.images) {
          const key = sc.preset ? `${sc.preset}|${name}` : name
          fig.set(key, (fig.get(key) ?? 0) + n)
        }
        // 2026-12-08：统合不再裁图（图归采集），出现 -crop 即违例（阈值 0）；图归采集已写进 cs-lessons L206
        const hot = sc.cropsByImage.find(([, n]) => n > 0)
        if ((sc.preset === 'cs-res-synth' || sc.preset === 'cs-res-coord') && sc.maxGapMin > 15) {
          metrics.middleSilence = metrics.middleSilence || []
          metrics.middleSilence.push({ session: dir, preset: sc.preset, gapMin: Math.round(sc.maxGapMin) })
        }
        if (hot) {
          metrics.synthCropAbuse = metrics.synthCropAbuse || []
          metrics.synthCropAbuse.push({ session: dir, crops: sc.crops, worstImage: hot[0], worstN: hot[1] })
        }
      }
      metrics.figureReads = [...fig.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, n]) => ({ name, n }))
      metrics.figureReadSessions = fig.size ? 'scanned' : 'none'
    } catch (e) { metrics.notes.push(`图次数统计失败：${e.message}`) }
  }
  return metrics
}

/**
 * 单会话指标扫描（纯函数，可单测）。两条教训都来自 2026-11-27 操作系统原理首跑：
 *  ① **角色只认 `agentPreset`**——按「文本里出现过 cs-res-synth」判角色，会把采集员会话（回执/台账里提到统合）
 *     也算成统合，于是 8 个采集员的 magick 被当成「统合反复试修」，整轮误判 magick-abuse；
 *  ② **只数 `tool/call` 行**——`read_pdf`/`read_image` 这些名字也出现在工具目录声明、请求回显与结果里，
 *     不筛事件类型会把一次调用数成十几次（本包早就在 multitalk / 越界读源上踩过同一个坑）。
 */
export function scanSessionMetrics(txt, courseDir = '') {
  // 按**课程目录绝对路径**筛，不按课名：会话根是整个 课程资料 工作区，别的课的会话只要目录清单里
  // 出现过课名就会被误算（2026-11-27 实测把昨夜 数据库原理 的会话算进 操作系统原理，白报 14 次 read_pdf）。
  if (courseDir && !txt.includes(courseDir)) return { preset: null, skipped: true, crops: 0, cropsByImage: [], images: [] }
  const m = /"agentPreset":"([^"]+)"/.exec(txt)
  const preset = m ? m[1] : null
  let maxGapMin = 0
  let prevT = 0
  const isSynth = preset === 'cs-res-synth'
  let crops = 0
  const cropsByImage = new Map()
  const images = new Map()
  for (const ln of txt.split('\n')) {
    // 回合内静默：wake-stall 只看 turn/end→turn/start，看不见「还在回合里、但 15min 没动一下」的中间层。
    if (ln.startsWith('{')) {
      try {
        const j = JSON.parse(ln)
        if (j.time) { if (prevT) maxGapMin = Math.max(maxGapMin, (j.time - prevT) / 60000); prevT = j.time }
      } catch { /* 非事件行 */ }
    }
    if (!ln.includes('"type":"tool/call"')) continue
    // 只数 **bash 命令本身**的 -crop：write/edit 行里引述的命令文本（溯源记录里抄一遍重建命令是合法内容）
    // 不是影像操作——按整行 JSON 计数会把文档文案数成调用（2026-12-08 实测 5 记 2，同 L200「判据读错对象」型）。
    // tool/call 行的 arguments 是 JSON 字符串，先取 `"name":"bash"` 那层的 command 字段再在**解码后的命令**上匹配。
    if (isSynth && ln.includes('"name":"bash"')) {
      // arguments 兼容两种形状：真实日志是 JSON 包裹的 {command:"..."}；单测/旧数据是裸命令字符串
      let cmd = ''
      try {
        const a = JSON.parse(ln).data?.arguments
        if (typeof a === 'string') { try { const o = JSON.parse(a); cmd = typeof o === 'string' ? o : String(o.command ?? '') } catch { cmd = a } }
        else if (a && typeof a === 'object') cmd = String(a.command ?? '')
      } catch { /* 非 JSON 行 */ }
      // 只数**影像命令段**里的 -crop：统合合法地会用 bash 做 grep / printf 调试日志 / 复述重建命令，
      // 那些行里的「-crop」字样不是影像操作（2026-12-09 审计 P2）。按 `;`/`&&`/`||` 切段，只看
      // 以 magick/convert 起头的段。
      const segs = cmd.split(/;|&&|\|\|/).map((x) => x.trim()).filter(Boolean)
      const n = segs.filter((seg) => /^(?:magick|convert)\b/.test(seg)).reduce((acc, seg) => acc + (seg.match(/-crop\b/g) || []).length, 0)
      if (n) {
        crops += n
        // 统合无裁图职责：任何 -crop 都是越界（2026-12-08 责任划分）
        const t = cmd.match(/(?:magick\s+\S+\s+-crop\s+|\b)([A-Za-z0-9_.-]+\.(?:png|jpe?g))/)
        if (t) cropsByImage.set(path.basename(t[1]), (cropsByImage.get(path.basename(t[1])) ?? 0) + n)
      }
    }
    if (!ln.includes('"name":"read_image"')) continue
    for (const g of ln.matchAll(/([A-Za-z0-9_.-]+\.(?:png|jpe?g))/g)) {
      const name = path.basename(g[1])
      if (name === 'out.png' || name === 'in.png' || name === 'image.png' || !name.includes('-')) continue
      images.set(name, (images.get(name) ?? 0) + 1)
    }
  }
  return { preset, crops, cropsByImage: [...cropsByImage.entries()], images: [...images.entries()], maxGapMin }
}

/**
 * 单图回看超标判定（纯函数，可单测）：measure-run 的口径是「单张 >10 次即记流程问题」，
 * 这里把它变成 driver 的机检项——否则只有人收工时数一遍才知道（2026-11-27 计算机系统结构Ⅱ 实测
 * 单图 40 次、8 张 >10 次，全程无人报）。
 */
export function figureRepeatCheck(figureReads) {
  if (!figureReads) return { exit: 0, detail: 'skip（未扫到会话）' }
  const bad = figureReads.filter((f) => f.n > 10)
  if (!bad.length) return { exit: 0, detail: `≤10 次/图（top ${figureReads[0]?.n ?? 0}）` }
  return { exit: 1, detail: `${bad.length} 张 >10 次：${bad.slice(0, 3).map((f) => `${f.name}×${f.n}`).join(' ')}` }
}

/** 自驱动运行记录（dev 侧）：写 <debugDir>/debug.jsonl，一行一事件。 */
function dlog(dir, event, fields = {}) {
  if (!dir) return
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.appendFileSync(path.join(dir, 'debug.jsonl'), `${JSON.stringify({ ts: new Date().toISOString(), event, ...fields })}\n`)
  } catch { /* 记录失败不阻断主线 */ }
}

/**
 * res-real 收尾记录的形状。抽成纯函数＝让「记录字段」可被测试，
 * 且把 `peak` 变成**显式入参**：块内变量（原本 const 在 try 里）一旦被收尾引用就是 ReferenceError，
 * 而那行的异常会把整份 verdict 吃掉（2026-11-26 实测：跑完 68 分钟、check 全算完，崩在记录行）。
 */
/**
 * stepfig-audit 的 verdict 摘要取法（纯函数）：红项取首条 MISSING（真红因，2026-12-16 实测
 * 「漏贴 9 张」被末行 WARN 盖住），绿项取末行（统计行）。detail 字段只影响人读的摘要，不改 exit 码。
 */
/**
 * 算基线资格（纯函数）：没有成品 / 任何机检红项 → 不合格；否则合格。
 * reason 列出失败项，写进 <课程>/_meta/基线资格.json，下一轮清场据此拒绝残缺成品入基线。
 */
export function baselineEligibility({ productDir, checks, failed }) {
  const bad = (checks ?? []).filter((c) => c.exit !== 0).map((c) => `${c.cmd}:${c.exit}`)
  if (!productDir) return { eligible: false, reason: '未产出成品', source: 'driver', checks: bad }
  if (failed || bad.length) return { eligible: false, reason: bad.join('、') || '机检失败', source: 'driver', checks: bad }
  return { eligible: true, reason: '', source: 'driver', checks: [] }
}

/** 写基线资格文件（旁路，失败只返回错误、不阻断 verdict）。 */
function writeBaselineEligibility(courseDir, result) {
  try {
    const p = path.join(courseDir, '_meta', '基线资格.json')
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, JSON.stringify({ ...result, at: new Date().toISOString() }, null, 1) + '\n')
    return null
  } catch (e) { return e?.message ?? String(e) }
}

export function stepfigVerdictDetail(out, exitCode) {
  const lines = String(out ?? '').split('\n').map((l) => l.trim()).filter(Boolean)
  if (!lines.length) return ''
  if (exitCode !== 0) return lines.find((l) => /^MISSING\b|^✗/.test(l)) ?? lines[0]
  return lines[lines.length - 1]
}

export function courseRecord({ n, course, checks, reason, elapsedS, peak }) {
  return {
    n: n ?? null, course, checks: checks.map((c) => `${c.cmd}:${c.exit}`), reason,
    elapsedS, peakSessions: peak?.sessions ?? 0, peakRunning: peak?.running ?? 0,
  }
}

async function resRealCmd(opts) {
  if (!opts.course) usage('res-real 需要 --course <课程|路径>')
  const workspace = path.join(process.env.HOME ?? '', 'dsh-workspaces/课程资料')
  const resolved = resolveCourses(parseCourseQueue(opts.course), workspace)[0]
  if (!resolved?.ok) usage(`课程不可用：${opts.course}（${resolved?.reason ?? '解析失败'}）`)
  const courseDir = resolved.dir
  const patchFile = path.join(DEFAULT_BUNDLE, 'cordis.patch.yml')
  const ids = diskPresetIds(patchFile)
  // 同 hw-file：默认不设墙钟上限，等树 idle；显式 --budget 才封顶
  const budgetMs = opts.budgetMin == null ? null : opts.budgetMin * 60_000
  const checks = []
  let child = null, sessionId = null, failed = false, reason = null, pendingInput = null
  let cleanLog = null, productDir = null, metrics = null
  // 会话树峰值：收工时连同 elapsedS 一起记，谁在并行、开到多宽事后可查
  // （2026-11-26 实测：整课 226 分钟，开发侧把空转归因到 B1，评估员按会话时间轴指出临界路径是 B6）
  // **声明在 try 外**：收尾记录要读它，块内 const 在那行会是 ReferenceError。
  const peak = { sessions: 0, running: 0 }
  const T0 = Date.now()

  // --queue-id＝自驱动队列的起点戳（与 .self-drive/<id> 同名）：本队列先前几次跑的基线槽要留，
  // 否则同一课程跑多次时，第 2 次清场会把第 1 次的成品删掉——对比证据当场消失。
  const plan = planClean(courseDir, { keepParts: !!opts.keepParts, since: opts.queueId ?? null })
  dlog(opts.debugDir, 'clean.plan', { course: resolved.name, moves: plan.moves.length, deletes: plan.deletes.length, oldSlots: plan.oldSlots.length, keepParts: !!opts.keepParts, queueId: opts.queueId ?? null })
  if (opts.plan) {
    const out = { stage: 'res-real-plan', n: opts.queueItem ?? null, queueId: opts.queueId ?? null, course: resolved.name, courseDir, ...plan }
    console.log(opts.json ? JSON.stringify(out, null, 2) : JSON.stringify(out, null, 2))
    return 0
  }

  try {
    cleanLog = applyClean(courseDir, plan)
    dlog(opts.debugDir, 'clean.applied', { before: cleanLog.before, after: cleanLog.after, slots: cleanLog.baselineSlots.map((x) => path.basename(x.dir)) })
    checks.push({ cmd: 'clean', target: courseDir, exit: 0, detail: `before=${cleanLog.before} after=${cleanLog.after} 基线槽=${cleanLog.baselineSlots.length} 删=${cleanLog.deleted.length}` })
    // 留采集必须有落盘信号：否则协调在工作区规则（旧 `_parts` 一律移出）与自身复用判据之间只能二选一，
    // 2026-11-26 数据库原理实测它选了「移出＋全量重采」，`--keep-parts` 等于没生效。
    const kpm = keepPartsMarker(courseDir, { keepParts: !!opts.keepParts, queueId: opts.queueId ?? null })
    dlog(opts.debugDir, 'keep.parts', { wrote: kpm.wrote, cards: kpm.cards, reason: kpm.reason ?? null })
    // 「要留但无卡可留」必须留痕：静默跳过会让协调下轮看到无标记就整批移出，与调用意图相反（审计 P2）。
    if (opts.keepParts && !kpm.wrote) checks.push({ cmd: 'keep-parts', target: courseDir, exit: kpm.cards ? 0 : 1, detail: `skip(${kpm.reason ?? 'unknown'})` })
    else checks.push({ cmd: 'keep-parts', target: courseDir, exit: 0, detail: kpm.wrote ? `marked(cards=${kpm.cards})` : 'not-requested' })

    const er = entryRouteFor(opts)
    const b = await bootWeb({ dsh: opts.dsh, cwd: DEFAULT_BUNDLE, timeoutMs: opts.timeoutMs, patch: er.patch })
    child = b.child
    dlog(opts.debugDir, 'boot.ready', { port: b.port, ms: b.ms })
    const url = b.url
    const cookie = await mintCookie(url)
    const fresh = await comparePresets(url, cookie, patchFile, ids, opts.waitSec ?? 10)
    dlog(opts.debugDir, 'freshness', { presets: ids.length, pending: fresh.pending })
    checks.push({ cmd: 'freshness', target: 'cs-*', exit: fresh.pending.length ? 1 : 0, detail: fresh.pending.length ? `drift: ${fresh.pending.join(',')}` : `${ids.length} presets equal` })
    if (fresh.pending.length) throw new Error('A2 失败：B 预设与磁盘不一致')

    const created = await rpc(url, 'session/create', { request: { workspaceId: resolveWorkspace('课程资料').workspaceId, agentPreset: 'cs-res-coord' } }, { cookie })
    sessionId = created.sessionId
    dlog(opts.debugDir, 'session.create', { sessionId, preset: created.agentPreset })
    checks.push({ cmd: 'session/create', target: sessionId, exit: created.agentPreset === 'cs-res-coord' ? 0 : 1, detail: `agentPreset=${created.agentPreset}` })
    if (created.agentPreset !== 'cs-res-coord') throw new Error('A3 失败：create 返回 preset 不符')

    // 课程目录先单独一行：演练材料落在 _run/SIM-*/<课程> 下，只给名字会让协调在 _run 噪声里找
    const prompt = `${courseDir}\n整理资料 ${resolved.name}，启用debug`
    await rpc(url, 'session/prompt', { request: { requestId: `rr-${randomUUID()}`, sessionId, mode: 'queue', content: [{ type: 'text', text: prompt }], clientTimeZone: 'Asia/Shanghai' } }, { cookie })
    // 只记「派了什么形状的单」：首行是不是课程目录 + 字节数。全文属任务内容，留给资料线开发自己的会话
    dlog(opts.debugDir, 'prompt', { bytes: prompt.length, hasCourseDir: /^\/.+/.test(prompt.split('\n')[0] ?? '') })
    checks.push({ cmd: 'session/prompt', target: sessionId, exit: 0, detail: `${prompt.length}B` })
    await assertEntryRoute(opts, sessionId, er.route, checks, 'A3')

    // A4 收口：整棵会话树连续 2 轮 idle（见下方 treeIdle 的由来）
    // 收口判据＝**整棵会话树都不在运行，连续 2 轮**（根 + 全部子孙）。
    // 不用「成品目录 + 全树静默 120s」了：那是文件类线的形状，换成不写盘的线就失效；
    // 而树 idle 是线无关的活性信号（子代理跑在自己的会话里，根会话此时也是 running）。
    // 树 idle 只说「要么跑完、要么卡住」，两者由后面的机检分开——机检不过就是 fail，不再空等到预算。
    let idleStreak = 0
    let lastTick = null
    while (budgetMs == null || Date.now() - T0 < budgetMs) {
      const last = await rpc(url, 'session/wait', { request: { sessionId, timeoutMs: 30_000 } }, { cookie })
      if (last.reason === 'input-required') {
        reason = 'input-required'
        try { pendingInput = (await rpc(url, 'session/state', { request: { sessionId } }, { cookie })).pendingInput ?? null } catch { /* ignore */ }
        break
      }
      // 每轮都采一次树状态：**心跳不能只在 idle 时采**——根会话连续 running 一小时的那些轮一次 tick 都不落，
      // 事后看日志像「整轮没有并行度、没有进度」（2026-11-26 实测：68 分钟只有 2 条 tick，全是首尾）。
      // 耗时口径里「>60min 先看心跳 tick」这条判据，前提是心跳真的在走。
      const t = await treeIdle(url, cookie, sessionId)
      idleStreak = t.idle ? idleStreak + 1 : 0
      const tick = {
        elapsedS: Math.round((Date.now() - T0) / 1000),
        running: t.rows.filter((r) => r.running).length,
        sessions: t.rows.length,
        products: resProductDirs(courseDir).length,
        idleStreak,
      }
      peak.sessions = Math.max(peak.sessions, tick.sessions)
      peak.running = Math.max(peak.running, tick.running)
      if (tickDecision(lastTick, tick)) {
        dlog(opts.debugDir, 'wait.tick', { ...tick, idle: t.idle, waitReason: last.reason ?? null })
        lastTick = tick
      }
      if (last.reason === 'idle') {
        reason = 'idle'
        if (t.idle && idleStreak >= 2) break
        await new Promise((r) => setTimeout(r, 30_000))
      }
    }
    const products = resProductDirs(courseDir)
    checks.push({ cmd: 'evidence', target: courseDir, exit: products.length ? 0 : 1, detail: `${products.length} 个成品目录` })
    if (!products.length) throw new Error(`A4 失败：会话树已停止但课程目录没有成品${budgetMs == null ? '' : '（或 --budget 到点）'}`)
    productDir = products.sort((a, b) => treeMaxMtime(b) - treeMaxMtime(a))[0]
    dlog(opts.debugDir, 'evidence', { productDir, products: products.length, elapsedS: Math.round((Date.now() - T0) / 1000) })

    // A5 机检 + 指标
    // 成品目录**重新取一次**：协调收口最后一步是 `mv 复习资料 复习资料-<戳>`，
    // A4 抓到的名字在 A5 时可能已经不存在（2026-11-24 演练第 3 轮：成品全绿却判 fail，
    // 原因是 lint 打到了改名后的旧路径＝ENOENT）。同族：L179 按「上一轮的形状」写判据。
    const productsNow = resProductDirs(courseDir)
    const productFresh = productsNow.sort((a, b) => treeMaxMtime(b) - treeMaxMtime(a))[0]
    if (productFresh && productFresh !== productDir) {
      dlog(opts.debugDir, 'product.renamed', { from: productDir, to: productFresh })
      productDir = productFresh
    }
    const ca = execCheck('node', [path.join(DEFAULT_BUNDLE, 'tools/collect-audit.mjs'), courseDir])
    checks.push({ cmd: 'collect-audit', target: courseDir, exit: ca.exit, detail: ca.detail.split('\n').filter(Boolean).slice(-1)[0] ?? '' })
    const rc = execCheck('node', [path.join(DEFAULT_BUNDLE, 'tools/receipt-crosscheck.mjs'), courseDir])
    checks.push({ cmd: 'receipt-crosscheck', target: courseDir, exit: rc.exit, detail: rc.detail.split('\n').filter(Boolean).slice(-1)[0] ?? '' })
    const pl = execCheck('node', [path.join(DEFAULT_BUNDLE, 'tools/product-lint.mjs'), productDir])
    checks.push({ cmd: 'product-lint', target: productDir, exit: pl.exit, detail: pl.detail.split('\n').filter(Boolean).slice(-1)[0] ?? '' })
    // 阶段图落地对账（2026-12-15）：此前只在 verify persona 里跑、不进机检——人工智能导论Ⅰ 实测
    // 9 张步骤图未贴也无规范拒收，三道机检全绿（verify 放行了自由措辞的理由）。判据唯一真相在
    // stepfig-audit 头注释（三类合法拒收），这里只采 exit 码。
    const sf = execCheck('node', [path.join(DEFAULT_BUNDLE, 'tools/stepfig-audit.mjs'), productDir, path.join(courseDir, '_parts'), '--meta', path.join(courseDir, '_meta')])
    checks.push({ cmd: 'stepfig-audit', target: productDir, exit: sf.exit, detail: stepfigVerdictDetail(sf.detail, sf.exit) })
    metrics = collectMetrics(courseDir, workspace, T0)
    // 只留协议健康度（多嘴/空转/图上反复试修）；读图次数本身是内容层指标，不属流程正确性
    dlog(opts.debugDir, 'metrics', { multitalk: metrics.multitalk?.exit, wakeStall: metrics.wakeStall?.exit })
    // 「图上反复试修」从提示词纪律升为机检项（审计 P1）：统合侧同会话 magick -crop >2 次即 fail，
    // 修图应一次到位；真要微调也该回源重渲（那走 pdf-figure，不带 -crop 试修）。
    if (metrics.synthCropAbuse?.length) {
      checks.push({ cmd: 'magick-abuse', target: courseDir, exit: 1, detail: `统合会话 ${metrics.synthCropAbuse.length} 个出现 -crop（统合无裁图职责）` })
      dlog(opts.debugDir, 'synth.crop-abuse', { sessions: metrics.synthCropAbuse })
    } else checks.push({ cmd: 'magick-abuse', target: courseDir, exit: 0, detail: 'synth 零 -crop（图归采集）' })
    // 中间层空转：wake-stall 只在**中间层**判红（叶子等派单属正常），exit 1＝下级结算投不到（2026-11-27
    // 计算机系统结构Ⅱ 实测统合 B1 空转 116min，跑完却判不出——它只写进 metrics，没人看）。
    if (metrics.wakeStall) checks.push({ cmd: 'wake-stall', target: courseDir, exit: metrics.wakeStall.exit, detail: metrics.wakeStall.tail.join(' / ').slice(0, 160) })
    // 中间层回合内长静默（wake-stall 的盲区）：15min 无事件即记，但只作 WARN 不进 verdict——
    // 模型思考/长 wait_agent 也会命中，先积累样本再决定升档（审计 P1 要求「两类空转各漏一半」补上）。
    if (metrics.middleSilence?.length) dlog(opts.debugDir, 'middle.silence', { sessions: metrics.middleSilence })
    const fr = figureRepeatCheck(metrics.figureReads)
    checks.push({ cmd: 'figure-repeat', target: courseDir, exit: fr.exit, detail: fr.detail })
  } catch (err) {
    console.error(`preset-driver: res-real 失败 — ${err?.message ?? err}`)
    failed = true
  } finally {
    if (child) { const clean = await stopChild(child); if (!clean) console.error('preset-driver: B SIGKILL 兜底') }
  }
  if (checks.some((c) => c.exit !== 0)) failed = true
  // 基线资格（2026-12-17）：残缺/空实测不得在下轮清场时顶替老基线。写盘是旁路，失败只提示、不吞 verdict。
  const elig = baselineEligibility({ productDir, checks, failed })
  const eligErr = writeBaselineEligibility(courseDir, elig)
  if (eligErr) console.error(`preset-driver: 基线资格写入失败（不阻断判据）— ${eligErr}`)
  dlog(opts.debugDir, 'baseline.eligibility', { eligible: elig.eligible, reason: elig.reason })
  // elapsedS 必留：耗时是协议的一等指标（试点 1 门课 3 轮 15/27/72 分钟，事后只能靠墙钟反推）
  // 记录是旁路、verdict 才是收工依据：写记录这行无论因何抛异常，都不许吃掉判据（2026-11-26 实测代价：整轮 verdict 丢失）。
  try {
    dlog(opts.debugDir, failed ? 'course.fail' : 'course.done', courseRecord({
      n: opts.queueItem, course: resolved.name, checks, reason,
      elapsedS: Math.round((Date.now() - T0) / 1000), peak,
    }))
  } catch (e) { console.error(`preset-driver: 记录写入失败（不阻断判据）— ${e?.message ?? e}`) }
  const verdict = {
    at: new Date().toISOString(), stage: 'res-real', course: resolved.name, courseDir,
    sessionId, reason, pendingInput, clean: cleanLog, productDir, checks, metrics,
    verdict: failed ? 'fail' : 'pass',
  }
  if (opts.json) console.log(JSON.stringify(verdict, null, 2))
  else {
    console.log(`res-real: ${resolved.name} session=${sessionId ?? 'n/a'} reason=${reason ?? 'n/a'}`)
    if (cleanLog) console.log(`  clean: before=${cleanLog.before} after=${cleanLog.after} 基线槽=${cleanLog.baselineSlots.map((s) => path.basename(s.dir)).join(',') || '无'}`)
    if (pendingInput) console.log(`  ⚠ 人工问题：${JSON.stringify(pendingInput).slice(0, 300)}`)
    for (const c of checks) console.log(`  ${c.exit === 0 ? 'PASS' : 'FAIL'}  ${c.cmd}${c.detail ? `  (${c.detail.slice(0, 160)})` : ''}`)
    if (metrics?.figureReads?.length) console.log(`  图次数 top: ${metrics.figureReads.slice(0, 3).map((f) => `${f.name}×${f.n}`).join(' ')}`)
    console.log(`  res-real: ${failed ? 'FAIL' : 'PASS'}`)
  }
  return failed ? 1 : 0
}

// ── 开卷线自驱动单轮：ob-real ─────────────────────────────

/** O5 审计命令唯一真相：ob-run.mjs audit；--single-sheet 原样透传。 */
export function obAuditArgs(subjectDir, { singleSheet = false } = {}) {
  const args = ['audit', '--subject', subjectDir]
  if (singleSheet) args.push('--single-sheet')
  return args
}

/**
 * 读 ob-run audit 的 JSON。exit 非 0、显式 verdict=FAIL / ok=false、或缺 JSON 都判失败；
 * JSON 里的 checks 只用于展示，不在这里重跑任何旧机检。
 */
export function obAuditVerdict(exit, text) {
  let json = null
  try { json = JSON.parse(text) } catch { /* 非 JSON 按失败处理 */ }
  const rows = Array.isArray(json?.checks) ? json.checks : []
  const checks = rows.map((c, i) => {
    const name = c?.cmd ?? c?.name ?? c?.gate ?? c?.id ?? `check-${i + 1}`
    const hasExit = typeof c?.exit === 'number' && Number.isFinite(c.exit)
    const passed = c?.ok === true || c?.pass === true || String(c?.status).toLowerCase() === 'pass'
    return {
      cmd: String(name),
      exit: hasExit ? c.exit : (passed ? 0 : 1),
      detail: String(c?.detail ?? c?.message ?? c?.reason ?? ''),
    }
  })
  const explicitFail = !json || typeof json !== 'object' || json.ok === false ||
    json.verdict === 'fail' || json.verdict === 'FAIL'
  const ok = exit === 0 && !explicitFail
  const bits = []
  if (!json) bits.push('audit JSON 缺失')
  if (json?.verdict) bits.push('verdict=' + json.verdict)
  if (json?.summary) bits.push(String(json.summary))
  if (checks.length) {
    const bad = checks.filter((c) => c.exit !== 0)
    bits.push(bad.length
      ? `${bad.length}/${checks.length} 子检失败：${bad.slice(0, 3).map((c) => c.cmd).join(',')}`
      : `${checks.length} 子检通过`)
  }
  return { exit, ok, json, checks, detail: bits.join('；') || (exit === 0 ? 'audit exit 0' : 'audit exit ' + exit) }
}

/** 收口三分：idle 才审计+归档；incomplete / error 立即停机，不审计、不归档。 */
export function obStopDecision({ waitReason = null, idle = false, idleStreak = 0, budgetExhausted = false, error = null } = {}) {
  if (error) return { status: 'error', okToAudit: false, reason: String(error) }
  if (waitReason === 'input-required') return { status: 'incomplete', okToAudit: false, reason: 'input-required' }
  if (budgetExhausted) return { status: 'incomplete', okToAudit: false, reason: 'budget-exhausted' }
  if (waitReason === 'idle' && idle && idleStreak >= 2) return { status: 'idle', okToAudit: true, reason: 'idle' }
  return { status: 'incomplete', okToAudit: false, reason: waitReason ? 'stopped:' + waitReason : 'stopped' }
}

/** 与资料线同口径：入口默认含「启用debug」；--debug-dir 只写维护日志，不进 prompt。 */
export function obPrompt({ subjectDir, subjectName }) {
  return subjectDir + '\n开卷资料 ' + subjectName + '，启用debug' +
    '\n本轮模式：自驱动（ob-real）。不等细目表确认，按规格 7.1 直接续行；没有已确认细目表时，在结论里标「细目表未经人确认」。'
}

/** 归档目标必须有且只有一个成品目录：清场后本轮只该产一份，不猜最新。 */
export function obArchiveTarget(subjectDir) {
  const dirs = obProductDirs(subjectDir)
  if (dirs.length !== 1) return { ok: false, dirs, reason: '成品目录数=' + dirs.length + '（不猜最新，要求唯一）' }
  return { ok: true, dir: dirs[0], dirs }
}

// 收工归档：把本轮新产出的成品目录复制进唯一基线根（槽名＝成品戳）。
// 清场只搬「清场时已存在」的成品；本轮跑出来的成品没人搬——下一轮清场会直接删掉它。
// 只复制不删源（区别于清场搬运），文件数+字节校验后才落 .origin，失败留诊断不伪称成功。
export function archiveObProduct(subjectDir, productDir, { baselineRoot = null, queueId = null, since = null } = {}) {
  if (!productDir || !fs.existsSync(productDir)) return { ok: false, reason: '无成品目录' }
  const slotDir = baselineRoot ? slotDirForOb(subjectDir, baselineRoot) : slotDirForOb(subjectDir)
  const stamp = obProductStamp(productDir)
  const to = path.join(slotDir, '_baseline-' + stamp)
  const srcStats = obTreeStats(productDir)
  if (!srcStats.files) return { ok: false, reason: '成品目录为空' }
  // queueId 是不透明标签；since 只为兼容旧调用方保留，绝不拿它和戳比大小。
  const qid = queueId ?? since ?? null
  try {
    if (fs.existsSync(to)) {
      // .origin 是归档元数据，不算成品内容；同槽内容一致就复用，不一致一律不覆盖。
      const got = obSlotContentStats(to)
      if (got.files === srcStats.files && got.bytes === srcStats.bytes) return { ok: true, slot: to, reused: true }
      return { ok: false, reason: '同名槽已存在且内容不一致，不覆盖：' + to }
    }
    fs.mkdirSync(to, { recursive: true })
    const copy = (from, dst) => {
      fs.mkdirSync(dst, { recursive: true })
      let files = 0, bytes = 0
      for (const e of fs.readdirSync(from, { withFileTypes: true })) {
        const a = path.join(from, e.name), b = path.join(dst, e.name)
        if (e.isDirectory()) { const s = copy(a, b); files += s.files; bytes += s.bytes }
        else { fs.copyFileSync(a, b); files++; bytes += fs.statSync(a).size }
      }
      return { files, bytes }
    }
    const got = copy(productDir, to)
    if (got.files !== srcStats.files || got.bytes !== srcStats.bytes) throw new Error(`复制不完整 ${got.files}/${srcStats.files} 文件 ${got.bytes}/${srcStats.bytes} 字节`)
    fs.writeFileSync(path.join(to, '.origin'), JSON.stringify({ subjectDir: path.resolve(subjectDir), queueId: qid, at: new Date().toISOString() }, null, 1) + '\n')
    return { ok: true, slot: to }
  } catch (e) {
    return { ok: false, reason: String(e?.message ?? e), slot: to }
  }
}

async function obRealCmd(opts) {
  if (!opts.course) usage('ob-real 需要 --course <科目|路径>')
  const resolved = resolveSubjects(parseObTrigger(opts.course).subjects, DEFAULT_OB_WS)[0]
  if (!resolved?.ok) usage('科目不可用：' + opts.course + '（' + (resolved?.reason ?? '解析失败') + '）')
  const subjectDir = resolved.dir
  const patchFile = path.join(DEFAULT_BUNDLE, 'cordis.patch.yml')
  const ids = diskPresetIds(patchFile)
  const budgetMs = opts.budgetMin == null ? null : opts.budgetMin * 60000
  const checks = []
  let child = null, sessionId = null, pendingInput = null
  let stop = obStopDecision({ reason: 'not-started' }), cleanLog = null, audit = null, archived = null
  let productDirs = [], archiveTarget = null
  const peak = { sessions: 0, running: 0 }
  const T0 = Date.now()
  const hasConfirmed = fs.existsSync(path.join(subjectDir, '已确认细目表.md'))
  const blueprintNote = hasConfirmed ? '已确认细目表存在（只读对照，不等确认）' : '细目表未经人确认'

  // queueId 是不透明标签，绝不塞进 since 当时间戳比大小（会误删同队列槽）。
  const plan = planObClean(subjectDir, { queueId: opts.queueId ?? null })
  dlog(opts.debugDir, 'clean.plan', { subject: resolved.name, copies: plan.copies.length, deletes: plan.deletes.length, queueId: opts.queueId ?? null, blueprintNote })
  if (opts.plan) {
    const out = { stage: 'ob-real-plan', n: opts.queueItem ?? null, queueId: opts.queueId ?? null, subject: resolved.name, subjectDir, ...plan, blueprintNote }
    console.log(JSON.stringify(out, null, 2))
    return plan.conflicts?.length ? 1 : 0
  }

  try {
    cleanLog = applyObClean(subjectDir, plan)
    dlog(opts.debugDir, 'clean.applied', { before: cleanLog.before, after: cleanLog.after, slot: cleanLog.baselineSlot })
    checks.push({ cmd: 'clean', target: subjectDir, exit: 0, detail: 'before=' + cleanLog.before + ' after=' + cleanLog.after + ' 复制=' + cleanLog.copied.length + ' 删=' + cleanLog.deleted.length })

    const er = entryRouteFor(opts)
    const b = await bootWeb({ dsh: opts.dsh, cwd: DEFAULT_BUNDLE, timeoutMs: opts.timeoutMs, patch: er.patch })
    child = b.child
    dlog(opts.debugDir, 'boot.ready', { port: b.port, ms: b.ms })
    const url = b.url
    const cookie = await mintCookie(url)
    const fresh = await comparePresets(url, cookie, patchFile, ids, opts.waitSec ?? 10)
    dlog(opts.debugDir, 'freshness', { presets: ids.length, pending: fresh.pending })
    checks.push({ cmd: 'freshness', target: 'cs-*', exit: fresh.pending.length ? 1 : 0, detail: fresh.pending.length ? 'drift: ' + fresh.pending.join(',') : ids.length + ' presets equal' })
    if (fresh.pending.length) throw new Error('O2 失败：B 预设与磁盘不一致')

    const created = await rpc(url, 'session/create', { request: { workspaceId: resolveWorkspace('开卷资料').workspaceId, agentPreset: 'cs-ob-coord' } }, { cookie })
    sessionId = created.sessionId
    dlog(opts.debugDir, 'session.create', { sessionId, preset: created.agentPreset })
    checks.push({ cmd: 'session/create', target: sessionId, exit: created.agentPreset === 'cs-ob-coord' ? 0 : 1, detail: 'agentPreset=' + created.agentPreset })
    if (created.agentPreset !== 'cs-ob-coord') throw new Error('O3 失败：create 返回 preset 不符')

    // O3 prompt：首行科目目录、次行触发语（含「启用debug」，与资料线同）、第三行显式模式。
    const prompt = obPrompt({ subjectDir, subjectName: resolved.name })
    await rpc(url, 'session/prompt', { request: { requestId: 'or-' + randomUUID(), sessionId, mode: 'queue', content: [{ type: 'text', text: prompt }], clientTimeZone: 'Asia/Shanghai' } }, { cookie })
    dlog(opts.debugDir, 'prompt', { bytes: prompt.length, hasSubjectDir: /^\/.+/.test(prompt.split('\n')[0] ?? ''), secondLine: prompt.split('\n')[1] ?? '', modeLine: prompt.split('\n')[2] ?? '', blueprintNote })
    checks.push({ cmd: 'session/prompt', target: sessionId, exit: 0, detail: prompt.length + 'B' })
    await assertEntryRoute(opts, sessionId, er.route, checks, 'O3')

    // O4：整棵会话树连续 2 轮 idle。waitReason / idle / idleStreak 三件事分开留，
    // 供 obStopDecision 区分 idle（可审计）与 incomplete（输入未完成/预算到点，立即停机）。
    let idleStreak = 0
    let lastTick = null
    let waitReason = null
    let finalTree = { idle: false, rows: [] }
    while (budgetMs == null || Date.now() - T0 < budgetMs) {
      const last = await rpc(url, 'session/wait', { request: { sessionId, timeoutMs: 30000 } }, { cookie })
      waitReason = last.reason ?? null
      if (waitReason === 'input-required') {
        try { pendingInput = (await rpc(url, 'session/state', { request: { sessionId } }, { cookie })).pendingInput ?? null } catch {}
        break
      }
      const t = await treeIdle(url, cookie, sessionId)
      finalTree = t
      idleStreak = t.idle ? idleStreak + 1 : 0
      const tick = {
        elapsedS: Math.round((Date.now() - T0) / 1000),
        running: t.rows.filter((r) => r.running).length,
        sessions: t.rows.length,
        products: obProductDirs(subjectDir).length,
        idleStreak,
      }
      peak.sessions = Math.max(peak.sessions, tick.sessions)
      peak.running = Math.max(peak.running, tick.running)
      if (tickDecision(lastTick, tick)) {
        dlog(opts.debugDir, 'wait.tick', { ...tick, idle: t.idle, waitReason, stop: stop.status })
        lastTick = tick
      }
      if (waitReason === 'idle') {
        if (t.idle && idleStreak >= 2) break
        await new Promise((r) => setTimeout(r, 30000))
      }
    }
    const budgetExhausted = budgetMs != null && Date.now() - T0 >= budgetMs && stop.status !== 'idle'
    stop = obStopDecision({ waitReason, idle: finalTree.idle, idleStreak, budgetExhausted })
    checks.push({ cmd: '收口', target: sessionId, exit: stop.status === 'idle' ? 0 : 1, detail: stop.status + ':' + stop.reason })
    dlog(opts.debugDir, 'stop', { ...stop, waitReason, idleStreak, elapsedS: Math.round((Date.now() - T0) / 1000), blueprintNote })

    // 非 idle（运行未收口/预算到点/输入未完成）＝失败停机：不猜成品、不跑 O5、不归档。
    if (!stop.okToAudit) {
      checks.push({ cmd: 'O5', target: subjectDir, exit: 1, detail: '未收口，停机不审计（' + stop.status + ':' + stop.reason + '）' })
    } else {
      // O5：唯一真相是 ob-run.mjs audit；driver 不再猜最新、不重跑 ob-check/handoff 旧机检。
      const raw = execCheck('node', [path.join(DEFAULT_BUNDLE, 'tools/ob-run.mjs'), ...obAuditArgs(subjectDir, { singleSheet: !!opts.singleSheet })])
      audit = obAuditVerdict(raw.exit, raw.detail)
      dlog(opts.debugDir, 'audit', { exit: audit.exit, ok: audit.ok, detail: audit.detail })
      checks.push({ cmd: 'ob-run audit', target: subjectDir, exit: audit.ok ? 0 : (audit.exit || 1), detail: audit.detail })
      for (const c of audit.checks) checks.push({ ...c, target: subjectDir })
      if (!audit.ok) {
        stop = obStopDecision({ error: 'O5 审计失败：' + audit.detail })
      } else {
        // 归档目标要求**唯一**成品目录：清场已搬走旧成品，多份＝形状不对，不猜最新。
        archiveTarget = obArchiveTarget(subjectDir)
        productDirs = archiveTarget.dirs
        checks.push({ cmd: 'archive-target', target: subjectDir, exit: archiveTarget.ok ? 0 : 1,
          detail: archiveTarget.ok ? '唯一成品目录 ' + path.basename(archiveTarget.dir) : archiveTarget.reason })
        if (!archiveTarget.ok) stop = obStopDecision({ error: archiveTarget.reason })
        else {
          archived = archiveObProduct(subjectDir, archiveTarget.dir, { queueId: opts.queueId ?? null })
          dlog(opts.debugDir, 'archive', archived)
          checks.push({ cmd: 'archive', target: archived.slot ?? subjectDir, exit: archived.ok ? 0 : 1,
            detail: archived.ok ? (archived.reused ? '复用同槽' : '已搬入基线槽') + ' ' + path.basename(archived.slot) : archived.reason })
          if (!archived.ok) stop = obStopDecision({ error: '归档失败：' + archived.reason })
        }
      }
    }
  } catch (err) {
    stop = obStopDecision({ error: err?.message ?? err })
    console.error('preset-driver: ob-real 失败 — ' + (err?.message ?? err))
  } finally {
    if (child) { const clean = await stopChild(child); if (!clean) console.error('preset-driver: B SIGKILL 兜底') }
  }
  const failed = stop.status !== 'idle' || checks.some((c) => c.exit !== 0)
  try {
    dlog(opts.debugDir, failed ? 'course.fail' : 'course.done', courseRecord({
      n: opts.queueItem, course: resolved.name, checks, reason: stop.reason,
      elapsedS: Math.round((Date.now() - T0) / 1000), peak,
    }))
  } catch (e) { console.error('preset-driver: 记录写入失败（不阻断判据）— ' + (e?.message ?? e)) }
  const verdict = {
    at: new Date().toISOString(), stage: 'ob-real', subject: resolved.name, subjectDir,
    sessionId, stop, reason: stop.reason, pendingInput, clean: cleanLog, productDirs,
    productDir: archiveTarget?.dir ?? null, audit, archived, blueprintNote, checks,
    verdict: failed ? 'fail' : 'pass',
  }
  if (opts.json) console.log(JSON.stringify(verdict, null, 2))
  else {
    console.log('ob-real: ' + resolved.name + ' session=' + (sessionId ?? 'n/a') + ' stop=' + stop.status + ' reason=' + stop.reason)
    if (cleanLog) console.log('  clean: before=' + cleanLog.before + ' after=' + cleanLog.after + ' 基线=' + cleanLog.baselineSlot)
    console.log('  成品目录：' + productDirs.length + ' 个' + (archiveTarget?.dir ? '，本轮 ' + path.basename(archiveTarget.dir) : ''))
    console.log('  细目表：' + blueprintNote)
    if (pendingInput) console.log('  人工问题：' + JSON.stringify(pendingInput).slice(0, 300))
    for (const c of checks) console.log('  ' + (c.exit === 0 ? 'PASS' : 'FAIL') + '  ' + c.cmd + (c.detail ? '  (' + c.detail.slice(0, 160) + ')' : ''))
    console.log('  ob-real: ' + (failed ? 'FAIL' : 'PASS'))
  }
  return failed ? 1 : 0
}


async function bootCmd(opts) {
  let b
  try {
    b = await bootWeb({ dsh: opts.dsh, cwd: DEFAULT_BUNDLE, timeoutMs: opts.timeoutMs })
  } catch (err) {
    console.error(`preset-driver: boot 失败 — ${err?.message ?? err}`)
    return 1
  }
  if (opts.json) {
    console.log(JSON.stringify({ pid: b.child.pid, port: b.port, url: b.url, bootMs: b.ms, probePort: b.probePort }))
  } else {
    console.log(`PID ${b.child.pid} · port ${b.port} · ${b.ms}ms${b.probePort ? ' · ⚠ 在扩展探测端口内' : ''}`)
    console.log(b.url)
  }
  if (opts.keep || opts.keepHost) {
    // 保留 B 时必须断开句柄，否则子进程把 driver 的事件循环钉住、进程永不退出
    // （实测：命令替换等不到 EOF → 调用方挂死）
    b.child.unref()
    b.child.stdout?.unref()
    b.child.stderr?.unref()
    b.child.stdout?.removeAllListeners('data')
    console.error(`preset-driver: B 保留中（PID ${b.child.pid}）；用完 kill -TERM ${b.child.pid}`)
    return 0
  }
  const clean = await stopChild(b.child)
  if (!clean) console.error('preset-driver: B 未在 SIGTERM 后退出，已 SIGKILL 兜底')
  return 0
}

const invokedDirectly = isMain(import.meta.url)
const opts = invokedDirectly ? parseArgs(process.argv.slice(2)) : { cmd: null }
let code = 2
if (invokedDirectly) try {
  if (opts.cmd === 'freshness') code = await freshness(opts)
  else if (opts.cmd === 'run') code = await runCmd(opts)
  else if (opts.cmd === 'hw-file') code = await hwFileCmd(opts)
  else if (opts.cmd === 'hw-verify') code = await hwVerifyCmd(opts)
  else if (opts.cmd === 'res-verify') code = await resVerifyCmd(opts)
  else if (opts.cmd === 'res-real') code = await resRealCmd(opts)
  else if (opts.cmd === 'ob-real') code = await obRealCmd(opts)
  else if (opts.cmd === 'boot') code = await bootCmd(opts)
  else usage(`未知子命令 ${opts.cmd ?? '（缺）'}`)
} catch (err) {
  console.error(`preset-driver: 未捕获异常 — ${err?.stack ?? err}`)
  code = 1
}
if (invokedDirectly) process.exitCode = code