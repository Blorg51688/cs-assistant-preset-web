#!/usr/bin/env node
// preset-map 生成「脚手架」（不是成品生成器）：
//   · `facts`  —— 从 cordis.patch.yml / filters/tool-filter.mjs / skills 实时解析「事实」，打印 JSON。
//   · `render` —— 把一份 **你自己按 archify schema 编写** 的 candidate.json 交给 archify finalize 渲染，
//                 并自动做三处后处理（回流线灰、still 下恢复悬停流光动画、流光覆盖层置顶）。
//
// 用法：
//   node tools/preset-map.mjs facts
//   node tools/preset-map.mjs render <architecture|workflow|sequence|dataflow|lifecycle> <candidate.json> <out.html> [--quality standard|showcase]
//
// 图怎么画（两版分工、能并行处至少拆两个、端口去重、间距上限等）见 dev-skills/preset-map/SKILL.md；
// archify 的 JSON schema/示例见 archify 技能。本脚本只给「事实 + 渲染 + 注入」，不内置任何预设的布局答案。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'

const require = createRequire(import.meta.url)
let yaml
try { yaml = require('js-yaml') } catch { yaml = require(require('path').join(process.env.DSH_ROOT||require('path').join(process.env.HOME||'','.npm-global/lib/node_modules/@deepseek-ai/dsh'),'node_modules','js-yaml')) }

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const ws = path.resolve(root, '..')

// ── 事实解析 ──────────────────────────────────────────────
function parseFacts() {
  const cfgText = fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8')
  const doc = yaml.load(cfgText.replace(/!!js [^\n]+/g, 'null'))
  const presets = []
  for (const entry of (Array.isArray(doc) ? doc : [])) {
    const list = entry?.insert ?? (entry && entry.id ? [entry] : [])
    for (const it of (Array.isArray(list) ? list : [])) {
      const cfg = it?.config
      if (!cfg || !cfg.id) continue
      const plugins = Array.isArray(cfg.plugins) ? cfg.plugins : []
      const has = (id) => plugins.some((p) => p.id === id && !p.disabled)
      const tools = []
      for (const [pid, nm] of [['tool-bash', 'bash'], ['tool-fs', 'fs'], ['tool-fs-search', 'fs-search'], ['tool-web', 'web'], ['tool-skill', 'skill'], ['tool-ask-user', 'ask_user'], ['tool-todo', 'todo'], ['dsh-office-tools', 'office'], ['dsh-pdf-mineru', 'mineru']]) if (has(pid)) tools.push(nm)
      // 执行器形态：挂 PTC 时上述工具**不再可直接调**，而是变成 run_code 程序里的绑定——
      // 结构图必须显示这层差别，否则「采集员能直接跑 bash」是错的。
      const ptc = has('tool-executor-ptc')
      const deleg = []
      for (const p of plugins) {
        if (p.id === 'delegation' && Array.isArray(p.config)) for (const c of p.config) if (c.config?.toolName) deleg.push({ tool: c.config.toolName, preset: c.config.agentPreset || '' })
      }
      const persona = plugins.find((p) => p.id === 'persona')?.config?.prefix || ''
      presets.push({ id: cfg.id, name: cfg.name || cfg.id, desc: cfg.description || '', order: cfg.order ?? 999, tools, deleg, persona, ptc })
    }
  }
  presets.sort((a, b) => a.order - b.order)

  const tf = fs.readFileSync(path.join(root, 'filters/tool-filter.mjs'), 'utf8')
  const setOf = (nm) => {
    const m = tf.match(new RegExp(nm + '\\s*=\\s*new Set\\(\\[([^\\]]*)\\]\\)'))
    return m ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : []
  }
  const bDeny = setOf('BROWSER_DENY_PRESETS')
  const bRead = setOf('BROWSER_READONLY_PRESETS')
  const browserFor = (id) => (bDeny.includes(id) ? 'none' : bRead.includes(id) ? 'read' : 'rw')

  const listSkills = (dir) => {
    const p = path.join(root, dir)
    if (!fs.existsSync(p)) return []
    return fs.readdirSync(p).filter((d) => fs.existsSync(path.join(p, d, 'SKILL.md'))).map((d) => d)
  }
  const prodSkills = listSkills('skills')

  return {
    presets: presets.map((p) => ({
      order: p.order, id: p.id, name: p.name, desc: p.desc,
      browser: browserFor(p.id),
      tools: p.tools,
      ptc: p.ptc,
      delegation: p.deleg,
      skills: prodSkills.filter((s) => p.persona.includes(s)),
    })),
    allSkills: prodSkills,
  }
}

// ── archify 定位 ──────────────────────────────────────────
function findArchify() {
  const cands = [
    process.env.ARCHIFY_BIN,
    path.join(process.env.HOME || '', '.dsh/profiles/web/node_modules/@tt-a1i/archify-dsh/skills/archify/bin/archify.mjs'),
    path.join(process.env.HOME || '', '.dsh/skills-management/market/skills/tt-a1i-archify/archify/bin/archify.mjs'),
  ].filter(Boolean)
  for (const c of cands) if (fs.existsSync(c)) return c
  try {
    const g = execFileSync('bash', ['-lc', "ls ~/.dsh/profiles/*/node_modules/@tt-a1i/archify-dsh/skills/archify/bin/archify.mjs 2>/dev/null | head -1"], { encoding: 'utf8' }).trim()
    if (g) return g
  } catch {}
  return null
}

// ── 三处后处理（工程经验，非布局答案）──────────────────────
function inject(htmlTxt) {
  const style = '<style>' +
    '.a-dashed{stroke:var(--arrow)!important}.t-edge-dashed{fill:var(--arrow)!important}' +
    'html[data-motion="still"] .intent-trace-flow{stroke-dasharray:0.1 0.9!important;stroke-dashoffset:0!important;opacity:0.94!important;animation:archify-intent-trace-flow 1.15s linear 1 both!important}' +
    '</style>'
  if (htmlTxt.includes('</head>')) htmlTxt = htmlTxt.replace('</head>', style + '</head>')
  const lift = '<script>(function(){var s=document.querySelector(".diagram-container > svg");if(!s)return;function lift(){s.querySelectorAll(".intent-trace-overlay").forEach(function(o){if(o.parentNode!==s)s.appendChild(o)})}new MutationObserver(lift).observe(s,{childList:true,subtree:true})})();</script>'
  if (htmlTxt.includes('</body>')) htmlTxt = htmlTxt.replace('</body>', lift + '</body>')
  return htmlTxt
}

// ── CLI ──────────────────────────────────────────────────
const argv = process.argv.slice(2)
const mode = argv[0]

if (mode === 'facts') {
  console.log(JSON.stringify(parseFacts(), null, 2))
  process.exit(0)
}

if (mode === 'render') {
  const type = argv[1]
  const candPath = argv[2]
  const outPath = argv[3]
  const qi = argv.indexOf('--quality')
  const quality = qi >= 0 ? argv[qi + 1] : 'standard'
  const TYPES = ['architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle']
  if (!TYPES.includes(type) || !candPath || !outPath) {
    console.error(`用法: node tools/preset-map.mjs render <${TYPES.join('|')}> <candidate.json> <out.html> [--quality standard|showcase]`)
    process.exit(2)
  }
  if (!fs.existsSync(candPath)) { console.error('✗ candidate 不存在:', candPath); process.exit(2) }
  const bin = findArchify()
  if (!bin) { console.error('✗ 找不到 archify 可执行文件（设 ARCHIFY_BIN 或确认 @tt-a1i/archify-dsh 已装）'); process.exit(1) }

  const stage = path.join(root, '.scratch/archify', `render-${type}-${Date.now()}`)
  fs.mkdirSync(stage, { recursive: true })
  fs.copyFileSync(candPath, path.join(stage, 'candidate.json'))
  let stdout
  try {
    stdout = execFileSync('node', [bin, 'finalize', type, 'candidate.json', 'map.html', '--quality', quality, '--json'], { cwd: stage, encoding: 'utf8', timeout: 180000 })
  } catch (e) {
    console.error('✗ archify finalize 失败:\n', String(e.stdout || e.message || e).slice(0, 4000))
    process.exit(1)
  }
  const receipt = JSON.parse(stdout.trim().split('\n').pop())
  if (!receipt.ok) {
    console.error('✗ 未通过 gates:', JSON.stringify(receipt.diagnostics || receipt, null, 2).slice(0, 4000))
    process.exit(1)
  }
  const outAbs = path.isAbsolute(outPath) ? outPath : path.resolve(process.cwd(), outPath)
  fs.mkdirSync(path.dirname(outAbs), { recursive: true })
  fs.writeFileSync(outAbs, inject(fs.readFileSync(path.join(stage, 'map.html'), 'utf8')), 'utf8')
  console.log(`✓ 已渲染: ${outAbs}（${fs.statSync(outAbs).size}B，quality=${quality}）`)
  process.exit(0)
}

console.log(`preset-map 脚手架
  node tools/preset-map.mjs facts                      # 打印结构事实（角色/order/委派/工具/browser/技能）
  node tools/preset-map.mjs render <type> <cand.json> <out.html> [--quality standard|showcase]
布局怎么画见 dev-skills/preset-map/SKILL.md；archify 的 JSON schema 见 archify 技能。`)
