# -*- coding: utf-8 -*-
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
body = st('body', 10.5, 18)
small = st('small', 9.2, 15, GREY)
h1 = st('h1', 19, 26, NAVY, True, space=8)
h2 = st('h2', 12.5, 20, BLUE, True, space=3)
cap = st('cap', 9, 14, DIM, False, TA_CENTER, 2)

def page_bg(c, doc):
    c.saveState()
    if doc.page == 1:
        c.setFillColor(HexColor('#0B1B33')); c.rect(0, 0, A4[0], A4[1], stroke=0, fill=1)
        c.setFillColor(HexColor('#12345A')); c.rect(0, A4[1]-10*mm, A4[0], 10*mm, stroke=0, fill=1)
        c.setFillColor(HexColor('#56C8FF')); c.setFont('YH', 8.5); c.drawString(16*mm, A4[1]-7*mm, '星盒 StarBox 17.0.0 · 使用说明书')
        c.setFillColor(HexColor('#8FA6C4')); c.drawRightString(A4[0]-16*mm, 10*mm, '作者游戏内 ID：Fuyoo')
    else:
        c.setFillColor(HexColor('#F5F8FC')); c.rect(0, 0, A4[0], A4[1], stroke=0, fill=1)
        c.setFillColor(HexColor('#0B1B33')); c.rect(0, A4[1]-11*mm, A4[0], 11*mm, stroke=0, fill=1)
        c.setFillColor(HexColor('#56C8FF')); c.rect(0, A4[1]-12*mm, A4[0], 1.2*mm, stroke=0, fill=1)
        c.setFillColor(HexColor('#E8F0F8')); c.setFont('YH', 8.5); c.drawString(16*mm, A4[1]-7.2*mm, '星盒 StarBox 17.0.0 · 使用说明书')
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

# ---------- cover ----------
S.append(Spacer(1, 12*mm))
S.append(Paragraph('星盒 <font color="#56C8FF">StarBox</font>', st('t', 34, 42, white, True, TA_CENTER, 4)))
S.append(Paragraph('17.0.0 使用说明书', st('t2', 16, 22, HexColor('#56C8FF'), False, TA_CENTER, 4)))
S.append(Paragraph('星际公民 · 手机 / 平板遥测仪表盘 ｜ 电脑端 · 桥接程序 · 移动端', st('t3', 10.5, 16, HexColor('#8FA6C4'), False, TA_CENTER, 8)))
picture('cover.png', 162, 92)
S.append(Spacer(1, 10*mm))
S.append(Paragraph('开源免费 · 实时遥测 · 支持 Android / iOS / 鸿蒙 / Windows', st('t4', 11, 16, white, False, TA_CENTER, 3)))
S.append(Paragraph('作者游戏内 ID：Fuyoo ｜ 官方 QQ 群：1138724942', st('t5', 9.5, 14, HexColor('#8FA6C4'), False, TA_CENTER, 2)))
PB()

# ---------- 1 ----------
P('一、快速开始（7 个文件怎么用）', h1)
P('解压后文件夹内只保留以下 7 项；按顺序操作即可完成安装和连接。', body)
rows = [[Paragraph('<b>文件</b>', st('th',10,15,white,True)), Paragraph('<b>用途</b>', st('th',10,15,white,True))],
        ['StarBoxBridge.exe', '电脑桥接主程序：双击启动，自动解压内置组件和语音引擎，显示 6 位配对码与语音播报状态。'],
        ['StarBox.exe', 'Windows 桌面端：双击后自动读取配对码并连接桥接，直接进入星盒驾驶舱。'],
        ['StarBox.apk', '安卓手机 / 平板客户端；HarmonyOS 4 也可直接安装。'],
        ['IOS用户看这里.txt', 'iPhone / iPad 用 Safari 添加到主屏幕的步骤说明。'],
        ['鸿蒙用户看这里.txt', 'HarmonyOS 4 与 HarmonyOS NEXT 的不同使用方式。'],
        ['使用步骤.txt', '最简文字版全流程说明与常见问题。'],
        ['星盒说明书.pdf', '本说明书：界面、桥接、桌面端、移动端与常见问题。']]
t = Table(rows, colWidths=[40*mm, 128*mm], repeatRows=1)
t.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),HexColor('#12345A')),('ROWBACKGROUNDS',(0,1),(-1,-1),[HexColor('#FFFFFF'),HexColor('#EEF4FA')]),('GRID',(0,0),(-1,-1),0.4,HexColor('#B8C9DB')),('VALIGN',(0,0),(-1,-1),'TOP'),('TEXTCOLOR',(0,1),(-1,-1),HexColor('#1B2E44')),('FONTNAME',(0,1),(-1,-1),'YH'),('FONTSIZE',(0,1),(-1,-1),9),('LEADING',(0,1),(-1,-1),14),('LEFTPADDING',(0,0),(-1,-1),6),('RIGHTPADDING',(0,0),(-1,-1),6),('TOPPADDING',(0,0),(-1,-1),5),('BOTTOMPADDING',(0,0),(-1,-1),5)]))
S.append(t); SP(6)
P('三步连接', h2)
P('1. 电脑安装 Node.js 18+（如未安装），双击 <b>StarBoxBridge.exe</b>，记下窗口中央的 6 位配对码。<br/>2. 手机 / 平板与电脑连接同一个 Wi-Fi；安卓装 APK，iPhone 用 Safari 访问网页版，鸿蒙见对应说明。<br/>3. 首次在「游戏连接」填电脑 IP:8787 和配对码；桌面端 StarBox.exe 会自动连接。', body)
SP(5)
P('注意：电脑防火墙需允许 StarBoxBridge.exe 与 Node.js；游戏内请开启 Telemetry 遥测选项。', st('warn',10.5,17,ORANGE,True,space=2))
PB()

# ---------- 2 ----------
P('二、桥接程序 StarBoxBridge.exe', h1)
P('桥接是电脑与手机 / 桌面端之间的实时数据与语音通道，界面与星盒驾驶舱采用同一套星舰风格。', body)
picture('01-bridge-connected.png', 154, 92, '▲ 已连接状态：绿色荧光边框 + LINK 背景大字 + 中央动态雷达圈与配对码')
P('已连接状态：顶栏星动栏显示「已就绪 · 引擎在线」，整体为青绿主题、边框绿色高亮；中央动态雷达圈内显示 6 位配对码，点圈内可直接复制。', body)
P('未连接状态：界面平滑切换为橙色主题、星动栏与边框红色高亮，背景大字变为 NONE，中心圈显示 ERROR，气泡提示具体原因。', body)
P('按钮与功能：左上「复制网络地址」、右上「复制网页版链接」、底部「复制配对码」「隐藏至托盘」；隐藏后在系统托盘图标右键可恢复或退出；点右上角 X 将彻底结束桥接与 8787 服务。', body)
PB()

# ---------- 3 ----------
P('三、Windows 桌面端 StarBox.exe', h1)
P('桌面端与移动端使用同一套驾驶舱引擎，窗口自适应缩放；启动时只保留网页进场动画，界面中心圈与动画同心对齐。', body)
picture('02-desktop-ship.png', 150, 80, '▲ 飞船模式：中心雷达圈、左右设备键、底部模式切换与预览按钮')
picture('03-desktop-player.png', 150, 80, '▲ 玩家模式：生命体征、环境数据、表情与页面切换键（浅色切角箭头）')
P('页面切换：仅左右侧键与信息面板滑出 / 滑入，中心圈、底栏与顶栏保持不动；玩家模式中心圈已去掉「生命 HEALTH」小字。', body)
PB()

# ---------- 4 ----------
P('四、移动端（Android / iOS / 鸿蒙）', h1)
P('移动端与平板采用自适应布局：手机横屏铺满，平板自动计算信息面板宽高；竖屏统一显示「请横屏使用」。', body)
picture('05-mobile-ship.png', 154, 64, '▲ 手机横屏 · 飞船模式')
picture('06-mobile-player.png', 154, 64, '▲ 手机横屏 · 玩家模式')
picture('07-tablet-ship.png', 126, 74, '▲ 平板横屏自适应（iPad / 安卓平板 / 鸿蒙平板）')
P('iOS 用 Safari 添加到主屏幕；Android 与 HarmonyOS 4 安装 StarBox.apk；HarmonyOS NEXT 推荐直接用浏览器访问 http://电脑IP:8787/。', small)
PB()

# ---------- 5 ----------
P('五、设置页与作者的话', h1)
P('设置页包含语言（16 种）、配色、声音与反馈、关于星盒四个标签；底部「作者的话」为蓝色标题 + 橙色正文，并新增作者游戏内 ID 行。', body)
picture('04-settings-author.png', 154, 88, '▲ 设置 → 关于星盒：作者的话、支持作者（爱发电 / ko-fi）与作者游戏内 ID')
P('作者游戏内 ID：Fuyoo，可以添加作者好友一同进行游戏内星盒体验。', st('q',11.5,19,ORANGE,True,space=3))
P('官方 QQ 群：1138724942；本项目开源，但严禁未经作者允许用于任何商业行为。', body)
PB()

# ---------- 6 ----------
P('六、常见问题与维护', h1)
P('1. 手机打不开网页或连不上桥接？', h2)
P('确认手机与电脑在同一 Wi-Fi，电脑防火墙允许 StarBoxBridge.exe 与 Node.js；桥接窗口必须保持运行。可点「复制网页版链接」发给设备。', body)
P('2. 提示「未找到 Node.js」？', h2)
P('从 https://nodejs.org 安装 Node.js 18 或更高版本，然后重新双击 StarBoxBridge.exe。', body)
P('3. 语音播报没有声音？', h2)
P('确认桥接顶部显示绿色「已就绪 · 引擎在线」；在星盒设置 → 声音与反馈中开启语音播报并调节音量。', body)
P('4. 首次启动桥接稍慢？', h2)
P('首次运行会把内置组件解压到本机用户目录，通常几秒到十几秒；之后启动会直接复用，不再重复解压。', body)
P('5. 没开游戏能体验吗？', h2)
P('可以。断开页点「预览模式」，飞船模式与玩家模式均可离线预览，不会向游戏发送任何输入。', body)
SP(6)
P('温馨提示', h2)
P('星盒制作非常不易，17.0.0 由作者一个人连续和豆包鏖战数天熬大夜做出，希望能带给您不错的星际公民移动遥测体验。若使用满意，欢迎在设置页通过爱发电或 ko-fi 支持作者。', body)
SP(8)
P('星盒 StarBox 17.0.0（第 45 版 / versionCode 45）  ·  非官方粉丝工具，与 Roberts Space Industries / Cloud Imperium Games 无关。', st('foot',9.5,15,DIM,False,TA_CENTER,2))
P('项目地址：https://github.com/Fuyoo-SC/StarBox  ·  作者游戏内 ID：Fuyoo', st('foot2',9.5,15,DIM,False,TA_CENTER,2))
doc.build(S)
print('PDF ok', os.path.getsize(OUT))
