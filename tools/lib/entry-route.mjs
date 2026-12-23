// entry-route.mjs — 自驱动 B 的「入口角色路由」选择与断言。
//
// 为什么需要（2026-12-16 两条并行自驱动同时失效）：
//   driver 建会话只传 agentPreset，模型落 profile 默认 agent-default-model；那次默认是用户
//   手动在用的 group/gpt-6-2-sol（magpie-responses），网关 502 且标为可重试 →
//   两个入口会话各 2 turn × 5 次重试（退避 34–95s）空转 ~8.4min 才收口，零成品。
//   根因不是「重试慢」，是「入口模型根本没被选择」——手动跑时人选路由，自驱动也必须选。
//
// 做法（两条硬约束）：
//   ① 用 dsh CLI 官方 `--patch <overlay>` 给**这一个 B** 覆盖 agent-default-model：
//      只作用于该 B 的会话，不写 profile、不改用户手动默认、不影响 A（3080）。
//   ② 不用 `session/selectModel`：它内部会 `agentDefaultModel.saveSelection()` →
//      configEditor.edit() 写回 profile，等于替用户改了手动默认（源码确认）。
//   ③ 建会话后读首个 request/header 断言实际 provider/model —— 跟现有 agentPreset 断言同款，
//      零模型调用；不符即 fail，避免下一次「默认值悄悄变回坏线路」再耗 10 分钟。
//
// 默认路由 = magpie/group/role-fast：用户入口多为协调类、要快速响应；role-* 组是唯一
// 用户保证「任何情况都可用」的组。开发线可在触发时按本轮负载自行改成 role-reason。
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

export const DEFAULT_ENTRY_ROUTE = 'magpie/group/role-fast'

/** `<provider>/<model>` → {provider, model}；model 本身含 `/`（group/role-fast），只在第一个 `/` 切。 */
export function parseRoute(value) {
  const s = String(value ?? '').trim()
  const i = s.indexOf('/')
  if (i <= 0 || i === s.length - 1) {
    throw new Error(`路由格式应为 <provider>/<model>（例：${DEFAULT_ENTRY_ROUTE}），收到「${s}」`)
  }
  return { provider: s.slice(0, i), model: s.slice(i + 1) }
}

/** 生成 B 专属 overlay 的 YAML 文本（patch-list 条目，按 id 覆盖 config）。 */
export function routeOverlayYaml(value) {
  const { provider, model } = parseRoute(value)
  return [
    '# preset-driver 生成：只覆盖这个 B 的 agent-default-model，不写 profile、不影响 A',
    '- id: agent-default-model',
    '  config:',
    `    provider: ${provider}`,
    `    model: ${model}`,
    '',
  ].join('\n')
}

/** 把 overlay 落到文件；返回绝对路径，交给 bootWeb 的 `--patch`。 */
export function writeRouteOverlay(dir, value, name = 'route-overlay.yml') {
  const target = path.resolve(dir, name)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, routeOverlayYaml(value))
  return target
}

/** 会话根目录：不按工作区名字硬拼，按 session id 找（跨工作区也成立）。 */
export function findSessionDir(sessionId, root = path.join(process.env.HOME ?? '', '.dsh', 'sessions')) {
  if (!fs.existsSync(root)) return null
  for (const ws of fs.readdirSync(root)) {
    const p = path.join(root, ws, sessionId)
    if (fs.existsSync(p)) return p
  }
  return null
}

/** 读该会话首个 request/header 里的实际模型；尚未发出首个请求时返回 null。 */
export function readSessionRoute(sessionId) {
  const dir = findSessionDir(sessionId)
  if (!dir) return null
  const file = path.join(dir, 'session.v4.jsonl.zstd')
  if (!fs.existsSync(file)) return null
  let txt
  try {
    txt = execFileSync('zstd', ['-dc', file], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  } catch { return null } // 文件正在写／半帧，下一轮再读
  for (const line of txt.split('\n')) {
    if (!line.includes('"request/header"')) continue
    let d
    try { d = JSON.parse(line) } catch { continue }
    const cfg = d?.data?.header?.config
    if (cfg?.provider && cfg?.model) {
      return { provider: cfg.provider, model: cfg.model, ...(cfg.reasoningEffort ? { reasoningEffort: cfg.reasoningEffort } : {}) }
    }
  }
  return null
}

/** 轮询首 request/header 并比对期望路由；timeout 内没等到也判 false。 */
export async function assertSessionRoute({ sessionId, expect, timeoutMs = 90_000, pollMs = 2_000 }) {
  const want = parseRoute(expect)
  const deadline = Date.now() + timeoutMs
  let actual = null
  while (Date.now() < deadline) {
    actual = readSessionRoute(sessionId)
    if (actual) break
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  }
  const ok = Boolean(actual && actual.provider === want.provider && actual.model === want.model)
  return { ok, expect: want, actual }
}
