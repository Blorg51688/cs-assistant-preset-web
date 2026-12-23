/**
 * preset-driver 的传输层：启动/收拾一个 `dsh web` 测试宿主，并说它的 Remote 面。
 *
 * 只做三件事（都已由原型 S0/S2 实测）：
 *   bootWeb()   spawn `dsh --profile web --port 0 --no-open`，等 stdout 的
 *               `dsh web: <url?token=…>` 行（就绪信号，dsh-web-app/src/index.ts:218-247），
 *               返回 { child, url, port, token, stop() }。
 *   mintCookie() GET /connect?token=… → 302 + Set-Cookie（v2 operator cookie，
 *               browser-auth.ts:314-341）；/api 只认 cookie，不认 Bearer。
 *   rpc()       POST /api/<ns>/<method>，信封是 Connection RPC（client/rpc.ts:36-57）：
 *               {type:'client-request', rpcId, method, payload:{args}}
 *
 * 收工纪律（原型实测教训）：SIGTERM → 等退出（默认 10s）→ SIGKILL 兜底；
 * 调用方**不要**在清场前 process.exit（会跳过 finally → 进程泄漏）。
 *
 * 判据：B 的端口来自 --port 0（OS 选），不落 3080/3081/3090（Firefox 扩展探测列表）。
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'

const require = createRequire(import.meta.url)

/** 解析本机 DSH 安装根（供 js-yaml / entryListSchema 复用 loader 方言）。 */
export function resolveDshRoot() {
  if (process.env.DSH_ROOT) return process.env.DSH_ROOT
  const bin = process.env.DSH_BIN ?? 'dsh'
  try {
    const real = fs.realpathSync(execFileSync('sh', ['-c', `command -v ${bin}`], { encoding: 'utf8' }).trim())
    // …/<root>/lib/bin.js
    return path.resolve(path.dirname(real), '..')
  } catch {
    return '/home/blorg/.npm-global/lib/node_modules/@deepseek-ai/dsh'
  }
}

/** loader 方言的 YAML（JSON_SCHEMA + !!js tag）——与 agentPresetRegistry.readDocument 同一 dump 语义。 */
export function loaderYaml() {
  const root = resolveDshRoot()
  const yaml = require(`${root}/node_modules/js-yaml`)
  const { entryListSchema } = require(`${root}/node_modules/@deepseek-ai/cordis-plugin-include`)
  return { yaml, dumpOpts: { schema: entryListSchema, noRefs: true, lineWidth: -1 }, schema: entryListSchema }
}

/** 从 cordis.patch.yml 读「一个预设的插件清单」并按 loader 方言 dump（与 live 侧逐字节可比）。 */
export function diskPresetDump(patchFile, presetId) {
  const { yaml, dumpOpts, schema } = loaderYaml()
  const doc = yaml.load(fs.readFileSync(patchFile, 'utf8'), { schema })
  for (const entry of Array.isArray(doc) ? doc : []) {
    const list = entry?.insert ?? (entry && entry.id ? [entry] : [])
    for (const it of Array.isArray(list) ? list : []) {
      if (it?.config?.id === presetId) return yaml.dump(it.config.plugins, dumpOpts).trimEnd()
    }
  }
  throw new Error(`磁盘上找不到预设 ${presetId}（${patchFile}）`)
}

/** 磁盘上全部 cs 预设 id（按 order 排序）。 */
export function diskPresetIds(patchFile, { prefix = 'cs-' } = {}) {
  const { yaml, schema } = loaderYaml()
  const doc = yaml.load(fs.readFileSync(patchFile, 'utf8'), { schema })
  const rows = []
  for (const entry of Array.isArray(doc) ? doc : []) {
    const list = entry?.insert ?? (entry && entry.id ? [entry] : [])
    for (const it of Array.isArray(list) ? list : []) {
      const id = it?.config?.id
      if (typeof id === 'string' && id.startsWith(prefix)) rows.push({ id, order: it.config.order ?? 999 })
    }
  }
  return rows.sort((a, b) => a.order - b.order).map((r) => r.id)
}

const BOOT_URL = /^dsh web: (https?:\/\/\S+)$/
const PROBE_PORTS = new Set([3080, 3081, 3090, 14389, 43189])

export function bootWeb({ dsh = 'dsh', cwd, env = process.env, timeoutMs = 90_000, patch } = {}) {
  // `--patch <path>` 是 dsh CLI 官方的「profile 层之后的额外 patch-list overlay」：
  // 只作用于这个 B，不写 profile、不影响 A/手动会话。自驱动入口路由靠它钉住（entry-route.mjs）。
  // --patch 是 launcher 选项，必须放在 app 参数（--port/--no-open）之前；放末尾会被当成 web app 参数 → unknown option。
  const args = ['--profile', 'web']
  if (patch) args.push('--patch', patch)
  args.push('--port', '0', '--no-open')
  const child = spawn(dsh, args, {
    cwd, env, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const stop = () => stopChild(child)
  return new Promise((resolve, reject) => {
    let buf = ''
    const onData = (d) => {
      buf += d
      const m = buf.split('\n').map((l) => l.match(BOOT_URL)).find(Boolean)
      if (!m) return
      cleanup()
      const url = new URL(m[1])
      const port = Number(url.port)
      resolve({
        child, url: m[1], port, token: url.searchParams.get('token') ?? '',
        probePort: PROBE_PORTS.has(port), stop,
        ms: Date.now() - started,
      })
    }
    const cleanup = () => { clearTimeout(timer); child.stdout.off('data', onData) }
    child.stdout.on('data', onData)
    const started = Date.now()
    const timer = setTimeout(() => {
      cleanup()
      void stopChild(child)
      reject(new Error(`启动 ${Math.round(timeoutMs / 1000)}s 未等到 "dsh web:" URL 行；最后输出：\n${buf.slice(-1500)}`))
    }, timeoutMs)
    child.on('exit', (code) => {
      cleanup()
      reject(new Error(`dsh web 启动即退出 code=${code}；输出：\n${buf.slice(-1500)}`))
    })
  })
}

/** SIGTERM → 等退出（10s）→ SIGKILL 兜底。返回是否干净退出。 */
export async function stopChild(child, graceMs = 10_000) {
  if (child.exitCode !== null || child.signalCode) return true
  child.kill('SIGTERM')
  const gone = await new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), graceMs)
    child.once('exit', () => { clearTimeout(t); resolve(true) })
  })
  if (!gone) { try { child.kill('SIGKILL') } catch { /* already gone */ } }
  return gone
}

/** 用启动 URL 里的 token 换 v2 operator cookie（302 + Set-Cookie）。 */
export async function mintCookie(authenticatedUrl) {
  const u = new URL(authenticatedUrl)
  const token = u.searchParams.get('token')
  if (!token) throw new Error('URL 不带 token=：请传 dsh web 启动时打印的带 token URL')
  const res = await fetch(`${u.origin}/connect?token=${encodeURIComponent(token)}`, { redirect: 'manual' })
  if (res.status !== 302) throw new Error(`/connect → HTTP ${res.status}（预期 302）`)
  const raw = res.headers.getSetCookie()[0]
  if (!raw) throw new Error('/connect 未返回 Set-Cookie')
  return raw.split(';')[0]
}

/** 一次 Remote 调用（unary）。method 形如 `agentPresets/read`、`session/create`。 */
export async function rpc(authenticatedUrl, method, args, { cookie, timeoutMs = 120_000 } = {}) {
  const origin = new URL(authenticatedUrl).origin
  const jar = cookie ?? (await mintCookie(authenticatedUrl))
  // 必须带超时：没有它，一次卡住的 RPC 会让 driver 永不返回，而「B 跑期间 A 零动作」
  // 靠的就是「job 一定会自己结束并叫醒 A」——挂死的 RPC 会把这个前提打穿（会话一直 park）。
  const res = await fetch(`${origin}/api/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: jar },
    body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method, payload: { args } }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (res.status !== 200) throw new Error(`${method} → HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
  const j = await res.json()
  if (!j.result?.ok) throw new Error(`${method} → ${JSON.stringify(j.result?.error ?? j).slice(0, 400)}`)
  return j.result.value
}