"""Cross-platform identity checks for this build, independent of the signed attachment list."""
from pathlib import Path
from datetime import datetime, timezone
import argparse
import json
import os
import re
import shutil
import struct
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile

from bundle import ROOT, RELEASE, BRIDGE, VERSION, NODE_SHA, MSI_NAME, MSI_SHA, verified, sha


def read(path):
    return path.read_text(encoding='utf-8-sig')


def load(path):
    return json.loads(read(path))


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def product(platform):
    return next(p for p in RELEASE['products'] if p['target']==platform)


def text_match(file, pattern, expected):
    matches = re.findall(pattern, read(file))
    require(matches == [str(expected)], f'{file.name} 的版本标识不一致')


def verify_sources(source=ROOT):
    build = RELEASE['build']
    base = RELEASE['baseVersion']
    pre = RELEASE['prerelease']
    # 版本标签两种合法写法：正式约定 base-Alpha<系列>_<序号>（17.0.6-Alpha1261230_8），以及 b74r2 批次的 base-<系列>_<序号>。
    plain = f"{base}-{pre['series']}_{pre['revision']}"
    display = f"{base}-{pre['name']}{pre['series']}_{pre['revision']}"
    require(VERSION in (display, plain) and RELEASE['tag'] == 'v' + VERSION, '版本名称与发布标签不同')
    require(RELEASE['channel']=='test' and RELEASE['oldSharedKeys'] is False, '渠道或凭据规则不适用')
    require(RELEASE['minProtocol']==RELEASE['protocol']==2, '协议不匹配')
    require(load(source/'version.json')==RELEASE, '来源清单与当前版本不同')
    web = source / 'app/public'
    detail=f"{str(pre['series'])[-4:]}_{pre['revision']}"
    npm_version=f"{base}-{pre['name'].lower()}.{pre['series']}.{pre['revision']}"
    npm_lock=load(source/'web-host/package-lock.json')
    require(load(source/'web-host/package.json')['version']==npm_version==npm_lock['version']
            ==npm_lock['packages']['']['version'], '独立网页宿主和依赖锁版本不同')
    text_match(source/'app/server.js',r"const VERSION\s*=\s*'([^']+)'",VERSION)
    text_match(source/'app/server.js',r"const BUILD\s*=\s*(\d+);",build)
    text_match(web/'cockpit.js',r"const VERSION\s*=\s*'([^']+)'",VERSION)
    text_match(web/'cockpit.js',r"const BUILD_NUMBER\s*=\s*(\d+);",build)
    text_match(web/'cockpit.js',r"const BUILD_DETAIL\s*=\s*'([^']+)'",detail)
    text_match(web/'index.html',r'<span class="dtb-ver">([^<]+)</span>',VERSION)
    text_match(web/'cockpit.js',r"const UPDATE_CHANNEL\s*=\s*'([^']+)'",RELEASE['channel'])
    text_match(source/'desktop/Shared/RuntimeFiles.cs', r'const string Version\s*=\s*"([^"]+)"',VERSION)
    text_match(source/'desktop/Shared/RuntimeFiles.cs', r'const int Build\s*=\s*(\d+);',build)
    for project,assembly in [('StarBoxDesktop','StarBox'),('StarBoxBridge','StarBridge')]:
        project_xml = ET.parse(source/'desktop'/project/(project+'.csproj'))
        for k,v in {'AssemblyName':assembly, 'Version':base,'InformationalVersion':VERSION,
                    'FileVersion': f'{base}.{build}', 'RuntimeIdentifier':'win-x64'}.items():
            require(project_xml.findtext('.//'+k) == v, f'{project} 的 {k} 不匹配')
    android = product('Android')
    manifest = ET.parse(source/'android/AndroidManifest.xml').getroot()
    namespace = '{http://schemas.android.com/apk/res/android}'
    require(manifest.get('package') == android['packageName'], 'Android 包名不匹配')
    require(manifest.get(namespace+'versionName')==VERSION, 'Android 版本名不匹配')
    require(int(manifest.get(namespace+'versionCode')) == build == android['versionCode'], 'Android 版本码不匹配')
    text_match(source/'android/java/com/scmfd/app/BuildInfo.java',r'final String VERSION\s*=\s*"([^"]+)"',VERSION)
    text_match(source/'android/java/com/scmfd/app/BuildInfo.java',r'final String BUILD_DETAIL\s*=\s*"([^"]+)"',detail)
    public_key = verified(source/'app','release-public.pem',RELEASE['updatePublicKeySha256'])
    verified(source/'android/assets','manifest-test-public.pem',RELEASE['updatePublicKeySha256'])
    spki = ''.join(line for line in read(public_key).splitlines() if not line.startswith('-----'))
    require(spki in read(web/'sw.js'), 'Service Worker 信任的公钥不同')
    locations = load(web/'locations.json')
    require(locations['authorized'] is True and locations['gameVersion']==RELEASE['game']
            and locations['version']==RELEASE['data'], '地点有效版本或准入信息不匹配')
    require(datetime.fromisoformat(locations['validUntil'])>datetime.now(timezone.utc),'地点复核日期已过')
    require(load(source/'reports/locations.json')['sha256']==sha(web/'locations.json'), '地点覆盖报告摘要不匹配')
    return {'version':VERSION,'build':build,'webKey':sha(public_key),'locations':sha(web/'locations.json')}


def verify_harmony(source=ROOT):
    info = product('HarmonyOS')
    app = read(source/'harmony/AppScope/app.json5')
    for key in ['versionName','versionCode']:
        field = re.search(r'["\x27]?'+key+r'["\x27]?\s*:\s*["\x27]?([0-9.]+)',app)
        require(field and field.group(1)==str(info[key]),'鸿蒙容器版本不匹配 '+key)
    web = source / 'app/public'
    target = source / 'harmony/entry/src/main/resources/rawfile/www'
    def hashes(root):
        return {p.relative_to(root).as_posix():sha(p) for p in root.rglob('*') if p.is_file()}
    original = hashes(web)
    require(original and hashes(target)==original, '鸿蒙网页资源与签名源不同')
    return {'versionName':info['versionName'],'versionCode':info['versionCode'],'webFiles':len(original)}


def verify_installer(packages):
    version = product('Web')['node']
    require(BRIDGE['node']==version+'-x64' and MSI_NAME==f'node-v{version}-x64.msi', 'Node 安装包架构或名称不匹配')
    require(BRIDGE['installer']['url']==f'https://nodejs.org/dist/v{version}/{MSI_NAME}', 'Node 来源不匹配')
    return verified(packages,MSI_NAME,MSI_SHA)


def verify_node(packages):
    node = verified(packages,'node.exe',NODE_SHA)
    verified(packages,'node-LICENSE',BRIDGE['nodeLicenseSha256'])
    check = subprocess.check_output([node,'-p',"process.versions.node+'-'+process.arch"],encoding='utf-8').strip()
    require(check==BRIDGE['node'], 'Node 实际版本或架构错误')
    return {'runtime':check,'node':sha(node),'installer':sha(verify_installer(packages))}


def verify_apk(apk, tools, source=ROOT):
    android = product('Android')
    jar = tools / 'lib/apksigner.jar'
    cmd = ['java','-jar',jar.resolve(),'verify','--verbose','--print-certs',apk.resolve()]
    raw = subprocess.check_output(cmd,encoding='utf-8',errors='replace')
    cert = re.findall(r'Signer #\d+ certificate SHA-256 digest: ([a-fA-F0-9]+)',raw)
    require([c.lower() for c in cert]==[android['signingCertificateSha256']], 'APK 安装签名身份不一致')
    require(all(re.search(r'Verified using v'+v+r' scheme .*: true', raw) for v in ('2','3')), 'APK v2/v3 验证未通过')
    with tempfile.TemporaryDirectory() as scratch:
        # aapt2 on Windows expects a relative ASCII name.
        shutil.copyfile(apk,Path(scratch)/'StarBox.apk')
        raw = subprocess.check_output([(tools/'aapt2.exe').resolve(),'dump','badging','StarBox.apk'],
                                      cwd=scratch,encoding='utf-8',errors='replace')
    for field,want in [('name',android['packageName']),('versionCode',android['versionCode']),('versionName',VERSION)]:
        require(f"{field}='{want}'" in raw.splitlines()[0], 'APK 包内标识错误 '+field)
    require("launchable-activity: name='com.fuyoo.starbox.MainActivity'" in raw, 'APK 入口异常')
    with zipfile.ZipFile(apk) as z:
        require(not z.testzip() and 'classes.dex' in z.namelist(), 'APK 结构异常')
        for entry,origin in [('locations.json','app/public/locations.json'),('manifest-test-public.pem','app/release-public.pem')]:
            require(z.read('assets/'+entry)==(source/origin).read_bytes(), 'APK 内置资源版本不符 '+entry)
    return {'packageName':android['packageName'],'versionCode':android['versionCode'],'versionName':VERSION,
            'sha256':sha(apk),'signingCertificateSha256':cert[0],'v2':True,'v3':True}


def verify_windows(directory):
    result = {}
    for name in ['StarBox','StarBridge']:
        file = (directory / (name+'.exe')).resolve()
        with file.open('rb') as binary:
            require(binary.read(2)==b'MZ', name+' 可执行文件无效')
            binary.seek(60)
            binary.seek(struct.unpack('<I',binary.read(4))[0])
            require(binary.read(6)==b'PE\x00\x00\x64\x86',name+' 架构错误')
        cmd = ('[Console]::OutputEncoding=[Text.Encoding]::UTF8\n'
               '(Get-Item -LiteralPath $env:SB_CHECK_IMAGE).VersionInfo | '
               'Select-Object OriginalFilename,ProductVersion,FileVersion | ConvertTo-Json -Compress')
        meta = json.loads(subprocess.check_output(['powershell.exe','-NoProfile','-NonInteractive','-Command',cmd],
                          env=dict(os.environ,SB_CHECK_IMAGE=str(file)), encoding='utf-8-sig'))
        require(meta['OriginalFilename']==name+'.dll' and meta['ProductVersion']==VERSION and
                meta['FileVersion']==RELEASE['baseVersion']+'.'+str(RELEASE['build']),name+' 产品或版本错误')
        result[file.name] = {**meta,'arch':'win-x64','sha256':sha(file)}
    return result


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--apk',type=Path)
    parser.add_argument('--build-tools',type=Path)
    parser.add_argument('--windows',type=Path)
    parser.add_argument('--packages',type=Path)
    parser.add_argument('--harmony',action='store_true')
    args=parser.parse_args()
    checks={'source':verify_sources()}
    if args.apk:
        if not args.build_tools:
            parser.error('APK 校验需要 --build-tools')
        checks['android']=verify_apk(args.apk,args.build_tools)
    if args.windows:
        checks['windows']=verify_windows(args.windows)
    if args.packages:
        checks['node']=verify_node(args.packages)
    if args.harmony:
        checks['harmony']=verify_harmony()
    print(json.dumps(checks,ensure_ascii=False,indent=2))
