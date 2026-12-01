// 取得の段取りとファイル書き出し。ここが唯一の I/O 層で、
// 判断ロジックは normalize.mjs、aws の起動は aws-cli.mjs に分けてある。
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { listFoundationModels, listInferenceProfiles } from "./aws-cli.mjs";
import { checkSnapshotGuard, mergeSnapshot, normalizeSnapshot } from "./normalize.mjs";

// 生成物は 2 スペースインデント・末尾改行で書く。キー順は normalize が揃えている。
export function serialize(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

// 全リージョンを順に取得し、生 JSON と stderr を rawDir に落とす (AC-008)。
// 1 リージョンの失敗で全体を止めない (AC-010)。
export function collectRegions({ runner, profile, regions, rawDir, log = () => {} }) {
  mkdirSync(rawDir, { recursive: true });
  const collected = {};

  for (const region of regions) {
    // 同じ日付で取り直すと前回の .json / .err が残り、--from-raw が新旧を混ぜて読んでしまう。
    // このリージョンの前回分を消してから書く。
    for (const name of readdirSync(rawDir)) {
      if (rawFileRegion(name) === region) rmSync(join(rawDir, name));
    }
    const entry = {};
    const fm = listFoundationModels(runner, { profile, region });
    if (fm.ok) {
      writeFileSync(join(rawDir, `fm-${region}.json`), fm.raw);
      entry.fm = fm.json;
    } else {
      writeFileSync(join(rawDir, `fm-${region}.err`), fm.stderr);
      entry.fmError = fm.stderr;
    }

    const ip = listInferenceProfiles(runner, { profile, region });
    // ページごとに生 stdout を残す。2 ページ目以降は ip-<region>.2.json の形。
    ip.raws.forEach((raw, index) => {
      const name = index === 0 ? `ip-${region}.json` : `ip-${region}.${index + 1}.json`;
      writeFileSync(join(rawDir, name), raw);
    });
    if (ip.ok) {
      entry.ip = ip.pages;
    } else {
      writeFileSync(join(rawDir, `ip-${region}.err`), ip.stderr);
      entry.ipError = ip.stderr;
    }

    // 両方失敗したときだけ denied。normalize 側は error を見る。
    if (entry.fmError && entry.ipError) entry.error = entry.fmError;

    const status = entry.error ? "denied" : entry.fmError || entry.ipError ? "partial" : "ok";
    log(`${region}: ${status}\n`);
    collected[region] = entry;
  }

  return collected;
}

// data/raw/<日付>/ に残っている生データだけを読み直して collectRegions と同じ形にする。
// aws は一切呼ばない。正規化の規則を変えたときに取り直さずに生成物を作り直すための経路。
//
// ファイル名の規則は collectRegions と対で、fm-<region>.json / fm-<region>.err /
// ip-<region>.json / ip-<region>.<n>.json / ip-<region>.err。
export function collectFromRaw({ rawDir, log = () => {} }) {
  if (!existsSync(rawDir)) throw new Error(`生データのディレクトリがありません: ${rawDir}`);
  const names = readdirSync(rawDir);
  const regions = new Set();
  for (const name of names) {
    const region = rawFileRegion(name);
    if (region) regions.add(region);
  }

  const collected = {};
  for (const region of [...regions].sort()) {
    const read = (name) => readFileSync(join(rawDir, name), "utf8");
    const has = (name) => names.includes(name);
    const mtime = (name) => statSync(join(rawDir, name)).mtimeMs;
    // 修正前の取得で新旧の .json と .err が同居しているディレクトリでは、fm も ip も新しい方を採る
    // (片方だけ .err 優先だと、成功した取り直しが partial に化ける)。
    const failed = (kind) =>
      has(`${kind}-${region}.err`) &&
      !(has(`${kind}-${region}.json`) && mtime(`${kind}-${region}.json`) > mtime(`${kind}-${region}.err`));
    const entry = {};

    if (failed("fm")) {
      entry.fmError = read(`fm-${region}.err`);
    } else if (has(`fm-${region}.json`)) {
      entry.fm = JSON.parse(read(`fm-${region}.json`));
    }

    if (failed("ip")) {
      entry.ipError = read(`ip-${region}.err`);
    } else {
      // ページ順を 1, 2, 3 ... に揃える。ip-<region>.json が 1 ページ目。
      const pages = names
        .filter((name) => new RegExp(`^ip-${region.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\.\\d+)?\\.json$`).test(name))
        .sort((a, b) => pageIndex(a) - pageIndex(b));
      if (pages.length > 0) entry.ip = pages.map((name) => JSON.parse(read(name)));
    }

    if (entry.fmError && entry.ipError) entry.error = entry.fmError;

    const status = entry.error ? "denied" : entry.fmError || entry.ipError ? "partial" : "ok";
    log(`${region}: ${status}\n`);
    collected[region] = entry;
  }
  return collected;
}

// 生データのファイル名からリージョンを取り出す。対象外の名前は null。
function rawFileRegion(name) {
  return /^(?:fm|ip)-(.+?)(?:\.\d+)?\.(?:json|err)$/.exec(name)?.[1] ?? null;
}

function pageIndex(name) {
  const match = /\.(\d+)\.json$/.exec(name);
  return match ? Number(match[1]) : 1;
}

export function writeOutputs({ dataDir, models, profiles, fetchLog }) {
  writeFileSync(join(dataDir, "models.json"), serialize(models));
  writeFileSync(join(dataDir, "profiles.json"), serialize(profiles));
  writeFileSync(join(dataDir, "fetch-log.json"), serialize(fetchLog));
}

// 安全弁 (AC-015) を通ったときだけ書き出す。働いたら理由を log に出し、生成物には触らない。
// --dry-run でも安全弁の判定は行う (呼び出し側が終了コードを決められるように)。
function guardAndWrite({ dataDir, output, fetchedLog, dryRun, log }) {
  const guard = checkSnapshotGuard({
    previousModels: readJsonIfExists(join(dataDir, "models.json")),
    models: output.models,
    fetchedLog,
  });
  if (guard) log(`\n安全弁: ${guard}\n`);
  else if (!dryRun) writeOutputs({ dataDir, ...output });
  return guard;
}

// CLI 本体が呼ぶ入口。generatedAt は呼び出し側が渡す (normalize を純粋に保つため)。
// merge: true (--regions を渡したとき) は、取得したリージョンの分だけを既存の生成物に重ねる (AC-016)。
// 既存の models.json が無ければ重ねる相手が無いので、取得した分だけを書く。
// 戻り値の guard は安全弁が働いたときの理由 (働かなければ null)。fetchedLog はこの回に取得した分だけの fetch-log。
export function runSnapshot({ runner, profile, accountKind, regions, date, dataDir, rawRoot, generatedAt, merge = false, dryRun = false, log = () => {} }) {
  const previous = merge ? readPreviousSnapshot(dataDir) : null;
  // 部分取得の結果は既存の生成物に重なり、fetch-log.json の accountKind は 1 つしか持てない。
  // 違う種別で重ねると、取っていないリージョンまで新しい種別で取ったことになるので、aws を呼ぶ前に止める。
  const previousKind = previous?.fetchLog?.accountKind;
  if (previousKind && previousKind !== accountKind) {
    throw new AccountKindMismatchError(previousKind, accountKind);
  }
  const rawDir = join(rawRoot, date);
  const collected = collectRegions({ runner, profile, regions, rawDir, log });
  const modelPolicies = readModelPolicies(dataDir);
  const fetched = normalizeSnapshot({ regions: collected, generatedAt, accountKind, modelPolicies });
  const output = previous
    ? mergeSnapshot({ previous, next: fetched, fetchedRegions: Object.keys(collected), modelPolicies })
    : fetched;
  const guard = guardAndWrite({ dataDir, output, fetchedLog: fetched.fetchLog, dryRun, log });
  return { ...output, fetchedLog: fetched.fetchLog, rawDir, guard };
}

/** --regions の部分取得で、--account-kind が既存の fetch-log.json の種別と違う (DATA-001 AC-017)。 */
export class AccountKindMismatchError extends Error {
  constructor(previousKind, accountKind) {
    super(
      `--account-kind ${accountKind} は既存の data/fetch-log.json の種別 ${previousKind} と違います。` +
        `--regions の部分取得は既存の生成物に重ねるので、同じ種別で取るか、--regions を外して全件を取り直してください`,
    );
    this.name = "AccountKindMismatchError";
  }
}

// マージの相手になる既存の生成物。models.json が無ければ null (初回)。
function readPreviousSnapshot(dataDir) {
  const models = readJsonIfExists(join(dataDir, "models.json"));
  if (!models) return null;
  return {
    models,
    profiles: readJsonIfExists(join(dataDir, "profiles.json")) ?? {},
    fetchLog: readJsonIfExists(join(dataDir, "fetch-log.json")) ?? {},
  };
}

// 終了時の要約。fetch-log.json の regions から status ごとの件数を数える。
export function summarize(fetchLog) {
  const counts = {};
  for (const entry of Object.values(fetchLog.regions ?? {})) {
    counts[entry.status] = (counts[entry.status] ?? 0) + 1;
  }
  return counts;
}

// --from-raw <日付> の入口。生データを読み直して data/*.json を書き直す。
// generatedAt は既存の fetch-log.json の値を引き継ぐ (取得し直していないため)。
export function runFromRaw({ accountKind, date, dataDir, rawRoot, generatedAt = null, dryRun = false, log = () => {} }) {
  const rawDir = join(rawRoot, date);
  const collected = collectFromRaw({ rawDir, log });
  const previous = readGeneratedAt(join(dataDir, "fetch-log.json"));
  const output = normalizeSnapshot({
    regions: collected,
    modelPolicies: readModelPolicies(dataDir),
    generatedAt: previous ?? generatedAt,
    accountKind,
  });
  const guard = guardAndWrite({ dataDir, output, fetchedLog: output.fetchLog, dryRun, log });
  return { ...output, fetchedLog: output.fetchLog, rawDir, guard };
}

// 既存の生成物から generatedAt だけを拾う。読めなければ null。
export function readGeneratedAt(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")).generatedAt ?? null;
  } catch {
    return null;
  }
}

function readModelPolicies(dataDir) {
  return readJsonIfExists(join(dataDir, "model-policies.json")) ?? {};
}

function readJsonIfExists(path) {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
}
