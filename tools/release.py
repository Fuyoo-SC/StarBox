"""Assemble the portable and source packages from validated release inputs."""
from pathlib import Path
import argparse
import hashlib
import json
import tempfile
import zipfile

from bundle import (APP_FILES, RELEASE, ROOT, VERSION, MSI_NAME, add, addtree, check_name, check_panel,
                    sha, verify_signed, writezip)
from check_inputs import require, verify_node, verify_sources, verify_windows, verify_installer, verify_harmony
from ship_tables import verify_table_set

BINARY_NAMES = ['StarBox.exe','StarBridge.exe','StarBox.apk']
SIGNATURE = ['starbox-update.json','starbox-update.json.sig']
GUIDES = ['IOS用户看这里.txt','鸿蒙用户看这里.txt','使用步骤.txt','星盒说明书.pdf','使用说明.md']
NOTES = f'docs/releases/{VERSION}.md'
REPORTS = ['reports/ship-coverage.csv','reports/ship-gaps.csv','reports/data-sources.md',
           'reports/dependency-lock.json','reports/location-coverage.csv','reports/location-edges.csv',
           'reports/location-inputs.json','reports/locations.json','reports/ship-inputs.json','reports/ship-audit.json',
           'reports/location-hierarchy.csv','reports/location-uex.csv','reports/location-audit.json']
LEGAL = {'LICENSE':'LICENSE','licenses/Node.txt':None,
         'licenses/SDK-LICENSE.txt':'voice/engine/proto/LICENSE','licenses/SDK-NOTICE.txt':'voice/engine/proto/NOTICE',
         'licenses/VerseCopilot.txt':'voice/engine/LICENSE','licenses/UI-audio.txt':'voice/engine/sounds/LICENSE-AUDIO.txt',
         'licenses/Python.txt':'voice/runtime/python/LICENSE.txt','licenses/Ship-images.md':'app/ship-images/NOTICE.md'}
BUILD_TOOLS = ['bundle.py','release.py','check_inputs.py','ship_tables.py','generate_panel.py',
               'build-desktop.ps1','make-bridge-runtime.ps1','pack-zip.ps1','start-bridge.ps1',
               'sign-release.cjs','sign-web.cjs','verify-release.cjs','gen-cockpit-data.py','gen-lang-js.py',
               'import-locations.py','squad-selftest.js','squad-relay.js']


def add_sources(files,root,source,paths):
    for name in paths:
        add(files, root/name, source/name)


def verify_archive(path, files):
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        require(set(names)==set(files) and len(names)==len(set(names)), '压缩包文件清单不一致 '+path.name)
        for name in names:
            check_name(name)
            with z.open(name) as stream:
                require(hashlib.file_digest(stream,'sha256').hexdigest()==sha(files[name]), '压缩包内容与来源不一致 '+name)
    return len(files)


def publish(out,files):
    """Never replace an earlier verified archive with an unchecked build."""
    out = out.resolve()
    out.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent,prefix='stage-') as stage:
        candidate = Path(stage)/out.name
        writezip(candidate,files)
        verify_archive(candidate,files)
        candidate.replace(out)


def portable(binaries, packages, source=ROOT):
    verify_sources(source)
    verify_table_set(source/'app',source/'reports')
    installer = verify_installer(packages)
    verify_windows(binaries)
    verify_signed(binaries,BINARY_NAMES,source)
    root = Path('StarBox')
    files = {}
    add_sources(files,root,binaries,BINARY_NAMES+SIGNATURE)
    add_sources(files,root,source,GUIDES+REPORTS+['version.json',NOTES])
    add(files,root/MSI_NAME,installer)
    for dest,origin in LEGAL.items():
        add(files,root/dest, source/origin if origin else packages/'node-LICENSE')
    for p in (source/'app/ship-images').glob('*.txt'):
        add(files,root/'licenses'/p.name,p)
    require((source/'星盒说明书.pdf').read_bytes().startswith(b'%PDF-'), '手册格式错误')
    require(all(p.stat().st_size>0 for p in files.values()),'必需文件为空')
    return files


def source_files(packages, source=ROOT):
    verify_sources(source)
    verify_node(packages)
    verify_harmony(source)
    check_panel(source)
    verify_table_set(source/'app',source/'reports')
    root = Path('StarBox-Source')
    files = {}
    add_sources(files,root,source,GUIDES+['version.json','README.md','构建说明.md','LICENSE','StarBox.ico','Sound.wav',NOTES,
                                       'start-mfd.bat','②-一键启动星桥-双击运行.bat','停止星桥.bat','查看配对码.bat',
                                       '①-先看这里-配置说明.txt','⑤-StarBox-环形菜单说明.txt'])
    add_sources(files,root/'app',source/'app',sorted(APP_FILES))
    for d in ['app/public','app/ship-images','app/node_modules','voice/engine','voice/runtime/python','proto',
              'android/java','android/assets','android/res','web-host/node_modules','tests','reports']:
        addtree(files,root/d,source/d)
    # 17.0.6-Alpha1261231_1：APK 扫码用的 zxing core 随源码包一起发（build.ps1 直接引用 android/libs/core-3.5.3.jar）
    add_sources(files,root,source,['voice/starvoice_worker.py','android/AndroidManifest.xml','android/build.ps1','android/libs/core-3.5.3.jar','android/libs/core-3.5.3.jar.sha1'])
    add_sources(files,root/'web-host',source/'web-host',
                ['host.cjs','releases.cjs','package.json','package-lock.json','package.py','README.md'])
    for folder in ['harmony','desktop']:
        for p in (source/folder).rglob('*'):
            rel = p.relative_to(source)
            if set(rel.parts) & {'bin','obj','build','publish','oh_modules','node_modules','.hvigor','.idea','.git','__pycache__'}:
                continue
            if p.is_file() and p.suffix.lower() in {'.ts','.ets','.json5','.json','.png','.ico','.js','.html','.css','.webmanifest',
                                                    '.sig','.svg','.webp','.md','.cs','.csproj','.py'}:
                add(files,root/rel,p)
    add_sources(files,root/'tools',source/'tools',BUILD_TOOLS)
    for p in sorted((source/'tools').glob('*ship*.py')):
        if p.name not in BUILD_TOOLS:
            add(files,root/'tools'/p.name,p)
    add_sources(files,root/'packages',packages,['node.exe','node-LICENSE','SHASUMS256.txt',MSI_NAME])
    return files


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode',choices=['portable','source'])
    parser.add_argument('--binaries',type=Path)
    parser.add_argument('--packages',type=Path,required=True)
    parser.add_argument('--out',type=Path,required=True)
    args = parser.parse_args()
    if args.mode=='portable':
        if not args.binaries:
            parser.error('完整包需要 --binaries')
        files = portable(args.binaries,args.packages)
    else:
        files = source_files(args.packages)
    require(args.out.suffix.lower()=='.zip','输出必须是 ZIP 文件')
    publish(args.out,files)
    print(json.dumps({'file':args.out.name,'entries':len(files),'sha256':sha(args.out),'version':RELEASE['version']}))


if __name__=='__main__':
    main()
