#!/usr/bin/env python3
"""DSH 学习通填充桥 — 本地端点（按需启动，跑完即退出）

用法：
  python3 server.py --once <file> [--target N]      # 单题/单批：整个文件是一条答案
  python3 server.py --map <file>                    # 批量：每行 "<target>\\t<答案>"
  python3 server.py --serve --port 8765             # 调试常驻（无 token 校验）
  python3 server.py --script-http 8766              # 临时暴露用户脚本供油猴安装

单次任务流程：
  1. 绑空闲端口，生成随机 token，打印 GATE=<port>:<token>；
  2. 调用方把 #dshfill=<port>:<token> 拼进作业页 URL 并真实导航（新标签页 / 整页重载）；
  3. 等 hello（脚本就绪 + 读到的编辑器数量），打印 READY=1 FRAMES=<n>；
  4. 等每条写入的回执，逐条打印 WRITTEN={json}（含 verify/expectLen/actualLen）；
  5. 收满 --keep 条（默认 1）回执即退出，退出码区分成功/部分/超时。

退出码：0 全部校验通过 | 1 参数/文件/端口错误 | 2 超时（有就绪但无回执） | 3 部分失败 | 4 全部失败 | 5 未就绪（脚本没连上）
"""

import argparse
import json
import os
import secrets
import sys
import threading
import itertools
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

# ---- 共享状态 ----
LOCK = threading.Lock()
STATE = {
    "id": 0,
    "payload": {},
    "token": "",
    "events": [],       # [(kind, payload)]
    "hello": None,      # 最近一次 hello 的字段
    "written": [],      # 写入回执
    "saved": None,
    "dumps": [],
    "dumpdone": False,
}
_c = itertools.count(1)


def _emit_json(obj):
    """--json 模式下把人类可读行换成结构化 JSON 行。"""
    print(json.dumps(obj, ensure_ascii=False), flush=True)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def log_request_line(self):
        if os.environ.get("DSH_FILL_DEBUG"):
            sys.stderr.write("REQ %s %s TOK=%s\n" % (
                self.command, self.path, (self.headers.get("X-DSH-Token") or "-")[:8]))
            sys.stderr.flush()

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "X-DSH-Token, Content-Type")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "X-DSH-Token, Content-Type")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _authed(self):
        token = STATE["token"]
        if not token:
            return True
        return self.headers.get("X-DSH-Token", "") == token

    def do_GET(self):
        self.log_request_line()
        u = urlparse(self.path)
        q = parse_qs(u.query)

        if u.path == "/p":
            if not self._authed():
                self._json({"error": "unauthorized"}, 403)
                return
            client = self.headers.get("X-DSH-Client", "")
            with LOCK:
                # 只放行 5.x：5.0 之前写入不走 UE API，落库会回退旧值（D1），
                # 让它写等于给上游一个假成功。缺头的老客户端更危险（会把空串
                # 写进去），一并阻断。
                major = 0
                try:
                    major = int(str(client).split(".")[0])
                except Exception:
                    major = 0
                if major < 5:
                    self._json({"id": STATE["id"], "text": "__dsh_legacy_blocked__",
                                "target": 9999})
                    return
                body = {"id": STATE["id"]}
                body.update(STATE["payload"])
            self._json(body)
            return

        if u.path == "/set":
            if not self._authed():
                self._json({"error": "unauthorized"}, 403)
                return
            # 兼容旧单题写法：/set?text=...&target=N
            text = q.get("text", [""])[0]
            tgt = q.get("target", [None])[0]
            item = {"text": text}
            if tgt not in (None, "", "-"):
                try:
                    item["target"] = int(tgt)
                except ValueError:
                    pass
            payload = {"items": [item]}
            if q.get("dryRun", ["0"])[0] == "1":
                payload["dryRun"] = True
            if q.get("save", ["0"])[0] == "1":
                payload["save"] = True
            with LOCK:
                STATE["id"] = next(_c)
                STATE["payload"] = payload
                STATE["written"] = []      # --stay 下新任务不复用上一轮回执
                STATE["saved"] = None
            self._json({"ok": True, "id": STATE["id"]})
            return

        if u.path == "/d":
            if not self._authed():
                self._json({"error": "unauthorized"}, 403)
                return
            info = {k: v[0] for k, v in q.items()}
            info["client"] = self.headers.get("X-DSH-Client", "")
            with LOCK:
                STATE["events"].append(("done", info))
                t = info.get("type")
                if t in ("hello", "ready"):
                    STATE["hello"] = info
                elif t == "written":
                    STATE["written"].append(info)
                elif t == "saved":
                    STATE["saved"] = info
                elif t == "dump":
                    STATE["dumps"].append(info)
                elif t == "dumpdone":
                    STATE["dumpdone"] = True
            self._json({"ok": True})
            return

        if u.path == "/events":
            if not self._authed():
                self._json({"error": "unauthorized"}, 403)
                return
            with LOCK:
                self._json({"events": STATE["events"], "hello": STATE["hello"],
                            "written": STATE["written"]})
            return

        if u.path == "/health":
            if not self._authed():
                self._json({"error": "unauthorized"}, 403)
                return
            with LOCK:
                self._json({"hello": STATE["hello"] is not None,
                            "written": len(STATE["written"]),
                            "events": len(STATE["events"])})
            return

        self._json({"ok": False}, 404)

    def do_POST(self):
        """批量投递：POST /set  body = {"items":[{target,text}], "dryRun":bool, "save":bool}"""
        self.log_request_line()
        u = urlparse(self.path)
        if u.path != "/set":
            self._json({"ok": False}, 404)
            return
        if not self._authed():
            self._json({"error": "unauthorized"}, 403)
            return
        try:
            n = int(self.headers.get("Content-Length") or 0)
            payload = json.loads(self.rfile.read(n).decode() or "{}")
        except Exception as e:
            self._json({"error": "bad json: %s" % e}, 400)
            return
        with LOCK:
            STATE["id"] = next(_c)
            STATE["payload"] = payload
            # 与 GET 分支一致：新任务必须清掉上一轮回执，否则 /events 会把旧
            # WRITTEN/SAVED 原样回放（主循环按 seen 去重时表现为「旧回执又出现」）。
            STATE["written"] = []
            STATE["saved"] = None
            STATE["dumps"] = []
            STATE["dumpdone"] = False
        self._json({"ok": True, "id": STATE["id"]})


def pick_port(preferred=0):
    return ThreadingHTTPServer(("127.0.0.1", preferred), Handler)


# ---------- 答案文件解析 ----------

def parse_map(path):
    """每行 "<target>\\t<答案>"；# 开头为注释；答案里的字面 \\n 转成换行。"""
    items = []
    with open(path, encoding="utf-8") as f:
        for lineno, raw in enumerate(f, 1):
            line = raw.rstrip("\n")
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            if "\t" not in line:
                raise SystemExit("第 %d 行缺少 TAB 分隔（格式：<target>\\t<答案>）" % lineno)
            head, text = line.split("\t", 1)
            head = head.strip()
            # 题号必须是显式非负整数。以前非数字会静默变成 -1，而 -1 表示「全部答题框」，
            # 结果是同一段答案覆盖所有题、回执还全绿——静默毁数据，所以这里直接报错。
            if not head.isdigit():
                raise SystemExit(
                    "第 %d 行题号不是非负整数：%r（格式：<题号>\\t<答案>，题号从 0 起）"
                    % (lineno, head))
            items.append({"target": int(head), "text": text.replace("\\n", "\n")})
    if not items:
        raise SystemExit("map 文件里没有有效条目")
    return items


def summarize(results, json_mode):
    """把逐条回执归类，返回 (ok, partial, failed) 计数。"""
    ok = partial = failed = 0
    for r in results:
        st = r.get("status")
        vf = r.get("verify")
        if st == "written" and vf == "ok":
            ok += 1
        elif st == "written" and vf != "ok":
            partial += 1
        else:
            failed += 1
    return ok, partial, failed


def mode_dump(timeout, save, json_mode, ready_timeout):
    """维护用：导出每题隐藏 textarea 的原文（不写入）。
    用法：python3 server.py --dump --timeout 120  然后照常激活页面。"""
    httpd = pick_port(0)
    port = httpd.server_address[1]
    token = secrets.token_urlsafe(9)
    with LOCK:
        STATE["id"] = next(_c)
        STATE["payload"] = {"dump": True}
        STATE["written"] = []
        STATE["saved"] = None
        STATE["dumps"] = []
        STATE["dumpdone"] = False
        STATE["hello"] = None
    print(f"GATE={port}:{token}", flush=True)
    print("TASK=dump", flush=True)
    deadline = time.time() + timeout
    ready_deadline = time.time() + ready_timeout
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    announced = False
    try:
        while time.time() < deadline:
            time.sleep(0.2)
            with LOCK:
                h = STATE["hello"]
                done = STATE.get("dumpdone")
                rows = list(STATE["dumps"])
            if h and not announced:
                announced = True
                print(f"READY=1 FRAMES={h.get('frames','?')} VERSION={h.get('v','?')} PROBE={h.get('probe','-')}", flush=True)
            if done:
                for r in rows:
                    if json_mode:
                        _emit_json({"event": "dump", **r})
                    else:
                        print("DUMP=" + json.dumps({"target": r.get("target"),
                                                    "ta": r.get("ta"),
                                                    "val": r.get("val", "")}, ensure_ascii=False), flush=True)
                print("DUMPDONE=%d" % len(rows), flush=True)
                return 0
            if not h and not announced and time.time() > ready_deadline:
                print("DIAG=no-hello-yet 继续等到总超时", flush=True)
                announced = "noted-only"
    finally:
        httpd.shutdown()
    print("DUMPDONE=0", flush=True)
    return 5


def mode_once(items, timeout, settle, keep, dry_run, save, json_mode, ready_timeout, stay=False,
              expect_frames=None):
    httpd = pick_port(0)
    port = httpd.server_address[1]
    token = secrets.token_urlsafe(9)

    payload = {"items": items}
    # 兼容字段：旧版脚本（<=1.5）只认 text/target，缺了它们会把 text 读成空串、
    # target 读成 -1，从而把页面上所有答题框清空。这里填第一条，让旧版退化成
    # 「只写第一条」这种无害行为，而不是破坏性清空。
    if not dry_run:
        payload["text"] = items[0].get("text", "")
        payload["target"] = items[0].get("target", -1)
    if dry_run:
        payload["dryRun"] = True
    if save:
        payload["save"] = True

    with LOCK:
        STATE["token"] = token
        STATE["payload"] = payload
        STATE["id"] = next(_c)
        task_id = STATE["id"]

    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    gate = f"{port}:{token}"
    if json_mode:
        _emit_json({"event": "gate", "port": port, "token": token, "gate": gate,
                    "taskId": task_id, "items": len(items), "dryRun": bool(dry_run),
                    "save": bool(save)})
    else:
        print(f"GATE={gate}", flush=True)
        print(f"TASK={task_id}", flush=True)
        print(f"ITEMS={len(items)}", flush=True)
        print(f"TARGETS={','.join(str(i.get('target', -1)) for i in items)}", flush=True)
        if dry_run:
            print("DRYRUN=1", flush=True)

    deadline = time.time() + timeout
    ready_deadline = time.time() + ready_timeout
    hello = None
    results = []
    seen = set()
    announced_ready = False
    announced_notready = False
    announced_frames = False
    aborted = False
    current_task_id = task_id
    stay_ids = set()          # --stay 模式下，哪些 task id 已收齐回执
    all_results = []          # --stay 模式累计历史回执

    while time.time() < deadline:
        time.sleep(0.2)
        with LOCK:
            h = STATE["hello"]
            wr = list(STATE["written"])
            sv = STATE["saved"]

        # --- 就绪判定 ---
        if h and not announced_ready:
            hello = h
            announced_ready = True
            ver = h.get("v", "?")
            nframes = h.get("frames", "?")
            if json_mode:
                _emit_json({"event": "ready", "frames": nframes, "version": ver})
            else:
                print(f"READY=1 FRAMES={nframes} VERSION={ver} PROBE={h.get('probe','-')}", flush=True)

                _major = 0
                try:
                    _major = int(str(ver).split(".")[0])
                except Exception:
                    _major = 0
                if _major < 5:
                    print(f"WARN=检测到旧版脚本 v{ver}（当前应装 5.6，且主版本 <5 已被阻断写入）：请到油猴管理面板只保留 5.6。", flush=True)
                elif str(ver) != "5.6":
                    print(f"NOTE=脚本版本 v{ver}（期望 5.6）；若使用 --save 可能拿不到 SAVED 回执", flush=True)
                if str(nframes) == "0":
                    print("DIAG=frames0 页面未读到答题框：URL 不是作业作答页，或页面尚未加载完", flush=True)
                if expect_frames is not None and str(nframes) not in ("-1", "?"):
                    try:
                        if int(nframes) != expect_frames:
                            print(f"DIAG=frames-mismatch 期望 {expect_frames} 个答题框，实际 {nframes} 个；"
                                  "题序会整体偏移，已中止（不投递任务）", flush=True)
                            aborted = True
                            break
                    except ValueError:
                        pass
                elif str(nframes) == "-1":
                    print("NOTE=frames=-1 脚本已就绪，答题框仍在初始化（稍后会补报真实帧数）", flush=True)
        # 脚本补报真实帧数（首次 hello 发的 -1）
        elif h and announced_ready and not announced_frames:
            nf2 = h.get("frames", "-1")
            if str(nf2) not in ("-1", "?"):
                announced_frames = True
                if json_mode:
                    _emit_json({"event": "frames", "frames": nf2})
                else:
                    print(f"FRAMES_RESOLVED={nf2}", flush=True)
                    if str(nf2) == "0":
                        print("DIAG=frames0 页面未读到答题框：URL 不是作业作答页，或页面尚未加载完", flush=True)
                    if expect_frames is not None:
                        try:
                            if int(nf2) != expect_frames:
                                print(f"DIAG=frames-mismatch 期望 {expect_frames} 个答题框，实际 {nf2} 个；"
                                      "题序会整体偏移，已中止（不投递任务）", flush=True)
                                aborted = True
                                break
                        except ValueError:
                            pass

        # 等到就绪超时还没 hello：不再硬退，改为继续等到总 --timeout。
        # 学习通作业页脚本极多（80+ 个 <script>），document-idle 本来就晚，
        # 8s 硬退会把「马上就到」的 hello 变成发给一个已死端点的请求，
        # 表现出来就是「首次激活必然 notready、重起一次又立刻成功」。
        if not h and not announced_notready and time.time() > ready_deadline:
            announced_notready = True
            if json_mode:
                _emit_json({"event": "diag", "reason": "no-hello-yet",
                            "hints": ["脚本未安装", "URL 未带 #dshfill 哈希",
                                      "哈希变更未触发真实导航（需新标签页或整页重载）",
                                      "页面不是 mooc2/work/*"],
                            "note": "继续等待至总超时 %ss" % timeout})
            else:
                print("DIAG=no-hello-yet 暂未收到脚本就绪回报，继续等待（可能原因：", flush=True)
                print("  - 用户脚本未安装或版本过旧", flush=True)
                print("  - 页面 URL 没带 #dshfill=<port>:<token>", flush=True)
                print("  - 换哈希时没有真实导航（需新标签页或整页重载）", flush=True)
                print("  - 页面不是学习通作业作答页 / 页面仍在加载）", flush=True)
                print("  …等待至总超时 %ss" % timeout, flush=True)

        # --- 写入回执 ---
        for r in wr:
            key = (r.get("target"), r.get("actualLen"), r.get("expectLen"), r.get("verify"), r.get("db"))
            if key in seen:
                continue
            seen.add(key)
            results.append(r)
            if json_mode:
                _emit_json({"event": "written", **r})
            else:
                print("WRITTEN=" + json.dumps(r, ensure_ascii=False), flush=True)

        if sv and not any(x.get("type") == "saved" for x in results):
            results.append(sv)
            if json_mode:
                _emit_json({"event": "saved", **sv})
            else:
                print("SAVED=" + json.dumps(sv, ensure_ascii=False), flush=True)

        save_pending = bool(save) and not any(x.get("type") == "saved" for x in results)
        if len([r for r in results if r.get("status")]) >= keep and not save_pending:
            if settle > 0:
                time.sleep(settle)
            if not stay:
                break
            # --stay：本轮收齐但不退出，清空本轮计数等 /set 追加下一个任务。
            # 累计结果进 all_results，退出时一起汇总。
            all_results.extend(results)
            stay_ids.add(current_task_id)
            results = []
            seen = set()
            if not json_mode:
                print(f"STAY=waiting 已收齐 task {current_task_id}，等待 /set 追加…", flush=True)
            while time.time() < deadline:
                time.sleep(0.2)
                with LOCK:
                    nid = STATE["id"]
                if nid != current_task_id:
                    current_task_id = nid
                    if not json_mode:
                        print(f"STAY=next task {nid}", flush=True)
                    break
            continue

    httpd.shutdown()

    all_results.extend(results)
    writes = [r for r in all_results if r.get("status")]
    ok, partial, failed = summarize(writes, json_mode)

    saved_ev = None
    for _x in all_results:
        if _x.get("type") == "saved":
            saved_ev = _x
            break
    if save and saved_ev is None:
        print("DIAG=save-noack 请求了 --save 但没收到 SAVED 回执（脚本版本过旧或点击失败）", flush=True)
        status, code = "save-missing", 3
    elif save and str(saved_ev.get("ok")) != "1":
        # 没有保存入口（打回重做页）或点击被拒：内容只在页面内存里，绝不能报成功
        print("DIAG=save-failed 保存未成功 how=%s（内容未落库，别关页面）" % saved_ev.get("how"), flush=True)
        status, code = "save-failed", 3
    elif save and str(saved_ev.get("stale") or "").strip():
        # 已保存，但保存后仍有题是旧值（页面自身 sync 也没救回来）
        print("DIAG=partial-saved 已点保存，但 target %s 仍是旧值" % saved_ev.get("stale"), flush=True)
        status, code = "partial", 3
    elif aborted:
        status, code = "aborted", 3
    elif not announced_ready:
        # 全程没收到脚本 hello：脚本没连上（未装/版本不符/URL 没带哈希/没真导航）
        status, code = "notready", 5
    elif not writes:
        status, code = "timeout", 2
    elif ok == len(writes) and partial == 0:
        status, code = "ok", 0
    elif ok > 0 or partial > 0:
        status, code = "partial", 3
    else:
        status, code = "failed", 4

    if json_mode:
        _emit_json({"event": "result", "status": status, "ok": ok,
                    "partial": partial, "failed": failed})
    else:
        print(f"SUMMARY=ok:{ok} partial:{partial} failed:{failed}", flush=True)
        print(f"RESULT={status}", flush=True)
    return code


def mode_serve(port):
    httpd = pick_port(port)
    print(f"SERVING=127.0.0.1:{httpd.server_address[1]}", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


def mode_script_http(port):
    here = os.path.dirname(os.path.abspath(__file__))

    class S(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *a):
            pass

        def do_GET(self):
            name = self.path.split("?")[0].lstrip("/") or "cxfill.user.js"
            fp = os.path.join(here, name)
            if not os.path.isfile(fp):
                self.send_response(404)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            data = open(fp, "rb").read()
            self.send_response(200)
            ct = "application/javascript" if fp.endswith(".js") else "text/plain"
            self.send_header("Content-Type", ct + "; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    httpd = ThreadingHTTPServer(("127.0.0.1", port), S)
    print(f"SCRIPT_URL=http://127.0.0.1:{httpd.server_address[1]}/cxfill.user.js", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


def main():
    ap = argparse.ArgumentParser()
    src = ap.add_mutually_exclusive_group()
    src.add_argument("--once", metavar="FILE", help="整个文件作为一条答案")
    src.add_argument("--map", metavar="FILE", help="批量：每行 <target>\\t<答案>（# 开头为注释，答案内 \\n 表示换行）")
    ap.add_argument("--target", type=int, default=None,
                    help="--once 必填：答题框序号（0 起）；-1=全部答题框（慎用，会覆盖每一题）")
    ap.add_argument("--dry-run", action="store_true", help="只回报编辑器数量与目标是否越界，不写入")
    ap.add_argument("--dump", action="store_true", help="维护用：导出每题隐藏 textarea 的原文（JSON 行），不写入")
    ap.add_argument("--restore", metavar="FILE", help="维护用：把导出的 JSON 原样写回（raw HTML，不转义）")
    ap.add_argument("--expect-frames", type=int, default=None, metavar="N",
                    help="写入前校验：页面答题框个数必须等于 N，否则不投递任务直接失败（防题序偏移）")
    ap.add_argument("--save", action="store_true", help="写入成功后点「暂时保存」（永不点提交）")
    ap.add_argument("--json", action="store_true", help="结构化 JSON 事件（每行一个）")
    ap.add_argument("--timeout", type=float, default=25.0, help="总等待秒数")
    ap.add_argument("--ready-timeout", type=float, default=8.0, help="等脚本 hello 的秒数；到点只打印 DIAG=no-hello-yet 并继续等到总 timeout")
    ap.add_argument("--settle", type=float, default=0.0, help="收齐回执后再等几秒")
    ap.add_argument("--keep", type=int, default=1, help="收多少条回执后退出（批量多题时设大或配合 --stay）")
    ap.add_argument("--stay", action="store_true", help="收齐回执后不退出，直到 --timeout（支持同端点重投）")
    ap.add_argument("--serve", action="store_true", help="调试常驻模式")
    ap.add_argument("--port", type=int, default=8765, help="--serve 的端口")
    ap.add_argument("--script-http", type=int, metavar="PORT", help="临时以 http 暴露用户脚本供油猴安装")
    args = ap.parse_args()

    if args.serve:
        return mode_serve(args.port)
    if args.script_http:
        return mode_script_http(args.script_http)

    if args.dump:
        return mode_dump(args.timeout, args.save, args.json, args.ready_timeout)
    if args.restore:
        with open(args.restore, encoding="utf-8") as f:
            dump_rows = json.load(f)
        items = [{"target": int(r["target"]), "raw": True, "html": r.get("val", "")}
                 for r in dump_rows]
        keep = len(items)
        return mode_once(items, args.timeout, args.settle, keep, False,
                         args.save, args.json, args.ready_timeout, args.stay,
                         args.expect_frames)

    if args.once:
        if args.target is None:
            raise SystemExit("--once 必须显式给 --target N（0 起；写全部题用 --target -1，会覆盖每一题）")
        with open(args.once, encoding="utf-8") as f:
            text = f.read()
        items = [{"target": args.target, "text": text}]
    elif args.map:
        items = parse_map(args.map)
    else:
        ap.print_help()
        return 1

    keep = len(items) if args.keep <= 1 and len(items) > 1 else args.keep
    return mode_once(items, args.timeout, args.settle, keep, args.dry_run,
                     args.save, args.json, args.ready_timeout, args.stay,
                     args.expect_frames)


if __name__ == "__main__":
    sys.exit(main())
