// @vitest-environment node
// 詳細パネルの価格の行 (DETAIL-001 AC-013 / PRICE-001 AC-010) を純関数として検証する。
// 値は合成した入力だけを使う。
import { describe, it, expect } from "vitest";
import { buildMantlePriceRows, buildPriceRows } from "../src/scripts/detail-model.mjs";

const M = "m.target";
const R = "ap-northeast-1";
const pricesOf = (entry) => ({ byModel: { [M]: { [R]: entry } } });

// Runtime と Mantle は別の接続先で、単価も別に決まる。混ぜずにそれぞれ出す。
describe("buildMantlePriceRows (bedrock-mantle の単価)", () => {
  it("mantle の種別を PRICE_KINDS の順で返し、Runtime の単価を含まない", () => {
    const prices = pricesOf({
      standard: { input: 0.18, output: 1.41 },
      mantle: { standard: { input: 0.168, output: 1.44 }, batch: { input: 0.084 } },
    });
    expect(buildMantlePriceRows(M, { prices, region: R })).toEqual([
      { kind: "standard", input: 0.168, output: 1.44 },
      { kind: "batch", input: 0.084, output: null },
    ]);
    expect(buildPriceRows(M, { prices, region: R })[0]).toEqual({ kind: "standard", input: 0.18, output: 1.41 });
    expect(buildMantlePriceRows(M, { prices: { byModel: {} }, region: R })).toEqual([]);
  });
});

describe("buildPriceRows の Global のバッチ・キャッシュ (2026-10-08 から取り込む)", () => {
  const prices = pricesOf({
    global: { input: 5, output: 25 },
    globalBatch: { input: 2.5, output: 12.5 },
    globalCacheRead: { input: 0.5 },
    globalCacheWrite: { input: 6.25 },
  });

  it("Global のレーンに Global のバッチ・キャッシュの行が並び、In-Region のレーンには出ない", () => {
    expect(buildPriceRows(M, { prices, region: R, lane: "global" }).map((row) => row.kind)).toEqual([
      "global", "globalBatch", "globalCacheRead", "globalCacheWrite",
    ]);
    expect(buildPriceRows(M, { prices, region: R, lane: "inRegion" })).toEqual([]);
  });
});
