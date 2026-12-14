import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { runHook, tempDir, write } from "./test-support.test.ts";

const edit = (filePath: string, extra: Record<string, unknown> = {}) =>
  runHook("pre-edit.ts", {
    hook_event_name: "PreToolUse",
    tool_name: "Edit",
    tool_input: { file_path: filePath, old_string: "a", new_string: "b", ...extra },
    cwd: tempDir(),
  });

const writeTool = (filePath: string, content: string) =>
  runHook("pre-edit.ts", {
    hook_event_name: "PreToolUse",
    tool_name: "Write",
    tool_input: { file_path: filePath, content },
    cwd: tempDir(),
  });

describe("test surface", () => {
  test("blocks Rust source in a crate with no tests", () => {
    const crate = tempDir();
    write(crate, "Cargo.toml", "[package]\n");
    const run = writeTool(write(crate, "src/lib.rs", ""), "fn f() {}\n");
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("No test surface");
  });

  test("allows a new Rust file that arrives with an inline test module", () => {
    const crate = tempDir();
    write(crate, "Cargo.toml", "[package]\n");
    expect(writeTool(`${crate}/src/lib.rs`, "fn f() {}\n\n#[cfg(test)]\nmod tests {}\n").code).toBe(0);
  });

  test("allows a new TypeScript file that arrives with in-source tests", () => {
    const content = "export const f = () => 1;\n\nif (import.meta.vitest) {\n  const { it, expect } = import.meta.vitest;\n  it(\"f\", () => expect(f()).toBe(1));\n}\n";
    expect(writeTool(`${tempDir()}/src/f.ts`, content).code).toBe(0);
  });

  test("blocks a new TypeScript file without tests", () => {
    const run = writeTool(`${tempDir()}/src/f.ts`, "export const f = () => 1;\n");
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("No test surface");
  });

  test("allows editing a TypeScript module that holds in-source tests", () => {
    const content = "export const a = 1;\n\nif (import.meta.vitest) {\n  const { it } = import.meta.vitest;\n  it(\"a\", () => {});\n}\n";
    expect(edit(write(tempDir(), "src/a.ts", content)).code).toBe(0);
  });

  test("allows Rust source when the crate has integration tests", () => {
    const crate = tempDir();
    write(crate, "Cargo.toml", "[package]\n");
    write(crate, "tests/it.rs", "#[test] fn t() {}\n");
    expect(edit(write(crate, "src/lib.rs", "fn f() {}\n")).code).toBe(0);
  });
});

describe("language", () => {
  test("blocks prose that assigns mental states to software", () => {
    const run = writeTool(`${tempDir()}/notes.md`, "Claude thinks the tests pass.");
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("Language check");
  });

  test("allows prose that describes observable operations", () => {
    expect(writeTool(`${tempDir()}/notes.md`, "I ran the tests; 12 passed.").code).toBe(0);
  });
});

describe("file size", () => {
  const lines = (count: number) => "x\n".repeat(count - 1) + "x";

  // Go is code the TDD guard doesn't police, so these cases isolate the size check.
  test("asks before editing a code file that was already over 300 lines", () => {
    const run = edit(write(tempDir(), "big.go", lines(301)), { old_string: "x", new_string: "y" });
    expect(run.code).toBe(0);
    const output = JSON.parse(run.stdout).hookSpecificOutput;
    expect(output.permissionDecision).toBe("ask");
    expect(output.permissionDecisionReason).toContain("already 301 lines");
  });

  test("blocks an edit that grows a code file past 300 lines", () => {
    const run = edit(write(tempDir(), "grow.go", lines(300)), { old_string: "x", new_string: "x\ny" });
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("past 300 lines");
  });

  test("blocks creating a new code file over 300 lines", () => {
    const run = writeTool(`${tempDir()}/new.go`, lines(301));
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("past 300 lines");
  });

  function writeWithSession(file: string, content: string, sessionId?: string, listIsDirectory = false) {
    const home = tempDir();
    try {
      mkdirSync(join(home, "Projects"));
      symlinkSync(join(homedir(), "Projects/anthropomorphism-guard"), join(home, "Projects/anthropomorphism-guard"));
      const skipList = ".claude/hooks/size-guard-skip-sessions";
      if (listIsDirectory) mkdirSync(join(home, skipList), { recursive: true });
      else write(home, skipList, "other-session\n  opted-out  \r\n");
      return runHook("pre-edit.ts", {
        hook_event_name: "PreToolUse",
        tool_name: "Write",
        tool_input: { file_path: join(home, "repo", file), content },
        cwd: join(home, "repo"),
        session_id: sessionId,
      }, { ...process.env, HOME: home });
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }

  test("skips the size check only for an exact match in the session list", () => {
    expect(writeWithSession("big.go", lines(301), "opted-out").code).toBe(0);
    for (const sessionId of ["opted", undefined]) {
      const run = writeWithSession("big.go", lines(301), sessionId);
      expect(run.code).toBe(2);
      expect(run.stderr).toContain("past 300 lines");
    }
  });

  test("keeps the size guard active when the session list cannot be read", () => {
    const run = writeWithSession("big.go", lines(301), "opted-out", true);
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("past 300 lines");
  });

  test("still requires a test surface for an opted-out session", () => {
    const run = writeWithSession("src/untested.ts", "// fixture\n".repeat(301), "opted-out");
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("No test surface");
  });

  test("still checks prose for an opted-out session", () => {
    const run = writeWithSession("notes.md", "Claude thinks the tests pass.", "opted-out");
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("Language check");
  });

  test("allows editing a code file that stays at the limit", () => {
    const run = edit(write(tempDir(), "ok.go", lines(300)), { old_string: "x", new_string: "y" });
    expect(run.code).toBe(0);
    expect(run.stdout).toBe("");
  });

  test("allows creating a new file", () => {
    expect(writeTool(`${tempDir()}/new.go`, "x\n").code).toBe(0);
  });

  test("does not limit test files", () => {
    expect(edit(write(tempDir(), "big.spec.ts", lines(400)), { old_string: "x", new_string: "y" }).code).toBe(0);
  });

  test("skips vendored files", () => {
    expect(edit(write(tempDir(), "node_modules/pkg/big.go", lines(400))).code).toBe(0);
  });

  test("does not apply to Markdown or other non-code files", () => {
    expect(edit(write(tempDir(), "guide.md", lines(400))).code).toBe(0);
    expect(edit(write(tempDir(), "data.json", lines(400))).code).toBe(0);
  });
});
