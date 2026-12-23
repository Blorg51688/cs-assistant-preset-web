// 开卷线「黑白可打印性」判据回归（2026-12-21 用户两次实测退回后新增）：
// 大面积高饱和彩底压暗字 → 灰度后底与字亮度重合必糊 → 判废、不占成品篇幅。
// 判据只认「面积」不认颜色；细线彩色（红折线）不算彩底。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkPrintable, BIG_COLOR_BLOCK_LIMIT } from './lib/ob-printable.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const T = mkdtempSync(join(tmpdir(), 'ob-print-'));
let pass = 0;
const fails = [];
const ok = (name, cond) => { if (cond) pass += 1; else fails.push(name); };
const magick = (args) => spawnSync('magick', args, { stdio: 'ignore' });

// 彩底黑字框：纯红底 + 黑字（模拟课件截图里的红框标注）
{
  const p = join(T, 'redbox.png');
  magick(['-size', '400x300', 'xc:white',
    '-fill', '#FF0000', '-draw', 'roundrectangle 200,10 390,140 12,12',
    '-fill', 'black', '-pointsize', '16',
    '-draw', "text 215,40 'logic in: e'", '-draw', "text 215,70 'logic out: g,h'",
    '-draw', "text 215,100 'phys in: a,b'", p]);
  const r = checkPrintable(p);
  ok('红底黑字框判废（灰度后底与字亮度重合）', r.ok === false);
  ok('判废理由写明大面积彩底', /大面积彩底/.test(r.reason));
  ok('彩底占比超阈值', Number(r.bigBlockFrac) >= BIG_COLOR_BLOCK_LIMIT);
}

// 细线彩色（红色折线）：不算彩底，可打印
{
  const p = join(T, 'redline.png');
  magick(['-size', '400x300', 'xc:white', '-stroke', '#FF0000', '-strokewidth', '2',
    '-draw', 'line 40,250 360,50', p]);
  const r = checkPrintable(p);
  ok('红色细折线图保留（线细，开运算即消失）', r.ok === true);
  ok('细线彩底占比远低于阈值', Number(r.bigBlockFrac) < BIG_COLOR_BLOCK_LIMIT);
}

// 纯黑白图：无彩底
{
  const p = join(T, 'bw.png');
  magick(['-size', '400x300', 'xc:white', '-stroke', 'black', '-strokewidth', '2',
    '-draw', 'line 40,250 360,50', p]);
  const r = checkPrintable(p);
  ok('纯黑白图保留', r.ok === true);
}

// 深底白字：可读却会被判废——这是已知边界，宁可误杀交人工（审计 P1：需留反例样本）
{
  const p = join(T, 'darkwhite.png');
  magick(['-size', '400x300', 'xc:#1a1a6e',
    '-fill', 'white', '-pointsize', '18',
    '-draw', "text 30,60 'readable white text'", '-draw', "text 30,110 'on dark blue bg'", p]);
  const r = checkPrintable(p);
  ok('深底白字被判废（已知误杀边界，交人工复核）', r.ok === false);
  ok('误杀理由仍写明大面积彩底', /大面积彩底/.test(r.reason));
}

// 图不存在：判废并给原因（不静默放行）
{
  const r = checkPrintable(join(T, 'nope.png'));
  ok('图不存在判废并说明', r.ok === false && /不存在/.test(r.reason));
}

rmSync(T, { recursive: true, force: true });
if (fails.length) {
  console.error('ob-printable.test: FAILED\n - ' + fails.join('\n - '));
  process.exit(1);
}
console.log('ob-printable.test: ' + pass + '/' + pass + ' assertions passed');
