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

function run(text, { type = '计算', no } = {}) {
  const p = join(T, `a${pass}-${Math.random().toString(36).slice(2, 6)}.md`);
  writeFileSync(p, text);
  const args = [join(here, 'hw-lint.mjs'), p, '--type', type];
  if (no) args.push('--no', no);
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

rmSync(T, { recursive: true, force: true });
if (fails.length) { console.error('hw-lint.test: FAILED\n - ' + fails.join('\n - ')); process.exit(1); }
console.log(`hw-lint.test: ${pass}/${pass} assertions passed`);