// FLOW-001 v2 の描画 (jsdom)。図 (地図) を、画面一式を組んで行を開いた詳細パネルで見る (本番と同じ経路)。
import { describe, it, expect, beforeEach, vi } from "vitest";
import { mountFixtureApp, rowFor } from "./app-harness.js";
import { panelId } from "../src/scripts/detail-view.js";
import { dictionaries, setLang } from "../src/scripts/i18n.js";
import {
  CLAUDE_45,
  EXTRA_PROFILES,
  NVIDIA,
  TOKYO,
  regionNotes,
  regionNotesWithoutCountry,
} from "./fixtures/bedrock-fixture.js";

// 東京で In-Region と apac. の Geo が使え、Global は使えないモデル。
const NOVA = "amazon.nova-lite-v1:0";
// AC-006 のモデル別の保存。実データの model-policies.json ではなく、テストの中で作る。
const POLICIES = {
  models: {
    [NOVA]: {
      abuseDetectionRetention: {
        traffic: "flagged",
        maxDays: 7,
        exception: { ja: "例外のテスト文。", en: "Test exception." },
        sourceUrl: "https://docs.aws.amazon.com/bedrock/latest/userguide/abuse-detection.html",
        verifiedAt: "2026-11-30",
      },
    },
  },
};

const ja = dictionaries.ja.flow;
const en = dictionaries.en.flow;
const fill = (text, params) => Object.entries(params).reduce((acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v)), text);
const TOKYO_JA = regionNotes[TOKYO].ja;
const TOKYO_EN = regionNotes[TOKYO].en;
const JAPANESE = /[぀-ヿ一-龯]/;

const panelOf = (modelId) => document.getElementById(panelId(modelId));
const open = (modelId) => {
  rowFor(modelId).querySelector(".detail-toggle").click();
  return panelOf(modelId);
};
const laneOf = (panel, lane) => panel.querySelector(`[role="tabpanel"][data-lane="${lane}"]`);
const figureOf = (panel, lane, prefix) =>
  laneOf(panel, lane).querySelector(prefix ? `figure.flow[data-prefix="${prefix}"]` : "figure.flow");
const captionOf = (figure) => figure.querySelector("figcaption .flow-caption").textContent;

let app;
beforeEach(() => {
  app = mountFixtureApp({ extraProfiles: EXTRA_PROFILES, policies: POLICIES });
});

describe("AC-001 図は使い方ごとに 1 枚", () => {
  it("使えるレーンの図は figure.flow > div.region-map + figcaption で、svg に role=img と辞書の aria-label がある", () => {
    const figure = figureOf(open(NOVA), "inRegion");
    expect([...figure.children].map((child) => child.className || child.tagName)).toEqual(["region-map", "FIGCAPTION"]);
    const svg = figure.querySelector(".map-diagram-scroll > svg.inference-map");
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe(fill(ja.ariaInRegion, { place: TOKYO_JA }));
    expect(svg.querySelector("style")).toBeNull();
  });

  it("Geo に 2 プロファイルあるモデルでは、プロファイルごとに図が 1 枚", () => {
    const figures = [...laneOf(open(CLAUDE_45), "geo").querySelectorAll("figure.flow")];
    expect(figures.map((figure) => figure.dataset.prefix)).toEqual(["jp", "apac"]);
    for (const figure of figures) expect(figure.querySelector(".region-map svg.inference-map")).not.toBeNull();
  });
});

describe("UI Description 地図の範囲の切り詰め", () => {
  it("行を開いて詳細パネルが DOM に入った後に、線と地点が入る高さまで地図を切り詰める", () => {
    // jsdom には SVG のレイアウトが無いので、外接矩形だけ差し込む。実際の範囲はブラウザで目視確認する。
    const had = "getBBox" in SVGElement.prototype;
    if (!had) SVGElement.prototype.getBBox = () => ({ x: 0, y: 0, width: 0, height: 0 });
    const spy = vi.spyOn(SVGElement.prototype, "getBBox").mockImplementation(() => ({ x: 300, y: 200, width: 300, height: 100 }));
    try {
      const svg = figureOf(open(NOVA), "inRegion").querySelector("svg.inference-map");
      expect(spy).toHaveBeenCalled();
      expect(Number(svg.getAttribute("viewBox").split(" ")[3])).toBeLessThan(520);
    } finally {
      spy.mockRestore();
      if (!had) delete SVGElement.prototype.getBBox;
    }
  });
});

describe("AC-002 共通の語彙", () => {
  it("凡例の 3 項目と、起点の「リクエスト送信元」・ログ記録の 2 行がどのレーンにも出る", () => {
    const figures = [figureOf(open(NOVA), "inRegion"), figureOf(panelOf(NOVA), "geo"), figureOf(open(CLAUDE_45), "global")];
    for (const figure of figures) {
      const lane = figure.dataset.lane;
      expect([...figure.querySelectorAll(".map-legend span")].map((node) => node.textContent), lane).toEqual([
        ja.legendInput,
        ja.legendOutput,
        ja.legendLogs,
      ]);
      const origin = figure.querySelector(`.map-origin[data-destination="${TOKYO}"]`);
      expect(origin.querySelector(".map-origin-name").textContent, lane).toBe(TOKYO_JA);
      expect(origin.querySelector(".map-origin-label").textContent, lane).toBe(ja.requestOrigin);
      expect(origin.querySelector(".map-storage-title").textContent, lane).toBe(ja.logsHere);
      expect(origin.querySelector(".map-storage-detail").textContent, lane).toBe(ja.logsServices);
    }
  });
});

describe("AC-003 In-Region の図と、使えないレーンの図", () => {
  it("In-Region は起点の上に「ここで推論」の輪を出し、見出しは起点の地名・件数は 1 リージョン", () => {
    const figure = figureOf(open(NOVA), "inRegion");
    expect(figure.querySelectorAll(".map-local-route")).toHaveLength(1);
    expect(figure.querySelectorAll(".map-route")).toHaveLength(0);
    expect([...figure.querySelectorAll(".map-inference-label")].map((node) => node.textContent)).toContain(ja.inferenceHere);
    expect(figure.querySelector(".map-title").textContent).toBe(TOKYO_JA);
    expect(figure.querySelector(".map-count").textContent).toBe(fill(ja.countRegions, { count: 1 }));
  });

  it("使えない In-Region は図を消さず「提供なし」の状態にし、地図・出典の行を出さない", () => {
    const figure = figureOf(open(CLAUDE_45), "inRegion");
    const empty = figure.querySelector(":scope > .map-unavailable");
    expect(empty.getAttribute("role")).toBe("img");
    expect(empty.getAttribute("aria-label")).toBe(fill(ja.ariaInRegionOff, { place: TOKYO_JA }));
    expect(empty.querySelector("strong").textContent).toBe(ja.unavailableTitle);
    expect(empty.textContent).toContain("このモデルは東京で直接提供なし");
    expect(captionOf(figure)).toBe(fill(ja.captionInRegionOff, { place: TOKYO_JA }));
    expect(figure.querySelector(".region-map, svg, .flow-sources, .map-residency-note")).toBeNull();
  });
});

describe("AC-004 Geo の図", () => {
  it("推論先の数だけチップと線を出し、チップを押すとその推論先だけを強調し、もう一度押すと戻す", () => {
    const destinations = app.snapshot.profiles[`apac.${NOVA}`].sources[TOKYO];
    const figure = figureOf(open(NOVA), "geo");
    const chips = [...figure.querySelectorAll(".map-region-chip")];
    expect(chips.map((chip) => chip.title).sort()).toEqual([...destinations].sort());
    expect(figure.querySelector(".map-list-label").textContent).toBe(ja.destinationsLabel);
    // 起点は輪で描くので、線は起点以外の推論先の数。
    expect(figure.querySelectorAll(".map-route")).toHaveLength(destinations.filter((code) => code !== TOKYO).length);
    expect(figure.querySelector(".map-count").textContent).toBe(fill(ja.countRegions, { count: destinations.length }));

    const target = chips.find((chip) => chip.title !== TOKYO);
    const svg = figure.querySelector("svg.inference-map");
    target.click();
    expect(target.getAttribute("aria-pressed")).toBe("true");
    expect(svg.classList.contains("has-selection")).toBe(true);
    const selected = [...svg.querySelectorAll(".is-selected")].map((node) => node.dataset.destination);
    expect(new Set(selected)).toEqual(new Set([target.title]));
    target.click();
    expect(target.getAttribute("aria-pressed")).toBe("false");
    expect(svg.querySelectorAll(".is-selected")).toHaveLength(0);
  });

  it("推論先がすべて国内 (jp.) なら「国の外に出る」と言わず、国外があれば (apac.) 地理圏までと言う", () => {
    const panel = open(CLAUDE_45);
    const params = { place: TOKYO_JA, country: "日本" };
    const jp = figureOf(panel, "geo", "jp");
    const apac = figureOf(panel, "geo", "apac");
    expect(captionOf(jp)).toBe(fill(ja.captionGeoDomestic, params));
    expect(jp.querySelector("svg").getAttribute("aria-label")).toBe(fill(ja.ariaGeoDomestic, params));
    expect(captionOf(jp)).not.toContain("外に出ることはある");
    expect(captionOf(apac)).toBe(fill(ja.captionGeo, { ...params, area: "アジア太平洋" }));
  });

  it("英語でも、東京起点の jp. は \"may leave Japan\" と言わない", () => {
    open(CLAUDE_45);
    setLang("en");
    const panel = panelOf(CLAUDE_45);
    const jp = figureOf(panel, "geo", "jp");
    expect(captionOf(jp)).toBe(fill(en.captionGeoDomestic, { place: TOKYO_EN, country: "Japan" }));
    expect(captionOf(jp)).not.toContain("may leave");
    expect(jp.querySelector("svg").getAttribute("aria-label")).not.toContain("may leave");
    expect(captionOf(figureOf(panel, "geo", "apac"))).toContain("may leave Japan");
  });

  it("起点の country が分からないときは国内・国外に切り分けない言い方にする", () => {
    mountFixtureApp({ extraProfiles: EXTRA_PROFILES, regionNotes: regionNotesWithoutCountry() });
    const figure = figureOf(open(NOVA), "geo");
    expect(captionOf(figure)).toBe(fill(ja.captionGeoUnknown, { place: TOKYO_JA, area: "アジア太平洋" }));
  });
});

describe("AC-005 Global の図", () => {
  it("例示の線を引き、地名のラベルもチップも出さず、キャプションで例示だと書く", () => {
    const figure = figureOf(open(CLAUDE_45), "global");
    expect(figure.querySelectorAll(".map-global-route").length).toBeGreaterThan(0);
    expect(figure.querySelectorAll(".map-region-chip")).toHaveLength(0);
    // 地名は起点の 1 つだけ。
    expect([...figure.querySelectorAll(".map-place")].map((node) => node.textContent)).toEqual([TOKYO_JA]);
    expect(figure.querySelector(".map-title").textContent).toBe(ja.titleGlobal);
    expect(captionOf(figure)).toContain("例示");
    setLang("en");
    expect(captionOf(figureOf(panelOf(CLAUDE_45), "global"))).toContain("examples");
  });
});

describe("AC-006 不正利用検知の注意書き", () => {
  it("使える Geo / Global に C-6 の文を出し、In-Region には出さない", () => {
    const claude = open(CLAUDE_45);
    for (const figure of [...laneOf(claude, "geo").querySelectorAll("figure.flow"), figureOf(claude, "global")]) {
      expect(figure.querySelector(".map-abuse-detection")?.textContent, figure.dataset.lane).toBe(ja.abuseDetection);
    }
    expect(figureOf(open(NOVA), "inRegion").querySelector(".map-abuse-detection")).toBeNull();
  });

  it("model-policies に載るモデルだけ、保存先をレーンで変えたモデル別の保存と出典のリンクを出す", () => {
    const panel = open(NOVA);
    const inRegion = figureOf(panel, "inRegion").querySelector(".map-retention-exception");
    const geo = figureOf(panel, "geo").querySelector(".map-retention-exception");
    expect(inRegion.textContent).toContain(ja.retentionAtOrigin);
    expect(inRegion.textContent).toContain("最大7日間");
    expect(inRegion.textContent).toContain(ja.retentionTrafficFlagged);
    expect(inRegion.textContent).toContain("例外のテスト文。");
    expect(geo.textContent).toContain(ja.retentionAtDestination);
    expect(geo.querySelector("a").href).toBe(POLICIES.models[NOVA].abuseDetectionRetention.sourceUrl);
    expect(open(CLAUDE_45).querySelector(".map-retention-exception")).toBeNull();
  });
});

describe("AC-007 キャプションと出典", () => {
  it("使えるレーンの図ごとに figcaption と出典の行が 1 つずつあり、「説明・出典」に docs の 4 ページのリンクがある", () => {
    const figures = [
      ...open(NOVA).querySelectorAll("figure.flow:has(.region-map)"),
      ...open(CLAUDE_45).querySelectorAll("figure.flow:has(.region-map)"),
    ];
    expect(figures.length).toBe(5);
    for (const figure of figures) {
      expect(figure.querySelectorAll("figcaption"), figure.dataset.lane).toHaveLength(1);
      expect(figure.querySelectorAll("figcaption .flow-sources"), figure.dataset.lane).toHaveLength(1);
      const details = figure.querySelector(".map-residency-note details.map-audit-details");
      expect(details.querySelector("summary").textContent).toBe(ja.detailsTitle);
      const pages = [...details.querySelectorAll("a")].map((a) => a.href.split("/").pop());
      expect(pages).toEqual([
        "cross-region-inference.html",
        "geographic-cross-region-inference.html",
        "global-cross-region-inference.html",
        "model-invocation-logging.html",
        "",
      ]);
    }
  });
});

describe("AC-008 推定の主張は推定と書く", () => {
  it("出典の行と、呼び出しログの段落に「推定」(en: inferred) が入る", () => {
    const figure = figureOf(open(NOVA), "geo");
    expect(figure.querySelector(".flow-sources").textContent).toContain("推定");
    expect(figure.querySelector(".map-logging-note").textContent).toContain("推定");
    setLang("en");
    const english = figureOf(panelOf(NOVA), "geo");
    expect(english.querySelector(".flow-sources").textContent).toContain("inferred");
    expect(english.querySelector(".map-logging-note").textContent).toContain("inferred");
  });
});

describe("AC-009 i18n", () => {
  it("英語に切り替えると図の全テキストと aria-label が英語の辞書の値になり、日本語が残らない", () => {
    open(NOVA);
    open(CLAUDE_45);
    setLang("en");
    const geo = figureOf(panelOf(NOVA), "geo");
    expect(geo.querySelector(".map-title").textContent).toBe(en.titleGeo);
    expect([...geo.querySelectorAll(".map-legend span")].map((node) => node.textContent)).toEqual([
      en.legendInput,
      en.legendOutput,
      en.legendLogs,
    ]);
    expect(geo.querySelector('[aria-label="Zoom in"]')).not.toBeNull();
    expect(captionOf(geo)).toBe(fill(en.captionGeo, { place: TOKYO_EN, country: "Japan", area: "Asia Pacific" }));
    const figures = [...document.querySelectorAll(".detail-panel figure.flow")];
    // NOVA 3 枚 (Global は「提供なし」) + CLAUDE_45 4 枚 (In-Region は「提供なし」、Geo 2 枚)。
    expect(figures.length).toBe(7);
    for (const figure of figures) {
      const labels = [...figure.querySelectorAll("[aria-label]")].map((node) => node.getAttribute("aria-label"));
      expect(`${figure.textContent} ${labels.join(" ")}`, figure.dataset.lane).not.toMatch(JAPANESE);
    }
  });
});

describe("AC-010 推論先が 0 件のプロファイル", () => {
  it("起点とログ記録だけを描き、線・推論先の地点・チップ・チップの見出しを出さない", () => {
    const figure = figureOf(open(NVIDIA), "geo", "au");
    expect(figure.querySelectorAll(".map-point")).toHaveLength(1);
    expect(figure.querySelector(".map-origin .map-storage-title")).not.toBeNull();
    expect(figure.querySelectorAll(".map-route, .map-local-route, .map-region-chip")).toHaveLength(0);
    expect(figure.querySelector(".map-list-label")).toBeNull();
    expect(figure.querySelector(".map-count").textContent).toBe(fill(ja.countRegions, { count: 0 }));
  });
});
