import re, json
t = open('android/java/com/scmfd/app/Theme.java', encoding='utf-8').read()
brands=[]
for m in re.finditer(r'new Brand\("([^"]+)", "([^"]+)", "([^"]+)",\s*((?:0x[0-9A-Fa-f]+,?\s*){10})\)', t, re.S):
    cols=[int(x,16) for x in re.findall(r'0x[0-9A-Fa-f]+', m.group(4))]
    brands.append({'key':m.group(1),'cn':m.group(2),'en':m.group(3),'cols':cols})
sm = re.search(r'private static final String\[\] SHORT = \{(.*?)\};', t, re.S)
shorts = re.findall(r'"([^"]*)"', sm.group(1))
for i,b in enumerate(brands): b['short']=shorts[i] if i < len(shorts) else b['key']
c = open('android/java/com/scmfd/app/CockpitView.java', encoding='utf-8').read()
def strarray(name):
    m = re.search(r'private static final String\[\]\[\] '+name+r' = \{(.*?)\n    \};', c, re.S)
    rows = []
    for blk in re.findall(r'\{([^{}]*)\}', m.group(1)):
        rows.append(re.findall(r'"([^"]*)"', blk))
    return rows
emrows = strarray('EMOTES')
emotes = []
for r in emrows:
    for i in range(0, len(r)-1, 2): emotes.append([r[i], r[i+1]])
catalog = []
for a in strarray('CATALOG'):
    while len(a) < 5: a.append('')
    catalog.append({'id':a[0],'cn':a[1],'en':a[2],'cat':a[3],'hold':a[4]!=''})
cats = [a[:3] for a in strarray('CATS')]
ship = strarray('DEFAULT_SHIP_SLOTS')
m = re.search(r'private static final String\[\] DEFAULT_PLAYER_SLOTS = \{(.*?)\};', c, re.S)
player = re.findall(r'"([^"]*)"', m.group(1))
out='window.SB_DATA = '+json.dumps({'brands':brands,'emotes':emotes,'catalog':catalog,'cats':cats,'defaultShip':ship,'defaultPlayer':player}, ensure_ascii=False)+';\n'

# 为状态展示补齐动作元数据。是否允许操作由星桥按当前会话和动作列表判断。
GOLD = {'__disembark', '__takeoff_prep', '__macro_entry'}
IDEMPOTENT = re.compile(r'^v_power_set_(?:[a-z0-9]+_)?(on|off)$')
meta = {}
for e in catalog:
    i = e['id']
    meta[i] = {
        'id': i, 'cn': e['cn'], 'en': e['en'], 'icon': e['cat'],
        'derived': i.startswith('__'),
        'gold': i in GOLD,
        'voice': False,
        'idempotent': bool(IDEMPOTENT.match(i)),
    }
for i in ('__macro_entry', '__mineral_calc'):
    if i not in meta:
        meta[i] = {'id': i, 'cn': '自定义快捷键' if i == '__macro_entry' else '矿物计算',
                   'en': 'MACRO' if i == '__macro_entry' else 'MINERAL CALC', 'icon': 'mining' if i == '__mineral_calc' else 'flight',
                   'derived': True, 'gold': i in GOLD, 'voice': False, 'idempotent': False}
out += 'window.SB_CONTROL_META = '+json.dumps(meta, ensure_ascii=False)+';\n'
open('app/public/cockpit-data.js','w',encoding='utf-8').write(out)
print('brands',len(brands),'emotes',len(emotes),'catalog',len(catalog),'ship',len(ship),'player',player)
print([b['key'] for b in brands])
