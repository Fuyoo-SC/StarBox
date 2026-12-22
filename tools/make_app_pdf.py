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
VERSION = "17.0.0"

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
        Paragraph("把《星际公民》的遥测数据投到手机上：载具模式四页仪表 + 玩家模式生命体征，"
                  "并可直接在手机上触发游戏动作。本说明以 App 实际界面渲染图为插图，逐页介绍每个页面和功能。",
                  st_lead),
        Spacer(1, 16),
        info_box(
            "<b>本说明包含</b><br/>"
            "一、连接与启动：游戏连接 · 等待中 / 断开连接 · 新登机流程 · 启动画面 · 冷舰一键启动<br/>"
            "二、载具模式四页：飞行 / 能量 / 系统 / 战斗 · 地面载具 · 远程炮塔<br/>"
            "三、玩家模式：表情 · 生命体征面板 · 拖拽互换 · 心率告警 · 玩家星动栏<br/>"
            "四、全屏设置页（语言 / 配色 / 声音与反馈 / 关于星盒）· 配色拖放 · 星动栏 · 持续语音告警与检测新版本 · 不模拟按键<br/>"
            "五、手势速查与注意事项"),
        Spacer(1, 14),
        info_box(
            "<b>注意</b><br/>"
            "· 自定义模式内按钮大量未经测试及调整，请酌情使用。<br/>"
            "· 如有问题请反馈到 QQ 群：<b>1138724942</b>。<br/>"
            "· 非官方粉丝工具，与 RSI / CIG 无关联；仅使用 CIG 官方遥测接口，不读内存、不改游戏文件、不模拟输入。<br/>"
            "· 星盒不模拟按键、不注入、不改游戏文件；持续语音告警统一为首次立即 + 固定间隔（生命值每 60 秒、水分每 5 分钟、碰撞预警每 5 秒），且所有自动告警全局 5 秒最多播报一条（冷却期内多余告警直接丢弃，不排队补播）。<br/>"
            "· 本说明基于 v%s 界面（桌面渲染图，实机布局一致）；iOS 当前推荐 Safari PWA，TestFlight 原生包需 Apple Developer 凭据与 macOS 构建环境。" % VERSION,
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
        card(tmpdir, "waiting-seat.png", "「等待中」与「连接断开」",
             "等待中与断连页共用中心圆形雷达（点击雷达可呼出语音播报环并修改 / 保存语音设置；断连时本地暂存，重连后同步）；"
             "背景超大英文 WAITING / DISCONNECTED 以屏幕水平中轴居中（与前景文字同轴，字形高度占星动栏下方至底边带高的 80%），保持暗色不发光，由左至右慢速循环滚动并统一慢速呼吸，等待页保留底部动态频谱。\n"
             "· 点击进入驾驶座 → 先进入等待页识别当前载具（地面载具如 RSI 大熊座仅检测到已就座、无 vehicle.state 时从座位标签解析专属船名播放专属登机，不再一律显示通用 VEHICLE）→ 播放该载具专属 2.5 秒登机动画（进度条严格线性 0→99%）→ 2.5 秒时若尚未拿到真实载具面板则停在 99% 静默等待（不显示 WAITING VEHICLE DATA，中心船名与背景超大英文动画继续运行）→ 拿到真实 vehicle.state 面板后进度到 100% 并切入载具模式；仅就座的地面载具由客户端合成完整快照与本地电源模型，不空等也不闪空面板。\n"
             "· 离开驾驶座时检测到载具遥测丢失（即使角色仍短暂上报已就座）或收到离开事件，会立刻显示「等待中 · 正在离开驾驶位…」，角色落地后再切到玩家模式。\n"
             "· 左上角显示当前模式（等待中 / 载具模式 / 玩家模式）和延迟；右上角「游戏连接」显示 原生 FPS · 服务器 FPS。"),
        card(tmpdir, "boarding.png", "新登机动画（2.5 秒 · 不可跳过）",
             "检测到当前所驾驶载具后播放：全屏显示该载具英文船名，背景制造商超大英文名以屏幕水平中轴居中、由左至右慢速循环移动并统一慢速呼吸；"
             "进度条在 2.5 秒内严格线性由 0% 走到 99%，随后保持 99% 静默等待真实载具面板；真实面板到达后进度到 100% 并在同一帧丝滑切入载具模式；等待期间不显示 WAITING VEHICLE DATA，点击任意位置不会跳过。\n"
             "首次上舰只使用当前载具信息，不再显示上一艘飞船的缓存动画；真实载具遥测在登机途中到达会原地更新船名 / 厂商 / 级别且不重置 2.5 秒时钟。"),
        card(tmpdir, "cold-start.png", "一键启动（冷舰 / 没电的飞船）",
             "坐上一艘主电源关闭的飞船（包括飞行中关闭主电源）：中间圆环显示「主电源关闭」，底部速度表位置正确显示带脉冲高亮边框、电源图标、旋转刻度弧、扩散心跳环与启动进度条的「一键启动」，显示与可点热区完全一致。"
             "主电源按「OFF 优先、电源组为准」判定（飞船 ≥6/9 组在线，地面载具 ≥1 组；无电源块按关闭），移动速度不再作为通电依据，NOMINAL 告警滞后不再误判为已通电。"
             "按下后优先发送官方 v_flightready（主电源与引擎一起启动），随后切回速度表与血量护盾；主电源开启时则直接显示速度表。地面载具由客户端合成完整快照与本地电源模型：左右侧栏按钮状态、中心护盾 / 健康（健康 100、护盾随电源 0/1）与中心左右信息区均与飞船一致，首次进入及之后每次关闭主电源都恢复显示「一键启动」，启动成功切速度表，星动栏显示载具名与制造商；飞船在太空 / 大气中关闭主电源同样正常显示一键启动，不再与地面载具逻辑混淆。"),
    ]
    story.append(PageBreak())

    # ---------------- 二、飞船模式 ----------------
    story += part("二、载具模式（四页）")
    story += [
        Paragraph("「飞船模式」已更名为「载具模式」，同时适配全部飞船与地面载具（轮式 / 悬浮摩托 / 船艇；不含 ATLAS / ATLS / HM6）。"
                  "底部中央 4 个小圆点显示当前在第几页；点底部左右两侧的 ‹‹ / ›› 箭头翻页（或左右滑动）。"
                  "左上是模式，右上是「游戏连接」，顶部正中是星动栏（实时显示制造商 / 跃迁 / 降落 / 加力 / 告警等状态）。", st_lead),
        Spacer(1, 8),
        card(tmpdir, "page0.png", "第 1 页 · 飞行",
             "中间：船体 / 护盾环，左侧「飞行数据」（高度 ASL、雷达高度、垂直速度、航向、大气密度、状态），"
             "右侧「动力与燃料」（G 当前 / G 峰值、加力储备、推力输出、氢燃料、量子燃料、主模式）。\n"
             "两侧按键：起落架、垂直起降（VTOL）、机翼变形、耦合 / 解耦；采矿、打捞、高级 HUD、船灯（亮着的为开启状态）。\n"
             "底部：申请降落/起飞（ATC 请求）、速度条、模式切换（主模式：飞行 / 战斗 / 采矿 …）。\n"
             "地面载具（Ursa / Lynx / ROC / PTV / STV / Mule / Dragonfly / Nox / Cyclone / Ranger / Nova / Storm / MFC 等）"
             "显示行驶数据、速度、离地高度、航向、燃料与载具类型，不显示降落星动栏。"),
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
             "玩家生命值为 0 时心率显示红色 0，心率图停止动画并变为红色水平线；生命值恢复后心率与绿色心电图恢复正常。\n"
             "面板会盖住表情区，不挡两侧按钮与顶栏；再点一次「生命值」收起。"),
        card(tmpdir, "vitals-drag-hover.png", "拖拽互换（面板与左右卡片，任意两处）",
             "长按任意信息块或底部左右卡片即可拖到另一处互换：拖动时目标处会高亮描边，松手完成，高亮随即消失；排列随存档保存。\n"
             "例：把「血药浓度」拖到「饥饿」卡片上 → 卡片变成血药浓度，原位换回饥饿值。"),
        card(tmpdir, "star-maker.png", "星动栏（顶部中央 · 17.0.0 新核心）",
             "取代旧通知栏的灵动信息岛，默认以飞船制造商主题色循环动效显示制造商名；状态切换顺滑淡入淡出。\n"
             "· 量子跃迁：显示目的地、预计到达时间与实时进度条（左端起点、右端终点）。\n"
             "· 降落（待发版修复）：左侧以与右侧同字号同脉冲的醒目大字显示「距接触面距离：xxM / --M」，右侧显示「起落架状态：展开 / 收回」，中部留空时显示暗色呼吸 STARBOX；已着陆、起落架放下或雷达高度有效且低于 450m 均正确进入降落卡，收起离地后回到制造商卡；地面载具不显示降落星动栏。\n"
             "· 加力 / 导弹预警 / 受击：加力进度条（低于 25% 转橙色）、红色导弹预警大字、护盾/船体受击边框闪烁。\n"
             "· 不再提供通知中心或自定义通知项；仅在操作失败或发现新版本等必要通知时于星动栏下方气泡提示。\n"
             "· 玩家模式下左显示当前位置、右显示玩家名，正中为暗色呼吸 STARBOX 标志。"),
    ]
    story.append(PageBreak())

    # ---------------- 四、自定义 / 通知 / 语言 / 更新 ----------------
    story += part("四、自定义按钮 · 星动栏 · 语音 · 设置与更新")
    story += [
        card(tmpdir, "cust-ship.png", "自定义按钮（长按任意侧栏按钮进入）",
             "顶部按分类筛选：飞行 / 能量 / 舱门 / 模式·炮塔 / 武器 / 量子 / 采矿 / 打捞 / 扫描 / 玩家；菜单只显示还没放上去的按钮，并自动补齐空位。\n"
             "长按菜单按钮拖到同类按钮或左右两侧按钮上即可互换（被替换的按钮回到菜单原位）；拖到空槽直接放入；点「完成」退出。排列随存档保存。\n"
             "<b>注意：自定义模式内按钮大量未经测试及调整，请酌情使用。</b>"),
        card(tmpdir, "star-player.png", "玩家模式星动栏 · 必要气泡通知",
             "玩家模式下星动栏左侧以约旧版 3 倍的大字号显示当前位置（中英混合地址自动拆成中文主行 + 英文副行，短地址保持单行大字），"
             "右侧同款格式显示玩家名，正中间较暗较小的 STARBOX 呼吸显示。\n"
             "旧版通知中心与通知设置已移除；检测新版本、连接失败等必要通知会以气泡显示在星动栏下方并置于最前，不遮挡按钮。"),
        card(tmpdir, "settings-about.png", "全新全屏设置页（顶部齿轮进入）",
             "顶部不再保留独立 C / L 按钮，原 L 位置改为放大的正方形齿轮「设置」入口，右上角红色「退出」键。\n"
             "左侧四枚与载具模式左栏等高的正方形栏目：语言、配色、声音与反馈、关于星盒，图标全部图案化。\n"
             "关于星盒可上下滚动：当前版本、检测新版本、大字号致谢小黑 / VerseCopilot 与喵5 / MERIDIAN，每个项目附项目简介、内置版本与 GitHub 链接；支持作者按钮上方新增醒目橙色加粗提示「星盒制作不易，但是作者非常非常非常的穷，如果您对使用体验较满意并且有意愿资助作者，点击下方按钮跳转爱发电来加速星盒进步。」，底部「支持作者 · 爱发电」按钮。全 App 文本补齐 16 种语言（不含背景动画超大英文）。"),
        card(tmpdir, "settings-sound.png", "声音与反馈 · 按键音效与震动",
             "提供 关闭 + 4 种独立按键音效（清脆 / 气泡 / 机械 / 和弦），音量与震动强度使用格子滑动条 0–100% 可调。\n"
             "若系统震动被关闭，可点「系统震动被关闭？前往系统震动设置」进入手机系统设置页开启（不再申请或修改系统设置权限）。按键反馈只作用于星盒界面，不影响游戏内声音。"),
        card(tmpdir, "settings-language.png", "语言（16 种）与配色",
             "从齿轮进入设置页后在左侧切换「语言」或「配色」：16 种界面语言即时切换并自动记忆；配色可固定使用某船厂主题色，也可恢复跟随当前驾驶载具。"),
        card(tmpdir, "settings-colour.png", "配色页玩家主题色拖放",
             "「跟随游戏所驾驶船舶配色」右侧有一枚等大、关于中轴对称的组件「长按色块拖动至此设置玩家模式主题色」。\n"
             "长按任意色块后色块置暗，指尖下出现跟随手指移动的圆形半透明幽灵色块（直径等于方形色块宽，边缘高亮）；"
             "拖入右侧组件时目标高亮，松手仅改变玩家模式主题色并气泡提示「主题色已设置」，不影响载具模式配色与跟随游戏设置。"),
        card(tmpdir, "update-prompt.png", "检测新版本与浏览器 / GitHub 下载",
             "设置 → 关于星盒内可随时手动检测更新，多线路 version.json 兜底，不再因 GitHub API 不可达而误报「检查网络」；无新版本时提示「已是最新版本 · 17.0.0」。\n"
             "发现新版本后弹出询问：点「是，更新」打开系统浏览器前往 GitHub / Release 页面下载安装，App 内不再下载或安装 APK（移除 REQUEST_INSTALL_PACKAGES 与内置安装器 / ApkProvider，清单仅保留 INTERNET / ACCESS_NETWORK_STATE / VIBRATE）；「否」→ 这一版不再提示（更新的版本出现时仍会提示）。"),
    ]
    story.append(PageBreak())

    # ---------------- 五、速查 ----------------
    story += part("五、手势速查与注意事项")
    rows = [
        ["操作", "作用"],
        ["点底部 ‹‹ / ›› 箭头（或左右滑动）", "翻页（载具模式 4 页；玩家模式表情 5 页）"],
        ["点左上角「设置」", "全屏设置页：语言 / 配色 / 声音与反馈 / 关于星盒（检测更新、致谢、支持作者）"],
        ["长按配色色块并拖到右侧对称组件", "设置玩家模式主题色（只改玩家模式，松手气泡提示已设置）"],
        ["点右上角「游戏连接」", "填配对码 / 桥接地址 / 遥测口令，连接并保存"],
        ["星动栏", "顶部中央灵动信息岛：制造商 / 跃迁 / 降落 / 加力 / 导弹预警 / 受击 / 玩家模式"],
        ["等待中 / 连接断开中心雷达", "点雷达呼出环形语音菜单并保存语音设置；等待页保留频谱，背景超大 WAITING / DISCONNECTED 以屏幕水平中轴居中、占带高 80%、慢速左→右循环并统一慢呼吸"],
        ["进入驾驶座后的等待与登机动画", "等待页先识别载具（无 vehicle.state 时从 seatName 解析专属船名，如 Ursa），再播放当前载具 2.5 秒线性 0→99% 登机动画，2.5 秒无正常面板则停在 99% 静默等待（无 WAITING VEHICLE DATA），拿到真实面板后 100% 进入载具模式；不可点击跳过"],
        ["退出驾驶位", "检测到载具遥测丢失（即使角色仍短暂已就座）即进入等待页显示「正在离开驾驶位…」，中心雷达可呼出语音环，落地后切玩家模式"],
        ["星动栏降落卡", "触地 0M 后停留 3 秒自动恢复默认；再次起飞或收起起落架按实际状态切换"],
        ["所有自动语音告警", "全局 5 秒最多播报一条；冷却期内多余告警直接丢弃、不排队补播；玩家主动 AI 问答不受限"],
        ["环形语音菜单", "点击玩家 / 载具中心雷达或等待 / 断连雷达打开，内置 VerseCopilot 0.2.1：音色 / 识别语言 / 辅助降落 / 告警项"],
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
        "· 本工具是非官方粉丝工具，与 RSI / CIG 无关联；只通过 CIG 官方遥测接口工作：不读内存、不改游戏文件、不注入、不模拟按键，也不引入新的自动化。<br/>"
        "· 17.0.0 已彻底移除 SendInput 与全部按键模拟路径（配电热键、自动降落长按 N、失败短按 N 重试及相关 AI 映射 / 配置 / 文案）；"
        "服务端对已下线动作直接拒绝，按钮、显示、语音播报、AI 问答与辅助降落仅保留官方遥测与 TriggerGameAction 流程。<br/>"
        "· 17.0.0 待发版最终修正：登机 2.5 秒后停在 99% 静默等待（不显示 WAITING VEHICLE DATA，中心船名 / 背景超大英文动画不变），真实 vehicle.state 到达才 100% 进入，避免空面板闪现；地面载具新增 groundSynthetic 合成快照与本地电源模型，左右按钮、护盾（随电源 0/1）、健康 100、中心左右信息区、一键启动（首次及之后每次关电均恢复）、速度表与飞船一致，飞船与地面逻辑不再混淆；玩家生命值 0 时心率显示红色 0、心率图静止变红；关于星盒新增醒目支持作者提示；全 App 文本补齐 16 种语言（不含背景动画超大英文）；Android 移除 WRITE_SETTINGS / REQUEST_INSTALL_PACKAGES 与 ApkProvider，触感反馈仅引导系统设置，更新仅跳转浏览器 / GitHub，不加壳、不改包名、不塞无效字节；二轮实测修正：登机标题统一由 className 推导纯英文模型名（如 PALADIN），已确定标题不再被本地化名覆盖、消除进入面板前闪现；地面载具已通电时不再被默认 OFF 告警误判为一键启动，速度取绝对值实时显示；船灯开启高亮 / 关闭不高亮；三轮实测修正：地面载具登机动画同样 2.5 秒停 99% 静默等待至真实 vehicle.state 到达；已通电地面载具驾驶位生成正确显示速度表；地面载具速度解析兼容绝对值与多种字段；端口全锁 / 全解 / 切换直接发送官方端口动作、与门锁状态完全独立；Android 66 项预览回归与 Web headless 40 项校验通过，三端手机 / 平板适配复核。 四轮实测修正：地面载具登机 2.5 秒完成；修复本地电源模型粘住导致已通电仍显示一键启动；键盘 U 关电恢复一键启动；进入地面载具气泡提示暂无速度数据；退出驾驶位立即等待；关于星盒新增 Ko-fi；新增 Windows EXE（1024×640 最小尺寸、全屏、再开一端、电脑音频、无震动）。五轮实测修正：地面载具真实电源块写回本地电源模型并实时区分一键启动 / 速度表；等待、断开与登机背景超大英文对齐中心圈圆点；等待页频谱统一单色青蓝；EXE 玩家模式分页与 Android 一致、无空白页；EXE 新图标与大窗口流畅优化。<br/>"
        "· 手机与电脑要在同一 Wi-Fi / 热点下使用，不要在公共 Wi-Fi 上使用；配对码相当于钥匙，不要外传。<br/>"
        "· 官方遥测接口不提供退出遥控炮塔动作：退出炮塔请在游戏内按 Y。<br/>"
        "· 网页版与鸿蒙版共享同一套 17.0.0 界面与星动栏，完整语音引擎与快捷动作以电脑端桥接为准。",
        bg=colors.HexColor("#fff7e8"), border=colors.HexColor("#f0c36a")))
    story.append(Spacer(1, 8))
    story.append(Paragraph("安装与连接步骤见同目录「①-先看这里-配置说明.txt」；更详细的排错、遥测字段与动作清单见 core\\使用说明.md。",
                           st_pagehint))

    doc.build(story)
    print("wrote", OUT, os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    build()

