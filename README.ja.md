<div align="center">

**🌐 作者 [Sai](https://saaaai.com) · 公式サイト [tmmd.ouuut.com](https://tmmd.ouuut.com/ja/) · 個人サイト [saaaai.com](https://saaaai.com)**

**[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md)**

</div>

# TMMD

![TMMD v2.0.0 hero — 色被りのない純黒アクリル Windows 向け Markdown リーダー](assets/readme/hero.svg)

Windows 向けの透過ローカルファースト Markdown リーダー。Tauri 2（Rust + WebView2）で再設計。色被りのない純黒アクリルが壁紙の色彩を自然に透かし、120Hz+ の三態フローティングサイドバー、ワンクリックのフォルダ表示、完全オフライン設計を備えています。

👉 **[公式サイト (tmmd.ouuut.com/ja/)](https://tmmd.ouuut.com/ja/)** · **[v2.0.0 インストーラー (3.1 MB)](https://github.com/nakamotosai/TMMD/releases/download/v2.0.0/TMMD_2.0.0_x64-setup.exe)** · **[リリースノート](https://github.com/nakamotosai/TMMD/releases/tag/v2.0.0)**

## 主な機能（v2.0.0）

- **色被りゼロの純黒アクリル（`#0a0a0c`）** — 青・緑・黄橙の色被りを排除し、カラフルな壁紙を透かしながら高い本文コントラストを維持。Windows の透明効果オフやハイコントラスト時は自動でソリッドへ切り替わります
- **ソリッド黒 / 黒フロスト 2 択カード** — 設定パネルを「ソリッド黒」と「黒フロスト」の 2 枚カードに整理。透過濃度（5%–92%）、文字の影、地色ピッカー、5 種類の明暗配色（黒アクリル / スモーク / Gruvbox / 純白紙 / ウォーム紙）をリアルタイム反映
- **120Hz+ GPU 合成の三態フローティングサイドバー** — 左上の極小ボタンで「展開島 ↔ 宙に浮くミニアイコン島 ↔ 完全非表示」を循環。GPU コンポジット層の変形のみで動くため本文幅が一切リフローしません
- **極細 34px トップバー + 中央フローティングドック（Prism Dock）** — タイトルバーを最小限に抑え、ツリー・目次・フォルダ表示・パスコピー・編集・検索・お気に入り・設定ギア・自動格納ピンを下部ドックに集約。起動時は彫刻的な空状態ランチャーを表示
- **フォルダを開く（`Ctrl+Shift+R`）** — 新設の `reveal_in_folder` コマンドがパスバー、下部ドック、ミニバー、ランチャー、右クリックメニューからエクスプローラーを起動し、現在の `.md` ファイルを選択表示
- **軽やかな折り紙風新アイコン** — 16–256px 全サイズをピクセル単位で調整した「角折れ黒晶の紙片 + 右下 `md`」マークへ刷新
- **ローカルファースト & プライベート** — パスケージによる厳格なディレクトリ隔離。クラウド・テレメトリ・アカウントすべて無し
- **Markdown 描画 & 快適な読書体験** — [marked](https://github.com/markedjs/marked)（GFM）、[KaTeX](https://github.com/KaTeX/KaTeX) 数式、[highlight.js](https://github.com/highlightjs/highlight.js) コード装飾、依存ゼロ脚注、読書マップ、スクロール同期目次、Ctrl+F 文書内検索、ライブラリ全文検索、集中・F11 没入モード
- **行儀のよいエディタ** — CRLF/BOM/文字コードを保持するアトミック書き込み、外部変更競合検出、終了ガード、Tab 複数行インデント、Ctrl+H 置換、タイプライタスクロール、インラインコード装飾 4 種
- **作法と書き出し・自前更新** — モニタ単位の物理ピクセル位置記憶、コンソール非点滅、画像内包 HTML / ヘッドレス Chromium PDF 書き出し、SHA-256 検証付きサイレント更新

## スクリーンショット

<img src="assets/readme/screenshot-ja.png" alt="TMMD v2.0.0 日本語実機画面：純黒アクリル、三態フローティング左島、中央フローティングドック" width="100%">

*TMMD v2.0.0 実機プレビュー：色被りのない純黒アクリルが壁紙の色彩を透かし、左側にフローティングサイドバー島、上部に 34px 極細タイトルバー、下部に中央フローティングドック（Prism Dock）を配置。ライト配色や 2 択設定パネルの実画面は [tmmd.ouuut.com/ja/](https://tmmd.ouuut.com/ja/) にて公開中。*

## 必要環境

- Windows 10/11（x64 · 最新の Windows には WebView2 ランタイムが標準搭載されています）
- ソースからのビルド時：[Rust](https://rustup.rs/)（stable）および [Node.js](https://nodejs.org/) 18+

## ソースからのビルド

```powershell
npm install
npm run dev       # ホットリロード付き開発ビルド
npm run build     # リリースビルド → NSIS/MSI インストーラが src-tauri/target/release/bundle/ に生成
```

フロントエンドの別ビルド手順は不要です。`ui-reader/` 内のソースがそのまま埋め込まれます。

## アーキテクチャ

フロントエンド（`ui-reader/`）は素の HTML/CSS/JS シングルページアプリ、Rust バックエンド（`src-tauri/`）は権限制御されたコンパクトな IPC サーフェスを提供します：

| コマンド | 説明 |
|---|---|
| `desktop_info` | アプリバージョン / プラットフォーム情報 |
| `pick_folder` / `pick_file` | ライブラリルートフォルダ / 単体ドキュメントの選択 |
| `list_md_tree` | ルート配下の `.md` ファイル一覧（更新日時 + 名前順） |
| `read_text` / `write_text` | パスケージ内での読み取りとアトミック書き込み |
| `create_file` / `rename_file` / `delete_file` | ルート内の新規作成・改名・ごみ箱移動 |
| `open_path` / `save_path` / `pick_save` | ライブラリ外単体ファイルの開閉・別名保存 |
| `load_roots` / `save_roots` | 登録済みライブラリルートの永続化（`roots.json`） |
| `pending_open` / `allow_close` | 起動時 CLI 引数引き継ぎと未保存終了ガード |
| `set_glass_material` / `get_glass_state` | 透過マテリアル（`none` / `acrylic` / `mica`）と地色制御 |
| `system_effects_state` | OS の透明効果・ハイコントラスト状態を取得 |
| `watch_file` | 表示中ドキュメントのフォルダ監視（`fs-changed` 通知） |
| `search_library` | 全登録ルート横断のランク付け全文検索 |
| `export_file` / `export_pdf` / `open_any` | 単体 HTML / ヘッドレス PDF 書き出し・安全な外部リンク起動 |
| `reveal_in_folder` | エクスプローラーで対象ファイルを選択表示またはフォルダを開く |
| `set_lang` | トレイメニュー・ネイティブダイアログの言語同期（`zh` / `en` / `ja`） |
| `update_check` / `update_download` / `update_install` | Release 資産 + SHA-256 検証によるアプリ内サイレント更新 |

> ウィンドウ座標・サイズはモニタごとの物理ピクセルで `window.json` に保存され、起動時に作業領域へ収まるかを検証した上で表示されます。

### セキュリティモデル

- **パスケージ**：すべてのルート操作でパスを正規化し、シンボリックリンク・ジャンクション経由の脱出を拒否
- **最小特権**：IPC 権限を `src-tauri/capabilities/default.json` と `src-tauri/permissions/md-fs.toml` に厳密宣言
- **シェル非経由**：エクスプローラー選択や外部起動は Win32 API（`ShellExecuteW` / `explorer.exe /select,`）を直接呼び出し、`cmd.exe` を介しません

## サードパーティ表記

同梱のフロントエンドライブラリについては [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) を参照してください。

## ライセンス

[MIT](LICENSE) © 2026 nakamotosai

## ステータス・進捗

> 全更新履歴は [`docs/CHANGELOG.md`](docs/CHANGELOG.md)、公式サイトは [tmmd.ouuut.com/ja/](https://tmmd.ouuut.com/ja/) を参照してください。

- **現在の状態**：**v2.0.0** 公開済み（2026-12-01）—— `TMMD_2.0.0_x64-setup.exe`（`3,276,162` バイト、SHA-256 `8e663f50…7ad6c053`）、タグ `v2.0.0`、GitHub Release を公式更新チャネルとして稼働中。
- **v2.0.0 主な刷新**：色被りゼロの純黒アクリル（`#0a0a0c`）、120Hz+ GPU 合成の三態フローティングサイドバー（リフローゼロ）、極細 34px トップバー + 中央 Prism Dock、ソリッド黒 / 黒フロスト 2 択カード、空状態ランチャー、`reveal_in_folder`（`Ctrl+Shift+R`）、折り紙風新アイコン（16–256px）。
- **ミラー同期**：GitHub（正本）とセルフホスト Gitea ミラー双方を `v2.0.0` で一致維持。

---

ミラー：[GitHub](https://github.com/nakamotosai/TMMD) · Gitea（セルフホスト） · 公式サイト：[tmmd.ouuut.com/ja/](https://tmmd.ouuut.com/ja/)
