# -*- coding: utf-8 -*-
"""Star-80 pack zip extractor (stdlib only, zip-slip guarded).

Usage: python star_pack_extract.py <zip_path> <dest_dir>
Prints one JSON line: {"ok": true, "files": N, "bytes": N, "top": [...]}
Exit code 0 on success, 2 on failure with {"ok": false, "error": "..."}.
"""
import json
import os
import sys
import zipfile

MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024  # 2 GiB unpacked cap


def fail(msg):
    sys.stdout.write(json.dumps({"ok": False, "error": msg}, ensure_ascii=True) + "\n")
    sys.stdout.flush()
    sys.exit(2)


def _wp(path):
    """Windows 深路径（内嵌 runtime 目录较长）加扩展前缀，避免 MAX_PATH 260 限制。"""
    p = os.path.abspath(path)
    if os.name == "nt" and not p.startswith("\\\\?\\"):
        return "\\\\?\\" + p
    return p


def main(argv):
    if len(argv) != 3:
        fail("usage: star_pack_extract.py <zip_path> <dest_dir>")
    zip_path = os.path.abspath(argv[1])
    dest = os.path.abspath(argv[2])
    if not os.path.isfile(zip_path):
        fail("zip_missing")
    os.makedirs(_wp(dest), exist_ok=True)
    dest_prefix = dest + os.sep
    total = 0
    files = 0
    tops = set()
    try:
        with zipfile.ZipFile(zip_path, "r") as zf:
            for info in zf.infolist():
                name = info.filename.replace("\\", "/")
                if not name or name.endswith("/"):
                    continue  # directory entries are created implicitly
                if name.startswith("/") or ":" in name or "\x00" in name:
                    fail("bad_entry_name")
                parts = [p for p in name.split("/") if p not in ("", ".")]
                if not parts or any(p == ".." for p in parts):
                    fail("bad_entry_name")
                # reject symlink entries (unix file type bits in external_attr)
                if ((info.external_attr >> 16) & 0xF000) == 0xA000:
                    fail("symlink_entry")
                out = os.path.abspath(os.path.join(dest, *parts))
                if not out.startswith(dest_prefix):
                    fail("path_escape")
                size = int(info.file_size or 0)
                total += size
                if total > MAX_TOTAL_BYTES:
                    fail("too_large")
                parent = os.path.dirname(out)
                if parent:
                    os.makedirs(_wp(parent), exist_ok=True)
                with zf.open(info, "r") as src, open(_wp(out), "wb") as dst:
                    while True:
                        buf = src.read(1024 * 1024)
                        if not buf:
                            break
                        dst.write(buf)
                files += 1
                tops.add(parts[0])
    except SystemExit:
        raise
    except zipfile.BadZipFile:
        fail("bad_zip")
    except Exception as exc:  # noqa: BLE001
        fail("extract_error: %r" % (exc,))
    sys.stdout.write(json.dumps({"ok": True, "files": files, "bytes": total, "top": sorted(tops)},
                                ensure_ascii=True) + "\n")
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
