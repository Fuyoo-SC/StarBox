"""Compare or safely replace the ArkWeb tree, then package a clean HarmonyOS project."""
from pathlib import Path
import argparse
import json
import re
import shutil
import sys
import tempfile

SOURCE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SOURCE / "web-host"))
from package import add, checked_archive, digest, json_file, signed_resources, verify_host

RAW = Path("entry/src/main/resources/rawfile/www")
PROJECT_FILES = (
    "AppScope/app.json5", "AppScope/resources/base/media/app_icon.png",
    "AppScope/resources/base/element/string.json", "build-profile.json5",
    "hvigor/hvigor-config.json5", "hvigorfile.ts", "oh-package.json5",
    "entry/build-profile.json5", "entry/hvigorfile.ts", "entry/oh-package.json5",
    "entry/src/main/module.json5", "entry/src/main/ets/pages/Index.ets",
    "entry/src/main/ets/pages/Panel.ets",
    "entry/src/main/ets/entryability/EntryAbility.ets",
    "entry/src/main/resources/base/element/color.json",
    "entry/src/main/resources/base/element/string.json",
    "entry/src/main/resources/base/media/icon.png",
    "entry/src/main/resources/base/profile/main_pages.json", "README.md",
)


def inspect_project(source, version):
    project = source / "harmony"
    for name in PROJECT_FILES:
        file = project / name
        if not file.is_file() or file.is_symlink() or not file.stat().st_size:
            raise ValueError("工程文件缺失或异常 " + name)
        if file.suffix in (".json5", ".json"):
            json_file(file)
    app = json_file(project / "AppScope/app.json5")["app"]
    product = next(item for item in version["products"] if item["target"] == "HarmonyOS")
    if app["versionCode"] != product["versionCode"] or app["versionName"] != product["versionName"]:
        raise ValueError("鸿蒙应用与版本表不一致")
    npm_version = json_file(source / "web-host/package.json")["version"]
    for file in ("oh-package.json5", "entry/oh-package.json5"):
        if json_file(project / file)["version"] != npm_version:
            raise ValueError("鸿蒙模块与 Web 包版本不一致 " + file)
    profile = json_file(project / "build-profile.json5")["app"]
    if profile.get("signingConfigs") or any(p.get("signingConfig") for p in profile["products"]):
        raise ValueError("交付用的鸿蒙工程不能含本机签发配置")
    module = json_file(project / "entry/src/main/module.json5")["module"]
    if not any(p["name"] == "ohos.permission.INTERNET" for p in module["requestPermissions"]):
        raise ValueError("缺少星桥联网权限")
    entry = (project / "entry/src/main/ets/pages/Index.ets").read_text(encoding="utf-8")
    if "src: PANEL_ENTRY" not in entry or "panelRequest(event.request)" not in entry:
        raise ValueError("ArkWeb 入口与资源路径不一致")
    return {"bundleName": app["bundleName"], "versionName": app["versionName"],
            "versionCode": app["versionCode"], "compatibleSDK": profile["products"][0]["compatibleSdkVersion"]}


def inventory(folder):
    records = {}
    if folder.is_symlink() or folder.is_junction():
        raise ValueError("网页目录不能是链接")
    if not folder.exists():
        return records
    for directory, folders, names in folder.walk():
        for name in folders + names:
            file = directory / name
            if file.is_symlink() or file.is_junction():
                raise ValueError("网页目录中存在链接 " + name)
        for name in names:
            file = directory / name
            if not file.is_file():
                raise ValueError("网页目录中存在特殊文件 " + name)
            records[file.relative_to(folder).as_posix()] = digest(file)
    return records


def compare(expected, actual):
    return {
        "missing": sorted(expected.keys() - actual.keys()),
        "extra": sorted(actual.keys() - expected.keys()),
        "changed": sorted(k for k in actual.keys() & expected.keys() if actual[k] != expected[k]),
    }


def replace_web(source, static, expected, destination):
    # Keep the old directory off the public package path, even after a successful swap.
    backup_root = source.parent / "work/harmony"
    backup_root.mkdir(parents=True, exist_ok=True)
    archive = Path(tempfile.mkdtemp(prefix="rawfile-backup-", dir=backup_root))
    old = archive / "www"
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent, prefix=".incoming-") as incoming:
        candidate = Path(incoming) / "www"
        for name, path in static.items():
            target = candidate / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, target)
        verify_host(source / "web-host/host.cjs", candidate)
        if inventory(candidate) != expected:
            raise ValueError("复制期间源文件发生变化")
        if destination.exists():
            destination.rename(old)
        try:
            candidate.rename(destination)
            if inventory(destination) != expected:
                raise ValueError("鸿蒙资源切换后的摘要不匹配")
        except Exception:
            if destination.exists():
                destination.rename(archive / "failed")
            if old.exists():
                old.rename(destination)
            raise
    print("旧网页目录备份", archive)


def sync_project(out, sync, source=SOURCE):
    out.mkdir(exist_ok=True, parents=True)
    target = out / "StarBox-Harmony.zip"
    report_path = out / "harmony-web.json"
    if target.exists() or report_path.exists():
        raise FileExistsError("此目录已有鸿蒙出包或核验记录，请使用新目录")
    version, static = signed_resources(source)
    config = inspect_project(source, version)
    expected = {name: digest(path) for name, path in static.items()}
    mapping = (source / "harmony/entry/src/main/ets/pages/Panel.ets").read_text(encoding="utf-8")
    names = re.findall(r"case '([^']+)': return \$rawfile\('www/([^']+)'\)", mapping)
    if sorted(names) != [(name, name) for name in sorted(expected)]:
        raise ValueError("ArkWeb 离线资源映射与签名清单不一致")
    destination = source / "harmony" / RAW
    if destination.resolve() != destination:
        raise ValueError("鸿蒙目标路径包含链接或联接")
    actual = inventory(destination)
    if sync and actual != expected:
        replace_web(source, static, expected, destination)
        actual = inventory(destination)
    differences = compare(expected, actual)
    report = {
        "version": version["version"], "build": version["build"], "channel": version["channel"],
        "application": config, "source": "app/public", "target": "harmony/" + RAW.as_posix(),
        "count": len(actual), "expectedCount": len(expected), "differences": differences,
        "files": [{"name": name, "sourceSha256": expected.get(name), "rawfileSha256": actual.get(name)}
                  for name in sorted(expected.keys() | actual.keys())],
    }
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    if any(differences.values()):
        raise ValueError("鸿蒙资源与已签名源文件存在差异 " + json.dumps(differences, ensure_ascii=False))
    verify_host(source / "web-host/host.cjs", destination)
    root = Path("StarBox-Harmony")
    files = {}
    for name in PROJECT_FILES:
        add(files, root / name, source / "harmony" / name)
    for name in ("LICENSE", "version.json", "reports/data-sources.md"):
        add(files, root / name, source / name)
    add(files, root / "reports/harmony-web.json", report_path)
    for name in static:
        add(files, root / RAW / name, destination / name)

    def verify_project(folder):
        web = folder / root / RAW
        if inventory(web) != expected:
            raise ValueError("鸿蒙归档资源和源文件不一致")
        verify_host(source / "web-host/host.cjs", web)

    archive = checked_archive(target, files, verify_project)
    print(json.dumps({"archive": archive, "webFiles": len(static), "differences": differences}, ensure_ascii=False))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path, help="新建的逐文件核对表和鸿蒙工程 ZIP 的输出目录")
    parser.add_argument("--sync", action="store_true", help="保存旧资源，再同步签名通过的网页目录")
    args = parser.parse_args()
    sync_project(args.out.resolve(), args.sync)
