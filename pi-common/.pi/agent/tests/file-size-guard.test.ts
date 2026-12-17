import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import guard, { applyEdits, fileSizeDecision, MAX_LINES } from "../extensions/file-size-guard.ts";

/** `count` lines of code (no comments, no blanks). */
const code = (count: number): string => "x\n".repeat(count - 1) + "x";

/** `codeCount` lines of code padded with comments and blank lines. */
const padded = (codeCount: number, filler: number): string =>
  Array.from({ length: codeCount }, (_, i) => `code ${i}`)
    .flatMap((line) => [`// prose about ${line}`, "", line])
    .slice(0, codeCount * 3 - filler)
    .join("\n");

/** A Rust file whose single function spans `bodyCount` code lines. */
const longFunction = (bodyCount: number): string =>
  ["// module doc", "fn big() {", ...Array.from({ length: bodyCount - 2 }, () => "    statement();"), "}", ""].join("\n");

describe("fileSizeDecision", () => {
  it("counts code, not comments or blank lines", () => {
    // 100 real code lines wearing 300 raw lines of comments and blanks: allowed.
    assert.deepEqual(fileSizeDecision("src/a.rs", null, padded(100, 0)), { kind: "allow" });
    // Same file with the padding stripped to nothing: identical verdict.
    assert.deepEqual(fileSizeDecision("src/a.rs", null, code(100)), { kind: "allow" });
  });

  it("asks, as a review prompt, when a file carries more code lines than the smell threshold", () => {
    const decision = fileSizeDecision("src/a.rs", null, code(MAX_LINES + 1));
    assert.equal(decision.kind, "ask");
    assert.match(decision.kind === "ask" ? decision.reason : "", /Large Class|one deep module/);
  });

  it("blocks creating a new code file far past the threshold", () => {
    const decision = fileSizeDecision("src/new.rs", null, code(MAX_LINES * 2));
    assert.equal(decision.kind, "block");
  });

  it("asks before editing code that already carries the smell, whatever the edit does", () => {
    for (const after of [code(MAX_LINES + 50), code(MAX_LINES + 5), code(10)]) {
      const decision = fileSizeDecision("src/big.rs", code(MAX_LINES + 20), after);
      assert.equal(decision.kind, "ask");
      assert.match(decision.kind === "ask" ? decision.reason : "", /already carries/);
    }
  });

  it("raises the Long Method smell on one oversized function inside a small file", () => {
    const decision = fileSizeDecision("src/method.rs", null, longFunction(150));
    assert.equal(decision.kind, "ask");
    assert.match(decision.kind === "ask" ? decision.reason : "", /Long Method/);
  });

  it("does not raise Long Method when the file is many small functions", () => {
    const text = Array.from({ length: 40 }, (_, i) => `fn small_${i}() {\n    step();\n}\n`).join("\n");
    const decision = fileSizeDecision("src/methods.rs", null, text);
    assert.equal(decision.kind, "allow");
  });

  it("never limits tests or test support", () => {
    const big = code(MAX_LINES * 3);
    for (const path of [
      "libs/a/a.component.spec.ts", "libs/a/a.component.cy.ts", "libs/a/integration/a.test.ts",
      "libs/a/cypress/support/mount.ts", "libs/a-integration/support/a.mocks.ts",
      "libs/a/fixtures/a.ts", "libs/a/src/a-test-data.ts", "libs/a/src/a.mock-data.ts", "crates/x/tests/it.rs",
    ]) {
      assert.deepEqual(fileSizeDecision(path, big, big), { kind: "allow" }, path);
    }
  });

  it("ignores non-code, vendored and node_modules files", () => {
    const big = code(MAX_LINES * 2);
    for (const path of ["docs/guide.md", "data.json", "vendor/x.ts", "node_modules/p/x.ts"]) {
      assert.deepEqual(fileSizeDecision(path, big, big), { kind: "allow" }, path);
    }
  });

  it("judges by the current size when the new size is unknown", () => {
    assert.equal(fileSizeDecision("src/big.rs", code(MAX_LINES + 1), null).kind, "ask");
    assert.deepEqual(fileSizeDecision("src/a.rs", code(10), null), { kind: "allow" });
  });

  it("ignores hash-line comments in hash-comment languages", () => {
    const python = ["# note", "", ...Array.from({ length: 50 }, () => "x = 1"), "# padding"].join("\n");
    assert.deepEqual(fileSizeDecision("src/a.py", null, python), { kind: "allow" });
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

  it("asks through a Pi edit that grows an existing file past the threshold", async () => {
    const { result, questions } = await run({ before: code(MAX_LINES) });
    assert.equal(result, undefined);
    assert.equal(questions.length, 1);
  });

  it("blocks oversized writes before creating a new file", async () => {
    const { result, questions } = await run({ content: code(MAX_LINES * 2) });
    assert.equal((result as { block: boolean }).block, true);
    assert.equal(questions.length, 0);
  });

  it("allows an approved edit to existing large code", async () => {
    const { result, questions } = await run({ before: code(MAX_LINES + 1) });
    assert.equal(result, undefined);
    assert.equal(questions.length, 1);
  });

  it("blocks a declined edit to existing large code", async () => {
    const { result, questions } = await run({ before: code(MAX_LINES + 1), approve: false });
    assert.equal((result as { block: boolean }).block, true);
  });

  it("does not ask in non-interactive mode", async () => {
    const { result, questions } = await run({ before: code(MAX_LINES + 1), hasUI: false });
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
