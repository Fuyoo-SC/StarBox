"""Build the offline gazetteer from the reviewed Wiki and UEX snapshots.

Use the same source for Android, Web, HarmonyOS and both desktop products.
A changed data source requires a new review before the builder will consume it.
"""
import argparse
import collections
import csv
import hashlib
import json
import math
from pathlib import Path

SRC = Path(__file__).resolve().parents[1]
SOURCE = 'https://api.star-citizen.wiki/api/locations'
JUMPS = 'https://api.uexcorp.uk/2.0/jump_points'
CREDITS = ['https://api.star-citizen.wiki/developers', 'https://uexcorp.space/api/documentation/',
           'https://uexcorp.space/about/terms']
SYSTEMS = ('Stanton', 'Nyx', 'Pyro')
LAYER = {'Star': 0, 'Planet': 1, 'Moon': 2, 'LandingZone': 3, 'Manmade': 4}
ZH=dict(zip('Stanton|Nyx|Pyro|Hurston|Crusader|microTech|ArcCorp|Area18|Orison|New Babbage|Lorville|Levski|Bloom|Terminus|Monox|Delamar|Grim HEX|Yela|Daymar|Cellin|Lyria|Wala|Arial|Magda|Ita|Aberdeen|Calliope|Clio|Euterpe|Fairo|Ignis|Adir|Fuego|Vatra|Vuur|Port Tressler|Seraphim Station|Baijini Point|Everus Harbor|Ruin Station|Orbituary|Security Post Kareah|Terra'.split('|'),
'斯坦顿|尼克斯|派罗|赫斯顿|十字军|微科|弧光公司|18区|奥里森|新巴贝奇|洛维尔|列夫斯基|布鲁姆|终点星|莫诺克斯|德拉玛|格里姆六号|耶拉|戴玛尔|赛林|莉瑞亚|瓦拉|艾瑞尔|玛格达|伊塔|阿伯丁|卡利俄佩|克莉奥|尤特佩|法伊罗|伊格尼斯|阿迪尔|富埃戈|瓦特拉|武尔|特雷斯勒港|炽天使空间站|白金尼角|埃弗鲁斯港|废墟空间站|轨道墓园|卡里亚安全站|泰拉'.split('|'),strict=True))
ALIASES={'Stanton':['斯坦顿星系','斯坦顿恒星系'],'Pyro':['派罗星系','皮洛','派洛','焰星系'],'Nyx':['尼克斯星系','妮克斯'],'Area18':['A18','Area 18','十八区'],'microTech':['MT','微科星','微科技'],'New Babbage':['NB','新巴贝奇市'],'Crusader':['十字军星'],'ArcCorp':['AC','弧光','弧光星'],'Grim HEX':['GH','格里姆黑克斯','海盗站'],'Seraphim Station':['炽天使站'],'Lorville':['洛威尔','罗尔维尔'],'Levski':['列夫斯基站','勒夫斯基'],'Ruin Station':['废墟站','遗迹站']}
ALIASES['Grim HEX'].append('Green Imperial Housing Exchange')
ALIASES['Checkmate'] = ['Checkmate Station']


def require(valid, message):
    if not valid:
        raise ValueError(message)


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def sha(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def save_json(path, obj, compact=False):
    text = json.dumps(obj, ensure_ascii=False, allow_nan=False, indent=None if compact else 2,
                      separators=(',', ':') if compact else None)
    temporary = path.with_suffix('.json.next')
    temporary.write_text(text + '\n', encoding='utf8', newline='\n')
    temporary.replace(path)


def table(path, header, rows):
    with path.open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.writer(stream)
        writer.writerow(header)
        writer.writerows(rows)


def load_inputs(directory):
    source = read(SRC / 'reports/location-inputs.json')
    product = read(SRC / 'version.json')
    require((source['gameVersion'], source['version']) == (product['game'], product['data']),
            '地点数据版本与产品版本不符')
    require(source['scope'] == 'local-noncommercial' and source['credits'] == CREDITS,
            '本批地点资料缺少已核对的使用范围或署名')
    require(source['checked'] == '2026-12-27' and source['reviewBy'] == '2027-03-27T00:00:00Z',
            '请先核对资料复查期限')
    inputs = {}
    for name, checksum in source['files'].items():
        file = (directory / name).resolve()
        require(file.is_relative_to(directory) and sha(file) == checksum, '地点资料内容与冻结清单不符 ' + name)
        inputs[name] = read(file)
    return source, inputs


def collect(inputs, game):
    master = {}
    for name, doc in inputs.items():
        if name == 'station-286.json':
            rows = [doc['data']]
            require(rows[0]['slug'] == 'qv-logistics-station-286', '补录的站点不正确')
        elif name.startswith(('db/', 'audit/', 'recheck/')):
            rows = doc['data']
        else:
            continue
        for row in rows:
            uid = row['uuid']
            require(uid and row['version'] == game, '地点版本错误 ' + name)
            if uid in master:
                keys = ('name', 'system', 'parent', 'type', 'hide_in_starmap', 'designation', 'tag')
                require(all(master[uid][key] == row[key] for key in keys), '同一 UUID 存在多个定义 ' + uid)
            master[uid] = row
    total = inputs['db/locations_1.json']['meta']['total']
    require(len(master) == total, '地点清单不完整')
    return master


def chinese(name):
    if name in ZH:
        return ZH[name]
    for system in (*SYSTEMS, 'Terra'):
        if name == system + ' Gateway':
            return ZH[system] + '跳跃门'
        for i, roman in enumerate(('I', 'II', 'III', 'IV', 'V', 'VI'), 1):
            if name == system + ' ' + roman:
                return ZH[system] + str(i) + '号星'
    return ''


def names_for(row, system, zh):
    name = row['name']
    choices = list(ALIASES.get(name, []))
    # Outposts and event platforms inherit their host's designation and region tags.
    # An inherited label must not turn the facility into an alias of a planet.
    if row['type']['name'] in ('Star', 'Planet', 'Moon', 'LagrangePoint', 'LandingZone'):
        choices += [row['designation'], (row['tag'] or {}).get('name')]
    if name.endswith(' Gateway'):
        choices += [zh.replace('跳跃门', '星门'), zh.replace('跳跃门', '门户'),
                    f'{name} ({system} system)', f'{name} ({system})']
    return list(dict.fromkeys(s for s in choices if s and s not in (zh, name) and len(s) < 96))


def exclusion(row):
    if row['hide_in_starmap']:
        return '游戏星图隐藏'
    if row['name'].startswith(('<=', 'WIP')) or not row['name'].strip():
        return '占位名称或未完成条目'
    return ''


def parent(row):
    return (row['parent'] or {}).get('uuid')


def build_nodes(master, inputs, star_pos):
    by_id = collections.defaultdict(list)
    for point in inputs['positions.json']['data']:
        if point['uuid']:
            by_id[point['uuid']].append(point)
    visible = {uid for uid, row in master.items() if not exclusion(row)}
    ancestors = {parent(master[k]) for k in visible if parent(master[k])} - visible
    for uid in ancestors:
        require(master[uid]['hide_in_starmap'] and parent(master[uid]) in visible, '隐藏上级层级异常 ' + uid)
    nodes, audit = [], []
    for uid, row in sorted(master.items()):
        p = parent(row)
        system = (row['system'] or '').removesuffix(' System')
        kind = row['type']['name']
        name = row['name']
        reason = exclusion(row)
        matches = [i for i in by_id[uid] if (not i['hidden'] or uid in ancestors)
                   and i['system'] == system.lower() and i['name'] == name
                   and i['parent_uuid'] == p and i['type'] == kind]
        xyz = [matches[0][axis] for axis in 'xyz'] if len(matches) == 1 else None
        if uid in visible or uid in ancestors:
            require(not p or p in visible or p in ancestors, '地点缺少上级 ' + uid)
            require(system in star_pos, '未知星系 ' + uid)
            x = y = None
            if xyz:
                require(all(math.isfinite(i) for i in xyz), '无效位置 ' + uid)
                # Only the local system projection uses a constant scale. The overview is schematic.
                star = star_pos[system]
                x = round(.5 + (star['x'] - 38.035) * .023 + xyz[0] * .158 / 65000000000, 12)
                y = round(.5 - (star['y'] - 12.22) * .021 - xyz[1] * .158 / 65000000000, 12)
                require(0 <= x <= 1 and 0 <= y <= 1, '位置超出投影 ' + uid)
            zh = chinese(name)
            node = dict(id=uid, name=name, zh=zh, en=name, type=kind, system=system,
                        parent=p, x=x, y=y, aliases=names_for(row, system, zh),
                        xyz=xyz, positionKnown=xyz is not None)
            if uid in ancestors:
                node['structural'] = True
                reason = '隐藏上级，仅用于层级'
            nodes.append(node)
        audit.append([uid, name, system, kind, p, reason or '纳入',
                      '有' if xyz else '缺少可靠坐标', *(xyz or ['', '', '']), row['version']])
    nodes.sort(key=lambda n: (LAYER.get(n['type'], 5), n['system'], n['name'], n['id']))
    index = {n['id']: n for n in nodes}
    require(set(index) == visible | ancestors and len(nodes) == len(index), '地点索引缺失或重复')
    for node in nodes:
        item, seen = node, set()
        while item['parent']:
            require(item['id'] not in seen, '地点层级循环 ' + item['id'])
            seen.add(item['id'])
            item = index[item['parent']]
            require(item['system'] == node['system'], '上级位于其他星系 ' + node['id'])
        require(item['type'] == 'Star' and item['name'] == node['system'], '星系根错误 ' + node['id'])
    return nodes, audit


def build_edges(nodes, inputs, game):
    require(inputs['game_versions.json']['data']['live'] == game.split('-')[0], 'UEX 适用版本不符')
    systems = {s['id']: s['name'] for s in inputs['star_systems.json']['data'] if s['is_available_live']}
    require(set(systems.values()) == set(SYSTEMS), 'UEX 可用星系不符')
    orbits = {o['id']: o for o in inputs['orbits.json']['data'] if o['is_available_live'] and o['is_jump_point']}
    gates = collections.defaultdict(list)
    for n in nodes:
        if n['type'] == 'Manmade' and n['name'].endswith(' Gateway') and n['positionKnown']:
            gates[f"{n['name']} ({n['system']} system)"].append(n)
    links, audit = {}, []
    for row in inputs['jump_points.json']['data']:
        endpoints = []
        for side in ('origin', 'destination'):
            system_id = row[f'id_star_system_{side}']
            orbit_id = row[f'id_orbit_{side}']
            orbit = orbits[orbit_id]
            name = row[f'orbit_{side}_name']
            require(orbit['name'] == name and orbit['id_star_system'] == system_id and
                    systems[system_id] == row[f'star_system_{side}_name'], '跃迁门编号和星系不一致')
            require(len(gates[name]) == 1, '跃迁门名称存在歧义或缺失 ' + name)
            endpoints.append(gates[name][0])
        a, b = endpoints
        pair = (a['id'], b['id'])
        require(a['system'] != b['system'] and pair not in links and row['id'] not in links.values(),
                '跃迁方向重复或无效')
        links[pair] = row['id']
        audit.append([row['id'], a['system'], a['name'], a['id'], b['system'], b['name'], b['id'],
                      JUMPS, row['id_orbit_origin'], row['id_orbit_destination'], '起点至终点',
                      '1 跳，未估算燃料及时间', game, '仅据社区连通记录，游戏内手动复核'])
    edges = []
    for (a, b), rid in sorted(links.items()):
        rev = links.get((b, a))
        if rev and b < a:
            continue
        edges.append({'from': a, 'to': b, 'bidirectional': bool(rev), 'source': JUMPS,
                      'records': [rid, rev] if rev else [rid], 'verified': True, 'kind': 'gateway'})
    require(edges, '没有经过核对的辅助路线')
    return edges, audit


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path)
    parser.add_argument('--output-root', type=Path, default=SRC, help='目录下生成 app/public 和 reports')
    args = parser.parse_args()
    source, inputs = load_inputs(args.input.resolve())
    game = source['gameVersion']
    master = collect(inputs, game)
    stars = {s: inputs[f'wiki-{s.upper()}.json']['data']['position'] for s in SYSTEMS}
    nodes, coverage_rows = build_nodes(master, inputs, stars)
    edges, edge_rows = build_edges(nodes, inputs, game)
    output = dict(schema=1, version=source['version'], gameVersion=game,
                  source=SOURCE + ' · ' + JUMPS,
                  license='Star Citizen Wiki API / UEX · 署名，仅供非商业星盒项目。游戏内容归 Cloud Imperium Games 所有。',
                  authorized=True, credits=CREDITS, retrieved=source['checked'], validUntil=source['reviewBy'],
                  layout='星系间按资料图位置示意，系内按静态坐标等比投影。仅供选点，实际以游戏为准。',
                  systemPositions=stars, nodes=nodes, edges=edges)
    out = args.output_root / 'app/public/locations.json'
    report = args.output_root / 'reports'
    out.parent.mkdir(exist_ok=True, parents=True)
    report.mkdir(exist_ok=True, parents=True)
    save_json(out, output, compact=True)
    table(report / 'location-coverage.csv',
          ['UUID', '名称', '星系', '类型', '资料父级 UUID', '采用情况', '绝对位置资料', 'X', 'Y', 'Z', '版本'],
          coverage_rows)
    table(report / 'location-edges.csv',
          ['来源编号', '起点星系', '起点', '起点 UUID', '终点星系', '终点', '终点 UUID', '依据',
           '起点轨道 ID', '终点轨道 ID', '方向', '代价', '适用游戏版本', '实机状态'], edge_rows)
    summary = dict(game=game, version=source['version'], sha256=sha(out), target=len(master),
                   visible=sum(not n.get('structural') for n in nodes), published=len(nodes),
                   positioned=sum(n['positionKnown'] for n in nodes),
                   reasons=collections.Counter(r[5] for r in coverage_rows),
                   systems=collections.Counter(n['system'] for n in nodes), directedEdges=len(edge_rows))
    save_json(report / 'locations.json', dict(summary, sources=source['files']))
    print(summary)


if __name__ == '__main__':
    main()
