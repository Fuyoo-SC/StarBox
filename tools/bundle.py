"""Create the same signed panel in both Windows programs. Exclude local state."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
RELEASE = json.loads((ROOT / 'version.json').read_text(encoding='utf-8'))
VERSION = RELEASE['version']
BRIDGE = next(p for p in RELEASE['products'] if p['id'] == 'StarBridge')
NODE_SHA = BRIDGE['nodeSha256']
MSI_NAME = BRIDGE['installer']['name']
MSI_SHA = BRIDGE['installer']['sha256']
EXCLUDE_DIRS = {'.git','__pycache__','.cache','.pytest_cache','.idea','.bin','.gradle','.venv','tts_cache'}
PRIVATE = re.compile(
    r'(^|/)(?:\.pairing|\.device-token|\.squad[^/]*|\.env(?:\..+)?|trusted-v2\.json|revoking-v2\.json|'
    r'private-test-signing|test-signing|.*(?:-private\.pem|\.key|\.pfx|\.p12|\.jks|\.keystore|\.log|'
    r'\.pyc|\.bak|\.dmp|\.tmp|\.sqlite|\.local))($|/)', re.I)
APP_FILES = {
    'actions.js','approval.html','approval.js','control-state.js','demo-frame.json','device-trust.js',
    'frame.js','game-auth.js','game-log.js','jump-state.js','map-locator.js','package-lock.json','package.json','profile.js',
    'radio-frames.js','release-public.pem','server.js','ship-index.json','ship-library.js',
    'squad-api.js','squad-cloud.js','squad-crypto.js','squad-link-lan.js','squad-protocol.js',
    'squad-radio.js','squad-room.js','squad-state.js','squad-summary.js','squad-udp.js',
    'update-source.js','voice-manager.js',
    # 17.0.6-Alpha1261231_1：通缉键游戏日志数据源 + 审批页二维码生成器（server.js / approval.js 运行时需要）
    'game-log-detail.js','qr-gen.js'
}


def sha(p):
    with p.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def verified(folder, name, checksum):
    p = folder / name
    if not p.is_file() or p.is_symlink() or sha(p) != checksum:
        raise ValueError('锁定文件或摘要不符 ' + name)
    return p


def check_name(name):
    parts = name.split('/')
    if any(s in ('','.','..') or s.endswith(('.', ' ')) for s in parts) or ':' in name or '\\' in name:
        raise ValueError('异常路径 ' + name)
    if PRIVATE.search(name):
        raise ValueError('禁止将本地文件打包 ' + name)


def add(files, relative, p):
    name = str(relative).replace('\\','/')
    p = Path(p)
    check_name(name)
    if p.is_symlink() or not p.is_file() or name in files:
        raise ValueError('缺失、链接或重复条目 ' + name)
    files[name] = p


def addtree(files, prefix, directory):
    if not directory.is_dir() or directory.is_symlink() or directory.resolve() != directory.absolute():
        raise ValueError('无效的输入目录 ' + str(directory))
    for p in sorted(directory.rglob('*')):
        rel = p.relative_to(directory)
        if set(rel.parts) & EXCLUDE_DIRS or p.suffix in {'.pyc','.pyo'}:
            continue
        if p.is_symlink() or (hasattr(p, 'is_junction') and p.is_junction()):
            raise ValueError('输入含链接 ' + str(rel))
        if not p.is_file():
            continue
        name = (Path(prefix) / rel).as_posix()
        # pip launchers embed the absolute path to the build machine's interpreter.
        if 'Lib/site-packages/bin/' in name or p.name in {'.gitignore','.package-lock.json'}:
            continue
        add(files, name, p)


def writezip(file, files):
    file = Path(file)
    file.parent.mkdir(exist_ok=True, parents=True)
    if not files or len({k.casefold() for k in files}) != len(files):
        raise ValueError('空包或文件名在 Windows 重复')
    with tempfile.NamedTemporaryFile(dir=file.parent, prefix=file.name+'.', suffix='.next', delete=False) as stream:
        temp = Path(stream.name)
    try:
        with zipfile.ZipFile(temp,'w',zipfile.ZIP_DEFLATED,compresslevel=6,allowZip64=True) as archive:
            for name,p in sorted(files.items()):
                check_name(name)
                if p.is_symlink() or not p.is_file():
                    raise ValueError('文件异常 ' + name)
                info = zipfile.ZipInfo(name, date_time=(2026,12,27,12,0,0))
                info.create_system = 3
                info.external_attr = (stat.S_IFREG | 0o644) << 16
                info.compress_type = zipfile.ZIP_DEFLATED
                info.file_size = p.stat().st_size
                with p.open('rb') as source, archive.open(info,'w') as target:
                    shutil.copyfileobj(source, target, 1024*1024)
        with zipfile.ZipFile(temp) as archive:
            if archive.testzip():
                raise ValueError('压缩文件校验失败')
        temp.replace(file)
    finally:
        temp.unlink(missing_ok=True)
    print(file.name, len(files), file.stat().st_size, sha(file), flush=True)


def verify_signed(folder, names, source=ROOT):
    subprocess.run(['node', source/'tools/verify-release.cjs', folder, *names],check=True)


def check_panel(source=ROOT, folder=None, node='node'):
    # The interactive CLI uses Node's human-readable object printer. Read the same
    # verified metadata as JSON so automation never relies on CLI punctuation.
    folder = Path(folder or source / 'app/public').resolve()
    program = ("const {metadata}=require('./host.cjs');const {verify}=require('./releases.cjs');"
               "process.stdout.write(JSON.stringify(metadata(verify(process.argv[1]))));")
    result = subprocess.check_output([node,'-e',program,folder], cwd=source/'web-host', encoding='utf-8')
    actual = json.loads(result)
    if not actual.get('ok') or any(actual[k] != RELEASE[k] for k in ('version','build','protocol')):
        raise ValueError('网页版本与候选不同')
    return actual


def panel(source=ROOT):
    check_panel(source)
    files = {}
    addtree(files, '', source/'app/public')
    return files


def runtime(package, apk, source=ROOT):
    verify_signed(apk, ['StarBox.apk'], source)
    check_panel(source)
    files = {}
    for name in sorted(APP_FILES):
        add(files,'app/'+name,source/'app'/name)
    for rel in ['app/public','app/node_modules','proto','voice/engine','voice/runtime/python']:
        addtree(files,rel,source/rel)
    if (source / 'app/ship-images').is_dir():
        addtree(files,'app/ship-images',source/'app/ship-images')
    for name in ['voice/starvoice_worker.py','version.json','LICENSE','Sound.wav','reports/data-sources.md',
                 'reports/dependency-lock.json']: 
        add(files,name,source/name)
    for name in ['StarBox.apk','starbox-update.json','starbox-update.json.sig']:
        add(files,name,apk/name)
    add(files,'node/node.exe',verified(package,'node.exe',NODE_SHA))
    add(files,'node/LICENSE',verified(package,'node-LICENSE',BRIDGE['nodeLicenseSha256']))
    required = ['app/node_modules/@grpc/grpc-js/build/src/index.js','app/node_modules/semver/index.js',
                'voice/runtime/python/python.exe','voice/runtime/python/python313.zip',
                'voice/engine/core/radio_mixer.py','voice/engine/core/radio_audio.py','voice/engine/proto/LICENSE']
    for name in required:
        if name not in files:
            raise FileNotFoundError(name)
    for name in files:
        if name.startswith('voice/engine/') and Path(name).name in {'config.json','devices.json','ship_specs_cache.json'}:
            raise ValueError('个人设置禁止打包 ' + name)
    return files


def build(output, name, files, project):
    target = output / name
    writezip(target,files)
    dest = ROOT / 'desktop' / project / name
    if dest.resolve() != target.resolve():
        dest.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=dest.parent, suffix='.next', delete=False) as f:
            stage = Path(f.name)
        try:
            shutil.copyfile(target,stage)
            if sha(stage) != sha(target):
                raise ValueError('内嵌文件复制异常')
            stage.replace(dest)
        finally:
            stage.unlink(missing_ok=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--packages',type=Path)
    parser.add_argument('--apk',type=Path)
    parser.add_argument('--out',required=True,type=Path)
    parser.add_argument('--only', choices=['web','runtime'])
    args = parser.parse_args()
    if args.only != 'web' and not (args.packages and args.apk):
        parser.error('星桥运行包需要 --packages 和 --apk')
    if args.only != 'runtime':
        build(args.out,'web.zip',panel(),'StarBoxDesktop/Resources')
    if args.only != 'web':
        build(args.out,'runtime.zip',runtime(args.packages,args.apk),'StarBoxBridge')
