#!/usr/bin/env bun
/**
 * PreToolUse allowlist for a subagent's frontmatter hooks, porting the
 * per-agent `permission` blocks of the OpenCode agents.
 *
 * Rules come as arguments: `--bash "cargo test*"` (a `*` wildcard over the
 * whole command) and `--edit "**\/*.rs"` (a glob over the file path, relative
 * to the working directory, or `**`-anchored anywhere). Bash and Edit/Write
 * calls matching no rule are blocked with exit 2; other tools pass.
 *
 * Stricter than OpenCode in one way: a command that chains, pipes, redirects or
 * substitutes is refused even when its prefix is allowed, so `cargo fmt; curl`
 * can't ride on `cargo fmt*`.
 */

import { isAbsolute, relative, resolve } from "node:path";

const SHELL_COMPOSITION = /[;&|`<>\n]|\$\(/;

function parseRules(argv: string[]): { bash: string[]; edit: string[] } {
  const rules = { bash: [] as string[], edit: [] as string[] };
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (value === undefined) throw new Error(`missing value after ${flag}`);
    if (flag === "--bash") rules.bash.push(value);
    else if (flag === "--edit") rules.edit.push(value);
    else throw new Error(`unknown option ${flag}`);
  }
  return rules;
}

const wildcard = (pattern: string) =>
  new RegExp(`^${pattern.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);

function block(reason: string): never {
  console.error(reason);
  process.exit(2);
}

function checkBash(command: string, patterns: string[]): void {
  const trimmed = command.trim();
  if (SHELL_COMPOSITION.test(trimmed)) {
    block(`This agent may only run single commands matching: ${patterns.join(", ") || "(none)"}.`);
  }
  if (patterns.some((pattern) => wildcard(pattern).test(trimmed))) return;
  block(`This agent may only run commands matching: ${patterns.join(", ") || "(none)"}.`);
}

function checkEdit(filePath: string, cwd: string, globs: string[]): void {
  const absolute = isAbsolute(filePath) ? filePath : resolve(cwd, filePath);
  const fromCwd = relative(cwd, absolute);
  const candidates = [absolute.replace(/^\//, ""), ...(fromCwd.startsWith("..") ? [] : [fromCwd])];
  const allowed = globs.some((glob) => candidates.some((candidate) => new Bun.Glob(glob).match(candidate)));
  if (allowed) return;
  block(`This agent may only edit files matching: ${globs.join(", ") || "(none)"}.`);
}

const rules = parseRules(process.argv.slice(2));
const input = JSON.parse(await Bun.stdin.text());
const toolInput = input.tool_input ?? {};

switch (input.tool_name) {
  case "Bash":
    checkBash(String(toolInput.command ?? ""), rules.bash);
    break;
  case "Edit":
  case "Write":
    checkEdit(String(toolInput.file_path ?? ""), input.cwd ?? process.cwd(), rules.edit);
    break;
}
