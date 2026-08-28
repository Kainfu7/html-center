# 打包成独立桌面软件（Mac / Windows）

本工具支持用 PyInstaller 打包成**双击即用**的独立软件，无需对方安装 Python 环境。

> 说明：PyInstaller 不支持交叉编译——**Mac 版必须在 Mac 上打包，Windows 版必须在 Windows 上打包**。两平台共用同一份 `DocCenter.spec` 配置。

---

## 一、Mac 版（.app）

### 前置条件
- Python 3.9+（macOS 自带 `/usr/bin/python3` 即可）

### 打包步骤

```bash
cd html-doc-center

# 1. 安装依赖
pip3 install aiohttp pyinstaller

# 2. 打包
python3 -m PyInstaller --noconfirm --clean DocCenter.spec
```

### 产物
```
dist/DocCenter.app          # 双击即启动 + 自动打开浏览器
dist/DocCenter/             # 命令行的可执行版（含依赖）
```

### 分享给朋友
直接把 `dist/DocCenter.app` 压缩发送。对方双击即可用，无需装 Python。

---

## 二、Windows 版（.exe）

### 前置条件
- Windows 10/11
- Python 3.9+（安装时勾选 **Add Python to PATH**）

### 打包步骤（一键脚本）

1. 把整个 `html-doc-center` 文件夹复制到 Windows 电脑
2. 双击 `build-windows.bat`
3. 等待自动完成

等价的手动命令：

```bat
python -m pip install aiohttp pyinstaller
python -m PyInstaller --noconfirm --clean DocCenter.spec
```

### 产物
```
dist\DocCenter\DocCenter.exe   # 双击启动 + 自动打开浏览器
```

### 分享给朋友
把整个 `dist\DocCenter` 文件夹压缩发送（**不能只发 exe**，需连同同目录的依赖文件一起）。对方解压后双击 `DocCenter.exe` 即可。

---

## 三、打包原理说明

| 项目 | 说明 |
|---|---|
| 入口 | `server.py`（aiohttp 服务，端口 10170） |
| 资源 | `web/`（前端界面）、`saver-runtime.js`（编辑器运行时）、`CHANGELOG.md` |
| 配置 | 首次运行自动生成于 `~/.codebuddy/html-doc-center/config.json`（Mac）或 `%USERPROFILE%\.codebuddy\html-doc-center\config.json`（Windows） |
| 资源定位 | 打包后用 `sys._MEIPASS` 定位资源（已在 `server.py` 处理） |
| 自动开浏览器 | 打包版启动后 1.2 秒自动打开 `http://localhost:10170` |

### 关键技术点
- `server.py` 里 `_INSTALL_DIR` 已做 `sys.frozen` 判断，打包后资源正确指向 `_MEIPASS`
- `DocCenter.spec` 用 `collect_all` 收集 aiohttp 全套依赖（含 C 扩展 `multidict`/`yarl`/`frozenlist`）
- `console=False` 表示无控制台窗口，双击直接开浏览器

---

## 四、常见问题

**Q：Windows 上双击 exe 闪退？**
用命令行运行 `DocCenter.exe` 看报错，通常是 aiohttp 依赖没打全。删除 `build/` 后重跑 `--clean`。

**Q：端口冲突？**
默认端口 10170。如需修改，改 `~/.codebuddy/html-doc-center/config.json` 里的 `port` 字段（建议用 1024 以上的端口）。

**Q：想改默认扫描的目录？**
首次运行前编辑配置文件，或运行后在界面里改。默认扫描 `~/Desktop`、`~/Downloads` 等。

**Q：杀毒软件误报？**
PyInstaller 打包的 exe 偶尔被误报，添加信任即可。
