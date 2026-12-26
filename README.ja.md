<div align="center">

**🌐 作者 [Sai](https://saaaai.com) · 公式サイト [tmmd.ouuut.com](https://tmmd.ouuut.com/ja/) · 個人サイト [saaaai.com](https://saaaai.com)**

**[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md)**

</div>

# TMMD

![TMMD v2.1.1 hero — 色被りのない純黒アクリル Windows 向け Markdown リーダー](assets/readme/hero.svg)

TMMD は Windows でローカルファイルを読み書きできる Markdown リーダー兼エディターです。目次から読みたい箇所に移動し、広いウィンドウでは本文とプレビューを並べて編集できます。従来の一段組にも切り替えられます。

👉 **[公式サイト (tmmd.ouuut.com/ja/)](https://tmmd.ouuut.com/ja/)** · **[v2.1.1 インストーラー (3.15 MiB)](https://github.com/nakamotosai/TMMD/releases/download/v2.1.1/TMMD_2.1.1_x64-setup.exe)** · **[リリースノート](https://github.com/nakamotosai/TMMD/releases/tag/v2.1.1)**

## 主な機能（v2.1.1）

- **ローカル画像・相対リンクの修正（v2.1.1）**：スペースや日本語、`file://`、`?query#hash` を含むパーセントエンコード済みパスを二重エンコードせず正しく解決します。生 HTML の `<img>`/`<video>`/`<audio>`/`<source>` 相対パスにも対応しました。

- **長い文章を読みやすく**：誌面モードでは本文幅を最大 820 px に抑え、現在の見出しを目次に示します。広い画面では編集時にプレビューを並べ、狭い画面ではサイドバーを引き出し式にします。設定のテーマからクラシック表示にも戻せます。
- **元のファイルを変えずに別名で保存**：書き込むのは保存先だけです。取り消しても下書きは残ります。アプリを終了・更新する前には、すべてのタブの未保存箇所を確認します。
- **外部の変更を比較**：下書きとディスク上の文書が最初に異なる行を見比べて、編集の続行、両方を残す、上書きのいずれかを選べます。書き込み直前にも状態を確認します。
- **文字コードと改行を維持**：UTF-8（BOM あり・なし）、BOM 付き UTF-16LE/BE、GB18030 に対応。8 MiB の上限には BOM と改行を含め、実際に保存するバイト数を用います。
- **最後のページまで書き出し**：下書きか保存済みの文書を選び、同名の HTML や PDF は上書きしません。特に長い下書きではプレビューを手動で更新します。
- **いつもの読書機能**：明暗の配色、すりガラスと単色背景、目次、全文検索、数式、コードの色分け、お気に入り、保存場所の表示（Ctrl+Shift+R）。アカウントは不要です。

## スクリーンショット

<img src="assets/readme/screenshot-ja.png" alt="TMMD 2.1.1 誌面モード：目次と本文、フローティングツールバー" width="100%">

*Windows リリースビルドで航海日誌のサンプルを表示した画面です（UI は v2.1.0 と同一）。背景は単色で、設定からすりガラスに変更できます。*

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
| `document_revision` / `copy_draft` | ディスク上の版を確認し、外部の変更を残したまま競合する下書きを別に保存 |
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

- **Windows x64 · 現行版** · [v2.1.1](https://github.com/nakamotosai/TMMD/releases/tag/v2.1.1) · 2026-12-27 · `TMMD_2.1.1_x64-setup.exe` (3,302,546 B)
- SHA-256: `4e124c09a4f613cc03a6c5823a00c23f2d9c01161c7696d6b08cc79311723c59`
- アプリ内更新では GitHub 上のリリース情報と SHA-256 を検証します。インストーラーに Authenticode 署名はありません。必ずこのリポジトリから入手してください。
- 隔離したテストの手順は [e2e/README.md](e2e/README.md) を参照してください。メモリ上の下書きはクラッシュからの復旧を保証しません。更新前には文書を保存してください。

---

ミラー：[GitHub](https://github.com/nakamotosai/TMMD) · Gitea（セルフホスト） · 公式サイト：[tmmd.ouuut.com/ja/](https://tmmd.ouuut.com/ja/)
