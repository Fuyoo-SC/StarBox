"""Build and independently verify the offline StarBox Web distribution."""
from pathlib import Path
import argparse
import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import zipfile

SOURCE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SOURCE / "tools"))
from bundle import add, writezip


def json_file(file):
    return json.loads(file.read_text(encoding="utf-8-sig"))


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verify_host(host, web):
    result = subprocess.run(
        ["node", str(host), "verify", str(web)], cwd=host.parent,
        capture_output=True, text=True, encoding="utf-8", timeout=60,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if result.returncode:
        raise ValueError(result.stderr.strip() or "独立网页校验失败")


def signed_resources(source=SOURCE):
    web = source / "app/public"
    verify_host(source / "web-host/host.cjs", web)
    version = json_file(source / "version.json")
    manifest = json_file(web / "web-manifest.json")
    for key in ("version", "build", "protocol", "channel"):
        if version[key] != manifest[key]:
            raise ValueError("网页与版本表不一致 " + key)
    package = json_file(source / "web-host/package.json")
    lock = json_file(source / "web-host/package-lock.json")
    prerelease = version.get("prerelease")
    normalized = version["baseVersion"]
    label = normalized
    labels = []
    if prerelease:
        plain = str(prerelease["series"]) + "_" + str(prerelease["revision"])
        # 版本标签两种合法写法：正式约定 base-Alpha<系列>_<序号>（如 17.0.6-Alpha1261230_8），
        # 以及 b74r2 批次的 base-<系列>_<序号>（如 17.0.6-1261230_2）。语义化版本都带预发布名。
        labels = [normalized + "-" + plain, normalized + "-" + str(prerelease["name"]) + plain]
        normalized += "-" + prerelease["name"].lower() + "." + str(prerelease["series"]) + "." + str(prerelease["revision"])
    if (version["version"] not in labels or version["tag"] != "v" + version["version"] or
            any(item["version"] != normalized for item in (package, lock, lock["packages"][""]))):
        raise ValueError("产品版本、标签、网页宿主和锁文件版本不一致")
    if version["version"] not in (web / "index.html").read_text(encoding="utf-8"):
        raise ValueError("标题栏版本需要同步")
    cockpit = (web / "cockpit.js").read_text(encoding="utf-8")
    if "const VERSION = '" + version["version"] + "'" not in cockpit:
        raise ValueError("驾驶舱版本需要同步")
    keyfile = source / "app/release-public.pem"
    if digest(keyfile) != version["updatePublicKeySha256"]:
        raise ValueError("更新公钥与版本表摘要不一致")
    key = keyfile.read_text(encoding="ascii")
    der = base64.b64decode("".join(line for line in key.splitlines() if not line.startswith("-")), validate=True)
    worker = (web / "sw.js").read_text(encoding="utf-8")
    if base64.b64encode(der).decode("ascii") not in worker:
        raise ValueError("离线缓存和更新源使用的公钥不同")
    names = [item["name"] for item in manifest["files"]] + ["web-manifest.json", "web-manifest.json.sig"]
    return version, {name: web / name for name in sorted(names)}


def locked_modules(host):
    lock = json_file(host / "package-lock.json")["packages"]
    if lock[""]["dependencies"] != json_file(host / "package.json")["dependencies"]:
        raise ValueError("Web 部署依赖与锁文件不符")
    for relative, item in sorted(lock.items()):
        if not relative or item.get("dev"):
            continue
        if not re.fullmatch(r"node_modules/[A-Za-z0-9_.-]+", relative):
            raise ValueError("未审核的依赖路径 " + relative)
        package = host / relative
        meta = json_file(package / "package.json")
        if (package.is_symlink() or package.is_junction() or meta["version"] != item["version"]
                or meta["name"] != package.name or not item.get("integrity", "").startswith("sha512-")):
            raise ValueError("依赖名称、版本或锁文件异常 " + relative)
        for required in ("index.js", "package.json", "LICENSE"):
            if not (package / required).is_file():
                raise ValueError("缺少运行依赖或许可 " + relative + "/" + required)
        for file in sorted(package.rglob("*")):
            if file.is_symlink() or file.is_junction():
                raise ValueError("依赖目录禁止链接 " + str(file))
            if not file.is_file() or file.name == "test.js":
                continue
            if file.suffix == ".js" or file.name in ("LICENSE", "package.json", "range.bnf"):
                yield file.relative_to(host), file


def checked_archive(target, files, check=None):
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        raise FileExistsError("输出文件已存在，请使用新目录 " + target.name)
    with tempfile.TemporaryDirectory(dir=target.parent, prefix=".bundle-") as tmp:
        work = Path(tmp)
        archive = work / target.name
        writezip(archive, files)
        with zipfile.ZipFile(archive) as zipped:
            if sorted(zipped.namelist()) != sorted(files):
                raise ValueError("压缩包目录缺失或存在多余文件")
            for name, source in files.items():
                if hashlib.sha256(zipped.read(name)).hexdigest() != digest(source):
                    raise ValueError("包内文件与来源不符 " + name)
            if check:
                zipped.extractall(work)
                check(work)
        archive.rename(target)
    return {"name": target.name, "files": len(files), "size": target.stat().st_size, "sha256": digest(target)}


def package_web(out, source=SOURCE):
    host = source / "web-host"
    version, static = signed_resources(source)
    root = Path("StarBox-Web")
    files = {}
    for name in ("host.cjs", "releases.cjs", "package.json", "package-lock.json", "README.md"):
        add(files, root / name, host / name)
    for name in ("update-source.js", "release-public.pem"):
        add(files, root / name, source / "app" / name)
    for name in ("LICENSE", "version.json", "reports/data-sources.md"):
        add(files, root / name, source / name)
    for name, file in locked_modules(host):
        add(files, root / name, file)
    for name, file in static.items():
        add(files, root / "www" / name, file)

    def test_standalone(directory):
        verify_host(directory / root / "host.cjs", directory / root / "www")

    report = checked_archive(out / "StarBox-Web.zip", files, test_standalone)
    report.update(version=version["version"], build=version["build"], channel=version["channel"],
                  manifest=digest(static["web-manifest.json"]), webFiles=len(static))
    print(json.dumps(report, ensure_ascii=False))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True, help="StarBox-Web.zip 的输出目录")
    package_web(parser.parse_args().out.resolve())
