/**
 * モデル別の不正利用検知の保存 (FLOW-001 AC-006)。キーはモデル ID との完全一致だけ。
 * プロファイル ID やモデルの系列名では一致させない。文言は呼び出し側が辞書で組み立てる。
 */
export function retentionNotice(modelId, policies) {
  const policy = policies?.models?.[modelId]?.abuseDetectionRetention;
  if (!policy) return null;
  return {
    traffic: policy.traffic,
    maxDays: policy.maxDays,
    exception: policy.exception ?? null,
    sourceUrl: policy.sourceUrl,
    verifiedAt: policy.verifiedAt,
  };
}
