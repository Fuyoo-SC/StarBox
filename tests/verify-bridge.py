"""Reproduce isolated StarBridge tests using the source tree or a matching local runtime.zip.

  python -B -X utf8 tests/verify-bridge.py --out <new report directory>
  python -B -X utf8 tests/verify-bridge.py --runtime <runtime.zip> --out <new report directory>

In source mode install the locked app dependencies and bundled voice runtime first.
Add --catalogue for the completed image catalogue, or --timing for actual pairing expiry (2 min).
Archive mode uses the matching release's own node.exe, production modules, Python and dependencies.
No real game, external relays, device credentials, audio input or release signing materials are used.
"""
import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import platform
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

SOURCE = Path(__file__).resolve().parents[1]
TESTS = ('bridge-integration.cjs', 'control-contracts.cjs', 'bridge-replay.cjs', 'landing-contract.py',
         'bridge-assets.js', 'landing-worker-fixture.js')
PRODUCTION = (
    'app/server.js', 'app/control-state.js', 'app/device-trust.js', 'app/approval.js',
    'app/approval.html', 'app/profile.js', 'app/jump-state.js', 'app/demo-frame.json',
    'app/actions.js', 'app/frame.js', 'app/game-auth.js', 'app/ship-library.js', 'app/ship-index.json',
    'app/update-source.js', 'app/release-public.pem', 'version.json',
    'app/squad-api.js', 'app/squad-radio.js', 'app/voice-manager.js', 'app/package-lock.json',
    'voice/engine/core/bridge.py', 'voice/engine/core/actions.py', 'voice/starvoice_worker.py',
    'proto/sc/game/telemetry/v1/api.proto', 'proto/sc/game/telemetry/v1/types.proto',
)
RELEASE = json.loads((SOURCE / 'version.json').read_text(encoding='utf-8'))
BRIDGE = next(p for p in RELEASE['products'] if p['id'] == 'StarBridge')


def digest(file):
    h = hashlib.sha256()
    with file.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1048576), b''):
            h.update(chunk)
    return h.hexdigest()


@contextmanager
def test_root(archive, workspace):
    if not archive:
        yield SOURCE
        return
    with TemporaryDirectory(dir=workspace, prefix='runtime-') as folder:
        root = Path(folder).resolve()
        assert root.parent == workspace.resolve()
        seen = set()
        with ZipFile(archive) as package:
            for info in package.infolist():
                name = info.filename
                item = PurePosixPath(name)
                if (item.is_absolute() or '..' in item.parts or ':' in name or '\\' in name
                        or name.casefold() in seen or item.parts[0].casefold() == 'tests'):
                    raise ValueError('Unexpected runtime entry')
                seen.add(name.casefold())
                if not (root / item).resolve().is_relative_to(root):
                    raise ValueError('Unexpected runtime path')
            package.extractall(root)
        if digest(root / 'node/node.exe') != BRIDGE['nodeSha256']:
            raise ValueError('Node identity does not match version.json')
        if digest(root / 'voice/runtime/python/python.exe') != digest(SOURCE / 'voice/runtime/python/python.exe'):
            raise ValueError('Python identity does not match this source release')
        if json.loads((root / 'version.json').read_text(encoding='utf-8')) != RELEASE:
            raise ValueError('Wrong release version')
        for rel in PRODUCTION:
            if digest(root / rel) != digest(SOURCE / rel):
                raise ValueError('Source/runtime mismatch in ' + rel)
        (root / 'tests').mkdir()
        for name in TESTS:
            shutil.copyfile(SOURCE / 'tests' / name, root / 'tests' / name)
        yield root


def run(command, cwd, env, log):
    result = subprocess.run(command, cwd=cwd, env=env, timeout=185 if env['SB_TEST_TIMING']=='1' else 95, text=True,
                            encoding='utf-8', errors='replace', stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT,
                            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    text = result.stdout.replace(str(cwd), '<test-root>')
    text = re.sub(r'(?i)[0-9a-f]{32}\.[A-Za-z0-9_-]{43}', '<test-device>', text)
    text = re.sub(r'(?i)[A-Z]:[\\/]Users[\\/][^\\/\s]+', '<profile>', text)
    log.write_text(text, encoding='utf-8')
    return result.returncode


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--runtime', type=Path, help='Matching local runtime.zip')
    parser.add_argument('--catalogue', action='store_true', help='Check the completed source image catalogue over HTTP')
    parser.add_argument('--timing', action='store_true', help='Wait two minutes to measure actual expiry and recovery')
    parser.add_argument('--out', required=True, type=Path, help='New directory for this run')
    args = parser.parse_args()
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    meta = {
        'startedUtc': datetime.now(timezone.utc).isoformat(), 'platform': platform.platform(),
        'version': RELEASE['version'], 'build': RELEASE['build'], 'protocol': RELEASE['protocol'],
        'mode': 'runtime' if args.runtime else 'source',
        'runtimeSha256': digest(args.runtime) if args.runtime else None,
        'scope': 'Loopback gRPC fixture, HTTP clients and SSE, local worker and fixed-clock tests',
        'externalHardware': False, 'realGame': False, 'checkCatalogue': bool(args.runtime or args.catalogue),
        'checkPackages': bool(args.runtime), 'checkRealClock': bool(args.timing),
    }
    with test_root(args.runtime, out) as root:
        node = root / ('node/node.exe' if args.runtime else 'packages/node.exe')
        if not args.runtime and not node.is_file():
            node = Path(shutil.which('node') or 'node.exe').resolve()
        python = root / 'voice/runtime/python/python.exe'
        if not node.exists() or not python.exists():
            raise FileNotFoundError('Node and the bundled voice runtime are required')
        env = dict(os.environ, SB_TEST_FULL='1', SB_SQUAD_STUN='off', SB_SQUAD_RADIO_LOOPBACK='1',
                   SB_TEST_RUNTIME='1' if args.runtime else '0',
                   SB_TEST_TIMING='1' if args.timing else '0',
                   SB_TEST_CATALOGUE='1' if meta['checkCatalogue'] else '0',
                   SB_VOICE_MIGRATE='0', SB_SQUAD_RELAY_ADDR='', SB_SQUAD_PUBLIC_ADDR='',
                   SB_SQUAD_RELAY_KEY='', PYTHONDONTWRITEBYTECODE='1')
        for key in ('SC_PASSPHRASE', 'SC_ATTRIBUTES', 'SB_STATE_DIR', 'SB_VOICE_STATE_DIR',
                    'SB_UPDATING_MARKER', 'SB_PANEL_UPDATING_MARKER', 'SB_UPDATE_DIR',
                    'NODE_OPTIONS', 'NODE_PATH', 'NODE_USE_ENV_PROXY'):
            env.pop(key, None)
        meta['nodeSha256'] = digest(node)
        meta['nodeMatchesLock'] = meta['nodeSha256'] == BRIDGE['nodeSha256']
        if not meta['nodeMatchesLock']:
            raise ValueError('Node identity does not match version.json')
        meta['pythonSha256'] = digest(python)
        tests = list(TESTS)
        if args.timing:
            tests.append('bridge-timing.cjs')
            if args.runtime:
                shutil.copyfile(SOURCE / 'tests/bridge-timing.cjs', root / 'tests/bridge-timing.cjs')
        meta['sha256'] = {rel: digest(root / rel) for rel in (*PRODUCTION, *('tests/' + n for n in tests))}
        if args.runtime:
            for rel in ('StarBox.apk', 'starbox-update.json', 'starbox-update.json.sig',
                        'app/public/web-manifest.json', 'app/public/web-manifest.json.sig'):
                meta['sha256'][rel] = digest(root / rel)
        meta['nodeExit'] = run([node, '--test', '--test-reporter=tap',
                               *('tests/' + name for name in tests if name.endswith('.cjs'))],
                              root, env, out / 'node.tap')
        meta['landingExit'] = run([python, '-B', '-X', 'utf8', 'tests/landing-contract.py'],
                                 root, env, out / 'landing.json')
        meta['changedDuringTest'] = [rel for rel, sha in meta['sha256'].items() if digest(root / rel) != sha]
    meta['endedUtc'] = datetime.now(timezone.utc).isoformat()
    meta['ok'] = meta['nodeExit'] == meta['landingExit'] == 0 and not meta['changedDuringTest']
    (out / 'summary.json').write_text(json.dumps(meta, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({k: v for k, v in meta.items() if k != 'sha256'}, ensure_ascii=False))
    return 0 if meta['ok'] else 1


if __name__ == '__main__':
    sys.exit(main())
