// SHARE-001 v4 AC-011 / AC-013: URL の view= と sort=。
// 値は origin / regions と pinned / alpha の 2 つずつで、既定は URL から省く。
import { describe, it, expect, beforeEach } from "vitest";
import {
  PARAM_ORDER,
  parseState,
  serializeState,
} from "../src/scripts/url-state.mjs";
import { buildLimitOptions } from "../src/scripts/filter-model.mjs";
import { buildSnapshot, regionNotes } from "./fixtures/bedrock-fixture.js";
import { mountFixtureApp, bodyRows, cellOf } from "./app-harness.js";

const snapshot = buildSnapshot();
const vocab = {
  regions: Object.keys(regionNotes).filter((key) => key !== "_source"),
  providers: ["Amazon", "Anthropic", "Cohere", "NVIDIA"],
  limitOptions: buildLimitOptions({ regionNotes, profiles: snapshot.profiles }),
};

describe("SHARE-001 AC-011 / AC-013 url-state (単体)", () => {
  it("既定でない値は載る", () => {
    expect(serializeState({ view: "regions" })).toBe("view=regions");
    expect(serializeState({ sort: "alpha" })).toBe("sort=alpha");
    expect(serializeState({ view: "regions", sort: "alpha", region: "eu-central-1" })).toBe(
      "view=regions&region=eu-central-1&sort=alpha",
    );
  });

  it("並びは view → region → sort → 既存のパラメータ", () => {
    expect([...PARAM_ORDER].slice(0, 3)).toEqual(["view", "region", "sort"]);
  });

  it("往復する", () => {
    for (const view of ["origin", "regions"]) {
      for (const sort of ["pinned", "alpha", "newest"]) {
        const query = serializeState({ view, sort });
        const { state, ignored } = parseState(`?${query}`, vocab);
        expect(state.view).toBe(view);
        expect(state.sort).toBe(sort);
        expect(ignored).toEqual([]);
      }
    }
  });

  it("未知の値は無視して既定に倒し、報告する (AC-008 と同じ扱い)", () => {
    const { state, ignored } = parseState("?view=galaxy&sort=random&region=eu-central-1", vocab);
    expect(state.view).toBe("origin");
    expect(state.sort).toBe("pinned");
    expect(state.region).toBe("eu-central-1");
    expect(ignored).toEqual([
      { param: "view", value: "galaxy", fallback: true },
      { param: "sort", value: "random", fallback: true },
    ]);
  });
});

beforeEach(() => {
  Object.defineProperty(navigator, "language", { value: "ja-JP", configurable: true });
});

const providerColumn = () => bodyRows().map((tr) => cellOf(tr, "provider").textContent);

describe("SHARE-001 AC-013 画面との往復 (jsdom)", () => {
  it("?sort=alpha で表が純粋な昇順で描画される", () => {
    const app = mountFixtureApp({ search: "?sort=alpha" });
    expect(app.view.getSort()).toBe("alpha");
    expect(providerColumn()[0]).toBe("Amazon");
    expect(app.location.search).toContain("sort=alpha");
  });

  it("ヘッダのクリックで location.search が更新される (replaceState)", () => {
    const app = mountFixtureApp();
    document.querySelector('thead th[data-key="provider"]').click();
    expect(app.location.search).toBe("?sort=alpha");
    expect(app.history.replaceState).toHaveBeenCalled();
    expect(app.history.pushState).not.toHaveBeenCalled();

    document.querySelector('thead th[data-key="provider"]').click();
    expect(app.location.search).toBe("");
  });

  it("未知の sort は通知に出て既定に倒れる", () => {
    const app = mountFixtureApp({ search: "?sort=random" });
    expect(app.view.getSort()).toBe("pinned");
    expect(app.share.notice.hidden).toBe(false);
    expect(app.share.notice.textContent).toContain("sort=random");
    expect(app.location.search).toBe("");
  });
});

// getView / setView の差し替えをせず、REGIONS-001 の本物のタブと往復する。
// ?view=regions の復元と URL への残り方は regions-render.test.js が見る。
describe("SHARE-001 AC-011 / AC-012 本物のタブとの往復 (jsdom)", () => {
  const tab = (view) => document.querySelector(`nav.tabs .tab[data-view="${view}"]`);

  it("未知の view では「起点から」が選ばれ、通知が出て URL も書き換わる", () => {
    const app = mountFixtureApp({ search: "?view=galaxy" });
    expect(tab("origin").getAttribute("aria-selected")).toBe("true");
    expect(document.getElementById("vp-regions").hidden).toBe(true);
    expect(app.share.notice.hidden).toBe(false);
    expect(app.share.notice.textContent).toContain("view=galaxy");
    expect(app.location.search).toBe("");
  });

  it("「起点から」に切り替えると region と limit がそのまま効く (AC-012)", () => {
    const app = mountFixtureApp({
      search: "?view=regions&region=ap-northeast-3&provider=Anthropic&limit=country:jp",
    });
    expect(app.share.currentState().view).toBe("regions");

    tab("origin").click();
    expect(app.location.search).not.toContain("view=");
    expect(app.location.search).toContain("region=ap-northeast-3");
    expect(app.location.search).toContain("limit=country%3Ajp");
    expect(document.getElementById("source-region").value).toBe("ap-northeast-3");
    expect(document.getElementById("filter-limit").value).toBe("country:jp");
    expect(app.filter.getState().limit).toBe("country:jp");
  });
});
