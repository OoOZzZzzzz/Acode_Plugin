#!/usr/bin/env python3
"""Build the Acode plugin zip and optionally serve it for REMOTE installation."""

from __future__ import annotations

import argparse
import http.server
import json
import struct
import sys
import threading
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
DIST = HERE / "dist"
ZIP_NAME = "acode-git-vue.zip"

G_GLYPH = [
    ".####.",
    "#.....",
    "#..###",
    "#...#.",
    "#...#.",
    "#..###",
    "#.....",
    ".####.",
]


def make_icon(path: Path) -> None:
    """Create a small valid PNG icon without third-party libraries."""
    size = 64
    scale = 8
    rows: list[bytes] = []
    for y in range(size):
        row = bytearray()
        gy = min(y // scale, len(G_GLYPH) - 1)
        for x in range(size):
            gx = min(x // scale, len(G_GLYPH[0]) - 1)
            white = G_GLYPH[gy][gx] == "#"
            row.extend((255, 255, 255, 255) if white else (24, 95, 165, 255))
        rows.append(b"\x00" + bytes(row))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(b"".join(rows), 9))
    png += chunk(b"IEND", b"")
    path.write_bytes(png)


def validate_manifest() -> dict:
    manifest_path = HERE / "plugin.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    for key in ("id", "name", "version", "main"):
        if not manifest.get(key):
            raise SystemExit(f"plugin.json 缺少必填字段: {key}")
    for key in ("main", "readme", "icon", "changelogs"):
        value = manifest.get(key)
        if value and not (HERE / value).is_file():
            raise SystemExit(f"plugin.json 中的 {key} 指向不存在的文件: {value}")
    for value in manifest.get("files", []):
        if not (HERE / value).is_file():
            raise SystemExit(f"plugin.json files 中的文件不存在: {value}")
    return manifest


def build() -> Path:
    icon = HERE / "icon.png"
    if not icon.is_file():
        make_icon(icon)
    manifest = validate_manifest()
    DIST.mkdir(exist_ok=True)

    import zipfile

    output = DIST / ZIP_NAME
    names = [manifest["main"], manifest.get("readme"), manifest.get("icon"), manifest.get("changelogs")]
    names.extend(manifest.get("files", []))
    ordered: list[str] = []
    for name in names:
        if name and name not in ordered:
            ordered.append(name)

    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("plugin.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        for name in ordered:
            archive.write(HERE / name, arcname=name)
    print(f"已生成: {output} ({output.stat().st_size} bytes, {len(ordered) + 1} files)")
    return output


def serve(port: int) -> None:
    output = build()
    handler = http.server.SimpleHTTPRequestHandler

    class QuietHandler(handler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(output.parent), **kwargs)

        def log_message(self, fmt, *args):
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    server = http.server.ThreadingHTTPServer(("0.0.0.0", port), QuietHandler)
    url = f"http://<电脑IP>:{port}/{ZIP_NAME}"
    print(f"服务已启动: {url}")
    print("手机 Acode → 插件 → + → REMOTE → 填写上面的地址")
    print("按 Ctrl+C 停止")
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        thread.join()
    except KeyboardInterrupt:
        server.shutdown()
        print("\n已停止")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build the Acode Git + Vue Studio plugin")
    parser.add_argument("--serve", type=int, metavar="PORT", help="build then serve the zip on PORT")
    args = parser.parse_args()
    if args.serve is not None:
        if not 1 <= args.serve <= 65535:
            raise SystemExit("端口必须在 1-65535 之间")
        serve(args.serve)
    else:
        build()


if __name__ == "__main__":
    main()
