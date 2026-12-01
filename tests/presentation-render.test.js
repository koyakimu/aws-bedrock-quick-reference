// 本番で main.js が読み込む presentation.js の装飾を、画面一式に走らせた後の DOM (I18N-001 / FILTER-001)。
// ページのタイトル・ビルド日の行・複数選択ピッカーのアクセシブルネーム (Issue #30 の 3・4・6)、
// 複数選択ピッカーの操作経路・表の上の Global の案内・詳細パネルの API 接続情報 (Issue #32 の 5)。
// 画面は 1 回だけ組むので、状態を変えたテストは最後に元へ戻す。
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bodyRows, cellOf, modelIds, mountFixtureApp, rowFor } from "./app-harness.js";
import { panelId } from "../src/scripts/detail-view.js";
import { dictionaries, setLang } from "../src/scripts/i18n.js";
import INDEX_HTML from "../src/index.html?raw";

const indexDocument = new DOMParser().parseFromString(INDEX_HTML, "text/html");
const JAPANESE = /[぀-ヿ一-龯]/;
// 表の描き直しに反応する装飾 (MutationObserver) が走り終わるのを待つ。
const settle = () => new Promise((resolve) => setTimeout(resolve));
const fill = (text, params) => Object.entries(params).reduce((acc, [k, v]) => acc.replaceAll(`{${k}}`, v), text);

// presentation.js は 1 ページに 1 回だけ (window の load で) 走る作りなので、画面も 1 回だけ組む。
beforeAll(async () => {
  // jsdom に無いブラウザの API。presentation.js / region-overview.js が読み込み時に使う。
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} };
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  await import("../src/scripts/presentation.js");
  // 本番の index.html のヘッダとタイトルを置いてから、画面を組んで装飾を走らせる。
  document.head.replaceChildren(...[...indexDocument.head.children].map((node) => node.cloneNode(true)));
  mountFixtureApp();
  document.body.prepend(indexDocument.querySelector("header.top").cloneNode(true));
  window.dispatchEvent(new Event("load"));
});

beforeEach(() => {
  setLang("ja", { persist: false });
});

describe("I18N-001 AC-003 ページのタイトルは辞書の app.title", () => {
  it("h1 と document.title が app.title のまま (装飾で上書きしない)", async () => {
    const h1 = document.querySelector(".brand h1");
    expect(h1.getAttribute("data-i18n")).toBe("app.title");
    expect(h1.textContent).toBe(dictionaries.ja.app.title);
    expect(document.title).toBe(dictionaries.ja.app.title);
    setLang("en", { persist: false });
    // 言語の切り替えで表が描き直され、装飾 (MutationObserver) が走り終わるのを待つ。
    await new Promise((resolve) => setTimeout(resolve));
    expect(document.title).toBe(dictionaries.en.app.title);
    expect(h1.textContent).toBe(dictionaries.en.app.title);
  });
});

describe("I18N-001 AC-004 ビルド日・取得日の行も言語で切り替わる", () => {
  it("#build-meta は app.buildMeta に data-build / data-fetched を入れた文", () => {
    const meta = document.getElementById("build-meta");
    const values = { build: meta.dataset.build, fetched: meta.dataset.fetched };
    expect(meta.textContent).toBe(fill(dictionaries.ja.app.buildMeta, values));
    setLang("en", { persist: false });
    expect(meta.textContent).toBe(fill(dictionaries.en.app.buildMeta, values));
    expect(meta.textContent).not.toMatch(/[぀-ヿ一-龯]/);
  });
});

describe("複数選択ピッカーのアクセシブルネーム", () => {
  it("フォーカスを受ける summary が、欄のラベルと自分 (選択中の値) を aria-labelledby で指す", () => {
    const selects = [...document.querySelectorAll("select[multiple]")];
    expect(selects.length).toBeGreaterThan(0);
    for (const select of selects) {
      const summary = select.previousElementSibling.querySelector("summary");
      const ids = summary.getAttribute("aria-labelledby").split(" ");
      const label = document.querySelector(`label[for="${select.id}"]`);
      expect(ids, select.id).toEqual([label.id, summary.id]);
      // 参照先が実在し、名前になる文字列が空でない。
      expect(document.getElementById(ids[0]).textContent.trim(), select.id).not.toBe("");
      expect(document.getElementById(ids[1]), select.id).toBe(summary);
    }
  });
});

// 本番では <select multiple> は隠れ、利用者はピッカーのチェックボックスで選ぶ。提供元・モダリティの絞り込みの経路はこれだけ。
describe("FILTER-001 複数選択ピッカーの操作で表が絞り込まれる", () => {
  it("チェックボックス → 隠れた select → 絞り込み。外から条件を戻すとピッカーも戻る", async () => {
    const select = document.getElementById("filter-provider");
    const picker = select.previousElementSibling;
    const summary = picker.querySelector("summary");
    const boxFor = (value) =>
      [...picker.querySelectorAll(".multi-menu input[type=checkbox]")].find((box) => box.value === value);
    const all = modelIds();
    expect(select.hidden).toBe(true);
    expect(summary.textContent).toBe("すべて");

    boxFor("Anthropic").click();
    await settle();
    expect([...select.selectedOptions].map((option) => option.value)).toEqual(["Anthropic"]);
    const shown = modelIds();
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.length).toBeLessThan(all.length);
    for (const id of shown) expect(cellOf(id, "provider").textContent, id).toContain("Anthropic");
    expect(summary.textContent).toBe(select.selectedOptions[0].textContent);
    expect(boxFor("Anthropic").checked).toBe(true);

    // ピッカーを通さない変更 (条件のクリア) にも、チェックと要約が追随する。
    document.getElementById("filter-reset").click();
    await settle();
    expect(modelIds()).toEqual(all);
    expect(boxFor("Anthropic").checked).toBe(false);
    expect(summary.textContent).toBe("すべて");
  });
});

// 表の中の .global-note は CSS で隠れている。利用者が見る Global の説明は、表の上の案内のリンク。
describe("TABLE-001 表の上の Global の案内リンク", () => {
  it("表の上の .compare-guide に Global の docs への外部リンクがあり、言語で文言が切り替わる", async () => {
    // 表の枠は table-scroll.js が包むので、直前の兄弟ではなく文書順で「表より前」を見る。
    const frame = document.querySelector("#vp-origin .table-frame");
    const guide = document.querySelector("#vp-origin .compare-guide");
    expect(guide.compareDocumentPosition(frame) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(guide.hidden).toBe(false);
    const link = guide.querySelector("a.global-help");
    expect(link.href).toBe("https://docs.aws.amazon.com/bedrock/latest/userguide/global-cross-region-inference.html");
    expect(link.target).toBe("_blank");
    expect(link.rel).toContain("noreferrer");
    expect(link.textContent).toMatch(/^Global/);
    expect(link.textContent).toMatch(JAPANESE);

    setLang("en", { persist: false });
    await settle();
    expect(link.isConnected).toBe(true);
    expect(link.textContent).toMatch(/^Global/);
    expect(link.textContent).not.toMatch(JAPANESE);
  });
});

// 装飾は表の描き直しのたびに走る。詳細パネルの API 接続情報 (.head-grid) は既定で閉じた折りたたみの中に入る。
describe("DETAIL-001 詳細パネルの API 接続情報は折りたたみの中", () => {
  it("行を開くと .head-grid が閉じた details.detail-connection に 1 つだけ入り、言語を切り替えて描き直しても同じ", async () => {
    const id = bodyRows()[0].dataset.modelId;
    const panel = () => document.getElementById(panelId(id));
    const disclosures = () => [...panel().querySelectorAll("details.detail-connection")];
    rowFor(id).querySelector(".detail-toggle").click();
    await settle();
    expect(disclosures()).toHaveLength(1);
    expect(disclosures()[0].open).toBe(false);
    expect(disclosures()[0].querySelectorAll(".head-grid")).toHaveLength(1);
    expect(panel().querySelectorAll(".head-grid")).toHaveLength(1);
    expect(disclosures()[0].querySelector("summary").textContent).toBe("API接続情報");

    // 言語の切り替えでパネルが描き直されても、装飾が走り直して同じ形に戻る。
    setLang("en", { persist: false });
    await settle();
    expect(disclosures()).toHaveLength(1);
    expect(panel().querySelectorAll(".head-grid")).toHaveLength(1);
    expect(disclosures()[0].querySelector("summary").textContent).toBe("API connection details");

    rowFor(id).querySelector(".detail-toggle").click();
    await settle();
  });
});
