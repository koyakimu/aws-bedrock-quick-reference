// In-Region / Geo / Global のセルに Runtime / Mantle を出す (jsdom)。
import { describe, expect, it, beforeEach } from "vitest";
import { mountFixtureApp, cellOf, headerOf } from "./app-harness.js";
import { setLang } from "../src/scripts/i18n.js";
import { TOKYO } from "./fixtures/bedrock-fixture.js";

const CLAUDE = "anthropic.claude-sonnet-4-5-20250929-v1:0";
const marks = (cell) => [...cell.querySelectorAll(".endpoint-mark")].map((mark) => mark.textContent.replace(/\s+/g, " ").trim());

beforeEach(() => setLang("ja"));

const verdict = (cell) => cell.querySelector(".flag-yes, .flag-no")?.textContent.replace(/\s+/g, "");
const only = (cell) => [...cell.querySelectorAll(".lane-only")].map((node) => node.textContent);

describe("判定のセルの Runtime / Mantle", () => {
  const features = { byModel: { [CLAUDE]: { card: "x.html", runtime: {}, mantle: {},
    endpoints: { "bedrock-runtime": {}, "bedrock-mantle": {} },
    regions: { "bedrock-mantle": { inRegion: [TOKYO], geo: [], global: [] } } } } };

  // D-021: 上段の判定は Runtime と Mantle をまとめる。片方だけなら「Runtime のみ / Mantle のみ」と添える。
  it("各セルに Runtime と Mantle の 2 つの印が並び、上段の判定は片方だけなら「Runtime のみ / Mantle のみ」と添える", () => {
    mountFixtureApp({ features });
    expect(marks(cellOf(CLAUDE, "inRegion"))).toEqual(["Runtime ✕", "Mantle ✓"]);
    expect(marks(cellOf(CLAUDE, "geo"))).toEqual(["Runtime ✓", "Mantle ✕"]);
    expect(marks(cellOf(CLAUDE, "global"))).toEqual(["Runtime ✓", "Mantle ✕"]);

    // Runtime では不可でも Mantle で使えれば「✓ Mantle のみ」
    const inRegion = cellOf(CLAUDE, "inRegion");
    expect(verdict(inRegion)).toBe("✓Mantleのみ");
    expect(inRegion.querySelector(".flag-yes").classList.contains("is-partial")).toBe(true);

    // Runtime だけで使えるなら Geo / Global に「Runtime のみ」
    expect(only(cellOf(CLAUDE, "geo"))).toEqual(["Runtime のみ"]);
    expect(verdict(cellOf(CLAUDE, "global"))).toBe("✓Runtimeのみ");
  });

  it("docs に記載が無いと Mantle は「—」で、判定に「のみ」を添えない (今までどおり「可」)", () => {
    mountFixtureApp();
    expect(marks(cellOf(CLAUDE, "geo"))).toEqual(["Runtime ✓", "Mantle —"]);
    expect(only(cellOf(CLAUDE, "geo"))).toEqual([]);
    expect(verdict(cellOf(CLAUDE, "global"))).toBe("✓可");
  });
});

// D-021: 上段の判定は Runtime と Mantle をまとめる。片方だけなら「Runtime のみ / Mantle のみ」と添える。
describe("上段の判定 (接続先をまとめる)", () => {
  const features = { byModel: { [CLAUDE]: { card: "x.html", runtime: {}, mantle: {},
    endpoints: { "bedrock-runtime": {}, "bedrock-mantle": {} },
    regions: { "bedrock-mantle": { inRegion: [TOKYO], geo: [], global: [] } } } } };

  it("In-Region の列の並べ替えは、まとめた判定で比べる", () => {
    mountFixtureApp({ features });
    const column = headerOf("inRegion").querySelector(".sort-btn") ?? headerOf("inRegion");
    column.click();
    const first = document.querySelector("#models-table tbody tr[data-model-id]");
    const values = [...document.querySelectorAll("#models-table tbody tr[data-model-id]")]
      .map((tr) => verdict(cellOf(tr, "inRegion")).startsWith("✓"));
    expect(first).toBeTruthy();
    // 昇順でも降順でも、可と不可がそれぞれ固まる (CLAUDE は Mantle だけで「可」の側に入る)。
    const flips = values.slice(1).filter((value, index) => value !== values[index]).length;
    expect(flips).toBeLessThanOrEqual(1);
    const claudeIndex = [...document.querySelectorAll("#models-table tbody tr[data-model-id]")]
      .findIndex((tr) => tr.dataset.modelId === CLAUDE);
    expect(values[claudeIndex]).toBe(true);
  });
});

// 起点で 3 区分とも使えない接続先の機能セルは薄くする。値は変えない (D-021)。
describe("機能列: 起点で使えない接続先を薄く", () => {
  const featuresWith = (mantleRegions) => ({
    features: { streaming: { label: "Response streaming" } },
    defaultColumns: ["streaming"],
    byModel: { [CLAUDE]: { card: "x.html", runtime: { streaming: true }, mantle: { streaming: true },
      endpoints: { "bedrock-runtime": {}, "bedrock-mantle": {} },
      regions: { "bedrock-mantle": { inRegion: mantleRegions, geo: [], global: [] } } } },
  });
  const featureCell = (side) => cellOf(CLAUDE, `feature:streaming:${side}`);

  it("起点で Mantle が使えないと Mantle の機能セルに印と短い注記が付き、値はそのまま", () => {
    mountFixtureApp({ features: featuresWith(["us-east-1"]) });
    const mantle = featureCell("mantle");
    expect(mantle.querySelector(".feature-mark").classList.contains("endpoint-off")).toBe(true);
    expect(mantle.textContent).toContain("対応");
    expect(mantle.querySelector(".feature-mark").title).toContain("bedrock-mantle");
    expect(featureCell("runtime").querySelector(".feature-mark").classList.contains("endpoint-off")).toBe(false);
    // 薄くしたセルには、セルの下に出す短い注記を持たせる
    expect(mantle.querySelector(".feature-mark").dataset.offNote).toBe("この起点では Mantle 不可");
  });
});

// レビューの指摘 (2026-10-26): Mantle の Geo は宛先が分からないので、限定が付けば Global と同じく満たさない。
describe("Mantle だけの Geo と推論先の限定", () => {
  const TITAN = "amazon.titan-embed-text-v1:2:8k"; // 東京で Runtime の In-Region / Geo / Global がすべて不可
  const features = { byModel: { [TITAN]: { card: "x.html", runtime: {}, mantle: {},
    endpoints: { "bedrock-runtime": {}, "bedrock-mantle": {} },
    regions: { "bedrock-mantle": { inRegion: [TOKYO], geo: [TOKYO], global: [] } } } } };

  it("限定が無ければ「✓ Mantle のみ」だけ", () => {
    mountFixtureApp({ features });
    const geo = cellOf(TITAN, "geo");
    expect(geo.textContent).toContain("Mantle のみ");
    expect(geo.querySelector(".out-of-limit")).toBeNull();
  });

  it("限定が付くと Geo は限定外の印が付き、In-Region (推論先は起点) は満たす", () => {
    mountFixtureApp({ features, search: "?limit=geo:jp" });
    expect(cellOf(TITAN, "geo").querySelector(".out-of-limit")).toBeTruthy();
    expect(cellOf(TITAN, "inRegion").querySelector(".out-of-limit")).toBeNull();
  });
});
