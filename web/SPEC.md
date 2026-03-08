# DJ Mix プレイリスト作成支援アプリ 仕様書

## 概要

Mixxx の SQLite データベースから楽曲情報・HotCue・プレイリストを読み込み、
DJのmixプレイリスト作成（HotCue 繋ぎの設計 + 試聴確認）を支援する Web アプリ。

---

## アーキテクチャ構成

```
web/ (Vite + React + TypeScript)
  └── REST API (後述) 経由で Rust バックエンドと通信

Rust バックエンド (既存 CLI を HTTP サーバとして拡張 or 別プロセス)
  └── Mixxx SQLite DB (~/.mixxx/mixxxdb.sqlite) を参照
```

### データの流れ

```
Mixxx DB (SQLite)
  └─> Rust バックエンド API
        └─> React フロントエンド
              └─> mix.json (繋ぎ定義ファイル) に保存
                    └─> 既存 CLI で実際の mix 音声ファイルを生成
```

---

## 機能 1: HotCue 繋ぎ設計

### 1-1. プレイリスト選択

- Mixxx DB の `Playlists` テーブルから全プレイリストを一覧表示する
- プレイリストを選択すると、その収録トラック一覧（`PlaylistTracks` + `library` JOIN）を表示する

### 1-2. ミックスプレイリスト（繋ぎリスト）の構築

#### データモデル

各繋ぎエントリは以下のフィールドを持つ（既存 CLI の `MixTrack` 構造体に対応）：

| フィールド | 型 | 説明 |
|---|---|---|
| `position` | `number` | プレイリスト内の順番（0始まり） |
| `id` | `number` | Mixxx ライブラリの track_id |
| `title` | `string` | トラックタイトル |
| `begin_hotcue` | `number` (0-7) | このトラックの再生開始 HotCue インデックス |
| `begin_offset` | `number` (ms) | begin_hotcue からの開始オフセット（ミリ秒） |
| `end_hotcue` | `number` (0-7) | 次トラックへ繋ぐ HotCue インデックス（アウトポイント） |
| `bpm` | `number \| null` | このトラックの再生 BPM（null = 原曲 BPM のまま） |
| `to_bpm` | `number \| null` | end_hotcue 時点での目標 BPM（テンポ補正あり） |
| `crossfade` | `number` (ms) | クロスフェード長（ミリ秒） |

#### 操作

1. **トラック追加**: Mixxx プレイリストからトラックをミックスリストにドラッグ or ボタンで追加
2. **HotCue 設定**:
   - 各トラックに登録された HotCue（最大 8個）をプルダウンで選択
   - `begin_hotcue`（この曲を何番のキューから始めるか）
   - `end_hotcue`（何番のキューで次曲に渡すか）
3. **BPM 設定**:
   - `bpm` / `to_bpm` を手動入力 or 自動填充（原曲 BPM から取得）
   - BPM の変化量（テンポスケール）をプレビュー表示（例: `128.0 → 130.0 (+1.56%)`）
4. **クロスフェード長**: スライダーまたは数値入力（ms 単位、デフォルト: 8000ms）
5. **順序変更**: ドラッグ&ドロップで並び替え
6. **トラック削除**: 各行にある削除ボタン
7. **JSON 保存**: ミックスリストを `mix.json` 形式でエクスポート（既存 CLI で消費可能な形式）

### 1-3. HotCue タイムラインバー（ミニマル）

- 波形表示は**行わない**。シークバー上に HotCue マーカーをオーバーレイ表示するだけ
- マーカーはクリックでその HotCue にシークできる
- `begin_hotcue` / `end_hotcue` は色で区別（青: begin / 赤: end）
- HotCue の種類（HotCue / Loop / Intro / Outro など）はアイコンで区別

### 1-4. エクスポート

- 「エクスポート」ボタンで `mix.json` をダウンロード
- JSON 形式は既存 CLI の `MixTrack[]` 配列と互換

---

## 機能 2: BPM 近傍候補の試聴 & マルチカラム UI

### 2-1. UI レイアウト（3ペイン構成）

```
┌─────────────────────────────────────────────────────────────────┐
│ ヘッダ: プレイリスト選択 / BPM フィルタ設定                          │
├──────────────────┬──────────────────┬───────────────────────────┤
│ 【デッキ A】       │ 【デッキ B 候補】   │ 【候補リスト】               │
│ 現在のトラック     │ 試聴中の次候補     │ BPM 近傍トラック一覧          │
│                  │                  │ (マルチカラムリスト)           │
│ 波形プレビュー     │ 波形プレビュー     │                             │
│ HotCue マーカ    │ HotCue マーカ    │ クリックでデッキBにセット       │
│                  │                  │                             │
│ ▶ 再生 / ■ 停止  │ ▶ 再生 / ■ 停止  │                             │
├──────────────────┴──────────────────┴───────────────────────────┤
│ ミックスリスト（下部固定）: 繋ぎ確定済みの順序を表示                    │
└─────────────────────────────────────────────────────────────────┘
```

### 2-2. デッキ A（現在トラック）

- ミックスリストで選択中のトラック（または手動選択）を表示
- **波形表示なし。シークバー + HotCue マーカー + ビートグリッドのみ**
- 表示項目:
  - トラック情報（タイトル / アーティスト / BPM / キー / 再生時間）
  - HotCue リスト（番号 / 種別 / 位置[秒]）プルダウン
  - `end_hotcue` の選択プルダウン
  - **ビートグリッド付きシークバー**（後述）
- 操作:
  - HotCue を選択して、その位置から試聴再生（Web Audio API）
  - 再生速度を BPM から計算して変更できる（テンポ補正）

### 2-3. 候補リスト（マルチカラムリスト）

#### 表示カラム

| カラム | 内容 |
|---|---|
| タイトル | トラックタイトル |
| アーティスト | アーティスト名 |
| BPM | 原曲 BPM |
| BPM 差分 | デッキ A の `end_hotcue` BPM との差 (Δbpm / %) |
| キー | 楽曲のキー |
| 時間 | トラック長（mm:ss） |
| HotCue 数 | 登録済み HotCue 数 |
| アクション | デッキ B にセット |

#### フィルタリング

- **BPM 範囲フィルタ**: デッキ A のBPMを基準に `±N%`（0-20%, デフォルト: ±6%）
- **キーフィルタ**: キーの調和（カメロット記法）でフィルタ（オプション）
- **フリーテキスト検索**: タイトル / アーティスト絞り込み
- **ライブラリ / プレイリスト切替**: 全ライブラリ or 特定プレイリストの中から候補を探す

#### ソート

- BPM 差分（デフォルト）/ タイトル / アーティスト / BPM 絶対値 でソート可能

### 2-4. デッキ B（繋ぎ候補トラック）

- 候補リストからセットしたトラックを表示
- 表示項目: デッキ A と同様（シークバー + ビートグリッド + HotCue マーカー）
- 操作:
  - `begin_hotcue` の選択プルダウン
  - HotCue 位置から試聴再生

### 2-5. 試聴機能（Web Audio API）

```
[再生フロー]
  1. バックエンド API からトラックの音声ファイルパスを取得
  2. ブラウザが直接ファイルを読み込む（ローカル環境前提）
     または バックエンドが音声ストリームを提供する
  3. Web Audio API (AudioContext) で再生・制御
  4. HotCue 位置（サンプル数 → 秒換算）にシークして再生開始
```

#### 試聴操作

| 操作 | 説明 |
|---|---|
| HotCue 再生 | 指定 HotCue の 4小節前（= 16拍 × 60/BPM 秒前）から再生 |
| 速度変更 | BPM に合わせてピッチシフトなしのテンポ変更（`AudioBufferSourceNode.playbackRate`）|
| A/B 同時再生 | デッキ A の `end_hotcue` ＋ デッキ B の `begin_hotcue` を同時再生してブレンドを確認 |
| クロスフェードシミュレーション | `GainNode.gain.linearRampToValueAtTime()` で A→B のフェードをスケジュール実行<br>クロスフェード長（ms）に応じて A: 1.0→0.0, B: 0.0→1.0 |

### 2-6. ビートグリッド付きシークバー

波形表示の代わりに、**BPM から計算した拍グリッド**をシークバー上に重ねて表示する。

#### 計算方法

```
 beat_interval_sec = 60.0 / bpm
 beat_position_sec = first_beat_sec + beat_index * beat_interval_sec
  ※ first_beat_sec = begin_hotcue の position_sec をアンカーとして使用
```

#### 表示仕様

- シークバー幅全体を時間軸として、拍位置に縦線を引く（`<canvas>` overlay）
- 4拍に1本は太線（小節線）、それ以外は細線（拍線）
- HotCue マーカー（三角形アイコン）を拍グリッドの上に重ねて表示
- A/B 同時再生中は、デッキ A の再生ヘッド位置と B の再生ヘッド位置を同一シークバー上に表示（異なる色）
- テンポ変更（`playbackRate`）を反映して拍間隔を動的に再計算・再描画

#### Canvas 描画の実装方針

```ts
// シークバー上の拍位置を計算して描画する例
function drawBeatGrid(ctx: CanvasRenderingContext2D, bpm: number, duration: number, width: number) {
  const beatInterval = 60.0 / bpm;
  for (let t = 0; t < duration; t += beatInterval) {
    const x = (t / duration) * width;
    const isMeasure = Math.round(t / beatInterval) % 4 === 0;
    ctx.strokeStyle = isMeasure ? '#ffffff' : '#888888';
    ctx.lineWidth = isMeasure ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, ctx.canvas.height);
    ctx.stroke();
  }
}
```

### 2-6. 繋ぎ確定・追加

- デッキ B の試聴で問題なければ「ミックスリストに追加」ボタンで繋ぎを確定
- 自動的にデッキ A がデッキ B に引き継がれ、次の候補探しを継続可能

---

## API 設計（バックエンド）

> Rust 側を HTTP サーバとして起動する想定（`axum` or `warp`）。
> デフォルトポート: `8080`

| メソッド | パス | 説明 |
|---|---|---|
| `GET` | `/api/playlists` | プレイリスト一覧 |
| `GET` | `/api/playlists/:id/tracks` | プレイリスト内トラック一覧（HotCue 付き）|
| `GET` | `/api/library` | 全ライブラリ（クエリ: `bpm_min`, `bpm_max`, `q`）|
| `GET` | `/api/tracks/:id` | トラック詳細（HotCue 含む）|
| `GET` | `/api/tracks/:id/audio` | 音声ファイルのストリーム or パス返却 |
| `POST` | `/api/mix/export` | ミックスリストを `mix.json` 形式でダウンロード |

### レスポンス例: `GET /api/tracks/:id`

```json
{
  "id": 42,
  "title": "Some Track",
  "artist": "DJ Example",
  "bpm": 128.0,
  "duration": 360.5,
  "samplerate": 44100,
  "key": "8A",
  "hot_cues": [
    { "hotcue": 0, "type": "HotCue", "position_samples": 176400, "position_sec": 4.0 },
    { "hotcue": 1, "type": "HotCue", "position_samples": 705600, "position_sec": 16.0 },
    { "hotcue": 2, "type": "Loop",   "position_samples": 1411200, "position_sec": 32.0, "length_samples": 88200 }
  ]
}
```

---

## 技術スタック

### フロントエンド (web/)

| 役割 | ライブラリ候補 |
|---|---|
| フレームワーク | React 18 + TypeScript |
| ビルドツール | Vite |
| UI コンポーネント | shadcn/ui + Tailwind CSS |
| 状態管理 | Zustand |
| テーブル/リスト | TanStack Table v8 |
| ドラッグ&ドロップ | @dnd-kit/core |
| 音声再生 | Web Audio API (ネイティブ) |
| API 通信 | TanStack Query + fetch |

### バックエンド

| 役割 | 実装方針 |
|---|---|
| HTTP サーバ | axum (Rust) |
| DB アクセス | 既存 `mixxx/` モジュール流用 |
| 音声ファイル配信 | `tower-http::ServeFile` or パス返却 |

---

## 画面遷移

```
起動
 └─> プレイリスト選択画面
       └─> ミックス編集画面（メイン）
             ├─ デッキ A / デッキ B / 候補リスト（3ペイン）
             └─ ミックスリスト（下部固定）
                   └─> エクスポート確認ダイアログ
                         └─> mix.json ダウンロード
```

---

## 制約・前提

- ローカル環境での動作を前提（Mixxx DB パスはバックエンドで設定）
- 音声ファイルは Mixxx が管理するローカルパスから読み込む
- ブラウザが対応する音声フォーマット（MP3 / FLAC / AAC / Ogg）のみ試聴可能
- HotCue の position はサンプル数（サンプルレートで割ることで秒換算）
