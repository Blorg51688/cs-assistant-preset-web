#!/usr/bin/env python3
"""资料线演练材料生成器（被 tools/sim-res.mjs 调用，不单独跑）。

为什么用 docx 当中间格式：HTML→PDF 走 soffice 时 `page-break-*` 不稳定（实测三页被压成一页），
而 docx 的 `add_break(WD_BREAK.PAGE)` 经 soffice 转 PDF 是**逐页确定**的——演练材料必须页数可控，
否则「第 28 页有图」这种跨块撞车场景造不出来。

用法（由 sim-res.mjs 传参）：
  python3 sim-res-build.py <outdir> <figdir> <lectures> <pages_per_lecture>
产出：<outdir>/第N讲-<标题>.docx（后续由 sim-res.mjs 转 PDF）
"""
import sys
from pathlib import Path

from docx import Document
from docx.enum.text import WD_BREAK
from docx.shared import Emu

PT = 12700  # 1pt = 12700 EMU

LECTURES = [
    ('线性表的顺序存储', '顺序表'),
    ('栈与队列的应用', '栈与队列'),
    ('树与二叉树的遍历', '二叉树'),
]


def new_doc():
    doc = Document()
    sec = doc.sections[0]
    sec.page_width, sec.page_height = Emu(720 * PT), Emu(540 * PT)
    for m in ('left_margin', 'right_margin', 'top_margin', 'bottom_margin'):
        setattr(sec, m, Emu(30 * PT))
    return doc


def page(doc, first=False):
    """结束当前页：非首页则先插分页符。"""
    if not first:
        doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)


def h(doc, text, level=2):
    doc.add_heading(text, level=level)


def p(doc, text):
    doc.add_paragraph(text)


def table(doc, rows):
    t = doc.add_table(rows=len(rows), cols=len(rows[0]))
    t.style = 'Table Grid'
    for i, row in enumerate(rows):
        for j, v in enumerate(row):
            t.cell(i, j).text = v


def pic(doc, path, width_pt):
    doc.add_picture(str(path), width=Emu(width_pt * PT))


def build_lecture(outdir: Path, figdir: Path, idx: int, pages: int) -> Path:
    """造一讲：页数精确等于 `pages`，关键页位固定（紧框图 p4 / 整页图 p7 / 撞车图 p12 / 步骤图 p15）。

    页位相对旧版（p5/p9/p28/p34）整体前移，是为了把一次演练压进半小时：旧版 3 讲 × 36 页 = 108 页，
    实测 65 分钟；现在默认 2 讲 × 16 页 = 32 页，约 20 分钟。**分支覆盖一条不减**（紧框/整页/撞车/步骤图），
    减掉的只是填充页——填充页只影响耗时，不产出新分支。
    """
    title, short = LECTURES[idx % len(LECTURES)]
    doc = new_doc()
    n = 1

    # ── p1 封面 + 纲要
    doc.add_heading(f'模拟测试 · 第 {idx + 1} 讲', level=1)
    h(doc, title)
    p(doc, '本讲纲要：')
    p(doc, f'1. {idx + 1}.1 基本概念与定义')
    p(doc, f'2. {idx + 1}.2 三种实现方案的对照')
    p(doc, f'3. {idx + 1}.3 复杂度与常见误区')
    p(doc, f'4. {idx + 1}.4 例题')

    # ── p2 定义
    page(doc); n += 1
    h(doc, f'{idx + 1}.1 基本概念与定义')
    p(doc, f'{short}是本章的基础结构。它按逻辑次序把元素排成一条线性序列，'
            f'每个元素有唯一前驱与后继（首尾除外）。')
    p(doc, '两种实现路线：顺序存储用连续空间按下标定位；链式存储用指针把离散结点串起来。'
            '前者随机访问 O(1)，后者插入删除 O(1) 但要先找到位置。')

    # ── p3 三操作 + 四性质（含一张表 → lint 规则 29 的输入）
    page(doc); n += 1
    h(doc, f'{idx + 1}.2 三种实现方案的对照')
    p(doc, f'关于{short}的三个基本操作：查找、插入、删除。代价取决于实现方式，不取决于操作语义。')
    table(doc, [
        ['方案', '查找', '插入', '适用场景'],
        ['顺序表', 'O(1) 下标', 'O(n) 均摊', '读多写少'],
        ['单链表', 'O(n)', 'O(1) 已知前驱', '频繁插入删除'],
        ['双链表', 'O(n)', 'O(1) 已知结点', '需要双向遍历'],
    ])

    # ── p4 紧框小图（nearpage=false → 正常裁图路径）
    page(doc); n += 1
    h(doc, f'{idx + 1}.2.1 结构示意')
    p(doc, '下图给出两种存储布局的差异。')
    pic(doc, figdir / f'layout-{idx}.png', 250)
    p(doc, f'图 {idx + 1}-1 顺序表按连续空间排布，链表结点分散并由指针连接。')

    # ── p5-p6 复杂度与公式
    page(doc); n += 1
    h(doc, f'{idx + 1}.3 复杂度与常见误区')
    p(doc, '均摊分析：若每次扩展容量翻倍，n 次插入的总搬迁量为 1+2+4+…+n < 2n，故均摊 O(1)。')
    p(doc, '地址计算：设首地址为 base、元素大小为 s，则第 i 个元素的地址为 base + i × s。')

    page(doc); n += 1
    p(doc, '这一式子只对顺序存储成立；链式存储没有这样的封闭形式。'
            '关于边界条件：空表、单元素表、满表是三类必须单独处理的输入。')

    # ── p7 整页图（nearpage=true → 整页收下 / --split 取最小区域）
    page(doc); n += 1
    h(doc, f'{idx + 1}.3.1 整体结构')
    pic(doc, figdir / f'full-{idx}.png', 620)
    p(doc, f'图 {idx + 1}-2 整体结构：自上而下三层，每层含若干结点。')

    # ── p8-p11 填充（每讲不同措辞，避免被判重复）
    filler = [
        '关于命名：同一概念在不同教材里叫法不同（如「头结点」与「哨兵」），读题时以题面定义为准。',
        '关于图示：结构图给出空间关系，表格给出数值关系，两者不能互相替代。',
        '关于证明：复杂度结论通常给上界即可，但「均摊」类结论必须说清摊还的对象。',
        '关于实现细节：内存分配失败、指针悬空、越界访问，这三类在考试里一般只考概念。',
    ]
    while n < 11:
        page(doc); n += 1
        h(doc, f'{idx + 1}.3.{n - 6} 补充说明（{n}）')
        p(doc, filler[(n - 8) % len(filler)])
        p(doc, f'本页（第 {n} 页）属第 {idx + 1} 讲正文，内容与第 {n - 1}、{n + 1} 页连续。')

    # ── p12 撞车页：各讲在同一页放一张**内容不同**的图
    page(doc); n += 1
    h(doc, f'{idx + 1}.3.7 关键结构（第 12 页）')
    p(doc, f'下图是{short}的关键结构，考试常要求照着画。')
    pic(doc, figdir / f'key-{idx}.png', 300)
    p(doc, f'图 {idx + 1}-3 {short}的关键结构：三层自上而下，箭头表示指向关系。')

    # ── p13-p14 文字
    while n < 14:
        page(doc); n += 1
        p(doc, f'第 {n} 页：接续上文对{short}的讨论。'
                f'这里补充两点——第一，实现的正确性优先于效率；第二，效率的度量要说明前提。')

    # ── p15 例题（带步骤图，触发 stepfig）
    # 图要够大：pdf-figure 判「图」看 graphic＝框外墨迹占比，文字段落一多就会 <0.3 判成无图
    # （实测 260pt 图 + 四段文字 → graphic 0.16 → figure=false，stepfig 抓不到步骤图）。
    page(doc); n += 1
    h(doc, f'{idx + 1}.4 例题')
    p(doc, f'例 {idx + 1}-1：给定{short}的初始状态，写出插入一个元素后的结果。')
    pic(doc, figdir / f'step-{idx}.png', 430)
    p(doc, f'图 {idx + 1}-4 第 2 步「腾出空位」的状态：e1 之后整体后移。')
    p(doc, '答案：插入后长度加一，被插入位置之后的元素全部后移一位。')

    # ── p16..pages-1 填充；最后一页小结
    while n < pages - 1:
        page(doc); n += 1
        p(doc, f'第 {n} 页：本讲第 {idx + 1} 讲的延伸阅读。'
                f'三个误区之一在每页轮换：① 把均摊当最坏；② 认为链表一定更快；③ 忽略边界。')

    page(doc); n += 1
    h(doc, '本讲小结')
    p(doc, f'{short}的两种实现各有取舍；复杂度结论要带前提；'
            '图示给空间关系、表格给数值关系，二者互补。')

    assert n == pages, f'页数不符：造出 {n}，期望 {pages}'
    out = outdir / f'第{idx + 1}讲-{title}.docx'
    doc.save(out)
    return out


def main():
    outdir, figdir = Path(sys.argv[1]), Path(sys.argv[2])
    lectures = int(sys.argv[3])
    pages = int(sys.argv[4])
    outdir.mkdir(parents=True, exist_ok=True)
    for i in range(lectures):
        path = build_lecture(outdir, figdir, i, pages)
        print(path)


if __name__ == '__main__':
    main()
