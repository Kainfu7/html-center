/**
 * saver-runtime.js · HTML Document Center 运行时注入
 * =====================================================
 * 职责：
 *  1. 嗅探 HTML 是否已有编辑/批注能力（避免双工具栏）
 *  2. 若无则动态注入最小编辑工具栏（contenteditable + 划词批注）
 *  3. 监听编辑事件 → debounce 2s 触发 /api/snapshot
 *  4. 与父窗口（app.js）通过 postMessage 通信：dirty 状态、保存请求
 *
 * 注入入口：server.py 在返回 HTML 前于 </body> 前插入 <script src="/saver-runtime.js">
 * 上下文：window.__DOC_CENTER__ = { filePath, serverOrigin, inIframe }
 */

(function () {
  "use strict";

  const CTX = window.__DOC_CENTER__ || {};
  if (!CTX.filePath) {
    console.warn("[saver] 缺少 __DOC_CENTER__ 上下文，不启用");
    return;
  }
  if (window.__SAVER_RUNTIME_LOADED__) return;
  window.__SAVER_RUNTIME_LOADED__ = true;

  const SERVER = CTX.serverOrigin || "http://localhost:9901";
  const FILE_PATH = CTX.filePath;
  const IN_IFRAME = !!CTX.inIframe;
  const MODE = CTX.mode || "html";  // v1.3: "html" | "md"
  // v1.17.6: 全局 Escape 关闭最上层弹窗
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const ids = ["__dc_color_palette","__dc_more_menu","__dc_block_popover","__dc_shape_popover","__dc_anno_popover","__dc_img_popover","__dc_pos_popover","__dc_rhythm_modal"];
    for (const id of ids) { const el = document.getElementById(id); if (el) { el.remove(); break; } }
  }, true);

  // ───────────────────────────────────────────────────────────────────────────
  // 通信：与父窗口（app.js）
  // ───────────────────────────────────────────────────────────────────────────
  function notifyParent(type, payload) {
    if (!IN_IFRAME) return;
    try {
      window.parent.postMessage(
        { source: "doc-center-saver", type, payload: payload || {} },
        "*"
      );
    } catch (e) {
      console.warn("[saver] postMessage 失败", e);
    }
  }

  // 父窗口发来的指令（如「立即保存并返回 HTML」）
  window.addEventListener("message", function (e) {
    const msg = e.data || {};
    if (msg.source !== "doc-center-app") return;
    if (msg.type === "request_html") {
      notifyParent("html_content", { html: serializeContent(), dirty: isDirty });
    } else if (msg.type === "mark_clean") {
      markClean();
    } else if (msg.type === "force_snapshot") {
      doSnapshot(true);
    }
  });

  // ───────────────────────────────────────────────────────────────────────────
  // 嗅探已有能力
  // ───────────────────────────────────────────────────────────────────────────
  function detectExistingEditor() {
    // 判定 1：明确自带的 review/editor 工具栏
    if (document.querySelector(".review-toolbar") ||
        document.querySelector("[data-editor]")) return true;
    // 判定 2：通用的 .toolbar 容器 + 「批注」/「编辑」文字（如 OPPO v2 报告）
    const tbs = document.querySelectorAll(".toolbar, .editor-toolbar, .edit-bar");
    for (const tb of tbs) {
      const txt = (tb.textContent || "").replace(/\s+/g, "");
      if (txt.includes("批注") || txt.includes("编辑") || txt.includes("保存审阅版")) return true;
    }
    // v1.9.3 修复：判定 3 不再单独靠 contenteditable
    //   - 之前逻辑会误杀"DocCenter 自己写回的 contenteditable"（A 类污染）
    //   - 新逻辑：只有当页面同时存在「contenteditable + 明确的编辑工具 UI」才认为自带编辑器
    //   - 单独的 body contenteditable 不算——那多半是 DocCenter 历史遗留
    return false;
  }

  const HAS_EXISTING_EDITOR = detectExistingEditor();

  // ───────────────────────────────────────────────────────────────────────────
  // 注入最小编辑工具栏（若原 HTML 无）
  // ───────────────────────────────────────────────────────────────────────────
  function injectMinimalToolbar() {
    if (HAS_EXISTING_EDITOR) return;

    // 使 body 可编辑
    if (document.body) {
      document.body.setAttribute("contenteditable", "true");
      document.body.style.outline = "none";
    }

    const bar = document.createElement("div");
    bar.id = "__dc_toolbar";
    bar.innerHTML = `
      <style>
        #__dc_toolbar {
          position: fixed; top: 0; left: 0; right: 0;
          z-index: 2147483600;
          display: flex; align-items: center; gap: 6px;
          height: 38px; padding: 0 12px;
          background: linear-gradient(180deg, #1A1D23 0%, #2D3139 100%);
          color: #fff; font: 12px/1 -apple-system,"PingFang SC",sans-serif;
          border-bottom: 1px solid rgba(201,169,97,0.25);
          box-shadow: 0 2px 8px rgba(0,0,0,0.15);
        }
        #__dc_toolbar .dc-title { color:#C9A961; font-weight:600; letter-spacing:.3px; }
        #__dc_toolbar button {
          background: transparent; color: #E5E7EB;
          border: 1px solid rgba(255,255,255,0.14);
          border-radius: 4px; height: 26px; padding: 0 10px;
          cursor: pointer; font-size: 12px; transition: all .15s;
        }
        #__dc_toolbar button:hover { background: rgba(201,169,97,0.15); color:#C9A961; border-color:#C9A961; }
        #__dc_toolbar .sep { width:1px; height:18px; background: rgba(255,255,255,0.14); margin: 0 4px; }
        #__dc_toolbar .dc-status { margin-left:auto; color:#9CA3AF; font-size:11px; }
        #__dc_toolbar .dc-dot { display:inline-block; width:8px; height:8px; border-radius:50%; margin-right:6px; background:#10B981; transition:background .3s; }
        #__dc_toolbar .dc-dot.dirty { background:#F59E0B; animation: dc-pulse 1.2s infinite; }
        @keyframes dc-pulse { 0%,100%{opacity:1} 50%{opacity:.4} }
        /* v1.8.0: 字号下拉 */
        #__dc_toolbar select#__dc_fontsize {
          height: 26px; padding: 0 6px;
          background: transparent; color:#E5E7EB;
          border: 1px solid rgba(255,255,255,0.14); border-radius: 4px;
          font-size: 12px; cursor: pointer;
        }
        #__dc_toolbar select#__dc_fontsize:hover { border-color:#C9A961; color:#C9A961; }
        #__dc_toolbar select#__dc_fontsize option { background:#1A1D23; color:#E5E7EB; }
        /* v1.8.0: 字色按钮 */
        #__dc_toolbar #__dc_color_btn {
          position: relative; padding: 0 8px 6px; min-width: 28px;
        }
        #__dc_toolbar #__dc_color_btn b { font-size: 13px; }
        #__dc_toolbar #__dc_color_btn .__dc_color_bar {
          position: absolute; left: 6px; right: 6px; bottom: 3px;
          height: 3px; border-radius: 2px;
        }
        body { padding-top: 46px !important; }
      </style>
      <span class="dc-title">📝 DocCenter</span>
      <span class="sep"></span>
      <button data-cmd="bold"><b>B</b></button>
      <button data-cmd="italic"><i>I</i></button>
      <button data-cmd="underline"><u>U</u></button>
      <span class="sep"></span>
      <!-- v1.8.0 新增：字号下拉 -->
      <select id="__dc_fontsize" title="字号（对选中文字生效）">
        <option value="">字号</option>
        <option value="12">12 · 小</option>
        <option value="14">14</option>
        <option value="16">16 · 正文</option>
        <option value="18">18</option>
        <option value="24">24 · 标题</option>
        <option value="32">32</option>
        <option value="48">48 · 巨标</option>
      </select>
      <!-- v1.8.0 新增：字色（预设色板 + 取色器） -->
      <div class="__dc_color_wrap" id="__dc_color_wrap" title="字色">
        <button id="__dc_color_btn" style="color:#DC2626;"><b>A</b><span class="__dc_color_bar" style="background:#DC2626;"></span></button>
      </div>
      <button data-cmd="hiliteColor" data-val="#FDE68A" title="黄色高亮">🟡</button>
      <span class="sep"></span>
      <!-- v1.11.1 新增：对齐 4 按钮 -->
      <button data-cmd="justifyLeft" title="左对齐">⬅</button>
      <button data-cmd="justifyCenter" title="居中">⬆</button>
      <button data-cmd="justifyRight" title="右对齐">➡</button>
      <button data-cmd="justifyFull" title="两端对齐">☰</button>
      <span class="sep"></span>
      <!-- v1.11.1 新增：链接 -->
      <button id="__dc_link" title="插入/编辑链接（选中文字后点击）">🔗</button>
      <!-- v1.11.5: 更多排版（行高/字间距/代码块/引用块） -->
      <button id="__dc_more" title="更多排版（行高/字间距/代码/引用）">⋯</button>
      <span class="sep"></span>
      <button data-cmd="undo" title="撤销 ⌘Z">↶</button>
      <button data-cmd="redo" title="重做 ⇧⌘Z">↷</button>
      <span class="sep"></span>
      <button id="__dc_spacing" title="块间距调整（⌥ + 点击目标块）">📐 间距</button>
      <button id="__dc_annotate">💬 批注</button>
      <span class="dc-status"><span class="dc-dot" id="__dc_dot"></span><span id="__dc_status_text">已保存</span></span>
    `;
    document.body.insertBefore(bar, document.body.firstChild);

    // ─── v1.8.0: 字号下拉事件 ─────────────────────────────────────────────────
    // v1.8.1 修复：选区会在 select 打开时丢失 → mousedown 时保存 range，change 时恢复
    const sel = bar.querySelector("#__dc_fontsize");
    if (sel) {
      sel.addEventListener("mousedown", (e) => {
        e.stopPropagation();
        saveSelection();
      });
      sel.addEventListener("change", (e) => {
        const px = e.target.value;
        if (px) {
          restoreSelection();
          applyInlineStyleToSelection({ "font-size": px + "px" });
          markDirty();
        }
        e.target.value = ""; // 复位
      });
    }

    // ─── v1.8.0: 字色色板弹出 ────────────────────────────────────────────────
    // v1.8.1 修复：mousedown preventDefault 保留选区
    const colorBtn = bar.querySelector("#__dc_color_btn");
    if (colorBtn) {
      let currentColor = "#DC2626";
      // 关键：mousedown preventDefault 防止按钮夺取焦点导致选区丢失
      colorBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        saveSelection();
      });
      colorBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const existing = document.getElementById("__dc_color_palette");
        if (existing) { existing.remove(); return; }
        showColorPalette(colorBtn, (color) => {
          currentColor = color;
          colorBtn.style.color = color;
          const barEl = colorBtn.querySelector(".__dc_color_bar");
          if (barEl) barEl.style.background = color;
          restoreSelection();
          applyInlineStyleToSelection({ color: color });
          markDirty();
        });
      });
    }

    // ─── 普通按钮也需 mousedown preventDefault（B/I/U/高亮/Undo/Redo/对齐/链接） ───
    bar.querySelectorAll("button").forEach(b => {
      if (b.id === "__dc_color_btn" || b.id === "__dc_annotate" || b.id === "__dc_spacing") return;
      b.addEventListener("mousedown", (e) => e.preventDefault());
    });

    bar.addEventListener("click", function (e) {
      const btn = e.target.closest("button");
      if (!btn) return;
      if (btn.id === "__dc_annotate") { startAnnotation(); return; }
      if (btn.id === "__dc_spacing") {
        try { BlockSpacingEditor.enterBlockModeHint(); } catch (_) {}
        return;
      }
      if (btn.id === "__dc_color_btn") return; // 已单独处理
      // v1.11.1: 链接按钮单独处理
      if (btn.id === "__dc_link") {
        handleLinkButton();
        return;
      }
      // v1.11.5: 更多排版菜单（行高/字间距/代码/引用）
      if (btn.id === "__dc_more") {
        handleMoreMenu(btn);
        return;
      }
      const cmd = btn.getAttribute("data-cmd");
      const val = btn.getAttribute("data-val") || null;
      if (cmd) {
        // v1.17.5: 先恢复选区，防止点击按钮时选区已丢失导致 execCommand 无效
        restoreSelection();
        // v1.11.1: 对齐命令需要 styleWithCSS = false（让浏览器用 align 属性）
        if (cmd.indexOf("justify") === 0) {
          try { document.execCommand("styleWithCSS", false, true); } catch (_) {}
        }
        try { document.execCommand(cmd, false, val); } catch (_) {}
        markDirty();
      }
    });
  }

  // v1.11.1: 链接按钮处理
  function handleLinkButton() {
    const sel = window.getSelection();
    let selectedText = "";
    let existingLink = null;

    // 检查当前选区或光标所在位置是否已有 a 标签
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      selectedText = sel.toString();
      let node = range.commonAncestorContainer;
      if (node.nodeType === 3) node = node.parentElement;
      existingLink = node.closest && node.closest("a");
    }

    if (existingLink) {
      // 编辑现有链接
      const newUrl = window.prompt("编辑链接（清空则取消链接）：", existingLink.href);
      if (newUrl === null) return;  // 用户取消
      if (newUrl.trim() === "") {
        // 取消链接
        try { document.execCommand("unlink", false, null); } catch (_) {}
        markDirty();
        return;
      }
      existingLink.href = normalizeUrl(newUrl.trim());
      markDirty();
      return;
    }

    if (!selectedText) {
      alert("请先选中要加链接的文字");
      return;
    }

    const url = window.prompt("输入链接 URL：", "https://");
    if (!url || !url.trim()) return;
    const finalUrl = normalizeUrl(url.trim());
    try { document.execCommand("createLink", false, finalUrl); } catch (_) {}
    markDirty();
  }

  function normalizeUrl(u) {
    if (!u) return u;
    // 已带协议或锚点/相对路径就不动
    if (/^(https?:|mailto:|tel:|ftp:|#|\/)/i.test(u)) return u;
    return "https://" + u;
  }

  // v1.11.5: 更多排版菜单（行高/字间距/代码块/引用块）
  function handleMoreMenu(anchor) {
    const existing = document.getElementById("__dc_more_menu");
    if (existing) { existing.remove(); return; }
    const rect = anchor.getBoundingClientRect();
    const menu = document.createElement("div");
    menu.id = "__dc_more_menu";
    menu.style.cssText = `
      position: fixed; z-index: 2147483640;
      top: -9999px; left: -9999px;
      width: 240px; background: #1A1D23;
      max-height: 70vh;
      overflow-y: auto;
      border: 1px solid rgba(201,169,97,0.3);
      border-radius: 10px;
      box-shadow: 0 12px 32px rgba(0,0,0,0.45);
      padding: 8px;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
      animation: __dc_popIn .15s ease-out;
      visibility: hidden;
    `;
    menu.innerHTML = `
      <div style="padding: 6px 8px 4px; color:#9CA3AF; font-size:10.5px; letter-spacing:0.4px; text-transform:uppercase; font-weight:600;">行高（line-height）</div>
      <div class="__dc_more_row" style="display:flex; gap:4px; margin-bottom:8px; padding:0 6px;">
        <button data-mm="lh" data-val="1" class="__dc_mmbtn">紧凑 1.0</button>
        <button data-mm="lh" data-val="1.5" class="__dc_mmbtn">舒适 1.5</button>
        <button data-mm="lh" data-val="1.8" class="__dc_mmbtn">宽松 1.8</button>
        <button data-mm="lh" data-val="" class="__dc_mmbtn" title="清除">✕</button>
      </div>
      <div style="padding: 6px 8px 4px; color:#9CA3AF; font-size:10.5px; letter-spacing:0.4px; text-transform:uppercase; font-weight:600;">字间距（letter-spacing）</div>
      <div class="__dc_more_row" style="display:flex; gap:4px; margin-bottom:8px; padding:0 6px;">
        <button data-mm="ls" data-val="-0.5px" class="__dc_mmbtn">紧凑</button>
        <button data-mm="ls" data-val="0" class="__dc_mmbtn">默认</button>
        <button data-mm="ls" data-val="1px" class="__dc_mmbtn">宽松</button>
        <button data-mm="ls" data-val="" class="__dc_mmbtn">✕</button>
      </div>
      <div style="padding: 6px 8px 4px; color:#9CA3AF; font-size:10.5px; letter-spacing:0.4px; text-transform:uppercase; font-weight:600;">块格式</div>
      <div class="__dc_more_row" style="display:flex; gap:4px; padding:0 6px;">
        <button data-mm="block" data-val="pre" class="__dc_mmbtn" style="flex:1;">⌨ 代码块</button>
        <button data-mm="block" data-val="blockquote" class="__dc_mmbtn" style="flex:1;">❝ 引用</button>
        <button data-mm="block" data-val="p" class="__dc_mmbtn" style="flex:1;">¶ 普通</button>
      </div>
      <style>
        #__dc_more_menu .__dc_mmbtn {
          flex: 1; padding: 6px 8px;
          background: rgba(255,255,255,0.06);
          color: #E5E7EB;
          border: 1px solid rgba(255,255,255,0.12);
          border-radius: 5px;
          font-size: 11.5px;
          cursor: pointer;
          transition: all 0.1s;
          white-space: nowrap;
          font-family: inherit;
        }
        #__dc_more_menu .__dc_mmbtn:hover {
          background: rgba(201,169,97,0.18);
          color: #C9A961;
          border-color: #C9A961;
        }
      </style>
    `;
    // mousedown preventDefault 保留选区
    menu.querySelectorAll(".__dc_mmbtn").forEach(b => {
      b.addEventListener("mousedown", (e) => e.preventDefault());
    });
    // v1.17.6: 同步读实际尺寸，一次算准
    menu.style.visibility = "hidden";
    menu.style.left = "0px";
    menu.style.top = "0px";
    document.body.appendChild(menu);
    const mr = menu.getBoundingClientRect();
    const mw = mr.width, mh = mr.height;
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    let mx = rect.left + rect.width / 2 - mw / 2;
    let my = rect.bottom + 6;
    if (mx < 8) mx = 8;
    if (mx + mw > vw - 8) mx = Math.max(8, vw - mw - 8);
    if (my + mh > vh - 8) my = Math.max(8, rect.top - mh - 6);
    menu.style.left = mx + "px";
    menu.style.top = my + "px";
    menu.style.visibility = "visible";

    menu.addEventListener("click", (e) => {
      const btn = e.target.closest(".__dc_mmbtn");
      if (!btn) return;
      e.stopPropagation();
      const kind = btn.dataset.mm;
      const val = btn.dataset.val;
      restoreSelection();
      if (kind === "lh") {
        if (val) applyInlineStyleToSelection({ "line-height": val });
        else clearInlineStyleOnSelection("line-height");
      } else if (kind === "ls") {
        if (val) applyInlineStyleToSelection({ "letter-spacing": val });
        else clearInlineStyleOnSelection("letter-spacing");
      } else if (kind === "block") {
        applyBlockFormat(val);
      }
      try { markDirty && markDirty(); } catch (_) {}
      menu.remove();
    });

    // 点外部关闭
    setTimeout(() => {
      const off = (e) => {
        if (!menu.contains(e.target) && e.target !== anchor) {
          menu.remove();
          document.removeEventListener("click", off, true);
        }
      };
      document.addEventListener("click", off, true);
    }, 0);
  }

  // v1.11.5: 把当前选区的所在块转为指定标签（pre / blockquote / p）
  function applyBlockFormat(tagName) {
    if (!tagName) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    let node = range.commonAncestorContainer;
    if (node.nodeType === 3) node = node.parentElement;
    if (!node) return;
    // 找到最近的块级元素
    const BLOCK_TAGS = new Set(["P", "DIV", "PRE", "BLOCKQUOTE", "H1", "H2", "H3", "H4", "H5", "H6", "LI", "TD", "TH"]);
    let blockEl = node;
    while (blockEl && blockEl !== document.body && !BLOCK_TAGS.has(blockEl.tagName)) {
      blockEl = blockEl.parentElement;
    }
    if (!blockEl || blockEl === document.body) {
      // 兜底：用 execCommand formatBlock
      try { document.execCommand("formatBlock", false, tagName); } catch (_) {}
      return;
    }
    // 用 formatBlock 更稳健（支持 pre / blockquote / p）
    try { document.execCommand("formatBlock", false, tagName); } catch (_) {}
  }

  // ───────────────────────────────────────────────────────────────────────────
  // v1.8.1: 选区保存/恢复——解决"点工具栏按钮时选区丢失"
  // v1.8.2: selectionchange 持续追踪 + 应用样式后回写，解决"第二次字号不生效"
  // ───────────────────────────────────────────────────────────────────────────
  let _savedRange = null;
  let _selectionTrackerInstalled = false;

  /** v1.8.2: 持续追踪用户选区——任何非空选区都及时记下，避免 mousedown 时机过晚 */
  function installSelectionTracker() {
    if (_selectionTrackerInstalled) return;
    _selectionTrackerInstalled = true;
    document.addEventListener("selectionchange", () => {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      // 忽略工具栏内部选区（避免焦点切入下拉时把选区"吞掉"）
      const r = sel.getRangeAt(0);
      const container = r.commonAncestorContainer;
      const el = container.nodeType === 1 ? container : container.parentElement;
      if (el && el.closest && el.closest("#__dc_toolbar, #__dc_color_palette")) return;
      if (!sel.isCollapsed) {
        _savedRange = r.cloneRange();
      }
    });
  }

  function saveSelection() {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
      _savedRange = sel.getRangeAt(0).cloneRange();
    }
  }

  function restoreSelection() {
    if (!_savedRange) return false;
    const sel = window.getSelection();
    sel.removeAllRanges();
    try {
      sel.addRange(_savedRange);
    } catch (_) {
      // range 的 DOM 节点已被销毁 → 清掉，等下一次 selectionchange 再建立
      _savedRange = null;
      return false;
    }
    return true;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // v1.8.0: 文字属性应用（选区 → 包 span 或 execCommand）
  // ───────────────────────────────────────────────────────────────────────────
  /**
   * 对当前选区应用 inline style（字号、字色等）。
   * - 空选区：直接忽略
   * - 跨多元素选区：用 Range.surroundContents 或 execCommand 回退
   */
  function applyInlineStyleToSelection(styleDict) {
    let sel = window.getSelection();
    // v1.14.x: 入口兜底——划词后选区偶发丢失（点工具栏/浮条夺焦），先尝试用 _savedRange 恢复
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      if (restoreSelection()) {
        sel = window.getSelection();
      }
    }
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      try { toast && toast("请先划选文字，再调整字号 / 颜色"); } catch (_) {}
      return false;
    }
    const range = sel.getRangeAt(0);
    const props = Object.keys(styleDict);
    // v1.14.x: 以 important 优先级写入 inline 样式。
    //   根因——很多页面（尤其 AI 生成的报告 HTML）样式表里对 font-size/color 用了
    //   `!important` 或高优先级选择器/@media 规则，普通 inline 样式会被它们压住，
    //   表现为"调了字号/字色没反应"。inline + important 是富文本编辑器对抗页面 CSS
    //   的标准做法：用户手动设置的字号/字色应当稳定生效。stripInner 仍会清掉新 wrapper
    //   内部的同名样式（含 important），clearInlineStyleOnSelection 的 removeProperty
    //   也能正常移除带 important 的属性，反复调整 / 清除均不受影响。
    const setImp = (st, k, v) => st.setProperty(k, v, "important");
    const mkSpan = () => {
      const s = document.createElement("span");
      for (const [k, v] of Object.entries(styleDict)) setImp(s.style, k, v);
      return s;
    };
    // v1.14.x: 清掉新包裹层「内部」已有的同名 inline 样式，避免内层覆盖外层（"调了没反应"主因）。
    //          作用域严格限定在新建的 wrapper 内 → 不会误伤选区外文字。
    const stripInner = (rootEl) => {
      if (!rootEl || !rootEl.querySelectorAll) return;
      rootEl.querySelectorAll("[style]").forEach(el => {
        if (el === rootEl) return;
        props.forEach(p => el.style.removeProperty(p));
        if (!el.getAttribute("style") || el.getAttribute("style").trim() === "") {
          el.removeAttribute("style");
        }
      });
    };
    // v1.8.2: 成功应用后，把新 range 回写到 _savedRange，保证下次点击字号/字色仍能 restore
    const syncSavedRange = () => {
      const s = window.getSelection();
      if (s && s.rangeCount > 0 && !s.isCollapsed) {
        _savedRange = s.getRangeAt(0).cloneRange();
      }
    };
    // 路径①：surroundContents 快路径（单一文本节点 / 简单选区）
    try {
      const span = mkSpan();
      range.surroundContents(span);
      stripInner(span);
      sel.removeAllRanges();
      const nr = document.createRange();
      nr.selectNodeContents(span);
      sel.addRange(nr);
      syncSavedRange();
      return true;
    } catch (_) {
      // 路径②：跨元素选区——逐文本节点包裹，保留块级结构（避免被压成一行）
      try {
        const spans = wrapSelectedTextNodes(range, styleDict);
        if (spans && spans.length) {
          spans.forEach(stripInner);
          sel.removeAllRanges();
          const nr = document.createRange();
          nr.setStartBefore(spans[0]);
          nr.setEndAfter(spans[spans.length - 1]);
          sel.addRange(nr);
          syncSavedRange();
          return true;
        }
      } catch (e1) { /* 落到下一兜底 */ }
      // 路径③：提取内容整体重包（最后的结构兜底）
      try {
        const span = mkSpan();
        const frag = range.extractContents();
        span.appendChild(frag);
        range.insertNode(span);
        stripInner(span);
        sel.removeAllRanges();
        const newRange = document.createRange();
        newRange.selectNodeContents(span);
        sel.addRange(newRange);
        syncSavedRange();
        return true;
      } catch (e2) {
        // 路径④：execCommand foreColor（只支持字色）
        if (styleDict.color) {
          try {
            document.execCommand("foreColor", false, styleDict.color);
            syncSavedRange();
            return true;
          } catch (_) {}
        }
        return false;
      }
    }
    // v1.17.4: 强制保持选区——确保 _savedRange 是最新的，让下次调整时 restoreSelection() 能成功
    try {
      const s = window.getSelection();
      if (s && s.rangeCount > 0 && !s.isCollapsed) {
        _savedRange = s.getRangeAt(0).cloneRange();
      }
    } catch (_) {}
  }

  // v1.14.x: 跨元素选区兜底——把选区覆盖的每个文本节点单独套上带 style 的 span。
  //   相比 extractContents 整体重包，逐节点包裹能保留原有块级 / 行内结构，
  //   不会把跨多个段落的选区压成一行。返回新建的 span 列表（按文档顺序）。
  function wrapSelectedTextNodes(range, styleDict) {
    let rootEl = range.commonAncestorContainer;
    if (rootEl.nodeType !== 1) rootEl = rootEl.parentElement;
    if (!rootEl) return [];

    const firstTextIn = (node) => {
      if (!node) return null;
      if (node.nodeType === 3) return node;
      const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, null);
      return w.nextNode();
    };
    const lastTextIn = (node) => {
      if (!node) return null;
      if (node.nodeType === 3) return node;
      const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, null);
      let last = null, x;
      while ((x = w.nextNode())) last = x;
      return last;
    };

    const sC = range.startContainer, sO = range.startOffset;
    const eC = range.endContainer, eO = range.endOffset;

    // 把选区起止规整到具体文本节点
    let startText, sOff, endText, eOff;
    if (sC.nodeType === 3) { startText = sC; sOff = sO; }
    else { startText = firstTextIn(sC.childNodes[sO]) || firstTextIn(sC); sOff = 0; }
    if (eC.nodeType === 3) { endText = eC; eOff = eO; }
    else {
      const before = (sC === eC) ? null : eC.childNodes[eO - 1];
      endText = lastTextIn(before) || lastTextIn(eC);
      eOff = endText ? endText.length : 0;
    }
    if (!startText || !endText) return [];

    // 按边界切分文本节点（先切尾，避免影响首节点 offset）
    if (endText.nodeType === 3 && eOff > 0 && eOff < endText.length) {
      endText.splitText(eOff); // endText 保留 [0,eOff) = 选中尾段
    }
    if (startText.nodeType === 3 && sOff > 0 && sOff < startText.length) {
      const after = startText.splitText(sOff);
      if (startText === endText) endText = after; // 首尾同节点
      startText = after; // 选区从切分后的后半段开始
    }

    // 顺序收集 [startText .. endText] 之间的所有文本节点
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, null);
    const nodes = [];
    let started = false, cur;
    while ((cur = walker.nextNode())) {
      if (cur === startText) started = true;
      if (started) {
        if (cur.nodeValue && cur.nodeValue.length > 0) nodes.push(cur);
        if (cur === endText) break;
      }
    }
    if (!nodes.length) return [];

    // 逐节点包裹
    const entries = Object.entries(styleDict);
    const spans = [];
    nodes.forEach(tn => {
      if (!tn.parentNode) return;
      const sp = document.createElement("span");
      // v1.14.x: 同 mkSpan，以 important 优先级写入，压过页面样式表的 !important / 高优先级规则
      for (const [k, v] of entries) sp.style.setProperty(k, v, "important");
      tn.parentNode.insertBefore(sp, tn);
      sp.appendChild(tn);
      spans.push(sp);
    });
    return spans;
  }

  // v1.11.9: 清除选区内某属性的 inline style
  function clearInlineStyleOnSelection(propName) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return false;
    const range = sel.getRangeAt(0);
    // 找到所有覆盖范围内带该 propName style 的元素
    const ancestor = range.commonAncestorContainer;
    const root = ancestor.nodeType === 3 ? ancestor.parentElement : ancestor;
    if (!root) return false;
    // 收集候选：祖先链 + 范围内子孙元素
    const candidates = new Set();
    let cur = root;
    while (cur && cur !== document.body) {
      if (cur.nodeType === 1 && cur.style && cur.style.getPropertyValue(propName)) {
        candidates.add(cur);
      }
      cur = cur.parentElement;
    }
    if (root.querySelectorAll) {
      root.querySelectorAll("[style]").forEach(el => {
        if (el.style.getPropertyValue(propName)) candidates.add(el);
      });
    }
    candidates.forEach(el => {
      el.style.removeProperty(propName);
      // 如果 style 完全空了，移除 style 属性
      if (!el.getAttribute("style") || el.getAttribute("style").trim() === "") {
        el.removeAttribute("style");
      }
    });
    return candidates.size > 0;
  }

  /** v1.8.0: 弹出字色色板 */
  // v1.11.1: 完整调色板 + 最近使用 + 吸管
  const _RECENT_COLORS_KEY = "doc_center_recent_colors_v1";
  const _RECENT_COLORS_MAX = 6;

  function getRecentColors() {
    try {
      const raw = localStorage.getItem(_RECENT_COLORS_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter(x => typeof x === "string" && /^#[0-9A-Fa-f]{3,8}$/.test(x)) : [];
    } catch (_) { return []; }
  }
  function pushRecentColor(c) {
    if (!c) return;
    let list = getRecentColors().filter(x => x.toLowerCase() !== c.toLowerCase());
    list.unshift(c);
    if (list.length > _RECENT_COLORS_MAX) list = list.slice(0, _RECENT_COLORS_MAX);
    try { localStorage.setItem(_RECENT_COLORS_KEY, JSON.stringify(list)); } catch (_) {}
  }

  function showColorPalette(anchor, onPick) {
    // v1.11.1: 14 色预设（覆盖深底/浅底/品牌色），按行分组
    // 第一行：基础 8 色（黑白灰系 + 主色）
    // 第二行：彩色 6 色
    const PRESETS_ROW1 = [
      "#FFFFFF", "#E5E7EB", "#9CA3AF", "#4B5563",
      "#1A1D23", "#000000", "#C9A961", "#FDE68A",
    ];
    const PRESETS_ROW2 = [
      "#DC2626", "#EA580C", "#10B981", "#3B82F6",
      "#8B5CF6", "#EC4899",
    ];
    const recent = getRecentColors();

    const rect = anchor.getBoundingClientRect();
    const palette = document.createElement("div");
    palette.id = "__dc_color_palette";
    // v1.17.6: 先挂 DOM 再读实际尺寸定位（100% 准确，无需猜 padding/border）
    palette.style.cssText = `
      position: fixed; z-index: 2147483640;
      top: -9999px; left: -9999px;
      padding: 12px; background: #1A1D23;
      border: 1px solid rgba(201,169,97,0.3);
      border-radius: 10px; box-shadow: 0 12px 32px rgba(0,0,0,0.45);
      width: 232px;
      max-height: 70vh;
      overflow-y: auto;
      animation: __dc_popIn .15s ease-out;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
    `;
    if (!document.getElementById("__dc_popIn_kf")) {
      const s = document.createElement("style");
      s.id = "__dc_popIn_kf";
      s.textContent = `@keyframes __dc_popIn{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}`;
      document.head.appendChild(s);
    }

    function makeSwatch(c, opts = {}) {
      const sw = document.createElement("button");
      sw.style.cssText = `
        width: 24px; height: 24px; border-radius: 50%;
        border: 2px solid rgba(255,255,255,0.18);
        background: ${c}; cursor: pointer; padding: 0;
        transition: transform 0.1s, border-color 0.1s;
      `;
      sw.title = c + (opts.hint ? "  " + opts.hint : "");
      // 白色/极浅色：加深边框对比
      if (/^#(F|f)[0-9A-Fa-f]{2,5}$/.test(c) || c.toUpperCase() === "#FFFFFF" || c.toUpperCase() === "#FFF") {
        sw.style.border = "2px solid rgba(0,0,0,0.25)";
      }
      sw.addEventListener("mouseenter", () => sw.style.transform = "scale(1.15)");
      sw.addEventListener("mouseleave", () => sw.style.transform = "scale(1)");
      sw.addEventListener("mousedown", (e) => e.preventDefault());
      sw.addEventListener("click", (e) => {
        e.stopPropagation();
        pushRecentColor(c);
        onPick(c);
        palette.remove();
      });
      return sw;
    }

    function makeLabel(text) {
      const l = document.createElement("div");
      l.textContent = text;
      l.style.cssText = `
        color: #9CA3AF; font-size: 10.5px;
        letter-spacing: 0.4px; text-transform: uppercase;
        margin: 0 0 6px 2px; font-weight: 600;
      `;
      return l;
    }
    function makeRow(colors) {
      const row = document.createElement("div");
      row.style.cssText = `display: grid; grid-template-columns: repeat(8, 24px); gap: 6px; margin-bottom: 8px;`;
      colors.forEach(c => row.appendChild(makeSwatch(c)));
      return row;
    }

    // v1.17.6: 关闭按钮挂顶部（始终可见），sticky 防滚动遮挡
    const closeRow = document.createElement("div");
    closeRow.style.cssText = "position:sticky; top:0; z-index:2; display:flex; justify-content:flex-end; margin-bottom:8px; padding-bottom:8px; border-bottom:1px solid rgba(255,255,255,0.1); background:#1A1D23;";
    const closeBtn = document.createElement("button");
    closeBtn.textContent = "✕ 关闭";
    closeBtn.style.cssText = "padding:4px 12px; background:rgba(255,255,255,0.08); color:#9CA3AF; border:1px solid rgba(255,255,255,0.14); border-radius:4px; cursor:pointer; font-size:11px;";
    closeBtn.addEventListener("mouseenter", () => { closeBtn.style.background = "rgba(255,255,255,0.15)"; closeBtn.style.color = "#E5E7EB"; });
    closeBtn.addEventListener("mouseleave", () => { closeBtn.style.background = "rgba(255,255,255,0.08)"; closeBtn.style.color = "#9CA3AF"; });
    closeBtn.addEventListener("click", (e) => { e.stopPropagation(); palette.remove(); });
    closeRow.appendChild(closeBtn);
    palette.appendChild(closeRow);

    palette.appendChild(makeLabel("预设"));
    palette.appendChild(makeRow(PRESETS_ROW1));
    palette.appendChild(makeRow(PRESETS_ROW2));

    // 最近使用
    if (recent.length > 0) {
      palette.appendChild(makeLabel("最近使用"));
      const recRow = document.createElement("div");
      recRow.style.cssText = `display: grid; grid-template-columns: repeat(8, 24px); gap: 6px; margin-bottom: 8px;`;
      recent.forEach(c => recRow.appendChild(makeSwatch(c, { hint: "（最近使用）" })));
      palette.appendChild(recRow);
    }

    // 自定义颜色（吸管 / picker）
    palette.appendChild(makeLabel("自定义"));
    const customWrap = document.createElement("label");
    customWrap.style.cssText = `
      display: flex; align-items: center; gap: 8px;
      padding: 6px 10px; border-radius: 6px;
      background: rgba(255,255,255,0.06);
      border: 1px solid rgba(255,255,255,0.1);
      cursor: pointer; transition: all 0.12s;
    `;
    customWrap.addEventListener("mouseenter", () => customWrap.style.background = "rgba(201,169,97,0.12)");
    customWrap.addEventListener("mouseleave", () => customWrap.style.background = "rgba(255,255,255,0.06)");

    const customInput = document.createElement("input");
    customInput.type = "color";
    customInput.value = "#C9A961";
    customInput.style.cssText = `
      width: 24px; height: 24px;
      border: 0; background: transparent; cursor: pointer; padding: 0;
    `;
    customInput.addEventListener("mousedown", (e) => e.stopPropagation());
    customInput.addEventListener("change", (e) => {
      const c = e.target.value;
      pushRecentColor(c);
      onPick(c);
      palette.remove();
    });
    const customLabel = document.createElement("span");
    customLabel.textContent = "🎨 选择任意颜色…";
    customLabel.style.cssText = `color: #E5E7EB; font-size: 12px; flex: 1;`;

    customWrap.appendChild(customInput);
    customWrap.appendChild(customLabel);
    palette.appendChild(customWrap);

    // v1.17.6: 挂 DOM 但先隐藏，同步读实际尺寸，一次算准
    palette.style.visibility = "hidden";
    palette.style.left = "0px";
    palette.style.top = "0px";
    document.body.appendChild(palette);
    const pr = palette.getBoundingClientRect();
    const pw = pr.width, ph = pr.height;
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    // 计算位置
    let finalLeft = rect.left;
    let finalTop  = rect.bottom + 6;
    let finalRight = null;
    // 右溢出 → 靠右对齐
    if (finalLeft + pw > vw - 8) { finalRight = 8; finalLeft = null; }
    // 左溢出
    if (finalLeft !== null && finalLeft < 8) finalLeft = 8;
    // 下溢出 → 翻到按钮上方
    if (finalTop + ph > vh - 8) {
      finalTop = Math.max(8, rect.top - ph - 6);
    }
    // 上溢出（翻到上方后可能 top < 8）
    if (finalTop < 8) finalTop = 8;
    // 应用
    if (finalLeft !== null) {
      palette.style.left = finalLeft + "px";
      palette.style.right = "auto";
    } else {
      palette.style.left = "auto";
      palette.style.right = finalRight + "px";
    }
    palette.style.top = finalTop + "px";
    palette.style.visibility = "visible";

    // 点外部关闭
    setTimeout(() => {
      const off = (e) => {
        if (!palette.contains(e.target) && e.target !== anchor) {
          palette.remove();
          document.removeEventListener("click", off, true);
        }
      };
      document.addEventListener("click", off, true);
    }, 0);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 增强批注系统 v2 · 内联浮窗 + 可视化标记 + 管理
  // ───────────────────────────────────────────────────────────────────────────
  const AnnotationSystem = (function () {
    let _idCounter = 0;
    const _annotations = new Map(); // id -> { element, note, text, createdAt }
    let _activePopover = null;
    let _selectionAnchor = null;

    /* ── 样式注入（只做一次）── */
    function injectStyles() {
      if (document.getElementById("__dc_anno_styles")) return;
      const css = document.createElement("style");
      css.id = "__dc_anno_styles";
      css.textContent = `
        /* 批注标记样式 */
        .__dc_annotation {
          background: linear-gradient(120deg, #FEF3C7 0%, #FDE68A 100%);
          border-bottom: 2px dashed #F59E0B;
          padding: 1px 3px;
          border-radius: 2px;
          cursor: pointer;
          transition: background 0.15s, box-shadow 0.15s;
          position: relative;
        }
        .__dc_annotation:hover {
          background: linear-gradient(120deg, #FDE68A 0%, #FCD34D 100%);
          box-shadow: 0 1px 4px rgba(245,158,11,0.35);
        }

        /* 选区旁的浮动触发按钮 */
        #__dc_anno_trigger {
          position: absolute;
          z-index: 2147483640;
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding: 5px 10px;
          background: linear-gradient(135deg,#1E293B,#334155);
          color:#fff;
          font: 12px/1 -apple-system,"PingFang SC",sans-serif;
          border: 1px solid rgba(201,169,97,0.35);
          border-radius: 6px;
          cursor: pointer;
          box-shadow: 0 3px 12px rgba(0,0,0,0.25);
          animation: __dc_anno_popIn 0.18s ease-out;
          white-space: nowrap;
          user-select: none;
        }
        #__dc_anno_trigger:hover { border-color:#C9A961; transform: translateY(-1px); }
        #__dc_anno_trigger .__dc_anno_trigger_icon { font-size:14px; }
        #__dc_anno_trigger .__dc_anno_trigger_text { font-size:11px; color:#9CA3AF; }
        @keyframes __dc_anno_popIn { from{opacity:0;transform:scale(0.8) translateY(4px)} to{opacity:1;transform:scale(1)} }

        /* 批注浮窗表单 */
        #__dc_anno_popover {
          position: absolute;
          z-index: 2147483641;
          width: 300px;
          max-height: 70vh;
          overflow-y: auto;
          background: #fff;
          border: 1px solid #E5E7EB;
          border-radius: 10px;
          box-shadow: 0 8px 32px rgba(0,0,0,0.18), 0 0 0 1px rgba(255,255,255,0.5) inset;
          padding: 12px;
          font: 13px/1.4 -apple-system,"PingFang SC",sans-serif;
          animation: __dc_anno_fadeIn 0.15s ease-out;
        }
        @keyframes __dc_anno_fadeIn { from{opacity:0;transform:translateY(-4px)} to{opacity:1} }
        .__dc_anno_pop_header {
          display:flex; align-items:center; justify-content:space-between;
          margin-bottom:8px;
        }
        .__dc_anno_pop_title { font-weight:600; color:#1F2937; font-size:13px; }
        .__dc_anno_pop_title .__dc_anno_pop_badge {
          font-size:10px; background:#FEF3C7; color:#92400E; padding:1px 6px; border-radius:4px; margin-left:6px; font-weight:500;
        }
        .__dc_anno_pop_selected { font-size:11px; color:#6B7280; margin-bottom:8px; max-height:40px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; background:#F9FAFB; padding:4px 8px; border-radius:4px;}
        .__dc_anno_pop_textarea {
          width:100%; height:72px; resize:none; border:1px solid #D1D5DB; border-radius:6px;
          padding:8px; font-size:13px; line-height:1.45; font-family:inherit;
          outline:none; transition:border-color 0.15s; box-sizing:border-box;
        }
        .__dc_anno_pop_textarea:focus { border-color:#C9A961; box-shadow:0 0 0 3px rgba(201,169,97,0.15); }
        .__dc_anno_pop_actions { display:flex; justify-content:space-between; align-items:center; margin-top:8px; }
        .__dc_anno_pop_btn {
          padding:5px 14px; border-radius:6px; border:none; cursor:pointer; font-size:12px; font-weight:500; transition:all 0.12s;
        }
        .__dc_anno_pop_btn_primary { background:linear-gradient(135deg,#C9A961,#D4A85A); color:#111; }
        .__dc_anno_pop_btn_primary:hover { transform:translateY(-1px); box-shadow:0 2px 8px rgba(201,169,97,0.35); }
        .__dc_anno_pop_btn_danger { background:#FEE2E2; color:#DC2626; }
        .__dc_anno_pop_btn_danger:hover { background:#FECACA; }
        .__dc_anno_pop_btn_cancel { background:#F3F4F6; color:#6B7280; }
        .__dc_anno_pop_btn_cancel:hover { background:#E5E7EB; }

        /* 悬停气泡 */
        .__dc_anno_tooltip {
          position:absolute; z-index:2147483639; bottom:calc(100% + 6px); left:50%; transform:translateX(-50%);
          background:#1F2937; color:#F9FAFB; padding:6px 10px; border-radius:6px;
          font-size:11px; line-height:1.4; white-space:nowrap; max-width:260px; pointer-events:none;
          box-shadow:0 4px 16px rgba(0,0,0,0.25); opacity:0; transition:opacity 0.15s;
        }
        .__dc_anno_tooltip::after {
          content:''; position:absolute; top:100%; left:50%; margin-left:-5px;
          border:5px solid transparent; border-top-color:#1F2937;
        }
        .__dc_annotation:hover .__dc_anno_tooltip { opacity:1; }
      `;
      document.head.appendChild(css);
    }

    /* ── 工具函数 ──*/
    function genId() { return "__dc_anno_" + (++_idCounter) + "_" + Date.now().toString(36); }

    function clampPos(rect, w, h) {
      const scrollX = window.scrollX || window.pageXOffset;
      const scrollY = window.scrollY || window.pageYOffset;
      let left = rect.left + scrollX + (rect.width - w) / 2;
      let top = rect.bottom + scrollY + 6;
      if (left < 4) left = 4;
      if (left + w > window.innerWidth - 4) left = window.innerWidth - 4 - w;
      if (top + h > window.innerHeight + scrollY - 4) top = rect.top + scrollY - h - 6;
      return { left, top };
    }

    function dismissTrigger() {
      var el = document.getElementById("__dc_anno_trigger");
      if (el) el.remove();
    }

    function dismissPopover() {
      if (_activePopover) { _activePopover.remove(); _activePopover = null; }
    }

    /* ── 创建选区浮动按钮 ──*/
    function showSelectionTrigger(range) {
      dismissTrigger();
      var rect = range.getBoundingClientRect();
      if (rect.width < 4) return;

      var btn = document.createElement("div");
      btn.id = "__dc_anno_trigger";
      btn.innerHTML = '<span class="__dc_anno_trigger_icon">💬</span><span class="__dc_anno_trigger_text">添加批注</span>';

      var pos = clampPos(rect, 130, 32);
      btn.style.left = pos.left + "px";
      btn.style.top = pos.top + "px";

      document.body.appendChild(btn);

      // v1.8.1: mousedown preventDefault 防止按钮夺焦导致 selection 立即被 selectionchange 清空
      // 这会导致 onSelectionChange → dismissTrigger() 同步移除按钮，click 事件根本不触发
      btn.addEventListener("mousedown", function (e) {
        e.preventDefault();
        e.stopPropagation();
      });

      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        e.preventDefault();
        dismissTrigger();
        openAnnotationPopover(range);
      });
    }

    /* ── 打开批注浮窗 ──*/
    function openAnnotationPopover(range, existingMark) {
      dismissPopover();
      var selectedText = existingMark ? (existingMark.getAttribute("data-original-text") || existingMark.textContent) : range.toString().trim();

      var popover = document.createElement("div");
      popover.id = "__dc_anno_popover";
      var isEdit = !!existingMark;
      popover.innerHTML =
        '<div class="__dc_anno_pop_header">' +
          '<span class="__dc_anno_pop_title">💬 ' + (isEdit ? '编辑批注' : '添加批注') + '<span class="__dc_anno_pop_badge">' + selectedText.slice(0, 20) + (selectedText.length > 20 ? '…' : '') + '</span></span>' +
        '</div>' +
        '<div class="__dc_anno_pop_selected">' + escapeHTML(selectedText.slice(0, 80)) + '</div>' +
        '<textarea class="__dc_anno_pop_textarea" placeholder="写下你的批注…" ' + (isEdit ? '>' : '>') + (isEdit ? escapeHTML(existingMark.getAttribute("data-note") || "") : "") + '</textarea>' +
        '<div class="__dc_anno_pop_actions">' +
          (isEdit
            ? '<button class="__dc_anno_pop_btn __dc_anno_pop_btn_danger" data-action="delete">🗑 删除</button>'
            : ''
          ) +
          '<button class="__dc_anno_pop_btn __dc_anno_pop_btn_cancel" data-action="cancel">取消</button>' +
          '<button class="__dc_anno_pop_btn __dc_anno_pop_btn_primary" data-action="save">' + (isEdit ? '✓ 更新' : '✓ 添加') + '</button>' +
        '</div>';

      var anchorRect = existingMark ? existingMark.getBoundingClientRect() : range.getBoundingClientRect();
      var pos = clampPos(anchorRect, 300, 200);
      popover.style.left = pos.left + "px";
      popover.style.top = pos.top + "px";

      document.body.appendChild(popover);
      _activePopover = popover;
      _selectionAnchor = range;

      var textarea = popover.querySelector(".__dc_anno_pop_textarea");

      // 聚焦文本框并定位光标到末尾
      setTimeout(function () { textarea.focus(); if (!isEdit) textarea.select(); }, 10);

      // 绑定事件
      popover.addEventListener("click", function (e) {
        e.stopPropagation();
        var action = e.target.closest("[data-action]");
        if (!action) return;

        switch (action.dataset.action) {
          case "save":
            var note = textarea.value.trim();
            if (!note) { textarea.focus(); return; }
            if (isEdit) {
              updateAnnotation(existingMark, note);
            } else {
              createAnnotation(range, note);
            }
            dismissPopover();
            break;
          case "delete":
            deleteAnnotation(existingMark);
            dismissPopover();
            break;
          case "cancel":
            dismissPopover();
            break;
        }
      });

      // 点击外部关闭
      setTimeout(function () {
        document.addEventListener("mousedown", onOutsideClick, true);
      }, 0);
    }

    function onOutsideClick(e) {
      if (_activePopover && !_activePopover.contains(e.target)) {
        // 如果点击的是已有的批注标记，切换到编辑模式
        var targetMark = e.target.closest(".__dc_annotation");
        if (targetMark) {
          dismissPopover();
          var range = document.createRange();
          range.selectNodeContents(targetMark);
          openAnnotationPopover(range, targetMark);
        } else {
          dismissPopover();
        }
        document.removeEventListener("mousedown", onOutsideClick, true);
      }
    }

    /* ── CRUD 操作 ──*/
    function createAnnotation(range, note) {
      var mark = document.createElement("mark");
      var id = genId();
      mark.className = "__dc_annotation";
      mark.id = id;
      mark.setAttribute("data-note", note);
      mark.setAttribute("data-created-at", new Date().toISOString());
      mark.setAttribute("data-original-text", range.toString().trim());

      // 内嵌 tooltip
      var tip = document.createElement("span");
      tip.className = "__dc_anno_tooltip";
      tip.textContent = note;
      mark.appendChild(tip);

      // 点击编辑
      mark.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        var r = document.createRange();
        r.selectNodeContents(this);
        openAnnotationPopover(r, this);
      });

      try {
        range.surroundContents(mark);
        window.getSelection().removeAllRanges();
      } catch (err) {
        console.warn("[saver] 批注跨节点，尝试逐段处理", err);
        // 跨节点降级：只标注起始部分
        try {
          var startNode = range.startContainer;
          var startOff = range.startOffset;
          var endOff = range.endOffset;
          if (startNode.nodeType === 3) {
            var afterText = startNode.nodeValue.substring(startOff, Math.min(endOff, startNode.nodeValue.length));
            if (afterText.trim()) {
              var partial = document.createTextNode(afterText);
              var parent = startNode.parentNode;
              var afterRest = startNode.nodeValue.substring(Math.min(endOff, startNode.nodeValue.length));
              startNode.nodeValue = startNode.nodeValue.substring(0, startOff);
              parent.insertBefore(partial, startNode.nextSibling);
              if (afterRest) parent.insertBefore(document.createTextNode(afterRest), partial.nextSibling);
              var pr = document.createRange();
              pr.selectNodeContents(partial);
              pr.surroundContents(mark);
              window.getSelection().removeAllRanges();
            }
          }
        } catch (e2) {
          toast("⚠️ 批注失败：选中范围跨域了多个复杂结构，请选择较小的文字范围");
          return;
        }
      }

      _annotations.set(id, { element: mark, note: note, text: mark.getAttribute("data-original-text"), createdAt: new Date() });
      markDirty();
      notifyParent("annotation_changed", { totalAnnotations: _annotations.size, action: "add" });
      toast("✓ 批注已添加");
    }

    function updateAnnotation(mark, newNote) {
      mark.setAttribute("data-note", newNote);
      var tip = mark.querySelector(".__dc_anno_tooltip");
      if (tip) tip.textContent = newNote;
      var entry = _annotations.get(mark.id);
      if (entry) entry.note = newNote;
      markDirty();
      notifyParent("annotation_changed", { totalAnnotations: _annotations.size, action: "update" });
      toast("✓ 批注已更新");
    }

    function deleteAnnotation(mark) {
      var id = mark.id;
      // 将 mark 的子文本节点替换回原位
      var parent = mark.parentNode;
      while (mark.firstChild) {
        parent.insertBefore(mark.firstChild, mark);
      }
      parent.normalize();
      mark.remove();
      _annotations.delete(id);
      markDirty();
      notifyParent("annotation_changed", { totalAnnotations: _annotations.size, action: "delete" });
      toast("🗑 批注已删除");
    }

    /* ── 选区监听 ──*/
    function onSelectionChange() {
      var sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) {
        dismissTrigger();
        return;
      }
      var text = sel.toString().trim();
      if (!text || text.length < 1) { dismissTrigger(); return; }

      // 不在批注浮窗内部操作时不显示 trigger
      if (_activePopover && _activePopover.contains(sel.anchorNode)) return;
      // 不在已有批注标记内的选区才显示
      if (sel.anchorNode && sel.anchorNode.closest && sel.anchorNode.closest(".__dc_annotation")) {
        dismissTrigger(); return;
      }

      // 延迟一点显示，避免每次移动都闪
      clearTimeout(_selTimer);
      _selTimer = setTimeout(function () {
        var sel2 = window.getSelection();
        if (!sel2 || sel2.isCollapsed) return;
        try { showSelectionTrigger(sel2.getRangeAt(0)); } catch (_) {}
      }, 150);
    }
    var _selTimer = null;

    /* ── 小 toast ──*/
    function toast(msg) {
      var t = document.createElement("div");
      t.style.cssText = "position:fixed;z-index:2147483645;top:48px;left:50%;transform:translateX(-50%);" +
        "padding:6px 16px;background:#1F2937;color:#fff;font-size:12px;border-radius:6px;" +
        "box-shadow:0 4px 16px rgba(0,0,0,0.2);animation:__dc_anno_popIn 0.18s;pointer-events:none;";
      t.textContent = msg;
      document.body.appendChild(t);
      setTimeout(function () { t.style.opacity = "0"; t.style.transition = "opacity 0.25s"; setTimeout(function () { t.remove(); }, 250); }, 1800);
    }

    function escapeHTML(s) {
      var d = document.createElement("div"); d.textContent = s; return d.innerHTML;
    }

    /* ── 公共 API ──*/
    function getStats() {
      return { total: _annotations.size, items: Array.from(_annotations.entries()).map(function (e) { return { id: e[0], note: e[1].note, text: e[1].text }; }) };
    }

    function init() {
      injectStyles();
      document.addEventListener("selectionchange", onSelectionChange);
      // 点击空白处关闭所有浮层
      document.addEventListener("mousedown", function (e) {
        if (_activePopover && !_activePopover.contains(e.target) && !e.target.closest(".__dc_annotation")) {
          // 延迟关闭让点击事件先处理
        }
      });
      console.log("[saver] AnnotationSystem v2 ready");
    }

    return { init: init, getStats: getStats };
  })();

  function startAnnotation() {
    // 兼容旧入口：初始化 + 给用户一个明确反馈
    AnnotationSystem.init();
    // 提示用户下一步操作
    var sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount || !sel.toString().trim()) {
      toast("💡 请先选中要批注的文字，然后点击出现的「添加批注」按钮");
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // v1.14.x: 共享 transform helper（ImageEditor 自由定位 + ElementPositioner 复用）
  //   - parseTransform: 解析 inline transform，拆出 translate 的 tx/ty，保留其他变换
  //   - applyTransform : 写回 translate + 其他变换；translate 归零时只移除 transform，
  //                      其余 inline 样式（如图片 width/height）保留，避免误删尺寸
  // ═══════════════════════════════════════════════════════════════════════════
  function parseTransform(el) {
    const t = (el.style.transform || "").trim();
    let tx = 0, ty = 0;
    let others = [];
    if (!t) return { tx, ty, others: [] };
    const re = /(\w+)\(([^)]+)\)/g;
    let m;
    while ((m = re.exec(t)) !== null) {
      const fn = m[1].toLowerCase();
      const args = m[2].trim();
      if (fn === "translate") {
        const parts = args.split(/[\s,]+/);
        tx = parseFloat(parts[0]) || 0;
        ty = parts.length > 1 ? (parseFloat(parts[1]) || 0) : 0;
      } else if (fn === "translatex") {
        tx = parseFloat(args) || 0;
      } else if (fn === "translatey") {
        ty = parseFloat(args) || 0;
      } else {
        others.push(m[0]);
      }
    }
    return { tx, ty, others };
  }

  function applyTransform(el, tx, ty, others) {
    const parts = (others || []).slice();
    if (tx !== 0 || ty !== 0) {
      parts.unshift(`translate(${Math.round(tx)}px, ${Math.round(ty)}px)`);
    }
    const next = parts.join(" ").trim();
    if (next) {
      el.style.transform = next;
    } else {
      // 归零：只移除 transform，保留其余 inline 样式（图片的 width/height 等）
      el.style.removeProperty("transform");
      const styleAttr = (el.getAttribute("style") || "").trim();
      if (!styleAttr || styleAttr === ";") el.removeAttribute("style");
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // v1.8.0: 图片编辑系统（ImageEditor）
  //   - 点击任意图片 → 浮窗「🔄 替换 / 📋 粘贴 / 🗑 删除 / ✕」
  //   - 替换：本地选文件 或 从剪贴板
  //   - 全局 ⌘V 粘贴图片到光标位置
  //   - 拖入本地图片文件到页面 → 光标位置插入
  //   - 所有图片统一 base64 内嵌（保持 DocCenter 单文件哲学）
  //   - > 2MB 弹 confirm 警告膨胀
  // ═══════════════════════════════════════════════════════════════════════════
  const ImageEditor = (function () {
    let selectedImg = null;
    let popover = null;
    let suspendDeselect = false; // v1.9.1: 文件对话框打开期间暂停自动取消选中
    const IMG_WARN_BYTES = 2 * 1024 * 1024; // 2MB

    function injectStyles() {
      if (document.getElementById("__dc_img_styles")) return;
      const s = document.createElement("style");
      s.id = "__dc_img_styles";
      s.textContent = `
        img.__dc_img_selected {
          outline: 3px solid #C9A961 !important;
          outline-offset: 2px !important;
          box-shadow: 0 0 0 6px rgba(201,169,97,0.2) !important;
          transition: outline .12s, box-shadow .12s;
        }
        #__dc_img_popover {
          position: absolute;
          z-index: 2147483639;
          display: flex; align-items: center; gap: 4px;
          padding: 6px 8px;
          background: linear-gradient(135deg,#1E293B,#334155);
          color: #fff;
          border: 1px solid rgba(201,169,97,0.35);
          border-radius: 8px;
          box-shadow: 0 6px 20px rgba(0,0,0,0.3);
          font: 12px -apple-system,"PingFang SC",sans-serif;
          animation: __dc_img_popin .15s ease-out;
          user-select: none;
        }
        @keyframes __dc_img_popin { from{opacity:0;transform:translateY(-4px)} to{opacity:1;transform:none} }
        #__dc_img_popover button {
          background: transparent; color:#E5E7EB;
          border: 1px solid rgba(255,255,255,0.14);
          padding: 5px 10px; font-size: 12px; border-radius: 4px;
          cursor: pointer; transition: all .12s;
          white-space: nowrap;
        }
        #__dc_img_popover button:hover {
          background: rgba(201,169,97,0.15);
          color:#C9A961; border-color:#C9A961;
        }
        #__dc_img_popover button.__dc_danger:hover {
          background: rgba(239,68,68,0.18);
          color:#F87171; border-color:#F87171;
        }
        #__dc_img_popover .__dc_img_sep {
          width: 1px; height: 18px; background: rgba(255,255,255,0.14); margin: 0 2px;
        }
        /* v1.14.x: 自由定位后的"已记录"反馈条（浮窗下方，absolute 脱离 flex 横排） */
        #__dc_img_popover .__dc_img_pos_saved {
          position: absolute; top: calc(100% + 6px); left: 0;
          white-space: nowrap; pointer-events: none;
          padding: 6px 9px; border-radius: 6px;
          background: rgba(16,185,129,0.16);
          border: 1px solid rgba(16,185,129,0.45);
          color: #6EE7B7; font-size: 11px; line-height: 1.5;
          opacity: 0; transform: translateY(-4px);
          transition: opacity .18s ease, transform .18s ease;
        }
        #__dc_img_popover .__dc_img_pos_saved.__dc_img_pos_saved_show {
          opacity: 1; transform: none;
        }
        #__dc_img_popover .__dc_img_pos_saved b {
          color: #A7F3D0; font-family: "SF Mono", Menlo, monospace;
        }
        #__dc_img_popover .__dc_img_pos_saved .__dc_img_pos_sub {
          display: block; color: #93C5FD; font-size: 10px;
        }
        /* v1.11.3: 图片选中时的 4 角 resize handle */
        .__dc_img_handle {
          position: absolute;
          width: 12px; height: 12px;
          background: #C9A961;
          border: 2px solid #fff;
          border-radius: 50%;
          z-index: 2147483640;
          box-shadow: 0 1px 3px rgba(0,0,0,0.4);
          transition: transform 0.1s, background 0.1s;
        }
        .__dc_img_handle:hover {
          transform: scale(1.3);
          background: #E0BB72;
        }
        .__dc_img_handle.__dc_h_nw { cursor: nwse-resize; }
        .__dc_img_handle.__dc_h_ne { cursor: nesw-resize; }
        .__dc_img_handle.__dc_h_sw { cursor: nesw-resize; }
        .__dc_img_handle.__dc_h_se { cursor: nwse-resize; }
        /* v1.11.3: 选中图片主体的拖拽光标提示 */
        img.__dc_img_selected {
          cursor: move;
        }
        .__dc_img_dropzone_top, .__dc_img_dropzone_bottom {
          position: absolute; left: 0; right: 0; height: 6px;
          background: linear-gradient(90deg, transparent, #C9A961, transparent);
          z-index: 2147483637;
          pointer-events: none;
          border-radius: 3px;
          animation: __dc_dropzone_pulse 0.6s ease-in-out infinite alternate;
        }
        @keyframes __dc_dropzone_pulse {
          from { opacity: 0.4; }
          to { opacity: 1; }
        }
      `;
      document.head.appendChild(s);
    }

    // v1.11.3: 4 角 resize handle 容器
    let handles = [];
    let dropzoneTop = null;
    let dropzoneBottom = null;

    function clearHandles() {
      handles.forEach(h => { try { h.remove(); } catch (_) {} });
      handles = [];
    }
    function clearDropzones() {
      if (dropzoneTop) { try { dropzoneTop.remove(); } catch (_) {} dropzoneTop = null; }
      if (dropzoneBottom) { try { dropzoneBottom.remove(); } catch (_) {} dropzoneBottom = null; }
    }

    function renderHandles(img) {
      clearHandles();
      const rect = img.getBoundingClientRect();
      const positions = [
        { cls: "__dc_h_nw", x: rect.left,  y: rect.top },
        { cls: "__dc_h_ne", x: rect.right, y: rect.top },
        { cls: "__dc_h_sw", x: rect.left,  y: rect.bottom },
        { cls: "__dc_h_se", x: rect.right, y: rect.bottom },
      ];
      positions.forEach(p => {
        const h = document.createElement("div");
        h.className = "__dc_img_handle " + p.cls;
        h.style.left = (window.scrollX + p.x - 6) + "px";
        h.style.top  = (window.scrollY + p.y - 6) + "px";
        h.dataset.corner = p.cls.replace("__dc_h_", "");
        // v1.17.4: 用 stopImmediatePropagation 确保 resize 的 mousedown 不被其他 capture 阶段监听器拦截
        h.addEventListener("mousedown", (e) => {
          e.stopPropagation();
          e.stopImmediatePropagation();
          startResize(e, img, h.dataset.corner);
        });
        document.body.appendChild(h);
        handles.push(h);
      });
    }

    // v1.11.3: 拖拽 resize 逻辑
    function startResize(e, img, corner) {
      e.preventDefault();
      e.stopPropagation();
      const startRect = img.getBoundingClientRect();
      const startW = startRect.width;
      const startH = startRect.height;
      const ratio = startW / startH;
      const startX = e.clientX;
      const startY = e.clientY;
      // 是否保持宽高比（默认保持，按 Shift 解锁）
      const keepRatioInit = !e.shiftKey;

      function onMove(ev) {
        let dx = ev.clientX - startX;
        let dy = ev.clientY - startY;
        // 不同角的方向反转
        if (corner === "nw" || corner === "sw") dx = -dx;
        if (corner === "nw" || corner === "ne") dy = -dy;

        let newW = Math.max(20, startW + dx);
        let newH = Math.max(20, startH + dy);
        const keepRatio = keepRatioInit && !ev.shiftKey;
        if (keepRatio) {
          // 用更明显的轴决定主导
          if (Math.abs(dx) > Math.abs(dy)) newH = newW / ratio;
          else newW = newH * ratio;
        }
        img.style.width = Math.round(newW) + "px";
        img.style.height = Math.round(newH) + "px";
        // 同步更新 handles 位置
        renderHandles(img);
        // popover 也跟着移动
        if (popover) renderPopover(img);
      }
      function onUp() {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        try { markDirty && markDirty(); } catch (_) {}
      }
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    }

    // v1.14.x: 图片主体拖拽 → 自由定位（transform:translate 任意位置移动）
    //   - 四角 __dc_img_handle 仍用于 resize；图片主体拖动 = 移动
    //   - 未超过 4px 阈值视为点击，不改 transform
    //   - 实时 applyTransform，并刷新 handles / popover 跟随（rect 已含位移）
    //   - 松手后 markDirty + flashImgPosSaved 反馈；位置随 serializeContent 写回 + 草稿快照
    //   - 段落级重排仍由 ⠿ 把手（FreeContentMover/DragReorder）提供
    function startDrag(e, img) {
      // 仅左键、不是在 handle 上
      if (e.button !== 0) return;
      if (e.target && e.target.classList && e.target.classList.contains("__dc_img_handle")) return;
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      let moved = false;
      const cur = parseTransform(img);
      const startTx = cur.tx, startTy = cur.ty;
      const others = cur.others;

      function onMove(ev) {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) moved = true;
        if (!moved) return;
        applyTransform(img, startTx + dx, startTy + dy, others);
        // 同步刷新 4 角 handle 与浮窗位置（getBoundingClientRect 已含 translate 位移）
        renderHandles(img);
        if (popover) renderPopover(img);
      }
      function onUp() {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        if (!moved) return; // 视为点击，不处理移动
        try { markDirty && markDirty(); } catch (_) {}
        const fin = parseTransform(img);
        flashImgPosSaved(fin.tx, fin.ty);
      }
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    }

    function selectImage(img) {
      deselectImage();
      selectedImg = img;
      img.classList.add("__dc_img_selected");
      renderPopover(img);
      // v1.11.3: 注入 4 角 resize handles + 监听图片主体拖拽
      renderHandles(img);
      img.__dc_dragHandler = (e) => startDrag(e, img);
      img.addEventListener("mousedown", img.__dc_dragHandler);
    }

    function deselectImage() {
      if (selectedImg) {
        selectedImg.classList.remove("__dc_img_selected");
        // v1.11.3: 清理拖拽监听
        if (selectedImg.__dc_dragHandler) {
          selectedImg.removeEventListener("mousedown", selectedImg.__dc_dragHandler);
          delete selectedImg.__dc_dragHandler;
        }
      }
      selectedImg = null;
      if (popover) { popover.remove(); popover = null; }
      // v1.11.3: 清理 handles + dropzones
      clearHandles();
      clearDropzones();
    }

    function renderPopover(img) {
      if (popover) popover.remove();
      const rect = img.getBoundingClientRect();
      const top = window.scrollY + rect.top - 44;
      const left = window.scrollX + rect.left;

      popover = document.createElement("div");
      popover.id = "__dc_img_popover";
      popover.style.top = Math.max(window.scrollY + 48, top) + "px"; // 不遮顶栏
      popover.style.left = left + "px";
      popover.innerHTML = `
        <button data-act="replace" title="从本地文件选图">🔄 替换</button>
        <button data-act="paste" title="从剪贴板粘贴">📋 粘贴</button>
        <span class="__dc_img_sep"></span>
        <button data-act="delete" class="__dc_danger" title="删除图片">🗑 删除</button>
        <span class="__dc_img_sep"></span>
        <button data-act="close" title="取消选择">✕</button>
        <div id="__dc_img_pos_saved" class="__dc_img_pos_saved"></div>
      `;
      document.body.appendChild(popover);

      popover.addEventListener("click", (e) => {
        const btn = e.target.closest("button");
        if (!btn) return;
        e.stopPropagation();
        const act = btn.dataset.act;
        if (act === "replace") pickFileAndReplace();
        else if (act === "paste") pasteFromClipboard();
        else if (act === "delete") deleteImage();
        else if (act === "close") deselectImage();
      });
    }

    // v1.14.x: 图片自由定位后的可见反馈——在图片浮窗下方闪出"✓ 位置已记录 X/Y"。
    //   与 ElementPositioner.flashPosSaved 同风格，但作用于图片自己的浮窗。
    function flashImgPosSaved(tx, ty) {
      const row = (popover && popover.querySelector("#__dc_img_pos_saved"))
        || document.getElementById("__dc_img_pos_saved");
      if (!row) return;
      const x = Math.round(tx), y = Math.round(ty);
      if (x === 0 && y === 0) {
        row.innerHTML = "↺ 已回到原始位置（偏移已清除）"
          + '<span class="__dc_img_pos_sub">改动已进入自动保存，缓存进度见左下角状态栏</span>';
      } else {
        row.innerHTML = `✓ 位置已记录　X:<b>${x}</b>px　Y:<b>${y}</b>px`
          + '<span class="__dc_img_pos_sub">将自动缓存为草稿快照（≠ 写回原文件，可在 DocCenter 历史中找回）</span>';
      }
      row.classList.add("__dc_img_pos_saved_show");
      clearTimeout(row._hideT);
      row._hideT = setTimeout(() => row.classList.remove("__dc_img_pos_saved_show"), 2800);
    }

    function pickFileAndReplace() {
      // v1.9.1 修复：锁住当前图片引用，避免文件对话框关闭时触发 deselect 导致 selectedImg 丢失
      const targetImg = selectedImg;
      if (!targetImg) return;
      suspendDeselect = true; // 暂停 deselect，直到文件对话框关闭
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.style.display = "none";
      const restore = () => {
        // 文件对话框关闭后延迟恢复，跳过焦点切换引发的事件
        setTimeout(() => { suspendDeselect = false; }, 300);
      };
      input.addEventListener("change", (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) replaceImageFromFile(file, targetImg);
        input.remove();
        restore();
      });
      // 取消也要恢复（浏览器有 cancel 事件，但兼容性不完美，用 focus 兜底）
      window.addEventListener("focus", restore, { once: true });
      document.body.appendChild(input);
      input.click();
    }

    async function pasteFromClipboard() {
      // v1.9.1 同步锁定引用
      const targetImg = selectedImg;
      if (!targetImg) return;
      if (!navigator.clipboard || !navigator.clipboard.read) {
        toast("⚠️ 浏览器不支持剪贴板读取，请用 ⌘V 直接粘贴到页面");
        return;
      }
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          for (const type of item.types) {
            if (type.startsWith("image/")) {
              const blob = await item.getType(type);
              replaceImageFromBlob(blob, targetImg);
              return;
            }
          }
        }
        toast("⚠️ 剪贴板里没有图片");
      } catch (e) {
        toast("剪贴板读取失败：" + e.message);
      }
    }

    function replaceImageFromFile(file, targetImg) {
      if (!file.type.startsWith("image/")) {
        toast("⚠️ 请选择图片文件");
        return;
      }
      checkSizeAndDo(file, () => replaceImageFromBlob(file, targetImg));
    }

    function replaceImageFromBlob(blob, targetImg) {
      // v1.9.1: targetImg 参数化，不再依赖全局 selectedImg
      const img = targetImg || selectedImg;
      if (!img) {
        toast("⚠️ 目标图片已丢失，请重新选中");
        return;
      }
      const reader = new FileReader();
      reader.onload = (e) => {
        // 确认 img 仍在 DOM 中（防止用户已删除）
        if (!img.isConnected) {
          toast("⚠️ 目标图片已从页面移除");
          return;
        }
        img.src = e.target.result;
        markDirty();
        const sizeKB = Math.round(e.target.result.length / 1024);
        const w = img.naturalWidth || "?";
        const h = img.naturalHeight || "?";
        toast(`✅ 已替换图片（${w}×${h}，${sizeKB}KB base64）`);
        // 重新选中并刷新浮窗位置
        setTimeout(() => {
          selectImage(img);
        }, 100);
      };
      reader.readAsDataURL(blob);
    }

    function deleteImage() {
      if (!selectedImg) return;
      if (!confirm("删除这张图片？（可通过 ⌘Z 撤销）")) return;
      const parent = selectedImg.parentElement;
      selectedImg.remove();
      selectedImg = null;
      if (popover) { popover.remove(); popover = null; }
      markDirty();
      toast("🗑 图片已删除");
    }

    function checkSizeAndDo(blobOrFile, doFn) {
      const size = blobOrFile.size || 0;
      if (size > IMG_WARN_BYTES) {
        const mb = (size / 1024 / 1024).toFixed(1);
        if (!confirm(`图片较大（${mb} MB），将以 base64 内嵌到 HTML，文件会膨胀 ~1.33 倍。\n\n确认继续？`)) {
          return;
        }
      }
      doFn();
    }

    // ─── 全局 ⌘V 粘贴插入新图 ────────────────────────────────────────────
    function handleGlobalPaste(e) {
      const items = (e.clipboardData && e.clipboardData.items) || [];
      for (const item of items) {
        if (item.type && item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            checkSizeAndDo(blob, () => insertImageAtCursor(blob));
            return;
          }
        }
      }
    }

    // ─── 拖入本地图片 ────────────────────────────────────────────────────
    function handleGlobalDrop(e) {
      // 忽略 DocCenter 工具栏的拖放
      if (e.target && e.target.closest && e.target.closest("#__dc_toolbar")) return;
      const files = (e.dataTransfer && e.dataTransfer.files) || [];
      for (const f of files) {
        if (f.type && f.type.startsWith("image/")) {
          e.preventDefault();
          checkSizeAndDo(f, () => insertImageAtCursor(f));
          return;
        }
      }
    }

    function handleGlobalDragover(e) {
      // 只在包含文件的拖放时 preventDefault（激活 drop）
      const types = Array.from((e.dataTransfer && e.dataTransfer.types) || []);
      if (types.includes("Files")) {
        e.preventDefault();
      }
    }

    function insertImageAtCursor(blob) {
      const reader = new FileReader();
      reader.onload = (e) => {
        const dataURL = e.target.result;
        const sel = window.getSelection();
        const img = document.createElement("img");
        img.src = dataURL;
        img.style.maxWidth = "100%";
        img.style.height = "auto";
        if (sel && sel.rangeCount > 0) {
          const range = sel.getRangeAt(0);
          range.deleteContents();
          range.insertNode(img);
          // 光标移到图片后
          range.setStartAfter(img);
          range.setEndAfter(img);
          sel.removeAllRanges();
          sel.addRange(range);
        } else if (document.body) {
          document.body.appendChild(img);
        }
        markDirty();
        const sizeKB = Math.round(dataURL.length / 1024);
        toast(`📷 已插入图片（${sizeKB}KB base64）`);
      };
      reader.readAsDataURL(blob);
    }

    // ─── 全局点击：选中图片 或 取消选中 ───────────────────────────────────
    function handleGlobalClick(e) {
      // v1.9.1: 文件对话框期间暂停所有 deselect 行为
      if (suspendDeselect) return;
      // v1.9.2: ⌥/Alt + click 让给 BlockSpacingEditor（块间距编辑）
      if (e.altKey) return;
      // 点在图片上 → 选中
      if (e.target && e.target.tagName === "IMG") {
        // 跳过 DocCenter 自己的 UI
        if (e.target.closest("#__dc_toolbar") ||
            e.target.closest("#__dc_img_popover") ||
            e.target.closest("#__dc_color_palette")) return;
        // v1.8.0: 仅在可编辑页面生效（body 或父容器 contenteditable）
        if (!isEditableContext(e.target)) return;
        // 不阻止默认行为——允许 contenteditable 的光标进入
        selectImage(e.target);
        return;
      }
      // 点在 popover 上 → 忽略
      if (e.target && e.target.closest && e.target.closest("#__dc_img_popover")) return;
      // 点其他地方 → 取消选中
      if (selectedImg) deselectImage();
    }

    /** 判断目标是否在可编辑上下文中 */
    function isEditableContext(el) {
      if (!el) return false;
      if (document.body && document.body.isContentEditable) return true;
      // 向上找最近的 contenteditable='true'
      let cur = el;
      while (cur && cur !== document) {
        if (cur.isContentEditable) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    function init() {
      injectStyles();
      document.addEventListener("click", handleGlobalClick, true);
      document.addEventListener("paste", handleGlobalPaste, true);
      document.addEventListener("drop", handleGlobalDrop, true);
      document.addEventListener("dragover", handleGlobalDragover, true);
      // Escape 取消选中
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && selectedImg && !suspendDeselect) deselectImage();
      }, true);
      // 滚动时更新浮窗位置
      let scrollT = null;
      window.addEventListener("scroll", () => {
        if (selectedImg && popover) {
          clearTimeout(scrollT);
          scrollT = setTimeout(() => {
            renderPopover(selectedImg);
            // v1.11.3: handles 也跟着滚动
            renderHandles(selectedImg);
          }, 50);
        }
      }, true);
      console.log("[saver] ImageEditor v1.11.3 ready");
    }

    return { init, deselect: deselectImage };
  })();

  // ═══════════════════════════════════════════════════════════════════════════
  // v1.9.0: 块间距编辑器（BlockSpacingEditor）
  //   - ⌥ + click 任意块级元素 → 浮窗「上/下边距滑杆 + 4 预设 + 清除」
  //   - 方向键 ↑↓ 改 margin-top ±4px，←→ 改 margin-bottom ±4px
  //   - Esc / 点空白 退出选择
  //   - 🪄 一键规范节奏（4:8 间距律自动归一化）
  //   - 架构参考 ImageEditor IIFE
  // ═══════════════════════════════════════════════════════════════════════════
  const BlockSpacingEditor = (function () {
    let selectedBlock = null;
    let popover = null;
    let indicatorTop = null;
    let indicatorBottom = null;

    const BLOCK_TAGS = new Set([
      "DIV","SECTION","ARTICLE","ASIDE","HEADER","FOOTER","NAV","MAIN",
      "P","H1","H2","H3","H4","H5","H6",
      "UL","OL","LI","TABLE","FIGURE","BLOCKQUOTE","PRE","HR",
      "TR","TD","TH"
    ]);

    // 4:8 间距律档位
    const SPACING_SCALE = [0, 4, 8, 12, 16, 24, 32, 48, 64, 80, 120];

    function injectStyles() {
      if (document.getElementById("__dc_block_styles")) return;
      const s = document.createElement("style");
      s.id = "__dc_block_styles";
      s.textContent = `
        .__dc_block_selected {
          outline: 2px dashed #C9A961 !important;
          outline-offset: 4px !important;
          transition: outline-color 0.15s;
          position: relative;
        }
        .__dc_spacing_indicator {
          position: absolute;
          left: 0; right: 0;
          background: linear-gradient(90deg, rgba(201,169,97,0.22), rgba(201,169,97,0.06));
          pointer-events: none;
          z-index: 2147483638;
          display: flex;
          align-items: center;
          justify-content: center;
          color: rgba(201,169,97,0.95);
          font-size: 11px;
          font-weight: 700;
          letter-spacing: 1px;
          text-shadow: 0 1px 2px rgba(0,0,0,0.3);
          font-family: -apple-system, 'PingFang SC', sans-serif;
        }
        #__dc_block_popover {
          position: fixed;
          z-index: 2147483641;
          background: #1A1D23;
          border: 1px solid rgba(201,169,97,0.35);
          border-radius: 10px;
          padding: 16px 18px 14px;
          box-shadow: 0 12px 40px rgba(0,0,0,0.5);
          font-family: -apple-system, 'PingFang SC', sans-serif;
          color: #E5E7EB;
          min-width: 320px;
          max-height: 75vh;
          overflow-y: auto;
          animation: __dc_popIn 0.16s ease-out;
        }
        #__dc_block_popover .__dc_bp_head {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 12px;
          padding-bottom: 10px;
          border-bottom: 1px dashed rgba(201,169,97,0.2);
        }
        #__dc_block_popover .__dc_bp_title {
          font-size: 12px;
          font-weight: 700;
          color: #C9A961;
          letter-spacing: 1px;
        }
        #__dc_block_popover .__dc_bp_selector {
          font-size: 10px;
          color: rgba(255,255,255,0.45);
          font-family: 'SF Mono', Menlo, monospace;
          max-width: 200px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        #__dc_block_popover .__dc_bp_close {
          background: transparent;
          color: rgba(255,255,255,0.6);
          border: none;
          cursor: pointer;
          font-size: 14px;
          padding: 2px 6px;
          border-radius: 4px;
        }
        #__dc_block_popover .__dc_bp_close:hover {
          background: rgba(255,255,255,0.08);
          color: #fff;
        }
        #__dc_block_popover .__dc_bp_row {
          display: flex;
          align-items: center;
          gap: 10px;
          margin-bottom: 10px;
        }
        #__dc_block_popover .__dc_bp_label {
          font-size: 11px;
          color: rgba(255,255,255,0.7);
          min-width: 52px;
          font-weight: 600;
        }
        #__dc_block_popover .__dc_bp_slider {
          flex: 1;
          -webkit-appearance: none;
          appearance: none;
          height: 4px;
          background: rgba(255,255,255,0.12);
          border-radius: 2px;
          outline: none;
          cursor: pointer;
        }
        #__dc_block_popover .__dc_bp_slider::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 14px; height: 14px;
          background: #C9A961;
          border-radius: 50%;
          cursor: pointer;
          box-shadow: 0 2px 6px rgba(201,169,97,0.5);
        }
        #__dc_block_popover .__dc_bp_slider::-moz-range-thumb {
          width: 14px; height: 14px;
          background: #C9A961;
          border-radius: 50%;
          cursor: pointer;
          border: none;
        }
        #__dc_block_popover .__dc_bp_value {
          font-size: 12px;
          color: #C9A961;
          font-weight: 700;
          min-width: 46px;
          text-align: right;
          font-variant-numeric: tabular-nums;
        }
        #__dc_block_popover .__dc_bp_presets {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 6px;
          margin: 10px 0 8px;
        }
        #__dc_block_popover .__dc_bp_preset {
          background: rgba(255,255,255,0.05);
          color: rgba(255,255,255,0.75);
          border: 1px solid rgba(255,255,255,0.1);
          padding: 6px 4px;
          font-size: 11px;
          font-weight: 600;
          border-radius: 5px;
          cursor: pointer;
          transition: all 0.12s;
        }
        #__dc_block_popover .__dc_bp_preset:hover {
          background: rgba(201,169,97,0.15);
          border-color: rgba(201,169,97,0.4);
          color: #C9A961;
        }
        #__dc_block_popover .__dc_bp_preset.active {
          background: rgba(201,169,97,0.2);
          border-color: #C9A961;
          color: #C9A961;
        }
        #__dc_block_popover .__dc_bp_actions {
          display: flex;
          gap: 8px;
          margin-top: 10px;
          padding-top: 10px;
          border-top: 1px dashed rgba(255,255,255,0.08);
        }
        #__dc_block_popover .__dc_bp_btn {
          flex: 1;
          background: rgba(255,255,255,0.05);
          color: rgba(255,255,255,0.75);
          border: 1px solid rgba(255,255,255,0.12);
          padding: 7px 8px;
          font-size: 11px;
          font-weight: 600;
          border-radius: 5px;
          cursor: pointer;
          transition: all 0.12s;
        }
        #__dc_block_popover .__dc_bp_btn:hover {
          background: rgba(201,169,97,0.12);
          border-color: rgba(201,169,97,0.35);
          color: #C9A961;
        }
        #__dc_block_popover .__dc_bp_btn.primary {
          background: linear-gradient(135deg, rgba(201,169,97,0.2), rgba(201,169,97,0.08));
          border-color: rgba(201,169,97,0.5);
          color: #C9A961;
        }
        #__dc_block_popover .__dc_bp_tip {
          font-size: 10px;
          color: rgba(255,255,255,0.35);
          margin-top: 8px;
          text-align: center;
          line-height: 1.5;
        }
        #__dc_block_popover .__dc_bp_tip kbd {
          background: rgba(255,255,255,0.1);
          padding: 1px 5px;
          border-radius: 3px;
          font-family: 'SF Mono', Menlo, monospace;
          font-size: 9.5px;
          color: rgba(255,255,255,0.7);
        }
        /* 规范节奏预览对话框 */
        #__dc_rhythm_modal {
          position: fixed;
          top: 0; left: 0; right: 0; bottom: 0;
          z-index: 2147483646;
          background: rgba(10,15,26,0.75);
          backdrop-filter: blur(8px);
          display: flex;
          align-items: center;
          justify-content: center;
          animation: __dc_popIn 0.18s;
          font-family: -apple-system, 'PingFang SC', sans-serif;
        }
        #__dc_rhythm_modal .__dc_rhythm_box {
          background: #1A1D23;
          border: 1px solid rgba(201,169,97,0.4);
          border-radius: 14px;
          padding: 24px 28px;
          width: 560px;
          max-height: 80vh;
          overflow: auto;
          color: #E5E7EB;
          box-shadow: 0 24px 60px rgba(0,0,0,0.6);
        }
        #__dc_rhythm_modal h3 {
          font-size: 18px;
          margin: 0 0 6px;
          color: #C9A961;
          font-weight: 900;
        }
        #__dc_rhythm_modal .__dc_rhythm_sub {
          font-size: 12px;
          color: rgba(255,255,255,0.55);
          margin-bottom: 16px;
          line-height: 1.5;
        }
        #__dc_rhythm_modal .__dc_rhythm_stats {
          background: rgba(255,255,255,0.04);
          border: 1px solid rgba(255,255,255,0.08);
          border-radius: 8px;
          padding: 12px 14px;
          margin-bottom: 14px;
          font-size: 12px;
          line-height: 1.8;
        }
        #__dc_rhythm_modal .__dc_rhythm_stats .hl {
          color: #C9A961;
          font-weight: 700;
        }
        #__dc_rhythm_modal .__dc_rhythm_diff {
          background: rgba(0,0,0,0.25);
          border: 1px solid rgba(255,255,255,0.08);
          border-radius: 8px;
          padding: 10px 12px;
          font-family: 'SF Mono', Menlo, monospace;
          font-size: 11px;
          line-height: 1.7;
          max-height: 260px;
          overflow: auto;
          margin-bottom: 16px;
        }
        #__dc_rhythm_modal .__dc_rhythm_row {
          display: flex;
          gap: 10px;
          padding: 2px 0;
          color: rgba(255,255,255,0.75);
        }
        #__dc_rhythm_modal .__dc_rhythm_row .tag {
          color: rgba(255,255,255,0.4);
          min-width: 70px;
        }
        #__dc_rhythm_modal .__dc_rhythm_row .from { color: rgba(252,165,165,0.85); min-width: 50px; text-align: right;}
        #__dc_rhythm_modal .__dc_rhythm_row .arrow { color: rgba(255,255,255,0.4); }
        #__dc_rhythm_modal .__dc_rhythm_row .to { color: rgba(110,231,183,0.95); font-weight: 700; min-width: 50px;}
        #__dc_rhythm_modal .__dc_rhythm_actions {
          display: flex;
          gap: 10px;
          justify-content: flex-end;
        }
        #__dc_rhythm_modal .__dc_rhythm_btn {
          background: rgba(255,255,255,0.06);
          color: rgba(255,255,255,0.75);
          border: 1px solid rgba(255,255,255,0.14);
          padding: 8px 18px;
          font-size: 13px;
          font-weight: 600;
          border-radius: 6px;
          cursor: pointer;
          transition: all 0.12s;
        }
        #__dc_rhythm_modal .__dc_rhythm_btn:hover { border-color: rgba(201,169,97,0.5); color: #C9A961;}
        #__dc_rhythm_modal .__dc_rhythm_btn.primary {
          background: linear-gradient(135deg, #C9A961, #D4A85A);
          color: #111;
          border-color: #C9A961;
        }
        #__dc_rhythm_modal .__dc_rhythm_btn.primary:hover {
          box-shadow: 0 4px 16px rgba(201,169,97,0.4);
        }
      `;
      document.head.appendChild(s);
    }

    function findBlockAncestor(el) {
      while (el && el !== document.body && el !== document.documentElement) {
        if (el.nodeType === 1 && BLOCK_TAGS.has(el.tagName) && el.offsetHeight > 0) {
          return el;
        }
        el = el.parentElement;
      }
      return null;
    }

    /** 可读的 selector（给用户看，不是真用来查询） */
    function describeElement(el) {
      if (!el) return "";
      let s = el.tagName.toLowerCase();
      if (el.id) s += "#" + el.id;
      if (el.className && typeof el.className === "string") {
        const cls = el.className.split(/\s+/).filter(c => c && !c.startsWith("__dc_")).slice(0, 2);
        if (cls.length) s += "." + cls.join(".");
      }
      return s;
    }

    /** 读取元素当前实际 margin（优先 inline，回退计算样式） */
    function readMargin(el, which) {
      const inline = el.style[which === "top" ? "marginTop" : "marginBottom"];
      if (inline) return parseInt(inline, 10) || 0;
      const computed = getComputedStyle(el)[which === "top" ? "marginTop" : "marginBottom"];
      return parseInt(computed, 10) || 0;
    }

    function applyMargin(el, which, px) {
      if (!el) return;
      const prop = which === "top" ? "marginTop" : "marginBottom";
      if (px === null || px === undefined) {
        el.style[prop] = "";
      } else {
        el.style[prop] = px + "px";
      }
      updateIndicators();
    }

    function updateIndicators() {
      if (!selectedBlock) return;
      const rect = selectedBlock.getBoundingClientRect();
      const mt = readMargin(selectedBlock, "top");
      const mb = readMargin(selectedBlock, "bottom");
      if (!indicatorTop) {
        indicatorTop = document.createElement("div");
        indicatorTop.className = "__dc_spacing_indicator";
        document.body.appendChild(indicatorTop);
      }
      if (!indicatorBottom) {
        indicatorBottom = document.createElement("div");
        indicatorBottom.className = "__dc_spacing_indicator";
        document.body.appendChild(indicatorBottom);
      }
      indicatorTop.style.left = (rect.left + window.scrollX) + "px";
      indicatorTop.style.top = (rect.top + window.scrollY - mt) + "px";
      indicatorTop.style.width = rect.width + "px";
      indicatorTop.style.height = Math.max(mt, 0) + "px";
      indicatorTop.textContent = mt > 14 ? `↑ ${mt}px` : "";
      indicatorTop.style.display = mt > 0 ? "flex" : "none";

      indicatorBottom.style.left = (rect.left + window.scrollX) + "px";
      indicatorBottom.style.top = (rect.bottom + window.scrollY) + "px";
      indicatorBottom.style.width = rect.width + "px";
      indicatorBottom.style.height = Math.max(mb, 0) + "px";
      indicatorBottom.textContent = mb > 14 ? `↓ ${mb}px` : "";
      indicatorBottom.style.display = mb > 0 ? "flex" : "none";
    }

    function removeIndicators() {
      if (indicatorTop) { indicatorTop.remove(); indicatorTop = null; }
      if (indicatorBottom) { indicatorBottom.remove(); indicatorBottom = null; }
    }

    function buildPopover() {
      const pop = document.createElement("div");
      pop.id = "__dc_block_popover";
      pop.innerHTML = `
        <div class="__dc_bp_head">
          <div>
            <div class="__dc_bp_title">📐 块间距</div>
            <div class="__dc_bp_selector" id="__dc_bp_sel"></div>
          </div>
          <button class="__dc_bp_close" id="__dc_bp_close">✕</button>
        </div>
        <div class="__dc_bp_row">
          <span class="__dc_bp_label">上边距</span>
          <input type="range" class="__dc_bp_slider" id="__dc_bp_mt" min="0" max="120" step="4" value="0">
          <span class="__dc_bp_value" id="__dc_bp_mt_val">0px</span>
        </div>
        <div class="__dc_bp_row">
          <span class="__dc_bp_label">下边距</span>
          <input type="range" class="__dc_bp_slider" id="__dc_bp_mb" min="0" max="120" step="4" value="0">
          <span class="__dc_bp_value" id="__dc_bp_mb_val">0px</span>
        </div>
        <div class="__dc_bp_presets">
          <button class="__dc_bp_preset" data-mt="8" data-mb="8">紧凑<br><span style="font-size:9px;opacity:0.6">8/8</span></button>
          <button class="__dc_bp_preset" data-mt="16" data-mb="16">默认<br><span style="font-size:9px;opacity:0.6">16/16</span></button>
          <button class="__dc_bp_preset" data-mt="40" data-mb="40">宽松<br><span style="font-size:9px;opacity:0.6">40/40</span></button>
          <button class="__dc_bp_preset" data-mt="80" data-mb="80">极宽<br><span style="font-size:9px;opacity:0.6">80/80</span></button>
        </div>
        <div class="__dc_bp_actions">
          <button class="__dc_bp_btn" id="__dc_bp_reset">↺ 恢复原始</button>
          <button class="__dc_bp_btn primary" id="__dc_bp_rhythm">🪄 规范全文节奏</button>
        </div>
        <div class="__dc_bp_tip">
          <kbd>↑</kbd> <kbd>↓</kbd> 上边距 ±4 · <kbd>←</kbd> <kbd>→</kbd> 下边距 ±4 · <kbd>Esc</kbd> 退出
        </div>
      `;
      document.body.appendChild(pop);

      // 事件绑定
      const mt = pop.querySelector("#__dc_bp_mt");
      const mb = pop.querySelector("#__dc_bp_mb");
      const mtVal = pop.querySelector("#__dc_bp_mt_val");
      const mbVal = pop.querySelector("#__dc_bp_mb_val");

      mt.addEventListener("input", (e) => {
        const v = parseInt(e.target.value, 10);
        applyMargin(selectedBlock, "top", v);
        mtVal.textContent = v + "px";
        markDirty();
        refreshPresetActive();
      });
      mb.addEventListener("input", (e) => {
        const v = parseInt(e.target.value, 10);
        applyMargin(selectedBlock, "bottom", v);
        mbVal.textContent = v + "px";
        markDirty();
        refreshPresetActive();
      });

      pop.querySelectorAll(".__dc_bp_preset").forEach(btn => {
        btn.addEventListener("mousedown", e => e.preventDefault());
        btn.addEventListener("click", () => {
          const mtv = parseInt(btn.dataset.mt, 10);
          const mbv = parseInt(btn.dataset.mb, 10);
          applyMargin(selectedBlock, "top", mtv);
          applyMargin(selectedBlock, "bottom", mbv);
          syncSlidersFromBlock();
          markDirty();
          refreshPresetActive();
        });
      });

      pop.querySelector("#__dc_bp_close").addEventListener("click", deselectBlock);
      pop.querySelector("#__dc_bp_reset").addEventListener("click", () => {
        if (!selectedBlock) return;
        selectedBlock.style.removeProperty("margin-top");
        selectedBlock.style.removeProperty("margin-bottom");
        syncSlidersFromBlock();
        updateIndicators();
        markDirty();
        toast("已恢复原 CSS 间距");
      });
      pop.querySelector("#__dc_bp_rhythm").addEventListener("click", openRhythmModal);

      return pop;
    }

    function refreshPresetActive() {
      if (!popover || !selectedBlock) return;
      const mt = readMargin(selectedBlock, "top");
      const mb = readMargin(selectedBlock, "bottom");
      popover.querySelectorAll(".__dc_bp_preset").forEach(btn => {
        const matched = parseInt(btn.dataset.mt, 10) === mt && parseInt(btn.dataset.mb, 10) === mb;
        btn.classList.toggle("active", matched);
      });
    }

    function syncSlidersFromBlock() {
      if (!popover || !selectedBlock) return;
      const mt = Math.min(120, readMargin(selectedBlock, "top"));
      const mb = Math.min(120, readMargin(selectedBlock, "bottom"));
      popover.querySelector("#__dc_bp_mt").value = mt;
      popover.querySelector("#__dc_bp_mb").value = mb;
      popover.querySelector("#__dc_bp_mt_val").textContent = mt + "px";
      popover.querySelector("#__dc_bp_mb_val").textContent = mb + "px";
    }

    function positionPopover() {
      if (!popover || !selectedBlock) return;
      const rect = selectedBlock.getBoundingClientRect();
      const popW = popover.offsetWidth;
      const popH = popover.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      // 优先右上角
      let left = rect.right - popW;
      let top = rect.top - popH - 10;
      // 越界兜底
      if (top < 10) top = rect.bottom + 10;
      if (top + popH > vh - 10) top = vh - popH - 10;
      if (left < 10) left = 10;
      if (left + popW > vw - 10) left = vw - popW - 10;
      popover.style.left = left + "px";
      popover.style.top = top + "px";
    }

    function selectBlock(el) {
      deselectBlock();
      if (!el) return;
      selectedBlock = el;
      el.classList.add("__dc_block_selected");
      if (!popover) popover = buildPopover();
      popover.style.display = "block";
      popover.querySelector("#__dc_bp_sel").textContent = describeElement(el);
      syncSlidersFromBlock();
      refreshPresetActive();
      positionPopover();
      updateIndicators();
    }

    function deselectBlock() {
      if (selectedBlock) {
        selectedBlock.classList.remove("__dc_block_selected");
        selectedBlock = null;
      }
      // v1.17.4: 彻底移除 popover（而非隐藏），防止多次选中后多个 popover 累积在 DOM 里
      if (popover) { try { popover.remove(); } catch (_) {} popover = null; }
      removeIndicators();
    }

    // ─── 🪄 规范节奏引擎 ───────────────────────────────────────────────────
    /**
     * 扫描可见块元素，按标签/角色分档，给出规范化建议。
     * 节奏律（4:8 间距律）：
     *   H1/H2        → 上下各 64/32
     *   H3/H4        → 上下各 32/16
     *   section/article → 上 48, 下 24
     *   p/li         → 上下 0/12（依赖容器间距）
     *   table/figure → 上下 24/24
     *   hr           → 上下 32/32
     */
    const RHYTHM_RULES = [
      { match: el => /^H[12]$/.test(el.tagName), label: "一级标题", mt: 64, mb: 32 },
      { match: el => /^H[34]$/.test(el.tagName), label: "二级标题", mt: 32, mb: 16 },
      { match: el => /^H[56]$/.test(el.tagName), label: "小标题", mt: 24, mb: 12 },
      { match: el => el.tagName === "SECTION" || el.tagName === "ARTICLE",
        label: "章节", mt: 48, mb: 24 },
      { match: el => el.tagName === "HR", label: "分隔线", mt: 32, mb: 32 },
      { match: el => el.tagName === "TABLE" || el.tagName === "FIGURE",
        label: "表格/图表", mt: 24, mb: 24 },
      { match: el => el.tagName === "BLOCKQUOTE" || el.tagName === "PRE",
        label: "引用/代码", mt: 20, mb: 20 },
      { match: el => el.tagName === "P", label: "段落", mt: 0, mb: 16 },
      { match: el => el.tagName === "UL" || el.tagName === "OL",
        label: "列表", mt: 12, mb: 16 },
    ];

    function analyzeRhythm() {
      const all = document.body.querySelectorAll(
        "section, article, header, footer, h1, h2, h3, h4, h5, h6, p, ul, ol, table, figure, blockquote, pre, hr"
      );
      const plan = [];
      all.forEach(el => {
        // 跳过不可见 / 我们自己的注入
        if (!el.offsetHeight && !el.offsetWidth) return;
        if (el.id && el.id.startsWith("__dc_")) return;
        if (el.closest("#__dc_toolbar, #__dc_block_popover, #__dc_rhythm_modal")) return;
        if (el.closest(".__dc_spacing_indicator")) return;
        const rule = RHYTHM_RULES.find(r => r.match(el));
        if (!rule) return;
        const curMt = readMargin(el, "top");
        const curMb = readMargin(el, "bottom");
        if (curMt === rule.mt && curMb === rule.mb) return; // 已规范
        plan.push({
          el,
          label: rule.label,
          selector: describeElement(el),
          fromMt: curMt,
          fromMb: curMb,
          toMt: rule.mt,
          toMb: rule.mb,
        });
      });
      return plan;
    }

    function openRhythmModal() {
      const plan = analyzeRhythm();
      closeRhythmModal();

      const modal = document.createElement("div");
      modal.id = "__dc_rhythm_modal";

      const diffRows = plan.slice(0, 80).map(item => `
        <div class="__dc_rhythm_row">
          <span class="tag">${escapeHtml(item.label)}</span>
          <span style="flex:1;opacity:0.55;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(item.selector)}</span>
          <span class="from">${item.fromMt}/${item.fromMb}</span>
          <span class="arrow">→</span>
          <span class="to">${item.toMt}/${item.toMb}</span>
        </div>
      `).join("") || '<div style="padding:16px;text-align:center;color:rgba(255,255,255,0.5);font-size:12px">✨ 已经很规范了，无需调整</div>';

      const more = plan.length > 80 ? `<div style="padding:6px 0;text-align:center;color:rgba(255,255,255,0.4);font-size:10px">...另有 ${plan.length - 80} 条未列出</div>` : "";

      modal.innerHTML = `
        <div class="__dc_rhythm_box">
          <h3>🪄 规范全文节奏</h3>
          <div class="__dc_rhythm_sub">
            按 4:8 间距律（Design System）自动归一化所有块元素的上下边距。<br>
            规则：H1/H2 = 64/32 · H3/H4 = 32/16 · section = 48/24 · p = 0/16 · table = 24/24
          </div>
          <div class="__dc_rhythm_stats">
            扫描到 <span class="hl">${plan.length}</span> 处需规范的间距
            · 标签分布：<span class="hl">${plan.filter(p => /标题/.test(p.label)).length}</span> 标题
            · <span class="hl">${plan.filter(p => p.label === "段落").length}</span> 段落
            · <span class="hl">${plan.filter(p => p.label === "章节").length}</span> 章节
          </div>
          <div class="__dc_rhythm_diff">${diffRows}${more}</div>
          <div class="__dc_rhythm_actions">
            <button class="__dc_rhythm_btn" id="__dc_rhythm_cancel">取消</button>
            <button class="__dc_rhythm_btn primary" id="__dc_rhythm_apply" ${plan.length === 0 ? "disabled" : ""}>
              ${plan.length === 0 ? "无需应用" : `✓ 应用到 ${plan.length} 处`}
            </button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);

      modal.querySelector("#__dc_rhythm_cancel").addEventListener("click", closeRhythmModal);
      modal.querySelector("#__dc_rhythm_apply").addEventListener("click", () => {
        plan.forEach(item => {
          item.el.style.marginTop = item.toMt + "px";
          item.el.style.marginBottom = item.toMb + "px";
        });
        markDirty();
        closeRhythmModal();
        toast(`✨ 已规范 ${plan.length} 处间距`);
        if (selectedBlock) {
          syncSlidersFromBlock();
          updateIndicators();
        }
      });
      modal.addEventListener("click", e => {
        if (e.target === modal) closeRhythmModal();
      });
    }

    function closeRhythmModal() {
      const m = document.getElementById("__dc_rhythm_modal");
      if (m) m.remove();
    }

    function escapeHtml(s) {
      return (s || "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
    }

    // ─── 事件处理 ───────────────────────────────────────────────────────────
    function onClick(e) {
      // 仅在 ⌥/Alt + 普通点击时触发
      if (!e.altKey) return;
      // 忽略工具栏/浮窗/弹窗内部点击
      if (e.target.closest(
        "#__dc_toolbar, #__dc_block_popover, #__dc_img_popover, #__dc_color_palette, #__dc_rhythm_modal, .__dc_anno_pop, .__dc_spacing_indicator"
      )) return;
      if (!isEditableContext(e.target)) return;
      const block = findBlockAncestor(e.target);
      if (!block) return;
      e.preventDefault();
      e.stopPropagation();
      selectBlock(block);
    }

    function onKeyDown(e) {
      if (!selectedBlock) return;
      if (e.key === "Escape") {
        e.preventDefault();
        deselectBlock();
        return;
      }
      // 方向键微调（忽略输入框内的按键）
      const tgt = e.target;
      if (tgt && (tgt.tagName === "INPUT" || tgt.tagName === "TEXTAREA")) return;
      let handled = false;
      if (e.key === "ArrowUp") {
        const v = Math.min(120, readMargin(selectedBlock, "top") + 4);
        applyMargin(selectedBlock, "top", v);
        handled = true;
      } else if (e.key === "ArrowDown") {
        const v = Math.max(0, readMargin(selectedBlock, "top") - 4);
        applyMargin(selectedBlock, "top", v);
        handled = true;
      } else if (e.key === "ArrowRight") {
        const v = Math.min(120, readMargin(selectedBlock, "bottom") + 4);
        applyMargin(selectedBlock, "bottom", v);
        handled = true;
      } else if (e.key === "ArrowLeft") {
        const v = Math.max(0, readMargin(selectedBlock, "bottom") - 4);
        applyMargin(selectedBlock, "bottom", v);
        handled = true;
      }
      if (handled) {
        e.preventDefault();
        syncSlidersFromBlock();
        refreshPresetActive();
        markDirty();
      }
    }

    /** 工具栏的 📐 按钮兜底入口（给鼠标用户） */
    function enterBlockModeHint() {
      toast("按住 ⌥ 再点击要调整的块");
    }

    function init() {
      injectStyles();
      document.addEventListener("click", onClick, true);
      document.addEventListener("keydown", onKeyDown, true);
      // 滚动/缩放时重新定位
      document.addEventListener("scroll", () => {
        if (selectedBlock) {
          positionPopover();
          updateIndicators();
        }
      }, true);
      window.addEventListener("resize", () => {
        if (selectedBlock) {
          positionPopover();
          updateIndicators();
        }
      });
      console.log("[saver] BlockSpacingEditor v1.9.0 ready");
    }

    return { init, enterBlockModeHint, deselect: deselectBlock };
  })();

  // ═══════════════════════════════════════════════════════════════════════════
  // v1.11.4: 元素位置微调（ElementPositioner）
  //   - Cmd/Ctrl + 长按 300ms 任意元素 → 浮窗（方向键/按钮/数字输入调 transform）
  //   - 方向键 ±1px，Shift+方向 ±10px
  //   - 用 transform: translate(X, Y) 不改 margin/padding，不破坏布局流
  //   - 兼容已有 transform（保留 rotate/scale 等其他变换）
  //   - 架构参考 BlockSpacingEditor IIFE
  // ═══════════════════════════════════════════════════════════════════════════
  const ElementPositioner = (function () {
    let selectedEl = null;
    let popover = null;
    let pressTimer = null;

    // v1.14.x: parseTransform / applyTransform 已提升为模块级共享 helper
    //          （供 ImageEditor 自由定位复用），此处调用点不变，直接走外层定义。

    function injectStyles() {
      if (document.getElementById("__dc_pos_styles")) return;
      const s = document.createElement("style");
      s.id = "__dc_pos_styles";
      s.textContent = `
        .__dc_pos_selected {
          outline: 2px dashed #3B82F6 !important;
          outline-offset: 3px !important;
          position: relative !important;
          z-index: 999999 !important;
          cursor: move !important;
        }
        /* 拖动期间用 isolation 创建独立 stacking context，避免被同 context 的后续元素 paint 在上面 */
        body.__dc_pos_dragging .__dc_pos_selected {
          z-index: 999999;
          isolation: isolate;
        }
        body.__dc_pos_dragging,
        body.__dc_pos_dragging * {
          cursor: grabbing !important;
          user-select: none !important;
        }
        #__dc_pos_popover {
          position: fixed;
          z-index: 2147483641;
          background: linear-gradient(135deg, #1E3A8A, #1E40AF);
          color: #fff;
          padding: 12px;
          border-radius: 10px;
          border: 1px solid rgba(96,165,250,0.4);
          box-shadow: 0 12px 32px rgba(0,0,0,0.5);
          font: 12px -apple-system, "PingFang SC", sans-serif;
          width: 280px;
          animation: __dc_pos_popin .15s ease-out;
        }
        @keyframes __dc_pos_popin { from{opacity:0;transform:translateY(-4px)} to{opacity:1;transform:none} }
        #__dc_pos_popover .__dc_pos_head {
          display: flex; justify-content: space-between; align-items: center;
          margin-bottom: 10px; padding-bottom: 8px;
          border-bottom: 1px solid rgba(255,255,255,0.12);
        }
        #__dc_pos_popover .__dc_pos_title {
          font-weight: 600; font-size: 13px;
        }
        #__dc_pos_popover .__dc_pos_target {
          color: #93C5FD; font-family: "SF Mono", Menlo, monospace;
          font-size: 10.5px; margin-top: 2px;
        }
        #__dc_pos_popover .__dc_pos_close {
          background: transparent; border: 0; color: #fff;
          font-size: 16px; cursor: pointer; padding: 2px 6px;
          opacity: 0.7;
        }
        #__dc_pos_popover .__dc_pos_close:hover { opacity: 1; }
        #__dc_pos_popover .__dc_pos_dpad {
          display: grid; grid-template-columns: repeat(3, 1fr);
          gap: 4px; margin-bottom: 10px;
        }
        #__dc_pos_popover .__dc_pos_dpad button {
          background: rgba(255,255,255,0.08);
          color: #E5E7EB; border: 1px solid rgba(255,255,255,0.12);
          border-radius: 6px; padding: 8px; cursor: pointer;
          font-size: 14px; transition: all 0.1s;
        }
        #__dc_pos_popover .__dc_pos_dpad button:hover {
          background: rgba(96,165,250,0.25); border-color: #60A5FA;
        }
        #__dc_pos_popover .__dc_pos_dpad button:disabled {
          opacity: 0.3; cursor: default;
        }
        #__dc_pos_popover .__dc_pos_inputs {
          display: flex; gap: 8px; margin-bottom: 10px;
        }
        #__dc_pos_popover .__dc_pos_inputs label {
          flex: 1; display: flex; align-items: center; gap: 6px;
        }
        #__dc_pos_popover .__dc_pos_inputs span {
          color: #93C5FD; font-weight: 600; font-size: 11px;
        }
        #__dc_pos_popover .__dc_pos_inputs input {
          flex: 1; min-width: 0;
          background: rgba(0,0,0,0.25); color: #fff;
          border: 1px solid rgba(255,255,255,0.14);
          border-radius: 4px; padding: 4px 6px;
          font-size: 12px; font-family: "SF Mono", Menlo, monospace;
        }
        #__dc_pos_popover .__dc_pos_actions {
          display: flex; gap: 8px;
        }
        #__dc_pos_popover .__dc_pos_actions button {
          flex: 1; padding: 6px;
          background: rgba(255,255,255,0.08); color: #E5E7EB;
          border: 1px solid rgba(255,255,255,0.14);
          border-radius: 4px; cursor: pointer; font-size: 11.5px;
          transition: all 0.1s;
        }
        #__dc_pos_popover .__dc_pos_actions button:hover {
          background: rgba(255,255,255,0.18); border-color: #93C5FD;
        }
        #__dc_pos_popover .__dc_pos_hint {
          margin-top: 8px; padding-top: 8px;
          border-top: 1px solid rgba(255,255,255,0.1);
          color: #93C5FD; font-size: 10.5px; line-height: 1.5;
        }
        #__dc_pos_popover .__dc_pos_hint kbd {
          background: rgba(255,255,255,0.12); padding: 1px 5px;
          border-radius: 3px; font-size: 10px;
          font-family: "SF Mono", Menlo, monospace;
        }
        /* v1.14.x: 位置调整后的"已记录"反馈条（默认折叠，触发时展开 2.8s） */
        #__dc_pos_popover .__dc_pos_saved {
          overflow: hidden; opacity: 0;
          max-height: 0; margin-top: 0; padding: 0 9px;
          background: rgba(16,185,129,0.14);
          border: 1px solid rgba(16,185,129,0.4);
          border-radius: 6px;
          color: #6EE7B7; font-size: 11px; line-height: 1.5;
          transition: opacity .18s ease, max-height .18s ease, margin-top .18s ease, padding .18s ease;
        }
        #__dc_pos_popover .__dc_pos_saved.__dc_pos_saved_show {
          opacity: 1; max-height: 90px; margin-top: 8px; padding: 7px 9px;
        }
        #__dc_pos_popover .__dc_pos_saved b {
          color: #A7F3D0; font-family: "SF Mono", Menlo, monospace;
        }
        #__dc_pos_popover .__dc_pos_saved_sub { color: #93C5FD; font-size: 10px; }
      `;
      document.head.appendChild(s);
    }

    function selectElement(el) {
      deselectElement();
      selectedEl = el;
      el.classList.add("__dc_pos_selected");
      el.addEventListener("mousedown", onSelectedElMouseDown, true);
      renderPopover(el);
    }

    function deselectElement() {
      if (selectedEl) {
        selectedEl.classList.remove("__dc_pos_selected");
        try { selectedEl.removeEventListener("mousedown", onSelectedElMouseDown, true); } catch (_) {}
      }
      selectedEl = null;
      if (popover) { popover.remove(); popover = null; }
    }

    // 选中状态下，鼠标按住元素本身即可拖动（实时改 transform: translate）
    function onSelectedElMouseDown(e) {
      if (!selectedEl || e.button !== 0) return;
      // 在浮窗内点击不触发拖动（避免误拦输入框）
      if (e.target.closest && e.target.closest("#__dc_pos_popover")) return;
      e.preventDefault();
      e.stopPropagation();
      startDrag(e);
    }

    function startDrag(e) {
      if (!selectedEl) return;
      const startX = e.clientX, startY = e.clientY;
      const cur = parseTransform(selectedEl);
      const startTx = cur.tx, startTy = cur.ty;
      const others = cur.others;
      document.body.classList.add("__dc_pos_dragging");
      // 临时解除祖先链上的 overflow 裁切，让被拖元素溢出父容器后仍可见
      liftAncestorOverflow(selectedEl);
      let moved = false;

      function onMove(ev) {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!moved && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) moved = true;
        if (!moved) return;
        const newTx = startTx + dx;
        const newTy = startTy + dy;
        applyTransform(selectedEl, newTx, newTy, others);
        // 实时同步到浮窗 X/Y 输入框
        const xIn = document.getElementById("__dc_pos_x");
        const yIn = document.getElementById("__dc_pos_y");
        if (xIn) xIn.value = Math.round(newTx);
        if (yIn) yIn.value = Math.round(newTy);
      }
      function onUp() {
        document.removeEventListener("mousemove", onMove, true);
        document.removeEventListener("mouseup", onUp, true);
        document.body.classList.remove("__dc_pos_dragging");
        // 还原祖先 overflow
        restoreAncestorOverflow();
        if (moved) {
          try { markDirty && markDirty(); } catch (_) {}
          const fin = parseTransform(selectedEl);
          flashPosSaved(fin.tx, fin.ty);
        }
      }
      document.addEventListener("mousemove", onMove, true);
      document.addEventListener("mouseup", onUp, true);
    }

    // —— 祖先 overflow 临时解除（仅拖动期间），让元素能溢出父容器显示 ——
    let savedAncestorStyles = [];
    function liftAncestorOverflow(el) {
      savedAncestorStyles = [];
      const CLIP = ["hidden", "clip", "auto", "scroll"];
      let cur = el.parentElement;
      while (cur && cur !== document.body && cur !== document.documentElement) {
        const cs = getComputedStyle(cur);
        if (CLIP.includes(cs.overflow) || CLIP.includes(cs.overflowX) || CLIP.includes(cs.overflowY)) {
          savedAncestorStyles.push({
            el: cur,
            overflow: cur.style.overflow,
            overflowX: cur.style.overflowX,
            overflowY: cur.style.overflowY,
            zIndex: cur.style.zIndex,
          });
          cur.style.overflow = "visible";
          cur.style.overflowX = "visible";
          cur.style.overflowY = "visible";
        }
        cur = cur.parentElement;
      }
    }

    function restoreAncestorOverflow() {
      savedAncestorStyles.forEach(s => {
        try {
          s.el.style.overflow = s.overflow;
          s.el.style.overflowX = s.overflowX;
          s.el.style.overflowY = s.overflowY;
          s.el.style.zIndex = s.zIndex;
        } catch (_) {}
      });
      savedAncestorStyles = [];
    }

    function describeEl(el) {
      const tag = el.tagName.toLowerCase();
      const id = el.id ? `#${el.id}` : "";
      const cls = el.className && typeof el.className === "string"
        ? "." + el.className.split(/\s+/).filter(c => c && !c.startsWith("__dc_")).slice(0, 2).join(".")
        : "";
      let s = tag + id + cls;
      if (s.length > 40) s = s.slice(0, 38) + "…";
      return s;
    }

    function renderPopover(el) {
      if (popover) popover.remove();
      const { tx, ty, others } = parseTransform(el);

      popover = document.createElement("div");
      popover.id = "__dc_pos_popover";
      // 右上角悬浮（避开元素本体）
      popover.style.top = "70px";
      popover.style.right = "16px";
      popover.innerHTML = `
        <div class="__dc_pos_head">
          <div>
            <div class="__dc_pos_title">📐 位置微调</div>
            <div class="__dc_pos_target">${describeEl(el)}</div>
          </div>
          <button class="__dc_pos_close" title="关闭 (Esc)">✕</button>
        </div>
        <div class="__dc_pos_dpad">
          <button disabled></button>
          <button data-dir="up" title="上移 (↑ / Shift+↑ 大档位)">↑</button>
          <button disabled></button>
          <button data-dir="left" title="左移">←</button>
          <button data-dir="reset" title="重置位置 (R)">⌖</button>
          <button data-dir="right" title="右移">→</button>
          <button disabled></button>
          <button data-dir="down" title="下移">↓</button>
          <button disabled></button>
        </div>
        <div class="__dc_pos_inputs">
          <label><span>X</span><input type="number" id="__dc_pos_x" value="${tx}" step="1"></label>
          <label><span>Y</span><input type="number" id="__dc_pos_y" value="${ty}" step="1"></label>
        </div>
        <div class="__dc_pos_actions">
          <button id="__dc_pos_apply">应用 X/Y</button>
          <button id="__dc_pos_clear">🗑 清除位置偏移</button>
        </div>
        <div class="__dc_pos_saved" id="__dc_pos_saved"></div>
        <div class="__dc_pos_hint">
          <kbd>↑↓←→</kbd> 1px · <kbd>Shift+方向</kbd> 10px · <kbd>R</kbd> 重置 · <kbd>Esc</kbd> 退出
          <br><kbd>🖱 按住元素拖动</kbd> 大范围快速移动
        </div>
      `;
      document.body.appendChild(popover);

      // 方向键盘按钮
      popover.querySelector(".__dc_pos_dpad").addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-dir]");
        if (!btn) return;
        e.stopPropagation();
        const dir = btn.dataset.dir;
        nudge(dir, false);
      });

      // X/Y 输入
      const xIn = popover.querySelector("#__dc_pos_x");
      const yIn = popover.querySelector("#__dc_pos_y");
      function applyFromInputs() {
        const x = parseFloat(xIn.value) || 0;
        const y = parseFloat(yIn.value) || 0;
        const cur = parseTransform(el);
        applyTransform(el, x, y, cur.others);
        try { markDirty && markDirty(); } catch (_) {}
        flashPosSaved(x, y);
      }
      xIn.addEventListener("change", applyFromInputs);
      yIn.addEventListener("change", applyFromInputs);
      popover.querySelector("#__dc_pos_apply").addEventListener("click", applyFromInputs);

      // 清除
      popover.querySelector("#__dc_pos_clear").addEventListener("click", () => {
        const cur = parseTransform(el);
        applyTransform(el, 0, 0, cur.others);
        xIn.value = "0";
        yIn.value = "0";
        try { markDirty && markDirty(); } catch (_) {}
        flashPosSaved(0, 0);
      });

      // 关闭
      popover.querySelector(".__dc_pos_close").addEventListener("click", () => {
        deselectElement();
      });
    }

    // v1.14.x: 位置调整后的明确可见反馈——解决"调完不知道有没有保存成功"。
    //   在浮窗内闪出"✓ 位置已记录 X/Y"，并说明已自动缓存为草稿快照（区别于写回原文件）。
    function flashPosSaved(tx, ty) {
      const row = (popover && popover.querySelector("#__dc_pos_saved"))
        || document.getElementById("__dc_pos_saved");
      if (!row) return;
      const x = Math.round(tx), y = Math.round(ty);
      if (x === 0 && y === 0) {
        row.innerHTML = "↺ 已回到原始位置（偏移已清除）"
          + '<br><span class="__dc_pos_saved_sub">改动已进入自动保存，缓存进度见左下角状态栏</span>';
      } else {
        row.innerHTML = `✓ 位置已记录　X:<b>${x}</b>px　Y:<b>${y}</b>px`
          + '<br><span class="__dc_pos_saved_sub">将自动缓存为草稿快照（≠ 写回原文件，可在 DocCenter 历史中找回）</span>';
      }
      row.classList.add("__dc_pos_saved_show");
      clearTimeout(row._hideT);
      row._hideT = setTimeout(() => row.classList.remove("__dc_pos_saved_show"), 2800);
    }

    function nudge(dir, big) {
      if (!selectedEl) return;
      const step = big ? 10 : 1;
      const cur = parseTransform(selectedEl);
      let { tx, ty, others } = cur;
      if (dir === "up") ty -= step;
      else if (dir === "down") ty += step;
      else if (dir === "left") tx -= step;
      else if (dir === "right") tx += step;
      else if (dir === "reset") { tx = 0; ty = 0; }
      applyTransform(selectedEl, tx, ty, others);
      // 同步刷新 input 值
      const xIn = document.getElementById("__dc_pos_x");
      const yIn = document.getElementById("__dc_pos_y");
      if (xIn) xIn.value = tx;
      if (yIn) yIn.value = ty;
      try { markDirty && markDirty(); } catch (_) {}
      flashPosSaved(tx, ty);
    }

    function isInsideEditable(el) {
      if (!el || el.nodeType !== 1) return false;
      // 在工具栏/浮窗内不触发
      if (el.closest && el.closest("#__dc_toolbar, #__dc_pos_popover, #__dc_block_popover, #__dc_img_popover, #__dc_color_palette")) return false;
      let cur = el;
      while (cur && cur !== document) {
        if (cur.isContentEditable) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    function init() {
      injectStyles();
      // Cmd/Ctrl + 长按 300ms 触发选中
      document.addEventListener("mousedown", (e) => {
        if (!e.metaKey && !e.ctrlKey) return;
        if (!isInsideEditable(e.target)) return;
        const target = e.target;
        if (target === selectedEl) return;
        clearTimeout(pressTimer);
        pressTimer = setTimeout(() => {
          selectElement(target);
        }, 300);
      }, true);
      document.addEventListener("mouseup", () => {
        clearTimeout(pressTimer);
        pressTimer = null;
      }, true);
      document.addEventListener("mousemove", (e) => {
        // 拖动期间取消长按
        if (pressTimer && (Math.abs(e.movementX) > 2 || Math.abs(e.movementY) > 2)) {
          clearTimeout(pressTimer);
          pressTimer = null;
        }
      }, true);

      // 键盘控制
      document.addEventListener("keydown", (e) => {
        if (!selectedEl) return;
        // 在 popover input 内打数字时不拦截方向键
        if (e.target && e.target.matches && e.target.matches('input,textarea,[contenteditable="true"]')) return;
        const big = e.shiftKey;
        if (e.key === "ArrowUp")    { e.preventDefault(); nudge("up", big); }
        else if (e.key === "ArrowDown")  { e.preventDefault(); nudge("down", big); }
        else if (e.key === "ArrowLeft")  { e.preventDefault(); nudge("left", big); }
        else if (e.key === "ArrowRight") { e.preventDefault(); nudge("right", big); }
        else if (e.key === "r" || e.key === "R") { e.preventDefault(); nudge("reset"); }
        else if (e.key === "Escape") { deselectElement(); }
      }, true);

      console.log("[saver] ElementPositioner v1.11.4 ready (Cmd+长按300ms 激活)");
    }

    return { init, select: selectElement, deselect: deselectElement };
  })();

  // ─────────────────────────────────────────────────────────────────────────
  // BlockReorderer v1.13.x：段落级拖拽重排（鼠标悬停 → ⠿ 拖把手 → 拖到目标位置）
  //   触发：鼠标悬停在 contenteditable 内的块级元素（p/h1-h6/blockquote/pre/ul/ol/li/table/figure/hr/div）
  //         → 块左外侧出现 ⠿ 把手（fade-in）
  //         → 鼠标从把手按下并移动 → 进入拖拽
  //         → 实时显示金色 dropzone 横线（在目标块上半=插入到其前 / 下半=插入到其后）
  //         → 松手时把节点 insertBefore 到目标位置，并 markDirty 触发自动快照
  //   不冲突：
  //         - 与 ElementPositioner（Cmd+长按）共存：本模块只在把手 mousedown 触发拖动
  //         - 与文字编辑共存：把手在元素左外侧，不占用文字区域
  //         - 与图片拖拽共存：BLOCK_TAGS 不含 IMG，IMG 仍走 ImageEditor 自己的拖拽
  // ─────────────────────────────────────────────────────────────────────────
  const BlockReorderer = (function () {
    const STYLE_ID = "__dc_block_reorder_styles";
    const STYLES = `
      .__dc_block_handle {
        position: absolute;
        width: 22px; height: 26px;
        display: flex; align-items: center; justify-content: center;
        border-radius: 5px;
        cursor: grab;
        color: #999;
        font-size: 16px;
        line-height: 1;
        background: rgba(255,255,255,0.96);
        border: 1px solid #d8c896;
        z-index: 2147483636;
        user-select: none;
        opacity: 0;
        transition: opacity 0.12s, background 0.12s, color 0.12s, transform 0.12s, box-shadow 0.12s;
        pointer-events: auto;
        font-family: -apple-system, system-ui, sans-serif;
        box-shadow: 0 1px 3px rgba(0,0,0,0.06);
      }
      /* 把手左侧的"虚拟扩展热区"——让鼠标从段落到把手途中不脱离触发范围 */
      .__dc_block_handle::before {
        content: "";
        position: absolute;
        left: -8px; right: -2px; top: -4px; bottom: -4px;
        background: transparent;
      }
      .__dc_block_handle.__dc_visible { opacity: 1; }
      .__dc_block_handle:hover {
        background: #FCF6E2;
        color: #C9A961;
        transform: scale(1.08);
        box-shadow: 0 2px 6px rgba(201,169,97,0.3);
      }
      .__dc_block_handle:active { cursor: grabbing; }
      .__dc_block_dropzone {
        position: absolute;
        height: 4px;
        background: linear-gradient(90deg, transparent, #C9A961, transparent);
        z-index: 2147483637;
        pointer-events: none;
        border-radius: 2px;
        animation: __dc_dropzone_pulse 0.6s ease-in-out infinite alternate;
      }
      .__dc_block_ghost {
        position: fixed;
        pointer-events: none;
        z-index: 2147483640;
        opacity: 0.78;
        background: white;
        border: 1px dashed #C9A961;
        padding: 4px 10px;
        max-width: 480px;
        max-height: 60px;
        overflow: hidden;
        font-size: 12px;
        color: #555;
        border-radius: 4px;
        box-shadow: 0 4px 14px rgba(0,0,0,0.16);
        white-space: nowrap;
        text-overflow: ellipsis;
      }
      /* 鼠标 hover 在段落 / 把手上时，给段落加左侧高亮提示，让"哪段会被拖"一目了然 */
      .__dc_block_hover_hint {
        position: absolute;
        width: 3px;
        background: #C9A961;
        border-radius: 2px;
        z-index: 2147483635;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.12s;
      }
      .__dc_block_hover_hint.__dc_visible { opacity: 0.55; }
      body.__dc_block_dragging,
      body.__dc_block_dragging * { cursor: grabbing !important; user-select: none !important; }
    `;

    // 哪些标签视为可重排的"块"
    const BLOCK_TAGS = new Set([
      "P", "H1", "H2", "H3", "H4", "H5", "H6",
      "BLOCKQUOTE", "PRE", "UL", "OL", "LI",
      "TABLE", "HR", "FIGURE", "DETAILS",
      "DIV", "SECTION", "ARTICLE", "ASIDE",
    ]);

    // 不要把"contenteditable 根本身"或"工具栏内的元素"当成可拖动块
    const TOOLBAR_SELECTOR =
      "#__dc_toolbar, #__dc_pos_popover, #__dc_block_popover, #__dc_img_popover, #__dc_color_palette, #__dc_toast, .__dc_block_handle, .__dc_block_dropzone, .__dc_block_ghost";

    let handle = null;
    let hoverHint = null;     // 段落左侧高亮竖线
    let hoverEl = null;
    let hideTimer = null;     // 离开块后延时隐藏的计时器
    let dragging = false;
    let dragGhost = null;
    let currentDropzone = null;
    let dropTarget = null;
    let dropPosition = null; // 'before' | 'after'

    function injectStyles() {
      if (document.getElementById(STYLE_ID)) return;
      const s = document.createElement("style");
      s.id = STYLE_ID;
      s.textContent = STYLES;
      document.head.appendChild(s);
    }

    function isInsideEditable(el) {
      if (!el || el.nodeType !== 1) return false;
      let cur = el;
      while (cur && cur !== document) {
        if (cur.isContentEditable) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    function isEditableRoot(el) {
      if (!el || el.nodeType !== 1) return false;
      if (!el.isContentEditable) return false;
      let p = el.parentElement;
      while (p) {
        if (p.isContentEditable) return false;
        p = p.parentElement;
      }
      return true;
    }

    function isDraggableBlock(el) {
      if (!el || el.nodeType !== 1) return false;
      if (!BLOCK_TAGS.has(el.tagName)) return false;
      if (!isInsideEditable(el)) return false;
      if (el.closest && el.closest(TOOLBAR_SELECTOR)) return false;
      if (isEditableRoot(el)) return false;
      return true;
    }

    function findBlockFromTarget(target) {
      let cur = target;
      while (cur && cur !== document.body) {
        if (cur.nodeType === 1 && isDraggableBlock(cur)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }

    function ensureHandle() {
      if (handle && handle.isConnected) return handle;
      handle = document.createElement("div");
      handle.className = "__dc_block_handle";
      handle.innerHTML = "⠿";
      handle.title = "拖动重排此段（按住拖到目标位置）";
      handle.addEventListener("mousedown", onHandleMouseDown, true);
      // 鼠标进入把手时，立刻取消任何 pending 隐藏，并保持当前 hoverEl
      handle.addEventListener("mouseenter", () => {
        cancelHide();
        // 如果 hoverEl 因为路径上的"空白"被清掉了，从 handle 自己存的引用恢复
        if (!hoverEl && handle.__dc_block_target && handle.__dc_block_target.isConnected) {
          hoverEl = handle.__dc_block_target;
        }
      });
      handle.addEventListener("mouseleave", () => {
        scheduleHide();
      });
      document.body.appendChild(handle);
      return handle;
    }

    function ensureHoverHint() {
      if (hoverHint && hoverHint.isConnected) return hoverHint;
      hoverHint = document.createElement("div");
      hoverHint.className = "__dc_block_hover_hint";
      document.body.appendChild(hoverHint);
      return hoverHint;
    }

    function showHandle(el) {
      cancelHide();
      ensureHandle();
      ensureHoverHint();
      const r = el.getBoundingClientRect();
      // 把手紧贴段落左侧（gap 6px），更易找到
      handle.style.left = (window.scrollX + r.left - 28) + "px";
      const top = r.top + Math.max(0, Math.min(8, (r.height - 26) / 2));
      handle.style.top = (window.scrollY + top) + "px";
      handle.classList.add("__dc_visible");
      handle.__dc_block_target = el;

      // 段落左侧的细竖线提示
      hoverHint.style.left = (window.scrollX + r.left - 8) + "px";
      hoverHint.style.top = (window.scrollY + r.top + 2) + "px";
      hoverHint.style.height = Math.max(12, r.height - 4) + "px";
      hoverHint.classList.add("__dc_visible");

      hoverEl = el;
    }

    function hideHandleNow() {
      if (handle) handle.classList.remove("__dc_visible");
      if (hoverHint) hoverHint.classList.remove("__dc_visible");
      hoverEl = null;
    }

    function cancelHide() {
      if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    }

    function scheduleHide() {
      cancelHide();
      // 延时 220ms 才真正隐藏，期间如果鼠标进了把手或新的块会被取消
      hideTimer = setTimeout(() => {
        hideHandleNow();
        hideTimer = null;
      }, 220);
    }

    function clearDropzone() {
      if (currentDropzone) {
        try { currentDropzone.remove(); } catch (_) {}
        currentDropzone = null;
      }
      dropTarget = null;
      dropPosition = null;
    }

    function onHandleMouseDown(e) {
      if (e.button !== 0) return;
      // 兜底：如果 hoverEl 因为鼠标穿过空白被清空了，从把手自己存的引用恢复
      const blockEl = (hoverEl && hoverEl.isConnected)
        ? hoverEl
        : (handle && handle.__dc_block_target && handle.__dc_block_target.isConnected
            ? handle.__dc_block_target : null);
      if (!blockEl) {
        console.warn("[BlockReorderer] mousedown but no block target");
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      startDrag(e, blockEl);
    }

    function startDrag(e, blockEl) {
      dragging = true;
      document.body.classList.add("__dc_block_dragging");
      // 拖动期间让把手不阻挡 hit-testing（不然鼠标移过原把手位置时会找不到目标块）
      if (handle) handle.style.pointerEvents = "none";

      // 创建 ghost：取段首约 80 字
      dragGhost = document.createElement("div");
      dragGhost.className = "__dc_block_ghost";
      const text = (blockEl.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80);
      dragGhost.textContent = text || `[${blockEl.tagName.toLowerCase()}]`;
      document.body.appendChild(dragGhost);
      moveGhost(e.clientX, e.clientY);
      console.log("[BlockReorderer] start dragging", blockEl.tagName, text.slice(0, 30));

      function onMove(ev) {
        moveGhost(ev.clientX, ev.clientY);
        updateDropzone(ev.clientX, ev.clientY, blockEl);
      }
      function onUp(ev) {
        document.removeEventListener("mousemove", onMove, true);
        document.removeEventListener("mouseup", onUp, true);
        document.body.classList.remove("__dc_block_dragging");

        // 先移除 ghost / dropzone，免得它们影响 elementFromPoint 命中
        if (dragGhost) { try { dragGhost.remove(); } catch (_) {} dragGhost = null; }
        if (currentDropzone) { try { currentDropzone.remove(); } catch (_) {} currentDropzone = null; }

        // 关键：用 mouseup 当下坐标重新计算目标，避免松手前最后一次 mousemove
        // 扫过空白处把 dropTarget 清成 null 导致"看到指示但没移动"
        let finalTarget = null;
        let finalPos = null;
        const elAtPoint = document.elementFromPoint(ev.clientX, ev.clientY);
        if (elAtPoint) {
          const t = findBlockFromTarget(elAtPoint);
          if (t && t !== blockEl && !blockEl.contains(t)) {
            const r = t.getBoundingClientRect();
            finalTarget = t;
            finalPos = ev.clientY < r.top + r.height / 2 ? "before" : "after";
          }
        }
        // 兜底：如果当下点不在任何块上，但拖动过程中曾经定位过有效目标，沿用之
        if (!finalTarget && dropTarget && dropTarget !== blockEl
            && dropTarget.isConnected && !blockEl.contains(dropTarget)) {
          finalTarget = dropTarget;
          finalPos = dropPosition;
        }

        let moved = false;
        if (finalTarget && finalTarget.parentNode) {
          const parent = finalTarget.parentNode;
          try {
            if (finalPos === "before") parent.insertBefore(blockEl, finalTarget);
            else parent.insertBefore(blockEl, finalTarget.nextSibling);
            moved = true;
          } catch (err) {
            console.warn("[BlockReorderer] insertBefore failed", err);
          }
        }

        // 清理状态
        dropTarget = null;
        dropPosition = null;
        dragging = false;
        // 还原把手 pointer-events
        if (handle) handle.style.pointerEvents = "";

        console.log("[BlockReorderer] drop result:", {
          moved,
          target: finalTarget && finalTarget.tagName,
          pos: finalPos,
          mouseY: ev.clientY,
        });

        if (moved) {
          try { markDirty && markDirty(); } catch (_) {}
          try { toast && toast("已移动到新位置"); } catch (_) {}
          // 拖完后把把手重新贴到刚移动的元素上
          showHandle(blockEl);
        } else {
          try { toast && toast("未识别到目标位置（请松手时鼠标停在另一段上）"); } catch (_) {}
        }
      }
      document.addEventListener("mousemove", onMove, true);
      document.addEventListener("mouseup", onUp, true);
    }

    function moveGhost(x, y) {
      if (!dragGhost) return;
      dragGhost.style.left = (x + 14) + "px";
      dragGhost.style.top = (y + 10) + "px";
    }

    function updateDropzone(x, y, draggedBlock) {
      // 找鼠标悬停的元素 → 向上找最近可拖动块
      const elAtPoint = document.elementFromPoint(x, y);
      if (!elAtPoint) { clearDropzone(); return; }
      const target = findBlockFromTarget(elAtPoint);
      if (!target || target === draggedBlock || draggedBlock.contains(target)) {
        clearDropzone();
        return;
      }
      const r = target.getBoundingClientRect();
      const isTopHalf = y < r.top + r.height / 2;
      const newPos = isTopHalf ? "before" : "after";
      if (dropTarget === target && dropPosition === newPos) return;

      clearDropzone();
      currentDropzone = document.createElement("div");
      currentDropzone.className = "__dc_block_dropzone";
      currentDropzone.style.left = (window.scrollX + r.left) + "px";
      currentDropzone.style.width = r.width + "px";
      currentDropzone.style.top = (window.scrollY + (isTopHalf ? r.top - 2 : r.bottom - 2)) + "px";
      document.body.appendChild(currentDropzone);
      dropTarget = target;
      dropPosition = newPos;
    }

    let mouseMoveTimer = null;
    function onDocMouseMove(e) {
      if (dragging) return;
      // 鼠标在把手上：保持显示（依赖 handle 自己的 mouseenter/mouseleave 事件做精确控制）
      if (handle && (e.target === handle || (handle.contains && handle.contains(e.target)))) {
        cancelHide();
        return;
      }
      // 节流：每 30ms 检测一次
      if (mouseMoveTimer) return;
      mouseMoveTimer = setTimeout(() => { mouseMoveTimer = null; }, 30);

      const block = findBlockFromTarget(e.target);
      if (block) {
        if (block !== hoverEl) showHandle(block);
        else cancelHide();
        return;
      }
      // 不在任何块上 —— 但如果鼠标当前在把手附近的"通道"里（块到把手中间的水平间隙），延迟隐藏
      // 用当前 hoverEl 的 rect 推断鼠标是不是正"在去把手的路上"
      if (hoverEl && hoverEl.isConnected) {
        const r = hoverEl.getBoundingClientRect();
        // 通道：把手位置（块左 -28）到块左缘 之间，竖直方向放宽 12px 容差
        const inCorridor =
          e.clientX >= r.left - 36 && e.clientX <= r.left + 4 &&
          e.clientY >= r.top - 12 && e.clientY <= r.bottom + 12;
        if (inCorridor) {
          cancelHide();
          return;
        }
      }
      // 真的离开了 → 启动延时隐藏（不立刻消失，给鼠标移动到把手留时间）
      if (hoverEl) scheduleHide();
    }

    function init() {
      injectStyles();
      document.addEventListener("mousemove", onDocMouseMove, true);
      // 滚动时已显示的把手要跟着块移动
      document.addEventListener("scroll", () => {
        if (hoverEl && hoverEl.isConnected) showHandle(hoverEl);
      }, true);
      window.addEventListener("resize", () => {
        if (hoverEl && hoverEl.isConnected) showHandle(hoverEl);
      });
      console.log("[saver] BlockReorderer ready (悬停文字段 → 左侧⠿ → 拖到目标位置)");
    }

    return { init };
  })();

  // ─────────────────────────────────────────────────────────────────────────
  // ShapeEditor v1.13.x：形状编辑（双击 SVG 图形 / HTML 装饰盒 → 弹面板改色与尺寸）
  //   触发：dblclick 任意形状元素（自动向上找最近形状）
  //   覆盖：
  //     SVG 图形：<circle> <rect> <ellipse> <line> <polyline> <polygon> <path> <svg>
  //     HTML 装饰盒：<div> <span> <aside> <figure> <section> 等，且看起来是色块
  //                  （有显式 background / border / border-radius 之一，文字 ≤ 50 字，尺寸 8~600px）
  //   排除：<body>/<html>（避免误改整页背景）、工具栏自身元素
  //   面板：填充/描边色 + 描边粗细 + 尺寸（按形状特性显示 r / rx ry / w h）+ 圆角 + 透明度
  //   关闭：✕ / ESC / 点击面板外
  // ─────────────────────────────────────────────────────────────────────────
  const ShapeEditor = (function () {
    const STYLE_ID = "__dc_shape_editor_styles";
    const STYLES = `
      #__dc_shape_popover {
        position: absolute;
        z-index: 2147483640;
        background: #fff;
        border: 1px solid #d8c896;
        border-radius: 8px;
        box-shadow: 0 6px 24px rgba(0,0,0,0.18);
        padding: 10px 12px 12px;
        min-width: 280px; max-width: 340px;
        max-height: 75vh;
        overflow-y: auto;
        font-family: -apple-system, "PingFang SC", system-ui, sans-serif;
        font-size: 12px;
        color: #333;
        user-select: none;
      }
      .__dc_shape_title {
        display: flex; justify-content: space-between; align-items: center;
        font-size: 13px; font-weight: 600; color: #c9a961;
        margin-bottom: 8px; padding-bottom: 6px;
        border-bottom: 1px solid #f0e8c8;
      }
      .__dc_shape_close {
        cursor: pointer; color: #999; padding: 0 6px;
        font-size: 18px; line-height: 1; border-radius: 3px;
      }
      .__dc_shape_close:hover { color: #c9a961; background: #fcf6e2; }
      /* 顶部操作按钮（移动等） */
      .__dc_shape_actions {
        display: flex; gap: 6px; margin: 6px 0 8px;
        padding-bottom: 8px; border-bottom: 1px solid #f0e8c8;
      }
      .__dc_shape_action_btn {
        flex: 1;
        background: #FCF6E2;
        color: #C9A961;
        border: 1px solid #d8c896;
        border-radius: 4px;
        padding: 5px 10px;
        font-size: 12px;
        cursor: pointer;
        font-family: inherit;
      }
      .__dc_shape_action_btn:hover { background: #F8EDC0; }
      .__dc_shape_row {
        display: flex; align-items: center; margin-bottom: 7px; gap: 6px;
      }
      .__dc_shape_label { width: 56px; color: #666; font-size: 12px; flex-shrink: 0; }
      .__dc_shape_color_swatch {
        width: 22px; height: 22px; border-radius: 4px; border: 1px solid #ddd;
        cursor: pointer; flex-shrink: 0;
        background-image:
          linear-gradient(45deg, #ddd 25%, transparent 25%, transparent 75%, #ddd 75%, #ddd),
          linear-gradient(45deg, #ddd 25%, transparent 25%, transparent 75%, #ddd 75%, #ddd);
        background-size: 8px 8px; background-position: 0 0, 4px 4px;
        position: relative;
      }
      .__dc_shape_color_swatch::after {
        content: ""; position: absolute; inset: 0; border-radius: 3px;
        background-color: var(--swatch, transparent);
      }
      .__dc_shape_color_input {
        flex: 1; min-width: 80px; padding: 4px 6px; border: 1px solid #ddd;
        border-radius: 3px; font-family: monospace; font-size: 11px;
      }
      .__dc_shape_no_color {
        width: 22px; height: 22px; border-radius: 3px; border: 1px solid #ddd;
        cursor: pointer; display: flex; align-items: center; justify-content: center;
        font-size: 10px; color: #999; background: white; flex-shrink: 0;
      }
      .__dc_shape_no_color:hover { background: #f8f8f8; color: #c9a961; }
      .__dc_shape_num_input {
        width: 56px; padding: 4px 6px; border: 1px solid #ddd; border-radius: 3px;
        font-size: 12px; text-align: right; flex-shrink: 0;
      }
      .__dc_shape_reset_btn {
        width: 22px; height: 22px; border-radius: 3px; border: 1px solid #ddd;
        cursor: pointer; display: flex; align-items: center; justify-content: center;
        font-size: 12px; color: #999; background: white; flex-shrink: 0;
        font-family: inherit;
      }
      .__dc_shape_reset_btn:hover { background: #fcf6e2; color: #c9a961; border-color: #d8c896; }
      .__dc_shape_slider { flex: 1; min-width: 60px; }
      .__dc_shape_palette {
        position: absolute; background: white; padding: 8px;
        border: 1px solid #d8c896; border-radius: 6px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.18);
        display: grid; grid-template-columns: repeat(7, 22px);
        gap: 4px; z-index: 2147483641;
      }
      .__dc_shape_palette_color {
        width: 22px; height: 22px; border-radius: 3px; cursor: pointer;
        border: 1px solid rgba(0,0,0,0.1);
        transition: transform 0.1s;
      }
      .__dc_shape_palette_color:hover { transform: scale(1.18); }
      .__dc_shape_palette input[type="color"] {
        grid-column: span 7; width: 100%; height: 28px; border: none;
        cursor: pointer; margin-top: 4px; padding: 0;
      }
      /* 选中形状时的高亮轮廓 */
      .__dc_shape_selected_outline {
        outline: 2px dashed #c9a961 !important;
        outline-offset: 2px !important;
      }
    `;

    const PRESET_COLORS = [
      "#000000", "#FFFFFF", "#666666", "#C9A961", "#E0BB72", "#F0C14B", "#FFC107",
      "#F44336", "#E91E63", "#9C27B0", "#673AB7", "#3F51B5", "#2196F3", "#03A9F4",
      "#00BCD4", "#009688", "#4CAF50", "#8BC34A", "#CDDC39", "#FF9800", "#FF5722",
    ];

    const SVG_FIG_TAGS = new Set(["circle","rect","ellipse","line","polyline","polygon","path"]);
    // 黑名单：明显不可能是形状的标签（替换之前过窄的白名单，让 button/a/li/label/strong 等胶囊标签也能被识别）
    const NON_SHAPE_TAGS = new Set([
      "body", "html", "head", "script", "style", "noscript", "title", "meta", "link",
      "iframe", "video", "audio", "canvas", "object", "embed",
      "textarea", "input", "select", "option", "form",
      "table", "tbody", "thead", "tfoot", "tr", "td", "th", "caption", "colgroup", "col",
      "br", "hr",
    ]);
    const TOOLBAR_SELECTOR =
      "#__dc_toolbar, #__dc_pos_popover, #__dc_block_popover, #__dc_img_popover, #__dc_color_palette, #__dc_shape_popover, .__dc_shape_palette, .__dc_block_handle, .__dc_block_dropzone, .__dc_block_ghost, .__dc_block_hover_hint, #__dc_fm_toolbar, .__dc_fm_ghost, .__dc_fm_caret_line";

    let popover = null;
    let currentEl = null;
    let outsideClickHandler = null;

    function injectStyles() {
      if (document.getElementById(STYLE_ID)) return;
      const s = document.createElement("style");
      s.id = STYLE_ID;
      s.textContent = STYLES;
      document.head.appendChild(s);
    }

    function isSvgFig(el) {
      return SVG_FIG_TAGS.has(el.tagName.toLowerCase());
    }
    function isSvgRoot(el) {
      return el.tagName.toLowerCase() === "svg";
    }

    function isShape(el) {
      if (!el || el.nodeType !== 1) return false;
      const tag = el.tagName.toLowerCase();
      // 排除整页/不可能是形状的标签
      if (NON_SHAPE_TAGS.has(tag)) return false;
      // 排除工具栏自身
      if (el.closest && el.closest(TOOLBAR_SELECTOR)) return false;
      // 排除图片（让 ImageEditor 处理）
      if (tag === "img") return false;

      // SVG 形状（含 svg 根，可调整 svg 自身宽高）
      if (isSvgFig(el) || isSvgRoot(el)) return true;

      // HTML 装饰盒：只看视觉特征，不限标签——button/a/li/label/strong/mark 等都能被识别
      if (!(el instanceof HTMLElement)) return false;
      // 排除可编辑根（避免把整个 body 当形状）
      if (el.isContentEditable) {
        let p = el.parentElement;
        let isRoot = true;
        while (p) { if (p.isContentEditable) { isRoot = false; break; } p = p.parentElement; }
        if (isRoot) return false;
      }

      const cs = getComputedStyle(el);
      const text = (el.textContent || "").trim();
      const rect = el.getBoundingClientRect();

      const bg = cs.backgroundColor;
      const hasBg = bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent";
      // 各向边框任一 ≥ 1px 都算（左侧装饰竖条 / 右下侧描边都能识别）
      const hasBorder = parseFloat(cs.borderTopWidth) >= 1
                       || parseFloat(cs.borderRightWidth) >= 1
                       || parseFloat(cs.borderBottomWidth) >= 1
                       || parseFloat(cs.borderLeftWidth) >= 1;
      // 各角圆角任一 > 0 都算
      const hasRadius = parseFloat(cs.borderTopLeftRadius) > 0
                       || parseFloat(cs.borderTopRightRadius) > 0
                       || parseFloat(cs.borderBottomLeftRadius) > 0
                       || parseFloat(cs.borderBottomRightRadius) > 0;
      const hasShadow = cs.boxShadow && cs.boxShadow !== "none";
      // 渐变背景也算（background-image: linear-gradient / radial-gradient）
      const bgImage = cs.backgroundImage;
      const hasGradient = bgImage && (bgImage.includes("gradient") || bgImage.includes("linear-") || bgImage.includes("radial-"));

      // 必须有装饰特征之一
      if (!hasBg && !hasBorder && !hasRadius && !hasShadow && !hasGradient) return false;
      // 文字过多 → 是大段正文，不是装饰区域（800 字够覆盖一般"区域容器"，不至于命中整页 wrapper）
      if (text.length > 800) return false;
      // 尺寸限制：放宽到 2400×1800 覆盖大区域容器
      if (rect.width < 6 || rect.height < 6) return false;
      if (rect.width > 2400 || rect.height > 1800) return false;
      // 排除"几乎填满 viewport"的元素（多半是页面 wrapper）
      const vw = window.innerWidth, vh = window.innerHeight;
      if (rect.width > vw * 0.95 && rect.height > vh * 0.85) return false;

      return true;
    }

    // —— 属性读写 ——
    function getSvgFill(el) {
      const a = el.getAttribute("fill");
      if (a !== null) return a;
      return getComputedStyle(el).fill || "";
    }
    function setSvgFill(el, v) {
      if (!v || v === "none" || v === "transparent") el.setAttribute("fill", "none");
      else el.setAttribute("fill", v);
    }
    function getSvgStroke(el) {
      const a = el.getAttribute("stroke");
      if (a !== null) return a;
      return getComputedStyle(el).stroke || "";
    }
    function setSvgStroke(el, v) {
      if (!v || v === "none" || v === "transparent") el.setAttribute("stroke", "none");
      else el.setAttribute("stroke", v);
    }
    function getSvgStrokeW(el) {
      const a = el.getAttribute("stroke-width");
      if (a !== null) return parseFloat(a) || 0;
      return parseFloat(getComputedStyle(el).strokeWidth) || 0;
    }
    function getSvgOpacity(el) {
      const a = el.getAttribute("opacity");
      if (a !== null) return parseFloat(a) || 0;
      return parseFloat(getComputedStyle(el).opacity) || 1;
    }

    // —— 颜色规范化（rgb 转 hex 方便显示） ——
    function rgbToHex(rgb) {
      if (!rgb || rgb === "none" || rgb === "transparent") return "";
      if (rgb.startsWith("#")) return rgb;
      const m = rgb.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
      if (!m) return rgb;
      const h = (n) => Number(n).toString(16).padStart(2, "0");
      return "#" + h(m[1]) + h(m[2]) + h(m[3]);
    }

    function applyColor(prop, color) {
      if (!currentEl) return;
      const svgFig = isSvgFig(currentEl);
      if (prop === "fill") {
        if (svgFig) setSvgFill(currentEl, color);
        else if (currentEl instanceof HTMLElement) {
          currentEl.style.backgroundColor = (color && color !== "none") ? color : "transparent";
        }
      } else if (prop === "stroke") {
        if (svgFig) setSvgStroke(currentEl, color);
        else if (currentEl instanceof HTMLElement) {
          if (color && color !== "none") {
            if (parseFloat(getComputedStyle(currentEl).borderTopWidth) === 0) {
              currentEl.style.borderWidth = "1px";
              currentEl.style.borderStyle = "solid";
            }
            currentEl.style.borderColor = color;
          } else {
            currentEl.style.borderColor = "transparent";
          }
        }
      }
      try { markDirty && markDirty(); } catch (_) {}
    }

    function applyNumeric(prop, val) {
      if (!currentEl) return;
      const tag = currentEl.tagName.toLowerCase();
      const svgFig = isSvgFig(currentEl);
      const svgRoot = isSvgRoot(currentEl);
      const v = String(val);

      if (prop === "strokeWidth") {
        if (svgFig) currentEl.setAttribute("stroke-width", v);
        else if (currentEl instanceof HTMLElement) {
          currentEl.style.borderWidth = v + "px";
          if (!currentEl.style.borderStyle) currentEl.style.borderStyle = "solid";
        }
      } else if (prop === "opacity") {
        if (svgFig || svgRoot) currentEl.setAttribute("opacity", v);
        else if (currentEl instanceof HTMLElement) currentEl.style.opacity = v;
      } else if (prop === "borderRadius") {
        if (currentEl instanceof HTMLElement) currentEl.style.borderRadius = v + "px";
      } else if (prop === "width") {
        if (tag === "rect" || tag === "svg") currentEl.setAttribute("width", v);
        else if (currentEl instanceof HTMLElement) {
          ensureSizableDisplay(currentEl);
          currentEl.style.width = v + "px";
        }
      } else if (prop === "height") {
        if (tag === "rect" || tag === "svg") currentEl.setAttribute("height", v);
        else if (currentEl instanceof HTMLElement) {
          ensureSizableDisplay(currentEl);
          currentEl.style.height = v + "px";
          // 子元素可能撑开父级，导致缩小 height 看不到效果——只在用户首次手动改 height 时
          // 自动加 overflow:hidden（如果原本没设），让缩小立即可见。可通过"↻ 重置高"清掉
          if (!currentEl.style.overflow && !currentEl.dataset.dcOverflowSet) {
            currentEl.style.overflow = "hidden";
            currentEl.dataset.dcOverflowSet = "1";
          }
        }
      } else if (prop === "r") {
        currentEl.setAttribute("r", v);
      } else if (prop === "rx") {
        if (tag === "rect" || tag === "ellipse") currentEl.setAttribute("rx", v);
      } else if (prop === "ry") {
        if (tag === "rect" || tag === "ellipse") currentEl.setAttribute("ry", v);
      }
      try { markDirty && markDirty(); } catch (_) {}
    }

    // 让元素能响应 width/height（inline 元素 width/height 默认无效，转 inline-block 修正）
    function ensureSizableDisplay(el) {
      const cs = getComputedStyle(el);
      if (cs.display === "inline") {
        el.style.display = "inline-block";
      }
    }

    // 清除尺寸：用户点 ↻ 时把 width 或 height 清成 auto，恢复自适应
    function resetSize(prop) {
      if (!currentEl || !(currentEl instanceof HTMLElement)) {
        // SVG 走 attribute 移除
        if (currentEl && (isSvgFig(currentEl) || isSvgRoot(currentEl))) {
          if (prop === "width" || prop === "height" || prop === "r" || prop === "rx" || prop === "ry") {
            try { currentEl.removeAttribute(prop === "r" ? "r" : prop); } catch (_) {}
          }
        }
        return;
      }
      if (prop === "width") {
        currentEl.style.width = "";
      } else if (prop === "height") {
        currentEl.style.height = "";
        // 还原 overflow（如果是我们自动加的）
        if (currentEl.dataset.dcOverflowSet) {
          currentEl.style.overflow = "";
          delete currentEl.dataset.dcOverflowSet;
        }
      }
      try { markDirty && markDirty(); } catch (_) {}
    }

    // —— 渲染面板 ——
    function buildPopoverHTML() {
      const tag = currentEl.tagName.toLowerCase();
      const svgFig = isSvgFig(currentEl);
      const svgRoot = isSvgRoot(currentEl);
      const isHtml = (currentEl instanceof HTMLElement) && !svgFig && !svgRoot;

      let html = `<div class="__dc_shape_title">
        <span>🎨 形状编辑 · &lt;${tag}&gt;</span>
        <span class="__dc_shape_close" title="关闭 (ESC)">×</span>
      </div>
      <div class="__dc_shape_actions">
        <button type="button" class="__dc_shape_action_btn __dc_shape_move" title="切换到位置微调（方向键 / X-Y 数字精确移动此形状）">📐 移动</button>
      </div>`;

      // 填充色
      const fillRaw = svgFig ? getSvgFill(currentEl)
                    : (isHtml ? getComputedStyle(currentEl).backgroundColor : "");
      const fillDisp = rgbToHex(fillRaw) || fillRaw || "";
      if (svgFig || isHtml) {
        const fillLabel = svgFig ? "填充" : "背景";
        html += `<div class="__dc_shape_row">
          <span class="__dc_shape_label">${fillLabel}</span>
          <div class="__dc_shape_color_swatch" data-prop="fill" style="--swatch:${fillRaw && fillRaw !== 'none' ? fillRaw : 'transparent'}"></div>
          <input class="__dc_shape_color_input" data-prop="fill" type="text" value="${fillDisp}" placeholder="#color / none">
          <div class="__dc_shape_no_color" data-prop="fill" title="无填充">∅</div>
        </div>`;
      }

      // 描边色 + 粗细
      if (svgFig || isHtml) {
        const strokeRaw = svgFig ? getSvgStroke(currentEl)
                        : getComputedStyle(currentEl).borderTopColor;
        const strokeDisp = rgbToHex(strokeRaw) || strokeRaw || "";
        const sw = svgFig ? getSvgStrokeW(currentEl)
                  : (parseFloat(getComputedStyle(currentEl).borderTopWidth) || 0);
        html += `<div class="__dc_shape_row">
          <span class="__dc_shape_label">${svgFig ? '描边' : '边框'}</span>
          <div class="__dc_shape_color_swatch" data-prop="stroke" style="--swatch:${strokeRaw && strokeRaw !== 'none' ? strokeRaw : 'transparent'}"></div>
          <input class="__dc_shape_color_input" data-prop="stroke" type="text" value="${strokeDisp}" placeholder="#color / none">
          <div class="__dc_shape_no_color" data-prop="stroke" title="无描边">∅</div>
        </div>
        <div class="__dc_shape_row">
          <span class="__dc_shape_label">${svgFig ? '描边粗' : '边框粗'}</span>
          <input class="__dc_shape_slider" data-prop="strokeWidth" type="range" min="0" max="20" step="0.5" value="${sw}">
          <input class="__dc_shape_num_input" data-prop="strokeWidth" type="number" min="0" max="20" step="0.5" value="${sw}">
        </div>`;
      }

      // 尺寸（按形状特性）
      if (tag === "circle") {
        const r = parseFloat(currentEl.getAttribute("r")) || 0;
        html += `<div class="__dc_shape_row">
          <span class="__dc_shape_label">半径 r</span>
          <input class="__dc_shape_slider" data-prop="r" type="range" min="0" max="500" value="${r}">
          <input class="__dc_shape_num_input" data-prop="r" type="number" min="0" value="${r}">
        </div>`;
      } else if (tag === "rect") {
        const w = parseFloat(currentEl.getAttribute("width")) || 0;
        const h = parseFloat(currentEl.getAttribute("height")) || 0;
        const rx = parseFloat(currentEl.getAttribute("rx")) || 0;
        html += `<div class="__dc_shape_row">
          <span class="__dc_shape_label">宽 W</span>
          <input class="__dc_shape_num_input" data-prop="width" type="number" min="0" value="${w}">
          <span class="__dc_shape_label" style="width:auto">高 H</span>
          <input class="__dc_shape_num_input" data-prop="height" type="number" min="0" value="${h}">
        </div>
        <div class="__dc_shape_row">
          <span class="__dc_shape_label">圆角 rx</span>
          <input class="__dc_shape_slider" data-prop="rx" type="range" min="0" max="200" value="${rx}">
          <input class="__dc_shape_num_input" data-prop="rx" type="number" min="0" value="${rx}">
        </div>`;
      } else if (tag === "ellipse") {
        const rx = parseFloat(currentEl.getAttribute("rx")) || 0;
        const ry = parseFloat(currentEl.getAttribute("ry")) || 0;
        html += `<div class="__dc_shape_row">
          <span class="__dc_shape_label">rx</span>
          <input class="__dc_shape_num_input" data-prop="rx" type="number" min="0" value="${rx}">
          <span class="__dc_shape_label" style="width:auto">ry</span>
          <input class="__dc_shape_num_input" data-prop="ry" type="number" min="0" value="${ry}">
        </div>`;
      } else if (svgRoot || isHtml) {
        const rect = currentEl.getBoundingClientRect();
        const w = svgRoot ? (parseFloat(currentEl.getAttribute("width")) || Math.round(rect.width))
                : Math.round(rect.width);
        const h = svgRoot ? (parseFloat(currentEl.getAttribute("height")) || Math.round(rect.height))
                : Math.round(rect.height);
        // 宽高分两行，每行带 ↻ 重置按钮（清掉 style.width/height 让其恢复自适应）
        html += `<div class="__dc_shape_row">
          <span class="__dc_shape_label">宽 W</span>
          <input class="__dc_shape_num_input" data-prop="width" type="number" min="0" value="${w}">
          <button type="button" class="__dc_shape_reset_btn" data-reset="width" title="清除宽度限制（恢复自适应）">↻</button>
        </div>
        <div class="__dc_shape_row">
          <span class="__dc_shape_label">高 H</span>
          <input class="__dc_shape_num_input" data-prop="height" type="number" min="0" value="${h}">
          <button type="button" class="__dc_shape_reset_btn" data-reset="height" title="清除高度限制（恢复自适应，并移除自动添加的 overflow:hidden）">↻</button>
        </div>`;
      }
      // path/polyline/polygon/line：仅显示颜色和透明度（不动几何形状，太复杂）

      // HTML 圆角
      if (isHtml) {
        const br = parseFloat(getComputedStyle(currentEl).borderTopLeftRadius) || 0;
        html += `<div class="__dc_shape_row">
          <span class="__dc_shape_label">圆角</span>
          <input class="__dc_shape_slider" data-prop="borderRadius" type="range" min="0" max="200" value="${br}">
          <input class="__dc_shape_num_input" data-prop="borderRadius" type="number" min="0" value="${br}">
        </div>`;
      }

      // 透明度
      const opacity = (svgFig || svgRoot) ? getSvgOpacity(currentEl)
                    : (parseFloat(getComputedStyle(currentEl).opacity) || 1);
      html += `<div class="__dc_shape_row">
        <span class="__dc_shape_label">不透明</span>
        <input class="__dc_shape_slider" data-prop="opacity" type="range" min="0" max="1" step="0.05" value="${opacity}">
        <input class="__dc_shape_num_input" data-prop="opacity" type="number" min="0" max="1" step="0.05" value="${opacity}">
      </div>`;

      return html;
    }

    function renderPopover() {
      if (popover) popover.remove();
      popover = document.createElement("div");
      popover.id = "__dc_shape_popover";
      popover.innerHTML = buildPopoverHTML();
      document.body.appendChild(popover);

      // 定位：紧靠形状右侧；放不下就放下方
      const rect = currentEl.getBoundingClientRect();
      const pw = popover.offsetWidth || 300;
      const ph = popover.offsetHeight || 200;
      let left = window.scrollX + rect.right + 12;
      let top = window.scrollY + rect.top;
      if (left + pw > window.scrollX + window.innerWidth - 8) {
        left = window.scrollX + Math.max(8, rect.left);
        top = window.scrollY + rect.bottom + 8;
        if (top + ph > window.scrollY + window.innerHeight - 8) {
          top = window.scrollY + Math.max(8, rect.top - ph - 8);
        }
      }
      popover.style.left = left + "px";
      popover.style.top = top + "px";

      bindEvents();
    }

    function bindEvents() {
      popover.querySelector(".__dc_shape_close").addEventListener("click", closePopover);

      // 📐 移动按钮：关闭 ShapeEditor，调用 ElementPositioner.select 切换到位置微调
      const moveBtn = popover.querySelector(".__dc_shape_move");
      if (moveBtn) {
        moveBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          const target = currentEl;
          closePopover();
          if (target && typeof ElementPositioner !== "undefined" && ElementPositioner.select) {
            try {
              ElementPositioner.select(target);
              try { toast && toast("位置微调：🖱 按住元素拖 / 方向键 1px / Shift+10px / R 重置 / Esc 退出"); } catch (_) {}
            } catch (err) {
              console.warn("[ShapeEditor] switch to positioner failed", err);
            }
          }
        });
      }

      popover.querySelectorAll(".__dc_shape_color_swatch").forEach(sw => {
        sw.addEventListener("click", e => {
          e.stopPropagation();
          showPalette(sw, sw.dataset.prop);
        });
      });

      popover.querySelectorAll(".__dc_shape_color_input").forEach(inp => {
        inp.addEventListener("input", () => {
          const prop = inp.dataset.prop;
          applyColor(prop, inp.value);
          const sw = popover.querySelector(`.__dc_shape_color_swatch[data-prop="${prop}"]`);
          if (sw) sw.style.setProperty("--swatch", inp.value);
        });
      });

      popover.querySelectorAll(".__dc_shape_no_color").forEach(btn => {
        btn.addEventListener("click", () => {
          const prop = btn.dataset.prop;
          applyColor(prop, "none");
          const sw = popover.querySelector(`.__dc_shape_color_swatch[data-prop="${prop}"]`);
          if (sw) sw.style.setProperty("--swatch", "transparent");
          const inp = popover.querySelector(`.__dc_shape_color_input[data-prop="${prop}"]`);
          if (inp) inp.value = "none";
        });
      });

      popover.querySelectorAll('input[type="range"], input[type="number"]').forEach(inp => {
        inp.addEventListener("input", () => {
          const prop = inp.dataset.prop;
          const val = inp.value;
          applyNumeric(prop, val);
          // 同步 slider/number 双向
          popover.querySelectorAll(`input[data-prop="${prop}"]`).forEach(other => {
            if (other !== inp && other.tagName === "INPUT" &&
                (other.type === "range" || other.type === "number")) {
              other.value = val;
            }
          });
        });
      });

      // ↻ 重置按钮：清除某维度（width / height）的设置
      popover.querySelectorAll(".__dc_shape_reset_btn").forEach(btn => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const prop = btn.dataset.reset;
          resetSize(prop);
          // 重新读取当前实际尺寸，更新输入框
          const rect = currentEl.getBoundingClientRect();
          const newVal = prop === "width" ? Math.round(rect.width) : Math.round(rect.height);
          const inp = popover.querySelector(`input[data-prop="${prop}"]`);
          if (inp) inp.value = newVal;
          try { toast && toast(`已清除 ${prop === "width" ? "宽度" : "高度"} 限制`); } catch (_) {}
        });
      });

      // 阻止点击面板内部触发外部关闭
      popover.addEventListener("mousedown", e => e.stopPropagation());
    }

    function showPalette(anchor, prop) {
      document.querySelectorAll(".__dc_shape_palette").forEach(p => p.remove());
      const palette = document.createElement("div");
      palette.className = "__dc_shape_palette";
      PRESET_COLORS.forEach(c => {
        const sq = document.createElement("div");
        sq.className = "__dc_shape_palette_color";
        sq.style.backgroundColor = c;
        sq.title = c;
        sq.addEventListener("click", (e) => {
          e.stopPropagation();
          applyColor(prop, c);
          const sw = popover.querySelector(`.__dc_shape_color_swatch[data-prop="${prop}"]`);
          if (sw) sw.style.setProperty("--swatch", c);
          const inp = popover.querySelector(`.__dc_shape_color_input[data-prop="${prop}"]`);
          if (inp) inp.value = c;
          palette.remove();
        });
        palette.appendChild(sq);
      });

      const picker = document.createElement("input");
      picker.type = "color";
      picker.addEventListener("input", () => {
        applyColor(prop, picker.value);
        const sw = popover.querySelector(`.__dc_shape_color_swatch[data-prop="${prop}"]`);
        if (sw) sw.style.setProperty("--swatch", picker.value);
        const inp = popover.querySelector(`.__dc_shape_color_input[data-prop="${prop}"]`);
        if (inp) inp.value = picker.value;
      });
      palette.appendChild(picker);

      document.body.appendChild(palette);
      const ar = anchor.getBoundingClientRect();
      palette.style.left = (window.scrollX + ar.left) + "px";
      palette.style.top = (window.scrollY + ar.bottom + 6) + "px";

      const off = (e) => {
        if (!palette.contains(e.target) && e.target !== anchor) {
          palette.remove();
          document.removeEventListener("mousedown", off, true);
        }
      };
      setTimeout(() => document.addEventListener("mousedown", off, true), 0);
    }

    function openPopover(el) {
      closePopover();
      currentEl = el;
      el.classList.add("__dc_shape_selected_outline");
      renderPopover();

      outsideClickHandler = (e) => {
        if (popover && !popover.contains(e.target)) {
          // 点击调色板内部不关闭
          const pal = document.querySelector(".__dc_shape_palette");
          if (pal && pal.contains(e.target)) return;
          closePopover();
        }
      };
      setTimeout(() => document.addEventListener("mousedown", outsideClickHandler, true), 0);
    }

    function closePopover() {
      if (currentEl) {
        try { currentEl.classList.remove("__dc_shape_selected_outline"); } catch (_) {}
      }
      if (popover) { try { popover.remove(); } catch (_) {} popover = null; }
      document.querySelectorAll(".__dc_shape_palette").forEach(p => p.remove());
      if (outsideClickHandler) {
        document.removeEventListener("mousedown", outsideClickHandler, true);
        outsideClickHandler = null;
      }
      currentEl = null;
    }

    function init() {
      injectStyles();
      // 双击命中形状 → 打开编辑面板
      document.addEventListener("dblclick", (e) => {
        // 找最近的形状元素（向上找）
        let el = e.target;
        while (el && el !== document.body) {
          if (isShape(el)) {
            e.preventDefault();
            e.stopPropagation();
            openPopover(el);
            return;
          }
          el = el.parentNode;
        }
      }, true);
      // ESC 关闭
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && popover) {
          e.stopPropagation();
          closePopover();
        }
      }, true);
      console.log("[saver] ShapeEditor ready (双击 SVG 图形 / HTML 装饰盒 → 弹出编辑面板)");
    }

    return { init };
  })();

  // ─────────────────────────────────────────────────────────────────────────
  // FreeContentMover v1.13.x：自由选取移动（选中任意内容 → 拖到任意 caret 位置）
  //   触发：用户用鼠标选中一段文字/HTML → 选区右下角弹出 "📦 拖到这里" 浮动按钮
  //   拖动：按住按钮拖动 → ghost 跟随 + 鼠标位置出现 "插入光标线" 指示落点
  //   落地：松手时把选区内容剪切到光标线位置（精确到任意词、任意段中间）
  //   特性：
  //     - 不限制目标必须在另一段开头/结尾，可以是某段中间、某词前后
  //     - 用 Selection / Range API + caretRangeFromPoint，浏览器原生精度
  //     - 跨段、跨标题选区都支持（extractContents 保留富文本结构）
  //     - 禁止拖到自己内部（防止"自我吞噬"）
  // ─────────────────────────────────────────────────────────────────────────
  const FreeContentMover = (function () {
    const STYLE_ID = "__dc_fm_styles";
    const STYLES = `
      #__dc_fm_toolbar {
        position: absolute;
        z-index: 2147483638;
        background: #fff;
        border: 1px solid #d8c896;
        border-radius: 6px;
        box-shadow: 0 4px 14px rgba(0,0,0,0.18);
        padding: 4px;
        font-family: -apple-system, "PingFang SC", system-ui, sans-serif;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.12s, transform 0.12s;
        transform: translateY(4px);
        user-select: none;
        display: flex; gap: 4px;
      }
      #__dc_fm_toolbar.__dc_visible {
        opacity: 1;
        pointer-events: auto;
        transform: translateY(0);
      }
      .__dc_fm_btn {
        background: #FCF6E2;
        color: #C9A961;
        border: 1px solid #d8c896;
        border-radius: 4px;
        padding: 5px 10px;
        font-size: 12px;
        cursor: grab;
        font-family: inherit;
        white-space: nowrap;
      }
      .__dc_fm_btn:hover { background: #F8EDC0; }
      .__dc_fm_btn:active { cursor: grabbing; }
      .__dc_fm_btn.__dc_fm_float_btn { cursor: pointer; }
      .__dc_fm_btn.__dc_fm_float_btn:active { cursor: pointer; }
      /* v1.17.2: 取消/关闭按钮——清选区并隐藏工具条，给浮动工具条一个明确的退出路径 */
      .__dc_fm_btn.__dc_fm_close_btn {
        cursor: pointer; padding: 5px 8px; line-height: 1;
        color: #b06a6a; background: #fbeaea; border-color: #e8c4c4; font-weight: 700;
      }
      .__dc_fm_btn.__dc_fm_close_btn:hover { background: #f6dada; color: #a33; }
      .__dc_fm_btn.__dc_fm_close_btn:active { cursor: pointer; }
      .__dc_fm_ghost {
        position: fixed;
        pointer-events: none;
        z-index: 2147483640;
        opacity: 0.78;
        background: white;
        border: 1px dashed #C9A961;
        padding: 4px 10px;
        max-width: 320px;
        max-height: 60px;
        overflow: hidden;
        font-size: 12px;
        color: #555;
        border-radius: 4px;
        box-shadow: 0 4px 14px rgba(0,0,0,0.18);
        white-space: nowrap;
        text-overflow: ellipsis;
      }
      .__dc_fm_caret_line {
        position: absolute;
        width: 2px;
        background: #C9A961;
        z-index: 2147483639;
        pointer-events: none;
        animation: __dc_fm_caret_blink 0.8s ease-in-out infinite alternate;
        box-shadow: 0 0 4px rgba(201,169,97,0.6);
      }
      @keyframes __dc_fm_caret_blink {
        from { opacity: 0.5; }
        to { opacity: 1; }
      }
      /* 被"浮动定位"包裹的元素：相对定位 + inline-block，让 transform 能生效 */
      .__dc_fm_floating {
        display: inline-block;
        position: relative;
        outline: 1px dashed rgba(201,169,97,0.6);
        outline-offset: 1px;
        border-radius: 2px;
        transition: outline 0.15s;
      }
      .__dc_fm_floating:hover { outline-color: #C9A961; }
      body.__dc_fm_dragging,
      body.__dc_fm_dragging * {
        cursor: grabbing !important;
        user-select: none !important;
      }
    `;

    let toolbar = null;
    let dragging = false;
    let savedRange = null;
    let dragGhost = null;
    let caretLine = null;
    let selChangeTimer = null;

    function injectStyles() {
      if (document.getElementById(STYLE_ID)) return;
      const s = document.createElement("style");
      s.id = STYLE_ID;
      s.textContent = STYLES;
      document.head.appendChild(s);
    }

    function isInsideEditable(node) {
      let cur = node && (node.nodeType === 1 ? node : node.parentElement);
      while (cur) {
        if (cur.isContentEditable) return true;
        cur = cur.parentElement;
      }
      return false;
    }

    function ensureToolbar() {
      if (toolbar && toolbar.isConnected) return toolbar;
      toolbar = document.createElement("div");
      toolbar.id = "__dc_fm_toolbar";
      toolbar.innerHTML =
        '<button class="__dc_fm_btn __dc_fm_drag_btn" type="button" title="按住拖动到任意位置（鼠标松手处即落点）">📦 拖到这里</button>' +
        '<button class="__dc_fm_btn __dc_fm_float_btn" type="button" title="把选中内容变成可像图层一样自由飘的浮动元素，用方向键/X-Y 数字精确移动">📐 浮动定位</button>' +
        '<button class="__dc_fm_btn __dc_fm_close_btn" type="button" title="取消选择并关闭 (Esc)">✕</button>';
      // mousedown 阻止默认行为以保留选区
      toolbar.addEventListener("mousedown", (e) => {
        if (e.target.closest(".__dc_fm_drag_btn")) {
          e.preventDefault();
          e.stopPropagation();
          startDrag(e);
        } else if (e.target.closest(".__dc_fm_float_btn")) {
          // 浮动定位：阻止默认避免破坏选区，setTimeout 异步触发避免和 mousedown 处理冲突
          e.preventDefault();
          e.stopPropagation();
          setTimeout(enterFloatingMode, 0);
        } else if (e.target.closest(".__dc_fm_close_btn")) {
          // v1.17.2: 取消/关闭——清空文字选区 + 隐藏工具条（清选区后 selectionchange 会因选区空再次 hide，不会重弹）
          e.preventDefault();
          e.stopPropagation();
          try { const s = window.getSelection(); if (s) s.removeAllRanges(); } catch (_) {}
          hideToolbar();
        }
      }, true);
      document.body.appendChild(toolbar);
      return toolbar;
    }

    // —— 浮动定位：把选中内容包装成 inline-block 浮动元素，调用 ElementPositioner 微调 ——
    function enterFloatingMode() {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
        try { toast && toast("请先选中一段内容"); } catch (_) {}
        return;
      }
      const range = sel.getRangeAt(0).cloneRange();
      const text = range.toString().trim();
      if (!text) {
        try { toast && toast("选区为空"); } catch (_) {}
        return;
      }
      if (!isInsideEditable(range.commonAncestorContainer)) {
        try { toast && toast("选区不在可编辑区域") } catch (_) {}
        return;
      }
      try {
        // 包装成浮动元素：取出选区内容，包到 span 里，再插回原位置
        const wrapper = document.createElement("span");
        wrapper.className = "__dc_fm_floating";
        wrapper.style.transform = "translate(0px, 0px)";
        const fragment = range.extractContents();
        wrapper.appendChild(fragment);
        range.insertNode(wrapper);
        // 清理选区
        sel.removeAllRanges();
        hideToolbar();
        // 调用 ElementPositioner 选中此元素，弹出方向键/X-Y 浮窗
        if (typeof ElementPositioner !== "undefined" && ElementPositioner.select) {
          ElementPositioner.select(wrapper);
          try { toast && toast("已转为浮动元素 · 🖱 按住拖 / 方向键 / R 重置 / Esc 退出"); } catch (_) {}
        } else {
          try { toast && toast("已转为浮动元素（位置微调浮窗未启用）"); } catch (_) {}
        }
        try { markDirty && markDirty(); } catch (_) {}
        console.log("[FreeContentMover] entered floating mode for:", text.slice(0, 30));
      } catch (err) {
        console.warn("[FreeContentMover] floating mode failed", err);
        try { toast && toast("转浮动失败：" + (err && err.message)); } catch (_) {}
      }
    }

    function showToolbar() {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
        hideToolbar();
        return;
      }
      const range = sel.getRangeAt(0);
      const text = range.toString().trim();
      if (!text) { hideToolbar(); return; }
      // 选区必须在 contenteditable 内
      if (!isInsideEditable(range.commonAncestorContainer)) {
        hideToolbar();
        return;
      }
      ensureToolbar();
      const rect = range.getBoundingClientRect();
      // 把工具条放在选区右下角，避免遮挡内容
      let left = window.scrollX + rect.right - 80;
      let top = window.scrollY + rect.bottom + 6;
      if (left < window.scrollX + 8) left = window.scrollX + 8;
      toolbar.style.left = left + "px";
      toolbar.style.top = top + "px";
      toolbar.classList.add("__dc_visible");
    }

    function hideToolbar() {
      if (toolbar) toolbar.classList.remove("__dc_visible");
    }

    function getCaretRangeAt(x, y) {
      // 标准 + 旧 API 双兼容
      if (document.caretRangeFromPoint) {
        return document.caretRangeFromPoint(x, y);
      }
      if (document.caretPositionFromPoint) {
        const pos = document.caretPositionFromPoint(x, y);
        if (!pos) return null;
        const r = document.createRange();
        try {
          r.setStart(pos.offsetNode, pos.offset);
          r.collapse(true);
          return r;
        } catch (_) { return null; }
      }
      return null;
    }

    function startDrag(e) {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
      savedRange = sel.getRangeAt(0).cloneRange();
      dragging = true;
      document.body.classList.add("__dc_fm_dragging");

      // ghost
      const text = savedRange.toString().slice(0, 80).replace(/\s+/g, " ");
      dragGhost = document.createElement("div");
      dragGhost.className = "__dc_fm_ghost";
      dragGhost.textContent = text || "(选中内容)";
      document.body.appendChild(dragGhost);
      moveGhost(e.clientX, e.clientY);

      // caret 指示线
      caretLine = document.createElement("div");
      caretLine.className = "__dc_fm_caret_line";
      caretLine.style.display = "none";
      document.body.appendChild(caretLine);

      console.log("[FreeContentMover] start dragging:", text.slice(0, 30));

      function onMove(ev) {
        moveGhost(ev.clientX, ev.clientY);
        updateCaretLine(ev.clientX, ev.clientY);
      }
      function onUp(ev) {
        document.removeEventListener("mousemove", onMove, true);
        document.removeEventListener("mouseup", onUp, true);
        document.body.classList.remove("__dc_fm_dragging");

        if (dragGhost) { try { dragGhost.remove(); } catch (_) {} dragGhost = null; }
        if (caretLine) { try { caretLine.remove(); } catch (_) {} caretLine = null; }

        let moved = false;
        const targetRange = getCaretRangeAt(ev.clientX, ev.clientY);
        if (!targetRange || !savedRange) {
          finish(false, "未识别到目标位置");
          return;
        }
        // 必须落在 contenteditable 内
        if (!isInsideEditable(targetRange.startContainer)) {
          finish(false, "目标不在可编辑区域");
          return;
        }
        // 不允许拖到源内部（自我吞噬）
        try {
          if (savedRange.isPointInRange(targetRange.startContainer, targetRange.startOffset)) {
            finish(false, "不能拖到选中区域内部");
            return;
          }
        } catch (_) {}

        // 执行：剪切源 → 插入目标
        try {
          const fragment = savedRange.extractContents();
          targetRange.insertNode(fragment);
          // 把光标定位到刚插入位置之后
          const sel2 = window.getSelection();
          sel2.removeAllRanges();
          sel2.addRange(targetRange);
          moved = true;
        } catch (err) {
          console.warn("[FreeContentMover] move failed", err);
          finish(false, "移动失败：" + (err && err.message));
          return;
        }
        finish(true, "已移动到光标位置");
      }
      document.addEventListener("mousemove", onMove, true);
      document.addEventListener("mouseup", onUp, true);
    }

    function finish(success, msg) {
      console.log("[FreeContentMover] finish:", success, msg);
      dragging = false;
      savedRange = null;
      hideToolbar();
      if (success) {
        try { markDirty && markDirty(); } catch (_) {}
        try { toast && toast(msg || "已移动"); } catch (_) {}
      } else {
        try { toast && toast(msg || "移动取消"); } catch (_) {}
      }
    }

    function moveGhost(x, y) {
      if (!dragGhost) return;
      dragGhost.style.left = (x + 14) + "px";
      dragGhost.style.top = (y + 10) + "px";
    }

    function updateCaretLine(x, y) {
      if (!caretLine) return;
      const r = getCaretRangeAt(x, y);
      if (!r || !isInsideEditable(r.startContainer)) {
        caretLine.style.display = "none";
        return;
      }
      const rect = r.getBoundingClientRect();
      // caretRangeFromPoint 返回的 collapsed range，rect 高度可能是 0 → 用父元素的行高兜底
      let height = rect.height;
      if (height < 4) {
        const node = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
        if (node) {
          const cs = getComputedStyle(node);
          height = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4 || 18;
        }
      }
      caretLine.style.left = (window.scrollX + rect.left) + "px";
      caretLine.style.top = (window.scrollY + rect.top) + "px";
      caretLine.style.height = height + "px";
      caretLine.style.display = "block";
    }

    function init() {
      injectStyles();
      // 选区变化 → 显示工具条（节流 120ms，避免每次按键都触发）
      document.addEventListener("selectionchange", () => {
        if (dragging) return;
        clearTimeout(selChangeTimer);
        selChangeTimer = setTimeout(showToolbar, 120);
      });
      // 在工具条外按下时隐藏（除非正在拖）
      document.addEventListener("mousedown", (e) => {
        if (dragging) return;
        if (toolbar && toolbar.contains(e.target)) return;
        // 鼠标按下开始新选区时先隐藏，selectionchange 会重新决定要不要再显示
        hideToolbar();
      }, true);
      // ESC 隐藏工具条
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !dragging) hideToolbar();
      }, true);
      console.log("[saver] FreeContentMover ready (选中文字 → 弹出 📦 拖到这里 → 拖到任意 caret 位置)");
    }

    return { init };
  })();

  // ─────────────────────────────────────────────────────────────────────────
  // UndoManager v1.13.x：基于内存快照的撤销/重做（Ctrl+Z / Cmd+Z / Cmd+Shift+Z）
  //   - 监听 contenteditable 根节点的所有 mutation（DOM 改动 + 属性 + 文字）
  //   - 改动稳定 300ms 后保存一份 innerHTML 快照入栈
  //   - 历史栈上限 50（避免内存爆炸）
  //   - Ctrl/Cmd+Z 撤销 → 弹栈、恢复 innerHTML，suppress 自身入栈
  //   - Ctrl/Cmd+Shift+Z 或 Ctrl+Y 重做
  //   - 在 input/textarea 内不拦截（让浏览器原生 undo 接管）
  // ─────────────────────────────────────────────────────────────────────────
  const UndoManager = (function () {
    const HISTORY_LIMIT = 50;
    const DEBOUNCE_MS = 300;
    let undoStack = [];      // 已提交的历史快照
    let redoStack = [];      // 撤销过的快照（用于重做）
    let editableRoot = null;
    let observer = null;
    let snapTimer = null;
    let suppress = false;    // 撤销/重做操作期间禁止入栈
    let lastSnapshot = null; // 最近入栈的 innerHTML，用于去重

    function getEditableRoot() {
      // 从最大编辑根开始找：page-level contenteditable
      // 优先 body[contenteditable=true] > 最外层 contenteditable
      const candidates = document.querySelectorAll('[contenteditable="true"]');
      if (candidates.length === 0) return null;
      // 取最浅（最外层）的那个
      let root = candidates[0];
      candidates.forEach(c => {
        if (c.contains(root)) root = c;
      });
      return root;
    }

    function snapshot(reason) {
      if (suppress) return;
      const root = editableRoot || getEditableRoot();
      if (!root) return;
      const html = root.innerHTML;
      if (html === lastSnapshot) return; // 与最近一次相同则不入栈
      undoStack.push({ html, ts: Date.now(), reason: reason || "edit" });
      if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
      lastSnapshot = html;
      // 任何新改动都清空重做栈
      redoStack.length = 0;
    }

    function scheduleSnapshot(reason) {
      if (suppress) return;
      clearTimeout(snapTimer);
      snapTimer = setTimeout(() => snapshot(reason), DEBOUNCE_MS);
    }

    function restoreFrom(html) {
      const root = editableRoot || getEditableRoot();
      if (!root) return false;
      suppress = true;
      try {
        root.innerHTML = html;
        lastSnapshot = html;
      } finally {
        // 解除 suppress 在下个 tick：让本次 mutation observer 回调跳过
        setTimeout(() => { suppress = false; }, 50);
      }
      try { markDirty && markDirty(); } catch (_) {}
      return true;
    }

    function undo() {
      if (undoStack.length < 2) {
        try { toast && toast("没有可撤销的操作"); } catch (_) {}
        return false;
      }
      // 当前状态推到 redo 栈
      const current = undoStack.pop();
      redoStack.push(current);
      // 恢复上一个状态
      const prev = undoStack[undoStack.length - 1];
      restoreFrom(prev.html);
      try { toast && toast(`↶ 已撤销（${undoStack.length - 1} 步可继续）`); } catch (_) {}
      return true;
    }

    function redo() {
      if (redoStack.length === 0) {
        try { toast && toast("没有可重做的操作"); } catch (_) {}
        return false;
      }
      const next = redoStack.pop();
      undoStack.push(next);
      restoreFrom(next.html);
      try { toast && toast(`↷ 已重做（剩 ${redoStack.length} 步）`); } catch (_) {}
      return true;
    }

    function isUndoShortcut(e) {
      const mod = e.metaKey || e.ctrlKey;
      return mod && e.key.toLowerCase() === "z" && !e.shiftKey;
    }
    function isRedoShortcut(e) {
      const mod = e.metaKey || e.ctrlKey;
      // Cmd/Ctrl+Shift+Z 或 Ctrl+Y
      return (mod && e.key.toLowerCase() === "z" && e.shiftKey)
          || (mod && e.key.toLowerCase() === "y");
    }

    function init() {
      editableRoot = getEditableRoot();
      if (!editableRoot) {
        console.log("[saver] UndoManager: no contenteditable root found, undo disabled");
        return;
      }

      // 初始快照（"原点"，用作首次撤销的目标）
      snapshot("init");

      // 用 MutationObserver 捕捉所有改动（DOM 增删 + 属性 + 文字）
      observer = new MutationObserver(() => scheduleSnapshot("mutation"));
      observer.observe(editableRoot, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeOldValue: false,
      });

      // 全局快捷键
      document.addEventListener("keydown", (e) => {
        // 在 input/textarea/select 内不拦截（让浏览器原生 undo 接管）
        if (e.target && e.target.matches && e.target.matches("input, textarea, select")) return;

        if (isUndoShortcut(e)) {
          e.preventDefault();
          e.stopPropagation();
          undo();
        } else if (isRedoShortcut(e)) {
          e.preventDefault();
          e.stopPropagation();
          redo();
        }
      }, true);

      console.log(`[saver] UndoManager ready (Ctrl/Cmd+Z 撤销 · Ctrl/Cmd+Shift+Z 重做 · 历史上限 ${HISTORY_LIMIT})`);
    }

    return { init, undo, redo, snapshot };
  })();

  // ═══════════════════════════════════════════════════════════════════════════
  // v1.15.0: 多选系统（MultiSelect）—— 框选(Alt+拖) + Shift 点选，群组移动 / 批量删除
  //   交互分工（刻意避开「文字编辑」与既有模块）：
  //     · Alt + 拖动      = 框选 marquee（与 BlockSpacingEditor 的 Alt+「点击」靠"是否拖动"区分）
  //     · Shift + 点击对象 = 加入 / 移出选区
  //     · 选中后拖动其中任一对象 = 全体同步移动（transform:translate）；方向键 = 全体微调（Shift=10px）
  //     · 🗑 / Delete = 批量删除；Esc / ✕ = 清空选择；点空白处 = 取消多选
  //   「对象」粒度 = 智能顶层块：编辑根的直接子；若直接子是大包裹层(page)则下钻一层到卡片。
  //   删除 / 移动改 DOM → UndoManager 的 MutationObserver 自动入撤销栈 + markDirty 触发草稿快照。
  //   第二期再加：对齐(左/中/右/上/中/下) + 等距分布 + 批量改样式。
  // ═══════════════════════════════════════════════════════════════════════════
  const MultiSelect = (function () {
    const UI_SEL = "#__dc_toolbar, #__dc_ms_bar, #__dc_ms_marquee, #__dc_pos_popover, #__dc_img_popover, #__dc_block_popover, #__dc_color_palette, #__dc_more_menu, #__dc_rhythm_modal, #__dc_shape_popover, #__dc_fm_toolbar, #__dc_anno_popover, #__dc_anno_trigger, .__dc_anno_pop, .__dc_spacing_indicator, .__dc_img_handle";
    const MOVED = 4; // 区分点击 / 拖动的像素阈值
    let selected = [];
    let bar = null;
    let marquee = null;
    let suppressClickUntil = 0; // 框选 / 群组拖动后短暂吞掉随后的 click，避免误触其它模块

    function ensureStyles() {
      if (document.getElementById("__dc_ms_styles")) return;
      const s = document.createElement("style");
      s.id = "__dc_ms_styles";
      s.textContent = `
        .__dc_ms_on { outline: 2px solid #8B5CF6 !important; outline-offset: 2px !important; cursor: move !important; }
        body.__dc_ms_dragging, body.__dc_ms_dragging * { cursor: grabbing !important; user-select: none !important; }
        #__dc_ms_marquee {
          position: fixed; z-index: 2147483640; pointer-events: none;
          border: 1.5px solid #8B5CF6; background: rgba(139,92,246,0.12); border-radius: 2px;
        }
        #__dc_ms_bar {
          position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%);
          z-index: 2147483643; display: none; align-items: center; gap: 8px;
          flex-wrap: wrap; max-width: calc(100vw - 32px); justify-content: center;
          user-select: none !important; -webkit-user-select: none !important;
          -moz-user-select: none !important; -ms-user-select: none !important;
          padding: 8px 12px; border-radius: 12px;
          background: linear-gradient(135deg,#4C1D95,#5B21B6); color: #fff;
          border: 1px solid rgba(167,139,250,0.5); box-shadow: 0 12px 32px rgba(0,0,0,0.45);
          font: 12px -apple-system,"PingFang SC",sans-serif;
        }
        #__dc_ms_bar * { user-select: none !important; -webkit-user-select: none !important; }
        #__dc_ms_bar .__dc_ms_count { font-weight: 600; padding-right: 4px; }
        #__dc_ms_bar .__dc_ms_count b { color: #DDD6FE; font-size: 14px; }
        #__dc_ms_bar .__dc_ms_sep { width: 1px; height: 18px; background: rgba(255,255,255,0.2); }
        #__dc_ms_bar button {
          background: rgba(255,255,255,0.1); color: #fff; border: 1px solid rgba(255,255,255,0.18);
          border-radius: 7px; padding: 6px 10px; cursor: pointer; font-size: 12px; transition: all .12s;
        }
        #__dc_ms_bar button:hover { background: rgba(255,255,255,0.22); border-color:#C4B5FD; }
        #__dc_ms_bar button.__dc_ms_danger:hover { background: #DC2626; border-color:#DC2626; }
        #__dc_ms_bar .__dc_ms_hint { color:#C4B5FD; font-size:10.5px; }
        #__dc_ms_bar .__dc_ms_hint kbd { background: rgba(255,255,255,0.14); padding:1px 5px; border-radius:3px; font-size:10px; }
        #__dc_ms_bar .__dc_ms_grp { display:inline-flex; align-items:center; gap:3px; }
        #__dc_ms_bar .__dc_ms_lbl { color:#C4B5FD; font-size:11px; padding:0 1px; white-space:nowrap; }
        #__dc_ms_bar button.__dc_ms_ico { padding:5px 7px; font-size:13px; line-height:1; min-width:28px; }
        #__dc_ms_bar .__dc_ms_color { width:26px; height:24px; padding:0; border:1px solid rgba(255,255,255,0.3); border-radius:6px; background:none; cursor:pointer; vertical-align:middle; }
      `;
      document.head.appendChild(s);
    }

    function editableRoot() {
      const list = document.querySelectorAll('[contenteditable="true"]');
      if (!list.length) return (document.body && document.body.isContentEditable) ? document.body : null;
      let root = list[0];
      list.forEach(c => { if (c.contains(root)) root = c; });
      return root;
    }

    function isEditableCtx(el) {
      let cur = (el && el.nodeType === 1) ? el : (el && el.parentElement);
      while (cur && cur !== document) {
        if (cur.isContentEditable) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    // v1.15.2: 对象粒度识别——核心思路「穿过透明布局容器，停在视觉卡片 / 内容叶子」。
    //   报告 DOM 常见：body>container>[section-title, ip-grid>[ip-card×N], ...]。
    //   旧版下钻只到 container.children（停在 ip-grid 这种装着多张卡的大网格），框它=视觉"选中一大片/整页"。
    //   新版按 shouldDrill 逐层展开「透明且装着多个块的布局容器」，直到命中真正的对象。

    // 有效"块级子元素"：元素节点、非 UI、有可见尺寸、display 非 inline/none
    function isBlockChild(c) {
      if (!c || c.nodeType !== 1) return false;
      if (c.closest && c.closest(UI_SEL)) return false;
      const r = c.getBoundingClientRect();
      if (r.width <= 4 || r.height <= 4) return false;
      let disp = "";
      try { disp = getComputedStyle(c).display; } catch (_) {}
      return disp !== "inline" && disp !== "none" && disp !== "contents";
    }
    function blockChildren(el) {
      return el ? Array.from(el.children).filter(isBlockChild) : [];
    }
    // 是否具备"卡片视觉特征"（背景/背景图/边框/阴影/圆角）——有则视为独立对象、不再拆开
    function hasCardLook(el) {
      try {
        const cs = getComputedStyle(el);
        const bg = cs.backgroundColor;
        const hasBg = bg && bg !== "transparent" && bg !== "rgba(0, 0, 0, 0)";
        const hasBgImg = cs.backgroundImage && cs.backgroundImage !== "none";
        const hasBorder = parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderLeftWidth) > 0
                       || parseFloat(cs.borderRightWidth) > 0 || parseFloat(cs.borderBottomWidth) > 0;
        const hasShadow = cs.boxShadow && cs.boxShadow !== "none";
        const hasRadius = parseFloat(cs.borderTopLeftRadius) > 0;
        return !!(hasBg || hasBgImg || hasBorder || hasShadow || hasRadius);
      } catch (_) { return false; }
    }
    // 铺满整个编辑根 / 视口的页级容器（背景层 / page 包裹层）——必须拆开
    function tooBig(el) {
      const root = editableRoot();
      if (!root || !el || el.nodeType !== 1) return false;
      try {
        const rb = root.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const vw = window.innerWidth || rb.width, vh = window.innerHeight || rb.height;
        const fillsRoot = r.width >= rb.width * 0.9 && r.height >= rb.height * 0.9;
        const fillsView = r.width >= vw * 0.9 && r.height >= vh * 0.9;
        return fillsRoot || fillsView;
      } catch (_) { return false; }
    }
    // 是否应继续展开（它是"布局容器"而非对象本身）
    function shouldDrill(el) {
      if (tooBig(el)) return true;                            // 页级 / 超大包裹必拆
      const kids = blockChildren(el);
      if (kids.length >= 2 && !hasCardLook(el)) return true;  // 透明的多块布局容器（grid/列表）→ 拆到子项
      return false;
    }

    // 候选对象层——逐层展开布局容器，停在视觉卡片 / 内容叶子
    function candidateBlocks() {
      const root = editableRoot();
      if (!root) return [];
      let layer = blockChildren(root);
      let guard = 0;
      while (guard++ < 12) {
        let changed = false;
        const next = [];
        layer.forEach(el => {
          if (shouldDrill(el)) {
            const kids = blockChildren(el);
            if (kids.length) { kids.forEach(k => next.push(k)); changed = true; return; }
          }
          next.push(el);
        });
        if (!changed) break;
        layer = next;
      }
      return layer.filter((el, i) => layer.indexOf(el) === i && !tooBig(el)); // 去重 + 兜底排除整页容器
    }

    // v1.15.5: 兜底候选——candidateBlocks 为空时，收集编辑根下所有「叶子级块」
    //   （非 UI、非整页、且不包含其它候选），保证框选总能有可命中的对象。
    function fallbackBlocks() {
      const root = editableRoot();
      if (!root) return [];
      const all = Array.from(root.querySelectorAll("*")).filter(el => isBlockChild(el) && !tooBig(el));
      return all.filter(el => !all.some(o => o !== el && el.contains(o)));
    }

    // v1.16.0: 点选粒度——点哪个元素就选哪个（容器 / 图片 / 文字所在元素均可）。
    //   仅排除：DocCenter 自己的 UI、编辑根(body)本身、铺满整页的容器（不允许选中整页）。
    function blockOf(target) {
      let el = (target && target.nodeType === 1) ? target : (target && target.parentElement);
      if (!el) return null;
      if (el.closest && el.closest(UI_SEL)) return null;
      const root = editableRoot();
      if (!root || !root.contains(el) || el === root) return null;
      if (tooBig(el)) return null; // 不允许选中铺满整页的容器
      return el;
    }

    function isSelected(el) { return selected.indexOf(el) !== -1; }
    function add(el) { if (el && !isSelected(el)) { selected.push(el); el.classList.add("__dc_ms_on"); renderBar(); } }
    function rm(el) { const i = selected.indexOf(el); if (i !== -1) { selected.splice(i, 1); el.classList.remove("__dc_ms_on"); renderBar(); } }
    function toggle(el) { isSelected(el) ? rm(el) : add(el); }
    function clearSelection() { selected.forEach(el => el.classList.remove("__dc_ms_on")); selected = []; renderBar(); clearTextSelection(); }
    function clearTextSelection() { try { const s = window.getSelection(); if (s) s.removeAllRanges(); } catch (_) {} }
    // v1.15.3: 选中对象概要（标签.首个类名），用于诊断 toast，便于用户回报"实际选中的是哪一层"
    function descObj(el) {
      if (!el || !el.tagName) return "?";
      let cls = "";
      if (el.className && typeof el.className === "string") {
        const first = el.className.trim().split(/\s+/)[0];
        if (first) cls = "." + first;
      }
      return el.tagName.toLowerCase() + cls;
    }

    function renderBar() {
      if (!bar) return;
      if (selected.length === 0) { bar.style.display = "none"; return; }
      bar.style.display = "flex";
      const c = bar.querySelector(".__dc_ms_count");
      if (c) c.innerHTML = `已选 <b>${selected.length}</b> 个对象`;
    }

    function buildBar() {
      // v1.17.4: 防止多次注入——先移除 DOM 中可能已存在的旧 bar（来自上一次注入的实例），避免多个 bar 共存
      const old = document.getElementById("__dc_ms_bar");
      if (old) { try { old.remove(); } catch (_) {} }
      bar = document.createElement("div");
      bar.id = "__dc_ms_bar";
      bar.setAttribute("contenteditable", "false");
      bar.setAttribute("draggable", "false"); // 防止被拖拽选词
      bar.innerHTML = `
        <span class="__dc_ms_count">已选 <b>0</b> 个对象</span>
        <span class="__dc_ms_sep"></span>
        <span class="__dc_ms_grp">
          <span class="__dc_ms_lbl">对齐</span>
          <button class="__dc_ms_ico" data-ms="align-left" title="左对齐">⬅</button>
          <button class="__dc_ms_ico" data-ms="align-hcenter" title="水平居中">⬌</button>
          <button class="__dc_ms_ico" data-ms="align-right" title="右对齐">➡</button>
          <button class="__dc_ms_ico" data-ms="align-top" title="顶对齐">⬆</button>
          <button class="__dc_ms_ico" data-ms="align-vcenter" title="垂直居中">⬍</button>
          <button class="__dc_ms_ico" data-ms="align-bottom" title="底对齐">⬇</button>
        </span>
        <span class="__dc_ms_grp">
          <span class="__dc_ms_lbl">分布</span>
          <button class="__dc_ms_ico" data-ms="dist-h" title="水平等距分布（≥3 个）">⇿</button>
          <button class="__dc_ms_ico" data-ms="dist-v" title="垂直等距分布（≥3 个）">⇕</button>
        </span>
        <span class="__dc_ms_grp">
          <span class="__dc_ms_lbl">字号</span>
          <button class="__dc_ms_ico" data-ms="font-dec" title="减小字号">A−</button>
          <button class="__dc_ms_ico" data-ms="font-inc" title="增大字号">A+</button>
        </span>
        <span class="__dc_ms_grp">
          <span class="__dc_ms_lbl">字色</span>
          <input type="color" class="__dc_ms_color" data-ms="color" title="批量文字颜色" value="#222222">
          <span class="__dc_ms_lbl">底色</span>
          <input type="color" class="__dc_ms_color" data-ms="bg" title="批量背景色" value="#ffffff">
        </span>
        <span class="__dc_ms_sep"></span>
        <button data-ms="delete" class="__dc_ms_danger" title="删除所选（Delete）">🗑 删除</button>
        <button data-ms="clear" title="清空选择（Esc）">✕ 清空</button>
        <span class="__dc_ms_sep"></span>
        <span class="__dc_ms_hint"><kbd>Shift</kbd>+点击多选 · 拖动移动 · 对齐需≥2 · 分布需≥3</span>
      `;
      // v1.17.0: 取色器需要正常聚焦/弹出，故 input 上的 mousedown 不 preventDefault（其余区域仍防选词/夺焦）
      // v1.17.4: 主动清除可能延伸到 bar 的文字选区，防止工具条文字被选中高亮
      bar.addEventListener("mousedown", e => {
        e.stopPropagation();
        if (!(e.target && e.target.closest && e.target.closest("input"))) e.preventDefault();
        try { const s = window.getSelection(); if (s && s.rangeCount) s.removeAllRanges(); } catch (_) {}
      });
      bar.addEventListener("click", e => {
        const btn = e.target.closest("button"); if (!btn) return;
        e.stopPropagation();
        const act = btn.getAttribute("data-ms");
        if (act === "delete") deleteSelected();
        else if (act === "clear") clearSelection();
        else if (act && act.indexOf("align-") === 0) alignSelected(act.slice(6));
        else if (act === "dist-h") distributeSelected("h");
        else if (act === "dist-v") distributeSelected("v");
        else if (act === "font-dec") bumpFontSize(-2);
        else if (act === "font-inc") bumpFontSize(2);
      });
      // v1.17.0: 取色器实时应用（input 事件）——批量改文字色 / 背景色
      bar.addEventListener("input", e => {
        const inp = e.target.closest("input[type=color]"); if (!inp) return;
        e.stopPropagation();
        const act = inp.getAttribute("data-ms");
        if (act === "color") applyElStyle("color", inp.value, "文字颜色");
        else if (act === "bg") applyElStyle("background-color", inp.value, "背景色");
      });
      // v1.17.1: 挂到 <html>(documentElement) 而非可编辑 body —— 让工具栏成为 body 的「外部兄弟」。
      //   根因：bar 作为可编辑 body 的子节点时，用户从内容区向外拖拽划词会把这个 contenteditable="false"
      //   的不可编辑块当作「原子岛」整体吞进父级选区并高亮（user-select:none 也挡不住跨节点的选区延伸），
      //   进而干扰点击/清空。移出 body 后，可编辑区选区到 body 边界即止，再也吞不到工具栏。
      (document.documentElement || document.body).appendChild(bar);
    }

    function deleteSelected() {
      if (!selected.length) return;
      const n = selected.length;
      selected.forEach(el => { try { el.remove(); } catch (_) {} });
      selected = [];
      renderBar();
      try { markDirty && markDirty(); } catch (_) {}
      try { toast && toast(`🗑 已删除 ${n} 个对象（可 Cmd+Z 撤销）`); } catch (_) {}
    }

    // v1.16.1: 让元素可被 transform 移动——inline 元素的 transform 不生效，
    //   故移动前把 inline 临时改为 inline-block（视觉基本不变，但能响应 translate）。
    function ensureMovable(el) {
      try {
        if (getComputedStyle(el).display === "inline") el.style.display = "inline-block";
      } catch (_) {}
    }

    // ── 群组移动：拖动选区内任一对象 → 全体同步偏移 ──
    function startGroupDrag(e) {
      e.preventDefault(); e.stopPropagation();
      clearTextSelection();
      const startX = e.clientX, startY = e.clientY;
      let moved = false;
      selected.forEach(ensureMovable);
      const starts = selected.map(el => { const t = parseTransform(el); return { el, tx: t.tx, ty: t.ty, others: t.others }; });
      document.body.classList.add("__dc_ms_dragging");
      function onMove(ev) {
        const dx = ev.clientX - startX, dy = ev.clientY - startY;
        if (!moved && (Math.abs(dx) > MOVED || Math.abs(dy) > MOVED)) moved = true;
        if (!moved) return;
        starts.forEach(s => applyTransform(s.el, s.tx + dx, s.ty + dy, s.others));
      }
      function onUp() {
        document.removeEventListener("mousemove", onMove, true);
        document.removeEventListener("mouseup", onUp, true);
        document.body.classList.remove("__dc_ms_dragging");
        if (moved) {
          suppressClickUntil = Date.now() + 350;
          try { markDirty && markDirty(); } catch (_) {}
          try { toast && toast(`↔ 已移动 ${selected.length} 个对象`); } catch (_) {}
        }
      }
      document.addEventListener("mousemove", onMove, true);
      document.addEventListener("mouseup", onUp, true);
    }

    function nudgeGroup(dx, dy) {
      selected.forEach(el => { ensureMovable(el); const t = parseTransform(el); applyTransform(el, t.tx + dx, t.ty + dy, t.others); });
      try { markDirty && markDirty(); } catch (_) {}
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // v1.17.0: 对齐 / 等距分布 / 批量样式
    //   设计：对齐/分布不直接改 left/top，而是沿用项目既有「叠加 translate 偏移」机制——
    //     用 getBoundingClientRect() 测当前视觉位，delta = 目标位 − 当前位，新 tx = 旧 tx + delta，
    //     复用 parseTransform/applyTransform，与群组拖动/方向键微调行为一致（撤销栈/草稿快照自动生效）。
    //   关键约束：必须「先统一 ensureMovable → 再统一测 rect → 最后统一 apply」三段处理，
    //     因 ensureMovable 会把 inline 改 inline-block（否则 transform 不生效），边测边改会让后续元素漂移。
    // ═══════════════════════════════════════════════════════════════════════════

    // 统一收集：先全部 ensureMovable，再统一测 rect + 读 transform（避免测量错位）
    function collectGeo() {
      selected.forEach(ensureMovable);
      return selected.map(el => {
        const r = el.getBoundingClientRect();
        const t = parseTransform(el);
        return { el, r, tx: t.tx, ty: t.ty, others: t.others };
      });
    }

    // 对齐：type ∈ left|hcenter|right|top|vcenter|bottom
    function alignSelected(type) {
      if (selected.length < 2) { try { toast && toast("ℹ 对齐需选中至少 2 个对象"); } catch (_) {} return; }
      const items = collectGeo();
      const lefts = items.map(i => i.r.left), rights = items.map(i => i.r.right);
      const tops = items.map(i => i.r.top), bottoms = items.map(i => i.r.bottom);
      const minL = Math.min(...lefts), maxR = Math.max(...rights);
      const minT = Math.min(...tops), maxB = Math.max(...bottoms);
      const cx = (minL + maxR) / 2, cy = (minT + maxB) / 2;
      items.forEach(it => {
        let dx = 0, dy = 0;
        const r = it.r;
        if (type === "left") dx = minL - r.left;
        else if (type === "right") dx = maxR - r.right;
        else if (type === "hcenter") dx = cx - (r.left + r.right) / 2;
        else if (type === "top") dy = minT - r.top;
        else if (type === "bottom") dy = maxB - r.bottom;
        else if (type === "vcenter") dy = cy - (r.top + r.bottom) / 2;
        if (dx !== 0 || dy !== 0) applyTransform(it.el, it.tx + dx, it.ty + dy, it.others);
      });
      try { markDirty && markDirty(); } catch (_) {}
      const NAME = { left: "左对齐", hcenter: "水平居中", right: "右对齐", top: "顶对齐", vcenter: "垂直居中", bottom: "底对齐" };
      try { toast && toast(`⬚ 已${NAME[type] || "对齐"} ${selected.length} 个对象`); } catch (_) {}
    }

    // 等距分布：axis ∈ h|v（按中心排序，首尾固定，中间元素中心等距）
    function distributeSelected(axis) {
      if (selected.length < 3) { try { toast && toast("ℹ 等距分布需选中至少 3 个对象"); } catch (_) {} return; }
      const items = collectGeo();
      const center = it => axis === "h" ? (it.r.left + it.r.right) / 2 : (it.r.top + it.r.bottom) / 2;
      const sorted = items.slice().sort((a, b) => center(a) - center(b));
      const first = center(sorted[0]), last = center(sorted[sorted.length - 1]);
      const step = (last - first) / (sorted.length - 1);
      sorted.forEach((it, i) => {
        if (i === 0 || i === sorted.length - 1) return; // 首尾固定
        const target = first + step * i;
        const delta = target - center(it);
        if (delta !== 0) {
          if (axis === "h") applyTransform(it.el, it.tx + delta, it.ty, it.others);
          else applyTransform(it.el, it.tx, it.ty + delta, it.others);
        }
      });
      try { markDirty && markDirty(); } catch (_) {}
      try { toast && toast(`${axis === "h" ? "⇿ 水平" : "⇕ 垂直"}等距分布 ${selected.length} 个对象`); } catch (_) {}
    }

    // 批量字号：delta = +2 | -2，下限 8px，important 写回
    function bumpFontSize(delta) {
      if (!selected.length) return;
      selected.forEach(el => {
        let cur = 16;
        try { cur = parseFloat(getComputedStyle(el).fontSize) || 16; } catch (_) {}
        const next = Math.max(8, Math.round(cur + delta));
        try { el.style.setProperty("font-size", next + "px", "important"); } catch (_) {}
      });
      try { markDirty && markDirty(); } catch (_) {}
      try { toast && toast(`🅰 字号${delta > 0 ? "增大" : "减小"} → ${selected.length} 个对象`); } catch (_) {}
    }

    // 批量样式：prop ∈ color|background-color；important 写回压过页面 CSS
    function applyElStyle(prop, value, label) {
      if (!selected.length) return;
      selected.forEach(el => { try { el.style.setProperty(prop, value, "important"); } catch (_) {} });
      try { markDirty && markDirty(); } catch (_) {}
      try { toast && toast(`🎨 已设置${label || prop} → ${selected.length} 个对象`); } catch (_) {}
    }

    // ── 框选 marquee（Alt+拖触发） ──
    function startMarquee(e) {
      const ox = e.clientX, oy = e.clientY;
      let activated = false, cands = null;
      function onMove(ev) {
        const dx = ev.clientX - ox, dy = ev.clientY - oy;
        if (!activated) {
          if (Math.abs(dx) < MOVED && Math.abs(dy) < MOVED) return;
          activated = true;
          clearSelection();
          clearTextSelection();
          let list = candidateBlocks();
          if (!list.length) list = fallbackBlocks(); // 候选为空 → 退化为所有叶子块，保证可命中
          cands = list.map(el => ({ el, r: el.getBoundingClientRect() }));
          marquee = document.createElement("div");
          marquee.id = "__dc_ms_marquee";
          (document.documentElement || document.body).appendChild(marquee); // v1.17.1: 同 bar，脱离可编辑 body
        }
        ev.preventDefault();
        const x = Math.min(ox, ev.clientX), y = Math.min(oy, ev.clientY);
        const w = Math.abs(dx), h = Math.abs(dy);
        marquee.style.left = x + "px"; marquee.style.top = y + "px";
        marquee.style.width = w + "px"; marquee.style.height = h + "px";
        const box = { left: x, top: y, right: x + w, bottom: y + h };
        cands.forEach(c => {
          const r = c.r;
          // v1.15.5: 相交即选——候选层已由 candidateBlocks 展开为对象级（不含整页容器），
          //   选框碰到对象即选中，最大化"选得中"；防整页交给候选层展开 + tooBig 过滤。
          const overlap = !(r.right < box.left || r.left > box.right || r.bottom < box.top || r.top > box.bottom);
          c.el.classList.toggle("__dc_ms_on", overlap);
        });
      }
      function onUp(ev) {
        document.removeEventListener("mousemove", onMove, true);
        document.removeEventListener("mouseup", onUp, true);
        if (!activated) return; // 纯 Alt+点击不动 → 让给 BlockSpacingEditor
        ev.preventDefault(); ev.stopPropagation();
        suppressClickUntil = Date.now() + 350;
        if (marquee) { marquee.remove(); marquee = null; }
        selected = cands.filter(c => c.el.classList.contains("__dc_ms_on")).map(c => c.el);
        renderBar();
        // v1.15.4: console 诊断——候选对象与命中结果（便于回报粒度是否正确）
        try {
          console.log("[MS] 候选对象", cands.length, cands.slice(0, 12).map(c => descObj(c.el) + " " + Math.round(c.r.width) + "x" + Math.round(c.r.height)));
          console.log("[MS] 命中", selected.length, selected.slice(0, 12).map(descObj));
        } catch (_) {}
        if (selected.length) {
          try {
            const d = selected.slice(0, 3).map(descObj).join("、");
            toast && toast(`已框选 ${selected.length} 个：${d}${selected.length > 3 ? " …" : ""}`);
          } catch (_) {}
        } else {
          try {
            const near = cands.slice(0, 3).map(c => descObj(c.el)).join("、");
            toast && toast(`未命中：候选 ${cands.length} 个（${near || "无"}）`);
          } catch (_) {}
        }
      }
      document.addEventListener("mousemove", onMove, true);
      document.addEventListener("mouseup", onUp, true);
    }

    let initialized = false;
    function init() {
      if (initialized) return; // v1.17.4: 防重复初始化，避免事件监听器重复绑定
      initialized = true;
      ensureStyles();
      buildBar();

      // v1.16.0/.2: mousedown(capture)——
      //   · Shift+点击 = 多选手势：在 mousedown 即 preventDefault，阻止浏览器借此「扩展文字选区」
      //     （根治"点选时变成鼠标选择文字段"；click 不受影响，仍会触发加减选）
      //   · 无修饰键命中已选元素 = 群组拖动；点选区外 = 取消多选
      document.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        if (e.target && e.target.closest && e.target.closest(UI_SEL)) return;
        // v1.17.4: 如果点在已被 ImageEditor 选中的图片上，让 ImageEditor 处理（不拦截）
        if (e.target && e.target.tagName === "IMG" && e.target.classList.contains("__dc_img_selected")) return;
        if (e.shiftKey) { e.preventDefault(); return; } // 阻止文字选区，交给 click 做加减选
        if (selected.length && !e.metaKey && !e.ctrlKey) {
          const onSel = selected.some(el => el === e.target || (el.contains && el.contains(e.target)));
          if (onSel) { startGroupDrag(e); return; }
          clearSelection(); // 点到选区外 → 取消多选（不阻止后续，让文字编辑正常）
        }
      }, true);

      // click(capture)：吞掉拖动后的误触 click；Shift+点击 加减选
      document.addEventListener("click", (e) => {
        const onUI = !!(e.target && e.target.closest && e.target.closest(UI_SEL));
        // v1.15.1: suppress 窗口内只吞「编辑区」的误触 click；UI（工具条/各浮窗关闭按钮）一律放行，
        //          修复"框选/拖动后立刻点 ✕清空 或浮窗关闭按钮失灵"。
        if (Date.now() < suppressClickUntil) {
          if (!onUI) { e.preventDefault(); e.stopPropagation(); }
          return;
        }
        if (!e.shiftKey) return;
        if (onUI) return;
        e.preventDefault(); e.stopPropagation();
        clearTextSelection();
        // v1.16.1: 取消选取修复——若 Shift+点击落在某个已选元素(或其内部)，则移除该已选元素；
        //   否则按"点谁选谁"加选。解决"点谁选谁"时再次点击命中子节点、无法取消父级的问题。
        const hitSel = selected.find(el => el === e.target || (el.contains && el.contains(e.target)));
        if (hitSel) { rm(hitSel); return; }
        const b = blockOf(e.target);
        if (b) add(b);
      }, true);

      // keydown(capture)：方向键群组微调 / Delete 删除 / Esc 清空
      document.addEventListener("keydown", (e) => {
        if (!selected.length) return;
        if (e.target && e.target.matches && e.target.matches("input,textarea,select")) return;
        const step = e.shiftKey ? 10 : 1;
        if (e.key === "ArrowUp")    { e.preventDefault(); e.stopPropagation(); nudgeGroup(0, -step); }
        else if (e.key === "ArrowDown")  { e.preventDefault(); e.stopPropagation(); nudgeGroup(0, step); }
        else if (e.key === "ArrowLeft")  { e.preventDefault(); e.stopPropagation(); nudgeGroup(-step, 0); }
        else if (e.key === "ArrowRight") { e.preventDefault(); e.stopPropagation(); nudgeGroup(step, 0); }
        else if (e.key === "Delete")     { e.preventDefault(); e.stopPropagation(); deleteSelected(); }
        else if (e.key === "Escape")     { clearSelection(); }
      }, true);

      console.log("[saver] MultiSelect v1.16.3 ready (工具条已脱离可编辑 · Shift+点击多选/再点取消 · 拖动/方向键移动 · Delete 删除)");
    }

    return { init, clear: clearSelection };
  })();

  // 简化 toast（只用于 ImageEditor 内部提示）
  function toast(msg) {
    let t = document.getElementById("__dc_toast");
    if (!t) {
      t = document.createElement("div");
      t.id = "__dc_toast";
      t.style.cssText = `
        position: fixed; top: 56px; left: 50%; transform: translateX(-50%);
        z-index: 2147483645; padding: 10px 18px;
        background: #1A1D23; color: #fff; font-size: 13px;
        border-radius: 8px; border-left: 3px solid #C9A961;
        box-shadow: 0 6px 20px rgba(0,0,0,0.25);
        max-width: 80vw; text-align: center;
        pointer-events: none; opacity: 0; transition: opacity .2s;
      `;
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.style.opacity = "1";
    clearTimeout(t._hideT);
    t._hideT = setTimeout(() => { t.style.opacity = "0"; }, 2600);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Dirty 状态 & 快照
  // ───────────────────────────────────────────────────────────────────────────
  let isDirty = false;
  let debounceTimer = null;
  let lastSnapshotAt = 0;

  function setStatus(text, cls) {
    // v1.3: 同时更新两套状态元素（html 工具栏的 / md 壳子的），谁存在就更新谁
    const t1 = document.getElementById("__dc_status_text");
    const d1 = document.getElementById("__dc_dot");
    if (t1) t1.textContent = text;
    if (d1) d1.className = "dc-dot" + (cls ? " " + cls : "");
    const t2 = document.getElementById("md-status-text");
    const d2 = document.getElementById("md-dot");
    if (t2) t2.textContent = text;
    if (d2) d2.className = "md-dot" + (cls ? " " + cls : "");
  }

  function markDirty() {
    if (!isDirty) {
      isDirty = true;
      notifyParent("dirty_changed", { dirty: true });
    }
    setStatus("正在编辑…", "dirty");
    scheduleSnapshot();
  }

  function markClean() {
    isDirty = false;
    setStatus("已保存", "");
    notifyParent("dirty_changed", { dirty: false });
  }

  function scheduleSnapshot() {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => doSnapshot(false), 2000);
  }

  function serializeContent() {
    // v1.3: 按 MODE 分流
    if (MODE === "md") {
      var input = document.getElementById("md-input");
      return input ? input.value : "";
    }
    // html 模式：克隆当前 document 并移除 DocCenter 自己注入的元素
    const clone = document.documentElement.cloneNode(true);
    clone.querySelectorAll("#__dc_toolbar").forEach(n => n.remove());
    // v1.16.3: 剔除多选工具条 / 选框 / 其样式 + 选中高亮 class（防污染源文件）
    clone.querySelectorAll("#__dc_ms_bar, #__dc_ms_marquee").forEach(n => n.remove());
    clone.querySelectorAll("style#__dc_ms_styles").forEach(n => n.remove());
    clone.querySelectorAll(".__dc_ms_on").forEach(n => n.classList.remove("__dc_ms_on"));
    // v1.8.0: 剔除图片编辑器浮窗、色板、toast
    clone.querySelectorAll("#__dc_img_popover, #__dc_color_palette, #__dc_toast").forEach(n => n.remove());
    // v1.11.3: 剔除图片 resize handle 和 dropzone（防止保存到源文件）
    clone.querySelectorAll(".__dc_img_handle, .__dc_img_dropzone_top, .__dc_img_dropzone_bottom").forEach(n => n.remove());
    // v1.11.4: 剔除位置编辑器浮窗 + 清掉 .__dc_pos_selected outline class
    clone.querySelectorAll("#__dc_pos_popover").forEach(n => n.remove());
    clone.querySelectorAll(".__dc_pos_selected").forEach(n => n.classList.remove("__dc_pos_selected"));
    // v1.9.0: 剔除块间距编辑器浮窗、节奏模态、间距指示条
    clone.querySelectorAll("#__dc_block_popover, #__dc_rhythm_modal").forEach(n => n.remove());
    clone.querySelectorAll(".__dc_spacing_indicator").forEach(n => n.remove());
    clone.querySelectorAll(".__dc_block_selected").forEach(n => n.classList.remove("__dc_block_selected"));
    // v1.8.0: 剔除图片选中高亮 class（不污染源文件）
    clone.querySelectorAll("img.__dc_img_selected").forEach(n => n.classList.remove("__dc_img_selected"));
    clone.querySelectorAll("img").forEach(n => {
      if (n.classList && n.classList.length === 0) n.removeAttribute("class");
    });
    // saver script 和上下文也不写回
    clone.querySelectorAll('script[src="/saver-runtime.js"]').forEach(n => n.remove());
    clone.querySelectorAll("script").forEach(n => {
      if ((n.textContent || "").includes("__DOC_CENTER__")) n.remove();
    });
    // v1.8.0: 剔除我们注入的动态 style（__dc_img_styles / __dc_popIn_kf / __dc_anno_styles）
    clone.querySelectorAll("style#__dc_img_styles, style#__dc_popIn_kf, style#__dc_anno_styles").forEach(n => n.remove());
    // v1.9.0: 剔除块间距编辑器动态 style
    clone.querySelectorAll("style#__dc_block_styles").forEach(n => n.remove());
    // v1.11.4: 剔除位置编辑器动态 style
    clone.querySelectorAll("style#__dc_pos_styles").forEach(n => n.remove());
    // v1.9.3 【根治 A 类污染】：保存时剥离 body 上 DocCenter 自己注入的 contenteditable 和 outline 样式
    //   - 防止源文件被永久打上 contenteditable="true"，导致下次打开被 detectExistingEditor 误判
    //   - 只清 body / body 上的 style，不动用户真正的 contenteditable（如果用户故意加的，那是特殊场景，后续用白名单处理）
    const cloneBody = clone.querySelector("body");
    if (cloneBody) {
      // 仅当 contenteditable 是我们注入的"true"值时剥除（保留用户自设的 false/inherit 等）
      if (cloneBody.getAttribute("contenteditable") === "true") {
        cloneBody.removeAttribute("contenteditable");
      }
      // 剥除我们注入的 outline:none（避免污染用户原 body style）
      const bstyle = cloneBody.getAttribute("style") || "";
      if (bstyle) {
        const cleaned = bstyle
          .split(";")
          .map(s => s.trim())
          .filter(s => s && !/^outline\s*:\s*none\b/i.test(s))
          .join("; ");
        if (cleaned) cloneBody.setAttribute("style", cleaned);
        else cloneBody.removeAttribute("style");
      }
    }
    // v1.17.3: 兜底剔除所有 id 以 __dc_ 开头的注入 UI——防显式清单遗漏（如 #__dc_fm_toolbar /
    //   #__dc_shape_popover / #__dc_anno_popover / #__dc_anno_trigger / 各模块动态 <style> 等常驻或
    //   动态浮层残留进分享产物）。
    //   ⚠️ 批注标记 <mark class="__dc_annotation" id="__dc_anno_..."> 也带 __dc_ id，但它是用户内容
    //   （surroundContents 包裹着被批注的原文），必须排除，否则会连原文一起误删 → 数据丢失。
    clone.querySelectorAll('[id^="__dc_"]').forEach(n => {
      if (n.classList && n.classList.contains("__dc_annotation")) return; // 保留用户批注标记及其原文
      try { n.remove(); } catch (_) {}
    });
    // 兜底：彻底清理所有 __dc_ 开头的 class（防止遗漏）
    clone.querySelectorAll("[class]").forEach(n => {
      const cls = (n.getAttribute("class") || "").split(/\s+/).filter(c => c && !c.startsWith("__dc_"));
      if (cls.length === 0) n.removeAttribute("class");
      else n.setAttribute("class", cls.join(" "));
    });
    // 移除注入标记前后空行
    let html = "<!DOCTYPE html>\n" + clone.outerHTML;
    html = html.replace(/<!-- html-doc-center:saver-injected -->\s*/g, "");
    return html;
  }

  async function doSnapshot(force) {
    const now = Date.now();
    if (!force && !isDirty) return;
    if (!force && now - lastSnapshotAt < 1500) return; // 节流
    lastSnapshotAt = now;

    try {
      const content = serializeContent();
      const resp = await fetch(SERVER + "/api/snapshot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: FILE_PATH, content: content }),
      });
      const data = await resp.json();
      if (data.ok) {
        setStatus("草稿已缓存 " + new Date().toLocaleTimeString(), "dirty");
        notifyParent("snapshot_ok", { snapshotPath: data.snapshot_path });
      } else {
        setStatus("快照失败: " + (data.error || "unknown"), "dirty");
      }
    } catch (e) {
      console.warn("[saver] 快照失败", e);
      setStatus("快照失败（离线？）", "dirty");
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 监听编辑事件
  // ───────────────────────────────────────────────────────────────────────────
  // 用户最近一次真实交互的时间戳（keydown / mousedown / paste / cut）
  // 只有在"用户刚刚交互过"的时间窗内发生的 DOM 变更才算真编辑，
  // 用来排除：页面自带 JS 动画、滚动触发的 class 切换、CSS 过渡引起的属性变化等。
  let lastUserInteractAt = 0;
  const USER_INTERACT_WINDOW_MS = 800;

  function markUserInteract() { lastUserInteractAt = Date.now(); }
  function isWithinUserWindow() {
    return Date.now() - lastUserInteractAt < USER_INTERACT_WINDOW_MS;
  }

  function bindListeners() {
    // v1.3: md 模式只监听 textarea，不挂 MutationObserver（无 DOM 抖动问题）
    if (MODE === "md") {
      const input = document.getElementById("md-input");
      if (input) {
        input.addEventListener("input", function () { markDirty(); });
      }
      // 关闭前兜底一次
      window.addEventListener("beforeunload", function () {
        if (isDirty) doSnapshot(true);
      });
      return;
    }

    // ─── 以下为 html 模式原逻辑（0 改动）─────────────────────────────────────
    // 用户真实交互信号（捕获阶段，先于任何处理）
    const interactOpts = { capture: true, passive: true };
    document.addEventListener("keydown", markUserInteract, interactOpts);
    document.addEventListener("mousedown", markUserInteract, interactOpts);
    document.addEventListener("paste", markUserInteract, interactOpts);
    document.addEventListener("cut", markUserInteract, interactOpts);
    document.addEventListener("drop", markUserInteract, interactOpts);

    // v1.9.5: Enter 键行为修正
    //   背景：PPT 式 HTML 的页面容器常用 overflow:hidden + flex 居中 + 固定 min-height，
    //         浏览器默认 Enter 在这种 DOM 里插入 <div><br></div> 会被父容器样式吞掉或裁掉，
    //         用户感知为"按 Enter 没反应"。
    //   方案：主动拦截 Enter，在当前块内插入 <br>（insertLineBreak），行内换行而非块级新段。
    //   Shift+Enter / Cmd+Enter 保持浏览器默认（给有特殊需求的原生编辑器让路）。
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Enter") return;
      if (e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.isComposing) return; // 中文输入法正在候选中

      // 只拦正文编辑。忽略 DocCenter UI 内的输入、表单元素、跳过非可编辑区域。
      const target = e.target;
      if (!target || target.nodeType !== 1) return;
      const tag = target.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (target.closest && (
        target.closest("#__dc_toolbar") ||
        target.closest("#__dc_img_popover") ||
        target.closest("#__dc_block_popover") ||
        target.closest(".__dc_anno_pop")
      )) return;

      // 光标所在节点必须位于 contenteditable 区域内
      const sel = window.getSelection && window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const anchor = sel.anchorNode;
      const anchorEl = anchor && (anchor.nodeType === 1 ? anchor : anchor.parentElement);
      if (!anchorEl || !anchorEl.isContentEditable) return;

      // v1.9.5 关键补丁：光标在 SVG / MathML 内部时直接吞掉 Enter，不插任何节点
      //   原因：在 SVG <text> 里 execCommand("insertLineBreak") 会产出 HTML <br>，
      //         污染 SVG DOM，导致 SVG 文字丢失 / 布局崩坏（v1.9.4 造成过实际破坏）
      //   SVG <text> 本就不支持 HTML 换行语义，Enter 在此处语义上就应无效
      const isInSvg = (typeof SVGElement !== "undefined" && anchorEl instanceof SVGElement) ||
                      (anchorEl.closest && anchorEl.closest("svg"));
      const isInMath = anchorEl.closest && anchorEl.closest("math");
      if (isInSvg || isInMath) {
        e.preventDefault();
        return;
      }

      // 用 insertLineBreak 在当前块内插 <br>，不产生新 <div>/<p> 块，不受父 overflow/flex 吞噬
      e.preventDefault();
      try {
        document.execCommand("insertLineBreak");
      } catch (_) {
        // 兜底：手动 Range 插 <br>
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const br = document.createElement("br");
        range.insertNode(br);
        // 把光标移到 br 之后
        range.setStartAfter(br);
        range.setEndAfter(br);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      markUserInteract();
      markDirty();
    }, true);

    // contenteditable 的 input 事件：必须是用户交互窗口内才算脏
    document.addEventListener("input", function () {
      if (!isWithinUserWindow()) return;
      markDirty();
    }, true);

    // MutationObserver：只看内容变化（childList / characterData），不看 attributes。
    // 且必须在用户交互窗口内才算真编辑，用来排除页面自带 JS 引起的 DOM 变化。
    const mo = new MutationObserver(function (muts) {
      if (!isWithinUserWindow()) return;
      for (const m of muts) {
        const t = m.target;
        // 忽略 DocCenter 自己注入的元素
        if (t && t.closest && t.closest("#__dc_toolbar")) continue;
        // 忽略 <script> <style> 自身的变化（页面 JS 动态加载常见）
        const tag = (t && t.nodeType === 1 && t.tagName) ? t.tagName.toLowerCase() : "";
        if (tag === "script" || tag === "style") continue;
        markDirty();
        break;
      }
    });

    // 延迟 1 秒再开始监听，避开页面 JS 初始化引起的 DOM 抖动
    setTimeout(() => {
      if (document.body) {
        mo.observe(document.body, {
          childList: true,
          subtree: true,
          characterData: true,
          // 不再监听 attributes —— 避免页面动画/滚动高亮等误报
          attributes: false,
        });
      }
    }, 1000);

    // 关闭前兜底一次
    window.addEventListener("beforeunload", function () {
      if (isDirty) doSnapshot(true);
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // v1.16.4: 统一隔离所有 DocCenter 唤起的浮层 UI（工具栏 / 各浮窗 / 色板 / 菜单 / 面板 / 批注…）
  //   它们都 appendChild 到 contenteditable 的 body 内，默认继承可编辑性 → 文字会被选词、
  //   点击易进入文字编辑而非按钮 click。统一规则：
  //     ① 全局 CSS：所有 [id^="__dc_"] 容器及子树 user-select:none（input/textarea/可编辑输入除外）；
  //     ② MutationObserver：给已存在 + 后续动态唤起的 __dc_ UI 根元素设 contenteditable="false"。
  //   这些 UI 在 serializeContent 时按 id 剔除，不会污染源文件。
  // ───────────────────────────────────────────────────────────────────────────
  function installUIIsolation() {
    if (document.getElementById("__dc_ui_isolation")) return;
    const s = document.createElement("style");
    s.id = "__dc_ui_isolation";
    s.textContent =
      '[id^="__dc_"], [id^="__dc_"] * { -webkit-user-select: none !important; user-select: none !important; }' +
      '[id^="__dc_"] input, [id^="__dc_"] textarea, [id^="__dc_"] [contenteditable="true"] { -webkit-user-select: text !important; user-select: text !important; }';
    (document.head || document.documentElement).appendChild(s);

    const isolate = (el) => {
      if (el && el.nodeType === 1 && el.id && el.id.indexOf("__dc_") === 0) {
        if (el.getAttribute("contenteditable") !== "false") el.setAttribute("contenteditable", "false");
      }
    };
    try { document.querySelectorAll('[id^="__dc_"]').forEach(isolate); } catch (_) {}
    try {
      const mo = new MutationObserver(muts => {
        muts.forEach(m => m.addedNodes && m.addedNodes.forEach(isolate));
      });
      if (document.body) mo.observe(document.body, { childList: true });
    } catch (_) {}
    console.log("[saver] UI isolation ready (所有唤起的浮层工具不可选词/不可编辑)");
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 启动
  // ───────────────────────────────────────────────────────────────────────────
  function boot() {
    if (MODE === "md") {
      // md 模式：壳子页面已自带 header 状态胶囊，不注入 DocCenter 工具栏
      bindListeners();
      notifyParent("ready", {
        filePath: FILE_PATH,
        hasExistingEditor: true,  // md 壳子自带编辑器，告诉 app.js 走"原生编辑器"分支
        mode: "md",
      });
      console.log("[saver] md runtime ready. file=", FILE_PATH);
      return;
    }
    // html 模式（原逻辑）
    installUIIsolation(); // v1.16.4: 须在创建工具栏/浮窗前启动，统一隔离所有唤起的浮层 UI
    injectMinimalToolbar();
    installSelectionTracker(); // v1.8.2
    AnnotationSystem.init();
    // v1.8.0: 图片编辑系统（不论是否有原生编辑器都启用，仅和文字工具栏分离）
    //   - 仅当 body 或父容器可编辑时图片操作才有意义
    //   - 但 init 放在这里无副作用：无可编辑 body 时用户点图无效而已
    // v1.15.0: 多选系统先于其它交互模块 init，使其 capture 监听最先注册（Shift点选/Alt框选优先接管）
    try { MultiSelect.init(); } catch (e) { console.warn("[saver] MultiSelect init fail", e); }
    try { ImageEditor.init(); } catch (e) { console.warn("[saver] ImageEditor init fail", e); }
    try { BlockSpacingEditor.init(); } catch (e) { console.warn("[saver] BlockSpacingEditor init fail", e); }
    try { ElementPositioner.init(); } catch (e) { console.warn("[saver] ElementPositioner init fail", e); }
    // BlockReorderer 已被 FreeContentMover 取代，避免双套拖拽交互混乱（保留代码以便回滚）
    // try { BlockReorderer.init(); } catch (e) { console.warn("[saver] BlockReorderer init fail", e); }
    try { ShapeEditor.init(); } catch (e) { console.warn("[saver] ShapeEditor init fail", e); }
    try { FreeContentMover.init(); } catch (e) { console.warn("[saver] FreeContentMover init fail", e); }
    try { UndoManager.init(); } catch (e) { console.warn("[saver] UndoManager init fail", e); }
    bindListeners();
    notifyParent("ready", {
      filePath: FILE_PATH,
      hasExistingEditor: HAS_EXISTING_EDITOR,
    });
    console.log("[saver] runtime ready. file=", FILE_PATH, "existingEditor=", HAS_EXISTING_EDITOR);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
