"""Build the custom (voice-enabled) StarBridge runtime.zip.

Adapted from tools/bundle.py for the custom 17.0.6-Alpha1261231_4 build:
- 不校验官方签名 APK（内置自签名 StarBox.apk，由 --apk 指定）；
- 不要求官方签名网页清单版本与运行包一致（app/public 仍为官方 v83 签名文件）；
- 额外打包 app/voice-assistant 全部运行文件（排除 star/ 模型包、缓存与私有状态）；
- 打包时在临时目录生成 app/server.js 副本并把 VERSION/BUILD 改成 version.json 的值
  （不改动其它人维护的 app/server.js 源文件）；
- 保留官方 starbox-update.json + .sig 以满足 RuntimeFiles 必需文件检查（运行时不再下发）。
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import stat
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
RELEASE = json.loads((ROOT / 'version.json').read_text(encoding='utf-8'))
VERSION = RELEASE['version']
BUILD = RELEASE['build']
BRIDGE = next(p for p in RELEASE['products'] if p['id'] == 'StarBridge')
NODE_SHA = BRIDGE['nodeSha256']
EXCLUDE_DIRS = {'.git', '__pycache__', '.cache', '.pytest_cache', '.idea', '.bin', '.gradle', '.venv', 'tts_cache'}
PRIVATE = re.compile(
    r'(^|/)(?:\.pairing|\.device-token|\.squad[^/]*|\.env(?:\..+)?|trusted-v2\.json|revoking-v2\.json|'
    r'private-test-signing|test-signing|.*(?:-private\.pem|\.key|\.pfx|\.p12|\.jks|\.keystore|\.log|'
    r'\.pyc|\.bak|\.dmp|\.tmp|\.sqlite|\.local))($|/)', re.I)
APP_FILES = {
    'actions.js', 'approval.html', 'approval.js', 'control-state.js', 'demo-frame.json', 'device-trust.js',
    'frame.js', 'game-auth.js', 'game-log.js', 'jump-state.js', 'map-locator.js', 'package-lock.json', 'package.json', 'profile.js',
    'radio-frames.js', 'release-public.pem', 'server.js', 'ship-index.json', 'ship-library.js',
    'squad-api.js', 'squad-cloud.js', 'squad-crypto.js', 'squad-link-lan.js', 'squad-protocol.js',
    'squad-radio.js', 'squad-room.js', 'squad-state.js', 'squad-summary.js', 'squad-udp.js',
    'update-source.js', 'voice-manager.js',
    'game-log-detail.js', 'qr-gen.js', 'debug-log.js', 'social-client.js'
}
# app/voice-assistant：只打包运行代码与默认配置；模型包 star/、缓存、日志与个人私有状态一律排除。
VOICE_ASSISTANT_REQUIRED = [
    'manager.js', 'asr_worker.py', 'speaker_worker.py', 'llm_client.js', 'config.default.json',
    'star_runtime.py', 'star_worker.py', 'asr_lite_worker.py', 'star_pack_extract.py', 'star_packs.json'
]
VOICE_ASSISTANT_EXCLUDE_DIRS = {'star', '__pycache__', '.cache', '.pytest_cache', 'vendor', 'voiceprints',
                                'logs', '.venv', '.idea', 'node_modules'}
VOICE_ASSISTANT_EXCLUDE_FILES = {'state.json', 'config.json', 'assistant.json', 'voiceprint.json',
                                 'voiceprints.json', '.env', 'trusted-v2.json', 'revoking-v2.json'}
VOICE_ASSISTANT_EXCLUDE_SUFFIX = {'.pyc', '.pyo', '.log', '.tmp', '.bak', '.dmp', '.sqlite', '.key', '.pem',
                                  '.pfx', '.p12', '.jks', '.keystore', '.wav', '.npy', '.npz'}
UPDATE_NAMES = ('starbox-update.json', 'starbox-update.json.sig')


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
    if any(s in ('', '.', '..') or s.endswith(('.', ' ')) for s in parts) or ':' in name or '\\' in name:
        raise ValueError('异常路径 ' + name)
    if PRIVATE.search(name):
        raise ValueError('禁止将本地文件打包 ' + name)


def add(files, relative, p):
    name = str(relative).replace('\\', '/')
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
        if set(rel.parts) & EXCLUDE_DIRS or p.suffix in {'.pyc', '.pyo'}:
            continue
        if p.is_symlink() or (hasattr(p, 'is_junction') and p.is_junction()):
            raise ValueError('输入含链接 ' + str(rel))
        if not p.is_file():
            continue
        name = (Path(prefix) / rel).as_posix()
        # pip launchers embed the absolute path to the build machine's interpreter.
        if 'Lib/site-packages/bin/' in name or p.name in {'.gitignore', '.package-lock.json'}:
            continue
        add(files, name, p)


def add_voice_assistant(files, source):
    directory = source / 'app/voice-assistant'
    if not directory.is_dir() or directory.is_symlink():
        raise FileNotFoundError('缺少 app/voice-assistant 目录')
    count = 0
    for p in sorted(directory.rglob('*')):
        rel = p.relative_to(directory)
        if set(rel.parts) & VOICE_ASSISTANT_EXCLUDE_DIRS:
            continue
        if p.is_symlink() or (hasattr(p, 'is_junction') and p.is_junction()):
            raise ValueError('voice-assistant 含链接 ' + str(rel))
        if not p.is_file():
            continue
        if p.name in VOICE_ASSISTANT_EXCLUDE_FILES or p.name.startswith('.env') or p.name.startswith('.'):
            continue
        if p.suffix.lower() in VOICE_ASSISTANT_EXCLUDE_SUFFIX:
            continue
        add(files, 'app/voice-assistant/' + rel.as_posix(), p)
        count += 1
    for name in VOICE_ASSISTANT_REQUIRED:
        key = 'app/voice-assistant/' + name
        if key not in files:
            raise FileNotFoundError('缺少语音助手文件 ' + key)
    return count


def stage_server(source, stage):
    """Copy app/server.js into the staging dir with VERSION/BUILD replaced by version.json."""
    original = source / 'app/server.js'
    text = original.read_text(encoding='utf-8')
    replacements = [
        (r"const VERSION\s*=\s*'[^']+';", "const VERSION = '%s';" % VERSION),
        (r"const BUILD\s*=\s*\d+;", "const BUILD=%d;" % BUILD),
    ]
    for pattern, value in replacements:
        text, count = re.subn(pattern, value, text)
        if count != 1:
            raise ValueError('app/server.js 版本标识不唯一或缺失: ' + pattern)
    if ("const VERSION = '%s';" % VERSION) not in text or ("const BUILD=%d;" % BUILD) not in text:
        raise ValueError('app/server.js 版本替换失败')
    dest = stage / 'server.js'
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(text, encoding='utf-8', newline='\n')
    print('staged app/server.js ->', VERSION, 'build', BUILD, flush=True)
    return dest


def resolve_apk(apk):
    apk = Path(apk)
    if apk.is_dir():
        folder, apk_file = apk, apk / 'StarBox.apk'
    else:
        apk_file, folder = apk, apk.parent
    if not apk_file.is_file() or apk_file.is_symlink():
        raise FileNotFoundError('找不到自定义 APK: ' + str(apk_file))
    size = apk_file.stat().st_size
    if size < 1024 or size > 256 * 1024 * 1024:
        raise ValueError('APK 大小异常 ' + str(size))
    with apk_file.open('rb') as f:
        magic = f.read(4)
    if magic != b'PK\x03\x04':
        raise ValueError('APK 不是有效 ZIP 安装包')
    with zipfile.ZipFile(apk_file) as archive:
        names = set(archive.namelist())
        if 'AndroidManifest.xml' not in names or 'classes.dex' not in names:
            raise ValueError('APK 缺少 AndroidManifest.xml 或 classes.dex')
        bad = archive.testzip()
        if bad:
            raise ValueError('APK 压缩包损坏: ' + bad)
    digest = sha(apk_file)
    print('apk', apk_file.name, size, digest, flush=True)
    return folder, apk_file, digest


def resolve_update_files(apk_folder, official_zip, stage):
    local = [apk_folder / n for n in UPDATE_NAMES]
    if all(p.is_file() and not p.is_symlink() for p in local):
        source = 'apk dir'
        files = local
    elif official_zip:
        zpath = Path(official_zip)
        if not zpath.is_file() or zpath.is_symlink():
            raise FileNotFoundError('找不到官方 runtime.zip: ' + str(zpath))
        out = stage / 'official-update'
        out.mkdir(parents=True, exist_ok=True)
        files = []
        with zipfile.ZipFile(zpath) as archive:
            for n in UPDATE_NAMES:
                data = archive.read(n)
                if not data or len(data) > 512000:
                    raise ValueError('官方更新清单大小异常 ' + n)
                dest = out / n
                dest.write_bytes(data)
                files.append(dest)
        source = str(zpath)
    else:
        raise FileNotFoundError('APK 目录缺少 starbox-update.json(.sig)，请用 --official-runtime-zip 指定官方 runtime.zip')
    raw = files[0].read_bytes()
    manifest = json.loads(raw.decode('utf-8'))
    if manifest.get('schema') != 1 or not isinstance(manifest.get('artifacts'), list):
        raise ValueError('官方更新清单结构异常')
    if not files[1].read_bytes().strip():
        raise ValueError('官方更新签名文件为空')
    print('official update files from', source, 'manifest version', manifest.get('version'),
          'build', manifest.get('build'), flush=True)
    return files[0], files[1]


def writezip(file, files):
    file = Path(file)
    file.parent.mkdir(exist_ok=True, parents=True)
    if not files or len({k.casefold() for k in files}) != len(files):
        raise ValueError('空包或文件名在 Windows 重复')
    with tempfile.NamedTemporaryFile(dir=file.parent, prefix=file.name + '.', suffix='.next', delete=False) as stream:
        temp = Path(stream.name)
    try:
        with zipfile.ZipFile(temp, 'w', zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as archive:
            for name, p in sorted(files.items()):
                check_name(name)
                if p.is_symlink() or not p.is_file():
                    raise ValueError('文件异常 ' + name)
                info = zipfile.ZipInfo(name, date_time=(2026, 12, 31, 12, 0, 0))
                info.create_system = 3
                info.external_attr = (stat.S_IFREG | 0o644) << 16
                info.compress_type = zipfile.ZIP_DEFLATED
                info.file_size = p.stat().st_size
                with p.open('rb') as source, archive.open(info, 'w') as target:
                    shutil.copyfileobj(source, target, 1024 * 1024)
        with zipfile.ZipFile(temp) as archive:
            if archive.testzip():
                raise ValueError('压缩文件校验失败')
        temp.replace(file)
    finally:
        temp.unlink(missing_ok=True)
    print(file.name, len(files), file.stat().st_size, sha(file), flush=True)


def runtime(package, apk, source=ROOT, stage=None, official_zip=None):
    if stage is None:
        raise ValueError('runtime() 需要临时暂存目录')
    apk_folder, apk_file, apk_digest = resolve_apk(apk)
    update_json, update_sig = resolve_update_files(apk_folder, official_zip, stage)
    patched_server = stage_server(source, stage)
    files = {}
    for name in sorted(APP_FILES):
        if name == 'server.js':
            add(files, 'app/server.js', patched_server)
        else:
            add(files, 'app/' + name, source / 'app' / name)
    for rel in ['app/public', 'app/node_modules', 'proto', 'voice/engine', 'voice/runtime/python']:
        addtree(files, rel, source / rel)
    if (source / 'app/ship-images').is_dir():
        addtree(files, 'app/ship-images', source / 'app/ship-images')
    if (source / 'app/social').is_dir():
        addtree(files, 'app/social', source / 'app/social')
    voice_count = add_voice_assistant(files, source)
    for name in ['voice/starvoice_worker.py', 'version.json', 'LICENSE', 'Sound.wav', 'reports/data-sources.md',
                 'reports/dependency-lock.json']:
        add(files, name, source / name)
    add(files, 'StarBox.apk', apk_file)
    add(files, UPDATE_NAMES[0], update_json)
    add(files, UPDATE_NAMES[1], update_sig)
    add(files, 'node/node.exe', verified(package, 'node.exe', NODE_SHA))
    add(files, 'node/LICENSE', verified(package, 'node-LICENSE', BRIDGE['nodeLicenseSha256']))
    required = ['app/node_modules/@grpc/grpc-js/build/src/index.js', 'app/node_modules/semver/index.js',
                'voice/runtime/python/python.exe', 'voice/runtime/python/python313.zip',
                'voice/engine/core/radio_mixer.py', 'voice/engine/core/radio_audio.py', 'voice/engine/proto/LICENSE']
    required += ['app/voice-assistant/' + n for n in VOICE_ASSISTANT_REQUIRED]
    for name in required:
        if name not in files:
            raise FileNotFoundError(name)
    for name in files:
        if name.startswith('voice/engine/') and Path(name).name in {'config.json', 'devices.json', 'ship_specs_cache.json'}:
            raise ValueError('个人设置禁止打包 ' + name)
        if name.startswith('app/voice-assistant/'):
            parts = name.split('/')
            if 'star' in parts[2:-1] or '__pycache__' in parts or name.endswith(('.pyc', '.pyo')):
                raise ValueError('语音助手私有或缓存文件禁止打包 ' + name)
    print('voice-assistant files', voice_count, 'total files', len(files), flush=True)
    return files, apk_digest


def verify_zip_entry(archive_path, name, checksum):
    with zipfile.ZipFile(archive_path) as archive:
        with archive.open(name) as stream:
            actual = hashlib.file_digest(stream, 'sha256').hexdigest()
    if actual != checksum:
        raise ValueError('打包期间 ' + name + ' 被其它进程修改，请重新运行打包: ' + actual)


def build(output, name, files, project, apk_digest=None):
    target = output / name
    writezip(target, files)
    if apk_digest:
        # 其它代理可能同时重建 APK；确保写入压缩包的字节与开始打包时校验的 APK 摘要一致。
        verify_zip_entry(target, 'StarBox.apk', apk_digest)
    if project is None:
        return target
    dest = ROOT / 'desktop' / project / name
    if dest.resolve() != target.resolve():
        dest.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=dest.parent, suffix='.next', delete=False) as f:
            stage = Path(f.name)
        try:
            shutil.copyfile(target, stage)
            if sha(stage) != sha(target):
                raise ValueError('内嵌文件复制异常')
            stage.replace(dest)
        finally:
            stage.unlink(missing_ok=True)
        print('embedded', dest, flush=True)
    return target


def main():
    parser = argparse.ArgumentParser(description='Build custom StarBridge runtime.zip (build %d)' % BUILD)
    parser.add_argument('--packages', type=Path, default=ROOT / 'packages')
    parser.add_argument('--apk', type=Path, required=True, help='目录（含 StarBox.apk）或 APK 文件路径')
    parser.add_argument('--out', type=Path, required=True, help='runtime.zip 输出目录')
    parser.add_argument('--official-runtime-zip', type=Path,
                        help='官方 runtime.zip，用于在 APK 目录缺少时提取 starbox-update.json(.sig)')
    parser.add_argument('--no-embed', action='store_true', help='不复制到 desktop/StarBoxBridge/runtime.zip')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='bundle-voice-') as tmp:
        stage = Path(tmp)
        files, apk_digest = runtime(args.packages, args.apk, ROOT, stage, args.official_runtime_zip)
        target = build(args.out, 'runtime.zip', files, None if args.no_embed else 'StarBoxBridge', apk_digest)
    print('runtime ready', VERSION, 'build', BUILD, target, target.stat().st_size, sha(target), flush=True)


if __name__ == '__main__':
    main()
