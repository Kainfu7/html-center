# -*- mode: python ; coding: utf-8 -*-
# ============================================================
# DocCenter.spec — PyInstaller 打包配置
# 支持 Mac (.app) 与 Windows (.exe)，跨平台共用一份 spec
# ============================================================
import sys
import platform
from PyInstaller.utils.hooks import collect_all

IS_MAC = platform.system() == "Darwin"
IS_WIN = platform.system() == "Windows"

# ── 收集 aiohttp 全套依赖（含 C 扩展与隐藏导入） ──
datas = []
binaries = []
hiddenimports = []

for pkg in [
    "aiohttp",
    "multidict",
    "yarl",
    "frozenlist",
    "aiosignal",
    "async_timeout",
    "charset_normalizer",
    "idna",
]:
    try:
        d, b, h = collect_all(pkg)
        datas += d
        binaries += b
        hiddenimports += h
    except Exception:
        pass

# ── 项目资源（相对 spec 所在目录） ──
datas += [
    ("web", "web"),
    ("saver-runtime.js", "."),
    ("CHANGELOG.md", "."),
]

a = Analysis(
    ["server.py"],
    pathex=[],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        "tkinter", "PyQt5", "PySide2", "matplotlib", "numpy", "pandas",
        "scipy", "PIL", "IPython", "notebook", "jupyter",
    ],
    win_no_prefer_redirects=False,
    win_private_assemblies=False,
    cipher=None,
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=None)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="DocCenter",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    # 无控制台窗口（双击直接开浏览器）
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.zipfiles,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name="DocCenter",
)

if IS_MAC:
    # Mac：包装成 .app，双击即启动 + 自动开浏览器
    app = BUNDLE(
        coll,
        name="DocCenter.app",
        icon="icon/DocCenter.icns",
        bundle_identifier="com.doccenter.app",
        info_plist={
            "CFBundleDisplayName": "HTML Document Center",
            "CFBundleShortVersionString": "1.18.0",
            "CFBundleVersion": "1.18.0",
            "CFBundleName": "DocCenter",
            "LSMinimumSystemVersion": "12.0",
            "NSHighResolutionCapable": True,
            "LSUIElement": False,
        },
    )
