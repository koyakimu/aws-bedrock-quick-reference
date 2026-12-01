// @vitest-environment node
// TABLE-001 AC-NFR-001 の構造側。
// 実際の 375px の見た目は Playwright のスクリーンショットで目視確認する
// (Test Strategy の e2e)。ここでは「ページ本体は横に伸びず、横スクロールを
// 持つのは表の枠だけ」「モデル名列が sticky」という CSS の取り決めが
// 消えていないことを固定する。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (path) => readFileSync(fileURLToPath(new URL(`../src/${path}`, import.meta.url)), "utf8");

const base = read("styles/base.css");
const table = read("styles/table.css");
const tokens = read("styles/tokens.css");
// main.js で base.css / table.css より後に読み込まれ、同じ規則を上書きする。
const layout = read("styles/reference-layout.css");
const polish = read("styles/reference-polish.css");

describe("AC-NFR-001 スマートフォン幅", () => {
  it("ページ本体は横スクロールしない", () => {
    expect(base).toMatch(/html,\s*body\s*\{[^}]*overflow-x:\s*clip/);
    expect(base).toMatch(/html,\s*body\s*\{[^}]*max-width:\s*100%/);
  });

  it("横スクロールを持つのは表の枠", () => {
    expect(table).toMatch(/\.table-frame\s*\{[^}]*overflow-x:\s*auto/);
    expect(table).toMatch(/\.table-frame\s*\{[^}]*max-width:\s*100%/);
  });

  it("モデル名列が左端に固定される (TABLE-001 v2 AC-NFR-001)", () => {
    expect(table).toContain("position: sticky");
    expect(table).not.toContain("sticky-modelId");
    expect(table).toMatch(/\.sticky-provider[\s\S]*?left:\s*0/);
    expect(tokens).toContain("--col-provider-w");
    // モデル名列の left は table.css の値を reference-layout.css が上書きする。実際に当たるのはこちら
    // (提供元の列の実測の幅 --measured-provider-width を presentation.js が入れる)。
    expect(layout).toMatch(/#models-table \.sticky-name\{left:var\(--measured-provider-width,var\(--col-provider-w\)\)\}/);
  });

  it("768px 以下では固定列の幅を詰め、モデル名を折り返す", () => {
    // 固定列の幅は reference-layout.css の 768px の規則だけが持つ。base.css に効かない重複を残さない (issue #37)。
    expect(base).not.toContain("--col-provider-w");
    expect(base).not.toMatch(/\.sticky-name\s*\{[^}]*width:/);
    const mobile = layout.slice(layout.indexOf("@media(max-width:768px)"));
    expect(mobile).toMatch(/:root\{--col-provider-w:\d+px\}/);
    expect(mobile).toMatch(/\.table-frame td\.sticky-name,\.table-frame th\.sticky-name\{[^}]*width:\d+px/);
    // 折り返しは reference-polish.css が幅を問わず当てる。
    expect(polish).toMatch(/\.table-frame th\.sticky-name, \.table-frame td\.sticky-name \{[^}]*white-space: normal/);
  });

  it("詳細パネルの価格の小表も枠内で横スクロールする (DETAIL-001 v8 AC-013)", () => {
    const detail = read("styles/detail.css");
    const mobile = detail.slice(detail.indexOf("@media (max-width: 768px)"));
    expect(mobile).toMatch(/\.price-wrap\s*\{[^}]*overflow-x:\s*auto/);
    // 見出し行は 375px で 1 列に積む (DETAIL-001 v8 AC-010)。
    expect(mobile).toMatch(/\.head-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
  });
});

// FLOW-001 v2 AC-NFR-001 / AC-NFR-002。図 (地図) の CSS はここで固定する。
describe("FLOW-001 データの流れ図 (地図)", () => {
  const map = read("styles/region-map.css");
  const detail = read("styles/detail.css");

  it("横スクロールを持つのは地図の入れ物だけで、地図は幅 100%・高さ auto・min-width 0 (AC-NFR-001)", () => {
    expect(map).toMatch(/\.map-diagram-scroll\{[^}]*overflow-x:auto/);
    const svg = map.match(/\.map-diagram-scroll \.inference-map\{([^}]*)\}/)[1];
    expect(svg).toMatch(/width:100%/);
    expect(svg).toMatch(/height:auto/);
    expect(svg).toMatch(/min-width:0/);
    // 600px 以下では見出しの行を折り返す。
    expect(map).toMatch(/@media\(max-width:600px\)\{\.map-header\{flex-wrap:wrap\}/);
    // 他の CSS が地図を最小幅で押し広げない (旧 .flow-scroll > svg の min-width を残さない)。
    for (const css of [layout, polish, read("styles/reference-overview.css")]) expect(css).not.toContain("flow-scroll");
  });

  it("prefers-reduced-motion: reduce でタブパネルのフェードと地図の光の動きを止める (AC-NFR-002)", () => {
    const reduced = detail.slice(detail.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toContain('[role="tabpanel"]');
    expect(reduced).toMatch(/animation:\s*none/);
    expect(map).toMatch(/@media\(prefers-reduced-motion:reduce\)\{\.map-global-signal\{[^}]*animation:none/);
  });
});

describe("REGIONS-001 AC-NFR-001 行列の横スクロール", () => {
  const regions = read("styles/regions.css");

  it("横スクロールを持つのは行列の入れ物だけ", () => {
    expect(regions).toMatch(/\.matrix-scroll\s*\{[^}]*overflow-x:\s*auto/);
    expect(regions).toMatch(/\.matrix-scroll\s*\{[^}]*max-width:\s*100%/);
    // 他に overflow-x を持つ規則を増やさない。
    expect(regions.match(/overflow-x:\s*auto/g)).toHaveLength(1);
  });

  it("左 2 列が position: sticky で固定される", () => {
    expect(regions).toMatch(/\.sticky-1[\s\S]{0,120}position:\s*sticky/);
    expect(regions).toMatch(/table\.matrix \.sticky-1\s*\{[^}]*left:\s*0/);
    expect(regions).toMatch(/table\.matrix \.sticky-2\s*\{[^}]*left:\s*var\(--col-provider-w\)/);
  });

  // issue #17: 375px で左 2 列が入れ物の見える幅 (約 345px) をほぼ使い切り、データの列が 17px しか見えなかった。
  it("768px 以下では左 2 列を固定幅に詰めて折り返し、合計を 375px の見える幅の半分台に収める", () => {
    const mobile = regions.slice(regions.indexOf("@media (max-width: 768px)"));
    const widthOf = (cls) => {
      const rule = mobile.match(new RegExp(`table\\.matrix td\\.${cls}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
      for (const prop of ["width", "min-width", "max-width"]) {
        expect(rule, `${cls} ${prop}`).toMatch(new RegExp(`(^|[^-])${prop}:\\s*\\d+px`));
      }
      expect(rule).toMatch(/white-space:\s*normal/);
      // reference-layout.css の table.matrix td の余白に負けないよう、要素名付きのセレクタにする
      expect(mobile).toMatch(new RegExp(`table\\.matrix th\\.${cls},\\s*table\\.matrix td\\.${cls}\\s*\\{`));
      return Number(rule.match(/max-width:\s*(\d+)px/)[1]);
    };
    const total = widthOf("sticky-1") + widthOf("sticky-2");
    // 375px のときの入れ物の見える幅は約 345px。データの列に 150px 以上を残す
    expect(total).toBeLessThanOrEqual(195);
  });

  // issue #40: リージョンの列の幅はコード (ap-northeast-1) で決まり、375px でデータの列が 1 列半しか見えなかった。
  it("768px 以下ではリージョンコードを最初のハイフンの後ろで折り、列の左右の余白を詰める", () => {
    const mobile = regions.slice(regions.indexOf("@media (max-width: 768px)"));
    const desktop = regions.slice(0, regions.indexOf("@media (max-width: 768px)"));
    expect(mobile).toMatch(/\.rg-code-area\s*\{[^}]*display:\s*block/);
    // デスクトップ幅では折らない
    expect(desktop).not.toContain("rg-code-area");
    expect(mobile).toMatch(/table\.matrix td\.mx\s*\{[^}]*padding-left:\s*4px;[^}]*padding-right:\s*4px/);
    expect(mobile).toMatch(/\.rg-ja\s*\{[^}]*max-width:\s*\d+px;[^}]*white-space:\s*normal/);
  });

  it("色はトークンから取り、テーマ分岐を書かない", () => {
    expect(regions).not.toContain("data-theme");
    expect(regions).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});

describe("テーマ", () => {
  it("ダークが既定で、ライトはトークンの再定義だけ", () => {
    expect(tokens).toContain("color-scheme: dark");
    expect(tokens).toMatch(/\[data-theme="light"\][\s\S]*color-scheme: light/);
  });

  it("コンポーネント CSS にテーマ分岐を書かない", () => {
    expect(table).not.toContain("data-theme");
    expect(base).not.toContain("data-theme");
  });
});

// FEATURE-001: 2 段ヘッダの上段「モデル」見出しは固定列と一緒に左に留まる。
// 上段の th を position: static にする既存ルールより詳細度の高いセレクタで sticky に戻す
// (jsdom では詳細度を計算できないので、CSS の取り決めを固定する)。
describe("FEATURE-001 上段の固定見出し", () => {
  it("モダリティ上の空セルは nth-child(2) の強調より詳細度の高いセレクタで「モデル」と同じ背景にする", () => {
    expect(table).toMatch(
      /\.table-frame > table > thead tr\.column-groups th\.group-model-rest:nth-child\(n\)\s*\{[^}]*background:\s*var\(--table-group-bg\)/,
    );
    // 「モデル」の固定見出しも同じ背景
    expect(table).toMatch(/th\.sticky\.sticky-group-model\s*\{[^}]*background:\s*var\(--table-group-bg\)/);
  });

  it("column-groups の sticky セルを position: sticky; left: 0 にするセレクタがある", () => {
    expect(table).toMatch(
      /\.table-frame > table > thead tr\.column-groups th\.sticky\.sticky-group-model\s*\{[^}]*position:\s*sticky;[^}]*left:\s*0/,
    );
  });
});

describe("表を左右に移動するバー (TABLE-001 AC-017)", () => {
  it("詳細パネルと重なる間は visibility で隠し、行の位置を動かさない", () => {
    expect(polish).toMatch(/\.table-scroll-controls\.over-detail\s*\{\s*visibility:\s*hidden;\s*\}/);
  });
});

describe("起点の選択肢の未取得の印", () => {
  it("class 名は unfetched (画面の語「未取得」にそろえる。denied は残さない)", () => {
    const header = read("styles/header.css");
    expect(header).toMatch(/#source-region option\.unfetched\s*\{/);
    expect(header).not.toContain("option.denied");
  });
});

describe("詳細パネルは表の見える幅に収まる", () => {
  it("detail-panel は sticky; left: 0 で幅を --table-visible-w にする", () => {
    const detail = read("styles/detail.css");
    expect(detail).toMatch(
      /\.table-frame \.detail-panel\s*\{[^}]*position:\s*sticky;[^}]*left:\s*0;[^}]*width:\s*var\(--table-visible-w/,
    );
  });
});
