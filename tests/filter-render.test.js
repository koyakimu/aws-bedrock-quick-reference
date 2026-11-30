// FILTER-001 の結合テスト (jsdom)。AC-009 / AC-010 と、UI 側から見た AC-001〜008。
import { describe, it, expect } from "vitest";
import {
  mountFixtureApp,
  bodyRows,
  modelIds,
  cellOf,
  setSelect,
  setSearch,
  checkCustomRegion,
  customBox,
  customGroup,
  regionNotes,
  $,
} from "./app-harness.js";
import { setLang } from "../src/scripts/i18n.js";

const CLAUDE = "anthropic.claude-sonnet-4-5-20250929-v1:0";
const NOVA = "amazon.nova-lite-v1:0";

// --- AC-001 (UI 側) ---
// 提供元・モダリティ・名前・「呼べるものだけ」の判定そのものは filter-model.test.js が見る。
// 各コントロールから絞り込みへの配線は AC-009 のテストと SHARE-001 AC-003 のテストが通している。
describe("FILTER-001 AC-001 選択中の提供元は起点を切り替えても選択肢に残る", () => {
  it("切り替え先に行が無い提供元も、選ばれたまま選択肢に残る", () => {
    mountFixtureApp();
    setSelect("filter-provider", ["Anthropic"]);
    // us-east-1 は fixture では未取得で、行が 1 つも無い
    setSelect("source-region", ["us-east-1"]);
    expect(bodyRows()).toHaveLength(0);
    const selected = [...document.getElementById("filter-provider").selectedOptions].map((o) => o.value);
    expect(selected).toEqual(["Anthropic"]);
    expect($(".filter-chips").textContent).toContain("Anthropic");
  });
});

// --- AC-005 / AC-008 / AC-021 (セルの印) ---
// AC-006 (地理圏は destination の包含で判定) と AC-007 (In-Region と L) の判定は
// filter-model.test.js が見る。In-Region セルの印の配線は endpoint-availability-render が見る。
describe("FILTER-001 AC-005 推論先の限定 (国) の画面表示", () => {
  it("限定外の Geo プロファイルは地名を並べず、title に残す (AC-021)", () => {
    mountFixtureApp();
    const entryOf = (modelId) => cellOf(modelId, "geo").querySelector(".geo-entry");
    // 限定なしでは地名が並ぶ
    const names = [...entryOf(NOVA).querySelectorAll(".geo-place")].map((node) => node.textContent);
    expect(names.length).toBeGreaterThan(2);
    expect(entryOf(NOVA).title).toBe("");

    setSelect("filter-limit", ["country:jp"]);
    // 「日本国内のみ」で 4 行が残る。既定の並びは pinned なので Anthropic が先頭 (TABLE-001 AC-014)
    expect(modelIds()).toEqual([
      CLAUDE,
      NOVA,
      "cohere.embed-v4:0",
      "nvidia.nemotron-nano-12b-v2",
    ]);
    // apac. プロファイルは日本国内に収まらないので「限定外」の印が付く
    const outside = entryOf(NOVA);
    expect(outside.classList.contains("out-of-limit")).toBe(true);
    expect(cellOf(NOVA, "geo").textContent).toContain("限定外");
    expect(outside.querySelector(".geo-area")).toBeTruthy();
    expect(outside.querySelector(".geo-places")).toBeNull();
    expect(outside.querySelector(".geo-outside-count")).toBeNull();
    for (const name of names) expect(outside.title).toContain(name);
    // 限定内の jp. プロファイルは印が付かず、今までどおり地名を並べる
    expect(entryOf(CLAUDE).classList.contains("out-of-limit")).toBe(false);
    expect(entryOf(CLAUDE).querySelectorAll(".geo-place").length).toBeGreaterThan(0);

    setSelect("filter-limit", ["none"]);
    expect(entryOf(NOVA).querySelectorAll(".geo-place")).toHaveLength(names.length);
  });

  it("セレクタは見出しの無い 1 リストで、末尾がカスタム (AC-018)", () => {
    const app = mountFixtureApp();
    const select = document.getElementById("filter-limit");
    expect(select.value).toBe("none");
    // 国 / 地理圏の見出し (optgroup) は持たない
    expect(select.querySelectorAll("optgroup")).toHaveLength(0);
    expect([...select.options].map((o) => o.value)).toEqual(
      app.filter.getLimitOptions().map((option) => option.value),
    );
    expect([...select.options][0].textContent).toBe("制限なし");
    expect([...select.options].at(-1).textContent).toBe("カスタム…");
  });

  it("選択肢のラベルにリージョン数が付く (件数はデータ由来、AC-018)", () => {
    const app = mountFixtureApp();
    const nodes = [...document.getElementById("filter-limit").options];
    for (const option of app.filter.getLimitOptions()) {
      if (option.kind !== "country" && option.kind !== "geo") continue;
      const node = nodes.find((entry) => entry.value === option.value);
      expect(node.textContent).toContain(`（${option.regions.length}）`);
    }
    const countOf = (value) =>
      app.filter.getLimitOptions().find((option) => option.value === value).regions.length;
    expect(nodes.find((node) => node.value === "country:jp").textContent).toBe(
      `日本国内（${countOf("country:jp")}）`,
    );
    expect(nodes.find((node) => node.value === "geo:au").textContent).toBe(
      `オーストラリア＋ニュージーランド（${countOf("geo:au")}）`,
    );
  });

  it("畳まれた値の URL でも同じ集合が当たり、残った選択肢が選ばれる (AC-019)", () => {
    const app = mountFixtureApp({ search: "?limit=geo:jp" });
    expect(document.getElementById("filter-limit").value).toBe("country:jp");
    expect(app.filter.getState().limit).toBe("country:jp");
    const chip = document.querySelector("#filter-chips .filter-chip-label");
    expect(chip.textContent).toBe("推論先の限定: 日本国内（2）");
  });
});

describe("FILTER-001 AC-008 Global は限定を満たさない (画面)", () => {
  it("限定があるとき Global セルは常に「限定外」で、制限なしに戻すと印は消える", () => {
    mountFixtureApp();
    setSelect("filter-limit", ["country:jp"]);
    const globalCell = cellOf("cohere.embed-v4:0", "global");
    expect(globalCell.textContent).toContain("✓");
    expect(globalCell.querySelector(".cell-global").classList.contains("out-of-limit")).toBe(true);
    expect(globalCell.textContent).toContain("限定外");

    setSelect("filter-limit", ["none"]);
    expect(cellOf("cohere.embed-v4:0", "global").textContent).not.toContain("限定外");
  });
});

// --- AC-009 組み合わせと件数表示 ---
describe("FILTER-001 AC-009 絞り込みの組み合わせ", () => {
  it("4 条件を同時に設定すると AND を満たす行だけが残り、件数が出る", () => {
    mountFixtureApp();
    setSelect("filter-provider", ["Anthropic"]);
    setSelect("filter-modality", ["TEXT"]);
    setSearch("claude");
    setSelect("filter-limit", ["country:jp"]);

    expect(modelIds()).toEqual([CLAUDE]);
    expect($("#filter-count").textContent).toBe("1 件 / 全 5 件");
    expect($("#filter-count").getAttribute("aria-live")).toBe("polite");
  });

  it("条件チップが 1 つずつ並び、× で個別に外せる", () => {
    mountFixtureApp();
    setSelect("filter-provider", ["Anthropic"]);
    setSelect("filter-limit", ["country:jp"]);
    const chips = [...document.querySelectorAll("#filter-chips .filter-chip")];
    expect(chips).toHaveLength(2);
    expect(chips[0].textContent).toContain("Anthropic");
    // チップの表示名は選択肢と同じ文字列 (AC-018)
    const option = [...document.getElementById("filter-limit").options].find(
      (node) => node.value === "country:jp",
    );
    expect(chips[1].textContent).toContain(option.textContent);

    chips[0].querySelector(".filter-chip-remove").click();
    expect(document.querySelectorAll("#filter-chips .filter-chip")).toHaveLength(1);
    expect(bodyRows().length).toBeGreaterThan(1);
    expect(document.getElementById("filter-limit").value).toBe("country:jp");
  });
});

// --- AC-010 0 件の空状態 ---
describe("FILTER-001 AC-010 結果が 0 件", () => {
  it("空の表ではなく条件一覧とリセット操作が出て、リセットで全行に戻る", () => {
    mountFixtureApp();
    setSelect("filter-limit", ["geo:eu"]);
    expect(bodyRows()).toHaveLength(0);
    const empty = document.getElementById("filter-empty");
    expect(empty.hidden).toBe(false);
    expect(empty.textContent).toContain("条件に一致するモデルがありません");
    const conditions = [...document.querySelectorAll("#filter-empty-conditions li")];
    expect(conditions).toHaveLength(1);
    const euOption = [...document.getElementById("filter-limit").options].find(
      (node) => node.value === "geo:eu",
    );
    expect(conditions[0].textContent).toContain(euOption.textContent);
    expect(document.getElementById("filter-empty-reset")).not.toBeNull();

    // リセットで条件が消えて全行に戻る
    document.getElementById("filter-empty-reset").click();
    expect(bodyRows()).toHaveLength(5);
    expect(document.getElementById("filter-empty").hidden).toBe(true);
    expect(document.getElementById("filter-limit").value).toBe("none");
  });

  it("データなし (denied) の見た目とは別物", () => {
    const app = mountFixtureApp();
    setSelect("filter-limit", ["geo:eu"]);
    expect(document.getElementById("denied-banner").hidden).toBe(true);
    expect(document.getElementById("empty-state").hidden).toBe(true);
    expect(document.getElementById("filter-empty").hidden).toBe(false);

    app.view.setRegion("us-east-1");
    expect(document.getElementById("denied-banner").hidden).toBe(false);
    expect(document.getElementById("filter-empty").hidden).toBe(true);
  });
});

// --- AC-011 未知のリージョンを含む限定集合 (画面側の表示名) ---
describe("FILTER-001 AC-011 限定集合の表示", () => {
  it("限定集合の中身が選択肢の title に出る (リージョン名は region-notes.json 由来)", () => {
    mountFixtureApp();
    const option = [...document.getElementById("filter-limit").options].find(
      (o) => o.value === "country:jp",
    );
    expect(option.title).toContain("ap-northeast-1 (東京)");
    expect(option.title).toContain("ap-northeast-3 (大阪)");
  });
});

// --- 言語切替との相互作用 (I18N-001 AC-003) ---
describe("FILTER-001 言語を切り替えても絞り込みは保たれる", () => {
  it("ラベルだけ英語になり、結果と件数は変わらない", () => {
    mountFixtureApp();
    setSelect("filter-provider", ["Anthropic"]);
    const before = modelIds();
    setLang("en");
    expect(modelIds()).toEqual(before);
    expect(document.getElementById("filter-count").textContent).toBe("1 of 5");
    expect(document.getElementById("filter-limit").options[0].textContent).toBe("No limit");
  });
});

// --- AC-012 〜 AC-015 カスタムのリージョン複数選択 (画面、Issue #1) ---
describe("FILTER-001 AC-012 カスタムを選ぶとリージョンのピッカーが開く", () => {
  it("ピッカーは既定で閉じており、カスタムを選ぶと開く", () => {
    mountFixtureApp();
    expect(document.getElementById("filter-custom").hidden).toBe(true);
    setSelect("filter-limit", ["custom"]);
    expect(document.getElementById("filter-custom").hidden).toBe(false);
    // 対象リージョンの全件がチェックボックスとして並ぶ (件数は region-notes.json 由来で固定しない)
    const regionCount = Object.keys(regionNotes).filter((code) => !code.startsWith("_")).length;
    expect(regionCount).toBeGreaterThan(0);
    expect(document.querySelectorAll("#filter-custom .filter-custom-box")).toHaveLength(regionCount);
    expect(customBox("ap-northeast-1").checked).toBe(false);
  });

  it("ラベルはコードと現地名 (region-notes.json 由来)", () => {
    mountFixtureApp();
    setSelect("filter-limit", ["custom"]);
    expect(customBox("ap-northeast-1").closest("label").textContent).toBe(
      "ap-northeast-1 — 東京",
    );
    setLang("en");
    expect(customBox("ap-northeast-1").closest("label").textContent).toBe(
      "ap-northeast-1 — Asia Pacific (Tokyo)",
    );
  });

  it("2 件選ぶと固定リストの「日本国内のみ」と同じ結果になり、チップが件数を出す。外すと集合から消える", () => {
    mountFixtureApp();
    setSelect("filter-limit", ["custom"]);
    checkCustomRegion("ap-northeast-1");
    checkCustomRegion("ap-northeast-3");

    // 既定の並びは pinned なので Anthropic が先頭 (TABLE-001 AC-014)
    expect(modelIds()).toEqual([
      CLAUDE,
      NOVA,
      "cohere.embed-v4:0",
      "nvidia.nemotron-nano-12b-v2",
    ]);
    const chips = [...document.querySelectorAll("#filter-chips .filter-chip")];
    expect(chips).toHaveLength(1);
    expect(chips[0].textContent).toContain("カスタム（2 リージョン）");
    expect(chips[0].dataset.value).toBe("custom:ap-northeast-1+ap-northeast-3");
    // 限定外の印も固定リストと同じように付く
    expect(cellOf(NOVA, "geo").textContent).toContain("限定外");

    // 選択を外すと集合から消える
    checkCustomRegion("ap-northeast-3", false);
    expect(document.querySelector("#filter-chips .filter-chip").dataset.value).toBe(
      "custom:ap-northeast-1",
    );
  });
});

describe("FILTER-001 AC-013 地理圏グループの一括選択", () => {
  it("グループごとに区切られ、一括選択でそのグループが全部入り、別のグループは足し込まれる", () => {
    mountFixtureApp();
    setSelect("filter-limit", ["custom"]);
    const legends = [...document.querySelectorAll("#filter-custom .filter-custom-legend")];
    expect(legends.map((legend) => legend.textContent)).toEqual([
      "日本国内",
      "アジア太平洋",
      "EU",
      "米国",
      "オーストラリア",
      "カナダ",
      "インド",
      "その他",
    ]);

    customGroup("jp").querySelector(".filter-custom-all").click();
    expect(customBox("ap-northeast-1").checked).toBe(true);
    expect(customBox("ap-northeast-3").checked).toBe(true);
    expect(customBox("us-east-1").checked).toBe(false);
    expect(document.querySelector("#filter-chips .filter-chip").dataset.value).toBe(
      "custom:ap-northeast-1+ap-northeast-3",
    );

    // 別のグループを一括選択すると既存の選択に足し込まれる
    customGroup("us").querySelector(".filter-custom-all").click();
    expect(document.querySelector("#filter-chips .filter-chip").textContent).toContain(
      "カスタム（6 リージョン）",
    );
    expect(customBox("us-west-2").checked).toBe(true);
  });
});

describe("FILTER-001 AC-014 クリアと固定リストへの復帰", () => {
  it("クリアで全部のチェックが外れ、全行に戻る", () => {
    mountFixtureApp();
    setSelect("filter-limit", ["custom"]);
    customGroup("jp").querySelector(".filter-custom-all").click();
    expect(bodyRows()).toHaveLength(4);

    document.getElementById("filter-custom-clear").click();
    expect(customBox("ap-northeast-1").checked).toBe(false);
    expect(bodyRows()).toHaveLength(5);
    // ピッカーは開いたまま (続けて選べる)
    expect(document.getElementById("filter-custom").hidden).toBe(false);
  });

  it("固定の選択肢に戻すとピッカーが閉じ、カスタムの集合は残らない", () => {
    mountFixtureApp();
    setSelect("filter-limit", ["custom"]);
    checkCustomRegion("ap-northeast-1");
    setSelect("filter-limit", ["geo:apac"]);
    expect(document.getElementById("filter-custom").hidden).toBe(true);
    const apacOption = [...document.getElementById("filter-limit").options].find(
      (node) => node.value === "geo:apac",
    );
    expect(document.querySelector("#filter-chips .filter-chip").textContent).toContain(
      apacOption.textContent,
    );

    setSelect("filter-limit", ["custom"]);
    expect(customBox("ap-northeast-1").checked).toBe(false);
    expect(document.getElementById("filter-custom").hidden).toBe(false);
  });
});

describe("FILTER-001 AC-015 空のカスタム集合は限定しない", () => {
  it("1 つも選んでいなければヒントを出し、行は落ちず、チップも出ない。1 件選ぶとヒントが消える", () => {
    mountFixtureApp();
    setSelect("filter-limit", ["custom"]);
    const hint = document.getElementById("filter-custom-hint");
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toContain("推論先を限定していません");
    expect(hint.getAttribute("role")).toBe("status");
    expect(bodyRows()).toHaveLength(5);
    expect(document.querySelectorAll("#filter-chips .filter-chip")).toHaveLength(0);
    // 限定の印も付かない
    expect(cellOf(NOVA, "geo").textContent).not.toContain("限定外");

    // 1 件選ぶとヒントが消え、外すと戻る
    checkCustomRegion("ap-northeast-1");
    expect(document.getElementById("filter-custom-hint").hidden).toBe(true);
    checkCustomRegion("ap-northeast-1", false);
    expect(document.getElementById("filter-custom-hint").hidden).toBe(false);
  });
});
