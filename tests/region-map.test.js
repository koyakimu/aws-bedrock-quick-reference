// FLOW-001 v2 の地図の組み立て (region-map.js) を直接呼ぶ検査。拡大縮小・範囲の切り詰め・座標の網羅。
// 画面一式を通した描画は tests/flow-render.test.js が見る。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REGION_COORDINATES, buildRegionMap, fitRegionMaps } from "../src/scripts/region-map.js";
import { dictionaries, setLang } from "../src/scripts/i18n.js";
import { TOKYO, regionNotes } from "./fixtures/bedrock-fixture.js";

const ja = dictionaries.ja.flow;
const build = (lane, ctx = {}) =>
  buildRegionMap(lane, {
    region: TOKYO,
    modelId: "test.model",
    available: true,
    destinations: ["ap-northeast-1", "ap-northeast-3", "ap-southeast-2"],
    prefix: lane === "geo" ? "apac" : null,
    regionNotes,
    policies: {},
    ...ctx,
  });

// jsdom には SVG のレイアウトが無い。実際の範囲と切り抜きはブラウザで目視確認する。
const hadBBox = "getBBox" in SVGElement.prototype;
beforeEach(() => {
  setLang("ja", { persist: false });
  document.body.innerHTML = "";
  if (!hadBBox) SVGElement.prototype.getBBox = () => ({ x: 0, y: 0, width: 0, height: 0 });
});
afterEach(() => {
  vi.restoreAllMocks();
  if (!hadBBox) delete SVGElement.prototype.getBBox;
});

describe("拡大縮小 (AC-NFR-001)", () => {
  it("拡大で viewBox が狭まり、「全体」で元に戻る。1 倍では縮小のボタンが押せない", () => {
    const figure = build("geo");
    const svg = figure.querySelector("svg.inference-map");
    const [zoomOut, fit, zoomIn] = figure.querySelectorAll(".map-zoom button");
    expect(zoomIn.getAttribute("aria-label")).toBe(ja.zoomInLabel);
    expect(fit.textContent).toBe(ja.zoomFit);
    const before = svg.getAttribute("viewBox");
    expect(zoomOut.disabled).toBe(true);
    zoomIn.click();
    const zoomed = svg.getAttribute("viewBox").split(" ").map(Number);
    expect(zoomed[2]).toBeLessThan(Number(before.split(" ")[2]));
    expect(zoomOut.disabled).toBe(false);
    fit.click();
    expect(svg.getAttribute("viewBox")).toBe(before);
  });
});

describe("範囲の切り詰め", () => {
  it("DOM に入れた後の fitRegionMaps で、線と地点の外接矩形に合わせて高さを詰める", () => {
    const figure = build("geo");
    const svg = figure.querySelector("svg.inference-map");
    // DOM に入る前は測れないので、全体の高さ (520) のまま。
    expect(svg.getAttribute("viewBox").split(" ").map(Number)[3]).toBe(520);
    document.body.append(figure);
    vi.spyOn(SVGElement.prototype, "getBBox").mockImplementation(() => ({ x: 200, y: 160, width: 420, height: 120 }));
    fitRegionMaps(document);
    const height = svg.getAttribute("viewBox").split(" ").map(Number)[3];
    expect(height).toBeLessThan(520);
    expect(height).toBeGreaterThanOrEqual(330);
  });

  it("DOM に無い図は切り詰めない", () => {
    const figure = build("geo");
    const spy = vi.spyOn(SVGElement.prototype, "getBBox");
    const wrapper = document.createElement("div");
    wrapper.append(figure);
    fitRegionMaps(wrapper);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("座標", () => {
  it("region-notes.json の全リージョンが代表点の座標を持つ (どの起点でも地図を描ける)", () => {
    const codes = Object.keys(regionNotes).filter((code) => code !== "_source");
    expect(codes.length).toBeGreaterThan(0);
    expect(codes.filter((code) => !REGION_COORDINATES[code])).toEqual([]);
  });

  it("座標を持たない起点でも例外にならず、地図を省いてキャプションと出典は残す", () => {
    const notes = { ...regionNotes, "xx-test-1": { ja: "テスト", en: "Test", country: "JP" } };
    const figure = build("inRegion", { region: "xx-test-1", regionNotes: notes });
    expect(figure.querySelector("svg")).toBeNull();
    expect(figure.querySelector("figcaption .flow-sources")).not.toBeNull();
  });
});

describe("使えないレーン (AC-003)", () => {
  it("Geo / Global の「提供なし」は他の推論方式を確認できる旨を出し、キャプションは辞書の文", () => {
    for (const lane of ["geo", "global"]) {
      const figure = build(lane, { available: false });
      expect(figure.querySelector(".map-unavailable span").textContent, lane).toBe(ja.unavailableBody);
      expect(figure.querySelector(".map-unavailable").getAttribute("aria-label"), lane).toBe(
        ja.ariaUnavailable.replaceAll("{place}", regionNotes[TOKYO].ja),
      );
      expect(figure.querySelector(".flow-caption").textContent, lane).toBe(
        ja.captionUnavailable.replaceAll("{place}", regionNotes[TOKYO].ja),
      );
    }
  });
});
