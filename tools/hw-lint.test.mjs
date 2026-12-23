// 答案形态校验器（hw-lint）回归自测：重点钉「带小问题号」这个真实事故形态。
// 事故（2026-11-22 谓词逻辑实测）：题号 2.19(2)，答案首行写「2.19 (2) 可合一…」，
// hw-lint 只吃到 2.19 → R2 判「与派发所定 2.19(2) 不符」；协调层只好用 --no 2.19 绕过，
// 那等于把题号检查关掉。修法：题号解析补吃小问括号 + 归一空格/全角括号。
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const T = mkdtempSync(join(tmpdir(), 'hwl-'));
let pass = 0; const fails = [];
const ok = (n, c) => { if (c) pass++; else fails.push(n); };

function run(text, { type = '计算', no, shape } = {}) {
  const p = join(T, `a${pass}-${Math.random().toString(36).slice(2, 6)}.md`);
  writeFileSync(p, text);
  const args = [join(here, 'hw-lint.mjs'), p, '--type', type];
  if (no) args.push('--no', no);
  if (shape) args.push('--shape', shape);
  try { execFileSync(process.execPath, args, { stdio: 'pipe' }); return { code: 0, out: 'OK' }; }
  catch (e) { return { code: e.status, out: String(e.stdout || '') + String(e.stderr || '') }; }
}

// —— 带小问题号：三种写法都要认（这轮事故的直接回归） ——
ok('半个括号空格「2.19 (2)」认作 2.19(2)', run('2.19 (2) 可合一。\n', { no: '2.19(2)' }).code === 0);
ok('紧贴「2.19(2)」认作 2.19(2)', run('2.19(2) 可合一。\n', { no: '2.19(2)' }).code === 0);
ok('全角「2.19（2）」认作 2.19(2)', run('2.19（2） 可合一。\n', { no: '2.19(2)' }).code === 0);
ok('小问号不符仍要报 R2', (() => { const r = run('2.19(4) 可合一。\n', { no: '2.19(2)' }); return r.code !== 0 && /R2/.test(r.out); })());
ok('缺小问号的旧写法不再放过（2.19 vs 2.19(2)）', (() => { const r = run('2.19 可合一。\n', { no: '2.19(2)' }); return r.code !== 0 && /R2/.test(r.out); })());

// —— 无小问号的普通题号不受影响 ——
ok('普通题号「2.18」正常', run('2.18 证明如下。\n', { no: '2.18' }).code === 0);
ok('题号不符报 R2', (() => { const r = run('2.17 证明如下。\n', { no: '2.18' }); return r.code !== 0 && /R2/.test(r.out); })());

// —— 双题号仍要抓（别被 extractNo 吃掉） ——
ok('双题号仍报 R4', (() => { const r = run('1. 2. 双题号。\n', { no: '1' }); return /R4/.test(r.out); })());

// —— 首行无题号 ——
ok('首行无题号报 R1', (() => { const r = run('没有题号的一行。\n', { no: '1' }); return /R1/.test(r.out); })());

// —— 报告形态（2026-12-09 下洗校订）：题面明写报告/附码时必须可过，网页纯文本口径不得放松 ——
const report = '5 实验报告\n## 一、过程\n| 步骤 | 结果 |\n| --- | --- |\n| 1 | 通过 |\n\n```cpp\nint main() { return 0; }\n```\n';
ok('默认（文本形态）遇到报告里的标题/表格/围栏 → R6 HARD', (() => { const r = run(report, { type: '简答', no: '5' }); return r.code !== 0 && /R6/.test(r.out); })());
ok('--shape 报告 放行题面要求的 Markdown 与围栏', run(report, { type: '简答', no: '5', shape: '报告' }).code === 0);
ok('--shape 报告 仍判首行缺题号（R1）', (() => { const r = run('## 一、过程\n', { type: '简答', shape: '报告' }); return r.code !== 0 && /R1/.test(r.out); })());
ok('--shape 报告 仍判题号不符（R2）', (() => { const r = run('4 报告\n## 过程\n', { type: '简答', no: '5', shape: '报告' }); return r.code !== 0 && /R2/.test(r.out); })());
ok('简答 4 行默认仍报 R7', (() => { const r = run('5 一\n二\n三\n四\n', { type: '简答', no: '5' }); return r.code !== 0 && /R7/.test(r.out); })());
ok('--shape 报告 时不按 3 行上限（R7 不判）', run('5 一\n二\n三\n四\n', { type: '简答', no: '5', shape: '报告' }).code === 0);

rmSync(T, { recursive: true, force: true });
if (fails.length) { console.error('hw-lint.test: FAILED\n - ' + fails.join('\n - ')); process.exit(1); }
console.log(`hw-lint.test: ${pass}/${pass} assertions passed`);