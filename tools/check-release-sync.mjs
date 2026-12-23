// check-release-sync.mjs — 「更新发布包」路由与发布同步的静态断言（无网络、无 git push、exit 0/1）。
//
// 断言三条外部行为：
//   ① cs-dev 通用 persona 触发段有且仅有一句「更新发布包」路由，不写具体步骤；
//   ② 开发线 skill 有「更新发布包（发布同步）」详细步骤：临时 clone、排除集、仓库独有文件保留、发布仓只供下载使用；
//   ③ 确定性发布文件选择夹具：按发布仓 .gitignore + 本地排除规则，本地票/过程产物不被选中，
//      可发布预设资产被选中，仓库独有 README.md/.gitignore/package.json/.git/ 不被误删。
//
// 用法：node tools/check-release-sync.mjs [bundleDir] [releaseGitignore]
// 接入 check.sh CORE：node tools/check-release-sync.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_BUNDLE = path.resolve(HERE, '..');
const bundleDir = path.resolve(process.argv[2] || DEFAULT_BUNDLE);
const releaseGitignore = path.resolve(process.argv[3] || path.join(bundleDir, '../_release/cs-assistant-preset-web/.gitignore'));

// 发布仓 .gitignore 的现有 8 条规则（只读权威源 _release/cs-assistant-preset-web/.gitignore）。
const RELEASE_RULES = [
  'node_modules/', '_backup/', '.scratch/', '_meta/', '.dsh-*/',
  'human-docs/', '*.log', 'raw-docs/',
];
// 本地维护侧额外的备份/锁/缓存与过程产物排除。
const LOCAL_EXCLUSIONS = [
  '.self-drive/', 'package-lock.json', '*.lock', '.append.lock',
  '_run/', '.baselines/', '*.bak', '.git/',
  '_meta/handoff/', '.scratch/alignment/', '.scratch/handoff/',
  'docs/research/', 'docs/plans/', 'package.json',
];
const REPO_ONLY = ['README.md', '.gitignore', 'package.json', '.git/config', '.git/HEAD'];

const errors = [];
const check = (ok, msg) => { if (!ok) errors.push(msg); };

// ---------- 1) cs-dev 通用 persona ----------
function extractCsDevPersona(text) {
  const lines = text.split('\n');
  const start = lines.findIndex(l => /^\s*id:\s*cs-dev\s*$/.test(l));
  if (start < 0) return null;
  const prefixIdx = lines.findIndex((l, i) => i > start && /^\s*prefix:\s*\|\s*$/.test(l));
  if (prefixIdx < 0) return null;
  const baseIndent = lines[prefixIdx].match(/^\s*/)[0].length;
  const body = [];
  for (let i = prefixIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') { body.push(''); continue; }
    const indent = line.match(/^\s*/)[0].length;
    if (indent <= baseIndent) break;
    body.push(line.slice(baseIndent + 2));
  }
  return body.join('\n');
}

const personaPath = path.join(bundleDir, 'cordis.patch.yml');
if (!fs.existsSync(personaPath)) {
  errors.push(`找不到 ${personaPath}`);
} else {
  const persona = extractCsDevPersona(fs.readFileSync(personaPath, 'utf8')) || '';
  const routingLines = persona.split('\n').filter(l => l.includes('「更新发布包」'));
  check(routingLines.length === 1,
    `cs-dev persona 中「更新发布包」应恰好出现 1 次，实际 ${routingLines.length} 次`);
  if (routingLines.length === 1) {
    const line = routingLines[0];
    check(line.includes('cs-dev-line-dev'), '路由句必须指向线别 skill `cs-dev-line-dev`');
    check(line.includes('「更新发布包」执行步骤'), '路由句必须指向开发线 skill 的「更新发布包」执行步骤');
    check(line.includes('通用层') && line.includes('不写具体步骤'), '路由句必须声明通用层只留一句路由、不写具体步骤');
  }
  const procedureTokens = [
    'mktemp', 'git clone', '.gitignore', 'README.md', '_release/',
    'https://github.com/Blorg51688/cs-assistant-preset-web', '临时 clone', '排除集',
  ];
  for (const tok of procedureTokens) {
    check(!persona.includes(tok), `通用 persona 不得写具体发布步骤：出现 ${tok}`);
  }
  const fourTriggers = ['「清场 <内容>」', '「评估 <内容>」', '「派责任审计」', '自驱动'];
  for (const t of fourTriggers) {
    check(persona.includes(t), `通用 persona 四条既有触发词缺失：${t}`);
  }
}

// ---------- 2) 开发线 skill 详细步骤 ----------
const skillPath = path.join(bundleDir, 'dev-skills/cs-dev-line-dev/SKILL.md');
let skillSection = '';
if (!fs.existsSync(skillPath)) {
  errors.push(`找不到 ${skillPath}`);
} else {
  const text = fs.readFileSync(skillPath, 'utf8');
  const lines = text.split('\n');
  const heading = '## 更新发布包（发布同步）';
  const hits = lines.filter(l => l.trim() === heading).length;
  check(hits === 1, `开发线 skill 应恰好有 1 个「${heading}」小节，实际 ${hits} 个`);
  const start = lines.findIndex(l => l.trim() === heading);
  if (start >= 0) {
    const end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
    skillSection = lines.slice(start + 1, end < 0 ? lines.length : end).join('\n');
  }
  const required = [
    // 发布仓定位（只供下载使用，不是开发/跟踪后端）
    'https://github.com/Blorg51688/cs-assistant-preset-web', '只供下载', '不是开发', '跟踪后端',
    // 临时 clone，绝不把维护工作区变成 git 仓库
    'mktemp -d', 'git clone', '_release/cs-assistant-preset-web',
    // 仓库独有文件保留
    'README.md', '.gitignore', 'package.json', '.git/', '保留',
    // 本地票与 deck 后端不动、dry-run 与用户确认、静态自检命令
    'markdown 票', 'deck', 'dry-run', '用户确认', 'node tools/check-release-sync.mjs',
  ];
  for (const tok of required) {
    check(skillSection.includes(tok), `开发线 skill「${heading}」缺少必要内容：${tok}`);
  }
  check(/不把维护工作区变成\s*git\s*仓库|绝不把维护工作区变成\s*git\s*仓库/.test(skillSection),
    '开发线 skill 须明确「不把维护工作区变成 git 仓库」');
  for (const pat of RELEASE_RULES.concat(LOCAL_EXCLUSIONS)) {
    check(skillSection.includes(pat), `开发线 skill 排除集缺少规则：${pat}`);
  }
}

// ---------- 3) 排除规则与确定性发布文件夹具 ----------
let rules = [...RELEASE_RULES];
if (fs.existsSync(releaseGitignore)) {
  rules = fs.readFileSync(releaseGitignore, 'utf8').split('\n')
    .map(l => l.trim()).filter(l => l && !l.startsWith('#'));
} else {
  check(false, `找不到发布仓 .gitignore（只读权威源）：${releaseGitignore}`);
}
for (const r of RELEASE_RULES) {
  check(rules.includes(r), `发布仓 .gitignore 缺少既有规则：${r}`);
}
const ALL_RULES = [...new Set([...rules, ...LOCAL_EXCLUSIONS])];

function patternMatches(pattern, rel) {
  const p = pattern.trim();
  if (!p || p.startsWith('#')) return false;
  const dirOnly = p.endsWith('/');
  const core = p.replace(/\/$/, '');
  const anchored = core.startsWith('/');
  const body = core.replace(/^\//, '');
  let reSrc = '^';
  for (const ch of body) {
    if (ch === '*') reSrc += '[^/]*';
    else if (ch === '?') reSrc += '[^/]';
    else reSrc += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  reSrc += dirOnly ? '(?:/|$)' : '(?:/|$)';
  const re = new RegExp(reSrc);
  const parts = rel.split('/');
  const candidates = anchored ? [rel] : parts.map((_, i) => parts.slice(i).join('/'));
  return candidates.some(c => re.test(c));
}
const isExcluded = rel => ALL_RULES.some(p => patternMatches(p, rel));

// 模拟本地维护包文件清单（确定性夹具，不读真实工作区文件、不联网、不执行 git）。
const localFiles = [
  // 本地票、交接回执、对齐笔记、备份、锁/缓存、过程产物（必须排除）
  '.scratch/cs-dev-line-isolation/spec.md',
  '.scratch/cs-dev-line-isolation/issues/01-01-按负责线加载线别skill.md',
  '.scratch/cs-dev-line-isolation/issues/06-06-更新发布包触发词与发布同步.md',
  '.scratch/alignment/20261217-0956-开卷线迭代对齐.md',
  '.scratch/handoff/20261215-093426-468-资料线下洗交接.md',
  '.scratch/backup/cordis.patch.yml-handoff-20261114-213137.bak',
  '_meta/handoff/dev-to-audit-20261222.json',
  '_meta/handoff/audit-to-dev-20261222.json',
  '_backup/handoff.test.mjs.20261123-1425-collectflow',
  'backup-old.bak',
  '.self-drive/lock',
  '.append.lock',
  '.dsh-mattskillsdeck-cache/index.json',
  'node_modules/x/index.js',
  'human-docs/preset-map-rich.html',
  'docs/research/dev按线隔离与扩展标准-事实研究.md',
  'docs/plans/20261222-dev-line-plan.md',
  'tools/run.log',
  'raw-docs/原始材料.txt',
  '_run/SIM-0001/course/01-x.md',
  '.baselines/资料线/课程/_baseline-20261222-1200/成品.md',
  'package-lock.json',
  'package.json',
  '.git/config',
  // 可发布预设资产（必须选中）
  'cordis.patch.yml',
  'skills/cs-lessons/SKILL.md',
  'skills/cs-lessons/entries/开发线.md',
  'dev-skills/cs-dev-line-dev/SKILL.md',
  'tools/check.sh',
  'tools/check-release-sync.mjs',
  'filters/tool-filter.mjs',
  'filters/tool-filter.test.mjs',
  'docs/handoff-receipts.md',
  'docs/preset-family-现状与门禁清单.md',
];
// 模拟发布仓 clone 中已有的仓库独有文件与旧发布资产。
const releaseFiles = [
  'README.md', '.gitignore', 'package.json', '.git/config', '.git/HEAD',
  'cordis.patch.yml', 'skills/cs-lessons/SKILL.md',
];

const mustExclude = localFiles.filter(f => ![
  'cordis.patch.yml', 'skills/cs-lessons/SKILL.md', 'skills/cs-lessons/entries/开发线.md',
  'dev-skills/cs-dev-line-dev/SKILL.md', 'tools/check.sh', 'tools/check-release-sync.mjs',
  'filters/tool-filter.mjs', 'filters/tool-filter.test.mjs',
  'docs/handoff-receipts.md', 'docs/preset-family-现状与门禁清单.md',
].includes(f));
const mustInclude = localFiles.filter(f => !mustExclude.includes(f));

const selected = localFiles.filter(f => !isExcluded(f));
for (const f of mustExclude) {
  check(!selected.includes(f), `发布选择不得包含本地票/过程/仓库独有文件：${f}`);
}
for (const f of mustInclude) {
  check(selected.includes(f), `发布选择必须包含可发布预设资产：${f}`);
}
for (const f of selected) {
  check(!patternMatches('.scratch/', f) && !patternMatches('_meta/', f),
    `发布选择命中本地票或交接回执：${f}`);
  check(!REPO_ONLY.includes(f), `仓库独有文件不得被本地覆盖：${f}`);
}
// 同步后仓库内容 = 保留的仓库独有文件 ∪ 新选中的可发布资产。
const syncedRelease = new Set([...releaseFiles.filter(f => REPO_ONLY.includes(f)), ...selected]);
for (const f of REPO_ONLY) {
  check(syncedRelease.has(f), `同步后仓库独有文件必须保留：${f}`);
}

if (errors.length) {
  console.error('check-release-sync FAIL');
  for (const e of errors) console.error('  ✗ ' + e);
  process.exit(1);
}
console.log(`check-release-sync: 路由唯一 / 开发线步骤完整 / 排除 ${mustExclude.length} 项 / 选中 ${selected.length} 项 / 仓库独有 ${REPO_ONLY.length} 项保留`);
console.log('  命令：node tools/check-release-sync.mjs');
