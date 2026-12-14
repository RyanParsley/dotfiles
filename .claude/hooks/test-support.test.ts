/**
 * Shared helpers for the hook tests: run a hook with JSON on stdin, and build
 * throwaway git repositories. Named *.test.ts so the TDD guard treats it as
 * test code; it holds no tests of its own.
 */

import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export interface HookRun {
  code: number;
  stdout: string;
  stderr: string;
}

export function runHook(script: string, input: unknown, env = process.env): HookRun {
  const proc = Bun.spawnSync(["bun", join(import.meta.dir, script)], {
    env,
    stdin: new TextEncoder().encode(JSON.stringify(input)),
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: proc.exitCode ?? 1, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
}

export function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "claude-hooks-"));
}

export function write(root: string, path: string, content: string): string {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
  return full;
}

export function git(cwd: string, ...args: string[]): void {
  const proc = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd });
  if (proc.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${proc.stderr.toString()}`);
}

/** A repo on `main` with one commit, so branch and worktree commands work. */
export function repo(options: { remote?: boolean } = {}): string {
  const root = tempDir();
  git(root, "init", "-q", "-b", "main");
  write(root, "README.txt", "x\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "init");
  if (options.remote) git(root, "remote", "add", "origin", "https://example.invalid/x.git");
  return root;
}

export function bash(command: string, cwd: string) {
  return { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd };
}
