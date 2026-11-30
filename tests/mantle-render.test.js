// MANTLE-001 の描画 (jsdom)。エンドポイント行・注記・Mantle 列・詳細パネルの接続先節。
import { describe, it, expect, beforeEach } from "vitest";
import { mountFixtureApp, $, regionNotes, columnKeys } from "./app-harness.js";
import { mountTableView } from "../src/scripts/table-view.js";
import { TOKYO, NON_MANTLE_REGION } from "./fixtures/bedrock-fixture.js";

const MANTLE_MODEL = "nvidia.nemotron-nano-12b-v2"; // docs で mantle 対応
const RUNTIME_ONLY = "anthropic.claude-sonnet-4-5-20250929-v1:0"; // docs で mantle 非対応

let app;
beforeEach(() => {
  app = mountFixtureApp();
});

describe("AC-001 Mantle 提供リージョンのエンドポイント", () => {
  it("起点が東京なら bedrock-mantle.ap-northeast-1.api.aws がコピーボタン付きで出る", () => {
    expect(app.view.getRegion()).toBe(TOKYO);
    expect($("#mantle-endpoint-value").textContent).toBe("bedrock-mantle.ap-northeast-1.api.aws");
    expect($("#mantle-endpoint-value").hidden).toBe(false);
    expect($("#mantle-endpoint-copy").hidden).toBe(false);
    expect($("#mantle-endpoint-label").textContent).toBe("Mantle:");
    // 起点を切り替えると Mantle の FQDN も切り替わる。
    app.view.setRegion("us-east-1");
    expect($("#mantle-endpoint-value").textContent).toBe("bedrock-mantle.us-east-1.api.aws");
  });
});

describe("AC-002 Mantle 提供外のリージョン", () => {
  beforeEach(() => {
    app.view.setRegion(NON_MANTLE_REGION);
  });

  it("「Mantle: このリージョンでは提供なし」とだけ出て、FQDN もコピーボタンも出さない", () => {
    expect($("#mantle-endpoint-label").textContent).toBe("Mantle: このリージョンでは提供なし");
    expect($("#mantle-endpoint-value").textContent).toBe("");
    expect($("#mantle-endpoint-value").hidden).toBe(true);
    expect($("#mantle-endpoint-copy").hidden).toBe(true);
    expect($("#mantle-endpoint-line").textContent).not.toContain(".api.aws");
    // AC-004: cross-region inference が使えない注記は、提供外のリージョンでも消えない。
    expect($("#mantle-no-cris").textContent).toContain("cross-region inference");
  });
});

describe("AC-004 cross-region inference が使えない注記", () => {
  it("エンドポイント行の近くに 1 行で出る", () => {
    const note = $("#mantle-no-cris");
    expect(note).not.toBeNull();
    expect(note.textContent).toBe(
      "Mantle では地理圏・全世界への振り分け（cross-region inference）は使えません",
    );
    // 接続先の表示と同じ枠の中にある。
    expect($("#source-bar").contains(note)).toBe(true);
  });
});

describe("AC-005 詳細パネルの接続先 (DETAIL-001 v8 AC-010 の見出し行)", () => {
  const headOf = (modelId) => {
    app.detail.openRow(modelId);
    return document.querySelector(`tr.detail-row[data-model-id="${modelId}"] .head-grid`);
  };
  const mantleItem = (head) => head.querySelector('[data-item="detail.mantleEndpoint"]');

  it("見出し行の 2 項目目が bedrock-runtime、3 項目目が bedrock-mantle", () => {
    const head = headOf(MANTLE_MODEL);
    expect([...head.children].map((item) => item.dataset.item)).toEqual([
      "detail.modelId",
      "detail.runtimeEndpoint",
      "detail.mantleEndpoint",
    ]);
    expect(head.textContent).toContain("bedrock-runtime.ap-northeast-1.amazonaws.com");
    expect(head.textContent).toContain("bedrock-mantle.ap-northeast-1.api.aws");
  });

  it("どちらの項目にも呼べる API が書かれ、mantle の項目には InvokeModel / Converse が無い (AC-005 項目 2 / 3)", () => {
    const head = headOf(MANTLE_MODEL);
    const runtimeApis = head
      .querySelector('[data-item="detail.runtimeEndpoint"] .detail-endpoint-apis').textContent;
    expect(runtimeApis).toContain("InvokeModel");
    expect(runtimeApis).toContain("Converse");
    expect(runtimeApis).toContain("OpenAI Responses");
    expect(runtimeApis).toContain("Anthropic Messages");
    const mantleApis = mantleItem(head).querySelector(".detail-endpoint-apis").textContent;
    expect(mantleApis).toContain("OpenAI Responses");
    expect(mantleApis).toContain("Chat Completions");
    expect(mantleApis).toContain("Anthropic Messages");
    expect(mantleApis).not.toContain("InvokeModel");
    expect(mantleApis).not.toContain("Converse");
  });

  it("Mantle で指定するモデル ID がコピーボタン付きで出て、cross-region inference が使えないことも書かれている", () => {
    // Mantle は一覧の列ではなく詳細で確認する (一覧に Mantle 列は無い)。
    expect(document.querySelector('thead th[data-key="mantle"]')).toBeNull();
    const item = mantleItem(headOf(MANTLE_MODEL));
    const line = item.querySelector(".detail-mantle-model-id");
    expect(line.textContent).toContain(MANTLE_MODEL);
    expect(line.querySelector(".copy-btn").dataset.copy).toBe(MANTLE_MODEL);
    expect(item.querySelector(".detail-mantle-no-cris").textContent).toContain("cross-region inference");
  });

  it("mantle 非対応モデルでは ID の代わりに理由を出す", () => {
    const item = mantleItem(headOf(RUNTIME_ONLY));
    expect(item.querySelector(".detail-mantle-none").textContent).toBe(
      "このモデルは bedrock-mantle では提供されていません",
    );
    expect(item.querySelector(".detail-mantle-model-id .copy-btn")).toBeNull();
  });

  it("Mantle 提供外のリージョンでは 3 項目目ごと出さない", () => {
    app.view.setRegion(NON_MANTLE_REGION);
    const head = headOf(MANTLE_MODEL);
    expect(mantleItem(head)).toBeNull();
    expect(head.textContent).not.toContain(".api.aws");
    // bedrock-runtime の項目は残る（FQDN と呼べる API の両方）。
    expect(head.querySelector(".detail-endpoint-value").textContent).toBe(
      "bedrock-runtime.ap-northeast-3.amazonaws.com",
    );
    expect(head.querySelector(".detail-endpoint-apis").textContent).toContain("InvokeModel");
  });
});

describe("AC-006 出典リンク", () => {
  it("詳細パネルの接続先節に転記元 docs へのリンクがある", () => {
    app.detail.openRow(MANTLE_MODEL);
    const link = document.querySelector(".head-grid .detail-mantle-source .doc-link");
    expect(link.href).toBe(
      "https://docs.aws.amazon.com/bedrock/latest/userguide/models-endpoint-availability.html",
    );
    expect(link.rel).toBe("noreferrer");
  });
});

describe("AC-007 mantle データが無いとき", () => {
  it("エンドポイント行は「提供なし」で、比較表は列を欠かさず描画される", () => {
    // mantle を渡さずに組み立て直す (データが用意されていない状態)。
    const host = document.createElement("main");
    document.body.replaceChildren(host);
    const view = mountTableView({
      host,
      models: app.snapshot.models,
      profiles: app.snapshot.profiles,
      fetchLog: app.snapshot.fetchLog,
      regionNotes,
      // mantle は渡さない
    });
    expect(view.getRegion()).toBe(TOKYO);
    expect(host.querySelector("#mantle-endpoint-label").textContent).toBe(
      "Mantle: このリージョンでは提供なし",
    );
    // 列の数は直書きせずヘッダから数える。各行はヘッダと同じ数のセルを持つ。
    const columns = columnKeys(host.querySelector("#models-table table")).length;
    expect(columns).toBeGreaterThan(0);
    const rows = host.querySelectorAll("tbody tr[data-model-id]");
    expect(rows.length).toBeGreaterThan(0);
    for (const tr of rows) {
      expect([...tr.children], tr.dataset.modelId).toHaveLength(columns);
    }
  });
});
