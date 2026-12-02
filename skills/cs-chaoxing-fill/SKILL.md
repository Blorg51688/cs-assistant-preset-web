---
name: cs-chaoxing-fill
description: 把答案写进学习通网页版答题框（UEditor）并落库：起本地端点拿 GATE、带哈希新标签页激活油猴脚本、按题号写入、读回执判读 db、点「暂时保存」、停端点刷新验证。当需要在浏览器里无人值守填写学习通作业时使用。按需激活、跑完即停，空闲零请求零定时器。
---

# 学习通答题框填充（无人值守，按需激活）

## 先读：环境前提（任一不满足就不要开始）

| 前提 | 检查方式 | 不满足的后果 |
|---|---|---|
| 油猴管理器是 **Tampermonkey** | 扩展列表 | **Greasemonkey 4 不可用**：Xray 沙箱挡住 UEditor 调用，写入必然失败 |
| 已登录的现有浏览器会话 | 页面能打开作业 | 无头实例无法登录，本技能不适用 |
| 当前标签页是**作业作答页**（URL 含 `mooc2/work/`） | `browser_snapshot` 的 URL 字段 | 起端点也永远等不到 `READY` |
| 页面顶栏有**「暂时保存」** | 快照里能看到该链接 | 已提交/打回重做的作业只有「提交」，**无法验证落库** |
| **绝不点「提交」**（唯一例外：用户当次明确授权） | — | 提交不可撤销，会直接交作业；授权提交的验收标准见「关键约束」 |
| 填充期间该标签页**保持打开、别关掉** | — | 关页即断；后台通常也能写（脚本 1s 轮询 ≈ 后台节流底线），只是别在填充中途关页 |

## 它为什么存在

学习通的答题框是 UEditor：真正的编辑区在 `about:blank` iframe 里，浏览器工具（`browser_type` / `browser_evaluate`）进不去。

更要紧的一点：**点「暂时保存」时，页面提交的是隐藏的 `textarea#answer<qid>.value`，不是编辑器里的内容。** 只把文字塞进编辑器 DOM，页面上看得见，但保存的是 textarea 里的旧值——这就是历史上的 D1 缺陷。所以必须由页面内的用户脚本调 UEditor API（`setContent` → `contentChange` → `sync`）把 textarea 同步过来。

脚本**默认不启动**：只有 URL 带 `#dshfill=<port>:<token>` 时才轮询本地端点，移除哈希即停。

## 组成

| 文件 | 作用 |
|---|---|
| `assets/cxfill.user.js` | 油猴脚本 **v5.6**（Tampermonkey），装一次长期有效 |
| `assets/server.py` | 本地端点，**按需启动、跑完退出**，不常驻 |

## 一次性安装（人工步骤，agent 不要自己点扩展 UI）

**先检查**：油猴管理面板里若已有「DSH 学习通填充桥」**v5.6**，跳过本节。版本不符才需要升级。

需要安装/升级时：

```bash
cd <SKILL_DIR>/assets
python3 server.py --script-http 8766      # 前台起临时静态服务；端口被占就换一个
                                          # （8766 只用于装脚本；调试用的 --serve 默认 8765，两者无关）
```

请**人工**在浏览器打开 `http://127.0.0.1:8766/cxfill.user.js`，在油猴弹窗点「安装」，装完关掉临时服务。

- 同一个 URL 只打开一次，连续打开会弹两个安装窗。
- 升级必须 `@name` + `@namespace` 与旧版完全一致，否则油猴视为新脚本，旧版会留在库里继续跑。
- 装完确认：面板里「DSH 学习通填充桥」只有**一条**、版本 **5.6**；有多条就把旧的删掉。
- 扩展的安装弹窗、管理面板**只能人工操作**；agent 发现未安装就停下来请用户处理，不要自己去点。

## 每次填写的流程

### 步骤 0 · 确认在作业页并记下 URL

`browser_snapshot`，确认：

- URL 含 `mooc2/work/`；
- 快照里能看到答题框与「暂时保存」。

**数答题框个数用 textarea，不要用 iframe 数**（iframe 可能混进工具栏/弹层）：

```
browser_evaluate action=count selector=textarea[id^="answer"]
```

得到的数字就是后面 `--expect-frames` 要填的值。`.edui-editor iframe` 的数量通常与它相同，
但页面上多一个编辑器（工具栏、弹层、被隐藏的题）时就会偏多，数错会让题序整体偏移。

把**当前标签页的 URL** 记下来（后面加哈希要用它），并**数清答题框个数**（后面要和 `FRAMES=` 硬比对）。若当前不在作业页，先导航过去再重新确认。

> **双页事实**：你接下来会用 `browser_open_tab` 开一个**新的激活页**。写入只发生在新页里；
> 用户自己原来那个标签页不会同步变化。所以「新页上看得见」不等于「用户那边有」，
> 只有保存成功 + 刷新后仍在，才算数。

### 步骤 1 · 写前记录原答案（必须做）

**写入是整体替换**，会覆盖答题框里已有的草稿。先 `browser_snapshot` 逐题记下现有内容（哪怕是空的），原因有二：

1. 覆盖用户真实草稿不可逆，至少要知道覆盖了什么；
2. 后面验证落库时，「回退成旧答案」只有知道旧答案才判得出来。

### 步骤 2 · 准备答案文件（先定模式，两种格式不能混用）

- **单题** → `--once`，文件是**纯文本答案本身**：

```bash
RUN=<本作业运行目录的绝对路径>   # 每份作业唯一，避免并发互相覆盖
cat > "$RUN/dsh-fill-answer.txt" <<'EOF'
示例答案（必须替换成本次任务的真实答案）
EOF
```

- **多题** → `--map`，每行 `<题号>\t<答案>`，题号从 **0** 起：

```bash
cat > "$RUN/dsh-fill-map.txt" <<'EOF'
0	第一题的答案
1	第二题的答案\n第二行
2	第三题的答案
EOF
```

规则（v5.1 起会**报错退出**，不再静默处理）：

- 题号必须是**非负整数**；写成 `Q1`、`题号`、`-1` 或留空，端点直接报「第 N 行题号不是非负整数」并退出（以前会静默变成 `-1`＝全部答题框，把同一段答案覆盖每一题）。
- 行首是 `#` 的行是注释；答案文本在 **TAB 之后**，所以 `0\t# 结论` 是合法的（答案是「# 结论」）。
- `\n` **只在 `--map` 模式**转成真实换行；`--once` 的文件内容原样写入，不转换。
- `--once` 必须显式给 `--target N`；写全部题用 `--target -1`（会覆盖每一题，慎用）。
- **`--map` 必须按页面题号升序书写**：端点按文件行序**依次写、不排序**，乱序会让实际写入顺序跟着乱（实测写成 `0,1,6,5,4,3,2`）。先用 `browser_snapshot` 数好题序，再把各行按题号升序排好。

**题号换算**：`browser_snapshot` 里从上往下第 k 个答题框 = `--target` / map 题号 **k−1**。页面题序与教材原题号无关，不要用教材编号推算。

### 步骤 3 · 起端点（后台运行）

```bash
# 单题
python3 <SKILL_DIR>/assets/server.py --once "$RUN/dsh-fill-answer.txt" --target 0 --timeout 90

# 多题
python3 <SKILL_DIR>/assets/server.py --map "$RUN/dsh-fill-map.txt" --timeout 120

# 可选自检：只探测不写入
python3 <SKILL_DIR>/assets/server.py --map "$RUN/dsh-fill-map.txt" --dry-run --timeout 30
```

**起端点用持久 terminal 会话，不要用 bash 后台**：不少 agent 的 `bash` 没有 job 控制器
（`run_in_background` 会报 `no job controller serves this agent`），端点根本起不来。

```
terminal_open type=shell            → 会话 A
terminal_send A "python3 <SKILL_DIR>/assets/server.py --map … --timeout 120"
terminal_read A                     → 读 GATE / READY / WRITTEN
```

- **端点独占一个会话**：它在前台跑时 shell 不在提示符，往同一会话发命令会被当成 server 的 stdin 吞掉（只回显不执行）。
  `curl` / `/set` / `python3` 这类命令**另开一个会话**发。
- 停进程用 `terminal_signal SIGINT`，不要往会话里打字面 `C-c`（`submit:false` 只写字符不回车）。
- 收尾记得 `terminal_close`，别留悬挂会话。

**必须带 `--expect-frames <步骤 0 数到的答题框个数>`**（防题序偏移）：

```bash
python3 <SKILL_DIR>/assets/server.py --map "$RUN/dsh-fill-map.txt" --timeout 120 --expect-frames 3
```

`--expect-frames` 比对的是**页面答题框总数**，**不是 map 的行数**：
某题没有答案时 map 少一行是正常的（只写已有题），`--expect-frames` 仍要填页面上的总题数。

答题框个数对不上时，端点打印 `DIAG=frames-mismatch` 并**中止、不投递任务**（`RESULT=aborted`，exit 3），
不会写坏任何题。为什么要这道闸：页面上多出一个 `.edui-editor iframe`（工具栏/弹层）会让题序整体偏移，
而 `verify` 只比长度，**写错题也全绿**——只能靠帧数硬比对拦住。

另外看 `READY` 行里的 `VERSION=`：必须是 **5.6**，不是就停下请用户重装，不要继续写。

输出逐行读：

```
GATE=<port>:<token>
TASK=<id>
ITEMS=<n>
TARGETS=0,1,2
READY=1 FRAMES=3 VERSION=5.6      ← 脚本连上了，读到 3 个答题框
NOTE=frames=-1 …                  ← 可能先报一次 -1（答题框还没数出来），随后
FRAMES_RESOLVED=3
WRITTEN={"type":"written","target":"0","status":"written","verify":"ok","db":"yes",
         "how":"ok(inst:ueditorInstant0|edTa:answer215470743)","client":"5.6",...}
SAVED={"type":"saved","ok":1,"how":"clicked","landed":"0,1,2","stale":"","client":"5.6"}
SUMMARY=ok:3 partial:0 failed:0
RESULT=ok
```

### 步骤 4 · 激活脚本（必须新标签页，保持它开着）

`browser_open_tab` 打开 `<步骤 0 的 URL>#dshfill=<port>:<token>`，再 `browser_follow_tab` 切过去，等 `READY`。

- **不要**在原标签页改哈希：同 URL 不同哈希常常只切标签页不真导航。
- 真实导航会**重载页面**，未保存的草稿会丢——先做完步骤 1。
- 导航后让这个标签页保持打开、别关，直到收到 `WRITTEN`（后台通常也能写；不要中途关页）。

### 步骤 5 · 读回执判读（只认回执，不看截图）

端点自己打印 `WRITTEN` 行；也可查：

```bash
curl -s "http://127.0.0.1:<port>/events" -H "X-DSH-Token: <token>"
```

**判读顺序**：先看 `status`，再看 `db`。

- `status=written` + `db=yes` → 写进去了且 textarea 已同步，**这只是「可以保存」，还不是「已落库」**；
- `status=no-sync` → 内容可能已进编辑器但没同步，**保存会回退旧值，不要保存**，看 `how` 找原因；
- 其它 `status` 见下表，逐题记账。

### 步骤 6 · 保存（只允许「暂时保存」）

**首选：起端点时加 `--save`，让脚本点。** 只要有题写入成功就会点（不再因为个别题失败就整份放弃）；
点完等页面自己跑完保存，脚本再**逐题回读 textarea**，告诉你哪些题真的落库了。

`SAVED` 判读：

| `SAVED` | 含义 | 下一步 |
|---|---|---|
| `ok=1 how=clicked` + `stale=` 为空 | 已保存，且所有题都落库 | 去做步骤 7 验证 |
| `ok=1 how=clicked` + `stale=3,5` | 已保存，但 3、5 题仍是旧值 | 这 2 题没存上；其余已存。对这 2 题用 `--stay` 重投，或人工处理 |
| `ok=0 how=no-button` | 页面上**没有**「暂时保存」按钮 | **停手**：已提交/打回重做的作业，存不下来。不要关标签页，报告给用户 |
| `ok=0 how=refused-submit` | 匹配到的元素是「提交」，脚本拒绝了 | 同上，人工确认页面状态 |
| `ok=0 how=click-threw` | 点击时抛错（页面状态异常） | 人工确认页面后重试 |
| `ok=0 how=nothing-written` | 一题都没写进去，没去点保存 | 先修失败题 |

> **`--save` 时端点的最终结论**：`RESULT=ok` 才代表保存成功。
> 若出现 `DIAG=save-failed`（`RESULT=save-failed`，exit 3）或 `DIAG=save-noack`，说明**没存上**，按上表处理，别当成功。
> `NOTE=脚本版本 vX（期望 5.6）` 是版本提示，出现它说明装的不是 5.6。

**手工点只在 `--save` 不可用时才考虑**，且必须同时满足：快照里存在文本恰为「暂时保存」的链接，**且**不存在文本为「提交」的按钮。两个条件缺一就不要点——点错一次就是交作业，不可撤销。

### 步骤 7 · 验证真的落库（必做）

> **成功的唯一判据**：`SAVED how=clicked` **且 `stale=` 为空** **且** 本步骤刷新后内容仍在。
> 只看 `db=yes` 不算成功——它只说明 textarea 同步了，没点成保存就永远是易失的。

刷新后内容还在**不能**直接当成功——可能是脚本又写了一遍（刷新后 `lastId` 归零）。正确做法：

1. **停掉端点进程**（脚本再也取不到内容）；
2. 新标签页打开**不带哈希**的作业页 URL（或整页重载）；
3. 用 `browser_evaluate getText selector=textarea[id^="answer"]` 读回（一次只返回第一个，多题逐题换选择器或对比首题）；
4. 与写入内容一致 → 落库成功。

**读法很关键，两种读法结论相反**：

| 场景 | 读到的是 | 能不能判落库 |
|---|---|---|
| 在**同一个**激活页读 textarea | UEditor 的**初始渲染值**（= 页面加载时的旧值） | **不能**，即使 `db=yes` 也读到旧内容 |
| **重载/新开页**后读 textarea | 服务端返回的值（= 真正落库的内容） | **能**，这才是步骤 7 要的读法 |

所以「不要用 DOM 判断同步」指的是**同页**；落库验证必须**换一个刚加载的页面**再读。
另外 `--dump` 也能读原文，但它要端点活着，所以顺序是：**先 `--dump` 备份 → 再停端点 → 再重载核对**。

> **已提交（用户授权）的作业不走本节读回**：提交后再点「修改答案」重开，答题区在 `about:blank` 的 UEditor iframe 里，`browser_evaluate` 会报 `Invalid frame IDs`、`browser_get_text` 只拿得到题干，**提交后不可读回**答案。提交前以逐题 `db=yes` 为准，提交后只以平台「提交成功」页为准。

| 你看到 | 含义 |
|---|---|
| 是写入的**新内容** | 落库成功（正常情况） |
| 回退成**上一轮的旧答案** | 未落库。回执 `db` 应为 `no`，看 `how=` 找原因 |
| 回退成**空** | 原本就没有旧答案，保存了空 |

### 追加/重投个别题（必须在收尾之前做）

`--map` 写完发现某题要重投时，可以复用同一个端点——**前提是一开始就用 `--stay` 起的端点**（否则它已退出）。
所以如果要留重投的余地，起端点时就加 `--stay`：

```bash
# 起端点时加 --stay：收齐后继续等追加（到总 --timeout 才退出，留足时间）
python3 <SKILL_DIR>/assets/server.py --map "$RUN/dsh-fill-map.txt" --timeout 300 --stay

# 追加一批（同端点、同 token、同一页面）
curl -s -X POST "http://127.0.0.1:<port>/set" \
  -H "X-DSH-Token: <token>" -H "X-DSH-Client: 5.6" \
  -H "Content-Type: application/json" \
  -d '{"items":[{"target":0,"text":"重投的第一题"}]}'
```

`X-DSH-Client` 头**必带**（值 `5.6`）；缺了或主版本 < 5 会被端点当成旧版，收到空任务。

输出顺序：`STAY=waiting` → `STAY=next task <id>` → 新的 `WRITTEN`。每轮新任务自动清空上一轮回执。

### 步骤 8 · 收尾（只在步骤 7 通过后执行）

- **只在步骤 7 通过后才关标签页**。若 `SAVED how=no-button`（没有保存入口），内容只活在那个页面的内存里，
  关掉即灭——保留标签页，把情况报给用户。
- 把哈希页**整页重载**到不带 `#dshfill` 的 URL（`browser_open_tab` 开新页或 `browser_reload`）。
  只改哈希常常不真导航，残留的 `#dshfill` 会在下次刷新时让脚本**重放**旧任务（端点若还活着，会把旧答案再写一遍）。
  收尾后确认地址栏里没有 `dshfill`。
- 端点收到够数回执后**自动退出**；`--stay` 模式会一直等到总 `--timeout` 到期才退出（想提前停就 kill 掉进程）。
- 删除本次的临时答案文件。

## 参数表

| 参数 | 说明 |
|---|---|
| `--once FILE` | 单题：文件内容是**答案本身**（纯文本） |
| `--map FILE` | 多题：每行 `<题号>\t<答案>`，题号 0 起 |
| `--target N` | 仅 `--once`，**必填**；答题框序号 0 起。`-1`＝全部答题框（覆盖每一题，慎用） |
| `--dry-run` | 只回报答题框数量与题号是否越界，不写入（可选的自检） |
| `--expect-frames N` | **建议总是带**：答题框个数必须等于 N，否则中止不写入（防题序偏移） |
| `--save` | 有题写入成功就点「暂时保存」，保存后逐题回读回报 `landed`/`stale`（**永不点提交**） |
| `--json` | 每行一个 JSON 事件，便于直接进报告 |
| `--timeout S` | 总等待秒数，默认 **25**；真实作业建议 90–120 |
| `--ready-timeout S` | 默认 8；**到点不退出**，只打印 `DIAG=no-hello-yet` 并继续等到总 `--timeout` |
| `--keep N` | 收多少条回执后退出，默认 1；`--map` 多题时自动提升为题目数 |
| `--settle S` | 收齐回执后再等几秒（默认 0） |
| `--stay` | 收齐后继续等 `/set` 追加；**仍在总 `--timeout` 到期时退出**，要长等就加大 `--timeout` |
| `--serve` / `--port` | 调试用常驻模式与端口（默认 8765），日常不用 |
| `--script-http PORT` | 临时以 http 暴露用户脚本，供油猴安装 |
| `--dump` | **维护用**：导出每题隐藏 textarea 的原文（`DUMP={...}` 行），不写入 |
| `--restore FILE` | **维护用**：把 `--dump` 导出的 JSON 原样写回（raw HTML，不转义）。注意：还原后 `verify` 可能显示 `mismatch`（原文含 `&gt;` 等实体，读回时被解码导致字符数不同），以 `db=yes` 且再 `--dump` 逐字节比对一致为准 |

**`--target -1` 表示「全部答题框」**：会逐题写入并逐题回执。慎用——配 `--once` 等于把同一段答案写进每一题。

## 回执字段

| 字段 | 含义 |
|---|---|
| `status` | 见下表；只有 `written` 可能算成功 |
| `db` | **能否落库**：`yes` = 隐藏 textarea 已同步成新内容；`no` = 未同步，保存会回退旧值 |
| `how` | 实际走的路径，如 `ok(inst:ueditorInstant0)`；失败时是原因：`no-UE`（页面没有 UE）、`no-live(keys=…)`（没有对得上当前 iframe 的实例）、`no-setContent`、`err:…`、`throw` |
| `verify` | `ok` 编辑区文本长度与期望一致；`mismatch` 不一致 |
| `expectLen` / `actualLen` | 期望 / 实际字符数（已去空白） |
| `ta` | 目标隐藏 textarea 的 id |
| `frames` | 页面上读到的答题框总数 |
| `count` | 本题写入的帧数（成功 1，失败 0） |
| `preview` | 编辑区实际内容前 40 字 |
| `target` | 本题题号 |

`RESULT` 也可能是 `aborted`（帧数不符，未写入）/ `save-failed` / `save-missing`（写入成功但保存没成）。

`status` 取值与归类（非 `written` 一律计入 `failed`）：

| status | 含义 | 处理 |
|---|---|---|
| `written` | 写入并同步成功 | 配合 `db=yes` 才算成功 |
| `no-sync` | 写进编辑器但 textarea 没同步（或拿不到可用实例） | **不要保存**；看 `how`；重试仍失败记失败 |
| `no-textarea` | 找不到对应的隐藏 textarea | 页面结构变了或题号错，记失败 |
| `missing` | 题号越界 | 核对题序后重投 |
| `notready` | 编辑器还没就绪 | 等页面加载完重试 |
| `cross-origin` | 读不到 iframe | 页面不是作答页，重试一次仍失败记失败 |

## 退出码

| 码 | 含义 |
|---|---|
| `0` | 全部写入且校验通过 |
| `1` | 端点自身启动/参数错误（文件不存在、端口被占等），原因在 stderr |
| `2` | 超时：脚本连上了但没收到足够回执 |
| `3` | 部分失败（有成功也有失败）；或前置校验不过（`RESULT=aborted`）；或保存未成功（`RESULT=save-failed` / `save-missing`） |
| `4` | 全部失败 |
| `5` | 未就绪：全程没收到脚本 hello（没装/版本不对/URL 没带哈希/没真导航） |

## 关键约束

- **只能用于已登录的现有浏览器会话**，不能用无头实例。
- **页面必须是作业作答页**（`mooc2/work/`），脚本 `@match` 限定在此。
- **写入是整体替换**（`setContent(html, false)`；第二参数是 `isAppendTo`，必须 false）。写前先记录原答案。
- **题号只按 DOM 顺序**：快照里第 k 个答题框 = 题号 k−1。教材题号、页面小标题都不能用来推算。
- **落库读的是隐藏 textarea，不是编辑器内容**。v5.6 由脚本调 UEditor API 同步；拿不到可用实例就明确报 `no-sync`，**没有 DOM 兜底**（DOM 写入只会造成「看得见存不住」的假成功）。
- **绝不点「提交」**，只允许「暂时保存」。
  **唯一例外：用户当次明确授权提交时。** 典型场景：打回重做页只有「提交」没有「暂时保存」，
  不提交就无法落库。此时可以填、可以按用户指令提交，但必须：
  ① 有用户**当次**的明确授权（不是默认行为）；
  ② 提交前把「将提交哪些题、哪些题未落库（`db=no` / `stale=`）」写进报告；
  ③ 提交后的验收只能是「逐题 `db=yes` + 平台提交成功页」，**缺提交前的内容级复核**，报告里要注明。
- **无「暂时保存」的页面不能验证落库**：已提交后打回重做的作业顶栏只有「提交」。
- **可多页并行**：一页一个端点、一个随机 token（`server.py` 的 `pick_port(0)` + 随机 token），彼此不冲突；但**临时文件必须各自唯一**（用步骤 2 的 `$RUN`），固定 `/tmp` 名会让并发作业互相覆盖。
- **提交后不可读回**：提交（用户授权场景）后再「修改答案」重开，答题区在 `about:blank` 的 UEditor iframe 里，`browser_evaluate` 报 `Invalid frame IDs`、`browser_get_text` 只拿得到题干。提交前以逐题 `db=yes` 为准，提交后只以平台「提交成功」页为准，不要尝试读回 textarea 核对。
- **旧版脚本已被端点阻断**（主版本 < 5 或没有 `X-DSH-Client` 头 → 只收到 `target=9999` 的空任务，写不进任何内容）；仍建议在油猴里删掉旧版。
- **写入只发生在 agent 新开的激活页**：用户原来那个标签页不会跟着变；别拿「新页上看得见」当成「用户那边有」。
- **残留哈希会重放**：收尾务必整页重载到无哈希 URL，并确认地址栏没有 `dshfill`。
- **`db=yes` 只代表「可以保存」**：成功判据是 `SAVED how=clicked` + 步骤 7 刷新后内容仍在。
- **token 是唯一鉴权**：端点只绑 `127.0.0.1`，但本机任何进程都能访问；`/p`、`/set`、`/d`、`/events`、`/health` 全部校验 token；token 会出现在标签页 URL 里，每次任务自动生成、用完即失效。

## 排错

| 现象 | 原因 | 处理 |
|---|---|---|
| `DIAG=no-hello-yet` 后仍等到 `READY` | **正常**，学习通作业页脚本极多、加载慢 | 无需处理，等它连上 |
| 全程无 `READY`，`RESULT=notready`（exit 5） | 脚本没连上 | 确认装的是 5.6、URL 带哈希、用新标签页打开的、页面是作答页 |
| `WARN=检测到旧版脚本` | 油猴里跑的是**主版本 <5** 的脚本，写入已被端点阻断 | 到管理面板删掉旧版，只留 v5.6 |
| `READY=1 FRAMES=0` | 页面不是作答页或还没加载完 | 确认 URL 与页面；等加载完重试 |
| `status=no-sync`，`how=no-live(...)` | 找不到对得上当前 iframe 的 UE 实例 | 刷新页面重试；仍失败记失败，**不要保存** |
| `status=no-sync`，`how=err:…` | 调 UEditor API 报错 | 把 `how` 原文带回排查 |
| `status=no-textarea` | 找不到隐藏 textarea | 核对题号；确认页面是作答页 |
| `status=missing` | 题号越界 | 用快照重新数题序 |
| 保存后刷新回到旧答案 | `db=no` 却仍保存了 | 保存前必须检查 `db=yes` |
| 页面顶栏只有「提交」没有「暂时保存」 | 已提交过、打回重做态 | 该页**无法在提交前验证落库**；默认不填、换未提交的作业。**用户当次明确授权提交**时按「关键约束」的唯一例外处理 |
| `SAVED ok=0 how=no-button` | 页面上没有「暂时保存」入口 | **不要关标签页**；内容存不下来，报告给用户 |
| ~~`SAVED ok=0 how=skipped-partial`~~ | **v5.3 起不再出现**（改为有成功就保存，用 `stale` 报告未落库的题） | — |
| `RESULT=save-failed` / `DIAG=save-failed` | 点了保存但没成功（无按钮/被拒） | 内容未落库；**保留标签页**并报告给用户 |
| `RESULT=save-missing` / `DIAG=save-noack` | 请求了 `--save` 但脚本没回应（版本过旧） | 确认装的是 5.6；结果按未保存处理 |
| `ITEMS`/`TARGETS` 与预期题数不符 | map 少写/多写题号，或 `--once` 漏 `--target` | 端点已会报错退出；核对文件 |
| `FRAMES` 与快照题数不一致 | 页面多出 `.edui-editor iframe`（工具栏/弹层） | 题序会整体偏移，**不要写**；重新数题序或换页面 |
| 截图看不出变化 | `browser_screenshot` 会返回缓存图 | 改用 `WRITTEN` 的 `preview` / `verify` |
| 未点保存就关页面 | 未落库 | 用 `--save` 或手工点「暂时保存」 |

## 与下游的约定

- 技能名固定 `cs-chaoxing-fill`，改名需先通知下游。
- 单题调用形态：`--once <file> --target N` → `GATE` → 带哈希新标签页导航 → 等 `READY` / `WRITTEN`。
- 成功判据：`status=written` **且** `db=yes`；保存后按「步骤 7」验证。
- 本技能版本 **v5.6**；旧版差异对调用方无影响（端点已阻断主版本 < 5 的客户端）。
- **维护工具**：`--dump` / `--restore` 只用于「测试前备份、测试后原样还原」答题框内容；日常填写不要用。
