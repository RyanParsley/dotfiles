#!/usr/bin/env bun
/**
 * Claude Code PreToolUse hook for Bash — ports the Pi git guards.
 *
 * Reuses the pure functions exported by the Pi extensions in
 * pi-common/.pi/agent/extensions so both harnesses enforce one rule set.
 * Exit 2 blocks the tool call and shows stderr to the model.
 *
 * Order is cheapest first: hook bypass, main branch, lint suppressions, the
 * OpenCode type-graph build gate, then tests.
 */

import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

const EXTENSIONS = join(homedir(), "dotfiles/pi-common/.pi/agent/extensions");
const lint = await import(join(EXTENSIONS, "lint-enforcement.ts"));
const tests = await import(join(EXTENSIONS, "test-enforcement.ts"));

interface ExecResult {
  stdout: string;
  stderr: string;
  code: number;
  killed: boolean;
}

/** Same shape as pi.exec, so the Pi framework runners work unchanged. */
const pi = {
  async exec(cmd: string, args: string[], options: { cwd?: string } = {}): Promise<ExecResult> {
    const proc = Bun.spawnSync([cmd, ...args], { cwd: options.cwd, stdout: "pipe", stderr: "pipe" });
    return {
      stdout: proc.stdout.toString(),
      stderr: proc.stderr.toString(),
      code: proc.exitCode ?? 1,
      // Bun leaves signalCode undefined, not null, for a normal exit.
      killed: Boolean(proc.signalCode),
    };
  },
};

function block(reason: string): never {
  console.error(reason);
  process.exit(2);
}

async function git(cwd: string, ...args: string[]): Promise<string | null> {
  const result = await pi.exec("git", args, { cwd });
  return result.code === 0 ? result.stdout.trim() : null;
}

// --- hook-guard.ts ---------------------------------------------------------

const BYPASS_PATTERNS = [/--no-verify/, /-c\s+core\.hooksPath\s*=/, /GIT_CONFIG_GLOBAL\s*=/, /GIT_CONFIG_SYSTEM\s*=/];

function checkHookBypass(command: string): void {
  if (!BYPASS_PATTERNS.some((pattern) => pattern.test(command))) return;
  block(
    "You are NEVER allowed to bypass git hooks. " +
      "Remove --no-verify or any hook bypass flag and fix the ACTUAL problem instead.",
  );
}

// --- main-branch-guard.ts --------------------------------------------------

const COMMIT_OR_PUSH = /(?:^|[;&|]\s*)git\s+(?:commit|push)\b/;

async function hasFeatureBranchWorktree(cwd: string, defaultBranch: string): Promise<boolean> {
  const listing = (await git(cwd, "worktree", "list", "--porcelain")) ?? "";
  return listing
    .split("\n\n")
    .map((entry) => entry.match(/^branch\s+refs\/heads\/(.+)$/m)?.[1])
    .some((branch) => branch !== undefined && ![defaultBranch, "main", "master"].includes(branch));
}

/**
 * Differs from the Pi guard in one way: a repository with no remote has no PR
 * to merge through, so committing on its default branch is allowed.
 */
async function checkMainBranch(command: string, cwd: string): Promise<void> {
  if (!COMMIT_OR_PUSH.test(command)) return;
  const remotes = await git(cwd, "remote");
  if (!remotes) return;

  const currentBranch = await git(cwd, "branch", "--show-current");
  if (!currentBranch) return;

  const originHead = await git(cwd, "symbolic-ref", "refs/remotes/origin/HEAD");
  const defaultBranch = originHead?.split("/").pop() || "main";
  if (![defaultBranch, "main", "master"].includes(currentBranch)) return;
  if (await hasFeatureBranchWorktree(cwd, defaultBranch)) return;

  block(
    "NEVER commit directly to main (or the default branch). " +
      "Work on a feature/fix branch in a worktree, rebase onto main, push and open a PR.",
  );
}

// --- lint-enforcement.ts ---------------------------------------------------

async function checkLintSuppressions(command: string, cwd: string): Promise<void> {
  if (!lint.isGitCommitCommand(command)) return;
  const diff = await git(cwd, "diff", "--cached", "--unified=0");
  if (diff === null) return;

  const findings: string[] = lint.findLintDisables(diff);
  if (findings.length === 0) return;
  block(
    `Lint disable comments found in staged changes at ${cwd}:\n` +
      findings.map((finding) => `  ${finding}`).join("\n") +
      "\n\nLint disable comments are not allowed (see AGENTS.md). Fix the underlying issue instead.",
  );
}

// --- build-enforcement.js (OpenCode) ---------------------------------------

// Files whose changes can break the type graph in ways lint and tests miss.
const TYPE_GRAPH_PATTERNS = [/\.enum\.ts$/, /rollout-target/, /rollout-flags/, /\.interface\.ts$/, /dto/i, /\.model\.ts$/];

const DEFAULT_BUILD = ["pnpm", "nx", "build", "shell", "--configuration=development"];
const VERIFY_BUILD = ["pnpm", "run", "verify:build"];

async function packageScripts(root: string): Promise<Record<string, string> | null> {
  const pkg = Bun.file(join(root, "package.json"));
  if (!(await pkg.exists())) return null;
  return (await pkg.json().catch(() => ({})))?.scripts ?? {};
}

async function checkBuild(command: string, cwd: string): Promise<void> {
  if (!lint.isGitCommitCommand(command)) return;
  const root = (await git(cwd, "rev-parse", "--show-toplevel")) ?? cwd;
  const scripts = await packageScripts(root);
  if (!scripts) return;
  if (process.env.BUILD_ENFORCEMENT_OFF === "1") return;
  if (await Bun.file(join(root, ".no-build-enforcement")).exists()) return;

  const staged = ((await git(root, "diff", "--cached", "--name-only")) ?? "").split("\n").filter(Boolean);
  const risky = staged.filter((file) => TYPE_GRAPH_PATTERNS.some((pattern) => pattern.test(file)));
  if (risky.length === 0) return;

  const [cmd, ...args] = "verify:build" in scripts ? VERIFY_BUILD : DEFAULT_BUILD;
  const result = await pi.exec(cmd, args, { cwd: root });
  const output = result.stdout || result.stderr;
  const failed =
    result.code !== 0 || /error TS\d+/.test(output) || /Failed to compile/.test(output) || /ERROR in /.test(output);
  if (!failed) return;

  block(
    "Build gate failed — a staged type-graph change breaks the build.\n\n" +
      `Staged risky files:\n${risky.map((file) => `  ${file}`).join("\n")}\n\n` +
      `Build command: ${[cmd, ...args].join(" ")}\n\n` +
      `--- build output (tail) ---\n${output.split("\n").slice(-25).join("\n")}\n\n` +
      "lint + test are NOT sufficient for enum/interface/DTO changes. Fix the build before committing.",
  );
}

// --- test-enforcement.ts (commit gate only) --------------------------------

async function checkTests(command: string, cwd: string): Promise<void> {
  if (!tests.isGitCommitCommand(command)) return;
  const root = (await git(cwd, "rev-parse", "--show-toplevel")) ?? cwd;
  const framework = tests.detectFramework(root);
  if (!framework) return;

  const result = await framework.run(root, pi);
  if (!result || result.inconclusive || result.allPassed) return;
  block(
    `Test enforcement: ${result.failed} test(s) failing in ${result.root} ` +
      `(${result.passed}/${result.total} reported passing).\n` +
      "Fix the failing tests — or the build, when no counts appear — before committing.\n\n" +
      result.output,
  );
}

// ---------------------------------------------------------------------------

const input = JSON.parse(await Bun.stdin.text());
const command: string = input.tool_input?.command ?? "";
const sessionCwd: string = input.cwd ?? process.cwd();
const startDir = lint.commandWorkdir(command);
const cwd = startDir ? (isAbsolute(startDir) ? startDir : resolve(sessionCwd, startDir)) : sessionCwd;

checkHookBypass(command);
await checkMainBranch(command, cwd);
await checkLintSuppressions(command, cwd);
await checkBuild(command, cwd);
await checkTests(command, cwd);
