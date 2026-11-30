---
spec_id: "FLOW-001"
context: "flow"
version: 2
issue_ref: "#30"
title: "データの流れ図（In-Region / Geo / Global）"
decision_refs:
  - D-003
  - D-012
  - D-013
  - D-014
  - D-022
---

## User Story

**As a** 顧客や情シスから「データはどこへ行くのか」を問われる開発者・コンプライアンス担当者
**I want** 使い方（In-Region / Geo / Global）ごとに、推論がどこで行われ、記録がどこに残るかを 1 枚の図で見たい
**So that** リージョンコードの一覧ではなく「国の外に出るか出ないか」という問いの形のまま、根拠付きで説明できる

## Acceptance Criteria

図は **地図**（起点と推論先を世界地図の上に置き、推論の入力・応答・ログ記録を線で示すもの）で描く（D-022）。以下の「図」は地図を指す。

### AC-001 (図は使い方ごとに 1 枚)
- **Given**: DETAIL-001 の詳細パネルでレーン（In-Region / Geo / Global）のタブを選ぶ
- **When**: そのタブパネルを描画する
- **Then**: パネルの先頭のブロックに、そのレーン専用の図が 1 枚出る。図は詳細パネルが組み立てるときに直接作り、後から別の要素に差し替えない
  - 使えるレーンの図は `figure.flow` > `div.region-map` + `figcaption` の構造を持つ。`div.region-map` の中は 見出し（`div.map-header`: 見出し・件数・拡大縮小のボタン）→ 凡例（`div.map-legend`）→ 地図（`div.map-diagram-scroll` > `svg.inference-map`）→ 推論先のチップ（Geo のみ。`div.map-destinations`）→ 説明（`p.map-explanation`）→ 記録の注記（`div.map-residency-note`）の順
  - `svg.inference-map` は `role="img"` と `aria-label` を持ち、`aria-label` にはその図が主張している内容を 1 文以上の日本語（英語表示では英語）で書く（AC-008 の表に載る主張だけ）
  - 外部の作図ライブラリを使わない（D-001。`package.json` の `dependencies` は空のまま）。陸地の形は Natural Earth の 110m の陸地データを同梱して描く
  - SVG の中に `<style>` 要素を置かない。見た目は `region-map.css` のクラスで当てる。地図のカードは自前の暗い背景を持ち、ライト / ダークのどちらのテーマでも同じ配色で読める
  - Geo プロファイルが同じ起点に複数あるときは、プロファイルごとに 1 枚（DETAIL-001 AC-018）

### AC-002 (共通の語彙)
- **Given**: どのレーンの図か
- **When**: 図を描画する
- **Then**: 次の要素が共通の意味で現れる。レーンごとに意味を変えない

  | 要素 | 意味 | 見た目 |
  |---|---|---|
  | 起点の地点 | 起点リージョン（リクエストの送信元） | 地図の中央。緑の点と、リージョン表示名 + 「リクエスト送信元」 |
  | 推論先の地点 | 推論が行われうるリージョン | 水色の点と、リージョン表示名 + 「推論」 |
  | 推論の入力の線 | 起点から推論先への往路 | 水色の実線の矢印。起点が推論先に含まれるときは起点の上の輪と「ここで推論」 |
  | 応答の線 | 推論先から起点への復路 | 紫の破線。往路と同じ経路に沿う |
  | ログ記録 | 記録の所在 | 起点の直下に金色で「ここでログを記録」「CloudTrail / CloudWatch」 |

- **And**: 見出しの下の凡例に「推論の入力」「応答」「送信元でログ記録」の 3 つを出し、線の見た目と対応させる
- **And**: 地点の座標はリージョンの所在都市の代表点で、データセンターの所在地ではない。これを「説明・出典」の開閉の中に書く（AC-007）

### AC-003 (In-Region の図と、使えないレーンの図)
- **Given**: In-Region のレーンの図を描画する
- **When**: 図を見る
- **Then**: 地図は起点を中心に狭い範囲を描き、起点の上に「ここで推論」の輪を出す。見出しは起点のリージョン表示名、件数は「1 リージョン」
- **And**: そのレーンが使えない（DETAIL-001 AC-016。In-Region では起点で直接提供されていないとき）ときも、図そのものは消さない。地図・地点・線・チップを描かず、`figure.flow` > `div.map-unavailable` + `figcaption` を出す
  - `div.map-unavailable` は `role="img"` と、使えないことを述べる `aria-label` を持ち、見出し「提供なし」と 1 文を出す。1 文は In-Region なら「このモデルは＜起点の地名＞で直接提供なし」、Geo / Global なら他の推論方式やリージョンも確認できる旨
  - 使えないレーンの図には出典の行と記録の注記を出さない（図が docs 由来の主張をしないため）

### AC-004 (Geo の図)
- **Given**: Geo のレーンで、起点 R のプロファイル P の図を描画する
- **When**: 図を見る
- **Then**: 起点から P の `sources[R]` の各推論先へ推論の入力の線と応答の線を引く。地図の範囲は全推論先が入る広さにする。見出しは「地域内の推論先」、件数は「N リージョン」（N は `sources[R]` の件数）
  - 推論先ごとに、リージョン表示名のチップ（`button.map-region-chip`、`title` はリージョンコード）を「推論先」の見出し付きで並べる。チップを押すとその推論先の線と地点だけを強調し（`aria-pressed="true"`）、もう一度押すと戻す
  - 地理圏の名前は P の接頭辞から I18N-001 の辞書で引き、辞書に無ければ接頭辞をそのまま出す（D-012）
  - 国内 / 国外は `region-notes.json` の `country` で切り分け、キャプション（AC-007）の言い方を変える。国外が 1 件以上なら「＜国＞の外に出ることはあるが、＜地理圏＞の外には出ない」、国外が 0 件なら「推論先はすべて＜国＞内なので＜国＞の外に出ない」。起点の `country` が分からないときは国内・国外に切り分けない言い方にする（TABLE-001 AC-004 と同じ方針）。国内 N / 国外 M の件数はタブの要約と推論先の節（DETAIL-001 AC-014 / AC-019）が出し、図では繰り返さない

### AC-005 (Global の図)
- **Given**: Global のレーンの図を描画する
- **When**: 図を見る
- **Then**: 地図は世界全体を描き、起点から世界の各方向へ固定の例示の線を引く。見出しは「世界の対応リージョンへ」、件数は「GLOBAL」
  - 例示の線の先には地名を付けない。個別の推論先リージョンは API から取れないため列挙してはいけない（D-003、Design FAQ Q6）
  - 線と地点が例示であることを、地図の下の説明とキャプション（AC-007）に必ず書く

### AC-006 (不正利用検知の注意書き)
- **Given**: 使える Geo または Global のレーンの図を描画する
- **When**: 図を見る
- **Then**: 記録の注記の中に warn 色で「不正利用検知で保存される入出力は推論先に置かれうる」が出る（C-6）。In-Region の図にはこの文を出さない
- **And**: `data/model-policies.json` にモデル ID が**完全一致で**載っているモデルでは、どのレーンの図にも、そのモデルの不正利用検知の保存（対象の入出力の範囲・最長の日数・保存先・例外）と出典へのリンクを warn 色で出す。保存先は In-Region なら送信元リージョン、Geo / Global なら推論先リージョン。プロファイル ID やモデルの系列名では一致させない

### AC-007 (キャプションと出典)
- **Given**: どのレーンの図か
- **When**: 図の下を見る
- **Then**: `figcaption` に図の主張を 1〜2 文で書く。使えるレーンの図では、その下に淡色の **出典** の行が出る。出典の行は参照した AWS docs のページ名を並べ、**推定に基づく主張があるときはその旨を明記**する（AC-008）
- **And**: 使えるレーンの図の記録の注記に「説明・出典」の開閉（`details`）を置く。中には、推論の入力と出力がリージョンをまたぎうること（In-Region では送信元リージョン内で処理されること）、線と地点が概略表現であること、呼び出しログの出力先と送信元での保存が推定であること、AWS docs の 4 ページ（Cross-Region inference / Geographic inference / Global inference / Invocation logging）と Natural Earth へのリンクを出す

### AC-008 (主張と根拠の対応)
- **Given**: 図・`aria-label`・`figcaption`・出典の行・記録の注記に書く主張
- **When**: 文言を決める
- **Then**: 次の表に載っている主張だけを書く。**根拠が「推定」の主張は、画面上でも「推定」と分かる言い方にする**（D-014）

  | # | 主張 | 根拠 | 出典（Bedrock ユーザーガイド） |
  |---|---|---|---|
  | C-1 | cross-Region inference のリクエストは**すべて起点リージョンの CloudTrail に記録**される。`additionalEventData.inferenceRegion` に実際に処理されたリージョンが入る | **明示** | `cross-region-inference.html` |
  | C-2 | CloudWatch と CloudTrail は**引き続き起点リージョンで記録**する | **明示**（ただし `global-cross-region-inference.html` にしか書かれていない） | `global-cross-region-inference.html` |
  | C-3 | **料金は起点リージョンの単価**で計算される | **明示** | `cross-region-inference.html` |
  | C-4 | **バッチの出力ファイルは起点リージョンの S3 バケット**に置かれる | **明示** | `cross-region-inference.html` |
  | C-5 | モデル呼び出しログ（model invocation logging）の出力先は**設定と同じアカウント・同じリージョン**に限られる → ログは起点リージョンに残る | **推定**。`model-invocation-logging.html` は cross-Region inference に一切触れていない | `model-invocation-logging.html` |
  | C-6 | 不正利用検知のために保存される入出力は、**推論先リージョンに置かれうる**（有効化していない opt-in リージョンを含む） | **明示** | `inference-profiles-support.html` / `data-retention.html` |
  | C-7 | 地理圏プロファイルでは「データは元々存在する AWS リージョンに留まる。既定では起点リージョンにのみ保存される。ただし入力プロンプトと出力結果は cross-Region inference の際に起点リージョンの外へ移ることがある」 | **明示**（引用） | `geographic-cross-region-inference.html` |
  | C-8 | 転送中のデータは **AWS のネットワーク内に留まり、暗号化**される | **明示** | `cross-region-inference.html` |

- **And**: C-5 を画面に出すときは「呼び出しログの所在は『出力先は同一リージョン限定』からの**推定**」と書く。断定形で書いてはいけない
- **And**: AC-006 の後段（モデル別の保存）は `data/model-policies.json` の値と、そこに記録した出典（`sourceUrl`）を根拠にする。表の C-6 を言い換えたものとして扱い、出典のリンクを必ず添える
- **And**: この表に無い主張を図に足すときは、先に出典を読んで表に行を足す。**記憶で足さない**（CLAUDE.md の転記の規約と同じ）

### AC-009 (i18n)
- **Given**: 言語を英語に切り替える
- **When**: 図を再描画する
- **Then**: 図の中の全テキスト（見出し・件数・凡例・地図の中のラベル・拡大縮小のボタンのラベル・チップの見出し・説明・記録の注記・不正利用検知の注意書き・「説明・出典」の中身・`aria-label`・`figcaption`・出典の行・「提供なし」の状態）が英語になる。翻訳しないのは リージョンコード / FQDN / モデル ID / プロファイル ID のみ
- **And**: 文言は I18N-001 の辞書に `flow.*` のキーで持つ。図を組み立てるコードに ja / en の文字列を直書きしない

### AC-010 (Error Case: 推論先が 0 件のプロファイル)
- **Given**: Geo のプロファイル P の `sources[R]` が空配列
- **When**: 図を描画する
- **Then**: 起点の地点とログ記録は描き、推論の入力の線・推論先の地点・チップを 1 つも描かない。チップの「推論先」の見出しも出さない。件数は「0 リージョン」。例外で描画が止まらない

### AC-NFR-001 (375px で収まる)
- **Given**: ビューポート幅 375px
- **When**: 図を描画する
- **Then**: 地図は詳細パネルの幅に収まり、ページ本体は横スクロールしない。`svg.inference-map` は `width: 100%`・`height: auto`・`min-width: 0` で縦横比を保ち、入れ物の `div.map-diagram-scroll` だけが `overflow-x: auto` を持つ。幅 600px 以下では見出しの行を折り返す。拡大縮小は `viewBox` を変えるだけで、要素の大きさは変えない

### AC-NFR-002 (reduced motion)
- **Given**: `prefers-reduced-motion: reduce`
- **When**: レーンのタブを切り替える / 図を見る
- **Then**: タブパネルのフェードと、地図の線の上を流れる光（`.map-global-signal`）を含め、図に関わるアニメーションが一切走らない

## UI Description

- 使えるレーン: `figure.flow` > `div.region-map` + `figcaption`（`p.flow-caption` + `p.note-muted.flow-sources`）
- 使えないレーン: `figure.flow` > `div.map-unavailable` + `figcaption`（`p.flow-caption` のみ）
- 地図の SVG は `defs`（矢印の marker と切り抜き）→ 陸地 → 経緯線 → 線（推論の入力・応答・光）→ 地点とラベル の順に描く。後から描いたものが上に乗る
- 地図の範囲は起点を中心に、線と地点のラベルがすべて入る高さに切り詰める（詳細パネルを DOM に入れた後に測る）。拡大縮小のボタンは 1〜2.5 倍で、起点を中心に寄る。「全体」で元に戻る
- 記録の注記は 不正利用検知の注意書き（Geo / Global）→ モデル別の保存（該当するモデルだけ）→ 「説明・出典」の開閉 の順

## Context Boundary

### Inputs
- **From**: DETAIL-001 — 描画するレーンの種別、起点リージョン R、モデル ID、対象のプロファイル P（Geo のとき）とその推論先、レーンの可否
- **From**: DATA-001 — `data/region-notes.json`（表示名・`country`）、`data/model-policies.json`（モデル別の不正利用検知の保存）
- **From**: I18N-001 — `flow.*` の文言、地理圏名・国名・リージョン表示名

### Outputs
- **To**: なし（表示のみ）

### Dependencies
- **DETAIL-001**: 図を置く場所（レーンのタブパネル）とレーンの選択
- **DATA-001**: 推論先と国の判定材料
- **I18N-001**: 図の中の全テキスト

## Test Strategy

### AC Coverage

図の描画テストは、すべて `mountFixtureApp()` で画面一式を組み、行を開いた詳細パネルの図を見る（本番と同じ経路）。

| AC ID | Test Type | Description |
|-------|-----------|-------------|
| AC-001 | integration (jsdom, vitest) | 使えるレーンの `figure.flow` の子が `div.region-map` と `figcaption` で、`svg.inference-map` に `role="img"` と辞書由来の `aria-label` があることを検証。`svg` の中に `<style>` が無いこと、Geo に 2 プロファイルある fixture で図が 2 枚になることも検証（`tests/flow-render.test.js`） |
| AC-002 | integration (jsdom, vitest) | 凡例の 3 項目、起点の地点の「リクエスト送信元」とログ記録の 2 行が全レーンで出ることを検証 |
| AC-003 | integration (jsdom, vitest) | In-Region の図に「ここで推論」の輪と「1 リージョン」が出ること、In-Region 不可の fixture で `div.map-unavailable` が `role="img"` と `aria-label` を持ち、「このモデルは東京で直接提供なし」とキャプションが出て、地図・出典の行が無いことを検証 |
| AC-004 | unit + integration (vitest, jsdom) | `splitDestinations(dests, { origin, regionNotes })` が国内 / 国外に分けることを検証（国外 0 件、`country` 不明のケースを含む。`tests/flow-model.test.js`）。描画側で推論先の数だけチップと線が出ること、チップの押下で強調が切り替わること、国外 0 件（`jp.`）・国外あり（`apac.`）・`country` 不明でキャプションの言い方が変わること（ja / en）を検証 |
| AC-005 | integration (jsdom, vitest) | Global の図に例示の線があり、地名のラベル・チップが無いこと、キャプションに「例示」（en: `examples`）が入ることを検証 |
| AC-006 | integration (jsdom, vitest) | 使える Geo / Global の図に不正利用検知の文があり、In-Region の図に無いことを検証。`model-policies` に一致するモデルだけでモデル別の保存と出典のリンクが出て、保存先がレーンで変わることを検証 |
| AC-007 | integration (jsdom, vitest) | 使えるレーンの各図に `figcaption` と出典の行が 1 つずつあり、「説明・出典」に AWS docs の 4 つのリンクがあることを検証 |
| AC-008 | integration (jsdom, vitest) | 出典の行（ja / en）に「推定」（en: `inferred`）が入り、「説明・出典」の呼び出しログの段落にも推定の語が入ることを検証 |
| AC-009 | integration (jsdom, vitest) | 英語に切り替えると図の見出し・凡例・キャプション・出典の行・`aria-label` が英語の辞書の値になることを検証。`src/scripts/region-map.js` に日本語の文字列の直書きが無いことを検証 |
| AC-010 | integration (jsdom, vitest) | `sources[R]` が `[]` の fixture で、チップ・推論先の地点・線が 0 個、チップの見出しが無く、件数が「0 リージョン」になることを検証 |
| AC-NFR-001 | e2e（Playwright MCP で 375px のスクリーンショットを手動確認）+ unit (vitest) | `region-map.css` で `.map-diagram-scroll` に `overflow-x: auto`、`.inference-map` に `width:100%`・`height:auto`・`min-width:0` が当たることを検証し、375px の実描画でページが横スクロールしないことを目視確認 |
| AC-NFR-002 | unit (vitest) | `prefers-reduced-motion` の media query でタブパネルのフェードと `.map-global-signal` のアニメーションを止める CSS があることを検証。実挙動は手動チェック |

## Deliverable Previews

- 起点 `ap-northeast-1` で `jp.` と `apac.` のプロファイルを持つモデルの 3 レーンの図のスクリーンショット（ライト / ダークの 2 枚ずつ）
- AC-008 の主張と根拠の表を、実装した文言と突き合わせた確定表

## 委譲する非機能要件

- **a11y**: 図が `role="img"` + `aria-label` でスクリーンリーダーに 1 文として読まれること、チップと拡大縮小のボタンがキーボードで操作できること、色以外の手がかり（実線 / 破線・見出しの文言・キャプション）だけでも 3 レーンの違いが分かることを**手動チェック**で確認する。合格基準は「グレースケールで印刷しても In-Region / Geo / Global を取り違えない」
- **セキュリティレビュー: 不要。** 表示のみの静的 SVG で、扱うデータは AWS の公開情報のみ

## Notes

- 図は**説明の道具であって判断の代行ではない**（Design「What Not」6）。「この構成なら規制を満たす」といった言い方はしない
- 地理圏の名前は接頭辞から引く。接頭辞の閉じた一覧を持たない（D-012）。AWS docs も閉じた一覧を公開していないので、`profiles.json` に出た接頭辞がそのまま地理圏になる
- 記録の所在を図に必ず描くのは、「どこで処理されるか」と「どこに証跡が残るか」が別の問いで、後者の方が監査で先に聞かれるため
- C-5（呼び出しログ）は推定であり、AWS が cross-Region inference の文脈で明示していない。**docs が明示に変わったら AC-008 の表と画面の文言を同時に直す**
- 地点の座標は図のための代表点で、`src/scripts/region-map.js` に持つ。データセンターの所在地ではない。対象リージョン（`region-notes.json` のキー）は全件が座標を持つ

## 変更履歴

- **version 2** (2026-11-30): 図を手書きの境界の図（SVG）から地図に改め、AC-001〜AC-010・AC-NFR-001・AC-NFR-002・UI Description・Test Strategy を地図の形に書き直した。各 AC の意図（レーンごとに何を見せるか、使えないレーンの状態、`role="img"` と辞書由来の `aria-label`、キャプション、「推定」を区別する出典の行、不正利用検知の注意書き、辞書の文言、375px での収まり）は変えない。地図にあったモデル別の不正利用検知の保存（`data/model-policies.json`）を AC-006 の後段として明文化した。国内 N / 国外 M の件数は図では繰り返さず、キャプションの言い方で国の内外を述べる（件数は DETAIL-001 のタブの要約と推論先の節にある）。理由: 本番の画面では地図が境界の図を毎回差し替えていて、利用者は境界の図を一度も見ていなかった。差し替えでキャプション・出典の行・`role="img"`・不正利用検知の注意書きが消えていたので、地図を正として仕様を合わせ、消えていた文言を地図に戻した（D-022、Issue #30）
- **version 1** (2026-09-15): 初版。DETAIL-001 v8 の各レーンに置くデータの流れ図（In-Region / Geo / Global）と、図が主張してよい内容とその根拠の対応表（AC-008）を定めた。理由: 推論先を地名の羅列で示すだけでは「国の外に出るか」という問いに答えられず、記録の所在も伝わらなかったため（D-013 / D-014）
