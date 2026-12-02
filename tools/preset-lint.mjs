// 预设结构静态检查（check.sh 第 6 步）：专抓"配置能解析、但一挂载就失败"的坑。
// 现有规则：① 每个预设作用域至多一个 tool-subagent 实例开 modelDiscovery
//           （第二个发现者注册失败 → Agent 发布被拒 → 预设无法选中）
//           ② 同一预设内 toolName 不得重复 ③ order 不得重复
//           ④ 同一预设内不得挂两个 tool-executor-*（一个 scope 只允许一个 executor；
//              第二个会被 selectExecutor 的 scopeChain 遮蔽，声明对但不生效）。
import fs from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
let yaml
try { yaml = require('js-yaml') } catch { yaml = require(require('path').join(process.env.DSH_ROOT||require('path').join(process.env.HOME||'','.npm-global/lib/node_modules/@deepseek-ai/dsh'),'node_modules','js-yaml')) }

const doc = yaml.load(fs.readFileSync('cordis.patch.yml', 'utf8').replace(/!!js [^\n]+/g, 'null'))
const presets = []
;(function walk(n) {
  if (Array.isArray(n)) return n.forEach(walk)
  if (!n || typeof n !== 'object') return
  if (n.name === '@deepseek-ai/dsh-agent-preset' && n.config && n.config.id) presets.push(n.config)
  for (const k of Object.keys(n)) walk(n[k])
})(doc)

const errs = []
const orders = new Map()
for (const p of presets) {
  const tools = []
  let disc = 0
  const executors = []
  ;(function scan(n) {
    if (Array.isArray(n)) return n.forEach(scan)
    if (!n || typeof n !== 'object') return
    if (n.config && n.config.modelDiscovery === true) disc++
    if (n.config && n.config.toolName) tools.push(n.config.toolName)
    // 只数**未禁用**的 executor 行：disabled 行不参与注册
    if (typeof n.name === 'string' && /dsh-tool-executor-/.test(n.name) && n.disabled !== true) executors.push(n.name)
    for (const k of Object.keys(n)) scan(n[k])
  })(p.plugins || [])
  if (disc > 1) errs.push(`[${p.id}] modelDiscovery=true 有 ${disc} 个实例（同作用域至多 1 个；第二个会注册失败，预设无法选中）`)
  if (executors.length > 1) errs.push(`[${p.id}] 挂了 ${executors.length} 个 tool-executor（${executors.join(', ')}）——一个 scope 只允许一个 executor，第二个会被 selectExecutor 遮蔽：声明对但不生效`)
  const dup = tools.filter((t, i) => tools.indexOf(t) !== i)
  if (dup.length) errs.push(`[${p.id}] toolName 重复：${[...new Set(dup)].join(', ')}`)
  if (p.order != null) {
    if (orders.has(p.order)) errs.push(`order ${p.order} 重复：[${orders.get(p.order)}] 与 [${p.id}]`)
    else orders.set(p.order, p.id)
  }
}
if (errs.length) { console.error('preset-lint FAIL'); for (const e of errs) console.error('  ✗ ' + e); process.exit(1) }
console.log(`preset-lint: ${presets.length} presets ok（modelDiscovery 唯一 / toolName 唯一 / order 唯一 / executor 每预设至多 1 个）`)
