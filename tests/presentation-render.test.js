// 本番で main.js が読み込む presentation.js の装飾を、画面一式に走らせた後の DOM (I18N-001 / FILTER-001)。
// ページのタイトル・ビルド日の行・複数選択ピッカーのアクセシブルネーム (Issue #30 の 3・4・6)。
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mountFixtureApp } from "./app-harness.js";
import { dictionaries, setLang } from "../src/scripts/i18n.js";
import INDEX_HTML from "../src/index.html?raw";

const indexDocument = new DOMParser().parseFromString(INDEX_HTML, "text/html");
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
