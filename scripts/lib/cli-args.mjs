// fetch-bedrock-snapshot.mjs の引数解析。純関数。
// 既定リージョンと「今日」は呼び出し側が渡す (このモジュールは時計を読まない)。

export const USAGE = `usage: node scripts/fetch-bedrock-snapshot.mjs --profile <名前> --account-kind <種別>
                                         [--regions a,b,...] [--date YYYY-MM-DD] [--dry-run] [--data-dir <パス>]
       node scripts/fetch-bedrock-snapshot.mjs --from-raw <YYYY-MM-DD> --account-kind <種別> [--dry-run] [--data-dir <パス>]
  --regions を渡すと、取得したリージョンの分だけを既存の data/*.json に重ねる
  --from-raw は --profile / --regions / --date と同時に指定できない
  --data-dir は読み書きする data/ を差し替える (テスト用。省くとリポジトリの data/)`;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function parseArgs(argv, { defaultRegions = [], today = null } = {}) {
  const options = { profile: null, accountKind: null, regions: null, date: null, dryRun: false, fromRaw: null, dataDir: null };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const take = (name) => {
      const value = argv[index + 1];
      if (value == null || value.startsWith("--")) throw new Error(`${name} には値が必要です`);
      index += 1;
      return value;
    };
    switch (arg) {
      case "--profile":
        options.profile = take("--profile");
        break;
      case "--account-kind":
        options.accountKind = take("--account-kind");
        break;
      case "--regions":
        options.regions = take("--regions")
          .split(",")
          .map((region) => region.trim())
          .filter(Boolean);
        break;
      case "--date":
        options.date = take("--date");
        break;
      case "--from-raw":
        options.fromRaw = take("--from-raw");
        break;
      case "--data-dir":
        options.dataDir = take("--data-dir");
        break;
      case "--dry-run":
        options.dryRun = true;
        break;
      default:
        throw new Error(`不明な引数: ${arg}`);
    }
  }

  // --from-raw は data/raw/<日付>/ を読み直すだけで aws を呼ばないので --profile は要らない。
  if (!options.fromRaw && !options.profile) throw new Error("--profile は必須です");
  if (!options.accountKind) throw new Error("--account-kind は必須です");
  if (options.fromRaw && !DATE_PATTERN.test(options.fromRaw))
    throw new Error("--from-raw は YYYY-MM-DD で指定してください");
  if (options.fromRaw && options.regions) throw new Error("--from-raw と --regions は同時に指定できません");
  // --from-raw の日付が生データの日付を決めるので、--date は黙って無視せずに弾く。
  if (options.fromRaw && options.date) throw new Error("--from-raw と --date は同時に指定できません");
  // --from-raw は aws を呼ばないので、--profile を渡されても使い道が無い。
  if (options.fromRaw && options.profile) throw new Error("--from-raw と --profile は同時に指定できません");
  if (options.date && !DATE_PATTERN.test(options.date)) throw new Error("--date は YYYY-MM-DD で指定してください");
  if (options.regions && options.regions.length === 0) throw new Error("--regions が空です");

  // --regions を省いたら region-notes.json のキー全件が対象 (AC-008)。
  // --regions を渡したら、取得した分を既存の生成物に重ねる (merge。AC-016)。
  return {
    profile: options.profile,
    accountKind: options.accountKind,
    regions: options.regions ?? defaultRegions,
    date: options.fromRaw ?? options.date ?? today,
    dryRun: options.dryRun,
    fromRaw: options.fromRaw,
    merge: options.regions != null,
    dataDir: options.dataDir,
  };
}

// region-notes.json のキーのうち、メタ情報の _source を除いたものが対象リージョン。
export function regionsFromNotes(notes) {
  return Object.keys(notes ?? {})
    .filter((key) => !key.startsWith("_"))
    .sort();
}
