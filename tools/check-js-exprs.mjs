// check-js-exprs.mjs — 真求值 cordis.patch.yml 里每条 `!!js` 表达式。
//
// 为什么需要它：check.sh 的 YAML 步骤把 `!!js …` 整体替换成 `null` 再解析，`dump-config`
// 又只打印不求值——**两条都发现不了表达式写错**（例：把 `createRequire(baseUrl)` 拼错成
// `baseUrlTYPO`，YAML 步绿、dump-config exit=0，只有启动那一刻抛 ReferenceError，技能静默消失）。
//
// 做法：按 loader 的方式用 `new Function('ctx','expr','with(ctx){return eval(expr)}')` 求值，
// 凡是求值结果像绝对路径的，再 stat 它是否真的存在。
//
// 用法：
//   node tools/check-js-exprs.mjs [cordis.patch.yml]
// exit 0 = 全部可求值且路径存在；1 = 有失败（逐条报出）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const file = process.argv[2] || 'cordis.patch.yml';
const abs = path.resolve(file);
if (!fs.existsSync(abs)) {
  console.error(`找不到 ${abs}`);
  process.exit(2);
}

// 与 loader 一致：baseUrl = 承载这些表达式的配置文件 URL
const baseUrl = new URL(`file://${abs}`);
// 表达式里的 `createRequire(baseUrl).resolve('<本包名>/package.json')` 依赖「包已安装到某个
// node_modules 里」。直接在源码目录跑本脚本时该解析必然失败——把自身目录注册成那个包的定位路径，
// 让自检在 clone 后未安装的仓库里同样可跑（生产安装态不受影响）。
const SELF_PKG = '@local/dsh-cs-assistant-preset-web'
try {
  const { createRequire } = await import('node:module')
  const probe = createRequire(baseUrl)
  probe.resolve(`${SELF_PKG}/package.json`)
} catch {
  const { Module } = await import('node:module')
  const orig = Module._resolveFilename
  Module._resolveFilename = function (request, ...rest) {
    if (request === SELF_PKG || request.startsWith(`${SELF_PKG}/`)) {
      return path.join(path.dirname(abs), request.slice(SELF_PKG.length).replace(/^\/?/, '') || 'package.json')
    }
    return orig.call(this, request, ...rest)
  }
}
const evaluate = new Function('ctx', 'expr', 'with (ctx) { return eval(expr) }');

const lines = fs.readFileSync(abs, 'utf8').split('\n');
let total = 0;
const failures = [];

lines.forEach((line, i) => {
  const m = line.match(/!!js\s+(.+?)\s*$/);
  if (!m) return;
  const expr = m[1];
  const lineNo = i + 1;
  total += 1;
  // loader 在主进程里求值，那里没有 shell-env 注入的 DSH_*（那些只在 bash 执行时存在）。
  // 依赖它们会拼出 `undefined/node_modules/...`，本脚本在 bash 里跑却「有值」→ 假绿。
  if (/process\.env\.DSH_/.test(expr)) {
    failures.push({
      lineNo,
      expr,
      error: '依赖 process.env.DSH_* —— loader 在主进程求值，那里没有 shell-env 的 DSH_*；改用 baseUrl + createRequire',
    });
    return;
  }
  let value;
  try {
    value = evaluate({ baseUrl }, expr);
  } catch (e) {
    failures.push({ lineNo, expr, error: `${e.name}: ${e.message}` });
    return;
  }
  if (typeof value === 'string') {
    if (/\bundefined\b|\bnull\b/.test(value)) {
      failures.push({ lineNo, expr, error: `求值结果含 undefined/null: ${value}` });
    } else if (value.startsWith('/') && !fs.existsSync(value)) {
      failures.push({ lineNo, expr, error: `路径不存在: ${value}` });
    }
  }
});

for (const f of failures) {
  console.error(`  FAIL L${f.lineNo}  ${f.expr.slice(0, 90)}`);
  console.error(`         ${f.error}`);
}
if (failures.length > 0) {
  console.error(`check-js-exprs: ${failures.length}/${total} 条 !!js 求值失败`);
  process.exit(1);
}
console.log(`check-js-exprs: ${total} 条 !!js 全部可求值且路径存在`);
