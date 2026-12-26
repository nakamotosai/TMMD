<div align="center">

**🌐 作者 [Sai](https://saaaai.com) · 官网 [tmmd.ouuut.com](https://tmmd.ouuut.com/zh/) · 个人主页 [saaaai.com](https://saaaai.com)**

**[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md)**

</div>

# 透明MD（TMMD）

![透明MD v2.1.1 hero — 面向 Windows 的纯中性黑亚克力本地优先 Markdown 阅读器](assets/readme/hero.svg)

TMMD 是一款 Windows 本地 Markdown 阅读器与编辑器。阅读时可以顺着大纲定位章节，开始修改时，宽窗会把源码与预览并排放好。喜欢单栏阅读，也可以切回经典工作区。

👉 **[产品官网 (tmmd.ouuut.com/zh/)](https://tmmd.ouuut.com/zh/)** · **[下载 v2.1.1 安装包 (3.15 MiB)](https://github.com/nakamotosai/TMMD/releases/download/v2.1.1/TMMD_2.1.1_x64-setup.exe)** · **[查看发布说明](https://github.com/nakamotosai/TMMD/releases/tag/v2.1.1)**

## 核心特性（v2.1.1）

- **本地图片与相对链接解码修复（v2.1.1）**：正确解码百分号编码的本地路径（含空格、中文、`file://` 与 `?query#hash`），避免二次编码导致图片加载失败；同时修复原始 HTML `<img>`/`<video>`/`<audio>`/`<source>` 相对路径解析。

- **给长文留出合适的版心**：排版工作区将正文宽度限制在 820 像素内，阅读时标出当前章节，宽窗编辑时可对照预览。窗口变窄后，侧栏会收成抽屉。在「设置 → 主题」里可切回经典工作区。
- **另存副本，不动原件**：另存为只写入目标文件，取消后草稿仍在。关闭应用或安装更新前，逐个标签页检查未保存内容。
- **外部修改看得见**：对照草稿和磁盘版本从哪一行起不同，再决定继续编辑、保留两份或确认覆盖。写入前会重新核对文件版本。
- **保留编码和换行方式**：支持 UTF-8（含 BOM 或无 BOM）、带 BOM 的 UTF-16LE/BE 和 GB18030。8 MiB 上限按实际编码后的字节数计算，包含 BOM 与换行符。
- **长文完整导出**：有修改时可选磁盘版本或当前草稿。导出 HTML 和 PDF 时避开同名文件；超长文稿改为手动更新预览。
- **常用阅读工具都在**：深浅色配色、磨砂与实色背景、大纲、文库搜索、公式、代码高亮、收藏和定位文件夹（Ctrl+Shift+R），无需注册。

## 实机截图

<img src="assets/readme/screenshot-zh.png" alt="TMMD 2.1.1 排版工作区：左侧大纲、正文版心与悬浮工具栏" width="100%">

*Windows 正式构建的实机界面，展示一篇示例航行手记（本版仅修复路径解码，界面与 v2.1.0 一致）。截图使用实色背景，可在设置中切换磨砂。*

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
| `document_revision` / `copy_draft` | 核对磁盘文件版本；保留冲突副本，不覆盖外部修改 |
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

- **Windows x64 · 当前版本** · [v2.1.1](https://github.com/nakamotosai/TMMD/releases/tag/v2.1.1) · 2026-12-27 · `TMMD_2.1.1_x64-setup.exe` (3,302,546 B)
- SHA-256: `4e124c09a4f613cc03a6c5823a00c23f2d9c01161c7696d6b08cc79311723c59`
- 内置更新器通过 GitHub 发布清单和 SHA-256 校验安装包。安装包未使用 Authenticode 签名，请只从本项目的公开发布页下载。
- 隔离回归方法见 [e2e/README.md](e2e/README.md)。升级前请先保存文稿，内存中的草稿不能替代崩溃恢复。

---

镜像：[GitHub](https://github.com/nakamotosai/TMMD) · Gitea（自托管） · 官网：[tmmd.ouuut.com/zh/](https://tmmd.ouuut.com/zh/)
