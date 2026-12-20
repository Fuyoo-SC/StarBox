# -*- coding: utf-8 -*-
"""Builds ④-App使用说明.pdf (illustrated Android App guide) from android/preview/out renders.

Usage:  python tools/make_app_pdf.py
Needs:  reportlab, Pillow   (python -m pip install reportlab Pillow)
"""
import os
import sys
import tempfile

from PIL import Image
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (BaseDocTemplate, Frame, Image as RLImage, KeepTogether,
                                NextPageTemplate, PageBreak, PageTemplate, Paragraph,
                                Spacer, Table, TableStyle)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.path.join(ROOT, "android", "preview", "out")
OUT = os.path.join(ROOT, "④-App使用说明.pdf")
VERSION = "16.9.1"

NAVY = colors.HexColor("#12305c")
ACCENT = colors.HexColor("#2f6fed")
INK = colors.HexColor("#1d2433")
MUTED = colors.HexColor("#5b6a82")
PANEL = colors.HexColor("#eef3fb")
LINE = colors.HexColor("#c9d6ea")

pdfmetrics.registerFont(TTFont("YH", "C:/Windows/Fonts/msyh.ttc", subfontIndex=0))
pdfmetrics.registerFont(TTFont("YHB", "C:/Windows/Fonts/msyhbd.ttc", subfontIndex=0))
pdfmetrics.registerFontFamily("YH", normal="YH", bold="YHB", italic="YH", boldItalic="YHB")

st_title = ParagraphStyle("t", fontName="YHB", fontSize=30, leading=38, textColor=NAVY)
st_sub = ParagraphStyle("s", fontName="YH", fontSize=13, leading=20, textColor=ACCENT, spaceBefore=2)
st_lead = ParagraphStyle("lead", fontName="YH", fontSize=10.5, leading=17, textColor=INK)
st_h1 = ParagraphStyle("h1", fontName="YHB", fontSize=15, leading=22, textColor=NAVY,
                       spaceBefore=2, spaceAfter=2)
st_card = ParagraphStyle("card", fontName="YHB", fontSize=12.5, leading=18, textColor=NAVY,
                         spaceBefore=2, spaceAfter=3)
st_desc = ParagraphStyle("desc", fontName="YH", fontSize=9.3, leading=13.8, textColor=INK)
st_note = ParagraphStyle("note", fontName="YH", fontSize=9.3, leading=14.5, textColor=INK)
st_pagehint = ParagraphStyle("ph", fontName="YH", fontSize=9, leading=12, textColor=MUTED)

PAGE_W, PAGE_H = A4
LM = RM = 34
TM, BM = 42, 44
CONTENT_W = PAGE_W - LM - RM


def on_page(canvas, doc):
    canvas.saveState()
    canvas.setStrokeColor(LINE)
    canvas.setLineWidth(0.6)
    canvas.line(LM, BM - 12, PAGE_W - RM, BM - 12)
    canvas.setFont("YH", 8)
    canvas.setFillColor(MUTED)
    canvas.drawString(LM, BM - 24, "星盒 StarBox · App 使用说明 v%s（Android 原生 App）" % VERSION)
    canvas.drawRightString(PAGE_W - RM, BM - 24, "第 %d 页" % doc.page)
    canvas.restoreState()


def on_cover(canvas, doc):
    canvas.saveState()
    canvas.setFillColor(NAVY)
    canvas.rect(0, PAGE_H - 14, PAGE_W, 14, stroke=0, fill=1)
    canvas.setFillColor(ACCENT)
    canvas.rect(0, PAGE_H - 18, PAGE_W, 4, stroke=0, fill=1)
    canvas.setFillColor(NAVY)
    canvas.rect(0, 0, PAGE_W, 10, stroke=0, fill=1)
    canvas.restoreState()


def jpeg(name, tmpdir, width=1600):
    src = os.path.join(SHOTS, name)
    im = Image.open(src)
    if im.mode == "RGBA":
        bg = Image.new("RGB", im.size, (11, 22, 40))
        bg.paste(im, mask=im.split()[3])
        im = bg
    else:
        im = im.convert("RGB")
    if im.width > width:
        im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    dst = os.path.join(tmpdir, os.path.splitext(name)[0] + ".jpg")
    im.save(dst, "JPEG", quality=88, optimize=True)
    return dst


def card(tmpdir, shot, title, desc):
    """One illustration block: bold title -> wide screenshot -> description paragraph."""
    path = jpeg(shot, tmpdir)
    w = CONTENT_W
    h = w * 900.0 / 2000.0
    img = RLImage(path, width=w, height=h)
    desc = desc.replace("\n", "<br/>")
    return KeepTogether([
        Paragraph(title, st_card),
        img,
        Spacer(1, 3),
        Paragraph(desc, st_desc),
        Spacer(1, 9),
    ])


def part(title):
    t = Table([[Paragraph(title, st_h1)]], colWidths=[CONTENT_W])
    t.setStyle(TableStyle([
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("LINEBEFORE", (0, 0), (0, 0), 3.2, ACCENT),
        ("BACKGROUND", (0, 0), (-1, -1), PANEL),
    ]))
    return [Spacer(1, 4), t, Spacer(1, 6)]


def info_box(html, bg=PANEL, border=LINE):
    t = Table([[Paragraph(html, st_note)]], colWidths=[CONTENT_W])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), bg),
        ("BOX", (0, 0), (-1, -1), 0.7, border),
        ("LEFTPADDING", (0, 0), (-1, -1), 10),
        ("RIGHTPADDING", (0, 0), (-1, -1), 10),
        ("TOPPADDING", (0, 0), (-1, -1), 7),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
    ]))
    return t


def build():
    tmpdir = tempfile.mkdtemp(prefix="starbox_pdf_")
    doc = BaseDocTemplate(OUT, pagesize=A4, leftMargin=LM, rightMargin=RM, topMargin=TM,
                          bottomMargin=BM, title="星盒 StarBox · App 使用说明",
                          author="StarBox", subject="StarBox Android App guide")
    frame = Frame(LM, BM, CONTENT_W, PAGE_H - TM - BM, id="f", leftPadding=0, rightPadding=0,
                  topPadding=0, bottomPadding=0)
    doc.addPageTemplates([
        PageTemplate(id="cover", frames=[frame], onPage=on_cover),
        PageTemplate(id="body", frames=[frame], onPage=on_page),
    ])

    story = [NextPageTemplate("body")]

    # ---------------- cover ----------------
    story += [
        Spacer(1, 54),
        Paragraph("星盒 StarBox", st_title),
        Paragraph("App 使用说明 · v%s" % VERSION, st_sub),
        Spacer(1, 14),
        Paragraph("把《星际公民》的遥测数据投到手机上：飞船模式四页仪表 + 玩家模式生命体征，"
                  "并可直接在手机上触发游戏动作。本说明以 App 实际界面渲染图为插图，逐页介绍每个页面和功能。",
                  st_lead),
        Spacer(1, 16),
        info_box(
            "<b>本说明包含</b><br/>"
            "一、连接与启动：游戏连接 · 等待中 · 启动画面 · 冷舰一键启动<br/>"
            "二、飞船模式四页：飞行 / 能量 / 系统 / 战斗 · 远程炮塔<br/>"
            "三、玩家模式：表情 · 生命体征面板 · 拖拽互换 · 心率告警<br/>"
            "四、自定义按钮 · 通知栏与通知设置 · 语言（16 种）· 自动检测新版本<br/>"
            "五、手势速查与注意事项"),
        Spacer(1, 14),
        info_box(
            "<b>注意</b><br/>"
            "· 自定义模式内按钮大量未经测试及调整，请酌情使用。<br/>"
            "· 如有问题请反馈到 QQ 群：<b>1138724942</b>。<br/>"
            "· 非官方粉丝工具，与 RSI / CIG 无关联；仅使用 CIG 官方遥测接口，不读内存、不改游戏文件、不模拟输入。<br/>"
            "· 本说明基于 v%s 界面（桌面渲染图，实机布局一致）；iOS 请使用网页版（功能较少）。" % VERSION,
            bg=colors.HexColor("#fff7e8"), border=colors.HexColor("#f0c36a")),
        Spacer(1, 30),
        Paragraph("截图说明：为保证可读性，部分截图中的数据（如飞船名 Aurora Mk2、速度 312 m/s）为演示数据。",
                  st_pagehint),
        PageBreak(),
    ]

    # ---------------- 一、连接与启动 ----------------
    story += part("一、连接与启动")
    story += [
        card(tmpdir, "splash-aegs_gladius.png", "启动 / 切换飞船画面",
             "打开 App、刚连上游戏或切换飞船时的进场动画：按飞船制造商显示品牌字标与同步进度条，"
             "随后进入驾驶舱主界面。"),
        card(tmpdir, "link.png", "「游戏连接」面板（右上角）",
             "第一次使用：点右上角「游戏连接」→ 在「配对码」槽里填入电脑黑窗口显示的 6 位数字 → 点「连接并保存」。\n"
             "· 桥接地址：一般会自动找到并填好；找不到时手动填 http://电脑IP:8787（电脑黑窗口里有打印）。\n"
             "· 遥测口令：留空即可（桥接会自动读取本机游戏配置）。\n"
             "· 直接在槽位内输入，不会有旧的安卓输入面板打扰；配对码本机记住，之后不用再填。"),
        card(tmpdir, "waiting-seat.png", "「等待中」画面（未在驾驶位）",
             "没坐进驾驶座、或刚离开驾驶位时显示「等待中」和下方的频谱波浪动画。\n"
             "· 坐进驾驶座 → 自动切到飞船模式；离开驾驶座 → 自动切到玩家模式；完全断开连接 → 醒目大字提示已断开。\n"
             "· 左上角显示当前模式（等待中 / 玩家模式 / 飞船模式）和延迟；右上角「游戏连接」显示 原生 FPS · 服务器 FPS。"),
        card(tmpdir, "cold-start.png", "一键启动（冷舰 / 没电的飞船）",
             "坐上一艘主电源关闭的飞船：中间圆环显示「主电源关闭」，底部速度表位置变成「一键启动」。"
             "点一下即发送主电源开启指令，不用再去键盘上找电源开关。"),
    ]
    story.append(PageBreak())

    # ---------------- 二、飞船模式 ----------------
    story += part("二、飞船模式（四页）")
    story += [
        Paragraph("底部中央 4 个小圆点显示当前在第几页；点底部左右两侧的 ‹‹ / ›› 箭头翻页（或左右滑动）。"
                  "左上是模式，右上是「游戏连接」，顶部横条是最新一条通知（点一下展开全部，长按进通知设置）。", st_lead),
        Spacer(1, 8),
        card(tmpdir, "page0.png", "第 1 页 · 飞行",
             "中间：船体 / 护盾环，左侧「飞行数据」（高度 ASL、雷达高度、垂直速度、航向、大气密度、状态），"
             "右侧「动力与燃料」（G 当前 / G 峰值、加力储备、推力输出、氢燃料、量子燃料、主模式）。\n"
             "两侧按键：起落架、垂直起降（VTOL）、机翼变形、耦合 / 解耦；采矿、打捞、高级 HUD、船灯（亮着的为开启状态）。\n"
             "底部：申请降落/起飞（ATC 请求）、速度条、模式切换（主模式：飞行 / 战斗 / 采矿 …）。"),
        card(tmpdir, "page1.png", "第 2 页 · 能量",
             "左侧：主电源、武器电源、推进电源、护盾电源 4 个开关及其状态。\n"
             "中间：9 组电源组件（发电机 / 武器 / 推进 / 护盾 / 冷却器 / 生命维持 / 重力发生器 / 传感器 / 护盾发射器）是否在线，"
             "以及「系统告警」（电力 / 武器 / 推进 / 护盾 / 冷却 / 量子引擎 / 雷达 / 接近 / 被击中 / 导弹）。\n"
             "右侧：全部开启、全部关闭、紧急离机、自毁（需长按）。"),
        card(tmpdir, "page2.png", "第 3 页 · 系统",
             "左侧：舱门全开、舱门全关、全部上锁、全部解锁。\n"
             "中间：「舱门与灯光」（舱门开合、舱门锁、船灯、夜视、高级 HUD、停火区、位置）与「量子引擎」"
             "（状态、目的地、预计到达、蓄能、校准、作业模式）。\n"
             "右侧：申请装卸区、切换舱门、端口全锁、端口全解。"),
        card(tmpdir, "page3.png", "第 4 页 · 战斗",
             "左侧：预瞄提前/滞后、预判线、准心放大、交错开火。\n"
             "中间：「武器」（就绪 / 总数、预设、云台、预瞄、预判线、准星组合…）与「战斗读数」（护盾、船体、诱饵、噪声弹、接近告警、被击中、导弹）。\n"
             "右侧：准星组合、准心淡出、远程炮塔、弹射（需长按）。"),
        card(tmpdir, "page3-turret.png", "远程炮塔（单键循环）",
             "「远程炮塔」按当前飞船 / 座位实际可用的炮塔数量循环：圣骑士副驾只有 1 个（按一下进入，按钮变成「退出炮塔」）；"
             "C2 有 2 个（进入炮塔 1 → 进入炮塔 2 → 退出）。\n"
             "官方遥测接口目前没有开放「退出遥控炮塔」动作：点「退出炮塔」会提示在游戏内按 Y 退出（游戏画面右下角提示「退出遥控炮塔 [Y]」），"
             "在游戏里退出后按钮自动复位为「进入炮塔 1」。绝不会发送离座 / 弹射动作。"),
    ]
    story.append(PageBreak())

    # ---------------- 三、玩家模式 ----------------
    story += part("三、玩家模式")
    story += [
        card(tmpdir, "player.png", "玩家模式 · 表情",
             "离开驾驶座自动切换：中间是表情格（左右翻页，点一下发送对应表情），长按表情可拖到「生命值」卡片上收藏 / 取消收藏（最多 10 个）。\n"
             "左侧：手电、头盔、擦面罩、手机界面（Mobiglas）。底部三张卡片：水分、生命值（点它展开生命体征面板）、饥饿。"),
        card(tmpdir, "vitals-layout-3.png", "生命体征面板（点底部「生命值」展开 / 收起）",
             "心率（带实时心电图）、氧气、体温、血药浓度、辐射、重力、气压、外部温度、可呼吸。\n"
             "面板会盖住表情区，不挡两侧按钮与顶栏；再点一次「生命值」收起。"),
        card(tmpdir, "vitals-drag-hover.png", "拖拽互换（面板与左右卡片，任意两处）",
             "长按任意信息块或底部左右卡片即可拖到另一处互换：拖动时目标处会高亮描边，松手完成，高亮随即消失；排列随存档保存。\n"
             "例：把「血药浓度」拖到「饥饿」卡片上 → 卡片变成血药浓度，原位换回饥饿值。"),
        card(tmpdir, "vitals-heart-yellow.png", "心率告警（黄色 / 红色两级）",
             "心率超过阈值时：整个心率板块变黄色告警；更高（危险值）时变红色告警——底色变暗黄 / 暗红、边框闪烁并外发光，"
             "标签、数值、BPM 与心电图同步变色脉动。心率放在面板任意格或左右卡片上都生效。"),
    ]
    story.append(PageBreak())

    # ---------------- 四、自定义 / 通知 / 语言 / 更新 ----------------
    story += part("四、自定义按钮 · 通知 · 语言 · 更新")
    story += [
        card(tmpdir, "cust-ship.png", "自定义按钮（长按任意侧栏按钮进入）",
             "顶部按分类筛选：飞行 / 能量 / 舱门 / 模式·炮塔 / 武器 / 量子 / 采矿 / 打捞 / 扫描 / 玩家；菜单只显示还没放上去的按钮，并自动补齐空位。\n"
             "长按菜单按钮拖到同类按钮或左右两侧按钮上即可互换（被替换的按钮回到菜单原位）；拖到空槽直接放入；点「完成」退出。排列随存档保存。\n"
             "<b>注意：自定义模式内按钮大量未经测试及调整，请酌情使用。</b>"),
        card(tmpdir, "notif-expand.png", "通知栏（点一下展开，再点一下缩回）",
             "顶部横条是最新一条通知：新通知从上方滑入、覆盖旧通知。点一下展开全部（最多 7 条），再点一下缩回。\n"
             "展开后每条右侧的红色 × = 删除这一条；长按红叉 = 清空全部。"),
        card(tmpdir, "notif-settings.png", "通知设置（长按通知栏进入）",
             "27 类通知逐项开关（合约接取 / 完成 / 目标更新、主电源、起落架、机翼、着陆、模式切换、护盾破碎 / 告急、"
             "系统严重警告、导弹来袭、停火区、量子航行、舱门、船灯、夜视、上下驾驶位、飞船切换、角色事件……），默认只打开常用的一批。"),
        card(tmpdir, "lang-panel.png", "语言（左上角「L」按钮）与「检测新版本」",
             "共 16 种语言：简体中文、繁體中文、English、日本語、Français、Русский、Español、Deutsch、Português、Italiano，\n"
             "以及韩语、土耳其语、波兰语、荷兰语、阿拉伯语、印地语。\n"
             "右上角「检测新版本」可随时手动检查更新，结果会在这里提示（已是最新版本 / 发现新版本弹窗 / 检测失败）。"),
        card(tmpdir, "update-prompt.png", "发现新版本",
             "每次启动 App 会静默检测 GitHub 上的新版本：有新版本时弹出这个窗口显示版本号与当前版本。\n"
             "「是，更新」→ 用系统浏览器打开新 APK 下载；「否」→ 这一版不再提示（更新的版本出现时仍会提示）。"),
    ]
    story.append(PageBreak())

    # ---------------- 五、速查 ----------------
    story += part("五、手势速查与注意事项")
    rows = [
        ["操作", "作用"],
        ["点底部 ‹‹ / ›› 箭头（或左右滑动）", "翻页（飞船模式 4 页；玩家模式表情 4 页）"],
        ["点左上角「L」", "语言面板（16 种语言）+ 检测新版本"],
        ["点右上角「游戏连接」", "填配对码 / 桥接地址 / 遥测口令，连接并保存"],
        ["点顶部通知横条", "展开全部通知；再点一下缩回"],
        ["长按通知栏", "通知设置（27 类开关）"],
        ["长按任意侧栏按钮", "进入自定义按钮模式（拖拽互换）"],
        ["长按表情拖到「生命值」卡片", "收藏 / 取消收藏表情（最多 10 个）"],
        ["点「生命值」卡片", "展开 / 收起生命体征面板"],
        ["长按面板块或底部左右卡片并拖动", "任意两处互换位置（松手完成）"],
        ["长按「自毁」「弹射」", "需要长按确认才会触发"],
    ]
    data = [[Paragraph("<b>%s</b>" % c if i == 0 else c, st_note) for c in r] for i, r in enumerate(rows)]
    tbl = Table(data, colWidths=[CONTENT_W * 0.42, CONTENT_W * 0.58], repeatRows=1)
    tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), PANEL),
        ("TEXTCOLOR", (0, 0), (-1, 0), NAVY),
        ("GRID", (0, 0), (-1, -1), 0.5, LINE),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    story += [tbl, Spacer(1, 14)]
    story.append(info_box(
        "<b>注意事项</b><br/>"
        "· 自定义模式内按钮大量未经测试及调整，请酌情使用。<br/>"
        "· 如有问题请反馈到 QQ 群：<b>1138724942</b>。<br/>"
        "· 本工具是非官方粉丝工具，与 RSI / CIG 无关联；只通过 CIG 官方遥测接口工作：不读内存、不改游戏文件、不模拟输入。<br/>"
        "· 手机与电脑要在同一 Wi-Fi / 热点下使用，不要在公共 Wi-Fi 上使用；配对码相当于钥匙，不要外传。<br/>"
        "· 官方遥测接口不提供退出遥控炮塔动作：退出炮塔请在游戏内按 Y。<br/>"
        "· 网页版（iPhone / iPad Safari）只有实时仪表与快捷按键，完整功能在 Android 原生 App。",
        bg=colors.HexColor("#fff7e8"), border=colors.HexColor("#f0c36a")))
    story.append(Spacer(1, 8))
    story.append(Paragraph("安装与连接步骤见同目录「①-先看这里-配置说明.txt」；更详细的排错、遥测字段与动作清单见 core\\使用说明.md。",
                           st_pagehint))

    doc.build(story)
    print("wrote", OUT, os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    build()