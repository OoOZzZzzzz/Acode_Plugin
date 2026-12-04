#!/usr/bin/env python3
"""Build the Acode plugin zip, regenerate the icon and optionally serve it.

No third-party dependencies: the icon is rasterised with signed distance
functions so it stays crisp at 512 px and does not need Pillow.
"""

from __future__ import annotations

import argparse
import http.server
import json
import math
import re
import struct
import sys
import threading
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
DIST = HERE / "dist"
ZIP_NAME = "acode-git-vue.zip"
ICON_SIZE = 512
ZIP_DATE = (2020, 1, 1, 0, 0, 0)

# Theme colours: Acode's default accent blue plus a Vue-green accent dot.
BG_TOP = (18, 62, 104)
BG_BOTTOM = (44, 124, 190)
GLYPH = (255, 255, 255)
ACCENT = (61, 214, 140)


# --------------------------------------------------------------------------- #
# Geometry helpers (signed distance, negative inside)
# --------------------------------------------------------------------------- #

def sd_circle(px: float, py: float, cx: float, cy: float, r: float) -> float:
    return math.hypot(px - cx, py - cy) - r


def sd_segment(px: float, py: float, ax: float, ay: float, bx: float, by: float,
               width: float) -> float:
    """Distance to a capsule of the given width between a and b."""
    vx, vy = bx - ax, by - ay
    wx, wy = px - ax, py - ay
    length2 = vx * vx + vy * vy
    t = 0.0 if length2 == 0 else max(0.0, min(1.0, (wx * vx + wy * vy) / length2))
    dx, dy = wx - t * vx, wy - t * vy
    return math.hypot(dx, dy) - width / 2.0


def sd_round_rect(px: float, py: float, half: float, radius: float) -> float:
    dx = abs(px - ICON_SIZE / 2) - (half - radius)
    dy = abs(py - ICON_SIZE / 2) - (half - radius)
    ax, ay = max(dx, 0.0), max(dy, 0.0)
    return math.hypot(ax, ay) + min(max(dx, dy), 0.0) - radius


def coverage(distance: float) -> float:
    """1 px wide anti-aliased edge from a signed distance."""
    return max(0.0, min(1.0, 0.5 - distance))


# --------------------------------------------------------------------------- #
# Icon
# --------------------------------------------------------------------------- #

def _blend(dst: list[int], src: tuple[int, int, int], alpha: float) -> None:
    if alpha <= 0:
        return
    a = min(1.0, alpha)
    for i in range(3):
        dst[i] = int(round(dst[i] * (1 - a) + src[i] * a))


def render_icon(size: int = ICON_SIZE) -> bytes:
    scale = size / ICON_SIZE
    half = ICON_SIZE / 2 - 8
    rows: list[bytes] = []

    # Glyph geometry in 512-space: a Y-shaped merge graph.
    nodes = [
        (160.0, 150.0, 44.0, GLYPH),
        (352.0, 150.0, 44.0, GLYPH),
        (256.0, 366.0, 44.0, ACCENT),
    ]
    strokes = [
        (160.0, 150.0, 160.0, 292.0, 30.0),
        (352.0, 150.0, 352.0, 292.0, 30.0),
        (160.0, 292.0, 256.0, 366.0, 30.0),
        (352.0, 292.0, 256.0, 366.0, 30.0),
    ]

    for y in range(size):
        row = bytearray()
        py = (y + 0.5) / scale
        for x in range(size):
            px = (x + 0.5) / scale
            tile = coverage(sd_round_rect(px, py, half, 104.0))
            if tile <= 0:
                row.extend((0, 0, 0, 0))
                continue

            mix = max(0.0, min(1.0, (px + py) / (2 * ICON_SIZE)))
            base = [BG_TOP[i] + (BG_BOTTOM[i] - BG_TOP[i]) * mix for i in range(3)]
            # soft radial highlight from the top-left corner
            glow = max(0.0, 1.0 - math.hypot(px - 120, py - 90) / 420.0) * 0.18
            _blend(base, (255, 255, 255), glow)
            # inner border for definition on dark and light backgrounds
            ring = coverage(abs(sd_round_rect(px, py, half - 3, 101.0)) - 1.5) * 0.14
            _blend(base, (255, 255, 255), ring)

            for ax, ay, bx, by, width in strokes:
                _blend(base, GLYPH, coverage(sd_segment(px, py, ax, ay, bx, by, width)))
            for cx, cy, r, colour in nodes:
                _blend(base, colour, coverage(sd_circle(px, py, cx, cy, r)))

            row.extend((
                int(round(base[0])),
                int(round(base[1])),
                int(round(base[2])),
                int(round(tile * 255)),
            ))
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
    return png


def make_icon(path: Path, force: bool = True) -> None:
    if path.is_file() and not force:
        return
    path.write_bytes(render_icon())


# --------------------------------------------------------------------------- #
# Manifest / build
# --------------------------------------------------------------------------- #

def ensure_lf(name: str) -> None:
    """Windows-default writers silently turn sources into CRLF, which makes the
    committed file, the readme checksum and the zip disagree byte for byte."""
    data = (HERE / name).read_bytes()
    if bytes([13, 10]) in data:
        raise SystemExit(f"{name} 含 CRLF，请先转换为 LF（仓库使用 eol=lf）")


def source_version() -> str:
    text = (HERE / "main.js").read_text(encoding="utf-8")
    match = re.search(r'var VERSION = "([^"]+)"', text)
    if not match:
        raise SystemExit("main.js 中找不到 `var VERSION = \"x.y.z\"`")
    return match.group(1)


def validate_manifest() -> dict:
    manifest_path = HERE / "plugin.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise SystemExit(f"plugin.json 不是合法 JSON: {error}")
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

    ensure_lf("main.js")
    ensure_lf("readme.md")
    version = source_version()
    if version != manifest["version"]:
        raise SystemExit(
            f"版本号不一致: main.js={version} plugin.json={manifest['version']}"
        )
    changelogs = HERE / "changelogs.md"
    if changelogs.is_file() and f"## {version}" not in changelogs.read_text(encoding="utf-8"):
        raise SystemExit(f"changelogs.md 缺少 {version} 段落")
    return manifest


def build(quiet: bool = False) -> Path:
    icon = HERE / "icon.png"
    make_icon(icon, force=True)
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

    payload: list[tuple[str, bytes]] = [("plugin.json", json.dumps(manifest, ensure_ascii=False, indent=2).encode())]
    for name in ordered:
        payload.append((name, (HERE / name).read_bytes()))

    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, data in payload:
            info = zipfile.ZipInfo(name, ZIP_DATE)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, data)

    if not quiet:
        print(f"已生成: {output} ({output.stat().st_size} bytes, {len(payload)} files)")
        print(f"版本: {manifest['version']} · 图标: {icon.stat().st_size} bytes (512x512)")
    return output


def check() -> None:
    manifest = validate_manifest()
    icon = HERE / "icon.png"
    if not icon.is_file():
        raise SystemExit("缺少 icon.png，请运行 python build.py")
    data = icon.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise SystemExit("icon.png 不是 PNG")
    width, height = struct.unpack(">II", data[16:24])
    if (width, height) != (ICON_SIZE, ICON_SIZE):
        raise SystemExit(f"icon.png 尺寸应为 {ICON_SIZE}x{ICON_SIZE}，实际 {width}x{height}")
    print(f"检查通过: {manifest['name']} v{manifest['version']} · icon {width}x{height}")


def serve(port: int) -> None:
    output = build()
    handler = http.server.SimpleHTTPRequestHandler

    class QuietHandler(handler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(output.parent), **kwargs)

        def log_message(self, fmt, *args):
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    server = http.server.ThreadingHTTPServer(("0.0.0.0", port), QuietHandler)
    print(f"服务已启动: http://<电脑IP>:{port}/{ZIP_NAME}")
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
    parser.add_argument("--check", action="store_true", help="validate manifest, version and icon only")
    args = parser.parse_args()
    if args.check:
        check()
        return
    if args.serve is not None:
        if not 1 <= args.serve <= 65535:
            raise SystemExit("端口必须在 1-65535 之间")
        serve(args.serve)
        return
    build()


if __name__ == "__main__":
    main()
