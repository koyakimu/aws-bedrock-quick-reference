// 推論先を起点の国の内 / 外に切り分ける純関数 (FLOW-001 AC-004 / DETAIL-001 AC-014・AC-019)。
// DOM も i18n も知らない。表示名は region-notes.json から引く。

function placeName(regionNotes, code, lang) {
  const name = regionNotes?.[code]?.[lang];
  return typeof name === "string" && name.length > 0 ? name : code;
}

/**
 * 推論先を起点の国の内 / 外に切り分ける (AC-004)。
 * 起点の `country` が分からないときは切り分けず、countryKnown: false で全件を rest に入れる
 * (TABLE-001 AC-004 と同じ方針。判断材料が無いのに国内 / 国外を決めない)。
 * 並びは 起点 → それ以外を表示名の昇順。
 */
export function splitDestinations(destinations, { origin, regionNotes, lang = "ja" } = {}) {
  const originCountry = regionNotes?.[origin]?.country ?? null;
  const places = [...new Set(destinations ?? [])]
    .map((code) => ({
      code,
      name: placeName(regionNotes, code, lang),
      country: regionNotes?.[code]?.country ?? null,
      isOrigin: code === origin,
    }))
    .sort(
      (a, b) =>
        Number(b.isOrigin) - Number(a.isOrigin) ||
        a.name.localeCompare(b.name, lang) ||
        a.code.localeCompare(b.code),
    );

  if (originCountry == null) {
    return { countryKnown: false, domestic: [], foreign: [], rest: places, all: places };
  }
  return {
    countryKnown: true,
    domestic: places.filter((place) => place.country === originCountry),
    foreign: places.filter((place) => place.country !== originCountry),
    rest: [],
    all: places,
  };
}
