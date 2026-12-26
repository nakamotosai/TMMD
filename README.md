<div align="center">

**🌐 Made by [Sai](https://saaaai.com) · [tmmd.ouuut.com](https://tmmd.ouuut.com/) · [saaaai.com](https://saaaai.com)**

**[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md)**

</div>

# TMMD

![TMMD v2.1.1 hero — pure neutral black-acrylic Markdown reader for Windows](assets/readme/hero.svg)

TMMD is a local Markdown reader and editor for Windows. Move from reading to editing without leaving a document. Studio pairs Markdown source with the rendered page on wider windows; Classic keeps the familiar single-column view.

👉 **[Website (tmmd.ouuut.com)](https://tmmd.ouuut.com/)** · **[Download v2.1.1 Installer (3.15 MiB)](https://github.com/nakamotosai/TMMD/releases/download/v2.1.1/TMMD_2.1.1_x64-setup.exe)** · **[Release Notes](https://github.com/nakamotosai/TMMD/releases/tag/v2.1.1)**

## Highlights (v2.1.1)

- **Reliable local media & links (v2.1.1)** — properly decodes percent-encoded local paths (spaces, CJK, `file://`, `?query#hash`) without double-encoding, and resolves raw HTML `<img>`/`<video>`/`<audio>`/`<source>` relative paths cleanly.

- **A workspace for long documents** — Studio limits the reading column to 820 px, tracks your current section and shows a live preview where space permits. The sidebar becomes a drawer on narrow windows. Choose Classic in Settings → Theme to stay in one column.
- **Save a copy without saving over the original** — Save As writes to the destination only. Cancelling leaves your draft intact. Closing or updating checks all open tabs for unsaved edits.
- **See what changed on disk** — review the first differing lines side by side, then keep editing, keep both files, or explicitly confirm an overwrite. A newly changed file is checked again before writing.
- **Preserve the file format** — supports UTF-8 (with or without BOM), BOM-marked UTF-16LE/BE and GB18030. The 8 MiB limit applies to encoded bytes, including line endings and BOM.
- **Export the full document** — choose the saved text or draft before export. HTML and PDF use distinct, non-overwriting output names. Very long drafts switch to on-demand preview.
- **Keep your reading tools** — light and dark palettes, acrylic or solid backgrounds, an outline, library search, math, syntax highlighting, bookmarks and file reveal (Ctrl+Shift+R). No account required.

## Screenshots

<img src="assets/readme/screenshot.png" alt="TMMD 2.1.1 Studio: the document outline, reading column and floating controls" width="100%">

*The Windows release build showing an example field journal (UI unchanged since v2.1.0). The screenshot uses the solid background; switch to acrylic in Settings.*

## Requirements

- Windows 10/11 (x64 · WebView2 runtime is pre-installed on modern Windows)
- For building from source: [Rust](https://rustup.rs/) (stable toolchain) + [Node.js](https://nodejs.org/) 18+

## Build from source

```powershell
npm install
npm run dev       # development build with hot reload
npm run build     # release build → NSIS/MSI installers in src-tauri/target/release/bundle/
```

No separate frontend build step is needed: the frontend lives in `ui-reader/` and is embedded directly.

## Architecture

Frontend (`ui-reader/`) is a vanilla HTML/CSS/JS single-page app. The Rust backend (`src-tauri/`) exposes a compact, capability-gated IPC surface:

| Command | Description |
|---|---|
| `desktop_info` | App version / platform info |
| `pick_folder` / `pick_file` | Pick a library root folder / a single document |
| `list_md_tree` | List `.md` files under a root (mtime + name sorted) |
| `read_text` / `write_text` | Read / atomic write inside a registered root (path-cage enforced) |
| `document_revision` / `copy_draft` | Read the current file revision / save a conflict copy without touching the external edit |
| `create_file` / `rename_file` / `delete_file` | Create, rename, or move to Recycle Bin inside a root |
| `open_path` / `save_path` / `pick_save` | Open / save single files outside the library |
| `load_roots` / `save_roots` | Persist registered library roots (`roots.json` in config dir) |
| `pending_open` / `allow_close` | Cold-start CLI handoff & unsaved-changes close guard |
| `set_glass_material` / `get_glass_state` | Window backdrop material (`none` / `acrylic` / `mica`) + tint |
| `system_effects_state` | Whether Windows transparency effects and high-contrast are on |
| `watch_file` | Watch the active document's folder; emits `fs-changed` |
| `search_library` | Ranked full-text substring search across all registered roots |
| `export_file` / `export_pdf` / `open_any` | Export standalone HTML / headless-Chromium PDF / open URLs |
| `reveal_in_folder` | Highlight a file or open a folder directly in Windows Explorer |
| `set_lang` | Sync tray & native dialog strings across `zh` / `en` / `ja` |
| `update_check` / `update_download` / `update_install` | In-app SHA-256 verified silent self-updater |

> Window geometry (size/position) is stored per monitor in physical pixels in `window.json`; on launch the backend validates it against the active monitor work area before showing the window.

### Security model

- **Path cage**: every library read/write canonicalizes the root, rejects reparse-point escapes (junction/symlink), and enforces strict root containment
- **Least privilege**: IPC permissions are declared in `src-tauri/capabilities/default.json` and `src-tauri/permissions/md-fs.toml`; the WebView has no unrestricted shell or network permissions
- **No embedded shell**: Explorer reveal and external opens invoke Win32 APIs directly (`ShellExecuteW` / `explorer.exe /select,`), never passing paths through `cmd.exe`

## Third-party notices

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for bundled frontend libraries.

## License

[MIT](LICENSE) © 2026 nakamotosai

## Status & Progress

> Full changelog in [`docs/CHANGELOG.md`](docs/CHANGELOG.md); live product page at [tmmd.ouuut.com](https://tmmd.ouuut.com/).

- **Windows x64 · current release** · [v2.1.1](https://github.com/nakamotosai/TMMD/releases/tag/v2.1.1) · 2026-12-27 · `TMMD_2.1.1_x64-setup.exe` (3,302,546 B)
- SHA-256: `4e124c09a4f613cc03a6c5823a00c23f2d9c01161c7696d6b08cc79311723c59`
- The built-in updater uses the GitHub release manifest and SHA-256. The installer is not Authenticode-signed. Download it only from this repository.
- See [e2e/README.md](e2e/README.md) for the isolated reader regression suite. Save your work before installing: in-memory drafts are not a crash recovery service.

---

Mirrors: [GitHub](https://github.com/nakamotosai/TMMD) · Gitea (self-hosted) · Website: [tmmd.ouuut.com](https://tmmd.ouuut.com/)
