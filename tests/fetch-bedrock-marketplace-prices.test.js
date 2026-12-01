// @vitest-environment node
// D-018: Marketplace の offer を取る CLI の引数と、aws の呼び方。
// 安全弁 (PRICE-001 AC-014) は偽の runner と一時ディレクトリで確かめ、data/ には触らない。
import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseMarketplaceArgs, rawName, runMarketplace, USAGE } from "../scripts/fetch-bedrock-marketplace-prices.mjs";
import { listAgreementOffers } from "../scripts/lib/aws-cli.mjs";
import { checkMarketplaceGuard } from "../scripts/lib/marketplace-prices.mjs";

describe("parseMarketplaceArgs", () => {
  it("--profile が必須。--region の既定は us-east-1、--date の既定は呼び出し側の今日", () => {
    expect(parseMarketplaceArgs(["--profile", "p"], { today: "2026-10-08" })).toEqual({ profile: "p", region: "us-east-1", date: "2026-10-08", fromRaw: null, dryRun: false });
    expect(() => parseMarketplaceArgs([], { today: "2026-10-08" })).toThrow(/--profile/);
  });

  it("--from-raw では --profile は要らず、日付はその日になる", () => {
    expect(parseMarketplaceArgs(["--from-raw", "2026-10-08"])).toMatchObject({ profile: null, date: "2026-10-08", fromRaw: "2026-10-08" });
  });

  it("日付の形と不明な引数を弾く", () => {
    expect(() => parseMarketplaceArgs(["--from-raw", "20261008"])).toThrow(/YYYY-MM-DD/);
    expect(() => parseMarketplaceArgs(["--profile", "p", "--x"])).toThrow(/不明な引数/);
  });

  it("--dry-run はフラグ。--from-raw と --date の同時指定は弾く", () => {
    expect(parseMarketplaceArgs(["--profile", "p", "--dry-run"]).dryRun).toBe(true);
    expect(parseMarketplaceArgs(["--from-raw", "2026-10-08", "--dry-run"]).dryRun).toBe(true);
    expect(() => parseMarketplaceArgs(["--from-raw", "2026-10-08", "--date", "2026-10-09"])).toThrow("--from-raw と --date は同時に指定できません");
    expect(USAGE).toContain("--dry-run");
  });

  it("生データのファイル名", () => {
    expect(rawName("stability.stable-image-inpaint-v1:0")).toBe("marketplace-stability.stable-image-inpaint-v1:0.json");
  });
});

describe("listAgreementOffers", () => {
  it("引数は配列で渡し、成功なら JSON を返す", () => {
    const calls = [];
    const runner = (args) => (calls.push(args), { status: 0, stdout: '{"offers":[]}', stderr: "" });
    expect(listAgreementOffers(runner, { profile: "p", region: "us-east-1", modelId: "openai.gpt-6-luna" })).toMatchObject({ ok: true, json: { offers: [] } });
    expect(calls[0]).toEqual(["bedrock", "list-foundation-model-agreement-offers", "--model-id", "openai.gpt-6-luna", "--profile", "p", "--region", "us-east-1", "--output", "json"]);
  });

  it("Marketplace 経由でないモデルは notSupported (取得失敗とは分ける)", () => {
    const runner = () => ({ status: 254, stdout: "", stderr: "An error occurred (ValidationException) when calling the ListFoundationModelAgreementOffers operation: Agreement not supported for this model" });
    expect(listAgreementOffers(runner, { profile: "p", region: "us-east-1", modelId: "xai.grok-4.7" })).toMatchObject({ ok: false, notSupported: true });
    const expired = () => ({ status: 255, stdout: "", stderr: "Token has expired" });
    expect(listAgreementOffers(expired, { profile: "p", region: "us-east-1", modelId: "x" })).toMatchObject({ ok: false, notSupported: false });
  });
});

describe("PRICE-001 AC-014 安全弁 (checkMarketplaceGuard)", () => {
  const withModels = (count) => ({ byModel: Object.fromEntries(Array.from({ length: count }, (_, i) => [`m${i}`, {}])) });

  it("想定外の失敗が 1 件でもあれば止める", () => {
    expect(checkMarketplaceGuard({ previous: null, byModel: withModels(3).byModel, failed: ["m9"] })).toMatch(/想定外の失敗が 1 件/);
    expect(checkMarketplaceGuard({ previous: null, byModel: withModels(3).byModel, failed: [] })).toBeNull();
  });

  it("byModel が前回の半分未満なら止め、半分以上なら通す。前回が無ければ比べない", () => {
    expect(checkMarketplaceGuard({ previous: withModels(20), byModel: withModels(9).byModel })).toMatch(/20 から 9/);
    expect(checkMarketplaceGuard({ previous: withModels(20), byModel: withModels(10).byModel })).toBeNull();
    expect(checkMarketplaceGuard({ previous: null, byModel: {} })).toBeNull();
  });
});

// --- runMarketplace (偽の runner と一時ディレクトリ) ----------------------------

const NOT_SUPPORTED = "An error occurred (ValidationException) when calling the ListFoundationModelAgreementOffers operation: Agreement not supported for this model";
const NOT_IN_REGION = "An error occurred (ValidationException) when calling the ListFoundationModelAgreementOffers operation: The provided model identifier is invalid.";
const EXPIRED = "Error when retrieving token from sso: Token has expired and refresh failed";
const offerJson = (offerId) =>
  JSON.stringify({
    offers: [{ offerId, termDetails: { usageBasedPricingTerm: { rateCard: [{ dimension: "input_tokens_standard", price: "1", unit: "Units" }, { dimension: "output_tokens_standard", price: "2", unit: "Units" }] } } }],
  });

// モデル ID ごとに応答を決める偽の runner。plan[modelId] が "offer" / "unsupported" / "not-in-region" / "expired"。
const planRunner = (plan) => (args) => {
  const modelId = args[args.indexOf("--model-id") + 1];
  const kind = plan[modelId] ?? "unsupported";
  if (kind === "offer") return { status: 0, stdout: offerJson(`offer-${modelId}`), stderr: "" };
  if (kind === "expired") return { status: 255, stdout: "", stderr: EXPIRED };
  if (kind === "not-in-region") return { status: 254, stdout: "", stderr: NOT_IN_REGION };
  return { status: 254, stdout: "", stderr: NOT_SUPPORTED };
};

const MODELS = { "a.one": { name: "One" }, "b.two": { name: "Two" }, "c.three": { name: "Three" }, "d.four": { name: "Four" } };

const setup = () => {
  const root = mkdtempSync(join(tmpdir(), "bedrock-marketplace-"));
  const dataDir = join(root, "data");
  const rawRoot = join(dataDir, "raw");
  mkdirSync(rawRoot, { recursive: true });
  writeFileSync(join(dataDir, "models.json"), JSON.stringify(MODELS));
  return { dataDir, rawRoot, outputPath: join(dataDir, "marketplace-prices.json") };
};

const run = (dirs, runner, extra = {}) =>
  runMarketplace({ runner, profile: "p", region: "us-east-1", date: "2026-10-08", generatedAt: "2026-10-08T00:00:00Z", ...dirs, ...extra });

describe("runMarketplace の安全弁と --dry-run (PRICE-001 AC-014)", () => {
  it("「Agreement not supported」だけなら失敗に数えず書き出す", () => {
    const dirs = setup();
    const result = run(dirs, planRunner({ "a.one": "offer", "b.two": "offer" }));
    expect(result.guard).toBeNull();
    expect(result.failed).toEqual([]);
    expect(Object.keys(JSON.parse(readFileSync(dirs.outputPath, "utf8")).byModel)).toEqual(["a.one", "b.two"]);
  });

  it("問い合わせ先のリージョンに無いモデルは失敗に数えず、.err も残さずに書き出す", () => {
    const dirs = setup();
    const lines = [];
    const result = run(dirs, planRunner({ "a.one": "offer", "b.two": "not-in-region" }), { log: (text) => lines.push(text) });
    expect(result.guard).toBeNull();
    expect(result.failed).toEqual([]);
    expect(Object.keys(JSON.parse(readFileSync(dirs.outputPath, "utf8")).byModel)).toEqual(["a.one"]);
    expect(existsSync(join(dirs.rawRoot, "2026-10-08", "marketplace", "marketplace-b.two.err"))).toBe(false);
    expect(lines.join("")).toContain("not in us-east-1: 1");
    // 読み直しでも失敗に数えない
    expect(run(dirs, () => { throw new Error("aws を呼ばない"); }, { fromRaw: "2026-10-08" }).guard).toBeNull();
  });

  it("認証切れが 1 件でもあれば既存の marketplace-prices.json を 1 バイトも変えず、原文は .err にだけ残す", () => {
    const dirs = setup();
    run(dirs, planRunner({ "a.one": "offer", "b.two": "offer" }));
    const before = readFileSync(dirs.outputPath, "utf8");

    const lines = [];
    const result = run(dirs, planRunner({ "a.one": "offer", "b.two": "expired" }), { date: "2026-10-09", generatedAt: "2026-10-09T00:00:00Z", log: (text) => lines.push(text) });
    expect(result.guard).toMatch(/想定外の失敗が 1 件/);
    expect(result.failed).toEqual(["b.two"]);
    expect(readFileSync(dirs.outputPath, "utf8")).toBe(before);
    // 原文は生データの .err にだけ。理由にもログにも生成物にも入れない (D-008)
    expect(readFileSync(join(dirs.rawRoot, "2026-10-09", "marketplace", "marketplace-b.two.err"), "utf8")).toBe(EXPIRED);
    expect(result.guard).not.toContain("Token has expired");
    expect(lines.join("")).not.toContain("Token has expired");
    expect(before).not.toContain("Token has expired");
  });

  it("全モデルが認証切れなら、初回でも書かない", () => {
    const dirs = setup();
    const result = run(dirs, planRunner({ "a.one": "expired", "b.two": "expired", "c.three": "expired", "d.four": "expired" }));
    expect(result.failed).toHaveLength(4);
    expect(result.guard).not.toBeNull();
    expect(existsSync(dirs.outputPath)).toBe(false);
  });

  it("byModel が前回の半分未満なら書かない", () => {
    const dirs = setup();
    run(dirs, planRunner({ "a.one": "offer", "b.two": "offer", "c.three": "offer" }));
    const before = readFileSync(dirs.outputPath, "utf8");
    const result = run(dirs, planRunner({ "a.one": "offer" }), { date: "2026-10-09" });
    expect(result.guard).toMatch(/3 から 1/);
    expect(readFileSync(dirs.outputPath, "utf8")).toBe(before);
  });

  it("--dry-run は生データだけ保存して marketplace-prices.json を書かない", () => {
    const dirs = setup();
    const result = run(dirs, planRunner({ "a.one": "offer" }), { dryRun: true });
    expect(result.guard).toBeNull();
    expect(existsSync(dirs.outputPath)).toBe(false);
    expect(readdirSync(join(dirs.rawRoot, "2026-10-08", "marketplace"))).toEqual([rawName("a.one")]);
  });

  it("--from-raw でも、取得時の .err が残る生データからは書かない", () => {
    const dirs = setup();
    run(dirs, planRunner({ "a.one": "offer", "b.two": "expired" }));
    expect(existsSync(dirs.outputPath)).toBe(false);
    const result = run(dirs, null, { fromRaw: "2026-10-08" });
    expect(result.failed).toEqual(["b.two"]);
    expect(result.guard).not.toBeNull();
    expect(existsSync(dirs.outputPath)).toBe(false);
  });

  it("同じ日付で取り直すと前回の .err を消すので、成功した取り直しは --from-raw でも通る", () => {
    const dirs = setup();
    run(dirs, planRunner({ "a.one": "offer", "b.two": "expired" }));
    run(dirs, planRunner({ "a.one": "offer", "b.two": "offer" }));
    const result = run(dirs, null, { fromRaw: "2026-10-08", generatedAt: "2099-01-01T00:00:00Z" });
    expect(result.guard).toBeNull();
    // --from-raw は取得日時を引き継ぐ
    expect(JSON.parse(readFileSync(dirs.outputPath, "utf8")).fetchedAt).toBe("2026-10-08T00:00:00Z");
  });

  it("成功の後に同じ日付で失敗したら、前回の .json を消すので --from-raw も古い単価で書かない", () => {
    const dirs = setup();
    run(dirs, planRunner({ "a.one": "offer", "b.two": "offer" }));
    run(dirs, planRunner({ "a.one": "offer", "b.two": "expired" }));
    const result = run(dirs, null, { fromRaw: "2026-10-08" });
    expect(result.failed).toEqual(["b.two"]);
    expect(result.guard).not.toBeNull();
  });
});
