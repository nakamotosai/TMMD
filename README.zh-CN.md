<div align="center">

**🌐 作者 [Sai](https://saaaai.com) · 官网 [tmmd.ouuut.com](https://tmmd.ouuut.com/zh/) · 个人主页 [saaaai.com](https://saaaai.com)**

**[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md)**

</div>

# 透明MD（TMMD）

![透明MD v2.0.0 hero — 面向 Windows 的纯中性黑亚克力本地优先 Markdown 阅读器](assets/readme/hero.svg)

透明MD（TMMD）是一款面向 Windows 的透明本地优先 Markdown 阅读器，基于 Tauri 2（Rust + WebView2）全面重构。默认切为无偏色纯中性黑亚克力，彩色桌面壁纸自然通透；配合 120Hz+ 三态全悬浮左侧岛、一键定位本地文件夹与零遥测架构，所有笔记永远只留在你自己的磁盘里。

👉 **[产品官网 (tmmd.ouuut.com/zh/)](https://tmmd.ouuut.com/zh/)** · **[下载 v2.0.0 安装包 (3.1 MB)](https://github.com/nakamotosai/TMMD/releases/download/v2.0.0/TMMD_2.0.0_x64-setup.exe)** · **[查看发布说明](https://github.com/nakamotosai/TMMD/releases/tag/v2.0.0)**

## 核心特性（v2.0.0）

- **纯中性黑亚克力（`#0a0a0c`）** — 剔除蓝/绿/黄橙底偏，彩色桌面壁纸自然透出并兼顾正文清晰对比度；系统关闭透明或启用高对比度时自动无感回落实色
- **纯黑实色 / 黑晶磨砂二选一** — 设置浮卡精简为两张视觉大卡一键切换，支持磨砂浓度（5%–92%）、文字阴影、整窗底色取色与 5 套深浅配色（`纯黑亚克力 / 烟熏灰 / Gruvbox / 纯净白纸 / 暖纸浅`）实时生效
- **120Hz+ 纯显卡层三态全悬浮左侧岛** — 顶栏左上角极简按钮支持「展开悬浮黑晶侧栏岛 ↔ 收起四周悬空迷你图标岛 ↔ 彻底隐藏」三态切换，仅动 GPU 合成层位移与透明度，全程零正文重排
- **极净 34px 顶栏 + 底部居中黑晶悬浮岛（Prism Dock）** — 移走顶栏冗余按钮与重复文字；文件树、大纲、定位文件夹、复制路径、编辑、查找、收藏、经典齿轮设置与自动隐身图钉统一收进底部悬浮岛，配居中雕塑感空态启动台
- **一键定位本地文件夹（`Ctrl+Shift+R`）** — 新增 `reveal_in_folder` 原生命令，直接调用 Windows 资源管理器并高亮选中当前 `.md` 文件；覆盖路径浮卡、底部悬浮岛、左侧迷你岛、启动台与右键菜单
- **轻盈折角小纸片新图标** — 替换为 16–256px 全尺寸像素级精修折角黑晶纸片（右下角 `md` 标识），深色桌面与浅色资源管理器皆清晰克制
- **本地优先 & 私密** — 严格规范化路径围栏（Path cage）并拦截重解析点逃逸；无云端、无遥测、无账号
- **完整 Markdown 与舒适阅读** — [marked](https://github.com/markedjs/marked) 渲染 GFM、[KaTeX](https://github.com/KaTeX/KaTeX) 数学公式、[highlight.js](https://github.com/highlightjs/highlight.js) 代码高亮与零依赖脚注；配逐章导读地图、滚动同步大纲、按文件断点续读、`Ctrl+F` 文内查找、全库排序搜索及专注 / F11 无干扰模式
- **可靠编辑器** — 原子写入（原样保留 CRLF / BOM / GB18030 / UTF-16）、外部变更冲突检测与关窗守卫、Tab 多行缩进、`Ctrl+H` 替换、打字机滚动及 4 档行内代码样式（荧光笔 / 下划线 / 无痕 / 薄底）
- **窗口礼貌、导出与自更新** — 按物理像素分屏记忆位置并在原显示器显身；零子进程黑框闪烁；支持自包含 HTML、无头 Chromium 直出 PDF 及应用内 SHA-256 强校验静默自更新

## 实机截图

<img src="assets/readme/screenshot-zh.png" alt="TMMD v2.0.0 中文实机界面：纯中性黑亚克力、全悬浮左侧岛与底部居中悬浮岛" width="100%">

*TMMD v2.0.0 实机效果：纯中性黑亚克力自然透出彩色桌面壁纸，左侧展开全悬浮黑晶侧栏岛，顶部保留 34px 极净顶栏，底部收束为居中悬浮岛（Prism Dock）。更多浅色配色、实色/磨砂二选一设置卡与空态启动台截图见 [tmmd.ouuut.com/zh/](https://tmmd.ouuut.com/zh/)。*

## 环境要求

- Windows 10/11（x64 · 现代 Windows 已默认内置 WebView2 运行时）
- 从源码构建需：[Rust](https://rustup.rs/)（stable 工具链）与 [Node.js](https://nodejs.org/) 18+

## 从源码构建

```powershell
npm install
npm run dev       # 带热重载的开发构建
npm run build     # 发布构建 → NSIS/MSI 安装包位于 src-tauri/target/release/bundle/
```

无需单独的前端构建步骤：前端位于 `ui-reader/`，编译时直接内嵌。

## 架构

前端（`ui-reader/`）为纯原生 HTML/CSS/JS 单页应用；Rust 后端（`src-tauri/`）提供精简且受能力白名单约束的 IPC 接口：

| 命令 | 说明 |
|---|---|
| `desktop_info` | 返回应用版本与运行平台 |
| `pick_folder` / `pick_file` | 呼出系统对话框选择文库根目录或单个文档 |
| `list_md_tree` | 列出根目录下的 `.md` 文档树（按修改时间与名称排序） |
| `read_text` / `write_text` | 受路径围栏约束的读取与原子写入（支持 UTF-8 / BOM / GB18030 / UTF-16） |
| `create_file` / `rename_file` / `delete_file` | 围栏内新建、重命名及删除至系统回收站 |
| `open_path` / `save_path` / `pick_save` | 双击/拖拽打开或另存文库外的单文件 |
| `load_roots` / `save_roots` | 持久化已注册的文库根目录（配置目录 `roots.json`） |
| `pending_open` / `allow_close` | 冷启动命令行参数移交与未保存关窗守卫放行 |
| `set_glass_material` / `get_glass_state` | 调节窗口材质（`none` / `acrylic` / `mica`）与着底色 |
| `system_effects_state` | 检测 Windows 系统透明开关与高对比度状态 |
| `watch_file` | 监听当前活动文档目录变更并触发 `fs-changed` |
| `search_library` | 跨全部注册根目录执行排序全文检索 |
| `export_file` / `export_pdf` / `open_any` | 导出单文件 HTML、无头 Chromium 直出 PDF 及安全外链唤起 |
| `reveal_in_folder` | 在 Windows 资源管理器中精准高亮选中文件或打开所在目录 |
| `set_lang` | 同步系统托盘与原生对话框语言（`zh` / `en` / `ja`） |
| `update_check` / `update_download` / `update_install` | 基于官方 Release 资产与 SHA-256 校验的应用内静默自更新 |

> 窗口几何尺寸按物理像素分屏落盘于 `window.json`；每次启动前均校验目标屏幕当前工作区，若不再适配则自动安全回退。

### 安全模型

- **路径围栏（Path cage）**：每次读写先规范化根目录与目标路径，逐段拦截 junction/symlink 重解析点逃逸
- **最小权限**：所有 IPC 能力均在 `src-tauri/capabilities/default.json` 与 `src-tauri/permissions/md-fs.toml` 中显式声明，WebView 不持有任意命令执行或宽松网络权限
- **不经 shell 转发**：目录高亮与外部链接均直接调用 Win32 原生接口（`ShellExecuteW` / `explorer.exe /select,`），绝不将用户路径拼入 `cmd.exe`

## 第三方声明

参见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 了解内嵌前端库的开源许可。

## 许可证

[MIT](LICENSE) © 2026 nakamotosai

## 状态与进度

> 完整更新流水详见 [`docs/CHANGELOG.md`](docs/CHANGELOG.md)；三语官网主页见 [tmmd.ouuut.com/zh/](https://tmmd.ouuut.com/zh/)。

- **当前状态**：**v2.0.0** 已发布（2026-12-01）—— 安装包 `TMMD_2.0.0_x64-setup.exe`（`3,276,162` 字节，SHA-256 `8e663f50…7ad6c053`），Tag `v2.0.0`，GitHub Release 即应用内自更新官方通道。
- **v2.0.0 重点**：纯中性黑亚克力（`#0a0a0c`）、120Hz+ 纯 GPU 三态全悬浮左侧岛（零重排）、极净 34px 顶栏 + 底部居中黑晶悬浮岛、纯黑实色/黑晶磨砂二选一设置大卡、雕塑感空态启动台、一键定位本地文件夹（`Ctrl+Shift+R`）及轻盈折角小纸片新图标。
- **双仓同步**：GitHub（主仓库）与自托管 Gitea 镜像均同步至 `v2.0.0`。

---

镜像：[GitHub](https://github.com/nakamotosai/TMMD) · Gitea（自托管） · 官网：[tmmd.ouuut.com/zh/](https://tmmd.ouuut.com/zh/)
