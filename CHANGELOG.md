# Changelog

> Brief bilingual highlights. For detailed technical history (in Chinese), see [docs/CHANGELOG-detailed.md](docs/CHANGELOG-detailed.md).
>
> 双语精简版。详细技术日志（含 Bug 三段式与设计决策）见 [docs/CHANGELOG-detailed.md](docs/CHANGELOG-detailed.md)。

This project follows [Semantic Versioning](https://semver.org/).

---

## v1.17.7 — Popover Position Fix + Escape Close · 弹窗定位修复 + Escape关闭
*2026-06-29 · v1.17.7*

**EN**
- 🐞 **Fix**: color palette and more menu now position correctly (no off-screen overflow). Root cause: `requestAnimationFrame` approach had race conditions and `right`/`left` conflicts. Fix: synchronous dimension computation (append hidden → read `getBoundingClientRect()` → compute position → show).
- 🎯 **Close button**: moved to top of color palette (was at bottom, invisible if content tall). Added `position: sticky; top: 0;` to keep it visible when scrolling.
- ⌨️ **Global Escape**: added global `keydown` listener that closes the topmost popup (checks `__dc_color_palette`, `__dc_more_menu`, etc.). Users can now press `Escape` to close any open panel.
- 🐞 **Fix**: overflow logic bug in color palette positioning (condition was always false). Rewrote to simple `if (finalTop + ph > vh - 8)` check.

**中文**
- 🐞 **修复**：调色板和更多菜单现在定位准确（不再溢出屏幕）。根因：`requestAnimationFrame` 方案存在竞争条件且 `right`/`left` 冲突。修复：同步尺寸计算（挂 DOM(隐藏) → 读 `getBoundingClientRect()` → 计算位置 → 显示）。
- 🎯 **关闭按钮**：移到调色板顶部（之前在底部，内容长时不可见）。加 `position: sticky; top: 0;` 确保滚动时始终可见。
- ⌨️ **全局 Escape**：加全局 `keydown` 监听，关闭最上层弹窗（依次检查各 popover ID）。用户现在可以按 `Escape` 关闭任何打开的面板。
- 🐞 **修复**：调色板定位的下溢出逻辑 bug（条件永远为 false）。重写为简单检查。

---

## v1.17.6 — Button Click Fix + Panel Overflow Guard · 按钮修复 + 面板溢出防护
*2026-06-29 · v1.17.6*

**EN**
- 🐞 **Fix**: toolbar buttons (B/I/U/align/highlight/undo/redo) now work reliably even when text selection was lost before click. Root cause: `execCommand` ran on empty selection → no-op. Fix: added `restoreSelection()` before every `execCommand` call in the bar click handler.
- 📐 **Overflow guard**: all popovers now have `max-height` (70vh~75vh) + `overflow-y: auto` to prevent content from overflowing the viewport after adding close buttons:
  - `#__dc_color_palette` → max-height: 70vh
  - `#__dc_more_menu` → max-height: 70vh
  - `#__dc_block_popover` → max-height: 75vh
  - `#__dc_shape_popover` → max-height: 75vh
  - `#__dc_anno_popover` → max-height: 70vh

**中文**
- 🐞 **修复**：工具栏按钮（加粗/斜体/下划线/对齐/高亮/撤销/重做）现在在选区丢失后点击仍能正常工作。根因：`execCommand` 在空选区上执行为空操作。修复：在每次 `execCommand` 前调用 `restoreSelection()` 恢复选区。
- 📐 **溢出防护**：所有弹出面板统一加了 `max-height`(70vh~75vh) + `overflow-y: auto`，防止新增关闭按钮后内容超出屏幕：
  - 调色板 → 70vh
  - 更多菜单 → 70vh
  - 块间距编辑器 → 75vh
  - 形状编辑器 → 75vh
  - 批注弹窗 → 70vh

---

## v1.17.5 — Toolbar Close Fix + Selection Persistence · 工具栏关闭修复 + 选中状态保持
*2026-06-29 · v1.17.5*

**EN**
- 🐞 **Fix**: all popovers (block spacing, color palette, etc.) can now be closed reliably. `deselectBlock()` now removes popover from DOM (instead of hiding), preventing multiple popovers from accumulating.
- 🎨 **Color palette**: added « ✕ Close » button to `#__dc_color_palette` (was missing; users had to click outside to close).
- 🎯 **Selection persistence**: `applyInlineStyleToSelection()` now forcibly re-saves `_savedRange` at the end, ensuring font-size/color adjustments can be applied consecutively without re-selecting text.

**中文**
- 🐞 **修复**：所有 popover（块间距、调色板等）现在都能可靠关闭。`deselectBlock()` 现在从 DOM 中移除 popover（而非隐藏），防止多个 popover 累积。
- 🎨 **调色板**：给 `#__dc_color_palette` 加「✕ 关闭」按钮（之前缺失；用户只能点外部关闭）。
- 🎯 **选中状态保持**：`applyInlineStyleToSelection()` 最后强制重新保存 `_savedRange`，确保调整字体大小/颜色后可以连贯继续调整，无需重新选中文字。

---

## v1.17.4 — Multi-Select Bar Selection Fix + Init Guard · 工具栏选词修复 + 防重复初始化
*2026-06-29 · v1.17.4*

**EN**
- 🐞 **Fix**: multi-select toolbar text could still be highlighted when dragging selection from editable area (despite v1.17.1's `documentElement` mount). Strengthened with: `user-select:none !important` on all bar children, `draggable="false"`,主动清除文字选区 in mousedown, and removal of stale bar before creating new one.
- 🛡️ **Init guard**: `init()` now has `initialized` flag to prevent duplicate event listener binding (which caused "previous modification still executing" feedback).
- 🧹 **Cleanup**: `buildBar()` now removes stale `#__dc_ms_bar` from DOM before creating new one (prevents multiple bars from coexisting after multiple injections).

**中文**
- 🐞 **修复**：多选工具栏文字仍可能被从可编辑区拖拽划词选中（v1.17.1 的 `documentElement` 挂载不够彻底）。加强防护：`user-select:none !important` 应用到工具栏内所有元素、`draggable="false"`、mousedown 主动清除文字选区、创建新工具栏前先移除 DOM 中残留的旧工具栏。
- 🛡️ **防重复初始化**：`init()` 新增 `initialized` 标志，防止事件监听器重复绑定（导致"上一个修改还在执行"的反馈）。
- 🧹 **清理**：`buildBar()` 创建新工具栏前先移除 DOM 中已存在的 `#__dc_ms_bar`（防止多次注入后多个工具栏共存）。

---

## v1.17.3 — Export Purity: Sweep Residual UI · 导出纯净度：兜底清除残留 UI
*2026-06-10 · v1.17.3*

**EN**
- 🧹 **Cleaner output**: `serializeContent` now sweeps *all* injected UI via `[id^="__dc_"]` as a safety net — the removal list used to be enumerated id-by-id and missed always-on/dynamic floaters (e.g. `#__dc_fm_toolbar`, `#__dc_shape_popover`, `#__dc_anno_popover`, per-module `<style>`), which could linger (invisibly) in saved/shared HTML.
- 🛡️ **Annotation-safe**: annotation marks `<mark class="__dc_annotation" id="__dc_anno_...">` also carry a `__dc_` id but wrap the user's original text — explicitly excluded from the sweep to avoid deleting content.

**中文**
- 🧹 **产物更干净**：`serializeContent` 新增 `[id^="__dc_"]` 兜底清除**所有**注入 UI——此前是逐个 id 列举，漏掉了常驻/动态浮层（如 `#__dc_fm_toolbar`、`#__dc_shape_popover`、`#__dc_anno_popover`、各模块动态 `<style>`），它们可能（隐形地）残留进保存/分享的 HTML。
- 🛡️ **批注安全**：批注标记 `<mark class="__dc_annotation" id="__dc_anno_...">` 也带 `__dc_` id，但它包裹着用户原文——已显式排除，避免误删内容。

---

## v1.17.2 — Free-Mover Toolbar Close/Cancel · 浮动移动工具条增加取消/关闭
*2026-06-10 · v1.17.2*

**EN**
- ✕ **Close/Cancel**: the floating "📦 Move here / 📐 Float" toolbar (`#__dc_fm_toolbar`, shown after selecting text) now has an explicit ✕ button that clears the selection and hides the toolbar — previously it could only be dismissed implicitly (click elsewhere / ESC), with no obvious exit.
- ℹ️ ShapeEditor (`#__dc_shape_popover`) already had a working ✕ (close + deselect outline); left unchanged.

**中文**
- ✕ **取消/关闭**：选中文字后弹出的「📦 拖到这里 / 📐 浮动定位」浮动工具条（`#__dc_fm_toolbar`）新增显式 ✕ 按钮，点击即清空选区并隐藏工具条——此前只能靠「点别处 / ESC」隐式关闭，缺少明确退出路径。
- ℹ️ 形状编辑面板（`#__dc_shape_popover`）的 ✕（关闭 + 取消选中描边）本就完整，未改动。

---

## v1.17.1 — Multi-Select Toolbar Selection Isolation Fix · 多选工具栏选词隔离修复
*2026-06-10 · v1.17.1*

**EN**
- 🐞 **Fix**: multi-select toolbar (`#__dc_ms_bar`) text could still be highlighted by dragging a text selection from the editable content area into it — the `contenteditable="false"` block was swallowed *atomically* into the parent selection (neither `user-select:none` nor `contenteditable="false"` blocks cross-node selection extension), which then broke clicks like "Clear".
- 🧱 **Root fix**: mount the toolbar (and marquee box) on `<html>` (`documentElement`) instead of the editable `body`, making it an *outside sibling* — selections inside the editable region now stop at the `body` boundary and can never reach the toolbar.
- 🛡️ Hardened toolbar `user-select:none` to `!important`; `clearSelection` now also clears any leftover text selection.

**中文**
- 🐞 **修复**：多选工具栏（`#__dc_ms_bar`）的文字仍能被「从可编辑内容区向外拖拽划词」选中高亮——它作为 `contenteditable="false"` 不可编辑块被**整体吞进**父级选区（`user-select:none` 与 `contenteditable="false"` 都挡不住跨节点的选区延伸），进而导致「清空」等点击失效。
- 🧱 **根治**：将工具栏（及框选框）挂到 `<html>`（`documentElement`）而非可编辑 `body`，使其成为 body 的「外部兄弟」——可编辑区选区到 body 边界即止，再也吞不到工具栏。
- 🛡️ 工具栏 `user-select:none` 升级为 `!important`；`clearSelection` 同时清掉残留文字选区。

---

## v1.17.0 — Multi-Select Align · Distribute · Batch Style · 多选对齐/分布/批量样式
*2026-06-10 · v1.17.0*

**EN**
- 📐 **Align (6)**: left / h-center / right / top / v-center / bottom for the multi-select toolbar (needs ≥2 objects)
- 🪜 **Distribute (2)**: even horizontal / vertical spacing (needs ≥3 objects) — first & last fixed, middles equally spaced by center
- 🎨 **Batch style**: font-size A−/A+ (step 2px, min 8px), text color & background color pickers (live apply)
- 🐞 **Crash fix**: defined the 4 functions (`alignSelected/distributeSelected/bumpFontSize/applyElStyle`) that were already *called* but never *defined* — eliminating the `ReferenceError` on clicking align/distribute/font/color
- ♻️ Align/distribute reuse the existing "overlay translate offset" mechanism (`parseTransform/applyTransform`), consistent with group-drag & arrow-nudge, so undo & draft snapshots work automatically

**中文**
- 📐 **对齐（6）**：左 / 水平居中 / 右 / 顶 / 垂直居中 / 底（需选中 ≥2 个对象）
- 🪜 **等距分布（2）**：水平 / 垂直等距（需 ≥3 个）——首尾固定，中间按中心等距分布
- 🎨 **批量样式**：字号 A−/A+（步进 2px，下限 8px）、文字色 / 背景色取色器（实时应用）
- 🐞 **崩溃修复**：补回 4 个"已被调用但从未定义"的函数（`alignSelected/distributeSelected/bumpFontSize/applyElStyle`），消除点击对齐/分布/字号/取色器时必现的 `ReferenceError`
- ♻️ 对齐/分布复用既有"叠加 translate 偏移"机制（`parseTransform/applyTransform`），与群组拖动、方向键微调一致，撤销栈/草稿快照自动生效

---

## v1.16.4 — Universal UI Isolation · 所有浮层工具统一隔离
*2026-06-10 · v1.16.4*

**EN**
- 🧰 **Every popped-up DocCenter UI is now isolated**: extending v1.16.3's fix to all floating UI (top toolbar / popovers / color palette / menus / shape panel / free-move bar / annotation…) via one mechanism — a global stylesheet makes any `[id^="__dc_"]` non-selectable (inputs excepted), and a `MutationObserver` auto-sets `contenteditable="false"` on existing + future `__dc_` UI roots
- 🛡️ Prevents text-selection / accidental editing on toolbars so their buttons always click; doesn't pollute the saved file (UIs stripped by id at save time)

**中文**
- 🧰 **所有唤起的 DocCenter 浮层工具统一隔离**：把 v1.16.3 给多选工具条的隔离规则推广到全部浮层 UI（顶部工具栏 / 各浮窗 / 色板 / 菜单 / 形状面板 / 自由移动条 / 批注…），用一套机制完成——全局样式让任意 `[id^="__dc_"]` 不可选词（输入框除外），`MutationObserver` 给已存在 + 后续动态唤起的 `__dc_` UI 根自动设 `contenteditable="false"`
- 🛡️ 杜绝在工具栏上选词 / 误入编辑，按钮稳定可点；不污染保存的源文件（保存时按 id 剔除）

---

## v1.16.3 — Toolbar Isolated from Editing · 工具条脱离可编辑
*2026-06-10 · v1.16.3*

**EN**
- 🧰 **Multi-select toolbar no longer editable/selectable**: it lives inside the `contenteditable` body, so it inherited editability — now set `contenteditable="false"` + `user-select:none` + `mousedown` preventDefault, so its text can't be selected and the ✕ Clear / 🗑 Delete buttons always click
- 🧼 **Save no longer pollutes the file**: `serializeContent` now also strips `#__dc_ms_bar` / `#__dc_ms_marquee` / its `<style>` and the `__dc_ms_on` highlight class (previously the toolbar could be written into the saved HTML)

**中文**
- 🧰 **多选工具条脱离可编辑**：它挂在 `contenteditable` 的 body 内、继承了可编辑性——现设 `contenteditable="false"` + `user-select:none` + `mousedown` preventDefault，工具条文字不再被选词，✕清空 / 🗑删除 按钮稳定可点
- 🧼 **保存不再污染源文件**：`serializeContent` 补充剔除 `#__dc_ms_bar` / `#__dc_ms_marquee` / 其 `<style>` 及 `__dc_ms_on` 高亮类（此前工具条可能被写进保存的 HTML）

---

## v1.16.2 — No Stray Text Selection · 点选不再误选文字
*2026-06-10 · v1.16.2*

**EN**
- 🧹 **Shift+click no longer starts a text selection**: prevented at `mousedown`, so multi-select clicks stay clean (no blue text highlight); `click` still toggles selection as before

**中文**
- 🧹 **`Shift+点击` 不再触发选中文字段**：在 `mousedown` 阶段就阻止浏览器扩展文字选区，多选点击保持干净（不出现蓝色文字高亮）；`click` 仍正常加减选

---

## v1.16.1 — Deselect + Movable Text · 取消选取 + 文字可移动
*2026-06-10 · v1.16.1*

**EN**
- ↩️ **Deselect fixed**: `Shift+click` on an already-selected element (or anywhere inside it) now removes it from the selection — previously clicking a child node re-added it instead of toggling off
- ✍️ **Text is movable now**: `inline` elements get a temporary `inline-block` before moving, so `transform` actually applies — text spans can be dragged / nudged like any other object

**中文**
- ↩️ **修复取消选取**：`Shift+点击` 已选元素（或其内部任意处）即可取消选中——此前点到子节点会变成再加选而非取消
- ✍️ **文字现在可移动**：移动前把 `inline` 元素临时设为 `inline-block`，让 `transform` 生效——文字片段也能像其它对象一样拖动 / 方向键微调

---

## v1.16.0 — Click-to-Select (no marquee) · 改纯点选：Shift 多选
*2026-06-10 · v1.16.0*

**EN**
- 🖱️ **Marquee removed; click-to-select instead**: `Shift + click` to add/remove from selection
- 🎯 **Pick exactly what you click**: any element — container / image / text wrapper — is selectable; the only exclusions are the editing root (body) and full-page containers (so you can't select the whole page)
- ↔️ Group move / arrow-key nudge / `Delete` / `Esc` unchanged; group-drag now triggers when you press on any selected element

**中文**
- 🖱️ **移除框选，改为点选**：`Shift + 点击` 加入/移出选区
- 🎯 **点谁选谁**：容器、图片、文字所在元素都能选；唯一排除编辑根(body)与铺满整页的容器（不允许选中整页）
- ↔️ 群组移动 / 方向键微调 / `Delete` / `Esc` 不变；在任一已选元素上按下即可整体拖动

---

## v1.15.5 — Intersect-to-Select · 框选相交即选（彻底能选中）
*2026-06-10 · v1.15.5*

**EN**
- 🎯 **Intersect-to-select**: since `candidateBlocks` already expands candidates down to object level (no full-page containers), the marquee now selects any object it touches — no more coverage threshold that made small boxes select nothing
- 🧯 **Empty-candidate fallback**: if candidate detection returns nothing, it falls back to all leaf-level blocks so the marquee always has something to hit
- 🔎 On miss, the toast directly shows candidate count + first tags (no need to open Console)

**中文**
- 🎯 **相交即选**：候选层已被 `candidateBlocks` 展开到对象级（不含整页容器），框选现在"碰到对象即选中"——去掉了让小框选不中东西的覆盖率门槛
- 🧯 **空候选兜底**：万一候选识别为空，退化为所有叶子级块，保证框选总能命中
- 🔎 未命中时 toast 直接显示候选数与前几个标签（无需开 Console）

---

## v1.15.4 — Marquee Hit Rule Tuned · 框选命中规则修正（能选中卡片了）
*2026-06-10 · v1.15.4*

**EN**
- 🎯 **Marquee can select cards again**: the ≥55% coverage rule from v1.15.3 was too strict (a box smaller than a card selected nothing). New rule: if an object isn't much bigger than the box (≤4×) → **intersect-to-select**; only objects far larger than the box require ≥50% self-coverage (still blocks selecting the whole page)
- 🔎 Console diagnostics on marquee: prints candidate objects (tag.class + size) and what got hit — paste it back if granularity looks off

**中文**
- 🎯 **框选又能选中卡片了**：v1.15.3 的"覆盖 ≥55%"太严（框比卡片小就什么都选不中）。新规则：对象不比选框大太多（≤4 倍）→ **相交即选**；只有远大于选框的对象才要求覆盖自身 ≥50%（仍然挡住"选中整页"）
- 🔎 框选时 Console 打印候选对象（标签.类名 + 尺寸）与命中结果——粒度不对可直接回报

---

## v1.15.3 — Marquee Coverage Rule + Diagnostics · 框选覆盖率兜底 + 可诊断
*2026-06-10 · v1.15.3*

**EN**
- 🛡️ **Coverage-based hit test**: an object is selected only when the marquee covers ≥55% of its own area — structurally prevents "drag a small box yet select a huge container / the whole page", no longer relying on perfect container detection
- 🔎 **Diagnostic toast**: after marquee it shows what got selected (e.g. `div.ip-card ×3`), so mis-granularity can be reported precisely
- 🏷️ **Version stamp v1.15.3** in console + **cache-bust** (`?v=mtime`) on the injected script, so you can confirm the latest code is actually running (hard-refresh the file)
- 🔒 marquee element added to the UI allowlist

**中文**
- 🛡️ **覆盖率命中规则**：框选覆盖某对象 ≥55% 自身面积才选中——从结构上杜绝"框一小块却选中超大容器/整页"，不再依赖容器识别是否完美
- 🔎 **诊断 toast**：框选后显示实际选中了什么（如 `div.ip-card ×3`），粒度不对可精准回报
- 🏷️ console 打印 **版本号 v1.15.3** + 注入脚本加 **cache-bust**（`?v=mtime`），便于确认确实在跑最新代码（请对文件硬刷新）
- 🔒 marquee 元素纳入 UI 白名单

---

## v1.15.2 — Smart Object Granularity · 框选粒度真正修复
*2026-06-10 · v1.15.2*

**EN**
- 🎯 **Marquee now lands on real cards, not the whole page**: instead of stopping at the big transparent grid/list wrapper, it drills through layout containers and stops at elements with a "card look" (background / border / shadow / radius) or content leaves
- 🧠 A container with ≥2 block children **and no visual style** is treated as a layout wrapper and expanded; the first element with card styling (e.g. an `ip-card`) is the selectable object
- 🔗 Click-pick and marquee now share the **same granularity** (both via `candidateBlocks`), so behavior is consistent

**中文**
- 🎯 **框选真正落在卡片上、不再选中整页**：不再停在装着多张卡片的透明网格/列表大容器，而是穿过布局容器、停在「有卡片外观（背景/边框/阴影/圆角）或内容叶子」的元素
- 🧠 判据：一个元素若有 ≥2 个块级子且**自身无视觉样式** → 视为布局容器并展开；遇到第一个有卡片样式的元素（如 `ip-card`）即停为可选对象
- 🔗 点选与框选共用**同一套粒度**（都走 `candidateBlocks`），行为一致

---

## v1.15.1 — Multi-select Fixes · 多选两处修复
*2026-06-10 · v1.15.1*

**EN**
- 🐞 **Marquee no longer grabs the whole page**: full-page wrapper/background containers are excluded; selection now lands on real cards / images / headings only
- 🐞 **Close buttons work right after using multi-select**: the post-drag click-suppression no longer swallows clicks on the toolbar / popovers (✕ clear, panel close, etc.)
- 🔒 Widened the UI allowlist (shape panel / free-move bar / annotation) so their buttons are never intercepted

**中文**
- 🐞 **框选不再选中整页**：排除铺满整页的页级容器（背景/page 包裹层），框选/点选只命中真正的卡片/图片/标题
- 🐞 **用完多选后关闭按钮可正常点**：框选/拖动后的 click 抑制窗口不再吞掉工具条/浮窗上的按钮（✕清空、面板关闭等）
- 🔒 补全 UI 白名单（形状面板/自由移动条/批注），其按钮一律放行不拦截

---

## v1.15.0 — Multi-select (MVP) · 多选：框选 + Shift 点选
*2026-06-10 · v1.15.0*

**EN**
- 🎯 **Select multiple objects at once** (PPT-style): **Alt + drag** to marquee-select, **Shift + click** to add/remove from the selection
- 🧲 **Smart object granularity**: picks top-level blocks (cards / images / headings), not deep leaf nodes
- ↔️ **Move as a group**: drag any selected object to move them all (synced `transform`); arrow keys nudge (Shift = 10px)
- 🗑 **Batch delete**: floating toolbar 🗑 or `Delete`; everything goes through the existing undo (Cmd+Z) & draft-snapshot pipeline
- ⌨️ `Esc` / ✕ / click empty area to clear selection; doesn't interfere with text editing
- 🔭 Phase 2 (next): align / distribute / batch-restyle

**中文**
- 🎯 **一次选中多个对象**（参考 PPT）：**Alt + 拖动**框选，**Shift + 点击**加入/移出选区
- 🧲 **智能对象粒度**：优先选顶层块（卡片/图片/标题），不下钻到内部碎叶子
- ↔️ **整体移动**：拖动选区内任一对象即可全体同步移动（`transform`）；方向键微调（Shift=10px）
- 🗑 **批量删除**：浮动工具条 🗑 或 `Delete` 键；删除/移动自动进撤销栈（Cmd+Z）与草稿快照
- ⌨️ `Esc` / ✕ / 点空白处取消多选；与正常文字编辑互不干扰
- 🔭 第二期（下次）：对齐 / 等距分布 / 批量改样式

---

## v1.14.3 — Font-size Actually Applies · 字号"调了就生效"
*2026-06-10 · v1.14.3*

**EN**
- 🎯 **Font-size / color now win over page CSS**: inline styles are written with `important` priority, so selecting text and changing its size/color reliably applies even on pages whose stylesheet uses `!important` or high-specificity / `@media` rules (common in AI-generated reports)
- 🐞 Fixes the lingering "changing font-size does nothing" — root cause was plain inline styles being overridden by the page's `!important` rules (v1.14.1 only handled nested-span override & cross-element selections)
- ♻️ Reversible as before: `✕ clear` and re-adjusting still work (`removeProperty` clears important too); position/draft-snapshot saving unaffected

**中文**
- 🎯 **字号/字色现在能压过页面 CSS**：inline 样式以 `important` 优先级写入，因此在样式表用了 `!important` / 高优先级选择器 / `@media`（AI 生成的报告 HTML 很常见）的页面上，划词调字号/字色也能稳定生效
- 🐞 修复残留的"调字号没反应"——根因是普通 inline 样式被页面 `!important` 规则覆盖（v1.14.1 只处理了内层 span 嵌套覆盖与跨元素选区两类）
- ♻️ 仍可逆：`✕ 清除`、反复调整均正常（`removeProperty` 同样能移除 important）；位置/草稿快照保存不受影响

---

## v1.14.2 — Drag Image to Move · 图片直接拖动定位
*2026-06-10 · v1.14.2*

**EN**
- ✋ **Drag image body to move**: after selecting an image, just drag its body to freely reposition it anywhere on the page (pixel-precise `transform`) — no more hidden Cmd+long-press entry
- 📐 **Corners still resize**: the 4-corner handles keep resizing; body-drag = move, clear division of labor
- 💾 **Position auto-saved**: the offset is recorded inline and persisted via the existing draft-snapshot pipeline (no new storage format, no backend change)
- 📌 **Visible feedback**: after moving, the image panel flashes "✓ position recorded X/Y", noting it's auto-cached as a draft snapshot (distinct from writing back to the original file)
- ♻️ Image body-drag changed from "in-flow reorder" to "free positioning"; paragraph reorder is still available via the `⠿` handle

**中文**
- ✋ **拖动图片主体即移动**：选中图片后直接拖动图片主体即可把它移到页面任意像素位置（`transform` 记录坐标），不必再走隐蔽的 Cmd+长按入口
- 📐 **四角仍是缩放**：四个角 handle 继续改大小；主体拖动=移动，分工清晰互不干扰
- 💾 **位置自动保存**：偏移内联记录，复用现有草稿快照链路保存，不新增存储格式、不改后端
- 📌 **可见反馈**：移动后图片浮窗下方闪出「✓ 位置已记录 X/Y」，并说明已自动缓存为草稿快照（区别于写回原文件）
- ♻️ 图片主体拖动由原「段内重排」改为「自由定位」；段落级重排仍由 `⠿` 把手提供

---

## v1.14.1 — Font-size Reliability · Position-Save Feedback · 字号可靠性 + 位置反馈
*2026-06-09 · v1.14.1*

**EN**
- 🔤 **Font-size now sticks**: changing the size of already-styled or cross-element selections used to silently do nothing (inner span overrode the new outer one) — fixed by stripping same-property inner styles after wrapping
- 🧩 **Cross-element selections**: new per-text-node wrapping (`wrapSelectedTextNodes`) keeps block structure instead of collapsing multi-paragraph selections into one line
- 🎯 **Selection fallback**: if the selection is lost when you reach the toolbar, it's restored from the tracked range; truly-empty selection now shows a clear hint instead of failing silently
- 📌 **Position-save feedback**: nudging / dragging / X-Y apply / clear now flashes "✓ position recorded X/Y" in the panel, stating it's auto-cached as a draft snapshot (distinct from writing back to the original file)

**中文**
- 🔤 **字号终于调得动**：对"已经设过字号的文字"或"跨多个行内元素的选区"再调字号，之前因内层 span 压住外层而静默无效——现在包裹后清掉内部同名样式，确保新字号生效
- 🧩 **跨元素选区**：新增逐文本节点包裹（`wrapSelectedTextNodes`），保留块级结构，不再把跨段选区压成一行
- 🎯 **选区兜底**：点工具栏导致选区丢失时自动从追踪 range 恢复；确实空选区会明确提示"请先划选文字"，不再静默失败
- 📌 **位置保存反馈**：方向键/拖动/应用 X-Y/清除后，浮窗闪出"✓ 位置已记录 X/Y"，并说明已自动缓存为草稿快照（区别于写回原文件）

---

## v1.14 — Freeform Editing · Asset Proxy · Self-Contained Export · 自由操控编辑
*2026-06-04 · v1.14.0*

**EN**
- 🔷 **Shape editor**: double-click any SVG shape or colored box → tweak fill / stroke / stroke-width / size / radius / opacity
- ⠿ **Drag to reorder blocks**: hover a paragraph in the editor → grab the left `⠿` handle → drop it anywhere
- ✋ **Freeform move**: grab a selected element to drag it (live `translate`); turn any selection into a floating, arrow-key-nudgeable layer (📦 drop-anywhere / 📐 float)
- ↩ **Undo / Redo** across all the above: `Ctrl/Cmd+Z` undo · `Ctrl/Cmd+Shift+Z` (or `Ctrl+Y`) redo (50-step memory stack, native undo still works inside inputs)
- 🖼 **Asset proxy**: HTML in scan roots can finally load its sibling images / fonts / CSS / JS — rewritten to a safe `/api/asset` route (scan-root + extension whitelist)
- 📦 **Self-contained export**: `scripts/embed-images.py` inlines relative images as data URIs so an HTML can be shared as a single file (dry-run by default, auto-backup before `--apply`)
- 🛡 Zero npm dependency, all editor logic inlined in `saver-runtime.js`

**中文**
- 🔷 **形状编辑**：双击任意 SVG 图形或彩色装饰盒 → 改填充/描边色、描边粗细、尺寸、圆角、透明度
- ⠿ **段落拖拽重排**：鼠标移到编辑器里的段落 → 抓左侧 `⠿` 把手 → 拖到任意位置松手
- ✋ **自由移动**：选中元素后按住即可拖（实时 `translate`）；还能把任意选区变成可用方向键精确微调的浮动图层（📦 拖到任意处 / 📐 浮动定位）
- ↩ **撤销/重做**覆盖以上所有操作：`Ctrl/Cmd+Z` 撤销 · `Ctrl/Cmd+Shift+Z`（或 `Ctrl+Y`）重做（50 步内存栈，输入框内仍走浏览器原生 undo）
- 🖼 **资源代理**：扫描目录里的 HTML 终于能加载同目录的图片/字体/CSS/JS——透明改写到安全的 `/api/asset` 路由（扫描根 + 后缀双白名单）
- 📦 **自包含导出**：`scripts/embed-images.py` 把相对图片内联成 data URI，HTML 可作为单文件分发（默认 dry-run，`--apply` 写盘前自动备份）
- 🛡 零 npm 依赖，编辑器逻辑全部内联到 `saver-runtime.js`

---

## v1.13 — Markdown Three-View · Markdown 三视图
*2026-05-17 → 2026-05-18 · v1.13.0 → v1.13.1*

**EN**
- 📝 Three view modes for `.md` files: **Source / Split / Preview**, one-click switch in header
- ⇔ **Drag-resize splitter** between editor and preview (10%–90%, with `col-resize` cursor & gold hover)
- 🔗 **Open in new tab** option in file context menu (for side-by-side reading)
- 💾 View mode and split ratio persist in `localStorage` per browser
- 🌍 Toolbar fully bilingual (syncs with main app language)
- 🛡 Zero npm dependency, all logic inlined in the md shell

**中文**
- 📝 Markdown 文件三种视图：**仅原文 / 分栏 / 仅预览**，顶部一键切换
- ⇔ 编辑器和预览之间可**拖拽分栏条**调整宽度（10%–90%，金色高亮反馈）
- 🔗 文件右键菜单新增「**在新标签页打开**」（方便多文件对比阅读）
- 💾 视图模式和分栏比例记到浏览器 `localStorage`
- 🌍 工具栏支持双语，跟随主侧栏语言切换
- 🛡 零 npm 依赖，所有逻辑内联到 md 壳子页面

---

## v1.12 — Bilingual UI · 双语界面
*2026-05-14 · v1.12.0 → v1.12.1*

**EN**
- 🌍 English UI by default; click `中文` in sidebar to switch to Chinese
- ⌨️ Full coverage: menus, dialogs, toasts, shortcuts panel, time machine, history drawer
- 💾 Language preference persists in `localStorage`
- 🔧 Hand-written ~100-LoC i18n engine, zero npm dependency

**中文**
- 🌍 默认英文界面，侧栏底部一键切换中文
- ⌨️ 全覆盖：菜单 / 弹窗 / Toast / 快捷键面板 / 时光机 / 历史抽屉
- 💾 语言选择记住到 `localStorage`
- 🔧 手写约 100 行 i18n 引擎，零 npm 依赖

---

## v1.11 — Sidebar 3-Tab + Time Machine + Notion Image · 侧栏重构
*2026-05-13 → 2026-05-14 · v1.11.0 → v1.11.11*

**EN**
- 📂 Three-tab sidebar: Tree / Favorites / Recent
- ⏱ Time machine quick bar — jump back N minutes / hours / days
- 🗜 Snapshot gradient thinning (avoid timeline explosion)
- 🎨 Rich-text toolbar upgrade: full color palette, alignment, link insertion
- 🖼 Notion-style image manipulation: 4-corner resize, drag-in-flow
- 🌓 Adaptive UI for narrow screens
- 🍞 Breadcrumb path with one-click copy

**中文**
- 📂 三 Tab 侧栏：目录 / 收藏 / 最近
- ⏱ 时光机快捷条 —「回到 N 分钟前」一键穿越
- 🗜 快照梯度稀释，避免时间线爆炸
- 🎨 富文本工具栏：完整色板 + 对齐 + 链接
- 🖼 Notion 式图片操纵：4 角 resize + 段内拖拽
- 🌓 窄屏自适应
- 🍞 面包屑路径一键复制

---

## v1.10 — Auto-Refresh + History Drawer + Dark Mode · 自动刷新与时间线
*2026-05-10 → 2026-05-13 · v1.10.0 → v1.10.11*

**EN**
- 🔄 Tree auto-refresh (no more manual reload button)
- 🕰 Version timeline (History Drawer) with line-level diff
- ↩ Restore any snapshot with auto pre-restore backup
- 🎯 Snapshot management panel + iframe loading fallback
- ⌨️ Global keyboard shortcuts (H / R / / / ?)
- 🔍 Search upgrade: path snippets, hit highlighting, match counts
- 🌃 Dark theme (auto / light / dark)
- 📋 Breadcrumb file metadata
- 📌 Recent Files

**中文**
- 🔄 目录树自动刷新，告别手动按 🔄
- 🕰 版本时间线（History Drawer）+ 行级 diff
- ↩ 一键恢复任意快照，自动备份当前版本
- 🎯 快照管理面板 + iframe 加载失败兜底
- ⌨️ 全局快捷键（H / R / / / ?）
- 🔍 搜索升级：路径片段 + 命中高亮 + 匹配数
- 🌃 暗色主题（auto / light / dark）
- 📋 面包屑文件元信息
- 📌 最近打开

---

## v1.9 — Block Layout + contenteditable Hardening · 排版能力与稳定性
*2026-05-06 → 2026-05-07 · v1.9.0 → v1.9.5*

**EN**
- 🧱 Block-level layout: gaps & rhythm fixer
- 🛡 Hardened contenteditable to prevent SVG/Enter pollution
- 🔧 Sidebar drag fix + Enter key behavior correction
- 🧹 Batch cleanup script for legacy files

**中文**
- 🧱 块级布局：块间距 + 节奏修复器
- 🛡 contenteditable 污染根治（SVG / Enter 保护）
- 🔧 侧边栏拖拽修复 + 正文 Enter 键行为修正
- 🧹 历史文件批量清理脚本

---

## v1.8 — HTML Editing Boost · 编辑增强
*2026-05-03 · v1.8.0 → v1.8.2*

**EN**
- 🖼 Image insertion / replacement
- 🔠 Font size & color
- 🎯 Selection-preserving annotation (no more lost cursor)

**中文**
- 🖼 图片插入 / 替换
- 🔠 字号 + 字色
- 🎯 选区保留批注（不再丢光标）

---

## v1.7 — Drag-and-Drop + ETag · 拖拽移动与缓存
*2026-05-02 → 2026-05-03 · v1.7.0 → v1.7.4*

**EN**
- 🖱 Drag-and-drop to move files / folders (cross-root supported)
- 📦 CHANGELOG architecture refactor (single source of truth)
- 🔧 ETag-based cache invalidation, eliminating stale tree

**中文**
- 🖱 拖拽移动文件 / 目录（支持跨根）
- 📦 CHANGELOG 架构重构（单一数据源）
- 🔧 ETag 缓存根治，消除陈旧目录树

---

## v1.6 — Sort + Favorites + Disabled Sinking · 信息层级
*2026-05-02 · v1.6.0 → v1.6.1*

**EN**
- ⭐ File favorites (pinned to top)
- 🔢 Tree sorting (name / time / size)
- 📉 Disabled scan roots sink to bottom

**中文**
- ⭐ 文件收藏（顶部置顶）
- 🔢 目录排序（名称 / 时间 / 大小）
- 📉 禁用扫描根沉底

---

## v1.5 — Settings Panel · 设置面板
*2026-05-02 · v1.5.0*

**EN**
- ⚙️ Settings panel: scan roots, snapshot debounce, retention days
- 🔧 Three fixes (add / toggle / remove flow)

**中文**
- ⚙️ 设置面板：扫描根 / 快照节流 / 保留天数
- 🔧 添加 / 启停 / 移除三连修复

---

## v1.4 — Scan Root Toggle · 扫描根开关
*2026-04-20 → 2026-04-27 · v1.4.0 → v1.4.2*

**EN**
- 🎚 Per-root scan enable/disable
- 🔁 Add-directory deduplication & instant feedback
- 💬 Annotation feedback + cache refresh fix

**中文**
- 🎚 单个扫描根可开关
- 🔁 添加目录去重 + 即时反馈
- 💬 批注反馈 + 缓存刷新修复

---

## v1.3 — Markdown Support · Markdown 渲染
*2026-04-19 · v1.3.0*

**EN**
- 📝 Native Markdown rendering inside DocCenter (browse `.md` files like HTML)

**中文**
- 📝 原生 Markdown 渲染（像浏览 HTML 一样浏览 `.md`）

---

## v1.2 — First Public Release · 首次公开发布
*2026-04-18 · v1.2 → v1.2.6*

**EN**
- 🚀 Snapshot system: stop typing 2s → auto snapshot to `_auto-save/`
- 💾 Three-choice save dialog: overwrite / save-as / discard
- 📐 Sidebar tree + iframe content area
- 🎨 Editor toolbar (B / I / U / highlight / red / undo / redo)
- 🛡 Path safety: `_resolve_safe()` guards every I/O
- 🔧 Dirty-state false positive fix (3 guard rails)

**中文**
- 🚀 快照系统：停手 2s → 自动写入 `_auto-save/`
- 💾 三选项保存对话框：覆盖 / 另存 / 丢弃
- 📐 侧栏树 + iframe 内容区
- 🎨 编辑器工具栏（B / I / U / 高亮 / 红字 / undo / redo）
- 🛡 路径安全：所有 I/O 必经 `_resolve_safe()`
- 🔧 脏状态误报修复（3 道护栏）

---

## v1.0 → v1.1 — Genesis · 起点
*2026-04-18*

**EN**
- 📁 First working version: aiohttp backend, port 9901, scan workspace HTML
- 🔌 Inject `saver-runtime.js` into iframe for in-place editing

**中文**
- 📁 首个能跑的版本：aiohttp 后端 / 端口 9901 / 扫描 workspace HTML
- 🔌 向 iframe 注入 `saver-runtime.js` 实现就地编辑

---

[Detailed history with technical notes →](docs/CHANGELOG-detailed.md)
