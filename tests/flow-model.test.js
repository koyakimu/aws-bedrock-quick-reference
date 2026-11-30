// @vitest-environment node
// ファイル本文を読む検査があるので node 環境で走らせる。
// FLOW-001 の純関数側 (推論先の国内 / 国外の切り分け) と、図のコードの検査。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { splitDestinations } from "../src/scripts/flow-model.mjs";
import { regionNotes, regionNotesWithoutCountry, TOKYO } from "./fixtures/bedrock-fixture.js";

const APAC = [
  "ap-northeast-1",
  "ap-northeast-2",
  "ap-northeast-3",
  "ap-south-1",
  "ap-south-2",
  "ap-southeast-1",
  "ap-southeast-2",
  "ap-southeast-4",
];

describe("AC-004 推論先の国内 / 国外", () => {
  it("起点の country で切り分け、件数を返す", () => {
    const split = splitDestinations(APAC, { origin: TOKYO, regionNotes });
    expect(split.countryKnown).toBe(true);
    expect(split.domestic.map((place) => place.code)).toEqual(["ap-northeast-1", "ap-northeast-3"]);
    expect(split.foreign).toHaveLength(6);
  });

  it("起点が先頭に来る", () => {
    const split = splitDestinations(APAC, { origin: TOKYO, regionNotes });
    expect(split.domestic[0].isOrigin).toBe(true);
  });

  it("国外 0 件でも落ちない", () => {
    const split = splitDestinations(["ap-northeast-1", "ap-northeast-3"], {
      origin: TOKYO,
      regionNotes,
    });
    expect(split.foreign).toEqual([]);
    expect(split.domestic).toHaveLength(2);
  });

  it("起点の country が分からないときは切り分けない", () => {
    const split = splitDestinations(APAC, {
      origin: TOKYO,
      regionNotes: regionNotesWithoutCountry(),
    });
    expect(split.countryKnown).toBe(false);
    expect(split.domestic).toEqual([]);
    expect(split.foreign).toEqual([]);
    expect(split.rest).toHaveLength(8);
  });

  it("空配列でも例外にならない", () => {
    expect(splitDestinations([], { origin: TOKYO, regionNotes }).all).toEqual([]);
    expect(splitDestinations(undefined, { origin: TOKYO, regionNotes }).all).toEqual([]);
  });
});

// --- ソースの検査 ---------------------------------------------------------
const read = (path) =>
  readFileSync(fileURLToPath(new URL(`../src/scripts/${path}`, import.meta.url)), "utf8");
const withoutComments = (code) =>
  code
    // 説明のコメントは日本語で書く。検査対象はコードの本体だけ。
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("AC-009 図の文字列は辞書経由", () => {
  it("図を組み立てるコードに日本語の直書きが無い (コメントを除く)", () => {
    for (const path of ["region-map.js", "flow-model.mjs", "model-policy.mjs"]) {
      expect(withoutComments(read(path)), path).not.toMatch(/[\u3040-\u30ff\u4e00-\u9faf]/);
    }
  });
});

describe("DETAIL-001 AC-022 パネルは cause の経路を持たない (D-008)", () => {
  it("パネルと図のコードに cause も fetchLog も現れない", () => {
    for (const path of ["detail-view.js", "detail-model.mjs", "region-map.js", "flow-model.mjs"]) {
      const source = read(path);
      expect(source, path).not.toMatch(/\bcause\b/);
      expect(source, path).not.toContain("fetchLog");
    }
  });
});
