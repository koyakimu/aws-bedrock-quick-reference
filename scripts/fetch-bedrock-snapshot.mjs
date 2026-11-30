// Bedrock の公開情報を `aws` CLI で取得し、data/*.json に正規化する (DATA-001)。
//   node scripts/fetch-bedrock-snapshot.mjs --profile sandbox --account-kind sandbox
//   node scripts/fetch-bedrock-snapshot.mjs --profile sandbox --account-kind sandbox --regions ap-northeast-1,us-east-1
//     (--regions のときは、取得したリージョンの分だけを既存の data/*.json に重ねる。他のリージョンの行は残る)
//   node scripts/fetch-bedrock-snapshot.mjs --profile sandbox --account-kind sandbox --dry-run
//
// 取り直さずに正規化だけやり直す (aws を呼ばない):
//   node scripts/fetch-bedrock-snapshot.mjs --from-raw 2026-09-14 --account-kind sandbox
//
// 手元の SSO で手動実行する前提。CI に AWS 認証情報は置かない (D-002)。
// 取得できなかったリージョンは例外にせず data/fetch-log.json に denied として残す。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defaultRunner } from "./lib/aws-cli.mjs";
import { parseArgs, regionsFromNotes, USAGE } from "./lib/cli-args.mjs";
import { runFromRaw, runSnapshot, summarize } from "./lib/snapshot.mjs";

const DATA_DIR = fileURLToPath(new URL("../data/", import.meta.url));
const RAW_ROOT = fileURLToPath(new URL("../data/raw/", import.meta.url));

// 実行日 (JST)。--date で上書きできる。
const todayJst = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());
const notes = JSON.parse(readFileSync(new URL("../data/region-notes.json", import.meta.url), "utf8"));

let options;
try {
  options = parseArgs(process.argv.slice(2), { defaultRegions: regionsFromNotes(notes), today: todayJst });
} catch (error) {
  process.stderr.write(`error: ${error.message}\n${USAGE}\n`);
  process.exit(2);
}

if (options.fromRaw) {
  process.stderr.write(`re-normalizing data/raw/${options.fromRaw}/ without calling aws\n`);
} else {
  process.stderr.write(`fetching ${options.regions.length} regions with profile ${options.profile}\n`);
}

const { fetchedLog, guard } = options.fromRaw
  ? runFromRaw({
      accountKind: options.accountKind,
      date: options.fromRaw,
      dataDir: DATA_DIR,
      rawRoot: RAW_ROOT,
      // 既存の fetch-log.json に generatedAt があればそちらが優先される。
      generatedAt: new Date().toISOString(),
      dryRun: options.dryRun,
      log: (line) => process.stderr.write(line),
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
      log: (line) => process.stderr.write(line),
    });

// 要約はこの回に取得したリージョンだけを数える。
const counts = summarize(fetchedLog);
const summary = Object.entries(counts)
  .map(([status, count]) => `${status}=${count}`)
  .join(" ");
process.stderr.write(`${options.dryRun ? "dry-run: " : ""}${summary || "no regions"}\n`);
// 安全弁が働いたら生成物は書いていない。終了コード 1 で知らせる (AC-015)。
if (guard) process.exitCode = 1;
