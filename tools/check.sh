#!/usr/bin/env bash
# cs 预设组一键验收。退出码非 0 即不可交付。
set -euo pipefail
cd "$(dirname "$0")/.."

LINE=""
if [ "$#" -gt 0 ]; then
  if [ "$#" -ne 2 ] || [ "$1" != "--line" ]; then
    echo "usage: bash tools/check.sh [--line hw|res|ob|dev]" >&2
    exit 2
  fi
  case "$2" in
    hw|res|ob|dev) LINE="$2" ;;
    *) echo "usage: bash tools/check.sh [--line hw|res|ob|dev]" >&2; exit 2 ;;
  esac
fi
export CHECK_SCOPE="${LINE:-full}"
want() { [ "$1" = core ] || [ -z "$LINE" ] || [ "$LINE" = "$1" ]; }
TMP_ROOT="$(mktemp -d /tmp/cs-check.XXXXXX)"
trap 'rm -rf "$TMP_ROOT"' EXIT

JS_YAML="$(node -e "try{process.stdout.write(require.resolve('js-yaml'))}catch(e){process.stdout.write('/home/blorg/.npm-global/lib/node_modules/@deepseek-ai/dsh/node_modules/js-yaml')}")"

if want core; then
echo "== 1) yaml 语法 =="
node -e "const y=require('$JS_YAML');y.load(require('fs').readFileSync('cordis.patch.yml','utf8').replace(/!!js [^\n]+/g,'null'));console.log('yaml ok')"

echo "== 1b) !!js 求值（真跑表达式；YAML 步把 !!js 换成 null、dump-config 只打印不求值，都抓不到写错的表达式）=="
node tools/check-js-exprs.mjs cordis.patch.yml

echo "== 1c) 回执 schema 重复键（JS 同名键静默覆盖，靠人读看不出）=="
node tools/check-schema-dupkeys.mjs || exit 1
DUPFIX="$(mktemp)"
printf "export const X = {\n  'T': {\n    fields: {\n      a: { type: 'id' },\n      a: { type: 'text' },\n    },\n  },\n};\n" > "$DUPFIX"
DUPEC=0; DUPOUT="$(node tools/check-schema-dupkeys.mjs "$DUPFIX" 2>&1)" || DUPEC=$?
if [ "$DUPEC" -ne 1 ] || ! printf '%s' "$DUPOUT" | grep -q "重复键"; then
  echo "  负例未被抓（退出码=$DUPEC，需为 1 且输出含「重复键」）：$DUPOUT"
  rm -f "$DUPFIX"; exit 1
else
  echo "  负例可被抓（退出码=1 且点名重复键）"
fi
rm -f "$DUPFIX"

echo "== 2) tool-filter 单测 =="
node filters/tool-filter.test.mjs

echo "== 3) session-tools-audit 单测 =="
node tools/session-tools-audit.test.mjs

echo "== 4) dump-config =="
if dsh --profile web --dump-config >"$TMP_ROOT/dsh-dc-check.txt" 2>&1; then echo "dump exit=0"; else echo "dump FAIL"; tail -8 "$TMP_ROOT/dsh-dc-check.txt"; exit 1; fi

echo "== 5) 技能 frontmatter name == 目录名 =="
python3 - <<'PY'
import os, re, sys
bad = 0; n = 0
for root in ('skills', 'dev-skills'):
    if not os.path.isdir(root):
        continue
    for d in sorted(os.listdir(root)):
        p = os.path.join(root, d, 'SKILL.md')
        if not os.path.isfile(p):
            continue
        n += 1
        parts = open(p, encoding='utf-8').read().split('---')
        name = None
        for line in (parts[1].splitlines() if len(parts) >= 2 else []):
            m = re.match(r'\s*name:\s*(\S+)', line)
            if m:
                name = m.group(1); break
        if name != d:
            print(f"  MISMATCH {root}/{d}: name={name}"); bad += 1
print(f"  skills checked={n} mismatches={bad}")
sys.exit(1 if bad else 0)
PY

echo "== 5b) cs-lessons 编号唯一性 =="
LESSONS_TMP="$TMP_ROOT/lessons"
cp -a skills/cs-lessons "$LESSONS_TMP"
LMAX=$(node tools/check-lesson-ids.mjs | sed -n 's/.*最大 L\([0-9]*\).*/\1/p')
L1=$((LMAX + 1)); L2=$((LMAX + 2))
AP1=$(node tools/lesson-append.mjs --line 开发线 --title '检查脚本临时副本夹具一' --body '临时副本断言全局发号' --root "$TMP_ROOT" --lessons-dir "$LESSONS_TMP" --no-backup)
AP2=$(node tools/lesson-append.mjs --line 开发线 --title '检查脚本临时副本夹具二' --body '临时副本断言全局发号' --root "$TMP_ROOT" --lessons-dir "$LESSONS_TMP" --no-backup)
if printf '%s\n%s\n' "$AP1" "$AP2" | grep -q "分配 L$L1" && printf '%s\n%s\n' "$AP1" "$AP2" | grep -q "分配 L$L2"; then
  echo "  带锁追加 → 全局发号 L$L1/L$L2"
else
  echo "  带锁追加发号不符 (FAIL)"; exit 1
fi
if node tools/check-lesson-ids.mjs --root "$TMP_ROOT" --lessons-dir "$LESSONS_TMP" >/dev/null 2>&1; then
  echo "  索引↔分片标题 1-1 → PASS"
else
  echo "  索引↔分片标题不一致 (FAIL)"; exit 1
fi
# 负例：根档与分片撞号 → exit 1
cp -a "$LESSONS_TMP" "$TMP_ROOT/lessons-dup"
printf '\n### L%s 重复编号负例\n\n同一 L 号不得在根档与分片并存。\n' "$L1" >> "$TMP_ROOT/lessons-dup/SKILL.md"
if node tools/check-lesson-ids.mjs --root "$TMP_ROOT" --lessons-dir "$TMP_ROOT/lessons-dup" >/dev/null 2>&1; then
  echo "  根档+分片撞 L 未被抓 (FAIL)"; exit 1
else
  echo "  根档+分片撞 L → FAIL(预期)"
fi
# 负例：索引幽灵条目 → exit 1
cp -a "$LESSONS_TMP" "$TMP_ROOT/lessons-ghost"
python3 - "$TMP_ROOT/lessons-ghost/SKILL.md" <<'PY'
import sys
p = sys.argv[1]
t = open(p, encoding="utf-8").read()
b = "<!-- LESSON-INDEX:END -->"
assert b in t
open(p, "w", encoding="utf-8").write(t.replace(b, "L999 | 幽灵条目 | entries/开发线.md\n" + b, 1))
PY
if node tools/check-lesson-ids.mjs --root "$TMP_ROOT" --lessons-dir "$TMP_ROOT/lessons-ghost" >/dev/null 2>&1; then
  echo "  索引幽灵条目未被抓 (FAIL)"; exit 1
else
  echo "  索引幽灵条目 → FAIL(预期)"
fi
node tools/check-lesson-ids.mjs || exit 1

echo "== 5d) 更新发布包静态断言与发布排除集 =="
node tools/check-release-sync.mjs || exit 1

fi
if want hw; then
echo "== 5c) 附件取件技能行为断言（三分支/落点/不越界）=="
node tools/check-attach-skill.mjs skills/cs-hw-attach-fetch/SKILL.md || exit 1
# 负例：删掉「未授权」分支必须被判缺（否则断言是空的）
ATNEG="$(mktemp)"
sed 's/未授权/XXX/g' skills/cs-hw-attach-fetch/SKILL.md > "$ATNEG"
if node tools/check-attach-skill.mjs "$ATNEG" --expect-fail >/dev/null 2>&1; then
  echo "  缺「未授权」分支 → 判缺(预期)"
else
  echo "  负例未触发(FAIL)：断言没在检查三分支"; rm -f "$ATNEG"; exit 1
fi
rm -f "$ATNEG"

fi
if want core; then
echo "== 6) preset 结构 lint =="
node tools/preset-lint.mjs

fi
if want res; then
echo "== 7) product-lint 自测（镜一致 + fixtures） =="
cmp -s tools/product-lint.mjs skills/cs-review-check/check.mjs && echo "  mirror ok" || { echo "  mirror DIFF（tools 与 skill 脚本不一致）"; exit 1; }
# 规则 29「同节图表重复」降级 INFO（2026-11-23）：机械判不了图与表是否同一内容，实测 5 课 31 条、抽核 4 条全误报。
# 断言：INFO 不进 WARN 总数、不影响 PASS；图宽>1200 仍 WARN。
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/info-rule29 2>&1 | grep -qE "WARN 0 \| INFO 1"; then echo "  规则29 降级 INFO → WARN 0 / INFO 1（不计入 PASS）"; else echo "  规则29 INFO 降级失效 (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/info-rule29 >/dev/null 2>&1; then echo "  含 INFO 的成品仍判 PASS"; else echo "  INFO 被当成失败 (FAIL)"; exit 1; fi
# 规则 42（2026-11-23 审计 P1）：00 承诺的标注记号必须在正文出现。两条夹具都不动别的规则，
# 只差「正文有没有用那个记号」——bad 必须报 42、good 必须不报。
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/promised-marker-bad 2>&1 | grep -q '承诺了 1 个正文标注记号'; then echo "  规则42 抓到「00 承诺的记号正文零命中」"; else echo "  规则42 漏报 (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/promised-marker-good 2>&1 | grep -q '承诺了'; then echo "  规则42 误报（正文已用该记号） (FAIL)"; exit 1; else echo "  规则42 正文用了记号 → 不报"; fi
# 规则 45（跨块引用可核性，三档）：45a 标题对不上 WARN ／ 45b 裸引用且节号不存在 WARN ／ 45c 裸引用节号存在 INFO。
# 分层是因为：00 块导航表里 `B4 4.1` 这类结构性引用节号本来就对，一律 WARN 会算成假警报（现存样本＝模拟测试课 3 条，节号全对）。
X45B=$( { node skills/cs-review-check/check.mjs tools/fixtures/product-lint/xref-bad 2>&1 || true; } )
if printf '%s' "$X45B" | grep -q '跨块引用 1 处对不上'; then echo "  规则45 标题对不上 → WARN(预期)"; else echo "  规则45 未抓到标题对不上 (FAIL)"; exit 1; fi
if printf '%s' "$X45B" | grep -q '跨块引用 1 处节号不存在'; then echo "  规则45 裸引用且节号不存在 → WARN(预期)"; else echo "  规则45 未抓到节号不存在 (FAIL)"; exit 1; fi
if printf '%s' "$X45B" | grep -q '只写节号没带标题'; then echo "  规则45 裸引用节号存在 → INFO(预期)"; else echo "  规则45 未给出带标题提示 (FAIL)"; exit 1; fi
X45G=$( { node skills/cs-review-check/check.mjs tools/fixtures/product-lint/xref-good 2>&1 || true; } )
if printf '%s' "$X45G" | grep -q '跨块引用'; then echo "  规则45 误报（引用全对） (FAIL)"; echo "$X45G" | grep 跨块; exit 1; else echo "  规则45 引用全对 → 不报"; fi

# --index 给了但路径不存在 → 必须 exit 2 并明说「规则 42 未运行」，不许抛 ENOENT 栈、
# 也不许静默跳过（静默跳过时输出与「跑了且干净」一样，模型会干脆去掉 --index 重跑＝回到恒不触发）。
BIDX=0
node skills/cs-review-check/check.mjs tools/fixtures/product-lint/promised-marker-bad/01-基础.md --index=/nonexistent/00-x.md >/dev/null 2>&1 || BIDX=$?
if [ "$BIDX" -eq 2 ]; then echo "  --index 路径不存在 → exit 2(规则42 未运行)"; else echo "  --index 缺路径未按 exit 2 退出（实得 $BIDX） (FAIL)"; exit 1; fi
BMSG=$( { node skills/cs-review-check/check.mjs tools/fixtures/product-lint/promised-marker-bad/01-基础.md --index=/nonexistent/00-x.md 2>&1 || true; } )
if printf '%s' "$BMSG" | grep -q '规则 42 未运行'; then echo "  --index 缺路径提示含「规则 42 未运行」"; else echo "  --index 缺路径提示缺失 (FAIL)"; echo "$BMSG"; exit 1; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad.md >/dev/null 2>&1; then echo "  bad fixture 未被抓 (FAIL)"; exit 1; else echo "  bad fixture → FAIL(预期)"; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good.md >/dev/null 2>&1; then echo "  good fixture → PASS"; else echo "  good fixture 误报 (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-jian.md >/dev/null 2>&1; then echo "  good-jian fixture → PASS(简答不误判)"; else echo "  good-jian 简答误报 (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-fill.md >/dev/null 2>&1; then echo "  bad-fill fixture 未被抓 (FAIL)"; exit 1; else echo "  bad-fill fixture → FAIL(预期)"; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-solve.md 2>&1 | grep -q "WARN×[1-9]"; then echo "  bad-solve fixture → WARN(预期)"; else echo "  bad-solve 未报 WARN (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-q.md >/dev/null 2>&1; then echo "  bad-q fixture 未被抓 (FAIL)"; exit 1; else echo "  bad-q fixture → FAIL(预期, 题无步骤)"; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-noans.md >/dev/null 2>&1; then echo "  bad-noans 未被抓 (FAIL)"; exit 1; else echo "  bad-noans fixture → FAIL(预期, 题无答案)"; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-examlevel.md 2>&1 || true) | grep -q "例题内部用了标题"; then echo "  bad-examlevel → FAIL(预期, 例题与小节同级)"; else echo "  bad-examlevel 未报同级小节 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-examlevel-bold.md 2>&1 || true) | grep -q "例题内部用了标题"; then echo "  bad-examlevel-bold → FAIL(预期, 加粗题头下的同级小节)"; else echo "  bad-examlevel-bold 逃逸 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-examdup.md 2>&1 || true) | grep -q "例题与正文重叠"; then echo "  bad-examdup → WARN(预期, 同题被展开两次)"; else echo "  bad-examdup 未报重叠 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-scaffold.md 2>&1 || true) | grep -qE '^\s+\? \[S25\].*写作提示标签'; then echo "  bad-scaffold → SUSPECT [S25](预期, 成品展示写作清单)"; else echo "  bad-scaffold 未报标签 (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-scaffold.md >/dev/null 2>&1; then :; else echo "  bad-scaffold 嫌疑被当阻断 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-gluedheading.md 2>&1 || true) | grep -q "紧贴上一段"; then echo "  bad-gluedheading → WARN(预期, 标题紧贴上段)"; else echo "  bad-gluedheading 未报 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-glued-legal.md 2>&1 || true) | grep -q "紧贴上一段"; then echo "  good-glued-legal 误报(例题标题后紧跟标签行) (FAIL)"; exit 1; else echo "  good-glued-legal → 无误报(例题内豁免)"; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-glued-bold.md 2>&1 || true) | grep -q "紧贴上一段"; then echo "  good-glued-bold 误报(加粗例题内合法紧贴) (FAIL)"; exit 1; else echo "  good-glued-bold → 无误报(加粗例题豁免)"; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-missingfig.md 2>&1 || true) | grep -q "图片不存在"; then echo "  bad-missingfig → HARD(预期, 图引用不存在)"; else echo "  bad-missingfig 未报 (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-fig >/dev/null 2>&1; then echo "  good-fig → PASS(图引用存在)"; else echo "  good-fig 误报 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-fig29/bad-fullpage.md 2>&1 || true) | grep -q "又贴了图"; then echo "  bad-fullpage → INFO(预期, 同节图表重复已降级)"; else echo "  bad-fullpage 未报图表重复 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-fig29/good-cropped.md 2>&1 || true) | grep -q "同一内容两条路"; then echo "  good-cropped 误报图选材 (FAIL)"; exit 1; else echo "  good-cropped → 无误报(已裁图)"; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-fig29/good-exam-subsection.md 2>&1 || true) | grep -q "同一内容两条路"; then echo "  good-exam-subsection 误报(例题题干图+答题步骤表) (FAIL)"; exit 1; else echo "  good-exam-subsection → 无误报(图表分属 #### 子节)"; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-fig39/bad-star.md 2>&1 || true) | grep -q "裸"; then echo "  bad-star → WARN(预期, 裸* 当强调)"; else echo "  bad-star 未报 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-fig39/good-star.md 2>&1 || true) | grep -q "裸"; then echo "  good-star 误报 (FAIL)"; exit 1; else echo "  good-star → 无误报(数学/中文强调)"; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-fig40/09-badidx.md 2>&1 || true) | grep -q "登记失真"; then echo "  bad-index-claim → WARN(预期, INDEX 登记失真)"; else echo "  bad-index-claim 未报 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-fig40b/10-goodidx.md 2>&1 || true) | grep -q "登记失真"; then echo "  good-index-claim 误报 (FAIL)"; exit 1; else echo "  good-index-claim → 无误报"; fi
if node --check tools/ppt-crop.mjs >/dev/null 2>&1; then echo "  ppt-crop 语法 ok"; else echo "  ppt-crop 语法错误 (FAIL)"; exit 1; fi
if node --check tools/pdf-figure.mjs >/dev/null 2>&1; then echo "  pdf-figure 语法 ok"; else echo "  pdf-figure 语法错误 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-title/03-bad-title.md 2>&1 || true) | grep -q "大标题写"; then echo "  bad-title → WARN(预期, 标题章号≠文件序号)"; else echo "  bad-title 未报 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-title/03-good.md 2>&1 || true) | grep -q "大标题写"; then echo "  03-good 误报标题章号 (FAIL)"; exit 1; else echo "  03-good → 无误报"; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-alert.md 2>&1 || true) | grep -q "原样显示"; then echo "  bad-alert → WARN(预期, [!warning] 语法)"; else echo "  bad-alert 未报 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-alert.md 2>&1 || true) | grep -q "提示块 4 个"; then echo "  bad-alert → WARN(预期, 提示块 >3)"; else echo "  bad-alert 未报数量 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-formularef.md 2>&1 || true) | grep -q "悬空引用"; then echo "  bad-formularef → WARN(预期)"; else echo "  bad-formularef 未报 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-alert.md 2>&1 || true) | grep -qE "原样显示|提示块|悬空引用"; then echo "  good-alert 误报 (FAIL)"; exit 1; else echo "  good-alert → 无误报(提示块/公式编号)"; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-stepnum.md 2>&1 || true) | grep -q "重复出现"; then echo "  bad-stepnum → WARN(预期, 步骤号重复)"; else echo "  bad-stepnum 未报 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-figcount/bad-figcount.md 2>&1 || true) | grep -q "超额按考点权重砍"; then echo "  bad-figcount → WARN(预期, 图>8)"; else echo "  bad-figcount 未报 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-figcount/06-good-figcount.md 2>&1 || true) | grep -q "超额按考点权重砍"; then echo "  06-good-figcount 误报 (FAIL)"; exit 1; else echo "  06-good-figcount → 无误报"; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-index/06-bad-index.md 2>&1 || true) | grep -q "没列进 INDEX"; then echo "  bad-index → WARN(预期, INDEX 漏列)"; else echo "  bad-index 未报 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-index/06-bad-index.md 2>&1 || true) | grep -q "列了不存在的文件"; then echo "  bad-index → WARN(预期, INDEX 有幽灵条目)"; else echo "  bad-index 未报幽灵 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-index-badrow/09-badrow.md 2>&1 || true) | grep -q "拼串"; then echo "  bad-index-row → WARN(预期, INDEX 拼串错列)"; else echo "  bad-index-row 未报 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-index-goodrow/10-goodrow.md 2>&1 || true) | grep -q "拼串"; then echo "  good-index-row 误报 (FAIL)"; exit 1; else echo "  good-index-row → 无误报(转义 | 不算拼串)"; fi
# 2026-12-09：40 登记失真形态补「待登记」（计算机系统结构Ⅱ 实测 p69/p72 两行假缺口）
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-index-stale/11-stale.md 2>&1 || true) | grep -q "登记失真"; then echo "  dir-index-stale → 登记失真(预期)"; else echo "  dir-index-stale 未报 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-stepfig.md 2>&1 || true) | grep -q "没有挨着「第 n 步」"; then echo "  bad-stepfig → WARN(预期, 步骤图堆题尾)"; else echo "  bad-stepfig 未报 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-stepfig.md 2>&1 || true) | grep -q "没有挨着「第 n 步」"; then echo "  good-stepfig 误报 (FAIL)"; exit 1; else echo "  good-stepfig → 无误报"; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-filefig.md 2>&1 || true) | grep -q "文件级 .## 图."; then echo "  bad-filefig → WARN(预期, 篇末图节)"; else echo "  bad-filefig 未报 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-noFigSection.md 2>&1 || true) | grep -q "文件级"; then echo "  good-noFigSection 误报 (FAIL)"; exit 1; else echo "  good-noFigSection → 无误报"; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-examstemfig.md 2>&1 || true) | grep -q "题干里有 2 张图"; then echo "  bad-examstemfig → WARN(预期, 题干多图)"; else echo "  bad-examstemfig 未报 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-examstemfig.md 2>&1 || true) | grep -q "题干里有"; then echo "  good-examstemfig 误报 (FAIL)"; exit 1; else echo "  good-examstemfig → 无误报"; fi
if node tools/stepfig-audit.mjs tools/fixtures/stepfig/product tools/fixtures/stepfig/parts --meta tools/fixtures/stepfig/_meta >/dev/null 2>&1; then echo "  stepfig 漏贴未被抓 (FAIL)"; exit 1; else echo "  stepfig 漏贴 → exit1(预期)"; fi
if node tools/stepfig-audit.mjs tools/fixtures/stepfig/good/product tools/fixtures/stepfig/good/parts --meta tools/fixtures/stepfig/good/meta >/dev/null 2>&1; then echo "  stepfig 合法拒收 → PASS(预期)"; else echo "  stepfig 合法拒收被误判 (FAIL)"; exit 1; fi
# stepfig 三类拒收 / 页段写法 / 裸「表」负样本 / 双派单（2026-11-22 审计 P1-2、P2-4、P2-5）
if node tools/stepfig-audit.mjs tools/fixtures/stepfig/no-biao/product tools/fixtures/stepfig/no-biao/parts --meta tools/fixtures/stepfig/no-biao/meta >/dev/null 2>&1; then echo "  stepfig no-biao 被裸「表」吞掉 (FAIL)"; exit 1; else echo "  stepfig no-biao(表示≠表) → exit1(预期)"; fi
for c in rej-text rej-unclear rej-tree rej-range; do
  if node tools/stepfig-audit.mjs tools/fixtures/stepfig/$c/product tools/fixtures/stepfig/$c/parts --meta tools/fixtures/stepfig/$c/meta >/dev/null 2>&1; then echo "  stepfig $c → 合法拒收认了(预期)"; else echo "  stepfig $c 未认合法拒收 (FAIL)"; exit 1; fi
done
# 2026-12-19 操作系统原理实测：页段 p24-p32 的段中页不认（只认端点）＋ 拒收理由写在入选图「未入选」节不认。
for c in rej-range-mid rej-inselect; do
  if node tools/stepfig-audit.mjs tools/fixtures/stepfig/$c/product tools/fixtures/stepfig/$c/parts --meta tools/fixtures/stepfig/$c/meta >/dev/null 2>&1; then echo "  stepfig $c → 合法拒收认了(预期)"; else echo "  stepfig $c 未认合法拒收 (FAIL)"; exit 1; fi
done
if node tools/stepfig-audit.mjs tools/fixtures/stepfig/dual-covered/product tools/fixtures/stepfig/dual-covered/parts --meta tools/fixtures/stepfig/dual-covered/meta --json 2>/dev/null | grep -q '"card": "\.\./parts/R2/UNIT-1.md"'; then echo "  stepfig dual-covered → 只报未覆盖的那张卡(预期)"; else echo "  stepfig dual-covered 漏报/误报 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-tablenoblank.md 2>&1 || true) | grep -q "表格前没有空行"; then echo "  bad-tablenoblank → WARN(预期)"; else echo "  bad-tablenoblank 未报 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-colcount.md 2>&1 || true) | grep -q "列数不一致"; then echo "  bad-colcount → 报出"; else echo "  bad-colcount 未报 (FAIL)"; exit 1; fi
# 列数不一致 2026-11-26 升 HARD：这行渲染必坏，机械精确；此前 WARN → 人导术语表带着未转义 | 交付
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-colcount.md >/dev/null 2>&1; then echo "  列数不一致未判 HARD (FAIL)"; exit 1; else echo "  列数不一致 → HARD(预期)"; fi
# 正样本：单元格里写 `\|` 转义过的竖线必须放行（否则升 HARD 后所有含竖线公式的表都被打死）
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-colcount-escaped.md >/dev/null 2>&1; then echo "  转义竖线表格 → 放行(exit0)"; else echo "  转义竖线被误判 HARD (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-pct.md >/dev/null 2>&1; then echo "  bad-pct 未报 (FAIL)"; exit 1; else echo "  bad-pct → 报错但不崩(预期)"; fi
# 规则 41：00 与成品目录的 .md 链接一一对应（2026-11-23 收工评估：lint 从不核 .md 链接）
OL=tools/fixtures/product-lint/00-links
if node skills/cs-review-check/check.mjs $OL/good >/dev/null 2>&1; then echo "  00-links good → PASS(预期)"; else echo "  00-links good 误判 (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs $OL/dangling >/dev/null 2>&1; then echo "  00 悬空 md 链接未被抓 (FAIL)"; exit 1; else echo "  00 悬空 md 链接 → HARD(预期)"; fi
if (node skills/cs-review-check/check.mjs $OL/orphan 2>&1 || true) | grep -q "没被 00 链到"; then echo "  00 孤文件 → 报出(预期)"; else echo "  00 孤文件未报 (FAIL)"; exit 1; fi
# 孤文件 2026-11-24 演练后升 HARD：WARN 档在收口闸门（只认 HARD）面前等于放行
if node skills/cs-review-check/check.mjs $OL/orphan >/dev/null 2>&1; then echo "  00 孤文件未判 HARD (FAIL)"; exit 1; else echo "  00 孤文件 → HARD(预期)"; fi
# 占位自述（SUSPECT，2026-12-18 同步 L229）：成品自称「占位初稿 · 收口时合并各块正文」＝自己承认没写完。
# 字串型命中只报嫌疑、不计退出码；断言改查嫌疑标记，不再拿 exit 1 当「抓到」。
PH=tools/fixtures/product-lint/bad-placeholder.md
if (node skills/cs-review-check/check.mjs $PH 2>&1 || true) | grep -qE '^\s+\?.*占位初稿'; then echo "  占位自述 → SUSPECT(预期)"; else echo "  占位自述未被抓 (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs $PH >/dev/null 2>&1; then echo "  SUSPECT 不计退出码(预期)"; else echo "  SUSPECT 被当成退出码失败 (FAIL)"; exit 1; fi
# 引用课件步骤号不算重复（规则 37 的误报源：`课件图1-4 第 2 步` 是引文）
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-stepnum-cite.md 2>&1 || true) | grep -q "重复出现"; then echo "  引用课件步骤号被误报 (FAIL)"; exit 1; else echo "  引用课件步骤号 → 不报(预期)"; fi
# 2026-12-09 口径收紧回归：46 表格行不再豁免（考点清单「条目｜依据」114 行页码曾在表格里全放行）；
# bad-trace-table 表格页码要抓到，good 三件（含术语表节号列）不得误报。
TT=$( { node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-trace-table 2>&1 || true; } )
if printf '%s' "$TT" | grep -q "来源/页码痕迹"; then echo "  bad-trace-table（表格行页码）→ SUSPECT(预期)"; else echo "  bad-trace-table 未抓到 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-bankfull.md 2>&1 || true) | grep -q "写作提示标签"; then echo "  good-bankfull 误报写作标签 (FAIL)"; exit 1; else echo "  good-bankfull → 无标签误报"; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-bankfull.md 2>&1 || true) | grep -q "例题与正文重叠"; then echo "  good-bankfull 误报同题重叠 (FAIL)"; exit 1; else echo "  good-bankfull → 无重叠误报"; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-bankbare.md >/dev/null 2>&1; then echo "  bad-bankbare 未被抓 (FAIL)"; exit 1; else echo "  bad-bankbare → FAIL(预期, 题库有题面无全解)"; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-bankfull.md >/dev/null 2>&1; then echo "  good-bankfull → PASS(题库全解)"; else echo "  good-bankfull 误报 (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-bankfull-q1.md >/dev/null 2>&1; then echo "  good-bankfull-q1 → PASS(题头 Q1/例题：标题 不算缺全解)"; else echo "  good-bankfull-q1 误报 (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-bankfull-bareq.md >/dev/null 2>&1; then echo "  good-bankfull-bareq → PASS(裸 ### Q1 题头认全解)"; else echo "  good-bankfull-bareq 误报 (FAIL)"; exit 1; fi
# 用 $() 接输出再 grep：`cmd | grep -q` 在 pipefail 下会因上游 exit 1 连锁失败（同 42 段的做法）
CJ=$( { node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-chengjie.md 2>&1 || true; } )
if printf '%s' "$CJ" | grep -q '写作提示标签「承接上文」'; then echo "  bad-chengjie → SUSPECT(预期, 25 抓到裸标签)"; else echo "  bad-chengjie 未抓到裸标签 (FAIL)"; exit 1; fi
if printf '%s' "$CJ" | grep -q "缺「承接上文」"; then echo "  bad-chengjie 承接缺失照报(预期)"; else echo "  bad-chengjie 承接缺失未报 (FAIL)"; exit 1; fi
for f in bad-details bad-anchor bad-longprose; do if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/$f.md 2>&1 | grep -q "WARN×[1-9]"; then echo "  $f fixture → WARN(预期)"; else echo "  $f 未报 WARN (FAIL)"; exit 1; fi; done
# 带 `set -o pipefail` 时 `lint | grep -q` 恒假（lint 有命中就 exit 1，grep 先命中就提前关管道）——
# 必须先把输出接住再 grep（同 42 段做法）。
for f in bad-frontmatter; do
  BFO=$( { node skills/cs-review-check/check.mjs tools/fixtures/product-lint/$f.md 2>&1 || true; } )
  if printf '%s' "$BFO" | grep -qE "HARD×[1-9]|WARN×[1-9]"; then echo "  $f fixture → 有判据命中(预期)"; else echo "  $f 无判据命中 (FAIL)"; exit 1; fi
done
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-frontmatter.md 2>&1 | grep -q "WARN×[1-9]"; then echo "  good-frontmatter（块首三件齐）误报 (FAIL)"; exit 1; else echo "  good-frontmatter fixture → 无误报"; fi
# 旧「块首缺导航」夹具现场报 SUSPECT 写作提示标签，判据仍在（在输出里即可）
BFM=$( { node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-frontmatter.md 2>&1 || true; } )
if printf '%s' "$BFM" | grep -qE 'HARD×[1-9]|SUSPECT×[1-9]|WARN×[1-9]'; then echo "  bad-frontmatter → 仍有判据命中(写作提示标签已转 SUSPECT)"; else echo "  bad-frontmatter 无任何判据命中 (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-structural.md 2>&1 | grep -q "WARN×[1-9]"; then echo "  good-structural（围栏/编号/树形）误报 WARN (FAIL)"; exit 1; else echo "  good-structural fixture → 无误报"; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-skeleton.md >/dev/null 2>&1; then echo "  good-skeleton（学习路径与正文同序）→ PASS"; else echo "  good-skeleton 误报 (FAIL)"; exit 1; fi
# 新口径：46 来源痕迹 / 25 脚手架标签 = SUSPECT（2026-12-18）/ 47 纯文本公式 WARN / 48 溯源文件不得在成品目录 HARD
for _fx in bad-sourcetrace bad-scaffold; do
  _o=$( { node skills/cs-review-check/check.mjs tools/fixtures/product-lint/$_fx/bad.md 2>&1 || true; } )
  if printf '%s' "$_o" | grep -qE '^\s+\?.*(来源/页码痕迹|写作提示标签)'; then echo "  $_fx → SUSPECT(预期)"; else echo "  $_fx 未抓到 (FAIL)"; exit 1; fi
done
# 注：bad-sourcetrace 夹具另有「题无步骤」HARD（夹具设计如此），不在此断言 exit 0；bad-scaffold 单独查 exit0（见上）。
_o=$( { node skills/cs-review-check/check.mjs tools/fixtures/product-lint/warn-plainformula/bad.md 2>&1 || true; } )
if printf '%s' "$_o" | grep -q "例题算式未用 LaTeX"; then echo "  warn-plainformula → WARN(预期, 47 首轮校准)"; else echo "  warn-plainformula 未报 (FAIL)"; exit 1; fi
_o=$( { node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-tracefile-in-product 2>&1 || true; } )
if printf '%s' "$_o" | grep -q "溯源与缺口.md"; then echo "  bad-tracefile-in-product → HARD(预期, 48)"; else echo "  bad-tracefile 未抓到 (FAIL)"; exit 1; fi
_o=$( { node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-skeleton.md 2>&1 || true; } )
if printf '%s' "$_o" | grep -q "来源/页码痕迹\|写作提示标签"; then echo "  good-skeleton 被 46/25 误报 (FAIL)"; exit 1; else echo "  good-skeleton → 46/25 无误报"; fi

if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-skeleton.md >/dev/null 2>&1; then echo "  bad-skeleton 未被抓 (FAIL)"; exit 1; else echo "  bad-skeleton → FAIL(预期, 学习路径顺序与正文不一致)"; fi
# 2026-12-08 口径反转：成品内**不许**有页码对照表（46 来源痕迹，现 SUSPECT）——该夹具改判「有页码表即报嫌疑」
NPT=$( { node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-nopagetable.md 2>&1 || true; } )
if printf '%s' "$NPT" | grep -q "页码痕迹"; then echo "  bad-nopagetable → SUSPECT(预期, 成品零页码)"; else echo "  bad-nopagetable 未抓到页码表 (FAIL)"; exit 1; fi
# 2026-12-18 L229：字串型嫌疑「形式命中 ≠ 实质违规」。合法话术（数据来源：）与真页注（来源：课件 p36）
#   脚本一律报嫌疑、一律 exit 0——区分意图是复核的活。两条 fixture 验证：都不阻断、都留定位。
for _sfx in good-legit-source-wording bad-suspect-pagenote; do
  _so=$( { node skills/cs-review-check/check.mjs "tools/fixtures/product-lint/$_sfx.md" 2>&1 || true; } )
  if printf '%s' "$_so" | grep -qE '^\s+\?.*来源/页码痕迹'; then :; else echo "  $_sfx 未报嫌疑 (FAIL)"; exit 1; fi
  if node skills/cs-review-check/check.mjs "tools/fixtures/product-lint/$_sfx.md" >/dev/null 2>&1; then :; else echo "  $_sfx 嫌疑被当阻断 (FAIL)"; exit 1; fi
  echo "  $_sfx → 嫌疑报到、exit 0（做实留复核）"
done
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-linkprefix.md >/dev/null 2>&1; then echo "  bad-linkprefix 未被抓 (FAIL)"; exit 1; else echo "  bad-linkprefix → FAIL(预期, 链接带 复习资料/ 前缀)"; fi
# receipt-crosscheck：多轮齐（预审/确认/裁决≤3）或 单轮PASS且「产物未动」=通过。
#   「未动」＝产物（md ＋ 入选图列出的 figures）最后修改时刻 ≤ 最终 R3.created_at **且** md 的 sha 与 R3 记的一致
#   ——mtime 证先后、sha 证内容同一，两半都要（只比 mtime 会被 cp -p/touch -r 骗过；只比 sha 会漏掉「只改图」）。
#   缺轮无证据/无支撑/未核却PASS=拦。
RC="$TMP_ROOT/receipt-crosscheck"
cp -a tools/fixtures/receipt-crosscheck "$RC"
if node tools/receipt-crosscheck.mjs $RC/good >/dev/null 2>&1; then echo "  crosscheck good → PASS"; else echo "  crosscheck good 误报 (FAIL)"; exit 1; fi
if node tools/receipt-crosscheck.mjs $RC/bad-rounds >/dev/null 2>&1; then echo "  crosscheck bad-rounds 未被抓 (FAIL)"; exit 1; else echo "  crosscheck bad-rounds → FAIL(预期, 缺确认轮)"; fi
# 终局 PASS 时，比较成品最后修改时刻与最后一份确认/裁决 F4 的文件 mtime。
# 两端均显式设置为夹具时刻：F4 在 03:00，成品在此前（02:00）通过、在此后（04:00）拦截。
GOOD_P=$RC/good-confirm-order/product/01.md
BAD_P=$RC/bad-confirm-order/product/01.md
touch -d '2026-01-01T00:02:00Z' "$GOOD_P"
touch -d '2026-01-01T00:04:00Z' "$BAD_P"
for _d in good-confirm-order bad-confirm-order good-confirm-fig bad-confirm-fig; do
  touch -d '2026-01-01T00:03:00Z' "$RC/$_d/_meta/handoff/synth-to-verify-B1-确认.json"
done
if node tools/receipt-crosscheck.mjs $RC/good-confirm-order >/dev/null 2>&1; then echo "  crosscheck good-confirm-order → PASS(成品早于确认轮定稿)"; else echo "  crosscheck good-confirm-order 误报 (FAIL)"; exit 1; fi
if node tools/receipt-crosscheck.mjs $RC/bad-confirm-order >/dev/null 2>&1; then echo "  crosscheck bad-confirm-order 未被抓 (FAIL)"; exit 1; else echo "  crosscheck bad-confirm-order → FAIL(预期, 确认轮早于修复)"; fi
if node tools/receipt-crosscheck.mjs $RC/bad-stale-pre >/dev/null 2>&1; then echo "  crosscheck bad-stale-pre 未被抓 (FAIL)"; exit 1; else echo "  crosscheck bad-stale-pre → FAIL(预期, 预审后成品被改)"; fi
# figures 分支（2026-11-23 审计 P1）：修复落在图上时 md 的 sha 不变，判据必须靠图 mtime 才抓得住。
# 两条夹具都不动 md（早于确认轮），只改 figures 的 mtime——good 早于确认轮、bad 晚于。
GF_P=复习资料-20260101-0000
for _f in good-confirm-fig bad-confirm-fig; do touch -d '2026-01-01T00:02:00Z' "$RC/$_f/$GF_P/01-x.md"; done
touch -d '2026-01-01T00:02:00Z' "$RC/good-confirm-fig/$GF_P/figures/src-p9-1.png"
touch -d '2026-01-01T00:04:00Z' "$RC/bad-confirm-fig/$GF_P/figures/src-p9-1.png"
if node tools/receipt-crosscheck.mjs $RC/good-confirm-fig >/dev/null 2>&1; then echo "  crosscheck good-confirm-fig → PASS(图早于确认轮定稿)"; else echo "  crosscheck good-confirm-fig 误报 (FAIL)"; exit 1; fi
if node tools/receipt-crosscheck.mjs $RC/bad-confirm-fig >/dev/null 2>&1; then echo "  crosscheck bad-confirm-fig 未被抓 (FAIL)"; exit 1; else echo "  crosscheck bad-confirm-fig → FAIL(预期, 图在确认轮后才改)"; fi
# 最终 R3=FAIL 就算 R4 如实抄了也是「未裁定」——一致≠可交付（2026-11-22 AI 导论 P1）
if node tools/receipt-crosscheck.mjs $RC/bad-fail-consistent >/dev/null 2>&1; then echo "  crosscheck bad-fail-consistent 未被抓 (FAIL)"; exit 1; else echo "  crosscheck bad-fail-consistent → FAIL(预期, 最终复核 FAIL 却当通过)"; fi
# wake-stall：中间层空转 → exit 1；root park / 干净的中间层 → exit 0（fixture，2026-11-22）
if node tools/wake-stall.mjs tools/fixtures/wake-stall/stalled >/dev/null 2>&1; then echo "  wake-stall stalled 未被抓 (FAIL)"; exit 1; else echo "  wake-stall stalled → exit1(预期, 中间层空转)"; fi
if node tools/wake-stall.mjs tools/fixtures/wake-stall/clean >/dev/null 2>&1; then echo "  wake-stall clean → exit0(预期)"; else echo "  wake-stall clean 误报 (FAIL)"; exit 1; fi
if node tools/receipt-crosscheck.mjs $RC/bad-nosupport >/dev/null 2>&1; then echo "  crosscheck bad-nosupport 未被抓 (FAIL)"; exit 1; else echo "  crosscheck bad-nosupport → FAIL(预期, 无 R3-verify 支撑)"; fi
if node tools/receipt-crosscheck.mjs $RC/bad-budgetpass >/dev/null 2>&1; then echo "  crosscheck bad-budgetpass 未被抓 (FAIL)"; exit 1; else echo "  crosscheck bad-budgetpass → FAIL(预期, 预算止损却判 PASS)
"; fi
if node tools/receipt-crosscheck.mjs $RC/bad-overrounds >/dev/null 2>&1; then echo "  crosscheck 超三轮未被抓 (FAIL)"; exit 1; else echo "  crosscheck bad-overrounds → FAIL(预期, 4 轮超上限)"; fi
# 三轮正路（2026-11-26）：预审→确认→裁决完整序列、末轮 PASS → 应 PASS（新协议在真实跑前的静态端到端）。
if node tools/receipt-crosscheck.mjs $RC/good-three-round >/dev/null 2>&1; then echo "  crosscheck good-three-round → PASS(预审→确认→裁决序列合法)"; else echo "  crosscheck good-three-round 误报 (FAIL)"; exit 1; fi
# 多轮块仍比「预审声明 sha vs 首轮 R3 实读 sha」：只改首轮 R3 的摘要，必须拦（2026-12-11 评审）。
MR_TMP=$(mktemp -d)
cp -a $RC/good-three-round "$MR_TMP/course"
python3 - "$MR_TMP/course/_meta/handoff/verify-to-synth-B1-r1.json" <<'PY'
import json, sys
p = sys.argv[1]
d = json.load(open(p, encoding="utf-8"))
d["facts"]["product_sha"] = "bbbb2222"
json.dump(d, open(p, "w", encoding="utf-8"), ensure_ascii=False)
PY
if node tools/receipt-crosscheck.mjs "$MR_TMP/course" >/dev/null 2>&1; then echo "  多轮块预审 SHA 漂移未拦 (FAIL)"; rm -rf "$MR_TMP"; exit 1; else echo "  多轮块首轮 SHA 不符 → 被拦(预期)"; fi
rm -rf "$MR_TMP"
if node tools/receipt-crosscheck.mjs $RC/bad-nostatus >/dev/null 2>&1; then echo "  crosscheck bad-nostatus 未被抓 (FAIL)"; exit 1; else echo "  crosscheck bad-nostatus → FAIL(预期, 缺 status 却判 PASS)"; fi
# 单轮免确认要求文件 mtime 不晚于最终 R3，且 md 的 SHA 与 R3 记录一致。
# 两份夹具把产物 mtime 设在 R3 之前，只用 SHA 有无区分结果。
touch -d '2025-12-31T23:59:00Z' $RC/ok-singlepass/成品-B1.md
touch -d '2025-12-31T23:59:00Z' $RC/half-sha-singlepass/成品-B1.md
HALF_CODE=0
HALF_OUT=$(node tools/receipt-crosscheck.mjs $RC/half-sha-singlepass 2>&1) || HALF_CODE=$?
if [ "$HALF_CODE" -ne 1 ] || ! printf '%s\n' "$HALF_OUT" | grep -q '单轮但缺第二半证据 1 块'
   then echo "  half-sha-singlepass 缺 SHA 未按预期拦截 (FAIL，退出码=$HALF_CODE)"; exit 1; fi
if printf '%s\n' "$HALF_OUT" | grep -qE '^B1[[:space:]].*[[:space:]]未裁定[[:space:]]+← 单轮缺'; then
  echo "  half-sha-singlepass → 块行未裁定且退出码 1（预期）"
else
  echo "  half-sha-singlepass 块行未标未裁定 (FAIL)"; exit 1
fi
# 反向：两轮块的缺 sha 不得被列进「单轮缺第二半证据」（13 个两轮块曾被误列）。
GOOD2_OUT=$( { node tools/receipt-crosscheck.mjs $RC/good-confirm-order 2>&1 || true; } )
if printf '%s' "$GOOD2_OUT" | grep -q '单轮但缺第二半证据'; then echo "  good-confirm-order（多轮）被误列进单轮清单 (FAIL)"; exit 1; else echo "  两轮块不列「单轮缺第二半证据」"; fi
if node tools/receipt-crosscheck.mjs $RC/ok-singlepass >/dev/null 2>&1; then echo "  crosscheck ok-singlepass → PASS(单轮+产物未动, 免确认)"; else echo "  crosscheck ok-singlepass 误杀 (FAIL)"; exit 1; fi
# 只改图不改 md（2026-11-24 审计 P1）：md 早于 R3、图晚于 R3 → 必须判「成品未动」不成立。
SPF=$RC/bad-singlepass-fig/复习资料-20260101-0000
touch -d '2026-01-01T00:02:00Z' "$SPF/01-x.md"
touch -d '2026-01-01T00:04:00Z' "$SPF/figures/src-p9-1.png"
if node tools/receipt-crosscheck.mjs $RC/bad-singlepass-fig >/dev/null 2>&1; then echo "  crosscheck bad-singlepass-fig 未被抓 (FAIL)"; exit 1; else echo "  crosscheck bad-singlepass-fig → FAIL(预期, 单轮但图在 R3 后被改)"; fi
# 同一口径也管「收口改名」：产物 mtime 必须早于 R3（fixture 的 mtime 恒为 checkout 时间，故显式设）。
touch -d '2025-12-31T23:59:00Z' $RC/ok-renamed/复习资料-20261119-0906/成品-B1.md
if node tools/receipt-crosscheck.mjs $RC/ok-renamed >/dev/null 2>&1; then echo "  crosscheck ok-renamed → PASS(收口改名后回执记旧路径, 按文件名解析)"; else echo "  crosscheck ok-renamed 误杀 (FAIL)"; exit 1; fi
# bad-shadrift 专测**sha 那一半**：mtime 显式设成早于 R3（先后判据放行），但 R3 记的 sha 是全 0
# （内容同一判据必须拦）。这样「只比 mtime」的实现会漏、必须有 sha 才算过——与 bad-singlepass-fig
# （只改图、sha 不变）正好互补，两条各测一半（2026-11-24 审计 P2）。
touch -d '2025-12-31T23:59:00Z' $RC/bad-shadrift/成品-B1.md
if node tools/receipt-crosscheck.mjs $RC/bad-shadrift >/dev/null 2>&1; then echo "  crosscheck bad-shadrift 未被抓 (FAIL)"; exit 1; else echo "  crosscheck bad-shadrift → FAIL(预期, mtime 早但 md 的 sha 与 R3 不符)"; fi
if node tools/receipt-crosscheck.mjs $RC/bad-handrolled >/dev/null 2>&1; then echo "  crosscheck bad-handrolled 未被抓 (FAIL)"; exit 1; else echo "  crosscheck bad-handrolled → FAIL(预期, 手写回执绕过 emit)"; fi
# 2026-12-18 审计 P1：SUSPECT 做实留痕的消费者——报出未做实即未裁定；已做实则放行。
if node tools/receipt-crosscheck.mjs $RC/suspect-done >/dev/null 2>&1; then echo "  crosscheck suspect-done → PASS(预期, 有 suspect_disposition)"; else echo "  crosscheck suspect-done 误报 (FAIL)"; exit 1; fi
if node tools/receipt-crosscheck.mjs $RC/suspect-missing >/dev/null 2>&1; then echo "  crosscheck suspect-missing 未拦 (FAIL)"; exit 1; else echo "  crosscheck suspect-missing → FAIL(预期, SUSPECT 未做实)"; fi
# 2026-12-19 审计 P1-1/P2-6：非块文件（术语表/考点清单/00）的嫌疑不继承上一块号；新式回执缺收口-check 不静默放行。
if node tools/receipt-crosscheck.mjs $RC/suspect-nonblock >/dev/null 2>&1; then echo "  crosscheck suspect-nonblock → PASS(非块嫌疑不背块号)"; else echo "  crosscheck suspect-nonblock 误报 (FAIL)"; exit 1; fi
CT=$(mktemp -d); cp -r $RC/suspect-done/* "$CT"/; rm -f "$CT/_meta/收口-check.txt"
if node tools/receipt-crosscheck.mjs "$CT" >/dev/null 2>&1; then echo "  crosscheck 缺收口-check 未拦 (FAIL)"; rm -rf "$CT"; exit 1; else echo "  crosscheck 缺收口-check → 拦(预期, 新式回执不得静默免检)"; rm -rf "$CT"; fi

if (node tools/receipt-crosscheck.mjs $RC/bad-selfsolve 2>&1 || true) | grep -q "可能有题由统合自写"; then echo "  crosscheck bad-selfsolve → 报自解嫌疑(预期)"; else echo "  bad-selfsolve 未报自解 (FAIL)"; exit 1; fi
if (node tools/receipt-crosscheck.mjs $RC/bad-figref 2>&1 || true) | grep -q "越权引图 1"; then echo "  crosscheck bad-figref → 报越权引图(预期)"; else echo "  bad-figref 未报 (FAIL)"; exit 1; fi
# 2026-12-14 人工智能导论Ⅰ 评估 P1：考点清单缺块（4/6）与「见块内」字符替换残留
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-examlist-gap 2>&1 || true) | grep -q "考点清单缺"; then echo "  49 考点清单缺块 → HARD(预期)"; else echo "  49 未抓到缺块 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-charreplace 2>&1 || true) | grep -q "机械替换残留"; then echo "  50 字符替换残留 → SUSPECT(预期)"; else echo "  50 未抓到 (FAIL)"; exit 1; fi
# 2026-12-15：块公式粘在段落文字上会按懒延续渲染、公式不显示（人工智能导论Ⅰ 26 处、计算机系统结构Ⅱ 32 处）
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-formula-glued/01-测试.md 2>&1 || true) | grep -q "块公式粘在段落文字上"; then echo "  51 块公式粘段落 → HARD(预期)"; else echo "  51 未抓到 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-formula/01-测试.md 2>&1 || true) | grep -q "块公式粘在段落文字上"; then echo "  51 合法排布误报 (FAIL)"; exit 1; else echo "  51 合法排布 → 不误报"; fi
# 2026-12-15 数图实测：图路径写成反引号/裸文本不渲染（整块8张图全丢），规则52
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-figpath/01-测试.md 2>&1 || true) | grep -q "图路径写成文本"; then echo "  52 反引号图路径 → HARD(预期)"; else echo "  52 反引号图路径未抓 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-figpath/01-测试.md 2>&1 || true) | grep -q "图路径写成文本"; then echo "  52 图片语法误报 (FAIL)"; exit 1; else echo "  52 图片语法 → 不误报"; fi
# 2026-12-15：例题内部模块＝加粗标签、不是标题（目录里例题只到「题」这一级）
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-exhead/01-测试.md 2>&1 || true) | grep -q "例题内部用了标题"; then echo "  例题模块用 ####/### 标题 → SUSPECT(预期)"; else echo "  例题模块标题未被抓 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-exlabel/01-测试.md 2>&1 || true) | grep -qE "例题内部用了标题|写作提示标签"; then echo "  加粗标签体例误报 (FAIL)"; exit 1; else echo "  加粗标签体例 → 不误报"; fi
# 2026-12-14 人工智能导论Ⅰ 实测：cards 里给的图号与「图R5-U9-f3」中文前缀都不是越权
if node tools/receipt-crosscheck.mjs tools/fixtures/receipt-crosscheck/good-figref-cards >/dev/null 2>&1; then echo "  crosscheck good-figref-cards（cards 给的图号/中文前缀）→ PASS"; else echo "  good-figref-cards 误报越权 (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/dir-dup >/dev/null 2>&1; then echo "  dir-dup 节号撞号未被抓 (FAIL)"; exit 1; else echo "  dir-dup → FAIL(预期, 节号主号跨文件重复)"; fi
# bad-style 的 HARD 一直来自规则25 写作提示标签（现转 SUSPECT），并非「易错形态混用」——旧断言文案名不副实。
# 2026-12-18 同步：字串型嫌疑只报不阻断，断言改查 SUSPECT 标记 + exit 0。
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-style.md 2>&1 || true) | grep -qE '^\s+\?.*写作提示标签'; then echo "  bad-style → SUSPECT(预期, 写作提示标签)"; else echo "  bad-style 未报写作提示标签 (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-style.md >/dev/null 2>&1; then :; else echo "  bad-style 嫌疑被当阻断 (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-ctrlchar.md >/dev/null 2>&1; then echo "  bad-ctrlchar 未被抓 (FAIL)"; exit 1; else echo "  bad-ctrlchar → FAIL(预期, C0 控制字符)"; fi
# 规则 17 范围：只对块成品要块首三件（合并件误报，2026-11-23 收工评估实测 考点清单.md 被报 2 条）
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/merge/考点清单.md 2>&1 || true) | grep -q "块全景"; then echo "  合并件被要求块首三件 (FAIL)"; exit 1; else echo "  合并件（考点清单）→ 不要求块首三件"; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-frontmatter.md 2>&1 || true) | grep -q "块全景"; then echo "  块成品缺块全景 → WARN(预期)"; else echo "  块首导航判据失效 (FAIL)"; exit 1; fi
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-processtrace.md 2>&1 || true) | grep -qE '^\s+\?.*过程痕迹'; then echo "  bad-processtrace → SUSPECT(预期, 〔待核〕/〔需人看〕/[待核…] 过程痕迹)"; else echo "  bad-processtrace 未被抓 (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-processtrace.md >/dev/null 2>&1; then echo "  过程痕迹 SUSPECT 不计退出码(预期)"; else echo "  过程痕迹 SUSPECT 被当退出码失败 (FAIL)"; exit 1; fi
if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-processtrace.md >/dev/null 2>&1; then echo "  good-processtrace → 无误报"; else echo "  good-processtrace 被误杀 (FAIL)"; exit 1; fi
# 2026-12-15 审计 P0：旧 bad-stepnum 迁成新体例后靠无关 HARD 变红＝假兜底，删规则22 也绿。
# 专用跳号 fixture 只含数字跳号（1./2./4.），断言改为按消息锚定，不认退出码。
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/bad-stepnum-jump/01-测试.md 2>&1 || true) | grep -q "答题步骤编号跳号"; then echo "  22 新体例跳号 → HARD(预期)"; else echo "  22 跳号未抓到 (FAIL)"; exit 1; fi
for f in good-stepnested good-pathpriority; do if node skills/cs-review-check/check.mjs tools/fixtures/product-lint/$f.md 2>&1 | grep -q "HARD×[1-9]"; then echo "  $f 误杀 (FAIL)"; exit 1; else echo "  $f → 无误杀(嵌套清单/优先序行)"; fi; done

fi
if want core; then
echo "== 8) handoff 交接回执自测（资料线规格 + 作业线 hw 规格 / 引擎 / firewall / R2 / 一致性） =="
node tools/handoff.test.mjs

fi
if want ob; then
echo "== 8b) 开卷线摄取装配与成品门禁自测 =="
node tools/ob-pipeline.test.mjs || exit 1
node tools/ob-gates.test.mjs || exit 1
node tools/ob-layout.test.mjs || exit 1
node tools/ob-printable.test.mjs || exit 1
node tools/ob-production.test.mjs || exit 1
node tools/ob-doc-contract.test.mjs || exit 1

fi
if want res; then
echo "== 9) 范围对账（重构说明 × 小节清单） =="
if node tools/scope-audit.mjs tools/fixtures/scope/小节清单.md tools/fixtures/scope/重构说明-好.md B1 >/dev/null 2>&1; then echo "  合规重构说明 → PASS"; else echo "  合规重构说明被判 FAIL (FAIL)"; exit 1; fi
if node tools/scope-audit.mjs tools/fixtures/scope/小节清单.md tools/fixtures/scope/重构说明-缺项.md B1 >/dev/null 2>&1; then echo "  缺项未被抓 (FAIL)"; exit 1; else echo "  缺项重构说明 → 被抓(预期)"; fi

echo "== 9b) 范围对账 --product（覆盖机械化） =="
if node tools/scope-audit.mjs tools/fixtures/scope/小节清单-三节.md tools/fixtures/scope/重构说明-三节-好.md B4 --product tools/fixtures/scope/成品-三节.md >/dev/null 2>&1; then echo "  落点全存在 → PASS"; else echo "  合规件被判 FAIL (FAIL)"; exit 1; fi
if node tools/scope-audit.mjs tools/fixtures/scope/小节清单-三节.md tools/fixtures/scope/重构说明-三节-落点错.md B4 --product tools/fixtures/scope/成品-三节.md >/dev/null 2>&1; then echo "  落点悬空未被抓 (FAIL)"; exit 1; else echo "  落点悬空 → 被抓(预期)"; fi
if node tools/scope-audit.mjs tools/fixtures/scope/小节清单-三节.md tools/fixtures/scope/重构说明-三节-编号错位.md B4 >/dev/null 2>&1; then echo "  编号错位未被抓 (FAIL)"; exit 1; else echo "  编号错位（名称不符）→ 被抓(预期)"; fi
# scope-audit 新判据（2026-11-22 演练实测：考法漏核 / 「降为」漏判 / 跨块指针误判）
SA=tools/fixtures/scope-audit
if node tools/scope-audit.mjs $SA/ok/小节清单.md $SA/ok/重构说明.md B1 --product $SA/ok/成品.md --design $SA/ok/设计单.md >/dev/null 2>&1; then echo "  scope 考法齐 → PASS(预期)"; else echo "  scope 考法齐误判 (FAIL)"; exit 1; fi
if node tools/scope-audit.mjs $SA/missing-exam/小节清单.md $SA/missing-exam/重构说明.md B1 --product $SA/missing-exam/成品.md --design $SA/missing-exam/设计单.md >/dev/null 2>&1; then echo "  scope 考法缺未被抓 (FAIL)"; exit 1; else echo "  scope 考法缺 → 被抓(预期)"; fi
if node tools/scope-audit.mjs $SA/jiangwei/小节清单.md $SA/jiangwei/重构说明.md B1 --product $SA/jiangwei/成品.md >/dev/null 2>&1; then echo "  scope「降为」不再是 dropped → PASS(预期)"; else echo "  scope「降为」漏判 (FAIL)"; exit 1; fi
if node tools/scope-audit.mjs $SA/crossblock/小节清单.md $SA/crossblock/重构说明.md B1 --product $SA/crossblock/成品.md >/dev/null 2>&1; then echo "  scope 跨块指针不误判 → PASS(预期)"; else echo "  scope 跨块指针被当本地小节 (FAIL)"; exit 1; fi
if node tools/scope-audit.mjs $SA/table-design/小节清单.md $SA/table-design/重构说明.md B1 --product $SA/table-design/成品.md --design $SA/table-design/设计单.md >/dev/null 2>&1; then echo "  scope 表格设计单的考法缺未被抓 (FAIL)"; exit 1; else echo "  scope 表格设计单 → 考法缺被抓(预期)"; fi
if node tools/scope-audit.mjs tools/fixtures/scope/小节清单-B9.md tools/fixtures/scope/重构说明-B9.md B9 --product tools/fixtures/scope/成品-多一节.md >/dev/null 2>&1; then echo "  成品多出未认领小节被放行 (FAIL)"; exit 1; else echo "  成品多出未认领小节 → 被抓(预期)"; fi
if node tools/scope-audit.mjs tools/fixtures/scope/小节清单-B9.md tools/fixtures/scope/重构说明-B9.md B9 --product tools/fixtures/scope/成品-B9.md >/dev/null 2>&1; then echo "  复合级别(A（…）＋B（…）) → PASS"; else echo "  复合级别被误判 (FAIL)"; exit 1; fi
if node tools/scope-audit.mjs tools/fixtures/scope/小节清单-B9.md tools/fixtures/scope/重构说明-B9-落点互换.md B9 --product tools/fixtures/scope/成品-B9.md >/dev/null 2>&1; then echo "  落点互换未被抓 (FAIL)"; exit 1; else echo "  落点互换（①与③自相矛盾）→ 被抓(预期)"; fi
if node tools/scope-audit.mjs tools/fixtures/scope/小节清单-三节.md tools/fixtures/scope/重构说明-三节-无级别.md B4 >/dev/null 2>&1; then echo "  三列简写（无级别）被放行 (FAIL)"; exit 1; else echo "  三列简写无级别 → 被抓(预期)"; fi
# 按 R 区组织的小节清单必须"大声失败"，不得静默放行（本轮实测：真实件 exit=0 假绿）
if node tools/scope-audit.mjs tools/fixtures/scope/小节清单-按区.md tools/fixtures/scope/重构说明-三节-好.md B4 >/dev/null 2>&1; then echo "  按区组织的清单被静默放行 (FAIL：必须 exit!=0)"; exit 1; else echo "  按区组织清单 → 大声失败(预期)"; fi

fi
if want core; then
echo "== 9c) 多嘴审计（send 计量） =="
MT_TMP="$TMP_ROOT/multitalk"; mkdir -p "$MT_TMP/good" "$MT_TMP/bad"
cp tools/fixtures/multitalk/good.md "$MT_TMP/good/" && cp tools/fixtures/multitalk/bad.md "$MT_TMP/bad/"
node tools/multitalk-audit.mjs "$MT_TMP/good" --json | grep -q '"bad": 0' && echo "  合规消息 → 0 违规" || { echo "  合规消息误报 (FAIL)"; exit 1; }
node tools/multitalk-audit.mjs "$MT_TMP/bad" --json | grep -q '"bad": 3' && echo "  多嘴消息 → 3 违规(预期)" || { echo "  多嘴未被抓 (FAIL)"; exit 1; }

echo "== 9d) 多嘴审计（原始会话口径） =="
TMPD=$(mktemp -d)
node -e '
const fs=require("fs"),z=require("zlib"),path=require("path");
const d=process.argv[1]; fs.mkdirSync(path.join(d,"sess1"),{recursive:true});
const ev=[{type:"session",agentPreset:"cs-res-synth"},
 {type:"tool/call",data:{name:"send_message",arguments:{message:"/tmp/a.json"}}},
 {type:"tool/call",data:{name:"send_message",arguments:{message:"B1 完成\n回执在 /tmp/b.json"}}},
 {type:"tool/call",data:{name:"subagent_solve",arguments:{prompt:"/tmp/c.json"}}}];
fs.writeFileSync(path.join(d,"sess1","session.v4.jsonl.zstd"), z.zstdCompressSync(Buffer.from(ev.map(o=>JSON.stringify(o)).join("\n")+"\n")));
' "$TMPD"
if node tools/multitalk-audit.mjs --sessions "$TMPD" 2>&1 | grep -q "违规 1"; then echo "  合成会话（1 合规 send / 1 多嘴 send / 1 合规 spawn）→ 违规 1（预期）"; else echo "  合成会话计数不符 (FAIL)"; rm -rf "$TMPD"; exit 1; fi
rm -rf "$TMPD"
# PTC 模式：程序里的子调用只记 tool/ptc-dispatch，不认这条 → 嵌套 send_message 从多嘴账里消失
TMPP=$(mktemp -d)
node -e '
const fs=require("fs"),z=require("zlib"),path=require("path");
const d=process.argv[1]; fs.mkdirSync(path.join(d,"sessp"),{recursive:true});
const ev=[{type:"session",agentPreset:"cs-res-collect"},
 {type:"tool/call",data:{name:"run_code",arguments:{code:"..."}}},
 {type:"tool/ptc-dispatch",data:{name:"send_message",arguments:{message:"/tmp/p1.json"}}},
 {type:"tool/ptc-dispatch",data:{name:"send_message",arguments:{message:"概览写好了\n在 /tmp/p2.json"}}}];
fs.writeFileSync(path.join(d,"sessp","session.v4.jsonl.zstd"), z.zstdCompressSync(Buffer.from(ev.map(o=>JSON.stringify(o)).join("\n")+"\n")));
' "$TMPP"
if node tools/multitalk-audit.mjs --sessions "$TMPP" 2>&1 | grep -q "违规 1"; then echo "  PTC 嵌套 send（tool/ptc-dispatch）→ 违规 1（预期，不静默丢失）"; else echo "  PTC 嵌套 send 未被读 (FAIL：会从多嘴账里消失)"; rm -rf "$TMPP"; exit 1; fi
rm -rf "$TMPP"
# --workspace：按工作区路径推导会话根（DSH 命名：'--'+转义路径+'--'），用独立 HOME 验一遍
TMPH=$(mktemp -d); WS="$TMPH/ws/中文课"; mkdir -p "$WS"
ESC=$(node -e 'const p=process.argv[1];console.log(p.replace(/^\/+/,"").replace(/\/+$/,"").replace(/\//g,"-").replace(/[^\x00-\x7F]/g,c=>"~"+c.codePointAt(0).toString(16).toUpperCase()))' "$WS")
mkdir -p "$TMPH/.dsh/sessions/--${ESC}--/s1"
node -e '
const fs=require("fs"),z=require("zlib");
const ev=[{type:"session",agentPreset:"cs-res-synth"},
 {type:"tool/call",data:{name:"send_message",arguments:{message:"/tmp/a.json"}}},
 {type:"tool/call",data:{name:"subagent_solve",arguments:{prompt:"你是解题员，读回执"}}}];
fs.writeFileSync(process.argv[1], z.zstdCompressSync(Buffer.from(ev.map(o=>JSON.stringify(o)).join("\n")+"\n")));
' "$TMPH/.dsh/sessions/--${ESC}--/s1/session.v4.jsonl.zstd"
if HOME="$TMPH" node tools/multitalk-audit.mjs --workspace "$WS" 2>&1 | grep -q "违规 1"; then echo "  --workspace 路径推导（含中文）→ 违规 1（预期）"; else echo "  --workspace 推导失效 (FAIL)"; rm -rf "$TMPH"; exit 1; fi
rm -rf "$TMPH"
# emit --batch（CLI）：两条合规一次写两条；一条不合规则 exit≠0 且失败项不落盘
TMPB=$(mktemp -d); touch "$TMPB/d.pdf"
node -e '
const fs=require("fs"),p=process.argv[1];
const f=(r,o)=>[{kind:"F1-collect",out:p+"/"+o+".json",facts:{region:r,mode:"一次读完",course:"测试课",page_range:"p1-p10",overlap:"无",files:[p+"/d.pdf"],out:p+"/"+o+".json"}}];
fs.writeFileSync(p+"/ok.json",JSON.stringify([...f("区01","a"),...f("区02","b")]));
fs.writeFileSync(p+"/bad.json",JSON.stringify([{kind:"F1-collect",out:p+"/c.json",facts:{region:"区03",mode:"一次读完",course:"测试课",page_range:"p1-p10",overlap:"尾部+4：重叠带",files:[p+"/d.pdf"],out:p+"/c.json"}}]));
' "$TMPB"
if node tools/handoff.mjs emit --batch "$TMPB/ok.json" >/dev/null 2>&1 && [ -s "$TMPB/a.json" ] && [ -s "$TMPB/b.json" ]; then echo "  emit --batch 两条合规 → 两条落盘"; else echo "  emit --batch 合规项未落盘 (FAIL)"; rm -rf "$TMPB"; exit 1; fi
if node tools/handoff.mjs emit --batch "$TMPB/bad.json" >/dev/null 2>&1 || [ -e "$TMPB/c.json" ]; then echo "  emit --batch 违规项未被拦 (FAIL)"; rm -rf "$TMPB"; exit 1; else echo "  emit --batch 违规项 → exit≠0 且不落盘(预期)"; fi
rm -rf "$TMPB"



fi
if want res; then
echo "== 9e) 采集流对账（collect-audit：决策齐 / 图号 / 登记对账 / 入选落地） =="
CA=tools/fixtures/collect-audit
if node tools/collect-audit.mjs $CA/good >/dev/null 2>&1; then echo "  四轴 good → exit0（含「入选未落地已写理由」放行）"; else echo "  四轴 good 误判 (FAIL)"; exit 1; fi
# 2026-12-08：⑥ 图质声明与图病矛盾（可用但记了切/缺/残）
if node tools/collect-audit.mjs $CA/bad-quality-claim >/dev/null 2>&1; then echo "  ⑥ 图质=可用却记切/缺/残 未被抓 (FAIL)"; exit 1; else echo "  ⑥ 图质声明与图病矛盾 → FAIL(预期)"; fi
# 2026-12-09 审计 P1-3：⑥ 覆盖「好」档（原只判可用）；图病四维整串读（不能按 · 截断，否则只看得到「边」）
if node tools/collect-audit.mjs $CA/bad-goodquality >/dev/null 2>&1; then echo "  ⑥ 图质=好却记压内容残段 未被抓 (FAIL)"; exit 1; else echo "  ⑥ 好档+压内容残段 → FAIL(预期)"; fi
# 2026-12-14 审计 P0-2：整页框只拦「标好/可用」；带 true 且标「差」的整页回退是合法交付
if node tools/collect-audit.mjs $CA/bad-fullpage --crop R1 --receipt $CA/bad-fullpage/_meta/handoff/coord-to-collect-R1-裁图-B1.json >/dev/null 2>&1; then echo "  整页框标好未被抓 (FAIL)"; exit 1; else echo "  整页框标好 → FAIL(预期)"; fi
# 复用正常的整课夹具，只在隔离副本把净图改为留有装饰的可用图。
python3 - "$CA/good" <<'PY'
from pathlib import Path
from shutil import copytree
from subprocess import DEVNULL, run
from tempfile import TemporaryDirectory
import sys

with TemporaryDirectory(prefix="collect-decor-") as temp:
    case = Path(temp) / "course"
    copytree(sys.argv[1], case)
    card = case / "_parts/R1/UNIT-1.md"
    before = "图质=好 · 图病=边:净·残:无·标:全·清:可读"
    after = "图质=可用 · 图病=边:净·残:有:装饰右下键盘底纹占1/6·标:全·清:可读"
    text = card.read_text(encoding="utf-8")
    if text.count(before) != 1:
        raise SystemExit("装饰残夹具的干净图已变化")
    card.write_text(text.replace(before, after), encoding="utf-8")
    run(["node", "tools/collect-audit.mjs", str(case)], check=True, stdout=DEVNULL)
PY
echo "  ⑥ 装饰残不降档 → 不误报"
# 2026-12-14：规则 47 不把代码里的 `=` 当算式（SQL 谓词/围栏/行内代码）
if (node skills/cs-review-check/check.mjs tools/fixtures/product-lint/good-code-eq 2>&1 || true) | grep -q "未用 LaTeX"; then echo "  47 把代码等号当纯文本公式 (FAIL)"; exit 1; else echo "  47 代码内等号 → 不误报"; fi
# 2026-12-13：切边按对象分——切装饰不降档、切正文段必差（数据库原理旧库 7 张复检）
if node tools/collect-audit.mjs $CA/bad-cut-content >/dev/null 2>&1; then echo "  ⑥ 切正文段未被抓 (FAIL)"; exit 1; else echo "  ⑥ 切正文段 → FAIL(预期)"; fi
if ! node tools/collect-audit.mjs $CA/good-cut-deco >/dev/null 2>&1; then echo "  ⑥ 切装饰被误杀 (FAIL)"; exit 1; else echo "  ⑥ 切装饰 → 不误报"; fi
if node tools/collect-audit.mjs $CA/good-empty >/dev/null 2>&1 && ! node tools/collect-audit.mjs $CA/good-empty 2>&1 | grep -q "WARN"; then echo "  空入选表（本块无图）→ exit0 且无 WARN"; else echo "  空入选表被误报 (FAIL)"; exit 1; fi
# 2026-12-19 计算机网络实测：空入选表后接「划掉记录」表，旧解析把后者当入选行报 WARN；修 parser 遇首表结束即停。
if node tools/collect-audit.mjs $CA/good-empty-then-table 2>&1 | grep -q "未落地也没写理由"; then echo "  空入选表后接划掉记录被误报 (FAIL)"; exit 1; else echo "  空入选表后接划掉记录 → 不误报"; fi
# 2026-12-19 自驱动根因：⑥图质矛盾下沉到裁图自检；④未入选图号闭环给统合块级自检（--block）。
if (node tools/collect-audit.mjs $CA/bad-crop-quality --crop R1 --receipt $CA/bad-crop-quality/_meta/handoff/coord-to-collect-R1-裁图-B1.json 2>&1 || true) | grep -q "⑥"; then echo "  crop ⑥ 图质矛盾 → FAIL(预期)"; else echo "  crop ⑥ 图质矛盾未抓到 (FAIL)"; exit 1; fi
if node tools/collect-audit.mjs $CA/bad-crop-quality --crop R1 --receipt $CA/bad-crop-quality/_meta/handoff/coord-to-collect-R1-裁图-B1.json >/dev/null 2>&1; then echo "  crop ⑥ 图质矛盾未判失败 (FAIL)"; exit 1; else echo "  crop ⑥ → exit1(预期)"; fi
if node tools/collect-audit.mjs $CA/good --block B1 >/dev/null 2>&1; then echo "  block ④ 闭环正例 → PASS"; else echo "  block ④ 正例误报 (FAIL)"; exit 1; fi
if (node tools/collect-audit.mjs $CA/warn-unlanded --block B1 2>&1 || true) | grep -q "④ B1 入选图"; then echo "  block ④ 漏图号 → FAIL(预期)"; else echo "  block ④ 漏图号未抓到 (FAIL)"; exit 1; fi
if node tools/collect-audit.mjs $CA/warn-unlanded --block B1 >/dev/null 2>&1; then echo "  block ④ 漏图号未判失败 (FAIL)"; exit 1; else echo "  block ④ → exit1(预期)"; fi
# 2026-12-20 审计 P1/P2：--block 不得在缺入选图/正文没引用时给假绿；边:切无括注按必差（fail-closed）。
if (node tools/collect-audit.mjs $CA/bad-block-nosel --block B1 2>&1 || true) | grep -q "入选图-B1.md 不存在"; then echo "  block 缺入选图 → FAIL(预期)"; else echo "  block 缺入选图仍假绿 (FAIL)"; exit 1; fi
if node tools/collect-audit.mjs $CA/bad-block-nosel --block B1 >/dev/null 2>&1; then echo "  block 缺入选图未失败 (FAIL)"; exit 1; else echo "  block 缺入选图 → exit1(预期)"; fi
if (node tools/collect-audit.mjs $CA/bad-block-noimg --block B1 2>&1 || true) | grep -q "正文未以图片语法引用"; then echo "  block 图文未引用 → FAIL(预期)"; else echo "  block 图文未引用未抓到 (FAIL)"; exit 1; fi
if node tools/collect-audit.mjs $CA/bad-block-noimg --block B1 >/dev/null 2>&1; then echo "  block 图文未引用未失败 (FAIL)"; exit 1; else echo "  block 图文未引用 → exit1(预期)"; fi
if (node tools/collect-audit.mjs $CA/bad-crop-barecut --crop R1 --receipt $CA/bad-crop-barecut/_meta/handoff/coord-to-collect-R1-裁图-B1.json 2>&1 || true) | grep -q "⑥"; then echo "  crop 边:切无括注 → FAIL(预期, fail-closed)"; else echo "  crop 边:切裸形未抓到 (FAIL)"; exit 1; fi
if node tools/collect-audit.mjs $CA/bad-dupname 2>&1 | grep -q "④b 成品名"; then echo "  跨块成品名重复 → WARN ④b(预期)"; else echo "  跨块成品名重复未被抓 (FAIL)"; exit 1; fi
if node tools/collect-audit.mjs $CA/good 2>&1 | grep -q "④b 成品名"; then echo "  good fixture 误报跨块重名 (FAIL)"; exit 1; else echo "  good fixture 无跨块重名 → 不误报"; fi
if node tools/collect-audit.mjs $CA/bad-nodecision >/dev/null 2>&1; then echo "  漏边界决策未被抓 (FAIL)"; exit 1; else echo "  漏边界决策 → exit1(预期)"; fi
if node tools/collect-audit.mjs $CA/bad-dupfig >/dev/null 2>&1; then echo "  图号重复未被抓 (FAIL)"; exit 1; else echo "  图号重复 → exit1(预期)"; fi
if node tools/collect-audit.mjs $CA/bad-unreg >/dev/null 2>&1; then echo "  裁图登记双向不符未被抓 (FAIL)"; exit 1; else echo "  登记了没切/切了没登记 → exit1(预期)"; fi
if node tools/collect-audit.mjs $CA/warn-unlanded 2>&1 | grep -q "未落地也没写理由"; then echo "  入选未落地 → WARN(预期，不计退出码)"; else echo "  warn-unlanded 未报 (FAIL)"; exit 1; fi
if node tools/collect-audit.mjs $CA/good --text R2 >/dev/null 2>&1; then echo "  文本轮（无图区）→ exit0"; else echo "  文本轮 good 误判 (FAIL)"; exit 1; fi
if node tools/collect-audit.mjs $CA/good --text R1 >/dev/null 2>&1; then echo "  文本轮出现 PNG 未被抓 (FAIL)"; exit 1; else echo "  文本轮出现 PNG → exit1(预期，细采不许裁图)"; fi
# 2026-12-20 审计 P1-2：④c 行为断言（初界命名 / 取最近 emit / 按课程筛会话），不靠字符串锚。
C4C=$(mktemp -d); cp -r $CA/good/. "$C4C"/
node -e '
const fs=require("fs"),z=require("zlib"),path=require("path");
const T=process.argv[1];
for (const r of ["R1","R2"]) { const p=path.join(T,"_meta/handoff",`collect-to-coord-${r}.json`); const d=JSON.parse(fs.readFileSync(p,"utf8")); d.created_at="2026-01-01T00:00:00.000Z"; fs.writeFileSync(p,JSON.stringify(d)); }
const want=1767225600000;
const s1=[{type:"session",agentPreset:"cs-res-collect"},
 {type:"tool/ptc-dispatch",time:want+60000,data:{name:"bash",arguments:{command:`node handoff.mjs emit R1-collect --out "${T}/_meta/handoff/collect-to-coord-R1-初界.json"`}}},
 {type:"tool/ptc-dispatch",time:want+60000+50*60000,data:{name:"bash",arguments:{command:`node handoff.mjs emit R1-collect --out "${T}/_meta/handoff/collect-to-coord-R1-补采.json"`}}},
 {type:"tool/call",time:want+61000,data:{name:"read_pdf",arguments:{pages:"1-2"}}}];
const s2=[{type:"session",agentPreset:"cs-res-collect"},
 {type:"tool/ptc-dispatch",time:want,data:{name:"bash",arguments:{command:`cd /otherwise/othercourse && node handoff.mjs emit R1-collect --out "/otherwise/othercourse/_meta/handoff/collect-to-coord-R1.json"`}}},
 {type:"tool/call",time:want+1000,data:{name:"bash",arguments:{command:"pdftotext a.pdf -"}}}];
for (const [n,ev] of [["s1",s1],["s2",s2]]) { fs.mkdirSync(path.join(T,"_sessions",n),{recursive:true}); fs.writeFileSync(path.join(T,"_sessions",n,"session.v4.jsonl.zstd"), z.zstdCompressSync(Buffer.from(ev.map(o=>JSON.stringify(o)).join("\n")+"\n"))); }
' "$C4C"
if node tools/collect-audit.mjs "$C4C" --sessions-dir "$C4C/_sessions" 2>&1 | grep -q "④c 已查 1 区（R1）"; then echo "  ④c 初界命名 + 取最近 emit + 按课程筛 → 已查(预期)"; else echo "  ④c 行为断言失败（命名/最近emit/课程筛）(FAIL)"; rm -rf "$C4C"; exit 1; fi
rm -rf "$C4C/_sessions/s1"
if node tools/collect-audit.mjs "$C4C" --sessions-dir "$C4C/_sessions" 2>&1 | grep -q "SKIP ④c R1"; then echo "  ④c 跨课会话不串台（只剩别课会话 → SKIP）(预期)"; else echo "  ④c 跨课会话串台 (FAIL)"; rm -rf "$C4C"; exit 1; fi
rm -rf "$C4C"
if node tools/collect-audit.mjs $CA/good-ppt --crop R1 --receipt $CA/good-ppt/_meta/handoff/coord-to-collect-R1-裁图-B1.json >/dev/null 2>&1; then echo "  bbox={x,y,w,h} in（ppt-crop 原样）→ exit0"; else echo "  ppt-crop 形态 bbox 被误杀 (FAIL)"; exit 1; fi
if node tools/collect-audit.mjs $CA/good --crop R1 --receipt $CA/good/_meta/handoff/coord-to-collect-R1-裁图-B1.json >/dev/null 2>&1; then echo "  裁图轮自检 → exit0"; else echo "  裁图轮 good 误判 (FAIL)"; exit 1; fi
if node tools/collect-audit.mjs $CA/bad-nobbox --crop R1 --receipt $CA/bad-nobbox/_meta/handoff/coord-to-collect-R1-裁图-B1.json >/dev/null 2>&1; then echo "  手画框（缺 bbox=）未被抓 (FAIL)"; exit 1; else echo "  缺 bbox=（手画）→ exit1(预期)"; fi
if node tools/collect-audit.mjs $CA/bad-crop --crop R1 --receipt $CA/bad-crop/_meta/handoff/coord-to-collect-R1-裁图-B1.json >/dev/null 2>&1; then echo "  裁图缺四维未被抓 (FAIL)"; exit 1; else echo "  裁图缺 图质/图病 → exit1(预期)"; fi
# 整页回退框：三层判据（第 1 层字段进退码 / 第 2 层缺字段 WARN / 第 3 层形状只 INFO）。
# 6 形态 fixture 钉住「形状判据不可靠」这件事本身——防止有人把形状重新升成判据（2026-11-26 过拟合复盘）。
if node tools/collect-audit.mjs $CA/field-nearpage --crop R1 --receipt $CA/field-nearpage/_meta/handoff/coord-to-collect-R1-裁图-B1.json >/dev/null 2>&1; then echo "  nearpage 字段整页框未被抓 (FAIL)"; exit 1; else echo "  ① 字段 nearpage=true → FAIL(预期)"; fi
if node tools/collect-audit.mjs $CA/good --crop R1 --receipt $CA/good/_meta/handoff/coord-to-collect-R1-裁图-B1.json 2>&1 | grep -q "缺 nearpage/fullpage 字段"; then echo "  ② 旧卡缺字段 → WARN(预期，不再静默走形状兜底)"; else echo "  ② 缺字段未报 (FAIL)"; exit 1; fi
# 合法退路：--split --no-merge 后仍取不到紧框，卡上按 persona 记「无图：pN · 原因 · 理由」，不落盘也要能发 R5。
REJ_TMP=$(mktemp -d)
cp -a $CA/good "$REJ_TMP/course"
python3 - "$REJ_TMP/course" <<'PY'
from pathlib import Path
import sys
root = Path(sys.argv[1])
card = root / "_parts/R1/UNIT-1.md"
old = "[图] 图号=R1-U1-f1 · p3 · 图型=树 · 节点=A,B · 边=A→B · 圈号=①② · 归属=正文图 · 文件=FIG-3-1.png · 裁剪=已裁 · 图质=好 · 图病=边:净·残:无·标:全·清:可读 · bbox=52,180,648,240 pt"
new = "[图] 图号=R1-U1-f1 · p3 · 归属=正文图 · 无图：p3 · 整页照片 · 拆分后仍取不到紧框"
text = card.read_text(encoding="utf-8")
if text.count(old) != 1: raise SystemExit("裁图夹具已变化")
card.write_text(text.replace(old, new), encoding="utf-8")
(root / "_parts/R1/FIG-3-1.png").unlink()
PY
REJ_OUT=$(node tools/collect-audit.mjs "$REJ_TMP/course" --crop R1 --receipt "$REJ_TMP/course/_meta/handoff/coord-to-collect-R1-裁图-B1.json" --json) || { echo "  无图退路被误拦 (FAIL)"; rm -rf "$REJ_TMP"; exit 1; }
python3 -c 'import json,sys; d=json.loads(sys.argv[1]); assert d["failed"]==1 and d["cropped"]==0 and not d["fails"], d' "$REJ_OUT"
echo "  无图：pN 合法退路 → failed 1 / cropped 0 / exit0"
sed -i 's/ · 无图：p3 · 整页照片 · 拆分后仍取不到紧框//' "$REJ_TMP/course/_parts/R1/UNIT-1.md"
if node tools/collect-audit.mjs "$REJ_TMP/course" --crop R1 --receipt "$REJ_TMP/course/_meta/handoff/coord-to-collect-R1-裁图-B1.json" >/dev/null 2>&1; then echo "  没裁又无退路说明未拦 (FAIL)"; rm -rf "$REJ_TMP"; exit 1; else echo "  没裁且无退路说明 → exit1(预期)"; fi
rm -rf "$REJ_TMP"
for fx in shape-page-h shape-wide-band; do
  if node tools/collect-audit.mjs $CA/$fx --crop R1 --receipt $CA/$fx/_meta/handoff/coord-to-collect-R1-裁图-B1.json >/dev/null 2>&1; then echo "  ③ $fx → INFO 不进退码(形状判据不可靠，只当提示)"; else echo "  ③ $fx 把形状当判据 (FAIL)"; exit 1; fi
done
for fx in shape-page-v shape-offset12 shape-tight shape-left-thin; do
  if node tools/collect-audit.mjs $CA/$fx --crop R1 --receipt $CA/$fx/_meta/handoff/coord-to-collect-R1-裁图-B1.json >/dev/null 2>&1; then :; else echo "  ③ $fx 被形状误杀 (FAIL)"; exit 1; fi
done
echo "  ③ 竖版整页/偏12pt/紧凑框/贴左框 → 一律不报（形状判据已知漏误，见 fixture 注释）"
# x=4 紧框不误杀（审计 P0：x≤8 形状判会误杀贴左紧框——fixture 用 w/h<1.2 的竖版紧框）
VERT_TMP="$TMP_ROOT/good-vert"
cp -a $CA/good "$VERT_TMP"
sed -i 's/bbox=52,180,648,240 pt/bbox={"x":4,"y":10,"w":300,"h":420} pt/' "$VERT_TMP/_parts/R1/UNIT-1.md"
if node tools/collect-audit.mjs "$VERT_TMP" --crop R1 --receipt "$VERT_TMP/_meta/handoff/coord-to-collect-R1-裁图-B1.json" >/dev/null 2>&1; then echo "  x=4 竖版紧框不被误杀 → exit0"; else echo "  紧框被误杀 (FAIL)"; exit 1; fi

mkdir -p "$TMP_ROOT/no-parts"; if node tools/collect-audit.mjs "$TMP_ROOT/no-parts" >/dev/null 2>&1; then echo "  无 _parts/ → 跳过(exit0, 清场后收工)"; else echo "  无 _parts/ 误报 (FAIL)"; exit 1; fi

fi
if want hw; then
echo "== 11a) hw-lint 回归（带小问题号 2.19(2) 等）=="
node tools/hw-lint.test.mjs || exit 1

echo "== 11) 作业线答案形态校验器（hw-lint） =="
HL=tools/fixtures/hw-lint
for f in bad-noqno bad-taskno bad-double bad-note bad-md bad-fence bad-list; do
  if node tools/hw-lint.mjs $HL/$f.md >/dev/null 2>&1; then echo "  $f 未被抓 (FAIL)"; exit 1; else echo "  $f → HARD(预期)"; fi
done
if node tools/hw-lint.mjs $HL/bad-long.md --type 简答 >/dev/null 2>&1; then echo "  简答超行未被抓 (FAIL)"; exit 1; else echo "  bad-long(简答) → HARD(预期)"; fi
for f in good-num good-dotqno good-note-legal good-plain; do
  if node tools/hw-lint.mjs $HL/$f.md >/dev/null 2>&1; then echo "  $f → PASS"; else echo "  $f 误报 (FAIL)"; exit 1; fi
done
if node tools/hw-lint.mjs $HL/bad-long.md >/dev/null 2>&1; then echo "  bad-long(非简答) → PASS(预期，不误杀)"; else echo "  bad-long 非简答误报 (FAIL)"; exit 1; fi
if node tools/hw-lint.mjs $HL/good-code.md --type 编程 >/dev/null 2>&1; then echo "  good-code(编程) → PASS(豁免标题/列表)"; else echo "  good-code 误报 (FAIL)"; exit 1; fi
if node tools/hw-lint.mjs $HL/good-num.md --no 2 >/dev/null 2>&1; then echo "  --no 不符未被抓 (FAIL)"; exit 1; else echo "  题号与 --no 不符 → HARD(预期)"; fi
if node tools/hw-lint.mjs $HL/bad-fullwidth.md 2>&1 | grep -q "WARN 1"; then echo "  全角字符 → WARN(预期)"; else echo "  全角 WARN 不符 (FAIL)"; exit 1; fi
if node tools/hw-lint.mjs $HL/bad-twoq.md 2>&1 | grep -q "R8"; then echo "  一文件多题 → WARN(预期，不再误杀多步答案)"; else echo "  R8 未报 (FAIL)"; exit 1; fi
if node tools/hw-lint.mjs $HL/good-steps.md --no 1 >/dev/null 2>&1; then echo "  多步答案(带 --no) → PASS(不误杀)"; else echo "  多步答案误杀 (FAIL)"; exit 1; fi
if node tools/hw-lint.mjs $HL >/dev/null 2>&1; then echo "  目录模式把坏样本放行 (FAIL)"; exit 1; else echo "  目录模式 → 有 HARD 即 exit≠0(预期)"; fi

echo "== 11b) 演练材料生成器（sim-hw：造得出一份合规 HW-job）=="
SIM_WS="$(mktemp -d)"
if SIM_OUT=$(node tools/sim-hw.mjs "$SIM_WS" --questions 3 2>/dev/null) && node tools/handoff.mjs check HW-job "$SIM_OUT" >/dev/null 2>&1; then
  echo "  sim-hw 产出 HW-job → check PASS"
else
  echo "  sim-hw 产出不合规 (FAIL)"; rm -rf "$SIM_WS"; exit 1
fi
# --file：生成「附件给路径」的真跑材料（不预造 job）——附件文件存在且非空、触发行齐全
SIMF_WS="$(mktemp -d)"
SIMF_OUT=$(node tools/sim-hw.mjs "$SIMF_WS" --file 2>/dev/null || true)
SIMF_X="$(echo "$SIMF_OUT" | sed -n '2p')"; SIMF_Y="$(echo "$SIMF_OUT" | sed -n '3p')"
if echo "$SIMF_OUT" | grep -q '从文件输出到文件' \
   && echo "$SIMF_OUT" | grep -q 'f1为X资料' \
   && [ -s "$SIMF_X" ] && [ -s "$SIMF_Y" ]; then
  echo "  sim-hw --file 产出附件路径+触发行 → ok"
else
  echo "  sim-hw --file 产出不合规 (FAIL)"; rm -rf "$SIM_WS" "$SIMF_WS"; exit 1
fi
rm -rf "$SIM_WS" "$SIMF_WS"

fi
if want res; then
echo "== 11c) 演练材料生成器（sim-res：造得出能覆盖新分支的资料线材料）=="
SIMR_WS="$(mktemp -d)"
SIMR_OUT=$(node tools/sim-res.mjs "$SIMR_WS" 2>/dev/null || true)
SIMR_COURSE="$(echo "$SIMR_OUT" | sed -n '2p')"
SIMR_PDFS=$(ls "$SIMR_COURSE/_source/"*.pdf 2>/dev/null | wc -l)
if [ "$SIMR_PDFS" -eq 2 ] && echo "$SIMR_OUT" | grep -q '整理资料 模拟测试'; then
  echo "  sim-res 产出 2 份课件 + 触发行 → ok"
else
  echo "  sim-res 产出不合规 (FAIL)"; rm -rf "$SIMR_WS"; exit 1
fi
# 关键页位必须落在设计的位置（p4 紧框 / p7 nearpage / p12 撞车页 / p15 步骤图）——
# 页位漂移会让「跨块成品名撞车」这类场景造不出来，演练就测不到东西。
# 规模刻意压到 2 讲 × 16 页 = 32 页（旧版 3×36=108 页实测 65 分钟，只为验流程不值）。
SIMR_P1="$(ls "$SIMR_COURSE/_source/"第1讲-*.pdf | head -1)"
SIMR_TOT=$(pdfinfo "$SIMR_P1" | awk '/^Pages/{print $2}')
if [ "$SIMR_TOT" = "16" ]; then echo "  每讲 16 页（页位可控）→ ok"; else echo "  页数漂移 ${SIMR_TOT}≠16 (FAIL)"; rm -rf "$SIMR_WS"; exit 1; fi
SIMR_FIG() { mkdir -p "$SIMR_WS/o$1"; node tools/pdf-figure.mjs --pdf "$SIMR_P1" --pages "$1" --out "$SIMR_WS/o$1" 2>/dev/null | tail -1; }
if SIMR_FIG 4 | grep -q '"figure":true' && ! SIMR_FIG 4 | grep -q '"nearpage":true'; then echo "  p4 紧框小图（figure=true，非 nearpage）→ ok"; else echo "  p4 未产出紧框图 (FAIL)"; rm -rf "$SIMR_WS"; exit 1; fi
if SIMR_FIG 7 | grep -q '"nearpage":true'; then echo "  p7 整页图 nearpage=true → ok（覆盖分流分支）"; else echo "  p7 未标 nearpage (FAIL)"; rm -rf "$SIMR_WS"; exit 1; fi
if SIMR_FIG 12 | grep -q '"figure":true'; then echo "  p12 撞车页有图 → ok（各讲同页各异）"; else echo "  p12 无图 (FAIL)"; rm -rf "$SIMR_WS"; exit 1; fi
if SIMR_FIG 15 | grep -q '"figure":true'; then echo "  p15 步骤图 → ok（覆盖 stepfig）"; else echo "  p15 步骤图未被检出 (FAIL)"; rm -rf "$SIMR_WS"; exit 1; fi
rm -rf "$SIMR_WS"

fi
if want hw; then
echo "== 12) 作业线题号对账（hw-reconcile） =="
node tools/hw-reconcile.test.mjs || exit 1

echo "== 12b) 文件目标交付形态（hw-deliver-check）=="
node tools/hw-deliver-check.test.mjs || exit 1

echo "== 12b-2) 派工前题号门禁 + 外壳修复（hw-shell）=="
node tools/hw-shell.test.mjs || exit 1

fi
if want core; then
echo "== 12c) 调试驱动判据（preset-driver 纯函数：回执过滤 / 目录发现 / 成品识别 / 漂移方向）=="
# 纯函数单测：不起 dsh 进程、不碰真实工作区（临时目录），因此可放进一键验收。
node tools/preset-driver.test.mjs || exit 1

fi
if want ob; then
echo "== 12d) 开卷线自驱动纯函数（ob-line：解析 / 清场复制校验 / 白名单）=="
node tools/ob-line.test.mjs || exit 1
# 模拟演练材料必须被 ob-ingest 真吃（「加了」≠「有人传」）
node tools/sim-ob.mjs --selftest || exit 1
# 归因器：把耗时拆成契约/流程/规模三类，防「砍材料掩盖缺陷」
node tools/sim-ob-audit.mjs --selftest || exit 1

fi
if want core; then
echo "== 10) 门禁存活 ==="
bash tools/gate-survival.sh || exit 1

fi
if [ -z "$LINE" ]; then
  echo "ALL CHECKS PASSED scope=full"
else
  echo "CHECKS PASSED scope=$LINE"
fi
