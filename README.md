<div align="center">

**🌐 Made by [Sai](https://saaaai.com) · [tmmd.ouuut.com](https://tmmd.ouuut.com/) · [saaaai.com](https://saaaai.com)**

**[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md)**

</div>

# TMMD

![TMMD v2.0.0 hero — pure neutral black-acrylic Markdown reader for Windows](assets/readme/hero.svg)

TMMD is a transparent local-first Markdown reader for Windows, rebuilt on Tauri 2 (Rust + WebView2). Pure neutral black acrylic lets colourful desktop wallpapers breathe through with zero colour cast, paired with a 120Hz+ 3-state floating sidebar, one-click folder reveal, and zero telemetry.

👉 **[Website (tmmd.ouuut.com)](https://tmmd.ouuut.com/)** · **[Download v2.0.0 Installer (3.1 MB)](https://github.com/nakamotosai/TMMD/releases/download/v2.0.0/TMMD_2.0.0_x64-setup.exe)** · **[Release Notes](https://github.com/nakamotosai/TMMD/releases/tag/v2.0.0)**

## Highlights (v2.0.0)

- **Pure neutral black acrylic (`#0a0a0c`)** — zero blue, green, or amber cast; vibrant wallpapers stay true behind crisp high-contrast typography, with automatic solid fallback when Windows transparency or high-contrast mode is active
- **Solid Black vs. Frosted Acrylic (2-choice material cards)** — toggle glass vs. solid obsidian in one click, tune opacity live from 5% to 92%, adjust text halo & window tint, and switch between 5 dark/light palettes (`Obsidian Acrylic`, `Smoked Slate`, `Gruvbox`, `Neutral Frost`, `Warm Paper`)
- **120Hz+ GPU-composited 3-state floating sidebar** — cycle smoothly between an expanded obsidian island, a hovering 44px mini icon rail, and completely hidden from the top-left toggle with zero text reflow
- **Ultra-clean 34px topbar + centred Prism Dock & sculpted Launchpad** — minimal window chrome up top; everyday tools (tree, outline, reveal folder, copy path, edit, find, star, settings gear, auto-hide pin) sit cleanly in a centred bottom floating dock
- **Reveal in Folder (`Ctrl+Shift+R`)** — native `reveal_in_folder` command opens Windows Explorer and highlights the active `.md` file straight from the path bar, Prism Dock, floating rail, Launchpad, or context menu
- **Minimalist folded-paper icon** — pixel-tuned across 16–256px for crisp restraint on both dark desktops and light Explorer lists
- **Local-first & private** — strict canonicalized path-cage; no cloud, no telemetry, no accounts
- **Full Markdown & reading comfort** — GitHub-flavoured Markdown via [marked](https://github.com/markedjs/marked), math via [KaTeX](https://github.com/KaTeX/KaTeX), syntax highlighting via [highlight.js](https://github.com/highlightjs/highlight.js), zero-dependency footnotes, reading map, synced outline, per-file resume, Ctrl+F in-doc find, ranked library search, and focus / F11 modes
- **Editor that behaves** — atomic writes (CRLF/BOM/encoding preserved), external-change conflict guard, close guard, Tab & multi-line indent, Ctrl+H replace, typewriter scrolling, and 4 inline code styles (highlighter, underline, plain, faint base)
- **Window manners & export** — per-monitor physical pixel geometry memory, zero console flash on child spawns, single-file HTML export with inlined images, direct headless-Chromium PDF export, and in-app SHA-256 verified silent updater

## Screenshots

<img src="assets/readme/screenshot.png" alt="TMMD v2.0.0 main window showing pure neutral black acrylic, expanded floating sidebar island, and centred Prism Dock" width="100%">

*TMMD v2.0.0 running on Windows: pure neutral black acrylic over a vibrant desktop wallpaper, floating rounded sidebar island on the left, 34px minimal titlebar on top, and the centred Prism Dock at the bottom. See [tmmd.ouuut.com](https://tmmd.ouuut.com/) for light theme, Solid vs. Frosted settings, and Launchpad views.*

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

- **Status**: **v2.0.0** released (2026-12-01) · `TMMD_2.0.0_x64-setup.exe` (`3,276,162 bytes`, SHA-256 `8e663f50…7ad6c053`), tag `v2.0.0`, GitHub Release serves as the live in-app update channel.
- **v2.0.0**: Pure neutral black acrylic (`#0a0a0c`), 120Hz+ GPU-composited 3-state floating sidebar (expanded island / floating mini rail / hidden) with zero text reflow, ultra-clean 34px topbar + centred Prism Dock, Solid Black vs. Frosted Acrylic 2-choice visual cards, sculpted Launchpad, `reveal_in_folder` (`Ctrl+Shift+R`), and 16–256px folded-paper icon.
- **Mirrors**: GitHub (`origin`) + self-hosted Gitea (`gitea`) synced at `v2.0.0`.

---

Mirrors: [GitHub](https://github.com/nakamotosai/TMMD) · Gitea (self-hosted) · Website: [tmmd.ouuut.com](https://tmmd.ouuut.com/)
