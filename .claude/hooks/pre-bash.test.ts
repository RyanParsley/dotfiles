import { describe, expect, test } from "bun:test";
import { bash, git, repo, runHook, write } from "./test-support.test.ts";

const hook = (command: string, cwd: string) => runHook("pre-bash.ts", bash(command, cwd));

describe("hook bypass", () => {
  test("allows ordinary commands", () => {
    expect(hook("ls", repo()).code).toBe(0);
  });

  test("blocks --no-verify", () => {
    const run = hook("git commit --no-verify -m x", repo());
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("bypass git hooks");
  });
});

describe("main branch", () => {
  test("blocks a commit on main when the repo has a remote", () => {
    const root = repo({ remote: true });
    expect(hook("git add . && git commit -m x", root).code).toBe(2);
  });

  test("allows a commit on main when the repo has no remote", () => {
    expect(hook("git commit -m x", repo()).code).toBe(0);
  });

  test("allows main when a feature-branch worktree exists", () => {
    const root = repo({ remote: true });
    git(root, "worktree", "add", "-q", "-b", "feat", `${root}-feat`);
    expect(hook("git commit -m x", root).code).toBe(0);
  });
});

describe("lint suppressions", () => {
  test("blocks a staged #[allow(...)]", () => {
    const root = repo();
    write(root, "src/a.rs", "#[allow(dead_code)]\nfn f() {}\n");
    git(root, "add", ".");
    const run = hook("git commit -m x", root);
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("src/a.rs");
  });
});

describe("tests", () => {
  test("blocks a commit while tests fail, following a leading cd", () => {
    const root = repo();
    write(root, "package.json", '{"scripts":{"test":"exit 1"}}');
    git(root, "add", ".");
    const run = hook(`cd ${root} && git commit -m x`, "/");
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("Test enforcement");
  });

  test("allows a commit when tests pass", () => {
    const root = repo();
    write(root, "package.json", '{"scripts":{"test":"exit 0"}}');
    git(root, "add", ".");
    expect(hook("git commit -m x", root).code).toBe(0);
  });
});

describe("type-graph build gate", () => {
  const nodeRepo = (build: string) => {
    const root = repo();
    write(root, "package.json", JSON.stringify({ scripts: { test: "exit 0", "verify:build": build } }));
    return root;
  };

  test("blocks when a staged enum breaks the build", () => {
    const root = nodeRepo("exit 1");
    write(root, "src/status.enum.ts", "export enum S { A }\n");
    git(root, "add", ".");
    const run = hook("git commit -m x", root);
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("Build gate failed");
    expect(run.stderr).toContain("src/status.enum.ts");
  });

  test("skips the build when no type-graph file is staged", () => {
    const root = nodeRepo("exit 1");
    write(root, "src/util.ts", "export const x = 1;\n");
    git(root, "add", ".");
    expect(hook("git commit -m x", root).code).toBe(0);
  });

  test("allows when the build passes", () => {
    const root = nodeRepo("exit 0");
    write(root, "src/user.dto.ts", "export interface UserDto {}\n");
    git(root, "add", ".");
    expect(hook("git commit -m x", root).code).toBe(0);
  });

  test("honours the repo's .no-build-enforcement opt-out", () => {
    const root = nodeRepo("exit 1");
    write(root, ".no-build-enforcement", "");
    write(root, "src/status.enum.ts", "export enum S { A }\n");
    git(root, "add", ".");
    expect(hook("git commit -m x", root).code).toBe(0);
  });
});
