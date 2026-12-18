# HEIC Converter

iPhone の写真（HEIC / HEIF）などを、ブラウザの中だけで JPG / PNG に変換する Web サイトです。
画像はサーバーに送信されません（変換はすべて利用者のブラウザ内で行い、CSP で外部への通信を禁止しています）。

## できること

- 入力: HEIC・HEIF・JPG・PNG・WebP（中身で判定。拡張子は見ない）
- 出力: JPG（画質 1〜100）・PNG
- EXIF: すべて残す／カテゴリごとに選ぶ（撮影日時・位置情報・カメラ・撮影設定・その他）／すべて削除
- 画像の向きの自動補正、カラープロファイル（Display P3 など）の引き継ぎ
- 1 枚ずつの保存と ZIP でのまとめて保存
- 上限: 100 枚・1 ファイル 50 MB・5,000 万画素

## 構成

- TypeScript ＋ Vite（フレームワークなし）
- HEIC のデコード: [libheif-js](https://github.com/catdad-experiments/libheif-js)（libheif・libde265 の WebAssembly 版）
- ZIP: [client-zip](https://github.com/Touffy/client-zip)
- 変換と ZIP の作成は Web Worker で行う
- 配信: Cloudflare Pages（GitHub 連携で `npm run build` を実行し、`dist/` を静的に配信。サーバー側の処理はなし。`public/_headers` でレスポンスヘッダーを設定）

```
src/
├── main.ts        入口
├── app/           画面に依存しない処理（設定・一覧・Worker の管理・ファイル名・ダウンロード）
├── ui/            画面の部品と文言
├── worker/        Worker 内の処理（デコード・書き出し・ブラウザの振る舞いの判定・ZIP）
├── formats/       JPEG・PNG・WebP・HEIF の解析と書き換え（純粋な関数）
├── metadata/      EXIF の取捨選択・ICC プロファイル
└── assets/        Display P3 の ICC プロファイル
tests/unit/        Vitest の単体テスト
```

## 開発

Node.js は Docker の `node:22` イメージの中で動かします（`compose.yaml`）。

```sh
docker compose run --rm node npm install
docker compose run --rm node npm test           # 単体テスト
docker compose run --rm node npm run build      # 型チェック＋ビルド（dist/）
docker compose run --rm --service-ports node npm run dev -- --host 0.0.0.0     # 開発サーバー（:5173）
docker compose run --rm --service-ports node npm run preview -- --host 0.0.0.0 # ビルド結果の確認（:4173、本番と同じ CSP）
```

- `test-images/` に置いた画像（Git の管理外）があれば、HEIF の解析テストで使います。
- ソースコードへのリンク（ライセンスのダイアログ）は、ビルド時の環境変数 `VITE_SOURCE_URL` で設定します。

## デプロイ（Cloudflare Pages）

| 項目 | 設定 |
|---|---|
| ビルドコマンド | `npm run build` |
| 出力ディレクトリ | `dist` |
| Node の版 | `.node-version`（22） |
| 環境変数 | `VITE_SOURCE_URL`（このリポジトリの URL） |

## ライセンス

使用しているライブラリのライセンスは、ビルド時に `dist/third-party-licenses.txt` にまとめて出力し、サイトのフッターから参照できます。

- libheif-js・libheif・libde265: LGPL-3.0（WebAssembly として、このサイトのコードとは別のファイルで配信しています）
- client-zip: MIT
- DisplayP3Compat-v4.icc（Compact-ICC-Profiles）: CC0-1.0

HEVC の特許に配慮し、無料の個人向けツールとして運用しています。
