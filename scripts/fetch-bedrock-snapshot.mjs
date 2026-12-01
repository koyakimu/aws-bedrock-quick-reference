// Bedrock の公開情報を `aws` CLI で取得し、data/*.json に正規化する (DATA-001)。
//   node scripts/fetch-bedrock-snapshot.mjs --profile sandbox --account-kind sandbox
//   node scripts/fetch-bedrock-snapshot.mjs --profile sandbox --account-kind sandbox --regions ap-northeast-1,us-east-1
//     (--regions のときは、取得したリージョンの分だけを既存の data/*.json に重ねる。他のリージョンの行は残る)
//   node scripts/fetch-bedrock-snapshot.mjs --profile sandbox --account-kind sandbox --dry-run
//
// 取り直さずに正規化だけやり直す (aws を呼ばない):
//   node scripts/fetch-bedrock-snapshot.mjs --from-raw 2026-09-14 --account-kind sandbox
//
// --data-dir <パス> で読み書きする data/ を差し替えられる (終了コードを子プロセスで確かめるテスト用)。
//
// 手元の SSO で手動実行する前提。CI に AWS 認証情報は置かない (D-002)。
// 取得できなかったリージョンは例外にせず data/fetch-log.json に denied として残す。
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultRunner } from "./lib/aws-cli.mjs";
import { parseArgs, regionsFromNotes, USAGE } from "./lib/cli-args.mjs";
import { AccountKindMismatchError, runFromRaw, runSnapshot, summarize } from "./lib/snapshot.mjs";

// 実行日 (JST)。--date で上書きできる。
const todayJst = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());

let options;
try {
  options = parseArgs(process.argv.slice(2), { today: todayJst });
} catch (error) {
  process.stderr.write(`error: ${error.message}\n${USAGE}\n`);
  process.exit(2);
}

// 読み書きする data/。--data-dir で差し替えられる (DATA-001 AC-018)。
const DATA_DIR = options.dataDir ? resolve(options.dataDir) : fileURLToPath(new URL("../data/", import.meta.url));
const RAW_ROOT = join(DATA_DIR, "raw");
// --regions を省いたら region-notes.json のキー全件 (AC-008)。
if (!options.merge) {
  const notes = JSON.parse(readFileSync(join(DATA_DIR, "region-notes.json"), "utf8"));
  options.regions = regionsFromNotes(notes);
}

if (options.fromRaw) {
  process.stderr.write(`re-normalizing data/raw/${options.fromRaw}/ without calling aws\n`);
} else {
  process.stderr.write(`fetching ${options.regions.length} regions with profile ${options.profile}\n`);
}

const log = (line) => process.stderr.write(line);
let result;
try {
  result = options.fromRaw
    ? runFromRaw({
        accountKind: options.accountKind,
        date: options.fromRaw,
        dataDir: DATA_DIR,
        rawRoot: RAW_ROOT,
        // 既存の fetch-log.json に generatedAt があればそちらが優先される。
        generatedAt: new Date().toISOString(),
        dryRun: options.dryRun,
        log,
      })
    : runSnapshot({
        runner: defaultRunner,
        profile: options.profile,
        accountKind: options.accountKind,
        regions: options.regions,
        date: options.date,
        dataDir: DATA_DIR,
        rawRoot: RAW_ROOT,
        generatedAt: new Date().toISOString(),
        merge: options.merge,
        dryRun: options.dryRun,
        log,
      });
} catch (error) {
  // 部分取得の種別の食い違い (AC-017) は aws を呼ぶ前に止まる。生成物にも生データにも触っていない。
  if (!(error instanceof AccountKindMismatchError)) throw error;
  process.stderr.write(`error: ${error.message}\n`);
  process.exit(1);
}
const { fetchedLog, guard } = result;

// 要約はこの回に取得したリージョンだけを数える。
const counts = summarize(fetchedLog);
const summary = Object.entries(counts)
  .map(([status, count]) => `${status}=${count}`)
  .join(" ");
process.stderr.write(`${options.dryRun ? "dry-run: " : ""}${summary || "no regions"}\n`);
// 安全弁が働いたら生成物は書いていない。終了コード 1 で知らせる (AC-015)。
if (guard) process.exitCode = 1;
