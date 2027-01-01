"""Make ship tables, their complete ID set and shipped silhouettes an indivisible input."""
import csv
from collections import Counter
import hashlib
import re

from bundle import RELEASE, ROOT, sha
from check_inputs import load, require

COMMON = {'ID','UUID','类别','型号','来源','游戏版本','资料版本'}
COVERAGE = COMMON | {'变体','别名','资源路径','授权','状态','SHA-256'}
GAPS = COMMON | {'原因','占位','待补条件','责任人'}
READY = '已核验交付'
MISSING = '待补'


def rows(path, fields):
    require(path.is_file() and not path.is_symlink(), '缺少表格 '+path.name)
    with path.open(encoding='utf-8-sig',newline='') as stream:
        reader = csv.DictReader(stream)
        header = reader.fieldnames or []
        require(fields.issubset(header) and len(header)==len(set(header)), '表头缺失或重复 '+path.name)
        result = {}
        for row in reader:
            ident = row['ID']
            require(ident and ident not in result and None not in row and None not in row.values(),
                    f'{path.name} 第 {reader.line_num} 行格式错误或 ID 重复')
            result[ident] = row
        return result


def verify_table_set(app, reports, release=RELEASE):
    index = load(app/'ship-index.json')
    coverage = rows(reports/'ship-coverage.csv',COVERAGE)
    gaps = rows(reports/'ship-gaps.csv',GAPS)
    expected = release['vehicleSet']
    require(len(index)==len(coverage)==expected['ships']+expected['other'], '舰船覆盖表与冻结分母不同')
    inventory = ''.join(sorted(f"{r['ID']}|{r['UUID']}\n" for r in coverage.values()))
    require(hashlib.sha256(inventory.encode()).hexdigest()==expected['sortedClassUuidSha256'],
            '舰船 ID 或 UUID 与冻结资料不符')
    counts = Counter(row['类别'] for row in coverage.values())
    require(counts==Counter({'飞船':expected['ships'],'其他载具':expected['other']}), '舰船与其他载具数量不匹配')
    missing = {ident for ident,row in coverage.items() if row['状态']==MISSING}
    require(missing==set(gaps),'缺口表 ID 与覆盖表不匹配')
    resources = set()
    for ident, row in coverage.items():
        item = index.get(ident.lower())
        require(item and item['classId']==ident,'索引没有对应型号 '+ident)
        for column, field in [('UUID','uuid'),('类别','kind'),('型号','name'),('状态','status'),
                              ('游戏版本','gameVersion'),('资料版本','version')]:
            require(row[column] == item[field],f'索引与覆盖表的{column}不同 '+ident)
        require(row['游戏版本']==release['game'] and row['资料版本']==release['data'],'资料版本不匹配 '+ident)
        require(row['来源'].strip() and row['授权'].strip(),'缺少来源或授权说明 '+ident)
        require(row['资源路径']==(item['image'] or '') and row['SHA-256']==(item['sha256'] or ''),
                '表格与资源路径或摘要不符 '+ident)
        if ident in missing:
            require(not item['image'] and not item['sha256'],'缺图型号引用了图片 '+ident)
            gap = gaps[ident]
            require(all(gap[k].strip() for k in GAPS),'缺口记录不完整 '+ident)
            require(all(row[k]==gap[k] for k in COMMON-{'来源'}),'缺口与覆盖表后续版本不符 '+ident)
        else:
            name = row['资源路径']
            require(row['状态']==READY and re.fullmatch(r'ship-images/outline-[a-z0-9-]+-above\.webp',name),
                    '未核准的状态或图片路径 '+ident)
            require(item['license']=='CC BY-SA 4.0' and item['licenseUrl']=='https://creativecommons.org/licenses/by-sa/4.0/'
                    and item['author'] and item['source'].startswith('https://starcitizen.tools/File:'),
                    '缺少核准的剪影许可或原始来源 '+ident)
            require(item['rotate'] in (0,90) and name=='ship-images/outline-'+item['slug']+'-above.webp',
                    '剪影方向或资源路径与索引不符 '+ident)
            image = app / name
            require(image.is_file() and not image.is_symlink() and sha(image)==item['sha256'],'剪影文件或摘要不符 '+ident)
            require(name not in resources, '多个型号使用了相同剪影路径 '+ident)
            with image.open('rb') as f:
                header = f.read(16)
            require(header[:4]==b'RIFF' and header[8:12]==b'WEBP' and header[12:] in (b'VP8 ',b'VP8L',b'VP8X')
                    and int.from_bytes(header[4:8],'little')+8==image.stat().st_size and 128<=image.stat().st_size<=2*1024*1024,
                    '剪影格式或大小错误 '+ident)
            resources.add(name)
    folder = app / 'ship-images'
    actual = {p.relative_to(app).as_posix() for p in folder.rglob('*') if p.is_file() and p.suffix.lower() in {'.webp','.jpg','.jpeg','.png','.svg'}}
    require(actual==resources, '剪影目录不符合核准清单')
    if resources:
        require((folder / 'NOTICE.md').is_file() and (folder/'NOTICE.md').stat().st_size>0, '缺少剪影授权说明')
    ready = Counter(coverage[ident]['类别'] for ident in coverage if ident not in missing)
    return {'ships':counts['飞船'],'other':counts['其他载具'],'shipsReady':ready['飞船'],
            'otherReady':ready['其他载具'],'gaps':len(gaps),'images':len(resources)}


if __name__=='__main__':
    print(verify_table_set(ROOT/'app',ROOT/'reports'))
