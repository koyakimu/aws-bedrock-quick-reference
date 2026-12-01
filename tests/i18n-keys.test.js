// @vitest-environment node
// I18N-001 AC-007: 辞書のキー一致。
// 検査対象は SUPPORTED_LANGS / LANGUAGES から生成する。言語を足しても
// このファイルは書き換えなくてよい (D-006)。
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SUPPORTED_LANGS, dictionaries } from "../src/scripts/i18n.js";
import { MODALITIES } from "../src/scripts/filter-model.mjs";
import regionNotes from "../data/region-notes.json";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

// 辞書はネストしたプレーンオブジェクト。i18n.js が "footnote.sources" のように
// ドット区切りで引くので、比較の単位は葉のドット付きパスにする。
function collectKeys(obj, prefix = "") {
  return Object.entries(obj).flatMap(([key, value]) => {
    const path = prefix + key;
    const isPlainObject = value !== null && typeof value === "object" && !Array.isArray(value);
    return isPlainObject ? collectKeys(value, path + ".") : [path];
  });
}

const keySet = (dict) => new Set(collectKeys(dict));
const valueAt = (dict, path) => path.split(".").reduce((acc, key) => acc?.[key], dict);
const missingFrom = (reference, target) => [...reference].filter((key) => !target.has(key)).sort();

describe("AC-007 i18n キー一致", () => {
  it("全ての葉が空でない文字列", () => {
    for (const lang of SUPPORTED_LANGS) {
      for (const path of collectKeys(dictionaries[lang])) {
        const value = valueAt(dictionaries[lang], path);
        expect(typeof value, `${lang}.${path} must be a string`).toBe("string");
        expect(value.length, `${lang}.${path} must not be empty`).toBeGreaterThan(0);
      }
    }
  });

  it("全ての辞書のキー集合が完全に一致する (過不足ゼロ)", () => {
    const sets = Object.fromEntries(
      SUPPORTED_LANGS.map((lang) => [lang, keySet(dictionaries[lang])]),
    );

    const problems = [];
    for (const [langA, setA] of Object.entries(sets)) {
      for (const [langB, setB] of Object.entries(sets)) {
        if (langA === langB) continue;
        const missing = missingFrom(setA, setB);
        if (missing.length > 0) {
          problems.push(
            `${langB} is missing ${missing.length} key(s) present in ${langA}:\n    ${missing.join("\n    ")}`,
          );
        }
      }
    }

    expect(problems.join("\n\n"), "i18n dictionaries are out of sync").toBe("");
  });

});

// 画面のコードが文字列の直書きで引くキー。手書きの一覧を持たず、src を走査して集める。
// 拾うのは t("...") と、data-i18n / data-i18n-title / data-i18n-aria-label の値
// (HTML の属性と、JS の setAttribute("data-i18n", "...") の両方)。
// t() に渡す前に変数へ置くキー (labelKey: "table.provider" / headItem("detail.modelId") など) も拾うため、
// 辞書の最上位の名前 (table / detail / ...) で始まるドット区切りの文字列リテラルも対象にする。
// t(`value.only.${x}`) のように組み立てるキーは拾えないので、この検査の対象外。
// JS は i18n.js の t を import しているファイルだけを見る (t を持たないファイルは辞書を引かない)。
// 画面の装飾 (presentation.js / region-overview.js / table-scroll.js) も i18n.js の t を通すので走査に入る。
const SOURCE_FILES = [
  ...readdirSync(join(ROOT, "src", "scripts"))
    .filter((name) => /\.m?js$/.test(name))
    .map((name) => join("src", "scripts", name)),
  join("src", "index.html"),
];
const IMPORTS_I18N_T = /import\s*\{[^}]*\bt\b[^}]*\}\s*from\s*["']\.\/i18n\.js["']/;
const T_CALL = /\bt\(\s*(["'`])([^"'`$]+)\1/g;
const NAMESPACES = new Set(Object.keys(dictionaries[SUPPORTED_LANGS[0]]));
const DOTTED_LITERAL = /(["'`])([a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)+)\1/g;
const DATA_I18N_PATTERNS = [
  /data-i18n(?:-[a-z-]+)?\s*=\s*(["'])([^"']+)\1/g,
  /setAttribute\(\s*["']data-i18n(?:-[a-z-]+)?["']\s*,\s*(["'`])([^"'`$]+)\1/g,
];
function literalKeysInSource() {
  const found = new Map();
  for (const file of SOURCE_FILES) {
    const text = readFileSync(join(ROOT, file), "utf8");
    const usesT = IMPORTS_I18N_T.test(text);
    const patterns = usesT ? [T_CALL, DOTTED_LITERAL, ...DATA_I18N_PATTERNS] : DATA_I18N_PATTERNS;
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        if (pattern === DOTTED_LITERAL && !NAMESPACES.has(match[2].split(".")[0])) continue;
        if (!found.has(match[2])) found.set(match[2], new Set());
        found.get(match[2]).add(file);
      }
    }
  }
  return found;
}

describe("欠けてはいけないキー", () => {
  it("src が直書きで引くキーを、全ての辞書が持っている (欠けると画面にキー名が出る、AC-009)", () => {
    const used = literalKeysInSource();
    // 走査が空振りしていないこと (パターンが壊れると何も拾わずに通ってしまう)
    expect(used.has("app.title")).toBe(true);
    expect(used.size).toBeGreaterThan(50);
    for (const lang of SUPPORTED_LANGS) {
      const missing = [...used]
        .filter(([key]) => typeof valueAt(dictionaries[lang], key) !== "string")
        .map(([key, files]) => `${key} (${[...files].join(", ")})`);
      expect(missing, `${lang} is missing keys`).toEqual([]);
    }
  });

  // 画面の装飾のファイルが、言語ごとの文言を直書きして辞書を迂回しないこと (issue #37)。
  // 迂回すると、言語を足したときにその文言だけが訳されずに残る。
  it("画面の装飾のファイルは i18n.js の t を通し、文言を直書きしない", () => {
    const DECORATION_FILES = ["presentation.js", "region-overview.js", "table-scroll.js"].map((name) =>
      join("src", "scripts", name),
    );
    const JAPANESE_LITERAL = /(["'`])[^"'`\n]*[぀-ヿ一-鿿][^"'`\n]*\1/;
    const LANG_BRANCH = /documentElement\.lang\s*===|lang\s*===\s*["']en["']/;
    for (const file of DECORATION_FILES) {
      const code = readFileSync(join(ROOT, file), "utf8")
        .split("\n")
        .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
        .join("\n");
      expect(IMPORTS_I18N_T.test(code), `${file} imports t from i18n.js`).toBe(true);
      expect(code, `${file} has no Japanese string literal`).not.toMatch(JAPANESE_LITERAL);
      expect(code, `${file} does not branch on the display language`).not.toMatch(LANG_BRANCH);
    }
    // 移したキーが走査で拾われていること (直書きに戻ると拾われず、上の検査と合わせて落ちる)。
    const used = literalKeysInSource();
    for (const key of ["filter.modelsHeading", "filter.advanced", "table.scroll.label", "table.guide.priceSort", "detail.connection"]) {
      expect(used.has(key), key).toBe(true);
    }
  });

  // 組み立てて引くキーのうち、組み立ての材料がデータやコードにあるもの。
  // geo の other は「どの接頭辞にも属さない」リージョンの受け皿で、辞書にラベルを持たず
  // コードをそのまま出す (FILTER-001 AC-020 / geo-labels.js の labelOr)。ここでは数えない。
  it("modality.<MODALITIES> と geoArea.<region-notes.json の geo (other を除く)> を全ての辞書が持っている", () => {
    const geos = new Set(
      Object.entries(regionNotes)
        .filter(([code]) => code !== "_source")
        .map(([, note]) => note.geo)
        .filter((geo) => geo !== "other"),
    );
    const keys = [...MODALITIES.map((value) => `modality.${value}`), ...[...geos].map((geo) => `geoArea.${geo}`)];
    expect(keys.length).toBeGreaterThan(MODALITIES.length);
    for (const lang of SUPPORTED_LANGS) {
      const missing = keys.filter((key) => typeof valueAt(dictionaries[lang], key) !== "string");
      expect(missing, `${lang} is missing keys`).toEqual([]);
    }
  });

  // D-008: 取得失敗の分類 (cause) はメンテナ向けの情報で、画面には出さない。
  it("cause.* の説明文はどの辞書にも無い", () => {
    for (const lang of SUPPORTED_LANGS) {
      const causeKeys = [...keySet(dictionaries[lang])].filter((key) => key.startsWith("cause."));
      expect(causeKeys, `${lang} must not carry cause.* labels`).toEqual([]);
    }
  });

  it("全てのキーで、置換子 {name} の集合がどの言語でも同じ", () => {
    const placeholders = (text) => [...new Set(String(text ?? "").match(/\{[A-Za-z0-9_]+\}/g) ?? [])].sort();
    const [base, ...others] = SUPPORTED_LANGS;
    const problems = [];
    let withParams = 0;
    for (const path of collectKeys(dictionaries[base])) {
      const expected = placeholders(valueAt(dictionaries[base], path));
      if (expected.length > 0) withParams += 1;
      for (const lang of others) {
        const actual = placeholders(valueAt(dictionaries[lang], path));
        if (actual.join(",") !== expected.join(",")) {
          problems.push(`${path}: ${base} ${expected.join(" ")} / ${lang} ${actual.join(" ")}`);
        }
      }
    }
    // 置換子を使う文が実際にあること (検査が空振りしていないこと)
    expect(withParams).toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });
});
