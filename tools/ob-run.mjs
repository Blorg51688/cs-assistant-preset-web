#!/usr/bin/env node
// 开卷线生产入口：协调只拿“下一步做什么”，脚本负责对账、切片、门禁与审计。
import { start, next, dispatched, confirm, audit, record } from './lib/ob-production.mjs';
import { json, requireThat as must } from './lib/ob-work.mjs';
import { parseObArgs } from './lib/ob-args.mjs';
const USAGE='node tools/ob-run.mjs <start|next|dispatched|confirm|audit> --subject <科目根> [--auto] [--single-sheet] [--columns 1|2] [--sheet-budget N] [--max-pages N] [--no-figures] [--note 相对路径…] [--outline 相对路径…] [--debug | --debug-dir 目录] | --key <派单键> --agent <代理名> | --reviewed <审定表路径>';
const [cmd,...rest]=process.argv.slice(2);const o=parseObArgs(rest);
try {
  must(o.subject&&o.subject.startsWith('/'),'--subject 需要科目根绝对路径');
  const s=o.subject.replace(/\/+$/,'');
  let r;
  if (cmd==='start') r=start(s,o);
  else if (cmd==='next') r=next(s);
  else if (cmd==='dispatched') {must(o.key&&o.agent,'需要 --key 与 --agent');r=dispatched(s,o.key,o.agent);}
  else if (cmd==='confirm') r=confirm(s,o.reviewed);
  else if (cmd==='audit') r=audit(s,{singleSheet:!!o['single-sheet']});
  else if (cmd==='show') r=json(record(s));
  else {console.log(USAGE);process.exit(2);}
  console.log(JSON.stringify(r));
  if (cmd==='audit'&&!r.ok) process.exit(1);
} catch(e){console.error(e.stack||e.message);process.exit(1);}
