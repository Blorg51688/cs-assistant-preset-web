// ==UserScript==
// @name         DSH 学习通填充桥
// @namespace    http://127.0.0.1:8765/
// @version      5.6
// @description  按需激活：URL 带 #dshfill=<port>:<token> 时才轮询本地端点并写入学习通 UEditor 答题框；支持批量投递、写后读回校验、失败隔离。移除哈希即停止，空闲零请求零定时器。
// @match        https://mooc1-api.chaoxing.com/mooc-ans/mooc2/work/*
// @match        https://mooc1.chaoxing.com/mooc-ans/mooc2/work/*
// @grant        GM.xmlHttpRequest
// @grant        unsafeWindow
// @connect      127.0.0.1
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  var VERSION = '5.6';
  var POLL_MS = 1000;
  var FRAME_WAIT_MS = 6000;

  var state = {
    timer: null,
    gate: null,
    gateKey: null,
    lastId: 0,
    busy: false,
    badge: null
  };

  // ---------- 门控 ----------
  function parseGate() {
    var m = /[#&]dshfill=([^&]+)/.exec(location.hash || '');
    if (!m) return null;
    var parts = decodeURIComponent(m[1]).split(':');
    if (parts.length < 2 || !parts[0] || !parts[1]) return null;
    return { port: parts[0], token: parts[1] };
  }

  function gateKey(g) {
    return g ? (g.port + ':' + g.token) : null;
  }

  // ---------- 角标 ----------
  function badgeSet(txt, color) {
    try {
      if (!state.badge) {
        state.badge = document.createElement('div');
        state.badge.style.cssText =
          'position:fixed;right:8px;bottom:8px;z-index:2147483647;color:#fff;' +
          'font:12px/1.4 sans-serif;padding:4px 8px;border-radius:4px;opacity:.9;pointer-events:none';
        (document.body || document.documentElement).appendChild(state.badge);
      }
      state.badge.style.background = color || '#0a7';
      state.badge.textContent = txt;
      state.badge.style.display = '';
    } catch (e) {}
  }

  function badgeHide() {
    try { if (state.badge) state.badge.style.display = 'none'; } catch (e) {}
  }

  // ---------- HTTP ----------
  function http(url, token, cb) {
    var headers = { 'X-DSH-Token': token, 'X-DSH-Client': VERSION };
    try {
      if (typeof GM !== 'undefined' && GM && GM.xmlHttpRequest) {
        GM.xmlHttpRequest({
          method: 'GET', url: url, headers: headers, timeout: 4000,
          onload: function (r) { cb(r.responseText); },
          onerror: function () { cb(null); },
          ontimeout: function () { cb(null); }
        });
        return;
      }
    } catch (e) {}
    try {
      fetch(url, { headers: headers, cache: 'no-store' })
        .then(function (r) { return r.text(); })
        .then(cb).catch(function () { cb(null); });
    } catch (e) { cb(null); }
  }

  function report(qs, g) {
    if (!g) return;
    http('http://127.0.0.1:' + g.port + '/d?' + qs, g.token, function () {});
  }

  // ---------- 写入 ----------
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // 比对用：去掉全部空白，规避段落拆分与换行差异
  function norm(s) {
    return String(s == null ? '' : s).replace(/\s+/g, '');
  }

  // UEditor 会把文本里的 ' " & < > 等序列化成 HTML 实体写进隐藏 textarea
  // （实测 ' → &#39;）。比对前必须解码，否则编辑器里写对了、textarea 却比对不上（E2）。
  function decodeEntities(s) {
    return String(s == null ? '' : s).replace(
      /&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos|nbsp));/gi,
      function (m, hex, dec, name) {
        if (hex) return String.fromCodePoint(parseInt(hex, 16));
        if (dec) return String.fromCodePoint(parseInt(dec, 10));
        switch (String(name).toLowerCase()) {
          case 'amp': return '&';
          case 'lt': return '<';
          case 'gt': return '>';
          case 'quot': return '"';
          case 'apos': return "'";
          case 'nbsp': return ' ';
        }
        return m;
      }
    );
  }

  function frames() {
    return document.querySelectorAll('.edui-editor iframe');
  }

  function waitForFrames(cb) {
    var t0 = Date.now();
    (function tick() {
      var f = frames();
      if (f.length > 0 || Date.now() - t0 > FRAME_WAIT_MS) { cb(f.length); return; }
      setTimeout(tick, 300);
    })();
  }

  // D1 修复：让页面自己的 syncAnswer → UE.sync() 跑起来，把 iframe 内容同步进隐藏 textarea。
  // 「暂时保存」提交的是 textarea.value，而 UEditor 只在 contentChange 时更新它；
  // 桥直接改 iframe DOM 不触发 contentChange，所以必须手动补这一步。
  // 实测定论（2026-10-27）：DOM 直写 textarea 无效（赋值不抛错但读回仍是旧值，
  // textarea 是 UEditor 管控的影子节点）；唯一可行路径是触发一次真实的输入事件，
  // 走「手工输入能落库」的同一机制。
  // ---------- 写入：多策略尝试链 ----------
  function taOfFrame(frameEl) {
    var p = frameEl, ta = null;
    for (var i = 0; i < 8 && p; i++) {
      p = p.parentNode;
      if (p && p.querySelector) { ta = p.querySelector('textarea[id^="answer"]'); if (ta) break; }
    }
    return ta;
  }

  function taLen(ta) {
    try { return ta ? String(ta.value || '').length : -1; } catch (e) { return -2; }
  }

  // textarea 里是否已是期望内容（去标签、解实体、去空白后比对）
  function stripTags(s) {
    return String(s == null ? '' : s).replace(/<[^>]*>/g, '');
  }

  // raw 原文（HTML 片段）→ 纯文本：去标签并解码实体。用于还原场景的 verify 长度与
  // 保存后 stale 回读；不解码会让 &#39; 这类实体按 5 字符计，导致 verify=mismatch / 误判 stale。
  function rawText(html) {
    return decodeEntities(stripTags(html));
  }

  // 隐藏 textarea 的 HTML 与期望纯文本比对：去标签后先解码实体，再 norm。
  // UEditor 会把 ' " & < > 序列化成实体写进 textarea，不解就会假不等（E2）。
  function taHas(ta, text) {
    try {
      if (!ta) return false;
      return norm(decodeEntities(stripTags(ta.value))) === norm(text) && norm(text).length > 0;
    } catch (e) { return false; }
  }

  // raw 还原场景（--restore 原样写回）：textarea 里是 HTML，比较两侧都必须先解码实体，
  // 否则含 ' " & < > 的原文会被误判 no-sync（假失败）。
  function taHtmlMatches(taValue, html) {
    return norm(decodeEntities(stripTags(taValue))) === norm(decodeEntities(stripTags(html)));
  }

  // 等隐藏 textarea 变化（UEditor 的 sync 可能异步），超时也回调
  function waitTa(ta, before, budget, cb, wantText) {
    var t0 = Date.now();
    (function tick() {
      // 目标达成（内容已是期望值）也算成功——重复写同样内容时前后长度不变
      if (wantText !== undefined && wantText !== null && taHas(ta, wantText)) {
        cb(true, taLen(ta), true);
        return;
      }
      var now = taLen(ta);
      if (now !== before) { cb(true, now, false); return; }
      if (Date.now() - t0 >= budget) { cb(false, now, false); return; }
      setTimeout(tick, 50);
    })();
  }

  // 实例是否对应当前 iframe（跨隔间引用可能不等，故同时比对 container 包含关系）
  function edMatches(ed, doc, frameEl) {
    try {
      if (!ed) return false;
      if (ed.body && ed.body === doc.body) return true;
      var c = ed.container;
      if (c && frameEl && c.contains && c.contains(frameEl)) return true;
    } catch (e) {}
    return false;
  }

  function sUeWrite(win, ta, html, doc, frameEl) {
    try {
      var U = win && win.UE;
      if (!U) return 'no-UE';
      var insts = U.instants || {};
      var keys = [];
      for (var k in insts) keys.push(k);
      var ed = null, via = '';
      var tries = [];
      if (ta && ta.name) tries.push(String(ta.name));
      if (ta && ta.id) tries.push(String(ta.id));
      // 先看注册表里已有的实例（它们才可能连着页面的 textarea）
      for (var j = 0; j < keys.length; j++) {
        var c2 = insts[keys[j]];
        try {
          if (c2 && c2.body && edMatches(c2, doc, frameEl)) {
            ed = c2; via = 'inst:' + keys[j]; break;
          }
        } catch (e2) {}
      }
      // 再试 getEditor（只在能对上当前 iframe 时接受；否则会把内容写进孤儿实例）
      for (var i = 0; i < tries.length && !ed; i++) {
        try {
          var pre = !!(insts && insts[tries[i]]);
          var c = U.getEditor(tries[i]);
          if (c && c.body && edMatches(c, doc, frameEl)) {
            ed = c; via = 'get:' + tries[i] + (pre ? '' : '(new)');
          }
        } catch (e1) {}
      }
      if (!ed) return 'no-live(keys=' + keys.join(',') + ')';
      if (typeof ed.setContent !== 'function') return 'no-setContent';
      ed.setContent(html, false);   // 第二参数是 isAppendTo：false=整体替换
      try { ed.fireEvent('contentChange'); } catch (e3) {}
      try { ed.sync(); } catch (e4) {}
      // P4 兜底：个别实例的 textarea 绑定失效（ed.sync() 静默无效，表现为
      // 「编辑器里已写入、隐藏 textarea 不变」）。这里直接把内容写给
      // 「我们已经确认过的那个」textarea —— 也就是表单真正提交的节点。
      var taFixed = 0;
      try {
        var cur = (typeof ed.getContent === 'function') ? ed.getContent() : html;
        if (cur == null) cur = html;
        if (String(ta.value || '') !== String(cur)) { ta.value = cur; taFixed = 1; }
      } catch (e5) {}
      var edTaId = '?';
      try { edTaId = ed.textarea ? (ed.textarea.id || 'noid') : 'null'; } catch (e6) {}
      return 'ok(' + via + '|edTa:' + edTaId + (taFixed ? '|taFixed' : '') + ')';
    } catch (e) {
      return 'err:' + String(e && e.message || e).slice(0, 36);
    }
  }

  // 写入一题：唯一路径是 UEditor API（setContent + contentChange + sync）。
  // 不提供「直接改 DOM」的兜底——那样页面里看得见、但保存会回退旧值，
  // 对上游是有害的假成功。UE 拿不到就明确报失败。
  function writeOne(item, done) {
    var idx = (typeof item.target === 'number') ? item.target : -1;
    var text = item.text || '';
    if (item.raw === true && !text) text = rawText(item.html || '');
    var html = (item.raw === true) ? String(item.html || '')
             : (text ? ('<p>' + esc(text).replace(/\n/g, '</p><p>') + '</p>') : '');

    var list = frames();
    if (idx >= 0 && idx >= list.length) {
      done({ target: idx, status: 'missing', frames: list.length });
      return;
    }
    var n = (idx >= 0) ? idx : 0;

    var doc = null;
    try { doc = list[n].contentDocument; } catch (e) {}
    if (!doc) { done({ target: idx, status: 'cross-origin', frames: list.length }); return; }
    if (!doc.body) { done({ target: idx, status: 'notready', frames: list.length }); return; }

    var ta = taOfFrame(list[n]);
    if (!ta) { done({ target: idx, status: 'no-textarea', frames: list.length }); return; }

    var before = taLen(ta);
    var topWin = null;
    try { topWin = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window; } catch (e) { topWin = window; }

    var res = 'throw';
    try { res = sUeWrite(topWin, ta, html, doc, list[n]); } catch (e) { res = 'throw'; }

    // raw 写入（还原场景）：直接比对 html 字符串
    if (item.raw === true) {
      waitTa(ta, before, /^ok/.test(String(res)) ? 1500 : 200, function (changed, now, sat) {
        finish(res, taHtmlMatches(ta.value, html));
      }, null);
      return;
    }

    // 已经是期望内容（重复写同一段）→ 直接成功，不用等
    if (taHas(ta, text)) return finish(res, true);

    var claimed = /^ok/.test(String(res));
    waitTa(ta, before, claimed ? 1500 : 200, function (changed, now, satisfied) {
      finish(res, !!(changed && satisfied));
    }, text);

    function finish(res, synced) {
      var actual = norm(doc.body.innerText || doc.body.textContent || '');
      var preview = String(doc.body.innerText || '').slice(0, 40);
      done({
        target: idx,
        status: synced ? 'written' : 'no-sync',
        frames: list.length,
        count: synced ? 1 : 0,
        expectLen: norm(text).length,
        actualLen: actual.length,
        verify: (norm(text).length === actual.length) ? 'ok' : 'mismatch',
        db: synced ? 'yes' : 'no',
        ta: (ta.id || '?'),
        how: String(res),
        preview: preview
      });
    }
  }

  // 多题串行（每题都要等 textarea 同步，不能并行）
  // target<0 表示「全部答题框」：在这里展开成逐题任务（每题单独一条回执）
  function expandItems(items) {
    var list = frames();
    var out = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var t = (typeof it.target === 'number') ? it.target : -1;
      if (t >= 0) { out.push(it); continue; }
      for (var k = 0; k < list.length; k++) {
        out.push({ target: k, text: it.text });
      }
      if (list.length === 0) out.push({ target: 0, text: it.text });
    }
    return out;
  }

  function writeItems(items, cb) {
    var tasks = expandItems(items);
    var out = [];
    var i = 0;
    (function next() {
      if (i >= tasks.length) { cb(out); return; }
      var it = tasks[i++];
      writeOne(it, function (r) { r._text = it.text || (it.raw === true ? rawText(it.html || '') : ''); out.push(r); next(); });
    })();
  }

  function q(obj) {
    var parts = [];
    for (var k in obj) {
      if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
      if (obj[k] === undefined || obj[k] === null) continue;
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(obj[k])));
    }
    return parts.join('&');
  }

  function handlePayload(d) {
    var g = state.gate;
    if (!g || !d || d.error) return;
    if (!d.id || d.id === state.lastId) return;
    if (state.busy) return;          // 上一轮写入还没跑完，别叠
    state.lastId = d.id;

    var items = (Array.isArray(d.items) && d.items.length)
      ? d.items
      : [{ target: (typeof d.target === 'number' ? d.target : -1), text: d.text || '' }];

    var fcount = frames().length;

    if (d.dump === true) {
      var list0 = frames();
      for (var di = 0; di < list0.length; di++) {
        var ta0 = taOfFrame(list0[di]);
        report(q({
          type: 'dump', target: di,
          ta: ta0 ? (ta0.id || '?') : 'none',
          val: ta0 ? String(ta0.value || '') : ''
        }), g);
      }
      report(q({ type: 'dumpdone', frames: list0.length }), g);
      return;
    }

    if (d.dryRun === true) {
      var desc = [];
      for (var i = 0; i < items.length; i++) {
        var t = (typeof items[i].target === 'number') ? items[i].target : -1;
        desc.push('t' + t + ':' + ((t < 0 || t < fcount) ? 'ok' : 'oob'));
      }
      report(q({ type: 'dryrun', frames: fcount, items: items.length, detail: desc.join('|') }), g);
      badgeSet('DSH: 试运行 ' + items.length + ' 题', '#2b7');
      return;
    }

    state.busy = true;
    writeItems(items, function (results) {
      state.busy = false;
      var okCount = 0, badCount = 0;
      for (var j = 0; j < results.length; j++) {
        var r = results[j];
        if (r.status === 'written' && r.verify === 'ok') okCount++; else badCount++;
        report(q({
          type: 'written',
          target: r.target,
          status: r.status,
          frames: r.frames,
          count: r.count,
          expectLen: r.expectLen,
          actualLen: r.actualLen,
          verify: r.verify,
          db: r.db,
          ta: r.ta,
          how: r.how,
          preview: r.preview
        }), g);
      }
      if (!state.gate) return;
      if (d.save === true) {
        if (okCount === 0) report(q({ type: 'saved', ok: 0, how: 'nothing-written' }), state.gate);
        else clickSaveThenVerify(state.gate, results);
      }
      badgeSet(badCount === 0
        ? ('DSH: 写入 ' + okCount + ' 题，校验通过')
        : ('DSH: ' + okCount + ' 通过 / ' + badCount + ' 异常'),
        badCount === 0 ? '#0a7' : '#c72');
    });
  }

  // 点「暂时保存」并在保存后逐题回读 textarea，回报真正落库的题号。
  // 只认 onclick 含 saveWork 的元素；含 submit 的一律拒绝（点错即交作业）。
  function clickSaveThenVerify(g, results) {
    var el = null;
    try { el = document.querySelector('a[onclick*="saveWork"]'); } catch (e) {}
    if (!el) { try { el = document.querySelector('[onclick*="saveWork"]'); } catch (e) {} }
    if (!el) { report(q({ type: 'saved', ok: 0, how: 'no-button' }), g); return; }
    var oc = '';
    try { oc = String(el.getAttribute('onclick') || ''); } catch (e) {}
    if (/submit/i.test(oc)) { report(q({ type: 'saved', ok: 0, how: 'refused-submit' }), g); return; }
    try { el.click(); } catch (e) {
      report(q({ type: 'saved', ok: 0, how: 'click-threw' }), g); return;
    }
    // 页面自身的保存链路会 sync 一遍（能救回个别 ed.sync() 失效的题），等它跑完再回读
    setTimeout(function () {
      var landed = [], stale = [], oob = [];
      for (var i = 0; i < results.length; i++) {
        var t = results[i].target, txt = results[i]._text;
        var list = frames();
        if (t < 0 || t >= list.length) { oob.push(t); continue; }
        var ta = taOfFrame(list[t]);
        if (ta && taHas(ta, txt)) landed.push(t); else stale.push(t);
      }
      report(q({
        type: 'saved', ok: 1, how: 'clicked',
        landed: landed.join(','), stale: stale.join(','),
        oob: oob.length ? oob.join(',') : undefined
      }), g);
    }, 1200);
  }

  function poll() {
    var g = state.gate;
    if (!g) return;
    http('http://127.0.0.1:' + g.port + '/p?_=' + Date.now(), g.token, function (t) {
      if (!t || !state.gate) return;
      var d = null;
      try { d = JSON.parse(t); } catch (e) { return; }
      handlePayload(d);
    });
  }

  // ---------- 启停 ----------
  function start(g) {
    state.gate = g;
    state.gateKey = gateKey(g);
    state.lastId = 0;

    badgeSet('DSH: 桥已激活，等待任务');
    state.timer = setInterval(poll, POLL_MS);

    // 立即报 hello（frames=-1 表示答题框还没数出来），不等 iframe。
    // v1.7 这里等 waitForFrames 最多 6s 才发 hello，叠加页面自身加载慢，
    // 会错过端点的 ready-timeout，表现为「首次激活必然 notready」。
    state.helloSent = false;
    sendHello(g, -1);

    waitForFrames(function (n) {
      if (!state.gate || state.gateKey !== gateKey(g)) return;
      sendHello(g, n);
      if (n === 0) badgeSet('DSH: 未找到答题框', '#c72');
      poll();
    });
  }

  function sendHello(g, frames) {
    report(q({
      type: 'hello',
      v: VERSION,
      frames: frames,
      probe: 'r4-e2',
      hash: encodeURIComponent((location.hash || '').slice(0, 80))
    }), g);
  }

  function stop(silent) {
    var g = state.gate;
    if (state.timer) { clearInterval(state.timer); state.timer = null; }
    if (g) {
      state.gate = null;
      state.gateKey = null;
      if (!silent) report(q({ type: 'stopped', v: VERSION }), g);
    }
    badgeHide();
  }

  // 关键：哈希变了要按新 gate 重启。v1.5 的 bug 是用「定时器已存在」判重，
  // 导致 #dshfill=A → #dshfill=B 时静默沿用旧端点（表现为下游一直等不到 READY）。
  function sync() {
    var g = parseGate();
    var key = gateKey(g);
    if (!g) {
      if (state.gate) stop(false);
      return;
    }
    if (state.gate && state.gateKey === key) return;   // 同一个 gate，什么都不做
    if (state.gate) stop(false);                        // gate 变了：先停旧
    start(g);                                           // 再按新 gate 起
  }

  window.addEventListener('hashchange', sync);
  window.addEventListener('load', function () { setTimeout(sync, 300); });
  // 后台标签页可能被节流（load/DOMContentLoaded 迟迟不触发），切到前台立刻补一次
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) sync();
  });
  if (document.readyState === 'complete') setTimeout(sync, 300);
  else document.addEventListener('DOMContentLoaded', function () { setTimeout(sync, 300); });

  // 测试钩子：仅当测试显式打开开关且处于 Node 时导出纯比对函数；浏览器不受影响。
  if (typeof globalThis !== 'undefined' && globalThis.__CXFILL_TEST__ &&
      typeof module !== 'undefined' && module.exports) {
    module.exports = { norm: norm, decodeEntities: decodeEntities, stripTags: stripTags, rawText: rawText, taHas: taHas, taHtmlMatches: taHtmlMatches, waitTa: waitTa };
  }
})();
