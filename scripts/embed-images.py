#!/usr/bin/env python3
"""
embed-images.py — 把 HTML 中的相对路径图片内联成 data URI，使 HTML 自包含

用法：
  # 默认 dry-run，扫描 config.json 中所有启用的 scan_roots
  python3 scripts/embed-images.py

  # 处理指定文件 / 目录（dry-run）
  python3 scripts/embed-images.py /path/to/file.html /path/to/dir

  # 真正写盘（修改前会在同目录 _auto-save/ 自动生成时间戳快照）
  python3 scripts/embed-images.py --apply

  # 单文件 + 写盘
  python3 scripts/embed-images.py /path/to/x.html --apply

  # 调整单图最大允许内联体积（默认 5M；超过的跳过）
  python3 scripts/embed-images.py --apply --max-size 10M

处理对象（仅相对路径，绝对 URL / data URI 一律不动）：
  - <img src="..."> / <source src="...">
  - <img srcset="a 1x, b 2x"> / <source srcset="...">
  - <link rel="icon|shortcut icon|apple-touch-icon" href="...">
  - <style> 块内的 url(...)
  - 元素 style="..." 属性内的 url(...)

安全：
  - 仅识别 .png .jpg .jpeg .gif .webp .svg .ico .bmp .avif 等图片后缀
  - 修改前先在 {html_dir}/_auto-save/ 创建 "{stem}-pre-embed-{ts}.html" 快照
  - 同图去重：同一张图片在 HTML 里多次出现，只编码一次
"""

from __future__ import annotations
import argparse
import base64
import json
import mimetypes
import os
import re
import sys
import time
from pathlib import Path

# ─── 配置 ──────────────────────────────────────────────────────────────────
CONFIG_FILE = Path("~/.codebuddy/html-doc-center/config.json").expanduser()

IMAGE_EXTS = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico", ".bmp", ".avif",
}

# 标签属性匹配：<img src> <source src> <link href> 等
_HTML_ATTR_URL_RE = re.compile(
    r'''(<\s*(?:img|source|link)\b[^>]*?\s(?:src|href)\s*=\s*)(["\'])([^"\']*)\2''',
    re.IGNORECASE,
)
# srcset：<img srcset="..."> 或 <source srcset="...">
_HTML_SRCSET_RE = re.compile(
    r'''(<\s*(?:img|source)\b[^>]*?\ssrcset\s*=\s*)(["\'])([^"\']*)\2''',
    re.IGNORECASE,
)
# <style>...</style>
_STYLE_BLOCK_RE = re.compile(
    r'(<style\b[^>]*>)(.*?)(</style\s*>)',
    re.IGNORECASE | re.DOTALL,
)
# style="..."
_STYLE_ATTR_RE = re.compile(
    r'''(\sstyle\s*=\s*)(["\'])(.*?)\2''',
    re.IGNORECASE | re.DOTALL,
)
# CSS url(...)
_CSS_URL_RE = re.compile(
    r'''url\(\s*(["\']?)([^)"\']+)\1\s*\)''',
    re.IGNORECASE,
)

_SIZE_SUFFIX = {"k": 1024, "m": 1024**2, "g": 1024**3}


def _parse_size(s: str) -> int:
    """支持 '5M' / '500k' / '0' / 'unlimited' / 'none'；0 或 unlimited 表示不限制。"""
    s = s.strip().lower()
    if not s or s in ("0", "unlimited", "none", "inf", "-1"):
        return 0  # 0 = no limit
    if s[-1] in _SIZE_SUFFIX:
        return int(float(s[:-1]) * _SIZE_SUFFIX[s[-1]])
    return int(s)


def _is_absolute_or_special(url: str) -> bool:
    if not url:
        return True
    s = url.strip().lower()
    if not s:
        return True
    return s.startswith((
        "data:", "http://", "https://", "//", "javascript:", "mailto:",
        "tel:", "blob:", "about:", "#", "file://", "ftp://",
    )) or s.startswith("/")


def _detect_mime(path: Path) -> str:
    ext = path.suffix.lower()
    if ext == ".svg":
        return "image/svg+xml"
    if ext == ".jpg":
        return "image/jpeg"
    mime, _ = mimetypes.guess_type(str(path))
    return mime or "application/octet-stream"


def _load_scan_roots() -> list[Path]:
    if not CONFIG_FILE.exists():
        return []
    try:
        with open(CONFIG_FILE, encoding="utf-8") as f:
            cfg = json.load(f)
    except Exception as e:
        print(f"⚠️  读取配置失败 {CONFIG_FILE}: {e}", file=sys.stderr)
        return []
    out = []
    for r in cfg.get("scan_roots", []):
        if isinstance(r, dict):
            if not r.get("enabled", True):
                continue
            p = r.get("path", "")
        else:
            p = r
        if p:
            out.append(Path(p).expanduser())
    return out


def _iter_html_files(targets: list[Path]) -> list[Path]:
    """展开成 .html 文件列表，跳过 _auto-save/ 目录"""
    files = []
    for t in targets:
        if not t.exists():
            print(f"⚠️  跳过不存在的路径: {t}", file=sys.stderr)
            continue
        if t.is_file():
            if t.suffix.lower() in (".html", ".htm"):
                files.append(t.resolve())
            continue
        for root, dirs, fnames in os.walk(t):
            # 原地修剪：跳过自动快照与常见无关目录
            dirs[:] = [d for d in dirs if d not in (
                "_auto-save", "node_modules", ".git", "__pycache__",
                "venv", ".venv", "dist", "build",
            )]
            for fn in fnames:
                if fn.lower().endswith((".html", ".htm")):
                    files.append((Path(root) / fn).resolve())
    # 去重保持顺序
    seen = set()
    out = []
    for f in files:
        if f not in seen:
            seen.add(f)
            out.append(f)
    return out


# ─── 核心：单文件嵌入 ──────────────────────────────────────────────────────
class FileResult:
    def __init__(self, path: Path):
        self.path = path
        self.embedded = 0          # 成功内联的引用计数（去重前）
        self.unique_assets = 0     # 实际编码的不同图片数
        self.skipped_missing = 0   # 引用了但磁盘上找不到
        self.skipped_oversize = 0  # 超过 max-size
        self.skipped_nonimage = 0  # 不是图片后缀（CSS/JS/字体等）
        self.bytes_in = 0          # HTML 原始字节
        self.bytes_out = 0         # HTML 内联后字节
        self.changed = False
        self.error: str | None = None


def _embed_html(html: str, base_dir: Path, max_size: int, result: FileResult) -> str:
    """对单段 HTML 文本做嵌入式重写。"""
    # 缓存：同一图片只读一次、只编码一次
    cache: dict[Path, str | None] = {}

    def _to_data_uri(rel: str) -> str | None:
        if _is_absolute_or_special(rel):
            return None
        clean = rel.split("?", 1)[0].split("#", 1)[0].strip()
        if not clean:
            return None
        try:
            target = (base_dir / clean).resolve()
        except Exception:
            return None
        if target.suffix.lower() not in IMAGE_EXTS:
            result.skipped_nonimage += 1
            return None
        if target in cache:
            cached = cache[target]
            if cached is not None:
                result.embedded += 1
            return cached
        if not target.is_file():
            result.skipped_missing += 1
            cache[target] = None
            return None
        try:
            size = target.stat().st_size
            if max_size > 0 and size > max_size:
                result.skipped_oversize += 1
                cache[target] = None
                return None
            with open(target, "rb") as f:
                raw = f.read()
        except Exception:
            result.skipped_missing += 1
            cache[target] = None
            return None
        mime = _detect_mime(target)
        b64 = base64.b64encode(raw).decode("ascii")
        uri = f"data:{mime};base64,{b64}"
        cache[target] = uri
        result.unique_assets += 1
        result.embedded += 1
        return uri

    def _attr_repl(m):
        prefix, q, url = m.group(1), m.group(2), m.group(3)
        new = _to_data_uri(url)
        if not new:
            return m.group(0)
        return f"{prefix}{q}{new}{q}"

    def _srcset_repl(m):
        prefix, q, val = m.group(1), m.group(2), m.group(3)
        # data URI 内部含逗号，会让 split(',') 错位；只要 srcset 里已经有 data: 就整体跳过，
        # 保证脚本可重复运行（幂等）
        if 'data:' in val.lower():
            return m.group(0)
        # srcset 多源：以 "," 分隔，每段是 "URL  描述符"
        parts_out = []
        changed_any = False
        for part in val.split(","):
            tok = part.strip()
            if not tok:
                parts_out.append(part)
                continue
            bits = tok.split(None, 1)
            url = bits[0]
            descriptor = (" " + bits[1]) if len(bits) > 1 else ""
            new = _to_data_uri(url)
            if new:
                parts_out.append(new + descriptor)
                changed_any = True
            else:
                parts_out.append(tok)
        if not changed_any:
            return m.group(0)
        return f"{prefix}{q}{', '.join(parts_out)}{q}"

    def _css_repl(m):
        q, url = m.group(1), m.group(2)
        new = _to_data_uri(url)
        if not new:
            return m.group(0)
        return f"url({q}{new}{q})"

    def _style_block_repl(m):
        return m.group(1) + _CSS_URL_RE.sub(_css_repl, m.group(2)) + m.group(3)

    def _style_attr_repl(m):
        return m.group(1) + m.group(2) + _CSS_URL_RE.sub(_css_repl, m.group(3)) + m.group(2)

    html = _HTML_ATTR_URL_RE.sub(_attr_repl, html)
    html = _HTML_SRCSET_RE.sub(_srcset_repl, html)
    html = _STYLE_BLOCK_RE.sub(_style_block_repl, html)
    html = _STYLE_ATTR_RE.sub(_style_attr_repl, html)
    return html


def _process_file(path: Path, max_size: int, apply: bool) -> FileResult:
    res = FileResult(path)
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            original = f.read()
    except Exception as e:
        res.error = f"读取失败: {e}"
        return res
    res.bytes_in = len(original.encode("utf-8"))
    new_html = _embed_html(original, path.parent, max_size, res)
    res.bytes_out = len(new_html.encode("utf-8"))
    res.changed = (new_html != original) and (res.embedded > 0)

    if res.changed and apply:
        try:
            # 1) 先备份到 _auto-save/{stem}-pre-embed-{ts}.html，保持时光机可回滚
            auto_dir = path.parent / "_auto-save"
            auto_dir.mkdir(exist_ok=True)
            ts = time.strftime("%Y%m%d-%H%M%S")
            backup = auto_dir / f"{path.stem}-pre-embed-{ts}{path.suffix}"
            with open(backup, "w", encoding="utf-8") as f:
                f.write(original)
            # 2) 写入新内容
            with open(path, "w", encoding="utf-8") as f:
                f.write(new_html)
        except Exception as e:
            res.error = f"写入失败: {e}"
    return res


def _human(n: int) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024:
            return f"{n:.1f}{unit}" if unit != "B" else f"{n}{unit}"
        n /= 1024
    return f"{n:.1f}TB"


# ─── 主入口 ───────────────────────────────────────────────────────────────
def main() -> int:
    ap = argparse.ArgumentParser(
        description="把 HTML 中相对路径图片内联成 data URI（自包含）",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    ap.add_argument("paths", nargs="*", help="HTML 文件或目录；不传则使用 config.json 中启用的 scan_roots")
    ap.add_argument("--apply", action="store_true", help="真正写盘（默认仅 dry-run）")
    ap.add_argument("--max-size", default="0",
                    help="单图最大允许内联体积（默认 0/unlimited，即不限制；支持 K/M/G，例如 10M）")
    ap.add_argument("--quiet", action="store_true", help="只输出汇总")
    args = ap.parse_args()

    max_size = _parse_size(args.max_size)
    limit_label = "无限制" if max_size == 0 else _human(max_size)

    if args.paths:
        targets = [Path(p).expanduser() for p in args.paths]
    else:
        targets = _load_scan_roots()
        if not targets:
            print("❌ 未提供路径，且 config.json 里没有可用的 scan_roots", file=sys.stderr)
            return 2
        print(f"📂 使用 config.json 的 scan_roots（{len(targets)} 个）")

    files = _iter_html_files(targets)
    if not files:
        print("（未找到 HTML 文件）")
        return 0

    mode_tag = "APPLY (写盘)" if args.apply else "DRY-RUN (预览)"
    print(f"🚀 模式: {mode_tag}    单图上限: {limit_label}    HTML 总数: {len(files)}")
    print("─" * 78)

    total = FileResult(Path("__total__"))
    files_changed = 0

    for f in files:
        res = _process_file(f, max_size, args.apply)
        total.embedded += res.embedded
        total.unique_assets += res.unique_assets
        total.skipped_missing += res.skipped_missing
        total.skipped_oversize += res.skipped_oversize
        total.skipped_nonimage += res.skipped_nonimage
        total.bytes_in += res.bytes_in
        total.bytes_out += res.bytes_out
        if res.changed:
            files_changed += 1

        if res.error:
            print(f"❌ {f}\n   {res.error}")
            continue
        if not res.changed:
            if not args.quiet:
                # 只在非静默模式下显示无变更的文件
                pass
            continue

        delta = res.bytes_out - res.bytes_in
        sign = "+" if delta >= 0 else ""
        print(f"✅ {f}")
        print(f"   嵌入引用 {res.embedded} 处 / 不同图片 {res.unique_assets} 张  "
              f"体积: {_human(res.bytes_in)} → {_human(res.bytes_out)} ({sign}{_human(abs(delta))})")
        if res.skipped_missing:
            print(f"   ⚠️  跳过 {res.skipped_missing} 处：找不到文件")
        if res.skipped_oversize:
            print(f"   ⚠️  跳过 {res.skipped_oversize} 处：超过 {limit_label}")
        if res.skipped_nonimage:
            print(f"   ⚠️  跳过 {res.skipped_nonimage} 处：非图片后缀")

    print("─" * 78)
    delta = total.bytes_out - total.bytes_in
    sign = "+" if delta >= 0 else ""
    print(f"📊 汇总：{files_changed}/{len(files)} 个 HTML 改动  "
          f"嵌入 {total.embedded} 处引用 / {total.unique_assets} 张图片")
    print(f"   体积变化: {_human(total.bytes_in)} → {_human(total.bytes_out)}  "
          f"({sign}{_human(abs(delta))})")
    if total.skipped_missing or total.skipped_oversize or total.skipped_nonimage:
        print(f"   跳过：缺失 {total.skipped_missing} / 超大 {total.skipped_oversize} / 非图片 {total.skipped_nonimage}")
    if not args.apply and files_changed:
        print()
        print("💡 这是 dry-run，未修改任何文件。加 --apply 才会真正写盘（写盘前自动备份到 _auto-save/）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
