#!/usr/bin/env bash
# 门禁存活检查：下洗/重构后确认「必须存在的判据」没被删掉，并扫陈旧词。
# 用途：防止"为压缩而删质量"。缺一条即失败。只查存在性，不判断写得好不好。
set -uo pipefail
SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"   # 自检读自己的正文：$0 在 `bash ../tools/x.sh` 形态下会失效（审计 P1）
cd "$(dirname "$0")/.."
P=cordis.patch.yml
GATE_SCOPE="${CHECK_SCOPE:-full}"
case "$GATE_SCOPE" in
  full|hw|res|ob|dev) ;;
  *) echo "  ✗ 未知 CHECK_SCOPE: $GATE_SCOPE（应为空/full/hw/res/ob/dev）"; exit 2 ;;
esac
CUR_SCOPE=core
scope(){ CUR_SCOPE="$1"; }
in_scope(){ [ "$GATE_SCOPE" = full ] || [ "$CUR_SCOPE" = core ] || [ "$GATE_SCOPE" = "$CUR_SCOPE" ]; }
# 精确 persona 块切片：锚点只认对应预设的 prefix 正文，不扫整份 cordis.patch.yml（历史文本不得冒充锚点）
PB_TMP="$(mktemp -d)"
trap 'rm -rf "$PB_TMP"' EXIT
persona_block(){
  awk -v id="$1" '
    index($0, "- id: " id) > 0 { in_preset=1; next }
    in_preset && /^              prefix: \|/ { in_persona=1; next }
    in_persona && /^          - id: / { exit }
    in_persona { print }
  ' "$P" > "$PB_TMP/$2"
}
persona_block preset-cs-dev UNIV_PERSONA
persona_block preset-cs-res-coord RES_ENTRY_PERSONA
persona_block preset-cs-ob-coord OB_ENTRY_PERSONA
UNIV="$PB_TMP/UNIV_PERSONA"
RES_ENTRY="$PB_TMP/RES_ENTRY_PERSONA"
OB_ENTRY="$PB_TMP/OB_ENTRY_PERSONA"
fail=0
miss(){ echo "  MISSING: $1"; fail=1; }
PASSED=0
SKIPPED=0
has(){ if ! in_scope; then SKIPPED=$((SKIPPED+1)); return 0; fi; if grep -Fq -- "$1" "$2"; then PASSED=$((PASSED+1)); else miss "$1  ($2)"; fi; }
# 反向判据：这些东西**不许**出现在 persona 里——把某门课的内容写成封闭名单，
# 换课就会静默跳过整项检查（放跑）；事故数字写成判据，会让复核只盯那个数字。
# 第三参可覆盖提示语（已移除旧触发词的逆守卫用它注明原因），缺省保持原有文案。
hasnot(){ if ! in_scope; then SKIPPED=$((SKIPPED+1)); return 0; fi; if grep -Fq -- "$1" "$2"; then echo "  LEAK: 出现「$1」($2) —— ${3:-课程内容/事故数字不得写进判据，归 cs-lessons}"; fail=1; else PASSED=$((PASSED+1)); fi; }

echo "== 10) 门禁存活 =="
# —— 通用 persona 与两条统一生产入口：正锚 + 已移除旧触发词逆守卫（精确块，不扫历史文本）
scope core
has '开场：声明负责线' "$UNIV"
has '更新发布包' "$UNIV"
has '规范轴 + 目标轴都要报' "$UNIV"
has '本线子集 + 共用核心全绿＝本线自验通过' "$UNIV"
has '发布、队尾审计与责任审计仍跑全量' "$UNIV"
has '唯一基线根' dev-skills/cs-dev-line-res/SKILL.md
has '整理 <课程>；<启用debug>；<自然语言额外要求>' "$RES_ENTRY"
has '整理 <课程>；<启用debug>；<自然语言额外要求>' "$OB_ENTRY"
hasnot '下洗 / 优化更新一遍'                    "$UNIV" '已移除的旧触发词不得回流'
hasnot '生成预设结构图 / 看预设怎么跑'            "$UNIV" '已移除的旧触发词不得回流'
hasnot '验证改动生效 / 跑一轮线路拿机检结论'        "$UNIV" '已移除的旧触发词不得回流'
hasnot '整理资料 / 采集课件 / 复习资料'            "$UNIV" '已移除的旧触发词不得回流'
hasnot '下洗 / 优化更新一遍'                    "$RES_ENTRY" '已移除的旧触发词不得回流'
hasnot '生成预设结构图 / 看预设怎么跑'            "$RES_ENTRY" '已移除的旧触发词不得回流'
hasnot '验证改动生效 / 跑一轮线路拿机检结论'        "$RES_ENTRY" '已移除的旧触发词不得回流'
hasnot '整理资料 / 采集课件 / 复习资料'            "$RES_ENTRY" '已移除的旧触发词不得回流'
hasnot '下洗 / 优化更新一遍'                    "$OB_ENTRY" '已移除的旧触发词不得回流'
hasnot '生成预设结构图 / 看预设怎么跑'            "$OB_ENTRY" '已移除的旧触发词不得回流'
hasnot '验证改动生效 / 跑一轮线路拿机检结论'        "$OB_ENTRY" '已移除的旧触发词不得回流'
hasnot '整理资料 / 采集课件 / 复习资料'            "$OB_ENTRY" '已移除的旧触发词不得回流'
# —— 从通用 persona 迁到线别 skill 的锚点（ticket 01 / 2026-12-16 入口路由）
scope dev
has '清场开测 <内容>'         dev-skills/cs-dev-line-dev/SKILL.md
has '更新发布包（发布同步）'   dev-skills/cs-dev-line-dev/SKILL.md
has '责任审计派发'             dev-skills/cs-dev-line-dev/SKILL.md
has '新增线路（加法）机械步骤' dev-skills/cs-dev-line-dev/SKILL.md
scope hw
has '清场开测 <作业>'         dev-skills/cs-dev-line-hw/SKILL.md
has '基线只搬不读'             dev-skills/cs-dev-line-hw/SKILL.md
has 'baselines/作业线/<作业>' dev-skills/cs-dev-line-hw/SKILL.md
has '收工评估第一动作＝并行派成品评估' dev-skills/cs-dev-line-hw/SKILL.md
has '每份作业一份'             dev-skills/cs-dev-line-hw/SKILL.md
has '不手改 `答案/*.md`'       dev-skills/cs-dev-line-hw/SKILL.md
scope res
has '入口路由由我按当时可用组决定' dev-skills/cs-dev-line-res/SKILL.md
has 'request/header'          dev-skills/cs-dev-line-res/SKILL.md
has '清场开测 <课程>'         dev-skills/cs-dev-line-res/SKILL.md
has '基线只搬不读'             dev-skills/cs-dev-line-res/SKILL.md
has 'baselines/资料线/<课程>' dev-skills/cs-dev-line-res/SKILL.md
has '留采集和分块'             dev-skills/self-drive-res/SKILL.md
has '不手改成品'               dev-skills/self-drive-res/SKILL.md
has '资料线自驱动'             dev-skills/cs-dev-line-res/SKILL.md
has '收工评估第一动作＝并行派成品评估' dev-skills/cs-dev-line-res/SKILL.md
has '队尾派一次责任审计'       dev-skills/cs-dev-line-res/SKILL.md
scope ob
has 'request/header'          dev-skills/cs-dev-line-ob/SKILL.md
has '清场开测 <科目>'         dev-skills/cs-dev-line-ob/SKILL.md
has '基线只搬不读'             dev-skills/cs-dev-line-ob/SKILL.md
has '队尾派一次责任审计'       dev-skills/cs-dev-line-ob/SKILL.md
has '队尾派一次责任审计'       dev-skills/self-drive-ob/SKILL.md
scope core

# —— 派发与协作纪律
has '派发消息正文只有一行' $P
scope hw
# —— 作业线回执化与机械校验（2026-11-22）
has '答案写在文件里'        $P
has 'hw-lint'              $P
has 'hw-reconcile'         $P
has '并行决策'             $P
scope core
# —— 固定地点依赖与基线隔离（2026-11-22 · 插件化前扫仓）
has 'DSH_PROFILE_DIR:?'     $P
hasnot '/home/blorg/dsh-workspaces' $P
hasnot 'node tools/handoff.mjs'     $P
hasnot 'process.env.DSH_'           $P
# —— 基线唯一根与两线分开（见上方按线别 scope 的锚点；唯一基线根钉在资料线 skill ②，事故叙述留教训开发线分片）
scope hw
# —— 唤醒纪律（2026-11-22 · 结算是一次性快照，中间层不得派完即结束）
has '派完工人不得结束回合'   $P
has '派完复核不得结束回合'   $P
has 'send_message'           $P
hasnot '等各协调层报告陆续回来' $P
has '1800000'                 $P
has '唯一允许结束回合的时刻'   $P
has '只能写 `部分` 或 `待人工`' $P
has 'C9 状态与证据不符'        tools/hw-reconcile.mjs
has 'C10 完成但无写入证据'     tools/hw-reconcile.mjs
has '末步不要给解析层发'      $P
hasnot '同时在两条通道'        $P
has '不把原页、原图交给下游'    $P
has '你不看图' 'cordis.patch.yml'                $P
has 'C11 越权'                   tools/hw-reconcile.mjs
# —— 作业线入口二维化：来源×目标（2026-11-23）
has '从<来源>输出到<目标>' $P
has '来源=网页' $P
has '来源=文件' $P
has '交付/<任务>' $P
has 'delivery=网页' $P
has '交付形式' $P
has 'word_create' $P
has 'pdftotext' $P
has '路径读不到' $P
has '作业名：' $P
has 'cs-hw-attach-fetch' $P
has 'cs-hw-grade' $P
has 'subagent_hwgrade' $P
has 'D-hwgrade' $P
has 'R-hwgrade' $P
has '不重算答案' $P
has 'ananas/status' skills/cs-hw-attach-fetch/SKILL.md
has '多个候选附件不猜' $P
has '未授权就标缺' $P
has 'debug 已在回执' $P
has '首行是并行决策行' $P
has '收口: 实际Xm/预算Ym' $P
has 'hw-reconcile` 不归你跑' $P
has 'hw-deliver-check' $P
has '交付清单.txt' $P
has '只交图源码，不交位图' $P
has '最小实现（硬' $P
has 'budget_time' $P
has 'budget_chars' $P
has '题包预算是软约束' $P
has '代码附在报告末尾' $P
has '删掉之后题面要求的答案是否仍然完整' $P
has '软指标：疑似超范围' $P
has '报告类交 PDF 一份' $P
has '每组 `budget_time`' $P
has '纯图页' $P
has '纯图页（0 字）' tools/hw-deliver-check.mjs
has 'md 表格未渲染' tools/hw-deliver-check.mjs
has '附录代码缺失' tools/hw-deliver-check.mjs
has '交付件符合性（硬' $P
has '出件 sha 绑定' $P
has '禁止在 `交付/`、`答案/` 内产生任何文件' $P
has 'Gdpi=240' $P
has '图源码归工人、渲染归 hw-render' $P
has '重派前成本分诊' $P
has '内容错还是外壳错' $P
has 'hw-task-gate.mjs' $P
has 'hw-shell-fix.mjs' $P
has '一组外壳错→全量重派' $P

has '-superseded' $P
has '同一题只留一份现行稿' $P

has '渲染唯一入口＝`hw-render`（硬）' $P
has '禁自写 HTML/CSS/docx 模板加任何装饰' $P
has '位图只允许出现在 docx 分支' $P
has '位图分辨率不足' tools/hw-deliver-check.mjs
has '成品字数比答案源' tools/hw-deliver-check.mjs
has '只转印不重写' $P
has 'fig=true' $P
has '明写画/时空图' $P
has '_作业台账.md' $P
has '两者冲突以 stem 为准' $P

has '复验语法' $P
has '五个内容字段' $P
has "'read_image'" filters/tool-filter.mjs
has '不得自己加画图' $P
has '内容与网页目标**完全一致**' $P
has '软指标：篇幅疑似膨胀' $P
has '清单外文件' tools/hw-deliver-check.mjs
has '一份题面包只 emit 一次' $P
has 'C12 漏复核' tools/hw-reconcile.mjs
has 'C13 WARN 预算未核' tools/hw-reconcile.mjs
has 'C14 WARN 预算未下沉' tools/hw-reconcile.mjs
has '复核包与目标无关' $P
has '是交付契约' $P
has 'extractNo'                  tools/hw-lint.mjs
has '首行括注只写记号/论域/常项约定' $P
has '格式（F 轴）由脚本判、不由你判' $P
has '`fmt=未判`（或没跑过）→ `c=und`' $P
has '两种目标都跑' $P
has '收口前跑一次对账'      $P
has '文件即唯一真相源'      ../docs/adr/0001-作业线答案落文件-文件即真相源.md
has '禁 bash heredoc'      $P
has '判死活只认活动信号'    $P
has 'list_agents'          $P
has '块状态取对应行的「可交付」' $P
scope res
# —— 分区与采集
has '按页数装桶'           $P
has '区数看页数，不看文件数' $P
has '不探测切点'           $P
has '章是原子'             $P
has '切点取中点、吸附节界' $P
has '不许出现零星区'       $P
has '一区可跨多份课件'     $P
has '重叠只加在同一份课件的切点上' $P
has '均衡是引导，不是闸门' $P
has '最重÷最轻 ≤2.0（引导值' $P
has '概览即到、随即细采'   $P
has '建议边界'             $P
has '边界定界'             $P
hasnot '先剥母版'          $P
hasnot '切点核验'          $P
hasnot '用满并行额度'      $P
has '任务区划分.md'        $P
has '采集成果复用（只认清场落的标记）' $P
has '收工评估'             $P
has '只留最近一槽'         dev-skills/measure-run/SKILL.md
has '每份任务各自一槽'      dev-skills/measure-run/SKILL.md
has '出现次数＝任务份数'    dev-skills/self-drive-res/SKILL.md
has 'queue.plan'            dev-skills/self-drive-res/SKILL.md
has 'item.done'             dev-skills/self-drive-res/SKILL.md
has '课程名对不上课程目录'  tools/self-drive-log.mjs
has '介入续跑'              dev-skills/self-drive-res/SKILL.md
has '只能写 `FAIL`（未裁定）' $P
has 'receipt-crosscheck'     $P
has '台账没回写'             $P
has 'F2 必须带 `debug`'      $P
has '协调只收不代写'         $P
has '禁止一题一批串行'       $P
has '不得写 `复习资料/…`'    $P
has '定稿命名'               $P
has 'product_sha'          $P
has '未核不能计 PASS'         $P
has '只当存在性门禁'       $P
has '修过 ≠ 修好'          $P
has 'fs 写已结构性关闭'     $P
has '单轮免确认须两半证据' $P
has '一张卡一个文件'       $P
has '单次 ≤6KB'            $P
has '抽取归采集员'         $P
has '扩展资料跟章走'        $P
hasnot '配套材料/横向元信息各自成区' $P
has 'emit 与 send 同刻成对完成' $P
has '没有行＝你漏记'       $P
has '即可调（客观事实'      $P
has '去重键＝完整路径'      $P
has '禁止「进行中」进度播报' $P
has '不读图、不回源看图'    $P
has '符号写法'              $P
has 'emit | kind='          skills/cs-debug-format/SKILL.md
# —— 立块与统合
has '块 ≠ 章'              $P
has '每个单元'             $P
has '有天然对比对象才给非例' $P
has '考试要考生自己画的树/图'   $P
has '禁大段散文'           $P
has '考点清单-<块>'        $P
# —— 解题与复核
has '题面只认课件事实，保持原数值与条件'       $P
hasnot '可按课件同类题型扩写变式'  $P
has '观察 vs 判断'          $P
has '不产表格'              $P
has 'F3-solve.stem` 是**必填字段**' $P
has '可续聊'               $P
has '代回验算'             $P
has '条件不弱化'           $P
has '课件编号照抄'         $P
has '未证强断言'           $P
has '自检-<块>.md'        $P
has '承接上文'             $P
has '知识骨架 DAG'         $P
has '学习路径必须与正文同序' $P
has '硬判据（七项，'         $P
has 'phase=确认'           $P
# —— 收口与事实
has 'HARD>0 退回该块改'     $P
has '你是闸门，不是内容审核' $P
# —— 横向源与卡片调度
has 'src_kind'             $P
has '横向源清单'           $P
has '派发前置条件（硬'     $P
has '禁止提前派'           $P
has '卡区校验'             $P
has '横向源信号卡'         $P
# —— 体例与呈现（数据库首跑暴露）
has '块首**固定三节**'      $P
has '进了入选表就优先贴原图' $P
has '表格逐格核'           $P
# —— 重构留痕（第二轮下洗补入）
has '重构四步'             $P
has '重构说明-<块>.md'     $P
has '覆盖虚报'             $P
has '卡片实质错误'         $P
# —— 复核瘦身与去重复核查（第三轮，数据库二跑实测）
has '兜底抽样（按块规模'    $P
has '不扩样'               $P
has '开工（两行预算'       $P
has 'scope-audit.mjs'      $P
has '--product'            $P
has '按块分段'             $P
has '整目录跑一次'           $P
has '确认轮不重跑'         $P
has '一一对应'             $P
has '三列简写'             $P
# —— 反过拟合：判据里不得出现「某门课的内容名单」与「事故数字」
hasnot '合一/归结/Skolem'   $P
hasnot 'B/B+ 树'            $P
hasnot '博弈树/搜索树'       $P
hasnot '21 格并成 13 格'     $P
hasnot 'B 树索引图被文字描述替代' $P
has 'N/A：<项>｜原因'        $P
has '在本包理解为'           $P
has '界外说明＝噪声'         $P
# —— 非 PDF 源与额外资料（早期一轮首跑前的预置）
has '格式归一'             $P
has 'soffice -env:UserInstallation' $P
has '额外资料清单'         $P
has '例题源'               $P
has '禁自拟题'             $P
has '以课件答案为准'       $P
has 'F3-solve.answer'       $P
has '例题带答案/步骤'       $P
has '禁手写 JSON'           $P
has '非空、且只放回执绝对路径'     $P
has '每节有承接'             $P
has '写前四问'               $P
# 下洗核心：根因不补丁 / 主动暴露（2026-11-24 加入）。锚的是**判据句**，不是由来叙述。
has '根因，不补丁（硬）'     $P
# 派发纪律（2026-11-24）：审计是重型角色，未授权不派、授权只顶一次。
has '未授权不派（硬）'       $P
has '授权只顶一次（硬）'     $P
has '主动暴露潜在问题（硬）'  $P
has '根因与复发（防打补丁'    $P
has '半份证据要当缺陷报'      $P
# 生产链路独立保证质量（2026-11-24）：跨块引用带标题 + 协调只认脚本输出 + 抽核标覆盖度。
has '跨块引用必须「节号＋标题」成对（硬）' $P
has '跨块引用核对（只认脚本输出，不读正文）' $P
has '这是抽核不是全量'        $P
has '门禁体检'               $P
has '有行为兜底才可删'       $P
has 'figs_pending'         $P
has '重复劳动'              $P
has '呈现方式（不展示写作提示）' $P
has '课件未给答案'           $P
has '例题块豁免'       $P
has '按内容判'               $P
has '每个成品例题须有 `F3-solve` 派单支撑'         $P
has '补卡（撤源后的唯一退路）' $P
has '块设计单'               $P
has '异常恢复只走一条路'     $P
has '续跑中'                 $P
has '落图（本层负责）'       $P
has '只记复杂或抽象的图'   $P
has '裁剪=已裁'              $P
has 'ppt-crop.mjs'           $P
has 'pdf-figure.mjs'         $P
has '引用块承载最易失分点'   $P
has '\tag{n}'               $P
has '整页框是硬停'              skills/cs-review-write/SKILL.md
has '题干最多一张题面图'     $P
has '单块目标 ≤8 张'             $P
has '逐张贴到第 n 步'         $P
has '同拓扑页必须切图'       $P
has '回填卡（硬）'         $P
has '原图可得就必须贴原图'     $P
has '再试读关键信息'     skills/cs-review-write/SKILL.md
has '不收的图（切之前先过'     $P
has '本题所需一次给全'       $P
# —— 图归属与 F3.figures 必填（2026-11-22：图没人标归属 → 统合填不出 figures → 解题自找图）
has '保留原图号与 `归属=`'   $P
has '全课不许重'           $P
has 'allowNone: true'       tools/handoff/schemas.mjs
has 'isNoneOnly'             tools/handoff/engine.mjs
has '只能单独出现'            tools/handoff/engine.mjs
has '题面图的卡'              tools/stepfig-audit.mjs
has '越权引图'               tools/receipt-crosscheck.mjs
has 'figures/INDEX.md'       $P
has '图片不存在'             tools/product-lint.mjs
has '每节一行考法'           $P
has '紧贴上一段'             tools/product-lint.mjs
has '阻塞需上级决策'          $P
has '（概念题）'             $P
has '例题体例'               $P
has '同题只展开一次'         $P
has '对卡片自查，不读源'     $P
has '凡进成品的题都派解题'   $P
has '含 1 题和概念题'     $P
# —— 子代理唤醒机制（2026-11-22：统合提前结束回合 → 下级结算投不到 → 整块空转 70min）
has '派完解题／复核不得结束回合'  $P
has '投不到你手上'            $P
has '代理侧唯一能叫起已拆除代理的通道' $P
has '下级没回音时（机械判'     $P
has '发完 `阻塞：` 不要结束回合' $P
has '后台子代理回合间空转'    tools/wake-stall.mjs
has '回执已落盘 → 说明它干完了只是通知没到' $P
has '**考法**：'               $P
has '概览轮不产单元卡'        $P
has '不回源重渲，也不用 `magick`/`convert` 或派生图' $P
has '的 `prompt` 也只放这条路径' $P
has '起疑不等于你有取证权'      $P
has '采集员的唤醒只发生在两处'    $P
has '结构图写完要回读核对'        $P
has '没被 00 链到'               skills/cs-review-check/check.mjs
has '易学三件'               $P
has '卡片即事实'             $P
has '表格要逐格'             $P
has '不得整段照抄'         $P
has 'EX-*.md'              $P
# —— 采集流三段式（2026-11-23：概览直投 · 文本先完成 · 入选图驱动裁图）
has '边界决策'             $P
has '文本卡全部完成'       $P
has '入选图'               $P
has '贴图步'               $P
has '裁图轮'               $P
has '缩界不删卡'           $P
has 'F5-fig'               $P
has 'R5-fig'               $P
has 'collect-audit'        $P
# —— R5 效率与裁图质量（2026-11-23 实测二跑：单图高频回看 + 手画框）
has 'nearpage'             $P
has '看图预算（软 4 / 硬 10）' $P
has '不许手画 `-crop WxH+X+Y`' $P
has '看—写配对'            $P
has '开工先加载 `cs-review-write`' $P
has 'bbox='                tools/collect-audit.mjs
has 'nearpage'             tools/pdf-figure.mjs
has '文件在不在＝机械事实' $P
has '裁图轮'               skills/cs-review-write/SKILL.md
has '入选表'               skills/cs-review-assemble/SKILL.md
# —— PTC 试点：采集员裁图轮改走 run_code（2026-11-23 探针实测）
# 这三条是**结构性事实**，无机械测试可覆盖（图不进程序、禁 node:fs 直裁、executor 唯一），
# 故按「有行为测试就别加锚」的反面：没有测试兜底的才加锚。
has '图不进程序'            $P
has '禁程序内'              $P
has '本层只有 `run_code` 能直接调' $P
has 'executor 每预设至多 1 个' tools/preset-lint.mjs
# —— 本轮收工评估查出的两条 P1（有 fixture 兜底，只锚 persona 侧措辞）
has '改一条断言前先全篇定位' $P
has '成品名带区号'          skills/cs-review-assemble/SKILL.md
# —— 演练材料必须覆盖本次改动（2026-11-23：旧「模拟测试课」12 页 1 图测不到新分支）
has '先演练，再实测'        dev-skills/measure-run/SKILL.md
# —— 采集员绕开结构化解析必须留痕（2026-11-23 演练：R1 75 次 pdftotext / 0 次 read_pdf，回执未记）
has '绕过结构化解析'        cordis.patch.yml
has '承诺的标注记号'        tools/product-lint.mjs
has '绕过结构化解析未留痕'  tools/collect-audit.mjs
# —— 渲染层与 INDEX 登记（2026-11-21 新增，均有 fixture 兜底）
has '裸 * 被当强调'          tools/product-lint.mjs
has '登记失真'              tools/product-lint.mjs
has '按 #### 子节'           tools/product-lint.mjs
has '拼串'                  tools/product-lint.mjs
has '运算式里的乘号别裸写'   $P
has '正文混入/标签切掉'           skills/cs-review-write/SKILL.md
# —— 资料线自驱动（2026-11-24 试点；队列协议与清场判据必须在盘上）
has 'self-drive-res'        dev-skills/measure-run/SKILL.md
has '复制失败就中止'        tools/lib/res-line.mjs
has 'res-real'              dev-skills/self-drive-res/SKILL.md
has '附加要求'              dev-skills/self-drive-res/SKILL.md
has 'debug.jsonl'           tools/self-drive-log.mjs
has 'parseSelfDriveTrigger' tools/preset-driver.test.mjs
# —— 调试驱动：纯函数判据必须在 check.sh 里跑（2026-11-24 P4；缺了这一步＝收工判据回退无人拦）
has 'preset-driver.test.mjs' tools/check.sh
has '调试驱动判据'           tools/check.sh
has '递归找到 HW-report'      tools/preset-driver.test.mjs
has '漂移方向：stale'         tools/preset-driver.test.mjs
has '复习资料-<stamp>'        tools/preset-driver.test.mjs
has 'DRIVER-*'               dev-skills/preset-driver/SKILL.md
# —— 多嘴计量与 debug 瘦身
has '必须**同刻成对**'      skills/cs-debug-format/SKILL.md
has '禁裸 `tmp/`'           skills/cs-debug-format/SKILL.md
has ': "${OUT:?}"'        skills/cs-debug-format/SKILL.md
has 'path_only'            skills/cs-debug-format/SKILL.md
has '只记 FAIL/FORCED'     skills/cs-debug-rescoord/SKILL.md
has '不列逐章页码清单'      skills/cs-debug-rescollect/SKILL.md
# —— 权威单一真相仍在
has 'check.mjs 头注释'     skills/cs-review-check/SKILL.md
has '本 skill 只讲'        skills/cs-review-assemble/SKILL.md
has '本 skill 只讲'        skills/cs-review-write/SKILL.md
has 'Single-source matrix' ../docs/agents/persona-maintenance.md
has 'never a skill'        ../docs/agents/persona-maintenance.md
# —— 收口闸门只认 HARD：判得准的结构缺陷不许待在 WARN 档（2026-11-24 演练，L180）
has '占位初稿／收口时合并'   tools/product-lint.mjs
has '孤文件=**HARD**'        docs/preset-family-现状与门禁清单.md
has '台账未收口'             tools/receipt-crosscheck.mjs
# —— 演练课程落课程资料根目录（2026-11-25：预算 <30 分钟的演练与真实课程同层，按名字就解析得到）
has '模拟测试'               tools/sim-res.mjs
has '「考试要照着画」的图必须锚住所贴那张' cordis.patch.yml
# —— 整页框硬停（2026-11-26 数图 13 张整页框标「可用」放行，L194）
has '整页框是硬停（不得放行）' cordis.patch.yml
has '质量门在 r1'            cordis.patch.yml
has '三轮上限（预审 → 确认 → 裁决' cordis.patch.yml
has '超出三轮上限'           tools/receipt-crosscheck.mjs
has '裁决 FAIL ＝ 终局'      cordis.patch.yml
# —— 三轮正路 fixture（2026-11-26：新协议首验前的静态端到端，防止夹具被静默删掉）
has 'good-three-round'       tools/check.sh
# —— 留采集必须落盘签名（2026-11-26 数据库原理：两套判据打架，协调把可复用产物移出，L198）
has '保留采集.json'          cordis.patch.yml
has 'keepPartsMarker'        tools/lib/res-line.mjs
# —— 本轮新增判据（2026-11-26 审计：新判据必须入清单，否则下次被删无人知）
has '⑤ 概览完整度'           tools/collect-audit.mjs
has '只判终局 F4'            tools/receipt-crosscheck.mjs
has 'magick-abuse'           tools/preset-driver.mjs
has 'isProcessArtifact'      tools/lib/res-line.mjs
# —— 2026-11-27 计算机系统结构Ⅱ 收工评估新增：单图回看 / 中间层空转 / ⑤ 不得豁免
has 'figureRepeatCheck'      tools/preset-driver.mjs
has "cmd: 'wake-stall'"      tools/preset-driver.mjs
has '不许用「R1 回执里有分档'  cordis.patch.yml
# —— 2026-11-27：mineru 按角色裁（工具会漏到没挂它的预设，L203）+ 中间层空转哨兵
has 'read_pdf'                filters/tool-filter.mjs
scope ob
has '下级健康扫描'            cordis.patch.yml
scope res
# —— 2026-12-08 根目录卫生：下载必须显式落点 + file 验型（txt:-/err.txt 污染实测）
has '根目录卫生'              ../../课程资料/AGENTS.md
has '显式落点存 `_source'     cordis.patch.yml
# —— 2026-12-08 成品洁净度四件套（L206）
has '成品零页码'              cordis.patch.yml
has '一律不收'                cordis.patch.yml
has '图的质量归你'            cordis.patch.yml
has '公式一律 LaTeX'          cordis.patch.yml
has '⑥ 图质声明与图病矛盾'    tools/collect-audit.mjs
has '46) 来源痕迹'            tools/product-lint.mjs
# —— 2026-12-09：46 表格行豁免撤销（考点清单 114 行页码曾在表格里全放行）
has '表格行**不再豁免**'       tools/product-lint.mjs
has 'bad-trace-table（表格行页码）' tools/check.sh
has '48) 溯源属过程产物'      tools/product-lint.mjs
# —— 2026-11-27 审计 P1：阻塞例外堵漏下沉到 sender（不只写在审计 persona）
has '补充/更正/澄清不是阻塞例外' cordis.patch.yml
# —— 2026-11-27 审计：⑤ 升 HARD、同图 crop 同源、回合内静默检测器
#    2026-12-09：旧「同图 ≤2 次」条款随自渲染口子删除（图的责任唯一归采集，阈值 0），
#    锚点改钉新判据（带 -crop 即越界）与 driver 计数只认 bash 命令的修复。
has '概览完整度（HARD）'       tools/collect-audit.mjs
has 'maxGapMin'               tools/preset-driver.mjs
has '带 `-crop` 即越界'        cordis.patch.yml
has 'write/edit 引述不计'     tools/preset-driver.test.mjs
has '形状判据不可靠'         tools/collect-audit.mjs
has '缺 nearpage/fullpage 字段' tools/collect-audit.mjs
has '四边都留有白边'         cordis.patch.yml
has '图注/图题/图内编号属内容' cordis.patch.yml
has '整页回退框被「可用」放行' skills/cs-lessons/entries/资料线.md
has 'slotDirFor'             tools/lib/res-line.mjs
has 'collectTree'            tools/preset-driver.mjs
has '不猜名字'              tools/lib/res-line.mjs
has '不设墙钟预算'          docs/preset-family-现状与门禁清单.md
has 'tickDecision'           tools/preset-driver.mjs

echo "  -- 陈旧词扫描 --"
SCOPE="docs/handoff-receipts.md docs/preset-family-现状与门禁清单.md docs/research skills/cs-review-check/SKILL.md skills/cs-review-assemble/SKILL.md skills/cs-review-write/SKILL.md skills/cs-debug-format/SKILL.md cordis.patch.yml"
stale(){ local pat="$1" scope="$2" allow="$3" hits
  hits=$(grep -rn -- "$pat" $scope 2>/dev/null | grep -Ev -- "$allow" || true)
  if [ -n "$hits" ]; then echo "  STALE: $pat"; echo "$hits" | head -3 | sed 's/^/    /'; fail=1; fi
}
stale '按页数'          "$SCOPE" '历史设计|已被|按页数装桶'
# 「两轮」是 2026-11-26 起的陈旧词（复核改三轮）；作业线（cs-hw-*）与采集文本轮/裁图轮仍合法
stale '两轮'            "$SCOPE ../docs/agents/persona-maintenance.md" '作业线|复核轮|文本轮|裁图轮|轮次|历史设计|已被|不占复核轮次|连中两轮|连续两轮|树 idle|两轮用尽|两轮实测|两轮内改到|两轮都以'
stale '>5 行'            "$SCOPE" '∅'
stale 'cs-res-closeout'  "$SCOPE" '∅'
stale 'downwash'         "$SCOPE" '已删|deleted|事实研究'
# 「旧口径 / 变更史」：生产 persona 只写现行规则，由来与代价归 cs-lessons。
# 模式取窄：`实测`/`本轮` 在运行语义里有合法用法（「本轮输入含启用debug」「未实测=诚实缺口」），不做模式。
stale '旧版'              "$SCOPE" '逐条比对旧版'
stale '补核'              "$SCOPE" '∅'
stale '发现轮'            "$SCOPE" '∅'
stale '已废'              "$SCOPE" '∅'
stale '旧的类A'           "$SCOPE" '∅'
# 采集流旧形态：放行门 / 全裁图 / shell 三件套已删（2026-11-23），不许回流
stale '细采放行门'        "$SCOPE" '∅'
stale '收图门槛'          "$SCOPE" '∅'
stale '图与文件对账'      "$SCOPE" '∅'
stale '图归属自检'        "$SCOPE" '∅'
stale '边界小幅调整'      "$SCOPE" '∅'
stale '概览→细采'         "$SCOPE" '∅'
stale '已实测'            "$SCOPE" '∅'

echo "  -- 工具-依赖服务配套 --"
pair=$(node -e '
const fs=require("fs");
const t=fs.readFileSync("cordis.patch.yml","utf8").split("\n");
const idx=[];
t.forEach((l,i)=>{const m=l.match(/^\s{8}id: (cs-[a-z0-9-]+|standard[0-9-]*)\s*$/); if(m) idx.push([i,m[1]]);});
const bad=[];
idx.forEach(([i,name],k)=>{
  const end=k+1<idx.length?idx[k+1][0]:t.length;
  const blk=t.slice(i,end).join("\n");
  if(blk.includes("dsh-pdf-mineru") && blk.includes("async_parse_pdf") && !blk.includes("dsh-tool-jobs")) bad.push(name);
});
if(bad.length) console.log(bad.join(" "));
')
if [ -n "$pair" ]; then echo "  MISSING tool-jobs（用 async_parse_pdf 但没挂 jobs）: $pair"; fail=1; fi

echo "  -- 悬空技能引用 --"
dangling=$(node -e '
const fs=require("fs");
const file="cordis.patch.yml";
const txt=fs.readFileSync(file,"utf8");
const skills=new Set(fs.readdirSync("skills").filter(d=>fs.existsSync("skills/"+d+"/SKILL.md")));
const dev=new Set(fs.existsSync("dev-skills")?fs.readdirSync("dev-skills").filter(d=>fs.existsSync("dev-skills/"+d+"/SKILL.md")):[]);
const personas=new Set([...txt.matchAll(/^\s+id:\s+(cs-[a-z0-9-]+)\s*$/gm)].map(m=>m[1]));
const refs=new Set([...txt.matchAll(/`(cs-[a-z0-9-]+)`/g)].map(m=>m[1]));
const allow=new Set(["cs-assistant-preset-web"]);
const bad=[...refs].filter(r=>!allow.has(r)&&!skills.has(r)&&!dev.has(r)&&!personas.has(r)&&!r.endsWith("-"));
if(bad.length) console.log(bad.join(" "));
')
if [ -n "$dangling" ]; then echo "  DANGLING: $dangling"; fail=1; fi

if [ "$fail" -ne 0 ]; then echo "  gate-survival: FAIL"; exit 1; fi
# 锚点判别力自检（2026-11-24 审计 P2/P2 二轮）：
#   · 真失效模式＝**纯 ASCII 短锚**：`send` 会匹配 send_message 等无关词（实测 35 行命中＝等于没查）。
#   · 中文 3–4 字术语（`边界决策`/`裁图轮`）在正文里通常唯一，不按长度卡。
#   · **不能靠「含中文字符」判**：给 N/A： 加个中文变成 N/A：项｜原因 就逃出自检了，
#     那是绕过而不是加强；反过来又会误伤合法的纯 ASCII 规则号锚（如 `C14`）。
#     所以判据改成：纯 ASCII 且不含空格/标点且长度小于 5 字符 → 红。
#   · **不能用 `grep -P` 的 `\x{4e00}` 判 CJK**：LC_ALL=C 下它报「code point too large」、
#     管道失败却不触发 set -e，自检静默失效（实测）。改用 awk（POSIX 字符类不受 locale 影响的那面）。
# 抽取 + 判定拆成可单测的两段：judge 只判一条锚；extract 从**stdin**读脚本正文（不依赖 $0 可读性）。
# 这样 check.sh 能黑盒喂一段假正文验证「抽取段真的抓得到」——上一版只测判据表达式，
# 抽取段一坏（awk 变体/引号写法/$0 不可读）就静默印「无弱锚」（2026-11-24 审计 P2）。
# 抽取 + 判定：judge 只判一条锚；抽取段用 `awk … < "$0"` 读**本脚本正文**（自检时喂自造 stdin，两者共用同一段）——
# 锚点用 -v 传入的引号字符配对取出——不在 awk 里写单引号（那要多层引号转义，极易出静默 bug）。
# **注意**：喂料段（`< "$0"`）本身没有断言——`$0` 不可读时脚本会更早因其它依赖先失败（非静默），
# 但这条不能当成「已覆盖」（2026-11-24 审计 P2 指出的虚假保证）。
# 这样 check.sh 能黑盒喂一段假正文，验证「抽取段真的抓得到」（上一版只测判据表达式，
# 抽取段一坏就静默印「无弱锚」，与 LC_ALL 那次是同一类失效）。
read -r -d '' WEAK_AWK <<'AWK' || true
function judge(s) {
  # 纯 ASCII、不含空格/标点、短于 5 → 判别力弱。hasnot 同样适用（否定句也需要能唯一定位）。
  return (s ~ /^[A-Za-z0-9_\/.-]+$/ && length(s) < 5)
}
{
  if ($1 != "has" && $1 != "hasnot") next
  i = index($0, Q); if (i == 0) next
  rest = substr($0, i + 1)
  j = index(rest, Q); if (j == 0) next
  s = substr(rest, 1, j - 1)
  if (judge(s)) print s
}
AWK
WEAK=$(awk -v Q="'" "$WEAK_AWK" < "$SELF" | sort -u)
WEAK_N=$(printf '%s' "$WEAK" | grep -c . || true)
if [ "${WEAK_N:-0}" -gt 0 ]; then
  echo "  ✗ 有 ${WEAK_N} 条纯 ASCII 短锚（不含空格/标点且 <5 字符，任意句子都能命中）："
  printf '%s\n' "$WEAK" | sed 's/^/      /'
  exit 1
fi
# 端到端自检：喂一段**确定的**正文，必须恰好抓出 ab 与 cd（含空格的中文锚不该被判弱）。
WEAK_SELF=$(printf "has 'ab'   x.md\nhas 'C1 状态与证据不符'   y.md\nhasnot 'cd'   z.md\n" \
  | awk -v Q="'" "$WEAK_AWK" | tr '\n' ' ')
if [ "$WEAK_SELF" != "ab cd " ]; then
  echo "  ✗ 弱锚自检失效（抽取段没抓到预期的 ab/cd，实得「${WEAK_SELF}」）"
  exit 1
fi
scope res
# —— 2026-12-09 L207：删口径时同批清附属物（豁免/合法样本/转述）
has '豁免是口径的一部分，不是实现细节' skills/cs-lessons/entries/资料线.md
has '豁免是口径的一部分'       skills/cs-lessons/entries/资料线.md
# —— 2026-12-09：40 登记失真补「待登记」形态（评估 P2：INDEX 假缺口信号）
has '待登记'                skills/cs-review-check/check.mjs
has 'dir-index-stale → 登记失真' tools/check.sh
# —— 2026-12-09 审计下洗：图质三档唯一真相、⑥ 覆盖好档、gate 死行自检、docs 同步
has '三档唯一真相在此'      cordis.patch.yml
has '装饰残不降档'          tools/collect-audit.mjs
has '判据计数不符'          tools/gate-survival.sh
has '表格行不豁免（2026-12-09' docs/preset-family-现状与门禁清单.md
has '「待登记」同列'        docs/preset-family-现状与门禁清单.md
has '表格行**不再豁免**'      skills/cs-review-check/check.mjs
has '先找「合法但形状不同」的输入' skills/cs-lessons/entries/资料线.md
has '合并件（唯一真相在此'    cordis.patch.yml
has '整页框不得标好或可用'   tools/collect-audit.mjs
has '整页框标好 → FAIL(预期)' tools/check.sh
has '块公式不得粘在段落文字上' skills/cs-review-check/check.mjs
has '51 合法排布 → 不误报' tools/check.sh
# —— 2026-12-15 数图：图路径必须图片语法（规则52）
has '图路径写成文本'           skills/cs-review-check/check.mjs
has '52 反引号图路径 → HARD'    tools/check.sh
has '反引号/裸路径不算出现'     cordis.patch.yml
has '「要求了格式」不等于「成品里能看到」' skills/cs-lessons/entries/资料线.md
has '内部五个模块**不是标题**'  cordis.patch.yml
has '例题内部用了标题'       skills/cs-review-check/check.mjs
has '加粗标签体例 → 不误报'    tools/check.sh
# —— 2026-12-15 审计 P0：规则22 新体例跳号与专用 fixture（旧退出码断言＝假兜底）
has '答题步骤编号跳号'       skills/cs-review-check/check.mjs
has '22 新体例跳号 → HARD'    tools/check.sh
# —— 2026-12-15：公式排版（51）、多子图分帧按本格判、阶段图同拓扑非弃选理由、stepfig 进机检
has '独立式子独占一行，前后各空一行' cordis.patch.yml
has '嵌入解题产出时保住公式排版' cordis.patch.yml
has '一页多子图分帧时按「本格」判' cordis.patch.yml
has '阶段图的「同拓扑」不是弃选理由' cordis.patch.yml
has "cmd: 'stepfig-audit'"    tools/preset-driver.mjs
# —— 2026-12-14 资料线：考点清单块覆盖、字符替换残留、图注照卡、整页回退、导览承诺
has '考点清单缺'              tools/check.sh
has '机械替换残留'            skills/cs-review-check/check.mjs
has '图注照卡写'              cordis.patch.yml
has '结构考点必先整页回退一次' cordis.patch.yml
has '导览里的承诺要核实'      cordis.patch.yml
# —— 2026-12-14 资料线：越权引图认 cards 给的图号、剥中文前缀（人工智能导论Ⅰ 实测 3 误报）
has '派单 cards 指向的卡文件里的图号也算' tools/receipt-crosscheck.mjs
has 'good-figref-cards'      tools/check.sh
# —— 2026-12-14 资料线：47 代码等号不算算式（数据库原理实测 36 命中里 34 是代码）
has '47 代码内等号'           tools/check.sh
has '代码围栏内的'            skills/cs-review-check/check.mjs
# —— 2026-12-13 资料线：切边按对象分（与开卷线并行，锚全部落在报告行之前）
has '按切掉的对象分'          cordis.patch.yml
has 'cutDeco'                tools/collect-audit.mjs
has '切装饰 → 不误报'        tools/check.sh
scope ob
# —— 2026-12-13 开卷线下洗审计 P1：新判据必须有存在性锚（persona 级，代码级有行为断言）
has '主题要对' cordis.patch.yml
has '250 字以上的答案必须分节' cordis.patch.yml
has '图要挣到版面才配' cordis.patch.yml
has 'sheet_budget' cordis.patch.yml
has '还可再加 1 页不增纸张' tools/ob-check.mjs
# —— 2026-12-17：基线资格门禁（残缺/空实测不得顶替老基线）
has '基线资格'                tools/lib/res-line.mjs
has 'rejects'                 tools/lib/res-line.mjs
has 'baselineEligibility'     tools/preset-driver.mjs
has 'stepfigVerdictDetail'    tools/preset-driver.mjs
has '基线资格.json'            dev-skills/measure-run/SKILL.md
has '≤200 字'                 cordis.patch.yml
# 自检（2026-12-09 审计 P1）：**所有 has/hasnot 必须在报告行之前**。写在报告行之后＝永不执行，
# 脚本仍报「全存活」而文件里其实多了几条死行（本轮实测 421 vs 425，绿灯虚高）。
# —— 2026-12-18：开卷线直读资料线产出（md 摄取 + 文件索引 + EX 判据 + 缺口回源）
has 'function parseMd'                     tools/ob-ingest.mjs
has 'KINDS.includes(f.kind)'              tools/ob-check.mjs
has '复习资料-\d{8}-\d{4}'                  tools/lib/ob-production.mjs
has '/^\d{2}-.+\.md$/'                    tools/lib/ob-production.mjs
has 'trace_gaps'                          tools/handoff/ob-schemas.mjs
has 'file_id 为 ex-*'                      cordis.patch.yml
has 'trace_gaps（资料线缺口清单'             cordis.patch.yml
# —— 2026-12-18：脚本只出嫌疑、复核做实（G3 不终判；题名不硬截）
has 'const suspects = []'                 tools/ob-check.mjs
has "'--suspects': 'one'"                  tools/ob-check.mjs
has 'false-positive'                      tools/handoff/ob-schemas.mjs
has '脚本嫌疑做实'                           cordis.patch.yml
has '交复核做实'                            tools/ob-check.mjs
# —— 2026-12-18 跑前复审：三态做实链、一次跑两用、判据按背后意图（勿留悬空）
has 'VERIFY_DISPOSITIONS'                  tools/handoff/ob-schemas.mjs
has "'--hard': 'one'"                      tools/ob-check.mjs
has 'hard_fails'                           tools/ob-check.mjs
has 'isPseudoTable'                        tools/ob-check.mjs
has 'g3_hard'                              tools/lib/ob-production.mjs
has '脚本嫌疑必须逐条做实'                    tools/ob-task.mjs
has 'false-positive 必须写 basis'            tools/ob-task.mjs
has '真嫌疑→repair'                         tools/ob-production.test.mjs
# —— 2026-12-20 自驱动前审计 P1×2/P2×3：debug 单开关收口（入口默认注入；旧旗标不得回流）
has '本轮输入含「启用debug」才执行'              cordis.patch.yml
has '入口默认含「启用debug」'                    dev-skills/preset-driver/SKILL.md
has 'ob-run.mjs start --debug`（唯一路径'         skills/cs-debug-format/SKILL.md
has 'debug 触发的 `cs-debug-obverify/SKILL.md` 除外'   cordis.patch.yml
has '$DSH_PROFILE_DIR/node_modules/@local/dsh-cs-assistant-preset-web/skills/cs-debug-obplan/SKILL.md`'   cordis.patch.yml
hasnot '--production-debug'                 cordis.patch.yml
hasnot '--production-debug'                 tools/preset-driver.mjs
hasnot '--production-debug'                 dev-skills/preset-driver/SKILL.md
hasnot '--production-debug'                 dev-skills/self-drive-ob/SKILL.md
hasnot '--production-debug'                 skills/cs-debug-format/SKILL.md
hasnot '--production-debug'                 skills/cs-debug-obcoord/SKILL.md
hasnot '--production-debug'                 docs/research/开卷线-refactor.md
# —— 2026-12-21 阶段一审计 P0/P1：真实载荷/新判据必须有存在锚
has 'g2ok='                              tools/lib/ob-production.mjs
has 'unresolvedNote'                     tools/lib/ob-production.mjs
has '--draft 只用于 OB-plan'              tools/ob-task.mjs
has '唯一完成信号＝`OB-planverify-result`' cordis.patch.yml
has '口头回话不算提交'                    cordis.patch.yml
has 'g3_hard: { type: '                  tools/handoff/ob-schemas.mjs
has 'g3_hard 真实长句载荷过 validateFacts strict' tools/handoff.test.mjs
# —— 收尾审计 P0：行为测试必须先于唯一 exit 检查，否则 fail-open
has 'process.exit(1); }' tools/handoff.test.mjs
has 'pass + fails.length' tools/handoff.test.mjs
# —— 布局整改审计：生产显式传两栏，低层缺省 1 但文档声明不依赖
has 'ob-run start` 显式传 `--columns 2`' cordis.patch.yml
has '低层 `ob-render` 单独调用缺省 1' docs/preset-family-现状与门禁清单.md
has '默认双列见 L263' docs/preset-family-现状与门禁清单.md



# —— 2026-12-19 反馈/嫌疑专项审计：G3 执行失败不吞、嫌疑键一一做实、pending 初始化、禁入词多命中
has 'G3 执行失败且未落嫌疑/硬项快照'       tools/lib/ob-production.mjs
has 'G3 硬项快照缺失'                    tools/lib/ob-production.mjs
has '必须且只能被一条 item 做实'          tools/ob-task.mjs
has 'pending:[]'                         tools/lib/ob-production.mjs
has 'BANNED_TABLE_OK'                    tools/ob-check.mjs
has 'start 初始化 pending'               tools/ob-production.test.mjs
# —— 2026-12-19 自驱动两科 G1 红根因：图行 alt 嵌套括号用懒惰正则；答案类标签叶子层校、hasAnswer 同口径
has '不要求成品答案'                       tools/ob-task.mjs
has '答案类条目'                          tools/ob-check.mjs
has '一行两行内图'                         tools/ob-gates.test.mjs
has '[^\n]*?'                            tools/ob-check.mjs
# —— 2026-12-19 G1 条目级发现接返工回路（发现必须到能修的角色手里）
has 'g1ToRework'                           tools/lib/ob-production.mjs
has 'G1 门禁条目级发现'                      tools/lib/ob-production.mjs
has 'G1 条目级发现→repair item'              tools/ob-production.test.mjs
scope res
# —— 2026-12-18 资料线 SUSPECT：字串型嫌疑不做终判，做实＝判背后意图（同步开卷线 L229）
has '为什么这是合法同形话术'        cordis.patch.yml
has 'suspect_disposition` 缺 rule' cordis.patch.yml
has '嫌疑待复核做实'            cordis.patch.yml
has '数据来源：'                 tools/fixtures/product-lint/good-legit-source-wording.md
has '嫌疑报到、exit 0'          tools/check.sh
# —— 2026-12-18 审计下洗：SUSPECT 稳定 rule ID + 做实消费者（勿留悬空）
has 'suspect_disposition'          tools/handoff/schemas.mjs
has 'suspect_disposition 无做实记录' tools/receipt-crosscheck.mjs
has 'crosscheck suspect-missing'   tools/check.sh
# —— 2026-12-19 操作系统原理实测：stepfig 页段覆盖全部页 + 认入选图未入选节的理由
has 'rej-range-mid rej-inselect'      tools/check.sh
has '[S25]'                        tools/check.sh
has '收口-check.txt 报出'           tools/receipt-crosscheck.mjs
# —— 2026-12-19 计算机网络实测：collect-audit 入选表解析遇空表后不吞下一张表
has '空入选表后接划掉记录'            tools/check.sh
# —— 2026-12-19 静默根因：⑥下沉裁图自检、④下沉统合块级自检（--block）
has '块级图账自检'                      tools/collect-audit.mjs
has 'qualityContradictions([hit])'     tools/collect-audit.mjs
has 'crop ⑥ 图质矛盾'                  tools/check.sh
has '图质↔图病一致'                    cordis.patch.yml
scope core
# —— 2026-12-19 静默假绿双副本：入口 realpath 判定 + CLI 布尔 flag 白名单（审计 P1）
has 'isMain(import.meta.url)'          tools/preset-driver.mjs
has 'isMain(import.meta.url)'          tools/session-tools-audit.mjs
has 'OB_FLAGS = new Set'               tools/lib/ob-args.mjs
has '符号链接调用仍执行主流程'          tools/session-tools-audit.test.mjs
has 'USAGE 的全部无值 flag 都在 OB_FLAGS' tools/ob-gates.test.mjs
scope ob
# —— 2026-12-19 开卷线自驱动队尾审计：默认派审计 + 下洗、不预设具名开关
has '队尾派一次责任审计'          dev-skills/cs-dev-line-ob/SKILL.md
has '队尾：审计与下洗'            dev-skills/self-drive-ob/SKILL.md
has '不预设具名开关'              cordis.patch.yml
has 'audit-unavailable'           dev-skills/self-drive-ob/SKILL.md
scope res
# —— 2026-12-19 规划信号当源单元踩坑：G0 源单元/分区 topic 硬门禁
has '不是正文源单元'              cordis.patch.yml
has '每个分区至少挂一个 topic'    cordis.patch.yml
# —— 2026-12-19 层次写进 text 换行被压平：叶子层拒 + 载体门禁
has '层次载体'                    cordis.patch.yml
has 'text 含换行叶子层即拒'       tools/ob-production.test.mjs
scope ob
# —— 2026-12-19 层次写进 text 换行被压平：叶子层拒 + 载体门禁
scope res
# —— 2026-12-20 ④c 跨课串台/初界命名/补采复写 emit：按课程筛会话 + 认 -初界|-补采 + 取最近 emit
# —— 2026-12-20 ④c 行为断言（check.sh 9e）：初界命名/最近 emit/按课程筛
has '④c 初界命名 + 取最近 emit + 按课程筛' tools/check.sh
has '④c 跨课会话不串台'                 tools/check.sh
# —— 2026-12-20 审计：--block 假绿清零 / 边:切裸形 fail-closed
has 'block 缺入选图仍假绿'              tools/check.sh
has 'crop 边:切无括注'                  tools/check.sh
# —— 2026-12-20 数据库原理 P1：读图分诊要对请求页 vs 返回页差集；R-grade 落点与 D-grade 同目录
has '请求页段'                          cordis.patch.yml
has '与 D-grade 同一'                   cordis.patch.yml
scope ob
# —— 2026-12-20 偏离规划必留痕：三类处置不阻断出成品
has '偏离规划必留痕：规划要求'        cordis.patch.yml
has '偏离评判：deviations'            cordis.patch.yml
has '内容偏离 ≠ 失败'                 skills/cs-lessons/SKILL.md
# —— 2026-12-20 审计整改：偏离机制代码判据锚（第三次复发，纠叙述锚空转）
has '内容偏离三态对账'                tools/lib/ob-production.mjs
has 'devTopics.has(t.id)'             tools/ob-check.mjs
has 's.confirmRounds<=2 && verdict.unchecked.length' tools/lib/ob-production.mjs
has 's.gaps=unique([...(s.gaps||[])'  tools/lib/ob-production.mjs
has 'suspectKey = s =>'               tools/lib/ob-work.mjs
# —— 2026-12-20 复核重定位 + 检测前移（用户裁定：复核换角度看、门禁放最合适位置）
has '抽样核对（不是重做一遍）'        cordis.patch.yml
has '复核不重复工人的劳动'            skills/cs-lessons/entries/开卷线.md
has 'plan 提交时即拒不存在源单元'     tools/ob-production.test.mjs
# —— 2026-12-20 规划复核（结构性缺陷在进入编写前拦住）+ 两线轮次统一
has 'cs-ob-planverify'                cordis.patch.yml
has '提交前必经规划复核'              cordis.patch.yml
has 'r3 只做确认判决'                 tools/ob-task.mjs
has 'planverify-failed'               tools/lib/ob-production.mjs
has '预算即上限，不是目标'            cordis.patch.yml
# —— 2026-12-20 并发事故：两个 coord 同驱动一轮写坏回执与分区
has '并发防护'                        tools/lib/ob-production.mjs
has '活进程持锁时 next 拒绝推进'       tools/ob-production.test.mjs
# —— 2026-12-20 超小规模模拟演练：材料生成器必须被真吃
has 'sim-ob.mjs --selftest'           tools/check.sh
has '演练科目「模拟测试」'            dev-skills/self-drive-ob/SKILL.md
# —— 2026-12-20 载体整改：模型读 md、脚本读 JSON、回执管通讯
has '载体与读者匹配'                  skills/cs-lessons/SKILL.md
has 'summaryMd'                      tools/lib/ob-md.mjs
has 'sources_doc:save(mdfile'         tools/lib/ob-production.mjs
has '不写 bash 内联 python/node'      cordis.patch.yml
has 'ob-check plan 坏蓝图 → exit 0 且出嫌疑' tools/ob-production.test.mjs
# —— 2026-12-20 审计整改：planverify 提交可用 + 规划挂 control + 每轮回执真核
has 'tool-subagent-control'            cordis.patch.yml
has 'plan_verify '                    tools/lib/ob-production.mjs
has 'r1→r2→r3'                        tools/lib/ob-production.mjs
# —— 2026-12-20 契约零开销（审计 P1：本轮新判据 0 条入清单，删掉 check.sh 那行不会红）
# 锚的是「判据句」而非由来；代码级行为断言在 handoff.test，这里只钉存在性。
has 'describeSubmit'                   tools/handoff/engine.mjs
has 'describeDispatch'                 tools/handoff/engine.mjs
has 'export const SCRIPT_OWNED'        tools/handoff/engine.mjs
has 'export const OB_PAYLOADS'         tools/handoff/ob-schemas.mjs
has '期望键值对象'                      tools/handoff/engine.mjs
has 'const HANDLERS ='                 tools/ob-task.mjs
has 'OB_PAYLOADS'                      tools/handoff.test.mjs
has '的 payload 在源码里声明'           tools/handoff.test.mjs
# —— 2026-12-20 超时三类归因（契约 → 流程 → 规模，顺序不许跳级）
has '契约开销'                          tools/sim-ob-audit.mjs
has '判据顺序：契约 → 流程 → 规模'       tools/sim-ob-audit.mjs
has 'sim-ob-audit.mjs --selftest'      tools/check.sh
has '超时归因'                          docs/preset-family-现状与门禁清单.md
# 判据要判「读取动词+本包源码路径」，不能按「含目录含文件名」——后者把调工具全算成摸索契约（实测 6/6 误报）
has '把源码当文本读出来＝契约开销'      tools/sim-ob-audit.mjs
# plan_verify.receipt 必须是回执**路径**，不是复核结论文字（实测填文字 → 整轮 failed）
has 'receipt: { type'                     tools/handoff/ob-schemas.mjs
has 'plan_verify.receipt 填结论文字'      tools/handoff.test.mjs
has 'plan_verify 第一轮必须是 r1'         tools/ob-task.mjs
has "out.verdict = !sessions.length ? 'no-data'" tools/sim-ob-audit.mjs
# —— 2026-12-20 契约零开销的 persona 侧判据（生产角色不为查契约读源码）
has '缺的先查契约再决定'                 cordis.patch.yml
has '派单契约'                          cordis.patch.yml
has '本轮已由另一会话'                tools/lib/ob-production.mjs
scope res
# —— 2026-12-22 答案冲突先反推还原（执行层＝solve persona，非 synth）
has '先反推还原一条与标答相容的推导'  cordis.patch.yml
has '反推不出才在回程'               cordis.patch.yml
has '判为标答确有错'                 cordis.patch.yml
scope ob
# —— 2026-12-21 公式与图排版：KaTeX 真渲染、图按特征定宽不拉伸、窄流禁绕排
has 'renderMath'                       tools/ob-render.mjs
has '独立公式渲染成 .formula 块'        tools/ob-layout.test.mjs
has '无字面 $$ 残留'                    tools/ob-layout.test.mjs
has 'formulas: { type'                 tools/handoff/ob-schemas.mjs
has 'figureFeatures'                   tools/ob-render.mjs
has '图带 height:auto 防拉伸'          tools/ob-layout.test.mjs
has '密集图栏内 100%（不跨栏'            tools/ob-layout.test.mjs
has 'topic-group'                      tools/ob-render.mjs
has '同 topic 的答案条与小节条同组'      tools/ob-layout.test.mjs
has 'canFloatFigure'                   tools/ob-render.mjs
has '双栏无 fig-span / column-span'     tools/ob-layout.test.mjs
has 'BIG_COLOR_BLOCK_LIMIT'            tools/lib/ob-printable.mjs
has '红底黑字框判废'                    tools/ob-printable.test.mjs
has '红色细折线图保留'                  tools/ob-printable.test.mjs
has 'unprintable'                      tools/ob-figures.mjs
# —— 2026-12-21 责任审计 P0：新字段要同时接记账/门禁/去重四处，缺一处静默红
has 'formulas 必须回写'                 tools/ob-assemble.mjs
has 'formulas 条目账实相符'             tools/ob-gates.test.mjs
has '独立显示公式行（$$…$$）不是条目'    tools/ob-check.mjs
has '深底白字被判废'                    tools/ob-printable.test.mjs
has '代码里的 a^b 原样保留'             tools/ob-layout.test.mjs
has '双栏稀疏图定宽 58% 且不浮动'        tools/ob-layout.test.mjs
has '单栏稀疏图浮动绕排'                tools/ob-layout.test.mjs
DECLARED=$(grep -cE '^(has|hasnot) ' "$SELF")
if [ "$DECLARED" -ne "$((PASSED + SKIPPED))" ]; then
  echo "  ✗ 判据计数不符：文件声明 $DECLARED 条，实际执行 $PASSED 条＋跳过 $SKIPPED 条——有 has/hasnot 写在报告行之后（死行）或 scope 漏计"
  exit 1
fi
echo "  gate-survival: scope=$GATE_SCOPE 判据 executed=$PASSED skipped=$SKIPPED，陈旧词 0，无悬空技能引用，工具依赖配套，无弱 ASCII 短锚"

# 锚点强弱（2026-11-22 下洗记账）：`has '<工具名或数字>'` 只证「这东西还在」，
# 不证「规则还在」——工具名在文件里常出现多次，删掉某一条规则不会红。
# 判规则存活一律锚整句（如 'C9 状态与证据不符'、'唯一允许结束回合的时刻'）；
# 现存 33/206 条宽词锚点保留作「工具未丢」的廉价兜底，不再当规则证据引用。
