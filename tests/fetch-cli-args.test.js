// @vitest-environment node
// 取得スクリプトの引数の揃え (#29)。--from-raw の日付が生データの日付を決めるので、
// 一緒に渡された --date は黙って無視せずに弾く (features と同じ扱い)。
import { describe, expect, it } from "vitest";
import { parsePriceArgs, USAGE as PRICE_USAGE } from "../scripts/fetch-bedrock-prices.mjs";
import { parseFeatureArgs } from "../scripts/fetch-bedrock-features.mjs";

describe("--from-raw と --date の同時指定", () => {
  it("価格の取得は features と同じ文言で弾く", () => {
    const featureError = (() => {
      try {
        parseFeatureArgs(["--from-raw", "2026-09-14", "--date", "2026-09-15"]);
      } catch (error) {
        return error.message;
      }
      return null;
    })();
    expect(featureError).toBe("--from-raw と --date は同時に指定できません");
    expect(() => parsePriceArgs(["--from-raw", "2026-09-14", "--date", "2026-09-15"])).toThrow(featureError);
    // 片方だけなら通る
    expect(parsePriceArgs(["--from-raw", "2026-09-14"]).date).toBe("2026-09-14");
    expect(parsePriceArgs(["--date", "2026-09-15"]).date).toBe("2026-09-15");
    expect(PRICE_USAGE).toContain("--from-raw は --regions / --date と同時に指定できない");
  });
});
