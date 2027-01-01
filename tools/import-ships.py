"""Build the offline ship catalogue from a locked local review. No network accesses.

    python -B -X utf8 src/tools/import-ships.py work/ships
    python -B -X utf8 src/tools/ship_tables.py

Use --output-root for a non-destructive preview. Review inputs are not runtime dependencies.
"""
import argparse
import collections
import csv
import hashlib
import io
import json
from pathlib import Path
import re
from urllib.parse import quote

SRC = Path(__file__).resolve().parents[1]
LICENSE = 'https://creativecommons.org/licenses/by-sa/4.0/'
COMMIT = '8335e5e9e6597871537e514a8fbdf3363527d81e'
VERSE_BASE = 'https://github.com/Xharig/VerseSpotter/blob/' + COMMIT + '/'
MODE = 'VerseSpotter'
WIKI = 'Star Citizen Wiki'
ALIAS = {'ANVL_Lightning_F8C': ['ANVL_F8C_Lightning']}
READY, GAP = '已核验交付', '待补'
PLACEHOLDER = '保留当前型号，显示统一占位，不显示其他型号图片'
COVER = ['ID','UUID','类别','型号','变体','别名','资源路径','来源','授权','状态','游戏版本','资料版本',
         'SHA-256','厂商','厂商型号','原图作者','原作页','原作修订','来源版本','许可链接','改动',
         '朝向','核验依据','目标清单','FleetYards 同 ID 候选','旧链接记录','复核期限']
GAPS = ['ID','UUID','类别','型号','变体','来源','原因','占位','待补条件','责任人','游戏版本','资料版本',
        '候选页','候选状态','目标清单']
REJECTED = {
    'cnou-mustang-omega': 34377, 'cnou-mustang-alpha-citizencon2018': 40827,
    'misc-freelancer-max': 40889, 'misc-reliant': 40639, 'xian-scout': 34386,
    'aegs-avenger-stalker': 34989,
}
PREVIOUS_ID = {
    'aegs-hammerhead-gs':34688, 'rsi-constellation-aquila-gs':34560,
    'rsi-constellation-andromeda-gs':36042,'rsi-constellation-phoenix-gs':35004,
    'rsi-constellation-taurus-gs':44769, 'rsi-aurora-gs-cl':45793,
    'rsi-aurora-gs-lx':45797,'rsi-aurora-gs-mr':34864,'rsi-aurora-gs-es':44044,
    'rsi-aurora-gs-ln':40745,
}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def digest(data):
    return hashlib.sha256(data).hexdigest()


def checked(path, checksum):
    require(path.is_file() and not path.is_symlink() and path.resolve() == path.absolute(),
            '资料路径异常 ' + path.name)
    data = path.read_bytes()
    require(digest(data) == checksum, '资料已变更，须重新核对 ' + path.name)
    return data


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and path.read_bytes() == data:
        return
    temporary = path.with_suffix(path.suffix + '.next')
    temporary.write_bytes(data)
    temporary.replace(path)


def save_json(path, data):
    write(path, (json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + '\n').encode('utf8'))


def save_table(path, header, rows):
    buffer = io.StringIO(newline='')
    csvout = csv.DictWriter(buffer, fieldnames=header)
    csvout.writeheader()
    csvout.writerows(rows)
    write(path, buffer.getvalue().encode('utf-8-sig'))


def load_inputs(base):
    lock, version = read(SRC/'reports/ship-inputs.json'), read(SRC/'version.json')
    require((lock['gameVersion'],lock['version']) == (version['game'],version['data']),
            '舰图与产品资料版本不符')
    require(lock['scope']=='local-noncommercial' and lock['license']==LICENSE and lock['commit']==COMMIT and
            lock['checked']=='2026-12-27' and lock['reviewBy']=='2027-03-27T00:00:00Z' and
            VERSE_BASE+'LICENSE-IMAGES.md' in lock['credits'], '舰图许可、资料来源或有效期未核对')
    raw = {}
    for name, checksum in lock['files'].items():
        require(re.fullmatch(r'[a-z0-9_-]+\.json', name), '非法的资料文件名')
        raw[name] = json.loads(checked(base/name, checksum))
    originals = checked(base.parents[1]/'交接/舰船交接底稿.csv', lock['handoff'])
    handoff = list(csv.DictReader(io.StringIO(originals.decode('utf-8-sig'))))
    uex = json.loads(checked(base.parent/'map/vehicles.json', lock['uex']))['data']
    raw['uex'] = {r['id']:r for r in uex}
    sources = raw['verse-photos.json']
    require(sources['commit']==COMMIT and sources['license']==VERSE_BASE+'LICENSE-IMAGES.md',
            '剪影来源版本错误')
    raw['outlines'] = {r['ship']:r for r in sources['photos']}
    raw['photos'] = {**raw['wiki-above.json'], **raw['wiki-alt.json']}
    fleet = {item['scIdentifier'].lower():item for p in range(1,4) for item in raw[f'page{p}.json']['items']
             if item.get('scIdentifier')}
    vehicles = [item for p in range(1,8) for item in raw[f'vehicles_{p}.json']['data']]
    catalog = {row['class_name']:row for row in vehicles}
    baseline = {row['Class ID']:row for row in handoff}
    expected = version['vehicleSet']
    inventory = ''.join(sorted(f"{r['class_name']}|{r['uuid']}\n" for r in vehicles))
    require(digest(inventory.encode()) == expected['sortedClassUuidSha256'], '目标型号和 UUID 集不符')
    require(len(vehicles)==len(catalog)==len({k.lower() for k in catalog})==len({v['uuid'] for v in vehicles})
            ==len(handoff)==expected['ships']+expected['other'] and catalog.keys()==baseline.keys(),
            '有重复或遗漏的型号')
    require(sum(bool(v['is_spaceship']) for v in vehicles)==expected['ships'], '飞船数量不符')
    require(raw['selection.json'].keys() <= catalog.keys(), '审图包含未知型号')
    for ident, v in catalog.items():
        old = baseline[ident]
        require(re.fullmatch(r'[A-Za-z0-9_]+',ident) and v['slug']==ident.lower().replace('_','-') and
                old['UUID']==v['uuid'] and old['目标游戏版本']==v['version']==version['game'] and
                old['名称']==v['name'] and old['类型']==('飞船' if v['is_spaceship'] else '地面或悬浮载具'),
                '底稿或游戏型号不符 ' + ident)
        require(fleet.get(ident.lower(),{}).get('slug','') == old['FleetYards 同 ID 条目'],
                '候选并非同一 ID ' + ident)
    return lock, raw, catalog, baseline


def photo_url(title):
    return 'https://starcitizen.tools/' + quote(title.replace(' ', '_'), safe=":'-()")


def verify_image(base, ident, vehicle, entry, raw):
    slug, pid, src = entry['slug'], str(entry['pageId']), entry['mode']
    require((slug,entry['uuid'])==(vehicle['slug'],vehicle['uuid']) and entry['rotation']==90 and
            entry['modelCheck'] and src in (MODE,WIKI), '缺少本型号的俯视方向及来源核对 ' + ident)
    image_path = 'ship-images/outline-' + slug + '-above.webp'
    filename = ('licensed/' + Path(image_path).name if src==MODE else 'wiki-cache/' + pid + '.webp')
    require(entry['file'] == filename and pid.isdigit(), '审图记录与文件名不符 ' + ident)
    info, legal = raw['photos'][pid], raw['wiki-rights.json'][pid]
    require(legal['verified'] and legal['source']=='Own work' and
            legal['license'].rstrip('/')==info['license'].rstrip('/')==LICENSE.rstrip('/') and
            legal['photoSha1']==info['sha1'] and legal['author']==info['author']=='Weehamster' and
            legal['pageId']==int(pid) and legal['page']==info['title'] and legal['revision']==info['revision'],
            '缺少作者自有作品、许可或资料版本 ' + ident)
    require('above' in info['title'].lower() and
            info['thumb'].startswith('https://media.starcitizen.tools/thumb/'), '原作格式错误 ' + ident)
    titles = [vehicle['name'].removeprefix('MISC '), vehicle.get('shipmatrix_name')]
    if vehicle['manufacturer']['name']=='Esperia' and vehicle.get('shipmatrix_name'):
        titles.append(vehicle['shipmatrix_name'] + ' (replica)')
    require(any(k and k in info['usage'] for k in titles), '原作引用页不符 ' + ident)
    if entry['uexId']:
        extra = raw['uex'][entry['uexId']]
        require(extra['uuid']==vehicle['uuid'] and extra['name'] in titles, 'UEX 型号编号不符 ' + ident)
    data = checked(base/filename, entry['sha256'])
    require(128 <= len(data) <= 2*1024*1024 and data[:4]==b'RIFF' and data[8:12]==b'WEBP' and
            int.from_bytes(data[4:8],'little')==len(data)-8 and data[12:16] in (b'VP8 ',b'VP8L',b'VP8X'),
            '图片格式不符 ' + ident)
    if src==MODE:
        photo, author = raw['outlines'][slug],raw['photo-rights.json'][slug]
        require(photo['file']=='img/outline/'+Path(image_path).name and photo['shipName'] in titles and
                photo['kind']=='outline' and photo['licence']=='CC BY-SA 4.0' and photo['author']==info['author']
                and hashlib.sha1(data).hexdigest()==photo['sha1'] and author==legal,
                '上游剪影记录不符 ' + ident)
        link = VERSE_BASE + photo['file']
        origin = COMMIT + ' · ' + raw['verse-photos.json']['version']
        change = 'Xharig 据原作制作剪影，星盒原样收录'
    else:
        link, origin = info['thumb'], f"原作页 {pid} · 修订 {info['revision']} · {info['timestamp']}"
        change = '采用原站生成的 WebP 预览图，星盒原样收录'
    original = photo_url(info['title'])
    return dict(path=image_path, sha=entry['sha256'], data=data, url=link, origin=origin,
                source=original, author=info['author'], title=info['title'][5:], revision=info['revision'],
                change=change + '，显示时顺时针转 90° 并生成全息蒙版', mode=src,
                proof=entry['modelCheck'], originalSha1=info['sha1'], pageId=int(pid))


def gap_for(vehicle, old, raw):
    slug = vehicle['slug']
    pid = REJECTED.get(slug) or PREVIOUS_ID.get(slug)
    url = photo_url(raw['photos'][str(pid)]['title']) if pid else ''
    if slug in PREVIOUS_ID:
        return url, '有旧版同名图，无法确认适用于 GS 版本', '核实本版编号和外形，取得本变体俯视图'
    if slug == 'aegs-avenger-stalker':
        return url, '已找到安保版图片，不能认作标准版', '取得标准版俯视图'
    if slug == 'xian-scout':
        return url, '纵图的朝向和游戏中的俯视形态未核准', '复核飞行姿态和正投影'
    if slug in REJECTED:
        return url, '已有许可原图，星云影响轮廓和裁切', '取得干净俯视图或复验显示效果'
    if 'boarded' in slug or 'display' in slug:
        return '', '该独立场景或展示型号尚无可核对专图', '确认本独立型号外形及授权'
    if any(tag in slug for tag in ('-collector-', '-exec-', '-plat', '-fw-', '-tsg', '-btala', '-military')):
        return '', '特别版未核对到可授权专图，禁止套用同名基础版', '取得特别版一一对应的授权俯视图'
    if old['候选地址仅供核对']:
        return '', '同编号候选曾可访问，未核准该图的再分发许可', '取得逐图授权并核对本变体及方向'
    if old['FleetYards 同 ID 条目']:
        return '', '同编号候选链接不可用或未核准，缺少可交付图片', '取得可核验的同型号素材和许可'
    return '', '未找到可核对授权与准确型号的俯视图', '补齐该型号原图、出处与许可'


def notice(images):
    text = [
        '# 星盒舰图的作者、许可与修改记录', '',
        '原图由 [Weehamster](https://starcitizen.tools/User:Weehamster) 创作，发布于 '
        '[Star Citizen Wiki](https://starcitizen.tools/)。部分剪影由 Xharig 在 '
        '[VerseSpotter](' + VERSE_BASE + 'LICENSE-IMAGES.md) 中据原图制作，采用提交 ' + COMMIT + '。', '',
        '下列各图及星盒对图像的改作适用 [知识共享署名－相同方式共享 4.0 国际许可](' + LICENSE +
        ')。转载或改作时请保留作者、来源和许可，说明变更，并按相同方式共享改作。'
        '以上许可仅适用于作者有权许可的部分。文件保持上游字节不变，星盒在显示时调整朝向和颜色。', '',
        'Star Citizen 及游戏内容权利归 Cloud Imperium Games 及相应权利人。星盒是独立的非官方玩家工具。'
        '本地非商业核对不代表已取得官方背书或公开分发批准。', '',
        '| 游戏型号与文件 | 原作、作者与修订 | 采用的文件 | 许可与改动 |',
        '| --- | --- | --- | --- |'
    ]
    for ident, image in images.items():
        text.append(f"| {ident}<br>{Path(image['path']).name} | {image['author']} · "
                    f"[{image['title']}]({image['source']}) · [修订 {image['revision']}]"
                    f"(https://starcitizen.tools/index.php?oldid={image['revision']}) "
                    f"| [{image['mode']}]({image['url']}) | [CC BY-SA 4.0]({LICENSE}) · {image['change']} |")
    return '\n'.join(text) + '\n'


def generate(base, output):
    lock, raw, catalog, handoff = load_inputs(base)
    selections = raw['selection.json']
    pics = {ident:verify_image(base,ident,catalog[ident],entry,raw)
            for ident,entry in sorted(selections.items())}
    require(len(pics)==len({e['sha'] for e in pics.values()})==len({e['pageId'] for e in pics.values()}),
            '不同 ID 重复采用同一原图或剪影')
    index, cover, missing, reasons = {}, [], [], collections.Counter()
    for ident, vehicle in sorted(catalog.items()):
        old, image = handoff[ident], pics.get(ident)
        aliases = ALIAS.get(ident, [])
        maker = vehicle['manufacturer']
        fleet = old['FleetYards 同 ID 条目']
        candidate = 'https://fleetyards.net/ships/' + fleet + '/' if fleet else ''
        target = vehicle['link']
        kind = '飞船' if vehicle['is_spaceship'] else '其他载具'
        variant = ident.split('_',1)[1]
        state = READY if image else GAP
        index[ident.lower()] = dict(
            classId=ident, uuid=vehicle['uuid'], kind=kind, name=vehicle['name'], variant=variant,
            slug=vehicle['slug'], manufacturer=maker['name'], code=maker['code'], aliases=aliases,
            image=image['path'] if image else None, sha256=image['sha'] if image else None, status=state,
            rotate=90 if image else 0, gameVersion=lock['gameVersion'], version=lock['version'],
            validUntil=lock['reviewBy'], source=image['source'] if image else target,
            license='CC BY-SA 4.0' if image else None, licenseUrl=LICENSE if image else None,
            author=image['author'] if image else None)
        common = {'ID':ident, 'UUID':vehicle['uuid'],'类别':kind,'型号':vehicle['name'],'变体':variant,
                  '游戏版本':lock['gameVersion'],'资料版本':lock['version'],'目标清单':target}
        row = {**common,'厂商':maker['name'],'厂商型号':vehicle.get('shipmatrix_name') or '',
               '别名':'|'.join(aliases),'状态':state,'FleetYards 同 ID 候选':candidate,
               '旧链接记录':old['HEAD 结果'],'复核期限':lock['reviewBy']}
        if image:
            row.update({'资源路径':image['path'],'来源':image['url'],'授权':'CC BY-SA 4.0',
                        'SHA-256':image['sha'],'原图作者':image['author'],'原作页':image['source'],
                        '原作修订':image['revision'],'来源版本':image['origin'],'许可链接':LICENSE,
                        '改动':image['change'],'朝向':'图首向左，显示向上','核验依据':image['proof']})
        else:
            rejected, why, need = gap_for(vehicle,old,raw)
            source = rejected or candidate or target
            legal = '原作 CC BY-SA 4.0，未采用' if rejected else '缺少本型号可核验的图片许可，未采用'
            row.update({'来源':source,'授权':legal,'核验依据':why})
            missing.append({**common,'来源':source,'原因':why,'占位':PLACEHOLDER,
                            '待补条件':need+'，复核授权、方向和实包显示','责任人':'星盒舰船资料维护人',
                            '候选页':rejected or candidate,'候选状态':legal})
            reasons[why] += 1
        cover.append(row)
    require(len(index)==len(cover)==len(pics)+len(missing), '舰图总数不一致')
    app, reports = output/'app',output/'reports'
    directory = app / 'ship-images'
    require(not directory.is_symlink() and directory.resolve()==directory.absolute(), '舰图目录必须为本地原目录')
    expected = {Path(m['path']).name for m in pics.values()} | {'NOTICE.md'}
    extras = {p.name for p in directory.iterdir()}-expected if directory.exists() else set()
    require(not extras,'请人工核对目录内未经采用的其他文件 ' + str(sorted(extras)))
    for image in pics.values():
        write(app/image['path'],image['data'])
    write(directory/'NOTICE.md',notice(pics).encode('utf8'))
    save_table(reports/'ship-coverage.csv',COVER,cover)
    save_table(reports/'ship-gaps.csv',GAPS,missing)
    save_json(app/'ship-index.json',index)
    checked_files = [app/'ship-index.json',reports/'ship-coverage.csv',reports/'ship-gaps.csv',directory/'NOTICE.md']
    summary = dict(game=lock['gameVersion'],version=lock['version'],checked=lock['checked'],validUntil=lock['reviewBy'],
                   target=collections.Counter(row['类别'] for row in cover),
                   selected=collections.Counter(row['类别'] for row in cover if row['状态']==READY),
                   gaps=collections.Counter(row['类别'] for row in missing),
                   bySource=collections.Counter(v['mode'] for v in pics.values()),
                   candidates=dict(verse=len(raw['outlines']),wikiWithOwnWork=sum(
                       r['verified'] for r in raw['wiki-rights.json'].values()),
                       oldFleetMatches=sum(bool(r['FleetYards 同 ID 条目']) for r in handoff.values()),
                       oldFleetLinks=sum(bool(r['候选地址仅供核对']) for r in handoff.values())),
                   scope='审核 5.0.0 目标 ID、具体变体、俯视方向和署名许可。所附原图跨多个时间版本，不代表实机逐艘核验。',
                   reasons=reasons,bytes=sum(len(v['data']) for v in pics.values()),
                   files={p.relative_to(output).as_posix():digest(p.read_bytes()) for p in checked_files})
    save_json(reports/'ship-audit.json',dict(**summary,
              images={k:{n:t for n,t in v.items() if n!='data'} for k,v in pics.items()}))
    return summary


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path)
    parser.add_argument('--output-root', type=Path, default=SRC)
    args = parser.parse_args()
    print(json.dumps(generate(args.input.resolve(),args.output_root.resolve()),ensure_ascii=False,indent=2))
