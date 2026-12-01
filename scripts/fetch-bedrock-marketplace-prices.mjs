#!/usr/bin/env node
// Price List に無いモデルの単価を AWS Marketplace の offer から取り、data/marketplace-prices.json を作る (D-018)。
// Bedrock の ListFoundationModelAgreementOffers を models.json の全モデルに呼ぶ。認証が要るので
// 手元の SSO で手動実行する (D-002。CI では走らせない)。判断ロジックは scripts/lib/marketplace-prices.mjs。
//
//   node scripts/fetch-bedrock-marketplace-prices.mjs --profile <名前> [--region us-east-1] [--date YYYY-MM-DD] [--dry-run]
//   node scripts/fetch-bedrock-marketplace-prices.mjs --from-raw YYYY-MM-DD [--dry-run]
//
// 書き出した後に node scripts/fetch-bedrock-prices.mjs --from-raw <日付> を走らせると prices.json に反映される。
// 「Agreement not supported」と問い合わせ先のリージョンに無いモデル以外の失敗が 1 件でもあるか、offer の単価があるモデルが前回の半分未満なら
// data/marketplace-prices.json を書かずに終了コード 1 で終わる (PRICE-001 AC-014)。

import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { defaultRunner, listAgreementOffers } from "./lib/aws-cli.mjs";
import { checkMarketplaceGuard, normalizeMarketplaceOffers } from "./lib/marketplace-prices.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const dataDir = join(here, "..", "data");
const rawRoot = join(dataDir, "raw");

export const USAGE = `usage: node scripts/fetch-bedrock-marketplace-prices.mjs --profile <name> [--region us-east-1] [--date YYYY-MM-DD] [--dry-run]
       node scripts/fetch-bedrock-marketplace-prices.mjs --from-raw YYYY-MM-DD [--dry-run]`;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// 引数解析 (純関数)。時計は読まない。
export function parseMarketplaceArgs(argv, { today = null } = {}) {
  const options = { profile: null, region: "us-east-1", date: null, fromRaw: null, dryRun: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const take = () => {
      const value = argv[index + 1];
      if (value == null || value.startsWith("--")) throw new Error(`${arg} には値が必要です`);
      index += 1;
      return value;
    };
    if (arg === "--profile") options.profile = take();
    else if (arg === "--region") options.region = take();
    else if (arg === "--date") options.date = take();
    else if (arg === "--from-raw") options.fromRaw = take();
    else if (arg === "--dry-run") options.dryRun = true;
    else throw new Error(`不明な引数: ${arg}`);
  }
  for (const key of ["date", "fromRaw"]) {
    if (options[key] && !DATE_PATTERN.test(options[key])) throw new Error(`--${key === "fromRaw" ? "from-raw" : "date"} は YYYY-MM-DD で指定してください`);
  }
  if (options.fromRaw && options.date) throw new Error("--from-raw と --date は同時に指定できません");
  if (!options.fromRaw && !options.profile) throw new Error("--profile が必要です (--from-raw のときは不要)");
  return { ...options, date: options.fromRaw ?? options.date ?? today };
}

// 生データのファイル名。モデル ID の ":" はそのまま使える (macOS / Linux)。
export function rawName(modelId) {
  return `marketplace-${modelId}.json`;
}

const serialize = (value) => `${JSON.stringify(value, null, 2)}\n`;
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

const errName = (modelId) => `marketplace-${modelId}.err`;

// 取得 (または --from-raw の読み直し) → 正規化 → 安全弁 → 書き出し。
// runner と dataDir / rawRoot を差し替えられるようにしてあり、テストは偽の runner と一時ディレクトリを渡す。
// 戻り値: { byModel, unmatchedImages, failed, guard }。guard は安全弁が働いたときの理由 (働かなければ null)。
export function runMarketplace({
  runner,
  profile,
  region,
  date,
  fromRaw = null,
  dataDir: dir = dataDir,
  rawRoot: root = rawRoot,
  generatedAt,
  dryRun = false,
  log = () => {},
}) {
  const models = readJson(join(dir, "models.json"));
  const rawDir = join(root, date, "marketplace");
  const outputPath = join(dir, "marketplace-prices.json");
  const previous = existsSync(outputPath) ? readJson(outputPath) : null;
  const rawByModel = {};
  const failed = [];

  if (fromRaw) {
    if (!existsSync(rawDir)) throw new Error(`生データのディレクトリがありません: ${rawDir}`);
    const names = readdirSync(rawDir);
    for (const name of names) {
      const match = /^marketplace-(.+)\.json$/.exec(name);
      if (match) rawByModel[match[1]] = readJson(join(rawDir, name));
      // 取得のときに失敗したモデル。読み直しでも欠けたまま書かないよう、安全弁に数える。
      const error = /^marketplace-(.+)\.err$/.exec(name);
      if (error && !names.includes(rawName(error[1]))) failed.push(error[1]);
    }
  } else {
    mkdirSync(rawDir, { recursive: true });
    let notSupported = 0;
    let notInRegion = 0;
    for (const modelId of Object.keys(models).sort()) {
      // 同じ日付で取り直すと前回の .json / .err が残り、--from-raw が新旧を混ぜて読んでしまう。先に消す。
      for (const name of [rawName(modelId), errName(modelId)]) rmSync(join(rawDir, name), { force: true });
      const result = listAgreementOffers(runner, { profile, region, modelId });
      if (result.ok) {
        writeFileSync(join(rawDir, rawName(modelId)), result.raw);
        rawByModel[modelId] = result.json;
      } else if (result.notSupported) {
        notSupported += 1;
      } else if (result.notInRegion) {
        // 問い合わせ先のリージョンに無いモデル。失敗ではないので安全弁に数えない (PRICE-001 AC-014)。
        notInRegion += 1;
      } else {
        // 認証切れなどの失敗。原文は生データ側にだけ残す (D-008)。
        writeFileSync(join(rawDir, errName(modelId)), result.stderr ?? "");
        failed.push(modelId);
        log(`${modelId}: failed (see data/raw/${date}/marketplace/)\n`);
      }
    }
    log(`offers: ${Object.keys(rawByModel).length} / not on Marketplace: ${notSupported} / not in ${region}: ${notInRegion} / failed: ${failed.length}\n`);
  }

  const { byModel, unmatchedImages } = normalizeMarketplaceOffers(rawByModel, models);
  log(`models with an offer price: ${Object.keys(byModel).length} / unmatched image dimensions: ${unmatchedImages.length}\n`);

  const guard = checkMarketplaceGuard({ previous, byModel, failed });
  if (guard) {
    log(`\n安全弁: ${guard}\n`);
  } else if (!dryRun) {
    writeFileSync(
      outputPath,
      serialize({
        // --from-raw は取り直していないので、既存の取得日時を引き継ぐ。
        fetchedAt: (fromRaw && previous?.fetchedAt) || generatedAt,
        source: "bedrock:ListFoundationModelAgreementOffers",
        unmatchedImages,
        byModel,
      }),
    );
  }
  return { byModel, unmatchedImages, failed, guard };
}

function main(argv) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());
  const options = parseMarketplaceArgs(argv, { today });
  const { guard } = runMarketplace({
    runner: defaultRunner,
    profile: options.profile,
    region: options.region,
    date: options.date,
    fromRaw: options.fromRaw,
    generatedAt: new Date().toISOString(),
    dryRun: options.dryRun,
    log: (text) => process.stderr.write(text),
  });
  if (options.dryRun) process.stderr.write("dry-run: data/marketplace-prices.json は書いていません\n");
  // 安全弁が働いたら書いていない。終了コード 1 で知らせる。
  if (guard) process.exitCode = 1;
}

// 直接実行されたときだけ走らせる。パスに空白や非 ASCII があっても、symlink 経由でも一致するように
// URL に直して比べる (文字列連結だと一致せず、何もせず終了コード 0 で終わる)。
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n\n${USAGE}\n`);
    process.exitCode = 1;
  }
}
