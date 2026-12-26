# e2e · TMMD 可复现断言跑道

## 文稿与布局回归（v2.1.1 · 2026-12-27）

1. 仓库根目录执行 `node --check ui-reader/app.js`、`node tools/i18n-lint.mjs --all`。
2. 执行 `node e2e/reader-regression.mjs`，用 Chromium 中独立标签打开终端输出的 `http://127.0.0.1:<随机端口>/`。不要在已运行的桌面程序中注入脚本。回归页逐项加载真实前端，使用内存文件与空白本地存储替身，不连接网络或 Tauri。等待总数和通过数一致；展开 JSON 可定位断言。终端 Ctrl+C 关闭。当前共 36 场，新增 `media-href-decode` 验证百分号编码路径（如 `20%20素材库/...`）、`?query#hash`、尖括号裸空格、字面 `%`、原始 HTML `<img>`、`file://` 与外链处理；其余包含 520×360、390 压缩宽度、输入 1000 次和切换工作区。
3. 在 `src-tauri` 下运行 `cargo test --locked --offline -j 2`，再运行 `cargo build --locked --offline --bin tmmd -j 2`。需要已缓存依赖、MSVC / Windows SDK。当前 17 项测试只操作独立 OS 临时目录或内存；不运行 GUI、删除真实文稿或触发更新。
4. 分页手测：对只有标题与短段落的 95 个小节追加唯一末段标题，分别从草稿和磁盘版导出；打印至 PDF 检查末页、末列、可选文字和缺图提示。页数随字体、缩放和纸张变化，不能把固定页数作为唯一判据。
5. 进入发布前，使用隔离的应用配置与 WebView2 用户数据目录，按需复核系统选择框取消、真实拖放/托盘、多屏 DPI、中文输入法、系统玻璃、更新与安装退出、离线媒体和 Edge 打印。核对版本、变更说明和实机截图。不要在用户正在编辑的实例上运行这些测试。

下方为历史跑道与旧版回执，不能作为本轮桌面客户端验收结果。

> **2026-10-25 v1.8 实测回执**:`r12d-full` **81/81** · `r12e-editor` **25/25** · `r12f-v18` **45/45** · `r12g-visual24` **24/24** —— 共 **175 条全绿**。
> 逐条判据、启动姿势、收尾判据与踩过的坑:`docs/2026-10-25-验证清单.md`。
> v1.7.0 历史回执:`RECEIPT-v1.7.0.md`(81/81);下文「本轮实跑回执(2026-09-17)」是 R12d 的早期回执,计数 67。

| 跑道 | 条数 | 覆盖 |
|---|---|---|
| `r12d-full.mjs` | 81 | A01–A67 旧 UI 回归 + V01–V14(v1.7 阅读能力) |
| `r12e-editor.mjs` | 25 | 编辑链:保存/冲突/watcher/关窗守卫/扩展名/新建改名删除/缩进/查找替换/撤销隔离 |
| `r12f-v18.mjs` | 45 | v1.8 第二批 + 运行时标识符探针 + i18n 覆盖度 + 大文件 + 5000 行帧率 |
| `r12g-visual24.mjs` | 24 | 24 条视觉检查表逐条销项(判据可复跑,含真键盘 Tab 焦点环) |

## 原文还原 / 按 how 补写(必须先读)

- 分身会话 `ses_f5129617cffedaVeqTVugDajH6` 的 transcript 经 `session_read`
 （`include_transcript=true`，首尾分段）＋`session_search（cdp-eval）`实测：
  只返回工具名摘要（`[tool: bash/write/read/…]`），**未暴露任何脚本原文**，
  故原文还原率为 **0 行**。
- 本目录 `r12d-full.mjs` 的 67 条原始断言**全部为“按 how 补写”**:依据
  `feature_list.json` F315–F318 的 `how` 字段+R12d 收口报告
  “R12d 第四轮”一节的初判修正留痕(T04a/T08/T12c/T14/T30d/T31d/T22)逐条重建;
  v1.7 另追加 V01–V14(脚注/代码块/查找/库搜索/排版/材质/i18n/模式),共 **81 条**。
- 与分身当时执行手法的差异：分身是多轮 `scripts/cdp-eval.mjs` 单表达式调用
  序列（`scripts/` 全仓 ignored，不入库）；本脚本把同一 WS 直连手法收进单个
  runner，一次跑完、独立计分。断言语义对齐 F318 how，逐表达式写法可能不同。

## 前置（调试实例怎么起）

1. 构建并部署绿版（R12d 基线 exe 5554688B，哈希 C9D998…B825），直拷
   `C:\Users\sai\MD阅读器\TMMD\TMMD.exe`，`Get-FileHash` 对账一致。
2. 关掉普通实例（防单实例转发吃掉调试参数），再起调试实例：
   `pwsh -File scripts/debug-launch.ps1`（开 WebView2 CDP `:9223`）。
3. 确认 `http://127.0.0.1:9223/json` 有 `type=page` target。
4. 脚本开头只做连通性检查；**不通则 exit 2，不自动起实例**。

## 跑法

```powershell
node e2e/r12d-full.mjs            # 默认 --port=9223
node e2e/r12d-full.mjs --port=9223 --timeout=10000
```

- 每断言 `try/catch` 独立计分：`ok   A01 …` / `FAIL A05 … :: 原因`。
- 末尾打印 `通过数/总数＋失败清单`；有失败则 exit 1。
- 安全：23 键 `sr_*` 快照（tabs/recent/侧栏宽/主题/配色/字号三围/玻璃值等），`finally` 写回
  并 `location.reload()`；主题/draft 切换当场恢复；测试 md 建在 `os.tmpdir` 独立子目录
  （`r12d-<pid>/a|b|c.md`，避开 scanSiblingTree 扫整个 TEMP），用完删文件＋删目录。

## 67 断言分组表

| 组 | 断言号 | 数量 | 覆盖要点 |
|---|---|---|---|
| 顶栏 | A01–A07 | 7 | btnSide 存在/首位/非溢出/双切初值→翻转→恢复/品牌靠右（≈10px)/顶高 38 |
| 抽屉 | A08–A10 | 3 | 触发态淡底 alpha 0.16＋radius 7px/5 抽屉互斥/Esc 关 |
| 侧栏 | A11–A15 | 5 | 上下分/下半拖 180→240 落盘/宽拖 260→300/钳位 480/精简 190 恢复 |
| 空态 | A16–A17 | 2 | 打开文件夹/打开文件双按钮存在可点 |
| 设置整屏 | A18–A30 | 13 | 单例双向/Esc 全关/全宽＋顶 38/导航 208/搜索头 74/过滤藏→清空还原 12 行 6 区/`visibility:hidden` 藏底文/面板不透明/Esc 恢复/无宽滑条/sr_side_w=260 |
| 玻璃 | A31–A41 | 11 | 氛围弱 6/中 12/强 30（落盘干净）/真总开关零 toast/底色预览只进内存/取消回滚/应用提交复位 #26282e/字号 code 1.6·demo 2.1·read/旧存档前迁 |
| 标签 | A42–A47 | 6 | 三开/同路聚焦/切换/关中回退/Ctrl+W/Ctrl+Tab |
| 编辑 | A48–A52 | 5 | 非编辑 kbd 藏＋undo 禁/脏＋undo 可用/undo 值回滚/draft 切页恢复/黄项注记 |
| 拖入 | A53–A54 | 2 | DOM 合成 drop 不可达属预期/真链路 openExternal 同路（T20 同路） |
| 最近 | A55–A56 | 2 | 条目可读/只取十（≤10 行） |
| 树 | A57–A58 | 2 | 行渲染/右键打开·收藏菜单 |
| 主题 | A59 | 1 | dark（当前主题）往返，当场恢复 |
| 关联 | A60–A61 | 2 | `get_md_default` 实读 MarkText 语义/点击开系统页指引无错 |
| 窄窗 | A62–A64 | 3 | 687 自折/手动锁不误报/回宽 987 自展（纯自动回路＋恢复 toast 语义） |
| 溢出 | A65 | 1 | 窄窗 settings/玻璃搬进 #docMore（非隐藏语义，T30d 修正） |
| 引导 | A66–A67 | 2 | 引导 toast 原文可读/`sr_tb_guide_seen` 一次性 |
| 合计 | A01–A67 | 67 | 全绿 exit 0，否则 exit 1 |

初判修正留痕（断言侧，非代码，均已编入）：T04a 色值按 srgb/0.16 容差解析；
T08 按 resizer 真实坐标语义；T12c 选 `.setpage-search`；T14 藏底文语义为
`visibility:hidden`（CSS 设计如此）；T30d 溢出是搬进 `#docMore` 非隐藏；
T31d 手动展清 auto 旗故无恢复 toast（纯自动回路另测）；T22 DOM 合成 drop
不可达，真链路＝Tauri 原生 drop→openExternal。

## 已知黄项（非阻塞，只报不修）

- `editDirty` 脏标：undo 回滚到原文后 `S.editDirty` 仍 true（`doUndo` 不重算脏标，
  R12 前即有）。后果仅关页多一次 confirm，零丢数。A52 为注记型断言（恒过，
  仅记录现状）；**修完可删此注**（把 A52 改为严格断言 `editDirty===false`）。

## R12d 基线

- 构建哈希 C9D998…B825（与 R12c 同值＝源码零改动实证），exe 5554688B，
  部署 `C:\Users\sai\MD阅读器\TMMD\TMMD.exe` 双哈希一致。
- 三处版本 1.5.0 未动；CDP 67 全绿 0 失败；证据图
  `F:\archive\2026-09-17-tmmd-r12d-round4\`（repo 外，不过 git）。
- 本脚本与 `scripts/` 无关：`scripts/` 全仓 ignored，保持不入库。

## 标识对齐映射表（2026-09-17逐个grep实证，禁猜）

前轮失败根因：脚本调用的旧名在 `ui-reader/app.js` 中不存在（0命中），一律改走真名/真实按钮：

| 脚本旧名 | 实证真名/真写法 | 源码行号 |
|---|---|---|
| `setSideW(w)` | `applySideWidth(w)`（全局函数） | app.js L967 |
| `setSideW(900)→480` | 钳位只在拖拽 handler：`Math.min(480, Math.max(160, …))`，测试复刻同一钳位式 | app.js L1106 |
| `startEdit()` | `enterEdit()`（全局函数） | app.js L278 |
| `switchTab(abs)` | `activateTab(getTab(abs), {})`（注意：传对象，传字符串会写坏 activeKey） | app.js L419/431 |
| `setTheme(x)` | 无此函数；`S.theme=x; LS.set('sr_theme',x); applySettings()` | app.js L1115 |
| `setTheme('paper')` | 非法值；theme∈{dark,light}，paper 是配色（PALETTES） | app.js L33-34 |
| `glassOn()` | 无全局（bindSettings 内闭包）；直接读写 `S.glass` | app.js L1309（局部） |
| `setGlassPreset('soft'/'mid'/'strong')` | 无全局（内闭包 `applyAtmos`）；点真实按钮 `setAtmosWeak/Medium/Strong`，键名 weak/medium/strong | app.js L1312-1323 |
| `S.glass.frost/tintA/txtA/edge` | 无此字段;真字段 `conc/text+atmos`(**2026-10-25 v1.8 起单一浓度**;旧四路 `base/chrome/reader/pop` 已废,弱/中/强 = conc 20/**40**/70,默认即 40) | app.js L44-50 |
| `setFontPreset(k)` | 无全局（内闭包 `applyFontPreset`）；点真实按钮 `setFontRead/Code/Demo` | app.js L1297-1307 |
| `S.fontCode/fontDemo/fontRead` | 无此字段；真 `S.h1Size/bodySize/codeSize`（读1.75/16/14、码1.6/15/15、演2.1/19/16） | app.js L89-92 |
| `onResize(w)` | 无此函数；真 `autoFoldSide()` 读 `window.innerWidth`（resize 监听 120ms 防抖后调它＋layoutToolbar） | app.js L1067/L1499-1501 |
| `S.sideLock` | 无此字段；真顶层 `let sideManualLock` | app.js L1065 |
| `renderTopbar()/kbdHint` | 均不存在；非编辑态验 `leaveEdit()` 后 editor 藏＋btnUndo 禁 | —— |
| `#brand/#winCtrl` | 真 `#brandName`/`.win-ctrl` | index.html L66-67 |
| `#sideTree/.tree-row` | 真 `#sideBody`＋`.tree-item.file`（openExternal 触发 scanSiblingTree 后 `setView('tree')+renderSide`） | app.js L618-643 |
| `#sideRecent/.recent-row` | 真 `#recentList`＋`.side-recent` | app.js L1000-1021 |
| `.setpage-row/.setpage-sec` | 真 `.set-row`/`.set-section`（12行6区） | index.html L132-197 |
| `TB_GUIDE_TEXT` | 不存在；真 toast 原文＋`sr_tb_guide_seen` | app.js L1529-1531 |
| `sr_side_collapsed` 持久键 | 真持久键 `sr_side_col`（快照已补） | app.js L981 |
| `get_md_default` 返回字符串 | 真返回 `{progId,isTmmd}` 对象 | lib.rs L527-549 |
| finally `setSideW` | 前轮 ReferenceError 根因；改 `applySideWidth`＋补 `applySideCollapsed(sr_side_col)` 恢复 | app.js L967/L979 |
| A03 箭头函数漏 `()` | 返回函数对象恒不等 true；补调用括号（全文件唯一一处，余者已排查） | 本文件 A03 |

## r12e-editor.mjs — 编辑链 25 断言(2026-10-25 加,v1.8)

编辑链的独立跑道,**25/25 实跑通过**。用法与 r12d 相同:`node e2e/r12e-editor.mjs --port=9225`。

覆盖(E01–E25):保存链(CRLF 保留 / 原子写无残件 / **冲突检测**取消与覆盖两条路)、外部变更(watcher 自动重载 / 编辑中只提示不动草稿 / 自写回声抑制)、扩展名与快捷键(`.txt` 可开可存 / **Ctrl+S 真按键**)、新建改名删(含子目录 / 标签与树三处同步 / 删除进回收站)、编辑器手感(**Tab 缩进**含跨行与 Shift+Tab / **Ctrl+H 查找替换** / **撤销栈按标签隔离**)、守卫(切走三选 / 关窗拦住)。

三条**测试卫生**教训(踩过,别重犯):

1. 每条断言前只允许**关掉残留弹窗**;不要顺手 `leaveEdit()`/清脏标记 —— 很多断言靠上一条留下的编辑态,清掉就是"测了个空气"(实测一次假失败 5 条)。
2. 脚本开头必须**清空 app 的标签**(`sr_tabs` + `S.tabs`),否则上轮残留标签会让断言作用在错的标签上。
3. 改完 `ui-reader/*` 必须 `cargo build` 再跑 —— 前端是**编译期嵌进二进制**的(实测一次假失败 12 条)。

## 本轮实跑回执（2026-09-17，基线 HEAD 含 ddcfb87）

- 基线 exe：调试实例跑 `%LOCALAPPDATA%\TMMD\tmmd.exe`，
  `Get-FileHash`＝`99A1071EFF4FAD8D0FBD9E56CE9CD1E785379ABA9AAD07F839EC7C17CFE73`；
  绿版部署 `C:\Users\sai\MD阅读器\TMMD\TMMD.exe`＝`C9D9981B62A533C2C91AA65D094E846067D961FFB0E`（版本未动，只读引用）。
- 结果：`node e2e/r12d-full.mjs` → **67/67 通过，失败 0**（连跑三遍：66/67→修A03→67/67）。
- 恢复验收（独立 CDP 探针）：tmp 条目 0 残留、用户 2 tabs＋recent intact、
  配色 gruvbox/主题 dark 为用户值、几何键回默认；TEMP 残留已清；A61 拉起的系统设置窗口已杀。
- 已知副作用（非应用 bug，测试手法所致，均已清理/披露）：
  - A61 点真实“设为默认打开”按钮会拉起 Windows 设置页，跑后随手关（已杀 SystemSettings 进程）。
  - 脏页切页弹 `window.confirm` 会卡死 evaluate（confirmLeaveEdit，app.js L256）：
    每次切页前脏则真保存（只写 tmp 页）；A51 按“放弃修改继续”语义桩 confirm→true
   （stashTab 已把 draft 写进 tab 内存，不丢数）。
  - A65 溢出搬移验不出：tbFits 量真实 layout，影子 innerWidth 骗不了它，无物理改窗
    尺寸不断言搬移，只验 `#docMore` 容器与重排入口就绪（搬移循环见 layoutToolbar L916-924）。
  - 首轮曾因脏页 modal 卡死渲染线程致工具超时 kill、finally 未跑：残留 tmp 页/标量键
    已逐项清理（tabs/recent 过滤 r12d 条目、标量回代码默认值、配色恢复用户 gruvbox），
    教训：长跑道必须保证 finally 可达，脏页先存后切。
