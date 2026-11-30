// @vitest-environment node
// TABLE-001 AC-003 / AC-004 / AC-005 の判定ルール (D-003) を純関数として検証する。
import { describe, it, expect } from "vitest";
import {
  judgeInRegion,
  judgeGeo,
  judgeGlobal,
  regionStatus,
  isFetchedStatus,
  unfetchedRegions,
  selectableRegions,
  endpointOf,
  buildViewModel,
  geoPlaces,
  outsideCount,
  comparisonPrices,
  formatPrice,
} from "../src/scripts/bedrock-view-model.mjs";
import {
  buildSnapshot,
  buildOverrides,
  regionNotes,
  TOKYO,
  DENIED_REGION,
  EMPTY_REGION,
  withAllFetched,
  withRegionEntry,
} from "./fixtures/bedrock-fixture.js";

const R = "ap-northeast-1";

// AC-003: ON_DEMAND を含むかどうかだけで決まる。PROVISIONED は判定に使わない。
describe("AC-003 judgeInRegion", () => {
  const models = {
    "m.on-demand": { availability: { [R]: ["ON_DEMAND"] } },
    "m.profile-only": { availability: { [R]: ["INFERENCE_PROFILE"] } },
    "m.both": { availability: { [R]: ["INFERENCE_PROFILE", "ON_DEMAND"] } },
    "m.empty": { availability: { [R]: [] } },
    "m.provisioned": { availability: { [R]: ["PROVISIONED"] } },
  };

  it("ON_DEMAND のみは可", () => {
    expect(judgeInRegion(models, "m.on-demand", R)).toBe(true);
  });

  it("INFERENCE_PROFILE のみは不可", () => {
    expect(judgeInRegion(models, "m.profile-only", R)).toBe(false);
  });

  it("両方を含むなら可", () => {
    expect(judgeInRegion(models, "m.both", R)).toBe(true);
  });

  it("空配列は不可", () => {
    expect(judgeInRegion(models, "m.empty", R)).toBe(false);
  });

  it("PROVISIONED だけでは可にならない", () => {
    expect(judgeInRegion(models, "m.provisioned", R)).toBe(false);
  });

  it("そのリージョンに記録が無いモデルは不可", () => {
    expect(judgeInRegion(models, "m.on-demand", "eu-west-1")).toBe(false);
    expect(judgeInRegion(models, "m.unknown", R)).toBe(false);
  });
});

// AC-004: global 以外の接頭辞を全て拾い、destination は昇順。複数プロファイルは全て並べる。
// 接頭辞の固定リストは持たない (D-012 / DATA-001 AC-013)。
const OBSERVED_PREFIXES = ["us", "eu", "apac", "au", "jp", "ca", "in"];

describe("AC-004 judgeGeo", () => {
  const profiles = Object.fromEntries(
    OBSERVED_PREFIXES.map((prefix) => [
      `${prefix}.m.target`,
      { prefix, modelId: "m.target", sources: { [R]: ["z-region-9", "a-region-1"] } },
    ]),
  );

  it("global 以外の接頭辞を全て拾う (ca. / in. を含む)", () => {
    const geo = judgeGeo(profiles, "m.target", R);
    expect(geo.map((entry) => entry.prefix).sort()).toEqual([...OBSERVED_PREFIXES].sort());
  });

  it("辞書にも定数にも無い未知の接頭辞もそのまま Geo として拾う", () => {
    const unknown = {
      "zz.m.target": { prefix: "zz", modelId: "m.target", sources: { [R]: [R] } },
    };
    expect(judgeGeo(unknown, "m.target", R).map((entry) => entry.prefix)).toEqual(["zz"]);
  });

  it("接頭辞が空のプロファイルは Geo にしない", () => {
    const blank = { "m.target": { prefix: "", modelId: "m.target", sources: { [R]: [R] } } };
    expect(judgeGeo(blank, "m.target", R)).toEqual([]);
  });

  it("destination を昇順に並べる", () => {
    const geo = judgeGeo(profiles, "m.target", R);
    for (const entry of geo) expect(entry.destinations).toEqual(["a-region-1", "z-region-9"]);
  });

  it("同じモデルに複数のプロファイルがあれば全て並べ、推論先が同数なら接頭辞の昇順にする", () => {
    const geo = judgeGeo(profiles, "m.target", R);
    expect(geo.map((entry) => entry.profileId)).toEqual(
      [...geo.map((entry) => entry.profileId)].sort(),
    );
    expect(geo).toHaveLength(OBSERVED_PREFIXES.length);
  });

  // 詳細パネル (DETAIL-001 AC-018) と同じ狭い順。東京起点の jp. (2 件) と apac. (8 件) なら jp → apac。
  it("推論先の件数が少ないプロファイルを先に並べる (詳細パネルと同じ狭い順)", () => {
    const mixed = {
      "apac.m.target": { prefix: "apac", modelId: "m.target", sources: { [R]: ["a", "b", "c"] } },
      "jp.m.target": { prefix: "jp", modelId: "m.target", sources: { [R]: ["a", "b"] } },
    };
    expect(judgeGeo(mixed, "m.target", R).map((entry) => entry.prefix)).toEqual(["jp", "apac"]);
  });

  it("global 接頭辞は Geo に混ぜない", () => {
    const withGlobal = {
      ...profiles,
      "global.m.target": { prefix: "global", modelId: "m.target", sources: { [R]: ["*"] } },
    };
    expect(judgeGeo(withGlobal, "m.target", R).map((e) => e.prefix)).not.toContain("global");
  });

  it("sources に起点リージョンが無いプロファイルは拾わない", () => {
    const elsewhere = {
      "us.m.target": { prefix: "us", modelId: "m.target", sources: { "us-east-1": ["us-east-1"] } },
    };
    expect(judgeGeo(elsewhere, "m.target", R)).toEqual([]);
  });

  it("該当が無ければ空配列", () => {
    expect(judgeGeo(profiles, "m.other", R)).toEqual([]);
  });

  it("入力の destinations 配列を破壊しない", () => {
    const sources = { [R]: ["z", "a"] };
    const input = { "us.m.x": { prefix: "us", modelId: "m.x", sources } };
    judgeGeo(input, "m.x", R);
    expect(sources[R]).toEqual(["z", "a"]);
  });
});

// AC-005: global 接頭辞だけを拾い、["*"] を destination 列挙に展開しない。
describe("AC-005 judgeGlobal", () => {
  const profiles = {
    "global.m.target": { prefix: "global", modelId: "m.target", sources: { [R]: ["*"] } },
    "jp.m.target": { prefix: "jp", modelId: "m.target", sources: { [R]: [R] } },
  };

  it("global 接頭辞のプロファイルを返す", () => {
    expect(judgeGlobal(profiles, "m.target", R)).toEqual({
      profileId: "global.m.target",
      prefix: "global",
    });
  });

  it("destination を持たない (\"*\" を展開しない)", () => {
    const result = judgeGlobal(profiles, "m.target", R);
    expect(JSON.stringify(result)).not.toContain("*");
    expect(result.destinations).toBeUndefined();
  });

  it("global が無ければ null", () => {
    expect(judgeGlobal({ "jp.m.target": profiles["jp.m.target"] }, "m.target", R)).toBeNull();
  });

  it("sources に起点リージョンが無ければ null", () => {
    expect(judgeGlobal(profiles, "m.target", "eu-west-1")).toBeNull();
  });
});

// AC-004 (v4): 推論先を地名の並びにする。起点 → 同じ国 → それ以外 (表示名の昇順)。
describe("AC-004 geoPlaces (推論先の地名と並び)", () => {
  const APAC = [
    "ap-southeast-1", // シンガポール (sg)
    "ap-northeast-3", // 大阪 (jp)
    "ap-south-1", // ムンバイ (in)
    "ap-northeast-1", // 東京 (jp) = 起点
    "ap-southeast-2", // シドニー (au)
    "ap-northeast-2", // ソウル (kr)
  ];

  it("起点リージョンが先頭、次に同じ国、残りは表示名の昇順", () => {
    const places = geoPlaces(APAC, { region: TOKYO, regionNotes, lang: "ja" });
    expect(places.map((place) => place.name)).toEqual([
      "東京",
      "大阪",
      "シドニー",
      "シンガポール",
      "ソウル",
      "ムンバイ",
    ]);
    expect(places[0].isSource).toBe(true);
    expect(places.filter((place) => place.isSource)).toHaveLength(1);
  });

  it("起点リージョンの国の外だけが outside になる", () => {
    const places = geoPlaces(APAC, { region: TOKYO, regionNotes, lang: "ja" });
    const outside = places.filter((place) => place.outside).map((place) => place.code);
    expect(outside).toEqual(["ap-southeast-2", "ap-southeast-1", "ap-northeast-2", "ap-south-1"]);
    expect(outsideCount(places)).toBe(4);
    // 同じ国 (jp) の推論先は印を付けない
    expect(places.find((place) => place.code === "ap-northeast-3").outside).toBe(false);
  });

  it("国外が 1 件も無ければ件数は 0", () => {
    const places = geoPlaces(["ap-northeast-1", "ap-northeast-3"], {
      region: TOKYO,
      regionNotes,
      lang: "ja",
    });
    expect(outsideCount(places)).toBe(0);
    expect(places.map((place) => place.name)).toEqual(["東京", "大阪"]);
  });

  it("言語を変えると表示名と並びがその言語のものになる", () => {
    const places = geoPlaces(APAC, { region: TOKYO, regionNotes, lang: "en" });
    expect(places.map((place) => place.name)).toEqual([
      "Asia Pacific (Tokyo)",
      "Asia Pacific (Osaka)",
      "Asia Pacific (Mumbai)",
      "Asia Pacific (Seoul)",
      "Asia Pacific (Singapore)",
      "Asia Pacific (Sydney)",
    ]);
    expect(outsideCount(places)).toBe(4);
  });

  it("起点の国が分からないときは誰も outside にしない", () => {
    const places = geoPlaces(["ap-northeast-1"], {
      region: "xx-unknown-1",
      regionNotes,
      lang: "ja",
    });
    expect(outsideCount(places)).toBe(0);
  });

  it("region-notes.json に無いリージョンはコードをそのまま表示名にする", () => {
    const places = geoPlaces(["zz-nowhere-1"], { region: TOKYO, regionNotes, lang: "ja" });
    expect(places[0].name).toBe("zz-nowhere-1");
  });

  it("入力の配列を破壊しない", () => {
    const input = ["ap-southeast-1", "ap-northeast-1"];
    geoPlaces(input, { region: TOKYO, regionNotes, lang: "ja" });
    expect(input).toEqual(["ap-southeast-1", "ap-northeast-1"]);
  });
});

// PRICE-001: 一覧の価格欄に出す比較価格。値は合成した入力だけを使う。
describe("comparisonPrices (一覧の比較価格)", () => {
  const M = "m.target";
  const pricesOf = (byRegion) => ({ byModel: { [M]: byRegion } });

  it("Global が使えて Global の単価があれば、Global の 1 組だけを返す", () => {
    const prices = pricesOf({
      [R]: { global: { input: 3, output: 15 }, standard: { input: 3.3, output: 16.5 } },
    });
    expect(comparisonPrices(prices, M, R)).toEqual([
      { input: 3, output: 15, kind: "global", region: R, reference: false },
    ]);
  });

  it("globalAvailable=false なら Global の単価を無視して標準を返す", () => {
    const prices = pricesOf({
      [R]: { global: { input: 0.001, output: 0.002 }, standard: { input: 0.072, output: 0.288 } },
    });
    expect(comparisonPrices(prices, M, R, false)).toEqual([
      { input: 0.072, output: 0.288, kind: "standard", region: R, reference: false },
    ]);
  });

  it("Global の単価しか無ければ Global を返し、globalAvailable=false なら何も返さない", () => {
    const prices = pricesOf({ [R]: { global: { input: 3, output: 15 } } });
    expect(comparisonPrices(prices, M, R)).toEqual([
      { input: 3, output: 15, kind: "global", region: R, reference: false },
    ]);
    expect(comparisonPrices(prices, M, R, false)).toEqual([]);
  });

  it("起点に単価が無ければ、他のリージョンを昇順で探して参考 (reference: true) として返す", () => {
    const prices = pricesOf({
      "us-west-2": { standard: { input: 9, output: 9 } },
      "us-east-1": { standard: { input: 2, output: 10 } },
    });
    expect(comparisonPrices(prices, M, R)).toEqual([
      { input: 2, output: 10, kind: "standard", region: "us-east-1", reference: true },
    ]);
  });

  it("起点の項目があっても単価が空なら、次のリージョンへ進む", () => {
    const prices = pricesOf({
      [R]: { standard: { input: null, output: null } },
      "eu-west-1": { standard: { input: 1, output: 2 } },
    });
    const [first] = comparisonPrices(prices, M, R);
    expect(first).toMatchObject({ region: "eu-west-1", reference: true });
  });

  it("Marketplace の出典 (source) を引き継ぐ。Price List の単価には付けない", () => {
    const source = { type: "marketplace", offerId: "offer-test" };
    const marketplace = pricesOf({
      [R]: { standard: { input: 2.2, output: 13.2 }, global: { input: 2, output: 12 }, source },
    });
    expect(comparisonPrices(marketplace, M, R)).toEqual([
      { input: 2, output: 12, kind: "global", region: R, reference: false, source },
    ]);
    const priceList = pricesOf({ [R]: { standard: { input: 1, output: 2 } } });
    expect(comparisonPrices(priceList, M, R)[0].source).toBeUndefined();
  });

  it("単価が 1 件も無ければ空配列", () => {
    expect(comparisonPrices({ byModel: {} }, M, R)).toEqual([]);
    expect(comparisonPrices(undefined, M, R)).toEqual([]);
  });
});

describe("formatPrice", () => {
  it("$1 以上は小数 2 桁、$1 未満は有効数字 3 桁", () => {
    expect(formatPrice(3.3)).toBe("3.30");
    expect(formatPrice(16.5)).toBe("16.50");
    expect(formatPrice(5)).toBe("5.00");
    expect(formatPrice(0.288)).toBe("0.288");
    expect(formatPrice(0.072)).toBe("0.072");
    expect(formatPrice(0.018)).toBe("0.018");
    expect(formatPrice(0.0001234)).toBe("0.000123");
    expect(formatPrice(0)).toBe("0");
    expect(formatPrice(null)).toBeNull();
    expect(formatPrice(undefined)).toBeNull();
  });

  it("有効数字 3 桁に丸めて $1 に届く値は小数 2 桁にする", () => {
    expect(formatPrice(0.9995)).toBe("1.00");
    expect(formatPrice(0.99949)).toBe("0.999");
  });

  it("小さな値も指数表記にせず小数で書く", () => {
    expect(formatPrice(1e-7)).toBe("0.0000001");
    expect(formatPrice(1.234e-9)).toBe("0.00000000123");
    expect(formatPrice(0.00999999)).toBe("0.01");
  });
});

describe("fetch-log の読み取り", () => {
  const { fetchLog } = buildSnapshot();

  it("denied のリージョンは status と cause を返す (エラー原文は持たない)", () => {
    const status = regionStatus(fetchLog, DENIED_REGION);
    expect(status.status).toBe("denied");
    expect(status.cause).toBe("scp-deny");
    expect(status.reason).toBeUndefined();
  });

  it("ok のリージョンは件数を返す", () => {
    expect(regionStatus(fetchLog, TOKYO)).toMatchObject({ status: "ok", models: 5, profiles: 4 });
  });

  it("記録が無いリージョンは unknown", () => {
    expect(regionStatus(fetchLog, "sa-east-1").status).toBe("unknown");
  });

  it("取得済みとみなすのは status が ok のときだけ", () => {
    expect(isFetchedStatus("ok")).toBe(true);
    for (const status of ["denied", "partial", "unknown", null, undefined]) {
      expect(isFetchedStatus(status), String(status)).toBe(false);
    }
  });

  it("未取得のリージョン一覧は選べるリージョン全件のうち ok 以外を昇順で返す", () => {
    const all = withAllFetched(fetchLog);
    expect(unfetchedRegions(all, regionNotes)).toEqual([]);
    const log = withRegionEntry(
      withRegionEntry(withRegionEntry(all, DENIED_REGION, { status: "denied", cause: "scp-deny" }), TOKYO, {
        status: "partial",
        cause: "timeout",
      }),
      EMPTY_REGION,
      null,
    );
    expect(unfetchedRegions(log, regionNotes)).toEqual([TOKYO, EMPTY_REGION, DENIED_REGION].sort());
  });
});

describe("リージョンの列挙とエンドポイント", () => {
  it("region-notes.json のキー全件 (_source を除く) が選択肢", () => {
    const regions = selectableRegions(regionNotes);
    expect(regions).not.toContain("_source");
    expect(regions).toContain(TOKYO);
    expect(regions).toHaveLength(Object.keys(regionNotes).length - 1);
  });

  it("エンドポイントは region-notes.json の値", () => {
    expect(endpointOf(regionNotes, TOKYO)).toBe("bedrock-runtime.ap-northeast-1.amazonaws.com");
  });
});

describe("buildViewModel", () => {
  const { models, profiles, fetchLog } = buildSnapshot();
  const base = { models, profiles, fetchLog, regionNotes };

  // 並びは表が orderRows で決める (TABLE-001 AC-014) ので、ここでは集合だけを見る。
  it("東京では 5 行を返す", () => {
    const view = buildViewModel({ ...base, region: TOKYO });
    expect(view.rows.map((row) => row.modelId).sort()).toEqual([
      "amazon.nova-lite-v1:0",
      "amazon.titan-embed-text-v1:2:8k",
      "anthropic.claude-sonnet-4-5-20250929-v1:0",
      "cohere.embed-v4:0",
      "nvidia.nemotron-nano-12b-v2",
    ]);
  });

  it("各行は起点リージョンを持つ (Geo セルが国外判定に使う)", () => {
    const view = buildViewModel({ ...base, region: TOKYO });
    expect(view.rows.every((row) => row.sourceRegion === TOKYO)).toBe(true);
  });

  it("各行が In-Region / Geo / Global の判定を持つ", () => {
    const view = buildViewModel({ ...base, region: TOKYO });
    const byId = Object.fromEntries(view.rows.map((row) => [row.modelId, row]));

    expect(byId["nvidia.nemotron-nano-12b-v2"].inRegion).toBe(true);
    expect(byId["anthropic.claude-sonnet-4-5-20250929-v1:0"].inRegion).toBe(false);
    expect(byId["amazon.nova-lite-v1:0"].geo.map((e) => e.profileId)).toEqual([
      "apac.amazon.nova-lite-v1:0",
    ]);
    expect(byId["anthropic.claude-sonnet-4-5-20250929-v1:0"].global.profileId).toBe(
      "global.anthropic.claude-sonnet-4-5-20250929-v1:0",
    );
    expect(byId["nvidia.nemotron-nano-12b-v2"].global).toBeNull();
  });

  // AC-009: denied は 0 行 + 分類 (cause)。エラー原文は持たない (D-008)。
  it("denied のリージョンは 0 行で cause を持ち、エラー原文は持たない", () => {
    const view = buildViewModel({ ...base, region: DENIED_REGION });
    expect(view.status).toBe("denied");
    expect(view.rows).toEqual([]);
    expect(view.cause).toBe("scp-deny");
    expect(JSON.stringify(view)).not.toContain("AccessDenied");
  });

  // AC-009: partial (モデルかプロファイルの片方だけ取れた) も未取得。取れた分の行は出さない。
  it("partial のリージョンは models.json に行があっても 0 行で、未取得の一覧に入る", () => {
    const log = withRegionEntry(fetchLog, TOKYO, { status: "partial", cause: "timeout", models: 5, profiles: 0 });
    const view = buildViewModel({ ...base, fetchLog: log, region: TOKYO });
    expect(view.status).toBe("partial");
    expect(isFetchedStatus(view.status)).toBe(false);
    expect(view.rows).toEqual([]);
    expect(view.unfetchedRegions).toContain(TOKYO);
  });

  // AC-009: fetch-log に記録が無いリージョンも未取得。
  it("fetch-log に記録が無いリージョンは 0 行で、未取得の一覧に入る", () => {
    const log = withRegionEntry(fetchLog, TOKYO, null);
    const view = buildViewModel({ ...base, fetchLog: log, region: TOKYO });
    expect(view.status).toBe("unknown");
    expect(isFetchedStatus(view.status)).toBe(false);
    expect(view.rows).toEqual([]);
    expect(view.unfetchedRegions).toContain(TOKYO);
  });

  // AC-010: ok かつ 0 件は「提供なし」。cause は無い。
  it("ok かつモデル 0 件のリージョンは 0 行だが status は ok", () => {
    const view = buildViewModel({ ...base, region: EMPTY_REGION });
    expect(view.status).toBe("ok");
    expect(view.rows).toEqual([]);
    expect(view.cause).toBeNull();
  });

  it("脚注に使う情報を持つ", () => {
    const view = buildViewModel({ ...base, region: TOKYO });
    expect(view.generatedAt).toBe("2026-09-14T08:10:00Z");
    expect(view.accountKind).toBe("sandbox");
    // 素の fixture は 4 リージョンしか記録を持たないので、記録の無いリージョンも未取得に入る。
    expect(view.unfetchedRegions).toContain(DENIED_REGION);
    expect(view.unfetchedRegions).not.toContain(TOKYO);
    expect(view.unfetchedRegions).toEqual(
      Object.keys(regionNotes)
        .filter((code) => code !== "_source" && fetchLog.regions[code]?.status !== "ok")
        .sort(),
    );
  });

  it("overrides.json の備考を行に載せる", () => {
    const overrides = buildOverrides("cohere.embed-v4:0", "global.cohere.embed-v4:0");
    const view = buildViewModel({ ...base, region: TOKYO, overrides });
    const row = view.rows.find((r) => r.modelId === "cohere.embed-v4:0");
    expect(row.notes.map((entry) => entry.id)).toEqual([
      "cohere.embed-v4:0",
      "global.cohere.embed-v4:0",
    ]);
    expect(row.notes[0].note.ja).toBe("モデルの備考");
  });

  it("_comment は備考として扱わない", () => {
    const view = buildViewModel({
      ...base,
      region: TOKYO,
      overrides: { _comment: "説明" },
    });
    expect(view.rows.every((row) => row.notes.length === 0)).toBe(true);
  });
});
