// @vitest-environment node
// fixture や package.json をファイルパスで読むので node 環境で走らせる
// (jsdom 環境だと import.meta.url が file: スキームにならない)。
import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs, regionsFromNotes, USAGE } from "../scripts/lib/cli-args.mjs";
import { CONNECT_TIMEOUT_SECONDS, defaultRunner, listFoundationModels, listInferenceProfiles } from "../scripts/lib/aws-cli.mjs";
import { AccountKindMismatchError, collectFromRaw, runFromRaw, runSnapshot, summarize, serialize } from "../scripts/lib/snapshot.mjs";

const fixture = (name) => new URL(`./fixtures/bedrock/${name}`, import.meta.url);
const FM_TOKYO_RAW = readFileSync(fixture("fm-ap-northeast-1.json"), "utf8");
const IP_TOKYO_RAW = readFileSync(fixture("ip-ap-northeast-1.json"), "utf8");
const FM_DENY = readFileSync(fixture("fm-us-east-1.err"), "utf8");
const IP_DENY = readFileSync(fixture("ip-us-east-1.err"), "utf8");

const NOTES = JSON.parse(readFileSync(new URL("../data/region-notes.json", import.meta.url), "utf8"));

// aws CLI の代わりに使う偽の runner。呼ばれた引数配列を全部記録する。
function fakeRunner(handler) {
  const calls = [];
  const runner = (args) => {
    calls.push(args);
    return handler(args, calls.length);
  };
  runner.calls = calls;
  return runner;
}

const argValue = (args, flag) => args[args.indexOf(flag) + 1];

// 東京は成功、us-east-1 は SCP の明示 Deny で非ゼロ終了する runner。
const tokyoOkUsEastDenied = () =>
  fakeRunner((args) => {
    const region = argValue(args, "--region");
    const isFm = args[1] === "list-foundation-models";
    if (region === "us-east-1") return { status: 254, stdout: "", stderr: isFm ? FM_DENY : IP_DENY };
    return { status: 0, stdout: isFm ? FM_TOKYO_RAW : IP_TOKYO_RAW, stderr: "" };
  });

const makeDirs = () => {
  const root = mkdtempSync(join(tmpdir(), "bedrock-snapshot-"));
  const dataDir = join(root, "data");
  const rawRoot = join(dataDir, "raw");
  mkdirSync(rawRoot, { recursive: true });
  return { dataDir, rawRoot };
};

describe("CLI の引数解析", () => {
  it("--profile と --account-kind は必須", () => {
    expect(() => parseArgs([])).toThrow("--profile は必須です");
    expect(() => parseArgs(["--profile", "sandbox"])).toThrow("--account-kind は必須です");
    expect(() => parseArgs(["--profile"])).toThrow("--profile には値が必要です");
    expect(() => parseArgs(["--profile", "sandbox", "--account-kind", "sandbox", "--oops"])).toThrow("不明な引数");
    expect(USAGE).toContain("--account-kind");
  });

  it("--regions はカンマ区切り、--date は YYYY-MM-DD、--dry-run はフラグ", () => {
    const parsed = parseArgs(
      ["--profile", "sandbox", "--account-kind", "sandbox", "--regions", "ap-northeast-1, us-east-1", "--date", "2026-09-14", "--dry-run"],
      { defaultRegions: ["x"], today: "2026-01-01" },
    );
    expect(parsed).toEqual({
      profile: "sandbox",
      accountKind: "sandbox",
      regions: ["ap-northeast-1", "us-east-1"],
      date: "2026-09-14",
      dryRun: true,
      fromRaw: null,
      merge: true,
      dataDir: null,
    });
    // --data-dir は読み書きする data/ の差し替え (AC-018)
    expect(parseArgs(["--from-raw", "2026-09-14", "--account-kind", "k", "--data-dir", "/tmp/x"]).dataDir).toBe("/tmp/x");
    expect(() => parseArgs(["--from-raw", "2026-09-14", "--account-kind", "k", "--data-dir"])).toThrow("--data-dir には値が必要です");
    expect(() => parseArgs(["--profile", "p", "--account-kind", "k", "--date", "2026/09/14"])).toThrow("--date");
    expect(() => parseArgs(["--profile", "p", "--account-kind", "k", "--regions", " , "])).toThrow("--regions");
  });

  it("AC-008: --regions を省くと region-notes.json のキー全件、--date を省くと今日", () => {
    const defaultRegions = regionsFromNotes(NOTES);
    const parsed = parseArgs(["--profile", "sandbox", "--account-kind", "sandbox"], {
      defaultRegions,
      today: "2026-09-14",
    });
    expect(parsed.regions).toEqual(defaultRegions);
    expect(parsed.date).toBe("2026-09-14");
    // 全件のときは重ねずに書き直す (AC-016 のマージは --regions を渡したときだけ)
    expect(parsed.merge).toBe(false);
    // _source はメタ情報なのでリージョンとして扱わない
    expect(parsed.regions).not.toContain("_source");
    expect(parsed.regions).toContain("ap-northeast-1");
    expect(parsed.regions).toContain("us-east-1");
    expect(parsed.regions.length).toBe(Object.keys(NOTES).length - 1);
  });
});

describe("defaultRunner の接続タイムアウト (issue #41)", () => {
  it("aws の引数の末尾に --cli-connect-timeout を足し、渡された引数は変えない", () => {
    const calls = [];
    const spawn = (command, args) => {
      calls.push([command, args]);
      return { status: 0, stdout: "{}", stderr: "" };
    };
    const args = ["bedrock", "list-foundation-models", "--region", "me-central-1"];
    expect(defaultRunner(args, spawn)).toEqual({ status: 0, stdout: "{}", stderr: "" });
    expect(calls).toEqual([["aws", [...args, "--cli-connect-timeout", String(CONNECT_TIMEOUT_SECONDS)]]]);
    expect(args).toHaveLength(4);
    // 既定の 60 秒より短い
    expect(CONNECT_TIMEOUT_SECONDS).toBeLessThan(60);
  });
});

describe("AC-007 nextToken のページング", () => {
  it("nextToken が無くなるまで --next-token を付けて呼び、全ページを返す", () => {
    const pages = [
      JSON.stringify({ inferenceProfileSummaries: [{ inferenceProfileId: "a" }], nextToken: "t1" }),
      JSON.stringify({ inferenceProfileSummaries: [{ inferenceProfileId: "b" }], nextToken: "t2" }),
      JSON.stringify({ inferenceProfileSummaries: [{ inferenceProfileId: "c" }] }),
    ];
    const runner = fakeRunner((_args, call) => ({ status: 0, stdout: pages[call - 1], stderr: "" }));
    const result = listInferenceProfiles(runner, { profile: "sandbox", region: "ap-northeast-1" });

    expect(result.ok).toBe(true);
    expect(result.pages.length).toBe(3);
    expect(runner.calls.length).toBe(3);
    expect(runner.calls[0]).not.toContain("--next-token");
    expect(argValue(runner.calls[1], "--next-token")).toBe("t1");
    expect(argValue(runner.calls[2], "--next-token")).toBe("t2");
  });

  it("typeEquals は SYSTEM_DEFINED 固定で APPLICATION は取らない", () => {
    const runner = fakeRunner(() => ({ status: 0, stdout: "{}", stderr: "" }));
    listInferenceProfiles(runner, { profile: "sandbox", region: "ap-northeast-1" });
    expect(argValue(runner.calls[0], "--type-equals")).toBe("SYSTEM_DEFINED");
    expect(argValue(runner.calls[0], "--max-results")).toBe("1000");
    expect(runner.calls[0].join(" ")).not.toContain("APPLICATION");
  });

  it("nextToken が終わらなければ打ち切って失敗にする", () => {
    const runner = fakeRunner(() => ({
      status: 0,
      stdout: JSON.stringify({ inferenceProfileSummaries: [], nextToken: "loop" }),
      stderr: "",
    }));
    const result = listInferenceProfiles(runner, { profile: "sandbox", region: "ap-northeast-1", maxPages: 3 });
    expect(result.ok).toBe(false);
    expect(runner.calls.length).toBe(3);
  });

  it("aws を配列引数で起動し、シェル文字列を組み立てない", () => {
    const runner = fakeRunner(() => ({ status: 0, stdout: FM_TOKYO_RAW, stderr: "" }));
    listFoundationModels(runner, { profile: "sand box", region: "ap-northeast-1" });
    expect(runner.calls[0]).toEqual([
      "bedrock",
      "list-foundation-models",
      "--profile",
      "sand box",
      "--region",
      "ap-northeast-1",
      "--output",
      "json",
    ]);
  });

  it("壊れた JSON は失敗として扱う", () => {
    const runner = fakeRunner(() => ({ status: 0, stdout: "not json", stderr: "" }));
    expect(listFoundationModels(runner, { profile: "p", region: "r" }).ok).toBe(false);
  });
});

describe("AC-008 生データの保存と生成物", () => {
  it("data/raw/<日付>/ に生 JSON が、data/ に 3 つの生成物が書かれる", () => {
    const { dataDir, rawRoot } = makeDirs();
    const { fetchLog } = runSnapshot({
      runner: tokyoOkUsEastDenied(),
      profile: "sandbox",
      accountKind: "sandbox",
      regions: ["ap-northeast-1", "us-east-1"],
      date: "2026-09-14",
      dataDir,
      rawRoot,
      generatedAt: "2026-09-14T08:10:00Z",
    });

    const raw = join(rawRoot, "2026-09-14");
    expect(readFileSync(join(raw, "fm-ap-northeast-1.json"), "utf8")).toBe(FM_TOKYO_RAW);
    expect(readFileSync(join(raw, "ip-ap-northeast-1.json"), "utf8")).toBe(IP_TOKYO_RAW);
    // 失敗したリージョンは stderr を原文のまま .err に残す
    expect(readFileSync(join(raw, "fm-us-east-1.err"), "utf8")).toBe(FM_DENY);
    expect(readFileSync(join(raw, "ip-us-east-1.err"), "utf8")).toBe(IP_DENY);

    for (const name of ["models.json", "profiles.json", "fetch-log.json"]) {
      const text = readFileSync(join(dataDir, name), "utf8");
      expect(text.endsWith("\n")).toBe(true);
      expect(text).toContain('\n  "'); // 2 スペースインデント
      expect(() => JSON.parse(text)).not.toThrow();
    }
    expect(JSON.parse(readFileSync(join(dataDir, "fetch-log.json"), "utf8"))).toEqual(fetchLog);
    expect(summarize(fetchLog)).toEqual({ ok: 1, denied: 1 });
  });

  it("2 ページ目以降の生 JSON も別名で残す", () => {
    const { dataDir, rawRoot } = makeDirs();
    const runner = fakeRunner((args, call) => {
      if (args[1] === "list-foundation-models") return { status: 0, stdout: FM_TOKYO_RAW, stderr: "" };
      const first = !args.includes("--next-token");
      return {
        status: 0,
        stdout: JSON.stringify(
          first
            ? { inferenceProfileSummaries: [{ inferenceProfileId: "a" }], nextToken: "t1" }
            : { inferenceProfileSummaries: [{ inferenceProfileId: "b" }] },
        ),
        stderr: `${call}`,
      };
    });
    runSnapshot({
      runner,
      profile: "sandbox",
      accountKind: "sandbox",
      regions: ["ap-northeast-1"],
      date: "2026-09-14",
      dataDir,
      rawRoot,
      generatedAt: "2026-09-14T08:10:00Z",
    });
    const raw = join(rawRoot, "2026-09-14");
    expect(existsSync(join(raw, "ip-ap-northeast-1.json"))).toBe(true);
    expect(existsSync(join(raw, "ip-ap-northeast-1.2.json"))).toBe(true);
  });

  it("--dry-run では data/*.json を書かない", () => {
    const { dataDir, rawRoot } = makeDirs();
    runSnapshot({
      runner: tokyoOkUsEastDenied(),
      profile: "sandbox",
      accountKind: "sandbox",
      regions: ["ap-northeast-1"],
      date: "2026-09-14",
      dataDir,
      rawRoot,
      generatedAt: "2026-09-14T08:10:00Z",
      dryRun: true,
    });
    expect(existsSync(join(dataDir, "models.json"))).toBe(false);
    expect(existsSync(join(rawRoot, "2026-09-14", "fm-ap-northeast-1.json"))).toBe(true);
  });

  it("serialize はキー順を保ったまま 2 スペース + 末尾改行で出す", () => {
    expect(serialize({ b: 1, a: 2 })).toBe('{\n  "b": 1,\n  "a": 2\n}\n');
  });
});

describe("AC-010 失敗しても止まらない", () => {
  it("先頭のリージョンが denied でも後続を取得し、生成物から除外する", () => {
    const { dataDir, rawRoot } = makeDirs();
    const runner = tokyoOkUsEastDenied();
    const { models, profiles, fetchLog } = runSnapshot({
      runner,
      profile: "sandbox",
      accountKind: "sandbox",
      // denied を先に置いて、例外で残りが落ちないことを見る
      regions: ["us-east-1", "ap-northeast-1"],
      date: "2026-09-14",
      dataDir,
      rawRoot,
      generatedAt: "2026-09-14T08:10:00Z",
    });

    expect(fetchLog.regions["us-east-1"]).toEqual({ status: "denied", cause: "scp-deny" });
    expect(JSON.stringify(fetchLog)).not.toContain("service control policy");
    expect(fetchLog.regions["ap-northeast-1"]).toEqual({ status: "ok", models: 5, profiles: 4 });
    expect(JSON.stringify(models)).not.toContain("us-east-1");
    expect(JSON.stringify(profiles)).not.toContain("us-east-1");
    // 4 回 (2 リージョン × 2 API) 呼ばれている = 失敗で打ち切っていない
    expect(runner.calls.length).toBe(4);
  });

  it("1 行ログに region: status を出す", () => {
    const { dataDir, rawRoot } = makeDirs();
    const lines = [];
    runSnapshot({
      runner: tokyoOkUsEastDenied(),
      profile: "sandbox",
      accountKind: "sandbox",
      regions: ["ap-northeast-1", "us-east-1"],
      date: "2026-09-14",
      dataDir,
      rawRoot,
      generatedAt: "2026-09-14T08:10:00Z",
      log: (line) => lines.push(line),
    });
    expect(lines).toEqual(["ap-northeast-1: ok\n", "us-east-1: denied\n"]);
  });
});

// SSO のトークンが切れたときの aws CLI の振る舞い。全呼び出しが status 255 で落ちる。
const expiredRunner = () =>
  fakeRunner(() => ({ status: 255, stdout: "", stderr: "Error when retrieving token from sso: Token has expired and refresh failed\n" }));

const snapshotFiles = ["models.json", "profiles.json", "fetch-log.json"];
const readSnapshotFiles = (dataDir) => snapshotFiles.map((name) => readFileSync(join(dataDir, name), "utf8"));

describe("AC-015 安全弁", () => {
  const common = { profile: "sandbox", accountKind: "sandbox", date: "2026-09-14" };

  it("全リージョンが失敗したら (SSO のトークン切れ) 既存の生成物を 1 バイトも変えず、理由を返す", () => {
    const { dataDir, rawRoot } = makeDirs();
    runSnapshot({ ...common, runner: tokyoOkUsEastDenied(), regions: ["ap-northeast-1", "us-east-1"], dataDir, rawRoot, generatedAt: "2026-09-14T08:10:00Z" });
    const before = readSnapshotFiles(dataDir);

    const lines = [];
    const result = runSnapshot({
      ...common,
      runner: expiredRunner(),
      regions: ["ap-northeast-1", "us-east-1"],
      dataDir,
      rawRoot,
      generatedAt: "2026-09-15T00:00:00Z",
      log: (line) => lines.push(line),
    });

    expect(result.guard).toMatch(/status: "ok" のリージョンが 1 件もありません/);
    expect(readSnapshotFiles(dataDir)).toEqual(before);
    expect(lines.join("")).toContain("安全弁");
    // 理由にも生成物にも API のエラー原文を入れない (D-008)
    expect(result.guard).not.toContain("Token has expired");
  });

  it("生成物がまだ無い初回でも、全リージョンが失敗したら書かない", () => {
    const { dataDir, rawRoot } = makeDirs();
    const result = runSnapshot({ ...common, runner: expiredRunner(), regions: ["ap-northeast-1"], dataDir, rawRoot, generatedAt: "2026-09-15T00:00:00Z" });
    expect(result.guard).not.toBeNull();
    for (const name of snapshotFiles) expect(existsSync(join(dataDir, name))).toBe(false);
  });

  it("モデル数が前回の半分未満になったら書かない。半分ちょうどなら書く", () => {
    const { dataDir, rawRoot } = makeDirs();
    runSnapshot({ ...common, runner: tokyoOkUsEastDenied(), regions: ["ap-northeast-1"], dataDir, rawRoot, generatedAt: "2026-09-14T08:10:00Z" });
    const before = readSnapshotFiles(dataDir);
    // fixture は 5 モデル。2 モデルだけ返す runner (半分未満) と、前回を 4 モデルに差し替えての 2 モデル (半分ちょうど)
    const fm = JSON.parse(FM_TOKYO_RAW);
    const twoModels = JSON.stringify({ ...fm, modelSummaries: fm.modelSummaries.slice(0, 2) });
    const shrunk = () =>
      fakeRunner((args) => ({ status: 0, stdout: args[1] === "list-foundation-models" ? twoModels : IP_TOKYO_RAW, stderr: "" }));

    const tripped = runSnapshot({ ...common, runner: shrunk(), regions: ["ap-northeast-1"], dataDir, rawRoot, generatedAt: "2026-09-15T00:00:00Z" });
    expect(tripped.guard).toMatch(/5 から 2/);
    expect(readSnapshotFiles(dataDir)).toEqual(before);

    const previous = JSON.parse(before[0]);
    const fourModels = Object.fromEntries(Object.entries(previous).slice(0, 4));
    writeFileSync(join(dataDir, "models.json"), serialize(fourModels));
    const passed = runSnapshot({ ...common, runner: shrunk(), regions: ["ap-northeast-1"], dataDir, rawRoot, generatedAt: "2026-09-15T00:00:00Z" });
    expect(passed.guard).toBeNull();
    expect(Object.keys(JSON.parse(readFileSync(join(dataDir, "models.json"), "utf8")))).toHaveLength(2);
  });

  it("--from-raw でも安全弁が働く (全リージョン失敗の生データからは書き直さない)", () => {
    const { dataDir, rawRoot } = makeDirs();
    runSnapshot({ ...common, runner: tokyoOkUsEastDenied(), regions: ["ap-northeast-1"], dataDir, rawRoot, generatedAt: "2026-09-14T08:10:00Z" });
    const before = readSnapshotFiles(dataDir);
    // 別の日付に、全リージョン失敗の生データだけを作る (dry-run なので data/*.json には触らない)
    runSnapshot({ ...common, date: "2026-09-15", runner: expiredRunner(), regions: ["ap-northeast-1"], dataDir, rawRoot, generatedAt: "2026-09-15T00:00:00Z", dryRun: true });

    const result = runFromRaw({ accountKind: "sandbox", date: "2026-09-15", dataDir, rawRoot, generatedAt: "2026-09-15T00:00:00Z" });
    expect(result.guard).not.toBeNull();
    expect(readSnapshotFiles(dataDir)).toEqual(before);
  });

  it("--dry-run でも安全弁の判定は返す", () => {
    const { dataDir, rawRoot } = makeDirs();
    const result = runSnapshot({ ...common, runner: expiredRunner(), regions: ["ap-northeast-1"], dataDir, rawRoot, generatedAt: "2026-09-15T00:00:00Z", dryRun: true });
    expect(result.guard).not.toBeNull();
  });
});

// リージョンごとに応答を変えられる runner。plan[region] が null なら両 API とも SCP 拒否で失敗する。
const regionRunner = (plan) =>
  fakeRunner((args) => {
    const isFm = args[1] === "list-foundation-models";
    const entry = plan[argValue(args, "--region")];
    if (!entry) return { status: 254, stdout: "", stderr: isFm ? FM_DENY : IP_DENY };
    return { status: 0, stdout: isFm ? entry.fm : entry.ip, stderr: "" };
  });

const FM_TOKYO = JSON.parse(FM_TOKYO_RAW);
const IP_TOKYO = JSON.parse(IP_TOKYO_RAW);
const DROPPED_MODEL = FM_TOKYO.modelSummaries[0].modelId;
const DROPPED_PROFILE = IP_TOKYO.inferenceProfileSummaries[0].inferenceProfileId;
// fixture から 1 モデル・1 プロファイルを抜いた応答
const FM_WITHOUT = JSON.stringify({ ...FM_TOKYO, modelSummaries: FM_TOKYO.modelSummaries.slice(1) });
const IP_WITHOUT = JSON.stringify({
  ...IP_TOKYO,
  inferenceProfileSummaries: IP_TOKYO.inferenceProfileSummaries.filter((s) => s.inferenceProfileId !== DROPPED_PROFILE),
});
const FULL = { fm: FM_TOKYO_RAW, ip: IP_TOKYO_RAW };
const readData = (dataDir, name) => JSON.parse(readFileSync(join(dataDir, name), "utf8"));

describe("AC-016 --regions の部分取得は既存の生成物に重ねる", () => {
  const ALL = ["ap-northeast-1", "ap-northeast-3", "us-east-1"];
  const common = { profile: "sandbox", accountKind: "sandbox", date: "2026-09-14" };

  // 1 回目: 全件取得 (東京と大阪は成功、us-east-1 は denied)
  const seed = () => {
    const dirs = makeDirs();
    runSnapshot({
      ...common,
      ...dirs,
      runner: regionRunner({ "ap-northeast-1": FULL, "ap-northeast-3": FULL }),
      regions: ALL,
      generatedAt: "2026-09-14T08:10:00Z",
    });
    return dirs;
  };

  it("取得しなかったリージョンの denied の行・モデル・プロファイルを残し、generatedAt は前回の値を引き継ぐ", () => {
    const { dataDir, rawRoot } = seed();
    const before = { models: readData(dataDir, "models.json"), profiles: readData(dataDir, "profiles.json") };

    const result = runSnapshot({
      ...common,
      dataDir,
      rawRoot,
      date: "2026-09-15",
      runner: regionRunner({ "ap-northeast-1": FULL }),
      regions: ["ap-northeast-1"],
      generatedAt: "2026-09-15T00:00:00Z",
      merge: true,
    });

    expect(result.guard).toBeNull();
    const fetchLog = readData(dataDir, "fetch-log.json");
    expect(Object.keys(fetchLog.regions)).toEqual(ALL);
    expect(fetchLog.regions["us-east-1"]).toEqual({ status: "denied", cause: "scp-deny" });
    // 大阪のデータはまだ 2026-09-14 のものなので、取得日時は古い方のまま
    expect(fetchLog.generatedAt).toBe("2026-09-14T08:10:00Z");
    // 同じ応答で取り直したので models / profiles は変わらない
    expect(readData(dataDir, "models.json")).toEqual(before.models);
    expect(readData(dataDir, "profiles.json")).toEqual(before.profiles);
    // 要約に使う fetchedLog はこの回に取得したリージョンだけ
    expect(summarize(result.fetchedLog)).toEqual({ ok: 1 });
  });

  it("取り直したリージョンから消えたモデルはそのリージョンだけを失い、どこにも無くなれば行ごと消える", () => {
    const { dataDir, rawRoot } = seed();
    const partial = (region, generatedAt) =>
      runSnapshot({
        ...common,
        dataDir,
        rawRoot,
        date: "2026-09-15",
        runner: regionRunner({ [region]: { fm: FM_WITHOUT, ip: IP_WITHOUT } }),
        regions: [region],
        generatedAt,
        merge: true,
      });

    partial("ap-northeast-1", "2026-09-15T00:00:00Z");
    expect(Object.keys(readData(dataDir, "models.json")[DROPPED_MODEL].availability)).toEqual(["ap-northeast-3"]);
    expect(Object.keys(readData(dataDir, "profiles.json")[DROPPED_PROFILE].sources)).toEqual(["ap-northeast-3"]);

    partial("ap-northeast-3", "2026-09-15T01:00:00Z");
    expect(readData(dataDir, "models.json")[DROPPED_MODEL]).toBeUndefined();
    expect(readData(dataDir, "profiles.json")[DROPPED_PROFILE]).toBeUndefined();
    // 他のモデルは両リージョンに残る
    const rest = readData(dataDir, "models.json")[FM_TOKYO.modelSummaries[1].modelId];
    expect(Object.keys(rest.availability)).toEqual(["ap-northeast-1", "ap-northeast-3"]);
    // us-east-1 は取っていないので、取得日時は 1 回目のまま
    expect(readData(dataDir, "fetch-log.json").generatedAt).toBe("2026-09-14T08:10:00Z");
  });

  it("取り直したリージョンが denied になったら、そのリージョンを models / profiles から外す", () => {
    const { dataDir, rawRoot } = seed();
    runSnapshot({
      ...common,
      dataDir,
      rawRoot,
      date: "2026-09-15",
      runner: regionRunner({ "ap-northeast-3": FULL }),
      regions: ["ap-northeast-1", "ap-northeast-3"],
      generatedAt: "2026-09-15T00:00:00Z",
      merge: true,
    });
    expect(readData(dataDir, "fetch-log.json").regions["ap-northeast-1"]).toEqual({ status: "denied", cause: "scp-deny" });
    expect(JSON.stringify(readData(dataDir, "models.json"))).not.toContain("ap-northeast-1");
    // destination には ap-northeast-1 が現れうるので、起点 (sources のキー) だけを見る
    for (const profile of Object.values(readData(dataDir, "profiles.json"))) {
      expect(Object.keys(profile.sources)).not.toContain("ap-northeast-1");
    }
  });

  it("生成物にある全リージョンを取り直したときだけ generatedAt をこの回の値にする", () => {
    const { dataDir, rawRoot } = seed();
    runSnapshot({
      ...common,
      dataDir,
      rawRoot,
      date: "2026-09-15",
      runner: regionRunner({ "ap-northeast-1": FULL, "ap-northeast-3": FULL }),
      regions: ALL,
      generatedAt: "2026-09-15T00:00:00Z",
      merge: true,
    });
    expect(readData(dataDir, "fetch-log.json").generatedAt).toBe("2026-09-15T00:00:00Z");
  });

  it("安全弁のモデル数はマージ後の全体どうしで比べる (モデルの少ないリージョン 1 つの取り直しでは止めない)", () => {
    const { dataDir, rawRoot } = seed();
    const fm = JSON.stringify({ ...FM_TOKYO, modelSummaries: FM_TOKYO.modelSummaries.slice(0, 1) });
    const result = runSnapshot({
      ...common,
      dataDir,
      rawRoot,
      date: "2026-09-15",
      runner: regionRunner({ "ap-northeast-1": { fm, ip: IP_TOKYO_RAW } }),
      regions: ["ap-northeast-1"],
      generatedAt: "2026-09-15T00:00:00Z",
      merge: true,
    });
    // この回の取得は 1 モデルでも、大阪に残る分と合わせて 5 モデルのまま
    expect(result.guard).toBeNull();
    expect(Object.keys(readData(dataDir, "models.json"))).toHaveLength(FM_TOKYO.modelSummaries.length);
  });

  it("部分取得が全滅したら (SSO のトークン切れ) 既存の生成物を変えない", () => {
    const { dataDir, rawRoot } = seed();
    const before = readSnapshotFiles(dataDir);
    const result = runSnapshot({
      ...common,
      dataDir,
      rawRoot,
      date: "2026-09-15",
      runner: expiredRunner(),
      regions: ["ap-northeast-1"],
      generatedAt: "2026-09-15T00:00:00Z",
      merge: true,
    });
    expect(result.guard).not.toBeNull();
    expect(readSnapshotFiles(dataDir)).toEqual(before);
  });

  it("merge を渡さない全件取得は、生成物を取得結果だけで書き直す (従来どおり)", () => {
    const { dataDir, rawRoot } = seed();
    runSnapshot({
      ...common,
      dataDir,
      rawRoot,
      date: "2026-09-15",
      runner: regionRunner({ "ap-northeast-1": FULL }),
      regions: ["ap-northeast-1"],
      generatedAt: "2026-09-15T00:00:00Z",
    });
    expect(Object.keys(readData(dataDir, "fetch-log.json").regions)).toEqual(["ap-northeast-1"]);
  });
});

describe("AC-017 部分取得で種別が食い違ったら取得しない", () => {
  const common = { profile: "sandbox", date: "2026-09-14" };
  const seed = () => {
    const dirs = makeDirs();
    runSnapshot({
      ...common,
      ...dirs,
      accountKind: "sandbox",
      runner: regionRunner({ "ap-northeast-1": FULL }),
      regions: ["ap-northeast-1", "us-east-1"],
      generatedAt: "2026-09-14T08:10:00Z",
    });
    return dirs;
  };

  it("違う --account-kind の部分取得は aws を呼ばずに AccountKindMismatchError を投げ、生成物も生データも変えない", () => {
    const { dataDir, rawRoot } = seed();
    const before = readSnapshotFiles(dataDir);
    const runner = regionRunner({ "ap-northeast-1": FULL });
    expect(() =>
      runSnapshot({
        ...common,
        dataDir,
        rawRoot,
        accountKind: "prod",
        date: "2026-09-15",
        runner,
        regions: ["ap-northeast-1"],
        generatedAt: "2026-09-15T00:00:00Z",
        merge: true,
      }),
    ).toThrow(AccountKindMismatchError);
    expect(runner.calls).toHaveLength(0);
    expect(readSnapshotFiles(dataDir)).toEqual(before);
    expect(existsSync(join(rawRoot, "2026-09-15"))).toBe(false);
  });

  it("同じ種別の部分取得と、--regions を省いた全件取得は従来どおり", () => {
    const { dataDir, rawRoot } = seed();
    const same = runSnapshot({
      ...common,
      dataDir,
      rawRoot,
      accountKind: "sandbox",
      date: "2026-09-15",
      runner: regionRunner({ "ap-northeast-1": FULL }),
      regions: ["ap-northeast-1"],
      generatedAt: "2026-09-15T00:00:00Z",
      merge: true,
    });
    expect(same.guard).toBeNull();
    // 全件取得は取得結果だけで書き直すので、種別が変わってよい
    runSnapshot({
      ...common,
      dataDir,
      rawRoot,
      accountKind: "prod",
      date: "2026-09-16",
      runner: regionRunner({ "ap-northeast-1": FULL }),
      regions: ["ap-northeast-1"],
      generatedAt: "2026-09-16T00:00:00Z",
    });
    expect(readData(dataDir, "fetch-log.json").accountKind).toBe("prod");
  });
});

describe("--from-raw 生データからの再正規化 (D-008)", () => {
  it("--from-raw を渡すと --profile は要らず、日付が --date の代わりになる", () => {
    const parsed = parseArgs(["--from-raw", "2026-09-14", "--account-kind", "sandbox"], {
      defaultRegions: ["x"],
      today: "2026-10-01",
    });
    expect(parsed.fromRaw).toBe("2026-09-14");
    expect(parsed.date).toBe("2026-09-14");
    expect(parsed.profile).toBeNull();
    expect(() => parseArgs(["--from-raw", "2026/09/14", "--account-kind", "k"])).toThrow("--from-raw");
    expect(() => parseArgs(["--from-raw", "2026-09-14"])).toThrow("--account-kind");
    expect(() =>
      parseArgs(["--from-raw", "2026-09-14", "--account-kind", "k", "--regions", "us-east-1"]),
    ).toThrow("同時に指定できません");
    expect(USAGE).toContain("--from-raw");
  });

  it("--from-raw と --date、--from-raw と --profile の同時指定は黙って無視せずに弾く", () => {
    expect(() => parseArgs(["--from-raw", "2026-09-14", "--account-kind", "k", "--date", "2026-09-15"])).toThrow(
      "--from-raw と --date は同時に指定できません",
    );
    expect(() => parseArgs(["--from-raw", "2026-09-14", "--account-kind", "k", "--profile", "sandbox"])).toThrow(
      "--from-raw と --profile は同時に指定できません",
    );
    expect(USAGE).toContain("--from-raw は --profile / --regions / --date と同時に指定できない");
  });

  it("生データを読み直して runSnapshot と同じ生成物を作る (aws は呼ばない)", () => {
    const { dataDir, rawRoot } = makeDirs();
    const runner = tokyoOkUsEastDenied();
    const fetched = runSnapshot({
      runner,
      profile: "sandbox",
      accountKind: "sandbox",
      regions: ["ap-northeast-1", "us-east-1"],
      date: "2026-09-14",
      dataDir,
      rawRoot,
      generatedAt: "2026-09-14T08:10:00Z",
    });

    const callsBefore = runner.calls.length;
    const reNormalized = runFromRaw({
      accountKind: "sandbox",
      date: "2026-09-14",
      dataDir,
      rawRoot,
      generatedAt: "2099-01-01T00:00:00Z",
    });

    // 偽 runner は runFromRaw に渡していないので、呼び出し回数は増えない
    expect(runner.calls.length).toBe(callsBefore);
    expect(reNormalized.models).toEqual(fetched.models);
    expect(reNormalized.profiles).toEqual(fetched.profiles);
    expect(reNormalized.fetchLog).toEqual(fetched.fetchLog);
    // 既存の fetch-log.json の generatedAt を引き継ぐ (取得し直していないため)
    expect(reNormalized.fetchLog.generatedAt).toBe("2026-09-14T08:10:00Z");
    expect(JSON.parse(readFileSync(join(dataDir, "fetch-log.json"), "utf8"))).toEqual(reNormalized.fetchLog);
  });

  it("既存の fetch-log.json が無ければ渡された generatedAt を使う", () => {
    const { dataDir, rawRoot } = makeDirs();
    runSnapshot({
      runner: tokyoOkUsEastDenied(),
      profile: "sandbox",
      accountKind: "sandbox",
      regions: ["ap-northeast-1"],
      date: "2026-09-14",
      dataDir,
      rawRoot,
      generatedAt: "2026-09-14T08:10:00Z",
      dryRun: true,
    });
    const result = runFromRaw({
      accountKind: "prod",
      date: "2026-09-14",
      dataDir,
      rawRoot,
      generatedAt: "2099-01-01T00:00:00Z",
    });
    expect(result.fetchLog.generatedAt).toBe("2099-01-01T00:00:00Z");
    expect(result.fetchLog.accountKind).toBe("prod");
  });

  it("同じ日付で取り直すと前回の .err を消し、--from-raw が新旧を混ぜない", () => {
    const { dataDir, rawRoot } = makeDirs();
    const common = { profile: "sandbox", accountKind: "sandbox", regions: ["us-east-1"], date: "2026-09-14", dataDir, rawRoot };
    // 1 回目は us-east-1 が失敗、2 回目は成功する
    runSnapshot({ ...common, runner: tokyoOkUsEastDenied(), generatedAt: "2026-09-14T08:10:00Z" });
    const ok = fakeRunner((args) => ({
      status: 0,
      stdout: args[1] === "list-foundation-models" ? FM_TOKYO_RAW : IP_TOKYO_RAW,
      stderr: "",
    }));
    const fetched = runSnapshot({ ...common, runner: ok, generatedAt: "2026-09-14T12:00:00Z" });
    expect(fetched.fetchLog.regions["us-east-1"].status).toBe("ok");

    const rawDir = join(rawRoot, "2026-09-14");
    expect(existsSync(join(rawDir, "fm-us-east-1.err"))).toBe(false);
    expect(existsSync(join(rawDir, "ip-us-east-1.err"))).toBe(false);
    const reNormalized = runFromRaw({ ...common, generatedAt: "2099-01-01T00:00:00Z", dryRun: true });
    expect(reNormalized.fetchLog.regions).toEqual(fetched.fetchLog.regions);
    expect(reNormalized.profiles).toEqual(fetched.profiles);
  });

  it("新旧の .json と .err が同居する古い生データでは、fm も ip も新しい方を採る", () => {
    const { rawRoot } = makeDirs();
    const rawDir = join(rawRoot, "2026-09-14");
    mkdirSync(rawDir, { recursive: true });
    const write = (name, body, seconds) => {
      writeFileSync(join(rawDir, name), body);
      utimesSync(join(rawDir, name), seconds, seconds);
    };
    // 東京: 失敗 (古い) の後に成功 (新しい)
    write("fm-ap-northeast-1.err", FM_DENY, 1000);
    write("ip-ap-northeast-1.err", IP_DENY, 1000);
    write("fm-ap-northeast-1.json", FM_TOKYO_RAW, 2000);
    write("ip-ap-northeast-1.json", IP_TOKYO_RAW, 2000);
    // us-east-1: 成功 (古い) の後に失敗 (新しい)
    write("fm-us-east-1.json", FM_TOKYO_RAW, 1000);
    write("ip-us-east-1.json", IP_TOKYO_RAW, 1000);
    write("fm-us-east-1.err", FM_DENY, 2000);
    write("ip-us-east-1.err", IP_DENY, 2000);

    const collected = collectFromRaw({ rawDir });
    expect(collected["ap-northeast-1"].fm).toBeDefined();
    expect(collected["ap-northeast-1"].ip).toHaveLength(1);
    expect(collected["ap-northeast-1"].error).toBeUndefined();
    expect(collected["us-east-1"].fm).toBeUndefined();
    expect(collected["us-east-1"].ip).toBeUndefined();
    expect(collected["us-east-1"].error).toBe(FM_DENY);
  });

  it("複数ページの ip も番号順に読み直す", () => {
    const { rawRoot } = makeDirs();
    const rawDir = join(rawRoot, "2026-09-14");
    mkdirSync(rawDir, { recursive: true });
    writeFileSync(join(rawDir, "fm-ap-northeast-1.json"), FM_TOKYO_RAW);
    writeFileSync(
      join(rawDir, "ip-ap-northeast-1.json"),
      JSON.stringify({ inferenceProfileSummaries: [{ inferenceProfileId: "a" }], nextToken: "t1" }),
    );
    writeFileSync(
      join(rawDir, "ip-ap-northeast-1.2.json"),
      JSON.stringify({ inferenceProfileSummaries: [{ inferenceProfileId: "b" }] }),
    );
    const collected = collectFromRaw({ rawDir });
    expect(collected["ap-northeast-1"].ip.map((page) => page.inferenceProfileSummaries[0].inferenceProfileId)).toEqual([
      "a",
      "b",
    ]);
  });

  it("生データのディレクトリが無ければ失敗する", () => {
    const { rawRoot } = makeDirs();
    expect(() => collectFromRaw({ rawDir: join(rawRoot, "1999-01-01") })).toThrow("生データのディレクトリ");
  });
});
