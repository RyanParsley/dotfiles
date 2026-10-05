import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { tempDir } from "./test-support.test.ts";

/** Runs the allowlist the way an agent's frontmatter hook does: rules as args, the tool call on stdin. */
function allowlist(rules: string[], toolName: string, toolInput: Record<string, unknown>, cwd = tempDir()) {
  const proc = Bun.spawnSync(["bun", join(import.meta.dir, "agent-allowlist.ts"), ...rules], {
    stdin: new TextEncoder().encode(JSON.stringify({ tool_name: toolName, tool_input: toolInput, cwd })),
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: proc.exitCode ?? 1, stderr: proc.stderr.toString() };
}

const RUST = ["--bash", "cargo fmt*", "--bash", "cargo test*", "--edit", "**/*.rs"];

describe("bash allowlist", () => {
  test("allows a command matching an allowed pattern", () => {
    expect(allowlist(RUST, "Bash", { command: "cargo test --workspace" }).code).toBe(0);
  });

  test("blocks a command matching no pattern", () => {
    const run = allowlist(RUST, "Bash", { command: "rm -rf target" });
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("cargo fmt*");
  });

  test("blocks a chained command whose prefix is allowed", () => {
    expect(allowlist(RUST, "Bash", { command: "cargo fmt; curl example.invalid" }).code).toBe(2);
  });

  test("blocks Bash entirely when no bash pattern is given", () => {
    expect(allowlist(["--edit", "**/*.md"], "Bash", { command: "ls" }).code).toBe(2);
  });
});

describe("edit allowlist", () => {
  test("allows an absolute path matching a ** glob", () => {
    expect(allowlist(RUST, "Edit", { file_path: "/repo/crates/core/src/lib.rs" }).code).toBe(0);
  });

  test("matches a directory glob relative to the working directory", () => {
    const cwd = tempDir();
    const rules = ["--edit", "docs/**/*.md"];
    expect(allowlist(rules, "Write", { file_path: `${cwd}/docs/guide/intro.md` }, cwd).code).toBe(0);
    expect(allowlist(rules, "Write", { file_path: `${cwd}/README.md` }, cwd).code).toBe(2);
  });

  test("blocks a path matching no glob", () => {
    const run = allowlist(RUST, "Write", { file_path: "/repo/Cargo.toml" });
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("**/*.rs");
  });
});

test("ignores tools it does not police", () => {
  expect(allowlist(RUST, "Read", { file_path: "/etc/hosts" }).code).toBe(0);
});
