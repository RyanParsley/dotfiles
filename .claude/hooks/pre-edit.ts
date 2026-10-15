#!/usr/bin/env bun
/**
 * Claude Code PreToolUse hook for Edit and Write.
 *
 * - File size guard: refuses to edit an existing code file past 300 lines, the
 *   intent of file-size-guard in Pi and OpenCode. Both originals joined the
 *   session directory onto the tool's absolute path, so they never matched.
 * - TDD guard: reuses tdd-enforcement.ts from the Pi extensions.
 * - Anthropomorphism guard: reuses anthropomorphism-guard's checker on prose files, the
 *   same scope as its OpenCode adapter (.md, .mdx, .txt).
 *
 * Exit 2 blocks the tool call and shows stderr to the model.
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const tdd = await import(join(homedir(), "dotfiles/pi-common/.pi/agent/extensions/tdd-enforcement.ts"));
const language = await import(join(homedir(), "Projects/anthropomorphism-guard/src/check.mjs"));

const PROSE_FILE = /\.(?:md|mdx|txt)$/i;

function block(reason: string): never {
  console.error(reason);
  process.exit(2);
}

const MAX_LINES = 300;

// The limit is for source code; prose, config and data files have no line budget.
const CODE_FILE =
  /\.(?:rs|ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rb|swift|kt|kts|java|scala|c|h|cc|cpp|hpp|cs|lua|sh|bash|zsh|nu|css|scss|less|vue|svelte)$/i;

function checkFileSize(sourcePath: string): void {
  if (!CODE_FILE.test(sourcePath)) return;
  if (sourcePath.includes("vendor") || sourcePath.includes("node_modules")) return;
  if (!existsSync(sourcePath)) return;

  const lineCount = readFileSync(sourcePath, "utf8").split("\n").length;
  if (lineCount <= MAX_LINES) return;
  block(
    `${sourcePath} has ${lineCount} lines; this file exceeds ${MAX_LINES} lines.\n\n` +
      "REFACTOR REQUIRED: split it into smaller modules and extract related functions into separate files.",
  );
}

function checkTestSurface(cwd: string, filePath: string): void {
  if (tdd.isTestPath(filePath)) return;
  if (filePath.includes("vendor") || filePath.includes("node_modules")) return;

  const sourcePath: string = tdd.resolveSourcePath(cwd, filePath);
  if (!tdd.isTrackedSource(sourcePath)) return;
  if (tdd.findTestEvidence(sourcePath)) return;

  block(
    `No test surface exists for ${sourcePath}.\n\n` +
      "Looked for a <file>_test.rs sibling, an inline #[cfg(test)] module, and <crate>/tests/ " +
      "(or .test.ts/.spec.ts for TypeScript).\n\n" +
      "Write tests BEFORE changing source. A bug fix needs a regression test that would have caught the bug.",
  );
}

/** New text the tool would write; not a string when the input shape is unknown. */
function newText(toolName: string, toolInput: Record<string, unknown>): unknown[] {
  return toolName === "Write" ? [toolInput.content] : [toolInput.new_string];
}

function checkProse(filePath: string, toolName: string, toolInput: Record<string, unknown>): void {
  if (!PROSE_FILE.test(filePath)) return;
  const pieces = newText(toolName, toolInput);
  if (pieces.some((piece) => typeof piece !== "string")) {
    block("Language check could not inspect the prose change, so it was blocked.");
  }

  const findings: { line: number; rule: string; text: string; suggestion: string }[] = pieces.flatMap((piece) =>
    language.check(piece as string, { scope: "prose" }),
  );
  if (findings.length === 0) return;
  block(
    "Language check blocked prose change:\n" +
      findings.map((f) => `  ${f.rule}: "${f.text}" — ${f.suggestion}`).join("\n") +
      "\nDescribe observable operations and retry.",
  );
}

const input = JSON.parse(await Bun.stdin.text());
const toolName: string = input.tool_name ?? "";
const toolInput: Record<string, unknown> = input.tool_input ?? {};
const filePath = typeof toolInput.file_path === "string" ? toolInput.file_path : "";
if (!filePath) process.exit(0);

const cwd: string = input.cwd ?? process.cwd();
checkFileSize(tdd.resolveSourcePath(cwd, filePath));
checkTestSurface(cwd, filePath);
checkProse(filePath, toolName, toolInput);
