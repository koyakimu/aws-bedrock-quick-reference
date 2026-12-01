// @vitest-environment node
// DATA-001 AC-015 / AC-017 / AC-018: CLI の終了コードを子プロセスで確かめる。
// --data-dir で一時ディレクトリを指し、リポジトリの data/ には触らない。
// PATH を空にして起動するので、万一 aws を呼ぶ経路に入っても aws は起動できない (ネットワークに出ない)。
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../scripts/fetch-bedrock-snapshot.mjs", import.meta.url));
const fixture = (name) => fileURLToPath(new URL(`./fixtures/bedrock/${name}`, import.meta.url));
const SNAPSHOT_FILES = ["models.json", "profiles.json", "fetch-log.json"];

const NOTES = {
  "ap-northeast-1": { ja: "東京", en: "Tokyo", optIn: false, endpoint: "bedrock-runtime.ap-northeast-1.amazonaws.com", country: "jp", geo: "jp" },
  "us-east-1": { ja: "バージニア北部", en: "N. Virginia", optIn: false, endpoint: "bedrock-runtime.us-east-1.amazonaws.com", country: "us", geo: "us" },
};

function run(args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env: { PATH: "" } });
  return { code: result.status, stderr: result.stderr };
}

/** 一時の data/。raw に生データの日付ディレクトリを作る。files は fixture 名の配列。 */
function makeDataDir(rawDays = {}) {
  const dataDir = join(mkdtempSync(join(tmpdir(), "bedrock-cli-")), "data");
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, "region-notes.json"), JSON.stringify(NOTES));
  for (const [day, files] of Object.entries(rawDays)) {
    const dir = join(dataDir, "raw", day);
    mkdirSync(dir, { recursive: true });
    for (const name of files) copyFileSync(fixture(name), join(dir, name));
  }
  return dataDir;
}

const readFiles = (dataDir) => SNAPSHOT_FILES.map((name) => readFileSync(join(dataDir, name), "utf8"));

const OK_DAY = ["fm-ap-northeast-1.json", "ip-ap-northeast-1.json", "fm-us-east-1.err", "ip-us-east-1.err"];
const FAILED_DAY = ["fm-us-east-1.err", "ip-us-east-1.err"];

describe("fetch-bedrock-snapshot.mjs の終了コード", () => {
  it("AC-018: --data-dir の生データから作り直せたら終了コード 0 で、そのディレクトリに生成物を書く", () => {
    const dataDir = makeDataDir({ "2026-09-14": OK_DAY });
    const { code, stderr } = run(["--from-raw", "2026-09-14", "--account-kind", "sandbox", "--data-dir", dataDir]);
    expect(code, stderr).toBe(0);
    for (const name of SNAPSHOT_FILES) expect(existsSync(join(dataDir, name))).toBe(true);
    expect(Object.keys(JSON.parse(readFileSync(join(dataDir, "models.json"), "utf8"))).length).toBeGreaterThan(0);
  });

  it("AC-015: 全リージョン失敗の生データでは安全弁が働き、終了コード 1 で既存の生成物を変えない", () => {
    const dataDir = makeDataDir({ "2026-09-14": OK_DAY, "2026-09-15": FAILED_DAY });
    expect(run(["--from-raw", "2026-09-14", "--account-kind", "sandbox", "--data-dir", dataDir]).code).toBe(0);
    const before = readFiles(dataDir);
    const { code, stderr } = run(["--from-raw", "2026-09-15", "--account-kind", "sandbox", "--data-dir", dataDir]);
    expect(code).toBe(1);
    expect(stderr).toContain("安全弁");
    expect(readFiles(dataDir)).toEqual(before);
  });

  it("AC-017: 違う --account-kind の部分取得は aws を呼ばずに終了コード 1 で、生成物も生データも変えない", () => {
    const dataDir = makeDataDir({ "2026-09-14": OK_DAY });
    expect(run(["--from-raw", "2026-09-14", "--account-kind", "sandbox", "--data-dir", dataDir]).code).toBe(0);
    const before = readFiles(dataDir);
    const { code, stderr } = run([
      "--profile", "dummy", "--account-kind", "prod", "--regions", "ap-northeast-1",
      "--date", "2026-09-16", "--data-dir", dataDir,
    ]);
    expect(code).toBe(1);
    expect(stderr).toContain("sandbox");
    expect(stderr).toContain("prod");
    expect(readFiles(dataDir)).toEqual(before);
    expect(existsSync(join(dataDir, "raw", "2026-09-16"))).toBe(false);
  });

  it("引数エラーは終了コード 2", () => {
    const dataDir = makeDataDir();
    expect(run(["--data-dir", dataDir]).code).toBe(2);
    expect(run(["--from-raw", "2026-09-14", "--account-kind", "sandbox", "--data-dir"]).code).toBe(2);
  });
});
