# -*- coding: utf-8 -*-
"""星盒 StarBox 17.0.5 正式版 使用说明书（图文完整功能与按键操作版）"""
import os
from PIL import Image as PILImage
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib.colors import HexColor, white
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import BaseDocTemplate, Frame, PageTemplate, Paragraph, Spacer, PageBreak, Table, TableStyle, Image as RLImage

ROOT = r'D:\StarCitizen\StarBox_17'
IMG = os.path.join(ROOT, 'docs', 'release')
OUT = os.path.join(ROOT, '星盒说明书.pdf')
pdfmetrics.registerFont(TTFont('YH', r'C:\Windows\Fonts\msyh.ttc'))
pdfmetrics.registerFont(TTFont('YHB', r'C:\Windows\Fonts\msyhbd.ttc'))
NAVY = HexColor('#0B1B33'); BLUE = HexColor('#0E6FA8'); ORANGE = HexColor('#D9641E'); DIM = HexColor('#5B6F85'); GREY = HexColor('#35506B')

def st(name, size=10.5, leading=None, color=HexColor('#1B2E44'), bold=False, align=TA_LEFT, space=4):
    return ParagraphStyle(name, fontName='YHB' if bold else 'YH', fontSize=size, leading=leading or size*1.65, textColor=color, alignment=align, spaceAfter=space)
body = st('body', 10.2, 17.2)
small = st('small', 9.0, 14.6, GREY)
h1 = st('h1', 18, 25, NAVY, True, space=7)
h2 = st('h2', 12.2, 19, BLUE, True, space=3)
cap = st('cap', 9, 13.5, DIM, False, TA_CENTER, 2)
warn = st('warn', 10.2, 16.5, ORANGE, True, space=2)

def page_bg(c, doc):
    c.saveState()
    if doc.page == 1:
        c.setFillColor(HexColor('#0B1B33')); c.rect(0, 0, A4[0], A4[1], stroke=0, fill=1)
        c.setFillColor(HexColor('#12345A')); c.rect(0, A4[1]-10*mm, A4[0], 10*mm, stroke=0, fill=1)
        c.setFillColor(HexColor('#56C8FF')); c.setFont('YH', 8.5); c.drawString(16*mm, A4[1]-7*mm, '星盒 StarBox 17.0.5 正式版 · 使用说明书')
        c.setFillColor(HexColor('#8FA6C4')); c.drawRightString(A4[0]-16*mm, 10*mm, '作者游戏内 ID：Fuyoo')
    else:
        c.setFillColor(HexColor('#F5F8FC')); c.rect(0, 0, A4[0], A4[1], stroke=0, fill=1)
        c.setFillColor(HexColor('#0B1B33')); c.rect(0, A4[1]-11*mm, A4[0], 11*mm, stroke=0, fill=1)
        c.setFillColor(HexColor('#56C8FF')); c.rect(0, A4[1]-12*mm, A4[0], 1.2*mm, stroke=0, fill=1)
        c.setFillColor(HexColor('#E8F0F8')); c.setFont('YH', 8.5); c.drawString(16*mm, A4[1]-7.2*mm, '星盒 StarBox 17.0.5 正式版 · 使用说明书')
        c.setFillColor(HexColor('#7C91A8')); c.drawRightString(A4[0]-16*mm, 10*mm, '第 %d 页 · 作者游戏内 ID：Fuyoo' % doc.page)
    c.restoreState()

class Doc(BaseDocTemplate):
    def __init__(self, fn):
        BaseDocTemplate.__init__(self, fn, pagesize=A4, leftMargin=18*mm, rightMargin=18*mm, topMargin=18*mm, bottomMargin=16*mm)
        frame = Frame(18*mm, 16*mm, A4[0]-36*mm, A4[1]-34*mm, id='f', showBoundary=0)
        self.addPageTemplates([PageTemplate(id='p', frames=[frame], onPage=page_bg, pagesize=A4)])

doc = Doc(OUT)
S = []
def P(text, style=body): S.append(Paragraph(text, style))
def SP(h=4): S.append(Spacer(1, h*mm))
def PB(): S.append(PageBreak())
def picture(path, width_mm, max_h_mm=92, caption=None):
    p = os.path.join(IMG, path); w, h = PILImage.open(p).size
    ww = width_mm*mm; hh = ww*h/w
    if hh > max_h_mm*mm: hh = max_h_mm*mm; ww = hh*w/h
    S.append(Spacer(1, 2*mm))
    img = RLImage(p, width=ww, height=hh); img.hAlign = 'CENTER'; S.append(img)
    if caption: S.append(Paragraph(caption, cap))
    S.append(Spacer(1, 2*mm))
def table(rows, widths, font=9.0, lead=13.5):
    data = [[Paragraph('<b>%s</b>' % c, st('th', font, lead, white, True)) for c in rows[0]]]
    for r in rows[1:]:
        data.append([Paragraph(str(c), st('td', font, lead)) for c in r])
    t = Table(data, colWidths=widths, repeatRows=1)
    t.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),HexColor('#12345A')),('ROWBACKGROUNDS',(0,1),(-1,-1),[HexColor('#FFFFFF'),HexColor('#EEF4FA')]),('GRID',(0,0),(-1,-1),0.4,HexColor('#B8C9DB')),('VALIGN',(0,0),(-1,-1),'TOP'),('LEFTPADDING',(0,0),(-1,-1),5),('RIGHTPADDING',(0,0),(-1,-1),5),('TOPPADDING',(0,0),(-1,-1),4),('BOTTOMPADDING',(0,0),(-1,-1),4)]))
    S.append(t); SP(4)

# ---------- cover ----------
S.append(Spacer(1, 10*mm))
S.append(Paragraph('星盒 <font color="#56C8FF">StarBox</font>', st('t', 34, 42, white, True, TA_CENTER, 4)))
S.append(Paragraph('17.0.5 正式版 使用说明书', st('t2', 16, 22, HexColor('#56C8FF'), False, TA_CENTER, 4)))
S.append(Paragraph('星际公民 · 手机 / 平板遥测仪表盘 ｜ 电脑端 · 桥接程序 · 移动端', st('t3', 10.5, 16, HexColor('#8FA6C4'), False, TA_CENTER, 8)))
picture('cover.png', 162, 92)
S.append(Spacer(1, 8*mm))
S.append(Paragraph('开源免费 · 实时遥测 · 支持 Android / iOS / 鸿蒙 / Windows', st('t4', 11, 16, white, False, TA_CENTER, 3)))
S.append(Paragraph('本说明书覆盖全部功能与按键操作：驾驶舱、飞船 / 载具、玩家模式、语音播报设置、桥接程序、桌面端与多设备适配', st('t5', 9, 14, HexColor('#8FA6C4'), False, TA_CENTER, 4)))
S.append(Paragraph('作者游戏内 ID：Fuyoo ｜ 官方 QQ 群：1138724942', st('t6', 9.5, 14, HexColor('#8FA6C4'), False, TA_CENTER, 2)))
PB()

# ---------- 1 ----------
P('一、快速开始（7 个文件怎么用）', h1)
P('解压后 StarBox 文件夹内只保留以下 7 项，按顺序操作即可完成安装、配对与连接。', body)
table([
    ['文件', '用途'],
    ['StarBoxBridge.exe', '电脑桥接主程序：双击启动，首次自动解压内置组件和语音引擎，显示 6 位配对码、语音播报状态与地址复制按钮。'],
    ['StarBox.exe', 'Windows 桌面端：双击后自动读取配对码并连接桥接，直接进入星盒驾驶舱。'],
    ['StarBox.apk', 'Android / HarmonyOS 4 客户端，已适配手机与平板横屏。'],
    ['IOS用户看这里.txt', 'iPhone / iPad 用 Safari 添加到主屏幕的步骤说明。'],
    ['鸿蒙用户看这里.txt', 'HarmonyOS 4 安装 APK、HarmonyOS NEXT 使用网页或工程构建的说明。'],
    ['使用步骤.txt', '最简文字版全流程说明与常见问题。'],
    ['星盒说明书.pdf', '本说明书：全部功能、按键操作、桥接、桌面端、移动端与常见问题。'],
], [40*mm, 128*mm])
P('三步连接', h2)
P('1. 电脑如未安装 Node.js，请先安装 <b>Node.js 18 或更高版本</b>；双击 <b>StarBoxBridge.exe</b>，等待窗口中央显示 6 位配对码。<br/>2. 手机 / 平板与电脑连接<b>同一个 Wi-Fi</b>；安卓装 APK，iPhone 用 Safari 访问网页版，鸿蒙见对应说明。<br/>3. 首次在星盒「游戏连接」填 <b>电脑IP:8787</b> 与 6 位配对码；桌面端 StarBox.exe 会自动读取连线。')
SP(2)
P('注意：Windows 防火墙需允许 StarBoxBridge.exe 与 Node.js；游戏内需开启 Telemetry 遥测。手机与电脑需在同一局域网；首次启动桥接会解压内置组件（约几秒到十几秒）。', warn)
PB()

# ---------- 2 ----------
P('二、驾驶舱总览与通用操作', h1)
picture('05-mobile-ship.png', 148, 62, '▲ 星盒驾驶舱 · 手机横屏飞船模式')
P('星盒驾驶舱以中央动态雷达中心圈为核心，分为顶栏、左侧 / 右侧设备与信息面板、底部模式切换与功率 / 速度区；页面内容可左右翻页，所有操作均可在触屏或桌面鼠标完成。', body)
table([
    ['区域 / 按键', '功能与操作'],
    ['顶栏 · 左侧「连接断开」', '显示当前延迟与连接状态；在已连接状态下点击可断开连接（断开后可查看原因或进入预览）。'],
    ['顶栏 · 设置齿轮', '打开全屏设置页：语言、配色、声音与反馈、关于星盒。'],
    ['顶栏 · 星动栏', '中轴对称显示当前飞船 / 载具 / 地点、连接状态，以及降落、跃迁、加力、导弹预警、受击等动态提示。'],
    ['顶栏 · 右侧「游戏连接」', '显示与游戏 / 桥接的连接状态；未连接时可进入配对或「预览模式」。'],
    ['中央雷达中心圈', '点击中心圈打开 / 关闭语音环形菜单；依次可进入 AI 音色、播报项目、语音播报设置、试听、AI 大脑、辅助降落等。'],
    ['左右侧切角箭头', '上一页 / 下一页切换；切换时仅侧键与信息面板滑出 / 滑入，中心圈、顶栏和底栏保持静止。'],
    ['底部「模式切换」', '在飞船 / 载具模式与玩家模式之间切换，整体配色与信息面板同步变化。'],
    ['底部「申请降落 / 起飞」', '飞船模式下请求 ATC 降落或起飞许可；请求中显示忙碌状态。'],
    ['预览模式', '断开页或未启动游戏时可点「预览模式」离线体验全部界面与按键；预览不会向游戏发送输入。'],
], [46*mm, 122*mm])
P('多设备操作说明：触屏设备用点按操作；Windows 桌面端使用鼠标点击，F11 切换全屏、Esc 退出全屏；桥接窗口 Ctrl+C 可复制配对码。', small)
PB()

# ---------- 3 ----------
P('三、飞船 / 载具模式：功能与按键', h1)
picture('02-desktop-ship.png', 152, 80, '▲ 飞船模式：中央雷达圈、左右设备键、飞行数据与燃料面板')
P('模拟仪表盘实时显示飞船 / 地面载具遥测；左侧为飞行控制，右侧为设备与模式，中央为护盾 / 船体雷达与关键读数。点击带状态的功能键会向游戏发送对应操作，并在等待遥测确认时显示忙碌 / 高亮。', body)
table([
    ['按键 / 区域', '功能说明'],
    ['起落架 GEAR', '切换起落架展开 / 收起；当前状态实时显示为「已展开 / 已收起」。'],
    ['垂直起降 VTOL', '切换垂直起降模式（支持 VTOL 的飞船有效），显示开 / 关状态。'],
    ['机翼变形 WING', '切换机翼展开 / 收拢，实时显示变形状态。'],
    ['耦合 COUPLED', '切换飞行耦合模式，开启时按钮高亮。'],
    ['申请降落 / 起飞 ATC', '向 ATC 请求降落或起飞许可，等待时显示忙碌状态。'],
    ['采矿 MINING', '切换采矿设备激光开关。'],
    ['打捞 SALVAGE', '切换打捞 / 回收设备。'],
    ['高级 HUD ADV HUD', '切换飞船高级 HUD 显示。'],
    ['船灯 LIGHTS', '切换飞船船灯；开启高亮、关闭不高亮，点击后即时反馈并等待遥测确认。'],
    ['模式切换 MASTER MODE', '切换飞船主模式（如 NAV / SCM 等，随飞船支持情况变化）。'],
    ['底部主电源 / 一键启动', '主电源关闭（包括无电源飞船入座或按 U 断电）时显示「一键启动」；点击后飞船先通主电源，遥测确认后再启动引擎，补全包括引擎在内的应启动组件；地面载具沿用本地模拟与原有回退。电源在线时该区域切换为速度表。'],
    ['护盾 / 船体中心雷达', '显示护盾百分比、船体（HULL）百分比与动态雷达；受击、护盾危险时变红闪烁。'],
    ['左右信息面板', '显示飞行数据（速度、高度、雷达高度、垂直速度、航向、大气密度等）与动力 / 燃料（氢燃料、量子燃料、加力等）。'],
    ['端口 / 门锁按键', '独立控制飞船端口（全锁 / 全解 / 切换）与舱门开闭，状态分别高亮显示。'],
    ['地面载具', '轮式 / 履带 / 悬浮载具共用同一套载具界面，提供电源、船灯、速度、护盾、端口等；部分功能受官方地面载具遥测缺失限制。'],
], [44*mm, 124*mm])
PB()

# ---------- 4 ----------
P('四、玩家模式：功能与按键', h1)
picture('03-desktop-player.png', 152, 80, '▲ 玩家模式：生命体征、环境数据、表情动作与页面切换')
P('在底部点击「模式切换」进入玩家模式。中央为生命雷达，左右为生命体征与环境信息，下方为表情 / 动作按键区，可翻页与收藏。', body)
table([
    ['区域 / 按键', '功能说明'],
    ['生命体征面板', '显示生命值、心率（含心电图）、血氧、水分、体温、饥饿等；生命值为 0 时心率显示红色 0，心率图变为红色水平线。'],
    ['环境数据面板', '显示环境温度、气压 / 氧气等环境读数（随遥测可用字段显示）。'],
    ['表情 / 动作按键', '点按一次触发对应表情或动作；长按可加入 / 取消收藏。'],
    ['页面翻页', '左右切角箭头或点阵翻页；第 1 页混合显示收藏与普通表情，无空白页，页首显示「收藏 FAVOURITES ★ n/8」。'],
    ['收藏操作', '长按表情收藏；拖拽表情可调整顺序；收藏满后需先取消一个。'],
    ['中心雷达圈', '玩家模式下同样可点中心圈打开语音环形菜单。'],
    ['返回飞船模式', '点击底部「模式切换」切回飞船 / 载具模式。'],
], [44*mm, 124*mm])
PB()

# ---------- 5 ----------
P('五、语音环形菜单与语音播报设置（17.0.2 重点）', h1)
P('点击中央中心圈打开语音环形菜单。根菜单保留：播报总开关、识别语言、AI 音色、播报项目、试听播报、AI 大脑、语音播报设置、辅助降落、语音状态；原「声音大小」入口已合并到「语音播报设置」。', body)
P('「语音播报设置」为 2 页可调参数，每个可调项的扇区内侧（靠中心圈）是「−」，外侧是「+」；点按后立即生效，顶部气泡显示调整后的当前值，到达上 / 下限时提示「已到边界」。', body)
table([
    ['可调项目', '范围 / 步进', '说明'],
    ['语速', '110–280，每档 10', '调节全部语音的语速；调节后即时应用到语音引擎。'],
    ['音量', '0–100%，每档 10%', '电脑桥接音频输出音量。'],
    ['告警频率', '跟随冷却 / 10 / 20 / 30 / 60 秒 / 仅提醒一次', '统一控制持续告警复播频率；「仅提醒一次」在条件恢复前不再重复。'],
    ['防刷屏冷却', '1–30 秒，每档 1 秒', '普通告警全局最小播报间隔，防止连续刷屏。'],
    ['护盾危险阈值', '5–50%，每档 5%', '护盾低于该值时触发危险告警。'],
    ['氢燃料低量', '5–60%，每档 5%', '氢燃料低于该值提醒补给。'],
    ['量子燃料低量', '5–50%，每档 5%', '量子燃料低于该值提醒加注。'],
    ['水分提醒阈值', '5–60%，每档 5%', '玩家水分低于该值时提醒补水。'],
    ['饥饿提醒阈值', '5–60%，每档 5%', '玩家饥饿低于该值时提醒进食。'],
    ['诱饵余量提醒', '1–10 发，每档 1 发', '热诱弹 / 诱饵余量不高于该值时提醒。'],
], [36*mm, 58*mm, 74*mm])
P('17.0.2 语音播报修复：收紧全局播报间隔、同一语音短时间去重与持续告警复播间隔；水分、饥饿、燃料等低量提醒首次进入阈值立即播报一次，之后按设定频率提示，数值恢复后重新计数，解决低水分时反复刷屏。此改动同步电脑端、Android、iOS / Web 与 HarmonyOS。', body)
P('17.0.5 更新：补齐页面 / 模式过渡动效、等待页直接预览、连接页密码显示与光标定位；修复设置页滚动后点击命中偏移；新增五种预置音效之外的「自定义音效」与「此设备 / 游戏电脑」播放源；AI 语音改为低延迟链路并抑制护盾恢复误报；更新 PWA 图标与 web 缓存。桥接窗口加入原生无边框标题栏和「退出 / 最小化至托盘 / 每次询问」关闭策略；Android 7.0 / 7.1 修复按键音效 API 兼容问题；所有 17.0.3 / 17.0.4 功能保留。')
P('17.0.4 更新：Windows 电脑端游戏连接页重构为与移动端一致的斜切面板，并跟随非载具模式主题色；桌面端默认无边框窗口，自绘标题栏（左侧 StarBox 图标、最小化 / 最大化 / 关闭）支持拖动与四边缩放；跨电脑连接改为在游戏电脑运行 StarBoxBridge，另一台电脑只需填写游戏电脑 IP:8787 与 6 位配对码，游戏内保持「本地服务访问=仅本地」即可，无需开启外部 / 局域网访问。Android、Web / iOS、HarmonyOS 与桥接运行时同步。')
P('17.0.3 修复：登机动画自动清洗官方遥测附带的 SeatDashboard / Pilot_SeatDashboard 内部后缀，船名与副标题保持干净醒目（如 AURORA MK2 / RSI_Aurora_Mk2、GALAXY / RSI_Galaxy）；修复无电源飞船入座（含刚叫出、默认关电的飞船）、按 U 断电以及断电后下座再上座时面板未回到一键启动、一键启动未完整打开主电源与引擎的问题；Windows 端一键启动图标旋转动效速度与移动端对齐。以上同步 Windows 电脑端、Android、Web / iOS、HarmonyOS 与桥接程序。', body)
PB()

# ---------- 6 ----------
P('六、桥接程序 StarBoxBridge.exe 操作', h1)
picture('01-bridge-connected.png', 150, 86, '▲ 桥接已连接：青绿主题、LINK 背景大字、中央雷达圈显示配对码')
table([
    ['状态 / 按键', '功能说明'],
    ['已连接', '整体青绿主题、边框绿色高亮，顶栏显示「已就绪 · 引擎在线」，背景只循环滚动粗体 LINK。'],
    ['未连接', '界面平滑切换橙色主题、边框红色高亮，背景只循环滚动粗体 NONE；中心圈显示 ERROR 并弹出原因气泡。'],
    ['中央雷达圈 / 配对码', '直接显示 6 位配对码（内含中央动态雷达效果）；点圈内可复制配对码。'],
    ['左上「复制网络地址」', '复制手机 / 平板访问地址（电脑IP:8787），不直接显示网址。'],
    ['右上「复制网页版链接」', '复制网页版完整连接链接，便于发给 iPhone / 鸿蒙等设备。'],
    ['底部三段按钮', '「退出」「最小化至托盘」「每次询问」：设置点击右上角 X 时的行为，当前选择高亮并跨重启保存。'],
    ['右上角 X', '按底部所选关闭策略执行（直接退出 / 最小化至托盘 / 每次询问）；选择直接退出时结束桥接程序并关闭 8787 服务。'],
    ['内嵌运行时', '首次运行自动解压 app / proto / voice（含语音引擎与 Python 运行时）到本机用户目录；升级时自动更新并保留配对与设备令牌。'],
], [46*mm, 122*mm])
PB()

# ---------- 7 ----------
P('七、Windows 桌面端 StarBox.exe', h1)
picture('06-mobile-player.png', 130, 58, '▲ 手机端玩家模式与桌面端共用同一套界面和交互')
P('桌面端与移动端共用同一套星盒驾驶舱引擎、界面、动效与设置页；17.0.4 起默认无边框窗口，自绘深色标题栏（左侧 StarBox 标识、右侧最小化 / 最大化 / 关闭），支持拖动、双击最大化、四边四角缩放与全屏 / 多开，并记忆配对码；17.0.5 保留网页中心圈启动动画，并在首帧合成后再显示窗口，避免启动闪烁。', body)
table([
    ['操作', '说明'],
    ['首次启动', '自动从桥接目录读取配对码并连接 127.0.0.1:8787；未找到本机配对信息时弹出「游戏连接」页，填写另一台游戏电脑的 IP:8787 与桥接窗口 6 位配对码即可（本机连接时地址可留空），遥测口令可留空。'],
    ['游戏连接页', '与移动端同一套斜切面板，跟随非载具模式主题色；另一台电脑只需运行 StarBox.exe 连接游戏电脑的 StarBoxBridge，游戏内保持本地服务访问=仅本地。'],
    ['无边框窗口', '标题栏左侧为 StarBox 图标与版本号；拖动空白处移动窗口，双击最大化 / 还原，右侧按钮最小化 / 最大化 / 关闭，窗口四边与四角可缩放。'],
    ['窗口 / 全屏', '按 F11 切换全屏、Esc 退出全屏，也可用窗口按钮；可再开一端并自动偏移窗口位置。'],
    ['页面切换键', '左右切换键与移动端相同：切角斜边 + 偏白浅色箭头；切换时只滑动侧键与信息面板。'],
    ['预览模式', '桥接在线但游戏未启动时也可直接进入飞船 / 玩家模式预览；不会发送游戏输入。'],
    ['设置与语音环', '与移动端完全一致；顶部设置齿轮、中心圈语音环、气泡提示均在桌面端可用。'],
    ['性能', '首帧就绪后再显示窗口；大窗口限制背板 DPR；空闲降低重绘，减少 CPU / GPU / 内存占用。'],
], [42*mm, 126*mm])
PB()

# ---------- 8 ----------
P('八、移动端与多设备适配', h1)
picture('07-tablet-ship.png', 136, 74, '▲ 平板横屏自适应：自动重排信息面板')
picture('08-portrait-hint.png', 50, 42, '▲ 竖屏提示请横屏使用')
P('手机横屏铺满，平板与折叠屏按屏幕比例自动重排信息面板；竖屏统一显示「请横屏使用」。', body)
table([
    ['设备', '安装 / 连接方式'],
    ['Android 手机 / 平板', '安装 StarBox.apk，打开后地址填「电脑IP:8787」，配对码填桥接窗口 6 位数字，点连接并保存。'],
    ['iOS / iPadOS', 'Safari 打开「http://电脑IP:8787/」→ 分享 → 添加到主屏幕 → 打开后输入配对码。详见 IOS用户看这里.txt。'],
    ['HarmonyOS 4 / EMUI', '直接安装 StarBox.apk，操作同 Android。'],
    ['HarmonyOS NEXT', '浏览器访问「http://电脑IP:8787/」；高级用户可按 鸿蒙用户看这里.txt 使用 harmony 工程构建。'],
    ['折叠屏 / 超宽屏', '自动按当前宽高比重排侧栏与信息面板，保持中心圈与星动栏比例。'],
], [44*mm, 124*mm])
PB()

# ---------- 9 ----------
P('九、设置页与作者的话', h1)
picture('04-settings-author.png', 150, 86, '▲ 设置 → 关于星盒：作者的话、支持按钮与作者游戏内 ID')
table([
    ['设置标签', '功能'],
    ['语言', '16 种界面 / 语音语言切换。'],
    ['配色', '船厂主题色、黑白灰、跟随飞船配色与整体告警配色；拖动可调整主题色。'],
    ['声音与反馈', '键盘按键音效（五种预置 / 自定义、音量、此设备 / 游戏电脑播放源）、震动反馈与语音播报设置；详细音量、语速、告警频率也可在中心圈语音环中调整。'],
    ['关于星盒', '版本信息、检查更新、作者的话与支持作者按钮。'],
], [34*mm, 134*mm])
P('「作者的话」位于「关于星盒」底部：蓝色标题 + 橙色正文，字号与原橙色字相同且末尾无句号；附爱发电 / Ko-fi 支持按钮、官方 QQ 群与开源非商用声明，并注明：作者游戏内ID为Fuyoo，可以添加作者好友一同进行游戏内星盒体验。', body)
PB()

# ---------- 10 ----------
P('十、常见问题与维护', h1)
P('1. 手机打不开网页或连不上桥接？', h2)
P('确认手机与电脑在同一 Wi-Fi；Windows 防火墙允许 StarBoxBridge.exe 与 Node.js；桥接窗口保持运行。可点「复制网页版链接」发给设备。')
P('2. 提示「未找到 Node.js」？', h2)
P('从 https://nodejs.org 安装 Node.js 18 或更高版本，然后重新双击 StarBoxBridge.exe。')
P('3. 语音没声音或提醒太频繁？', h2)
P('确认桥接顶部显示绿色「已就绪 · 引擎在线」；在设置 → 声音与反馈中开启语音播报，或点中心圈打开语音环 →「语音播报设置」：调高音量 / 语速，或在「告警频率」选择每 10 / 20 / 30 / 60 秒甚至「仅提醒一次」。')
P('4. 首次启动桥接稍慢？', h2)
P('首次运行会把内置运行时解压到本机用户目录（几秒到十几秒），之后直接复用；升级版本会自动更新内置运行时并保留配对信息。')
P('5. 没开游戏能体验吗？', h2)
P('可以。断开页点「预览模式」，飞船 / 载具与玩家模式均可离线预览，不会向游戏发送任何输入。')
P('6. 游戏内地面载具部分功能不可用？', h2)
P('官方地面载具遥测数据存在缺失，星盒正持续适配；可能遇到小 bug，请以游戏实际反馈为准。IOS 及鸿蒙端未经逐机测试，请结合压缩包内说明尝试。')
SP(3)
P('温馨提示', h2)
P('星盒制作非常不易，星盒由作者一个人连续和豆包鏖战数天熬大夜做出，希望能带给您不错的星际公民移动遥测体验。若使用满意，欢迎在设置页通过爱发电或 ko-fi 支持作者。')
SP(4)
P('星盒 StarBox 17.0.5 正式版（第 51 版 / Android versionCode 51 / HarmonyOS versionCode 170005）  ·  非官方粉丝工具，与 Roberts Space Industries / Cloud Imperium Games 无关。', st('foot',9.2,14.5,DIM,False,TA_CENTER,2))
P('项目地址：https://github.com/Fuyoo-SC/StarBox  ·  作者游戏内 ID：Fuyoo', st('foot2',9.2,14.5,DIM,False,TA_CENTER,2))
doc.build(S)
print('PDF ok', os.path.getsize(OUT))