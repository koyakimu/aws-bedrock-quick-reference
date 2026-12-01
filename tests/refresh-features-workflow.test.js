// @vitest-environment node
// FEATURE-001 / D-016: docs の機能表を週 1 回 (月曜 JST 06:00) 取り直して PR を作るワークフローの定義を検証する。
// 書き込み権限を PR を作る pr ジョブにだけ渡すことを固定する。AWS の認証要素・secrets 参照を持たないこと (D-002)、
// 失敗を握り潰さないこと、action の SHA 固定は deploy-workflow.test.js が全ワークフローを回って見る。
import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseYaml } from "./helpers/mini-yaml.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PATH = join(ROOT, ".github", "workflows", "refresh-features.yml");
const source = readFileSync(PATH, "utf8");
const workflow = parseYaml(source);
// 取得とテストは refresh ジョブ、PR は pr ジョブ (refresh を待つ)。
const steps = workflow.jobs.refresh.steps;
const prSteps = workflow.jobs.pr.steps;
const runs = steps.map((step) => (typeof step.run === "string" ? step.run : ""));
const indexOfRun = (pattern) => runs.findIndex((run) => pattern.test(run));
const prStep = prSteps.find((step) => typeof step.run === "string" && step.run.includes("gh pr create"));
const actionsOf = (jobSteps) =>
  jobSteps.filter((step) => typeof step.uses === "string").map((step) => step.uses.replace(/@.*$/, ""));

describe("mini-yaml のブロックスカラー", () => {
  it("`key: |` を相対インデントを残した複数行の文字列として読む", () => {
    const parsed = parseYaml(["steps:", "  - run: |", "      if a; then", "        b", "      fi", "  - run: c"].join("\n"));
    expect(parsed.steps).toEqual([{ run: "if a; then\n  b\nfi" }, { run: "c" }]);
  });
});

describe("FEATURE-001 定期取得ワークフロー (refresh-features.yml)", () => {
  it("毎週日曜 UTC 21:00 (月曜 JST 06:00) と手動実行で動く", () => {
    expect(workflow.on.schedule[0].cron).toBe("0 21 * * 0");
    expect(workflow.on).toHaveProperty("workflow_dispatch");
  });

  // npm ci と docs の取得 (外部のコードとデータ) に書き込みのトークンを渡さない (Issue #29)。
  it("書き込み (contents / pull-requests) は pr ジョブだけ。取得する refresh ジョブは既定の contents: read", () => {
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(workflow.jobs.refresh.permissions).toBeUndefined();
    expect(workflow.jobs.pr.permissions).toEqual({ contents: "write", "pull-requests": "write" });
    expect(prSteps.some((step) => /npm ci|fetch-bedrock-/.test(String(step.run)))).toBe(false);
  });

  // 版と Node のバージョンは固定しない。上げても不具合にならないため。
  it("使う action は公式 (actions/) の checkout / setup-node / upload-artifact と、pr ジョブの download-artifact だけ", () => {
    expect(actionsOf(steps)).toEqual(["actions/checkout", "actions/setup-node", "actions/upload-artifact"]);
    expect(actionsOf(prSteps)).toEqual(["actions/checkout", "actions/download-artifact"]);
    const setup = steps.find((step) => String(step.uses).startsWith("actions/setup-node@"));
    expect(setup.with.cache).toBe("npm");
  });

  it("npm ci → 取得 → npm test の後に、pr ジョブが refresh の成功を待って PR を作る", () => {
    const ci = indexOfRun(/^npm ci$/);
    const fetch = indexOfRun(/node scripts\/fetch-bedrock-features\.mjs/);
    const test = indexOfRun(/^npm test$/);
    expect(ci).toBeGreaterThanOrEqual(0);
    expect(fetch).toBeGreaterThan(ci);
    expect(test).toBeGreaterThan(fetch);
    expect(workflow.jobs.pr.needs).toBe("refresh");
    expect(prStep).toBeDefined();
  });

  it("取得と PR 本文の日付を JST で揃え、pr ジョブへはジョブの出力で渡す", () => {
    const fetchStep = steps[indexOfRun(/node scripts\/fetch-bedrock-features\.mjs/)];
    expect(fetchStep.run).toContain("TZ=Asia/Tokyo date +%F");
    expect(fetchStep.run).toMatch(/fetch-bedrock-features\.mjs --date "\$DATE"/);
    expect(fetchStep.run).toContain('>> "$GITHUB_ENV"');
    expect(fetchStep.run).toContain('echo "date=$DATE" >> "$GITHUB_OUTPUT"');
    expect(workflow.jobs.refresh.outputs.date).toBe(`\${{ steps.${fetchStep.id}.outputs.date }}`);
    expect(prStep.env.DATE).toBe("${{ needs.refresh.outputs.date }}");
  });

  describe("PR の作り方", () => {
    // secrets 参照を持たないことは deploy-workflow.test.js が全ワークフローを回って見る。
    it("トークンは github.token を GH_TOKEN で渡す", () => {
      expect(prStep.env.GH_TOKEN).toBe("${{ github.token }}");
    });

    it("固定ブランチ bot/refresh-features に data/features.json だけを commit して force push する", () => {
      expect(prStep.env.BRANCH).toBe("bot/refresh-features");
      expect(prStep.run).toContain("git status --porcelain -- data/features.json");
      expect(prStep.run).toContain("git add -- data/features.json");
      expect(prStep.run).not.toMatch(/git add (-A|\.|--all)\b/);
      expect(prStep.run).toContain('git push --force origin "$BRANCH"');
    });

    it("差分が無ければ PR を作らずに成功で終わる", () => {
      const run = prStep.run;
      expect(run.indexOf('echo "no changes"')).toBeLessThan(run.indexOf("git commit"));
      expect(run).toMatch(/echo "no changes"\n\s*exit 0/);
    });

    it("本文は summary.md、無ければ代わりの本文を使う", () => {
      expect(prStep.run).toContain('BODY="data/raw/$DATE/features/summary.md"');
      expect(prStep.run).toContain('if [ ! -f "$BODY" ]; then');
      expect(prStep.run).toContain("$RUNNER_TEMP");
    });

    // 複数の path の共通の親 (data/) が artifact の根になるので、data/ に展開すれば元の場所に戻る。
    it("features.json と summary.md を artifact で pr ジョブへ渡し、data/ に展開する", () => {
      const upload = steps.find((step) => String(step.uses).startsWith("actions/upload-artifact@"));
      const download = prSteps.find((step) => String(step.uses).startsWith("actions/download-artifact@"));
      expect(upload.with.path.split("\n")).toEqual([
        "data/features.json",
        "data/raw/${{ env.DATE }}/features/summary.md",
      ]);
      expect(download.with.name).toBe(upload.with.name);
      expect(download.with.path).toBe("data");
      expect(prSteps.indexOf(download)).toBeLessThan(prSteps.indexOf(prStep));
    });

    describe("本文の 65,536 文字上限への対策", () => {
      const line = prStep.run.split("\n").find((text) => text.startsWith("node -e '"));
      const script = line.slice("node -e '".length, line.indexOf("' ", "node -e '".length));
      const dir = mkdtempSync(join(tmpdir(), "bqr-body-"));
      const shrink = (text) => {
        writeFileSync(join(dir, "in.md"), text);
        execFileSync("node", ["-e", script, join(dir, "in.md"), join(dir, "out.md"), "60000"]);
        return readFileSync(join(dir, "out.md"), "utf8");
      };

      it("切り詰めた本文で PR を作る", () => {
        expect(line).toMatch(/"\$BODY" "\$RUNNER_TEMP\/pr-body-final\.md" 60000$/);
        expect(prStep.run.indexOf(line)).toBeGreaterThan(prStep.run.indexOf('if [ ! -f "$BODY" ]'));
        expect(prStep.run.indexOf(line)).toBeLessThan(prStep.run.indexOf("gh pr create"));
      });

      it("60,000 文字以下はそのまま", () => {
        const text = "あ".repeat(60000);
        expect(shrink(text)).toBe(text);
      });

      it("超えたら先頭 60,000 文字 (コードポイント単位) で切り、末尾に注記を付ける", () => {
        const out = shrink("あ".repeat(59999) + "😀".repeat(10));
        expect(out.startsWith("あ".repeat(59999) + "😀")).toBe(true);
        expect(out).not.toContain("😀😀");
        expect(out.trimEnd().endsWith("(truncated; full summary in workflow artifact)")).toBe(true);
        expect(out.length).toBeLessThan(65536);
      });
    });

    it("開いている PR があれば edit、無ければ create (base は main)", () => {
      expect(prStep.run).toContain('gh pr list --head "$BRANCH" --base main --state open');
      expect(prStep.run).toMatch(/gh pr edit "\$PR" .*--body-file "\$BODY"/);
      expect(prStep.run).toMatch(/gh pr create --head "\$BRANCH" --base main .*--body-file "\$BODY"/);
    });
  });

  it("concurrency で同時実行を避け、進行中の実行を切らない", () => {
    expect(workflow.concurrency.group).toBe("refresh-features");
    expect(workflow.concurrency["cancel-in-progress"]).toBe(false);
  });
});
