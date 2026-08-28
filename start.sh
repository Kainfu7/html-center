#!/bin/bash
# ============================================================
# DocCenter 一键启动脚本（Mac / Linux）
# 用法：在 WorkBuddy 终端执行  bash start.sh
# 首次运行会自动安装依赖，之后每次直接启动并打开浏览器
# ============================================================
set -e

cd "$(dirname "$0")"

echo "============================================"
echo "  HTML Document Center 一键启动"
echo "============================================"

# 1. 检查 python3
if ! command -v python3 &>/dev/null; then
    echo "❌ 未找到 python3，请先安装 Python 3："
    echo "   https://www.python.org/downloads/"
    exit 1
fi
echo "✅ Python: $(python3 --version)"

# 2. 检查并安装 aiohttp
if ! python3 -c "import aiohttp" 2>/dev/null; then
    echo "📦 首次运行，正在安装依赖 aiohttp ..."
    python3 -m pip install aiohttp --quiet 2>/dev/null \
        || pip3 install aiohttp --quiet 2>/dev/null \
        || python3 -m pip install aiohttp --user --quiet 2>/dev/null \
        || { echo "❌ 依赖安装失败，请手动执行: pip3 install aiohttp"; exit 1; }
    echo "✅ 依赖安装完成"
fi

# 3. 启动服务（DOC_CENTER_AUTO_OPEN=1 会在启动后自动打开浏览器）
echo "🚀 启动服务中，浏览器将自动打开 ..."
echo "   （关闭浏览器后，回到这里按 Ctrl+C 即可停止服务）"
echo "============================================"
DOC_CENTER_AUTO_OPEN=1 python3 server.py
