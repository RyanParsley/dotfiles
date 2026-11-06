import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import guard, { applyEdits, fileSizeDecision, MAX_LINES } from "../extensions/file-size-guard.ts";

const lines = (count: number): string => "x\n".repeat(count - 1) + "x";

describe("fileSizeDecision", () => {
  it("allows code that stays at or under the limit", () => {
    assert.deepEqual(fileSizeDecision("src/a.ts", lines(10), lines(MAX_LINES)), { kind: "allow" });
  });

  it("blocks an edit that grows code past the limit", () => {
    const decision = fileSizeDecision("src/a.ts", lines(MAX_LINES), lines(MAX_LINES + 1));
    assert.equal(decision.kind, "block");
    assert.match(decision.kind === "block" ? decision.reason : "", /grow src\/a\.ts past 300 lines/);
  });

  it("blocks creating a new code file over the limit", () => {
    assert.equal(fileSizeDecision("src/new.ts", null, lines(MAX_LINES + 1)).kind, "block");
  });

  it("asks before editing code that was already over the limit, whatever the edit does", () => {
    for (const after of [lines(MAX_LINES + 50), lines(MAX_LINES + 5), lines(10)]) {
      const decision = fileSizeDecision("src/big.ts", lines(MAX_LINES + 20), after);
      assert.equal(decision.kind, "ask");
      assert.match(decision.kind === "ask" ? decision.reason : "", /already 320 lines/);
    }
  });

  it("never limits tests or test support", () => {
    const big = lines(MAX_LINES * 3);
    for (const path of [
      "libs/a/a.component.spec.ts", "libs/a/a.component.cy.ts", "libs/a/integration/a.test.ts",
      "libs/a/cypress/support/mount.ts", "libs/a-integration/support/a.mocks.ts",
      "libs/a/fixtures/a.ts", "libs/a/src/a-test-data.ts", "libs/a/src/a.mock-data.ts", "crates/x/tests/it.rs",
    ]) {
      assert.deepEqual(fileSizeDecision(path, big, big), { kind: "allow" }, path);
    }
  });

  it("ignores non-code, vendored and node_modules files", () => {
    const big = lines(MAX_LINES * 2);
    for (const path of ["docs/guide.md", "data.json", "vendor/x.ts", "node_modules/p/x.ts"]) {
      assert.deepEqual(fileSizeDecision(path, big, big), { kind: "allow" }, path);
    }
  });

  it("judges by the current size when the new size is unknown", () => {
    assert.equal(fileSizeDecision("src/big.ts", lines(MAX_LINES + 1), null).kind, "ask");
    assert.deepEqual(fileSizeDecision("src/a.ts", lines(10), null), { kind: "allow" });
  });
});

describe("tool_call handler", () => {
  async function run(options: { before?: string; content?: string; approve?: boolean; hasUI?: boolean }) {
    const root = mkdtempSync(join(tmpdir(), "file-size-guard-"));
    const path = join(root, "source.go");
    const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<unknown>>();
    guard({ on: (event: string, handler: never) => handlers.set(event, handler) } as never);
    const questions: string[] = [];
    try {
      if (options.before !== undefined) writeFileSync(path, options.before);
      const input = options.content === undefined
        ? { path, edits: [{ oldText: "x", newText: "x\ny" }] }
        : { path, content: options.content };
      const result = await handlers.get("tool_call")!({
        toolName: options.content === undefined ? "edit" : "write", input,
      }, {
        cwd: root,
        hasUI: options.hasUI ?? true,
        ui: { confirm: async (_title: string, reason: string) => {
          questions.push(reason);
          return options.approve ?? true;
        } },
      });
      return { result, questions };
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  it("blocks growth through a Pi edit with an absolute path", async () => {
    const { result, questions } = await run({ before: lines(MAX_LINES) });
    assert.equal((result as { block: boolean }).block, true);
    assert.equal(questions.length, 0);
  });

  it("blocks oversized writes before creating a file", async () => {
    const { result } = await run({ content: lines(MAX_LINES + 1) });
    assert.equal((result as { block: boolean }).block, true);
  });

  it("allows an approved edit to existing large code", async () => {
    const { result, questions } = await run({ before: lines(MAX_LINES + 1) });
    assert.equal(result, undefined);
    assert.equal(questions.length, 1);
  });

  it("blocks a declined edit to existing large code", async () => {
    const { result } = await run({ before: lines(MAX_LINES + 1), approve: false });
    assert.equal((result as { block: boolean }).block, true);
  });

  it("does not ask in non-interactive mode", async () => {
    const { result, questions } = await run({ before: lines(MAX_LINES + 1), hasUI: false });
    assert.equal(result, undefined);
    assert.equal(questions.length, 0);
  });
});

describe("applyEdits", () => {
  it("applies each replacement to the original text", () => {
    assert.equal(applyEdits("a\nb\nc", [{ oldText: "b", newText: "b1\nb2" }]), "a\nb1\nb2\nc");
  });

  it("replaces every match when asked", () => {
    assert.equal(applyEdits("x x x", [{ oldText: "x", newText: "y", replaceAll: true }]), "y y y");
  });

  it("returns null when a replacement does not match", () => {
    assert.equal(applyEdits("a", [{ oldText: "missing", newText: "b" }]), null);
  });
});
