#!/usr/bin/env node
/**
 * session-tools-audit — 用「真实会话记录」验证预设的委派工具是否真的注册到了根上。
 *
 * 为什么需要它：`dsh --profile web --dump-config` 只能证明**声明**正确；E1 的事故恰恰是
 * 声明正确、运行时根工具表里却只有通用 `subagent`（没有 `subagent_worker`），于是子代理
 * 继承根预设、工人格式规则从未生效（#03 E1/E4/E5）。声明对 ≠ 生效，必须拿运行时记录对账。
 *
 * 用法：
 *   node tools/session-tools-audit.mjs <sessionIdOrDir> [...]   # 审计指定会话
 *   node tools/session-tools-audit.mjs --latest                # 审计今天最新一个有回合的会话
 *   node tools/session-tools-audit.mjs --fixtures <dir>        # 供单测使用：审计目录下所有 *.jsonl
 *
 * 退出码：0 全部通过（或无可审计会话）；1 有会话的委派工具与声明不符。
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const DSH_ROOT = process.env.DSH_ROOT ?? join(process.env.HOME ?? '', '.npm-global/lib/node_modules/@deepseek-ai/dsh');
const PROFILE = 'web';
const SESSIONS_BASE = join(process.env.HOME, '.dsh/sessions');

const CONTROL_TOOLS = new Set(['list_agents', 'send_message', 'interrupt_agent', 'list_subagent_models']);

/** 委派行可能嵌在 group 行（`name: cordis:group` + `config: [...]`）里，递归找。 */
function findDelegationRow(rows) {
  for (const row of rows ?? []) {
    if (!row || typeof row !== 'object') continue;
    if (row.name === '@deepseek-ai/dsh-tool-subagent' && row?.config?.toolName
      && row.config.toolName !== 'subagent_fork') return row;
    if (Array.isArray(row.config)) {
      const hit = findDelegationRow(row.config);
      if (hit) return hit;
    }
  }
  return undefined;
}

/** 从 bundle 的 cordis.patch.yml 读「每个预设声明的委派工具」。
 *  不用 dump-config：它对多行 `!!js` 表达式会截断，YAML 解析不了；而且这里要比对的
 *  正是「源码声明 vs 运行时记录」，用源码更直接。 */
export function loadDeclarations(patchPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'cordis.patch.yml')) {
  const require_ = createRequire(join(DSH_ROOT, 'package.json'));
  const yaml = require_('js-yaml');
  const tree = yaml.load(readFileSync(patchPath, 'utf8').replace(/!!js [^\n]+/g, 'null'));
  const decl = new Map();
  for (const entry of Array.isArray(tree) ? tree : []) {
    for (const item of entry?.insert ?? []) {
      const cfg = item?.config ?? {};
      const rows = cfg.plugins;
      if (!Array.isArray(rows)) continue;
      const hit = findDelegationRow(rows);
      if (hit) decl.set(cfg.id, {
        expected: hit.config.toolName,
        agentPreset: hit.config.agentPreset ?? null,
        modelSelection: hit.config.modelSelection === true,
      });
    }
  }
  if (decl.size === 0) throw new Error(`没从 ${patchPath} 读出任何预设声明`);
  return decl;
}

function readEvents(path) {
  if (!existsSync(path)) throw new Error(`会话文件不存在: ${path}`);
  const buf = statSync(path).isDirectory() ? join(path, 'session.v4.jsonl.zstd') : path;
  let text;
  if (buf.endsWith('.zstd')) {
    const r = spawnSync('zstd', ['-dc', buf], { maxBuffer: 256 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`zstd 解压失败: ${buf}`);
    text = r.stdout.toString('utf8');
  } else {
    text = readFileSync(buf, 'utf8');
  }
  return text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
}

/** 审计一个会话；返回 null 表示没有回合（没有 request/header，无事可审）。 */
export function auditSession(path, decl) {
  const events = readEvents(path);
  const meta = events[0] ?? {};
  const selected = [...events].reverse().find((e) => e.type === 'agent-preset/selected')?.data?.agentPreset;
  const preset = selected ?? meta.agentPreset ?? null;
  const header = events.find((e) => e.type === 'request/header')?.data?.header;
  if (!header) return null;
  const tools = (header.tools ?? []).map((t) => t?.name).filter(Boolean);
  const delegation = tools.filter((n) => n.startsWith('subagent') && !CONTROL_TOOLS.has(n));
  const want = decl.get(preset) ?? null;
  const ok = want === null ? true : delegation.includes(want.expected);
  return {
    id: meta.id ?? path,
    preset,
    declared: want,
    tools: tools.length,
    delegation,
    ok,
    reason: want === null
      ? '该预设未声明委派工具（非 cs 预设），跳过'
      : ok ? '与声明一致' : `声明 ${want.expected}，实际 ${delegation.join(',') || '（无）'}`,
  };
}

function sessionDirs() {
  if (!existsSync(SESSIONS_BASE)) return [];
  const out = [];
  for (const workspace of readdirSync(SESSIONS_BASE)) {
    const dir = join(SESSIONS_BASE, workspace);
    if (!statSync(dir).isDirectory()) continue;
    for (const s of readdirSync(dir)) {
      const p = join(dir, s);
      if (statSync(p).isDirectory() && existsSync(join(p, 'session.v4.jsonl.zstd'))) out.push(p);
    }
  }
  return out;
}

function main(argv) {
  const decl = loadDeclarations();
  let targets = [];
  if (argv[0] === '--fixtures') {
    const dir = resolve(argv[1]);
    targets = readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => join(dir, f));
  } else if (argv[0] === '--latest') {
    const dirs = sessionDirs().map((p) => ({ p, t: statSync(join(p, 'session.v4.jsonl.zstd')).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const { p } of dirs) {
      const r = auditSession(p, decl);
      // 只看「声明了委派工具」的预设（cs 根/工人/复核员）：其它预设的 subagent 与本包无关
      if (r !== null && r.declared !== null) { targets = [p]; break; }
    }
  } else if (argv.length) {
    targets = argv.map((a) => (existsSync(a) ? a : (() => {
      const hit = sessionDirs().find((p) => p.endsWith(a));
      if (!hit) throw new Error(`找不到会话: ${a}`);
      return hit;
    })()));
  } else {
    console.error('用法: node tools/session-tools-audit.mjs <sessionId|dir>... | --latest | --fixtures <dir>');
    return 2;
  }

  let failed = 0, audited = 0;
  for (const t of targets) {
    const r = auditSession(t, decl);
    if (r === null) { console.log(`SKIP  ${t}  （无模型回合，不可审计）`); continue; }
    audited++;
    if (!r.ok) failed++;
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.id}  preset=${r.preset}  tools=${r.tools}  deleg=[${r.delegation.join(',')}]  ${r.reason}`);
  }
  console.log(`\n${audited} 个可审计会话，${failed} 个与声明不符`);
  return failed > 0 ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
