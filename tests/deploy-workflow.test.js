// @vitest-environment node
// DEPLOY-001 AC-004 / AC-005 / AC-006 / AC-008: 公開用ワークフローの定義を検証する。
// YAML は依存を増やさない (D-001) ため tests/helpers/mini-yaml.js の極小パーサで読む。
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseYaml } from "./helpers/mini-yaml.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WORKFLOW_DIR = join(ROOT, ".github", "workflows");
const DEPLOY_PATH = join(WORKFLOW_DIR, "deploy.yml");
const source = readFileSync(DEPLOY_PATH, "utf8");

const workflow = parseYaml(source);
const steps = workflow.jobs.build.steps;
const runs = steps.filter((step) => typeof step.run === "string").map((step) => step.run);

// .github/workflows/ の全 YAML。ワークフローを足しても同じ規則が当たるように、ファイル名を固定しない。
const workflowFiles = readdirSync(WORKFLOW_DIR).filter((name) => /\.ya?ml$/.test(name));
const allWorkflows = workflowFiles.map((name) => {
  const text = readFileSync(join(WORKFLOW_DIR, name), "utf8");
  const parsed = parseYaml(text);
  const allSteps = Object.values(parsed.jobs ?? {}).flatMap((job) => job.steps ?? []);
  return { name, text, parsed, steps: allSteps };
});
// docs の機能表を取り直す定期実行だけは、意図してデータを取得する (FEATURE-001 / D-016)。
const FETCHING_WORKFLOWS = ["refresh-features.yml"];

describe("DEPLOY-001 公開用ワークフロー", () => {
  it("パーサが期待どおりの骨格を読めている", () => {
    expect(Object.keys(workflow.jobs).sort()).toEqual(["build", "deploy"]);
    expect(workflow.on).toHaveProperty("workflow_dispatch");
    expect(workflow.on.push.branches).toEqual(["main"]);
  });

  describe("AC-001 npm ci → npm test → npm run build → upload/deploy の順", () => {
    it("run ステップの並びが仕様どおり", () => {
      expect(runs).toEqual(["npm ci", "npm test", "npm run build"]);
    });

    it("upload-pages-artifact が dist を、deploy ジョブが build を待って公開する", () => {
      const upload = steps.find((step) => String(step.uses).startsWith("actions/upload-pages-artifact"));
      expect(upload.with.path).toBe("dist");
      expect(steps.indexOf(upload)).toBe(steps.length - 1);
      expect(workflow.jobs.deploy.needs).toBe("build");
      expect(workflow.jobs.deploy.environment.name).toBe("github-pages");
      expect(workflow.jobs.deploy.steps.some((step) => String(step.uses).startsWith("actions/deploy-pages"))).toBe(true);
    });

  });

  describe("AC-004 CI に AWS 認証情報を置かない", () => {
    const forbidden = [
      "aws-actions/",
      "AWS_ACCESS_KEY",
      "AWS_SECRET_ACCESS_KEY",
      "AWS_SESSION_TOKEN",
      "role-to-assume",
      "aws sso login",
      "configure-aws-credentials",
    ];

    it(".github/workflows/ のどの YAML にも AWS の認証要素が無い", () => {
      expect(workflowFiles).toContain("deploy.yml");
      for (const { name, text } of allWorkflows) {
        for (const needle of forbidden) {
          expect(text, `${name} に ${needle} が含まれている`).not.toContain(needle);
        }
        expect(text, `${name} に AWS_ 環境変数がある`).not.toMatch(/\bAWS_[A-Z_]+\b/);
        expect(text, `${name} に secrets 参照がある`).not.toMatch(/secrets\./);
      }
    });

    it("CI でデータを取得しない (fetch スクリプトも aws CLI も呼ばず、公式の actions/ だけを使う)", () => {
      const checked = allWorkflows.filter(({ name }) => !FETCHING_WORKFLOWS.includes(name));
      expect(checked.map(({ name }) => name)).toEqual(expect.arrayContaining(["deploy.yml", "pr-preview.yml"]));
      for (const { name, text, steps: workflowSteps } of checked) {
        const workflowRuns = workflowSteps.filter((step) => typeof step.run === "string").map((step) => step.run);
        expect(workflowRuns.join("\n"), name).not.toMatch(/fetch-bedrock-|aws\s/);
        expect(text, name).not.toContain("data/raw");
        for (const step of workflowSteps) {
          if (typeof step.uses === "string") expect(step.uses, name).toMatch(/^actions\//);
        }
      }
    });
  });

  describe("AC-005 権限の最小化", () => {
    it("既定は contents: read だけで、Pages の書き込みは deploy ジョブにだけ渡す", () => {
      expect(workflow.permissions).toEqual({ contents: "read" });
      expect(workflow.jobs.build.permissions).toBeUndefined();
      expect(workflow.jobs.deploy.permissions).toEqual({ pages: "write", "id-token": "write" });
    });

    // ジョブの permissions は既定を置き換えるので、書き込みは必ずジョブ単位で付ける。
    it("どのワークフローも最上位の permissions は contents: read だけ", () => {
      for (const { name, parsed } of allWorkflows) {
        expect(parsed.permissions, name).toEqual({ contents: "read" });
      }
    });

    // タグは付け替えられるので、action はコミット SHA で固定し、版は行末のコメントに残す (Issue #29)。
    it("どのワークフローも uses: を 40 桁のコミット SHA に固定し、版をコメントに残している", () => {
      for (const { name, text, steps: workflowSteps } of allWorkflows) {
        const lines = text.split("\n").filter((line) => /^\s*(- )?uses:/.test(line));
        expect(lines.length, name).toBeGreaterThan(0);
        for (const line of lines) {
          expect(line, name).toMatch(/uses: [\w.-]+\/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
        }
        // パーサがコメントを落とし、SHA までを uses の値として読めている。
        const uses = workflowSteps.filter((step) => step.uses !== undefined).map((step) => step.uses);
        expect(uses, name).toHaveLength(lines.length);
        for (const action of uses) expect(action, name).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
      }
    });
  });

  // deploy ジョブが build の成功を待つことは AC-001 の upload / deploy のテストが見る。
  describe("AC-006 テストが落ちたら公開しない (全ワークフロー共通)", () => {
    // deploy は公開を、pr-preview は artifact を、refresh-features は PR を、失敗した後に作らない。
    it("どのワークフローも continue-on-error / always() / ステップの if で失敗を握り潰していない", () => {
      expect(workflowFiles.length).toBeGreaterThan(0);
      for (const { name, text, steps: workflowSteps } of allWorkflows) {
        expect(text, name).not.toContain("continue-on-error");
        expect(text, name).not.toMatch(/always\(\)/);
        for (const step of workflowSteps) expect(step.if, name).toBeUndefined();
      }
    });
  });

  describe("AC-008 生データを混ぜない", () => {
    it("data/raw を触るステップが無い", () => {
      expect(source).not.toContain("data/raw");
    });

    it("concurrency は pages グループで、進行中の deploy を切らない", () => {
      expect(workflow.concurrency.group).toBe("pages");
      expect(workflow.concurrency["cancel-in-progress"]).toBe(false);
    });
  });
});
