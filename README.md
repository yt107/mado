# Mado

時計、天気、カレンダーなど、好きなウィジェットを並べて、タブレットやサブディスプレイを「情報の窓」にする Web アプリです。

**本番**：https://mado-268372143735.asia-northeast1.run.app （Google アカウントでログインして使います）

![Mado のログイン画面（右側に時計、天気、カレンダー、メモ、ToDo、カウントダウンを並べた画面の見本）](docs/images/login.png)

## 主な機能

- 時計、天気、カレンダー（iCal）、ToDo、メモ、カウントダウン、ニュース（RSS・Atom）の7種類のウィジェット
- 表示先ごとのレイアウト（PC・モニター、タブレット、サブディスプレイ、スマホ）
- ウィジェットだけを画面いっぱいに出す表示モードと、ドラッグで並べる編集モード
- はじめに選べるテンプレート

## 技術スタック

- フロントエンド：Next.js 16（App Router）、React 19、TypeScript、Tailwind CSS 4
- API：Hono、Zod
- DB：Supabase（PostgreSQL）、Drizzle ORM
- 認証：Better Auth（Google ログイン）
- テスト：Vitest
- 実行環境：Google Cloud Run（Docker）、GitHub Actions
- 天気のデータ：[Open-Meteo](https://open-meteo.com/)

## 設計資料

- [ER 図とデータのルール](docs/er.md)
- [API の一覧](docs/api.md)
- [機能ごとの処理の流れ（フローチャート）](docs/flowcharts.md)
- 画面設計：[docs/personal_dashboard.pen](docs/personal_dashboard.pen)（[Pencil](https://pen.dev/) で作成）

## 開発の始め方

必要なもの：Node.js 24（`.nvmrc` に記載）、npm

```bash
npm install
cp .env.example .env.local   # 必要な値を設定する（ファイル内の説明を参照）
npm run db:migrate           # 開発用の DB にテーブルを作る
npm run dev
```

ブラウザで http://localhost:3000 を開きます。

## コマンド

| コマンド               | 内容                         |
| ---------------------- | ---------------------------- |
| `npm run dev`          | 開発用サーバーを起動する     |
| `npm run build`        | 本番用にビルドする           |
| `npm run lint`         | ESLint でチェックする        |
| `npm run typecheck`    | 型をチェックする             |
| `npm run format`       | Prettier で整形する          |
| `npm run format:check` | 整形が必要なファイルを調べる |
| `npm test`             | Vitest でテストを実行する    |
