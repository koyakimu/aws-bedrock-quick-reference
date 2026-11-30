// スナップショットの正規化 (DATA-001)。純関数だけを置く。
// ファイル I/O・時刻取得・ネットワークは一切行わない (AC-NFR-001)。
// 入力の生 JSON は scripts/lib/snapshot.mjs 側が読んで渡す。

// 取得に失敗したリージョンの「理由」の扱い (D-008)。
//
// AC-010 はもともと denied の reason に API のエラー原文を入れよと言っていたが、
// SCP 拒否の AccessDeniedException の原文には呼び出し元の principal ARN
// (アカウント ID・permission set 名・IAM セッション名)、Organizations のポリシー ARN
// (組織 ID・ポリシー ID) が埋め込まれる。生成物は公開リポジトリにコミットされ、
// 公開サイトにもそのまま描画されるので、原文は公開データに一切載せない。
// 代わりに、機械的に決まる粗い分類 (cause) だけを残す。原文は gitignore 対象の
// data/raw/<日付>/*.err にのみ残り、必要なら手元で読める。
//
// cause の値:
//   scp-deny      … AccessDeniedException かつ SCP の明示 Deny
//   access-denied … それ以外の AccessDeniedException (IAM 権限不足など)
//   not-opted-in  … 有効化していない opt-in リージョン (資格情報が通らない)
//   timeout       … エンドポイントに繋がらない
//   other         … 上のどれにも当てはまらない
export const CAUSES = Object.freeze(["scp-deny", "access-denied", "not-opted-in", "timeout", "other"]);

const NOT_OPTED_IN_PATTERN = /UnrecognizedClientException|InvalidClientTokenId|OptInRequired|AuthFailure/;
const TIMEOUT_PATTERN = /connect timeout|read timeout|timed out/i;

// エラー原文 → cause。純関数。呼び出し側は戻り値だけを保存する。
export function classifyFetchError(text) {
  if (typeof text !== "string" || text.trim() === "") return "other";
  if (text.includes("AccessDenied")) {
    return /service control policy/i.test(text) ? "scp-deny" : "access-denied";
  }
  if (NOT_OPTED_IN_PATTERN.test(text)) return "not-opted-in";
  if (TIMEOUT_PATTERN.test(text)) return "timeout";
  return "other";
}

// arn:aws:bedrock:<region>:<account>:... の <region> を返す。
// Global プロファイルはリージョン空の ARN (arn:aws:bedrock:::foundation-model/...)
// を返すので、その場合は "*" に正規化する (AC-006)。
export function destinationFromModelArn(modelArn) {
  if (typeof modelArn !== "string") return null;
  const region = modelArn.split(":")[3];
  return region ? region : "*";
}

// modelArn の "foundation-model/" 以降をモデル ID として取る (AC-005)。
// モデル ID 自体が ":" を含む (例 cohere.embed-v4:0) ので、分割ではなく後方一致で切る。
export function modelIdFromArn(modelArn) {
  if (typeof modelArn !== "string") return null;
  const marker = "foundation-model/";
  const index = modelArn.indexOf(marker);
  return index === -1 ? null : modelArn.slice(index + marker.length);
}

// プロファイル ID の最初のドットより前が接頭辞 (us / eu / apac / au / jp / global)。
// spike で観測したのは apac / jp / global の 3 種だが、未知の接頭辞も素通しする。
export function prefixFromProfileId(profileId) {
  if (typeof profileId !== "string") return null;
  const dot = profileId.indexOf(".");
  return dot === -1 ? profileId : profileId.slice(0, dot);
}

// キーをコード順に並べ直した新しいオブジェクトを返す。
// 同じ入力なら JSON.stringify まで一致させるために使う (AC-NFR-001)。
function sortedObject(entries) {
  const result = {};
  for (const key of Object.keys(entries).sort()) result[key] = entries[key];
  return result;
}

function sortedUnique(values) {
  return [...new Set(values)].sort();
}

// ListInferenceProfiles は複数ページに分かれることがある (AC-007)。
// 取得側が集めたページ配列を 1 本の inferenceProfileSummaries に潰す。
export function mergeProfilePages(pages) {
  const summaries = [];
  for (const page of pages ?? []) {
    for (const summary of page?.inferenceProfileSummaries ?? []) summaries.push(summary);
  }
  return summaries;
}

// 1 リージョン分の取得結果:
//   { fm?: ListFoundationModels の応答, ip?: ListInferenceProfiles の応答ページ配列,
//     error?: fm/ip の両方が失敗したときのエラー原文,
//     fmError?: fm だけ失敗したときの原文, ipError?: ip だけ失敗したときの原文 }
//
// 戻り値は技術設計 §4 の形:
//   { models, profiles, fetchLog }
export function normalizeSnapshot({ regions = {}, generatedAt = null, accountKind = null, modelPolicies = {} } = {}) {
  const models = {};
  const profiles = {};
  const log = {};

  // リージョンはコード順に処理する。availability / sources のキー順を
  // 入力オブジェクトの列挙順に依存させないため (AC-NFR-001)。
  for (const region of Object.keys(regions).sort()) {
    const result = regions[region] ?? {};
    const fmError = result.error ?? result.fmError ?? null;
    const ipError = result.error ?? result.ipError ?? null;

    // 両方失敗したリージョンは fetch-log にだけ残し、models/profiles には一切出さない (AC-010)。
    // 残すのは分類 (cause) だけで、エラー原文は載せない。上のコメント参照。
    if (fmError && ipError) {
      log[region] = { status: "denied", cause: classifyFetchError(result.error ?? fmError) };
      continue;
    }

    let modelCount = 0;
    for (const summary of result.fm?.modelSummaries ?? []) {
      const modelId = summary?.modelId;
      if (!modelId) continue;
      modelCount += 1;
      if (!models[modelId]) {
        models[modelId] = {
          provider: summary.providerName ?? null,
          name: summary.modelName ?? null,
          input: summary.inputModalities ?? [],
          output: summary.outputModalities ?? [],
          streaming: summary.responseStreamingSupported ?? false,
          lifecycle: summary.modelLifecycle?.status ?? null,
          releasedAt: null,
          availability: {},
        };
      }
      // inferenceTypesSupported は応答の配列をそのまま持つ。空配列でも行は残す (AC-004)。
      // API Reference の enum に無い INFERENCE_PROFILE が返るので、値を検査しない。
      models[modelId].availability[region] = summary.inferenceTypesSupported ?? [];
      const override = modelPolicies.models?.[modelId]?.release;
      const start = override?.date ?? summary.modelLifecycle?.startOfLifeTime;
      const millis = typeof start === "number" ? start * 1000 : typeof start === "string" ? Date.parse(start) : NaN;
      if (Number.isFinite(millis)) {
        const date = new Date(millis).toISOString();
        // Earliest documented availability across the fetched Regions, independent of iteration order.
        if (!models[modelId].releasedAt || date < models[modelId].releasedAt) models[modelId].releasedAt = date;
      }

    }

    const summaries = mergeProfilePages(result.ip);
    let profileCount = 0;
    for (const summary of summaries) {
      const profileId = summary?.inferenceProfileId;
      if (!profileId) continue;
      profileCount += 1;
      const raw = sortedUnique(
        (summary.models ?? []).map((entry) => destinationFromModelArn(entry?.modelArn)).filter(Boolean),
      );
      // Global プロファイルの models[] はリージョン空 ARN と source region の ARN の 2 件。
      // 後者を destination として列挙すると「東京にしか行かない」と読めてしまうので、
      // "*" があれば ["*"] だけにする (AC-006)。
      const destinations = raw.includes("*") ? ["*"] : raw;
      // modelId は models[].modelArn の末尾から取る。リージョン空 ARN でも同じ位置にある。
      const modelId =
        (summary.models ?? []).map((entry) => modelIdFromArn(entry?.modelArn)).find((id) => id != null) ?? null;
      if (!profiles[profileId]) {
        profiles[profileId] = {
          prefix: prefixFromProfileId(profileId),
          modelId,
          // inferenceProfileArn はアカウント ID を含むので保存しない (AC-011)。
          name: summary.inferenceProfileName ?? null,
          sources: {},
        };
      }
      profiles[profileId].sources[region] = destinations;
    }

    // 片方だけ失敗したリージョンは partial。取れた側のデータは載せ、
    // 取れなかった側の分類だけを cause に残す。
    if (fmError || ipError) {
      log[region] = {
        status: "partial",
        cause: classifyFetchError(fmError ?? ipError),
        models: modelCount,
        profiles: profileCount,
      };
    } else {
      log[region] = { status: "ok", models: modelCount, profiles: profileCount };
    }
  }

  for (const entry of Object.values(models)) entry.availability = sortedObject(entry.availability);
  for (const entry of Object.values(profiles)) entry.sources = sortedObject(entry.sources);

  return {
    models: sortedObject(models),
    profiles: sortedObject(profiles),
    fetchLog: { generatedAt, accountKind, regions: sortedObject(log) },
  };
}

// --regions で一部のリージョンだけ取り直した結果を、既存の生成物に重ねる (AC-016)。
// previous / next はどちらも normalizeSnapshot の戻り値と同じ形。fetchedRegions はこの回に取得したリージョン。
//
// - fetch-log.json: 取得したリージョンの行だけを差し替え、それ以外 (denied の行を含む) はそのまま残す (D-003)
// - models.json / profiles.json: 取得したリージョンの availability / sources をいったん外し、この回の結果を入れる。
//   取得したリージョンから消えたモデルはそのリージョンだけを失い、どのリージョンにも残らなければ行ごと消える
// - モデル・プロファイルの属性 (name など) はこの回に現れたものは新しい値、現れなかったものは前回の値
// - releasedAt は取得したリージョンの中での最も早い値と前回の値の早い方。ただし model-policies.json の
//   release があればその日付を使う (normalizeSnapshot と同じ優先順)
// - generatedAt は「生成物に含まれるリージョンのうち最も古い取得の時刻」。取得していないリージョンが
//   1 つでも残れば前回の値を引き継ぎ、全リージョンを取り直したときだけこの回の値にする
export function mergeSnapshot({ previous, next, fetchedRegions, modelPolicies = {} }) {
  const fetched = new Set(fetchedRegions);
  const keepOthers = (byRegion) =>
    Object.fromEntries(Object.entries(byRegion ?? {}).filter(([region]) => !fetched.has(region)));

  const models = {};
  for (const [modelId, entry] of Object.entries(previous?.models ?? {})) {
    models[modelId] = { ...entry, availability: keepOthers(entry.availability) };
  }
  for (const [modelId, entry] of Object.entries(next?.models ?? {})) {
    const before = models[modelId];
    const override = modelPolicies.models?.[modelId]?.release?.date;
    const dates = [before?.releasedAt, entry.releasedAt].filter(Boolean).sort();
    models[modelId] = {
      ...entry,
      releasedAt: override ? entry.releasedAt : (dates[0] ?? null),
      availability: { ...(before?.availability ?? {}), ...entry.availability },
    };
  }
  for (const [modelId, entry] of Object.entries(models)) {
    if (Object.keys(entry.availability).length === 0) delete models[modelId];
    else entry.availability = sortedObject(entry.availability);
  }

  const profiles = {};
  for (const [profileId, entry] of Object.entries(previous?.profiles ?? {})) {
    profiles[profileId] = { ...entry, sources: keepOthers(entry.sources) };
  }
  for (const [profileId, entry] of Object.entries(next?.profiles ?? {})) {
    profiles[profileId] = { ...entry, sources: { ...(profiles[profileId]?.sources ?? {}), ...entry.sources } };
  }
  for (const [profileId, entry] of Object.entries(profiles)) {
    if (Object.keys(entry.sources).length === 0) delete profiles[profileId];
    else entry.sources = sortedObject(entry.sources);
  }

  const regions = sortedObject({ ...keepOthers(previous?.fetchLog?.regions), ...(next?.fetchLog?.regions ?? {}) });
  const allFetched = Object.keys(regions).every((region) => fetched.has(region));
  const generatedAt = allFetched ? next?.fetchLog?.generatedAt ?? null : previous?.fetchLog?.generatedAt ?? next?.fetchLog?.generatedAt ?? null;

  return {
    models: sortedObject(models),
    profiles: sortedObject(profiles),
    fetchLog: { generatedAt, accountKind: next?.fetchLog?.accountKind ?? null, regions },
  };
}

// 安全弁 (AC-015): 書き出してはいけない結果なら理由の文字列を、書いてよければ null を返す。
// SSO のトークン切れなどで全リージョンが失敗したときや、取得の不具合でモデルが激減したときに、
// 欠けた生成物を公開しないため。PRICE-001 の checkPriceGuard と同じ形にしてある。
//
// - fetchedLog はこの回に取得したリージョンだけの fetch-log (マージ前)。status: "ok" が 1 件も無ければ止める
// - モデル数は、前回の models.json と、これから書く models.json (マージ後) を比べる。
//   部分取得でも生成物全体どうしを比べるので、取得したリージョンの件数と全体の件数を比べることはない
// - 前回が無ければ (初回) モデル数の比較はしない
export function checkSnapshotGuard({ previousModels, models, fetchedLog }) {
  const statuses = Object.values(fetchedLog?.regions ?? {}).map((entry) => entry?.status);
  if (!statuses.includes("ok")) {
    return `status: "ok" のリージョンが 1 件もありません (${statuses.length} 件中)。SSO のトークン切れなどで取得できていない可能性があるので、生成物を書きません (DATA-001 AC-015)`;
  }
  const before = Object.keys(previousModels ?? {}).length;
  const after = Object.keys(models ?? {}).length;
  if (before > 0 && after * 2 < before) {
    return `モデル数が前回の ${before} から ${after} に減りました (半分未満)。取得の不具合の可能性があるので、生成物を書きません (DATA-001 AC-015)`;
  }
  return null;
}
