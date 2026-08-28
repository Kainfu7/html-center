@echo off
chcp 65001 >nul
REM ============================================================
REM build-windows.bat — Windows 一键打包 DocCenter.exe
REM 用法：双击运行，或在项目目录下执行 build-windows.bat
REM 前置：已安装 Python 3.9+（勾选 Add to PATH）
REM 输出：dist\DocCenter\DocCenter.exe
REM ============================================================

echo ============================================================
echo   HTML Document Center - Windows 打包脚本
echo ============================================================

REM 1. 检查 Python
where python >nul 2>nul
if errorlevel 1 (
    echo [错误] 未找到 Python，请先安装 Python 3.9+
    echo        下载: https://www.python.org/downloads/
    echo        安装时务必勾选 "Add Python to PATH"
    pause
    exit /b 1
)
python --version

REM 2. 安装依赖
echo.
echo [1/3] 安装依赖 (aiohttp + pyinstaller) ...
python -m pip install --upgrade pip >nul 2>nul
python -m pip install aiohttp pyinstaller
if errorlevel 1 (
    echo [错误] 依赖安装失败
    pause
    exit /b 1
)

REM 3. 打包
echo.
echo [2/3] 打包 DocCenter.exe ...
python -m PyInstaller --noconfirm --clean DocCenter.spec
if errorlevel 1 (
    echo [错误] 打包失败，请查看上方错误信息
    pause
    exit /b 1
)

echo.
echo [3/3] 打包完成！
echo.
echo   产物位置: dist\DocCenter\DocCenter.exe
echo   双击 DocCenter.exe 即可启动（自动打开浏览器）
echo.
echo   如需分享给朋友，把整个 dist\DocCenter 文件夹压缩发送即可
echo   （对方无需安装 Python）
echo.
pause
