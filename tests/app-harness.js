// 結合テスト (jsdom) 用の組み立てヘルパー。
// 本物の window.location / history は書き換えられないので、偽物を差し込む。
import { vi } from "vitest";
import { mountApp } from "../src/scripts/app.js";
import { initI18n } from "../src/scripts/i18n.js";
import {
  buildSnapshot,
  buildOverrides,
  buildPrices,
  regionNotes,
} from "./fixtures/bedrock-fixture.js";
import mantle from "../data/mantle.json";
import { resetRememberedLane } from "../src/scripts/detail-view.js";

export const BASE_URL = "https://koyakimu.github.io/aws-bedrock-quick-reference/";

export function fakeLocation(search = "") {
  return {
    href: `${BASE_URL}${search}`,
    pathname: "/aws-bedrock-quick-reference/",
    search,
  };
}

export function fakeHistory(loc) {
  return {
    state: null,
    replaceState: vi.fn((state, _title, url) => {
      loc.href = new URL(url, BASE_URL).toString();
      loc.search = new URL(url, BASE_URL).search;
    }),
    pushState: vi.fn(),
  };
}

/**
 * fixture のスナップショットで画面一式を組み立てる。
 * extraProfiles を渡すと profiles.json に足した状態で組み立てられる
 * (未知の接頭辞の扱いを確かめるため。DATA-001 AC-013 / FILTER-001 AC-020)。
 */
export function mountFixtureApp({
  search = "",
  overrides,
  prices,
  lang = "ja-JP",
  extraProfiles = null,
  regionNotes: notes = regionNotes,
  getView,
  setView,
  // 取得の記録の差し替え (REGIONS-001 AC-007 / AC-014)。関数なら snapshot のものを渡す。
  fetchLog,
  // FEATURE-001 の機能表。省くと {} (機能列なし) で組み立てる。
  features,
  // FLOW-001 AC-006 のモデル別の保存。省くと {} (注記なし) で組み立てる。
  policies,
} = {}) {
  Object.defineProperty(navigator, "language", { value: lang, configurable: true });
  document.body.innerHTML = '<main id="main"></main>';
  localStorage.clear();
  // DETAIL-001 AC-020 のレーンの記憶はモジュールのメモリなので、組み立てのたびに戻す。
  resetRememberedLane();
  initI18n();

  const snapshot = buildSnapshot();
  const loc = fakeLocation(search);
  const hist = fakeHistory(loc);
  const app = mountApp({
    host: document.getElementById("main"),
    models: snapshot.models,
    profiles: extraProfiles ? { ...snapshot.profiles, ...extraProfiles } : snapshot.profiles,
    fetchLog:
      typeof fetchLog === "function"
        ? fetchLog(snapshot.fetchLog)
        : (fetchLog ?? snapshot.fetchLog),
    regionNotes: notes,
    overrides: overrides ?? {},
    mantle,
    prices: prices ?? buildPrices(),
    features: features ?? {},
    policies: policies ?? {},
    location: loc,
    history: hist,
    getView,
    setView,
  });
  return { ...app, location: loc, history: hist, snapshot };
}

export { buildOverrides, buildPrices, regionNotes, mantle };

// --- ビュータブと行列 (REGIONS-001) ---
export const viewTab = (view) => document.querySelector(`nav.tabs .tab[data-view="${view}"]`);
export const matrixHeadRows = () => [...document.querySelectorAll("#regions-matrix thead tr")];
export const matrixBodyRows = () => [...document.querySelectorAll("#regions-matrix tbody tr")];
export const matrixRegionHeads = () =>
  [...(matrixHeadRows()[1]?.children ?? [])].map((th) => th.querySelector(".rg-code")?.textContent);
export const matrixCells = (rowIndex = 0) =>
  [...(matrixBodyRows()[rowIndex]?.querySelectorAll("td.mx") ?? [])];

// --- DOM の取り回し ---
export const bodyRows = () =>
  [...document.querySelectorAll("tbody tr[data-model-id]")].filter(
    (tr) => !tr.classList.contains("detail-row"),
  );
export const modelIds = () => bodyRows().map((tr) => tr.dataset.modelId);
export const rowFor = (modelId) =>
  bodyRows().find((tr) => tr.dataset.modelId === modelId) ?? null;
export const cells = (tr) => [...tr.children];

// --- 列をキーで引く補助 ---
// 表のセル (<td>) は data-key を持たないので、ヘッダの th[data-key] の並びから列の位置を決める。
// 列番号 (cells(row)[6] など) で引くと、列を 1 つ足しただけで無関係なテストが落ちる。
// 列グループの見出し (data-key を持たない th) は数えないので、ヘッダが 1 段でも 2 段でも同じ結果になる。
// キー: provider / name / capability / inRegion / geo / global / priceInput / priceOutput / feature:<key>:<runtime|mantle>
export function columnKeys(table = document.querySelector("#models-table table")) {
  return [...table.querySelectorAll("thead th[data-key]")].map((th) => th.dataset.key);
}

/** 行 (tr かモデル ID) の、列 key のセル (td[data-key])。列が無ければ、ある列を挙げて失敗する。 */
export function cellOf(rowOrId, key) {
  const tr = typeof rowOrId === "string" ? rowFor(rowOrId) : rowOrId;
  if (!tr) throw new Error(`行がありません: ${rowOrId}`);
  const cell = [...tr.children].find((td) => td.dataset.key === key);
  if (!cell) throw new Error(`列 "${key}" がありません (ある列: ${columnKeys(tr.closest("table")).join(", ")})`);
  return cell;
}

/** 列 key のヘッダセル。 */
export const headerOf = (key, table = document.querySelector("#models-table table")) =>
  [...table.querySelectorAll("thead th[data-key]")].find((th) => th.dataset.key === key) ?? null;

/** 価格セルを部品ごとに読む。連結した文字列 ("Global$3.00") で比べないため。 */
export function priceParts(cell) {
  const text = (selector) => cell.querySelector(selector)?.textContent ?? null;
  return {
    label: text(".comparison-price-label"),
    value: text(".price-value"),
    notes: [...cell.querySelectorAll(".comparison-price-region")].map((node) => node.textContent),
  };
}
export const $ = (selector) => document.querySelector(selector);

export function setSelect(id, values) {
  const select = document.getElementById(id);
  for (const option of select.options) option.selected = values.includes(option.value);
  select.dispatchEvent(new Event("change"));
  return select;
}

export function setSearch(value) {
  const input = document.getElementById("filter-q");
  input.value = value;
  input.dispatchEvent(new Event("input"));
  return input;
}

export function setCheckbox(id, checked) {
  const box = document.getElementById(id);
  box.checked = checked;
  box.dispatchEvent(new Event("change"));
  return box;
}

// --- カスタムのリージョン複数選択 (FILTER-001 AC-012 〜 AC-017) ---
export const customBox = (code) => document.getElementById(`filter-custom-${code}`);

export function checkCustomRegion(code, checked = true) {
  const box = customBox(code);
  box.checked = checked;
  box.dispatchEvent(new Event("change"));
  return box;
}

export function customGroup(geo) {
  return document.querySelector(`#filter-custom-groups .filter-custom-group[data-geo="${geo}"]`);
}
