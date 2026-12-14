#!/usr/bin/env bun
/**
 * Claude Code PreToolUse hook for Edit and Write.
 *
 * - File size guard: the decision from Pi's file-size-guard.ts. It blocks growth of
 *   code past 300 lines, asks before editing code already over it, and skips tests.
 *   To opt out for a session, put its session ID on its own line in
 *   ~/.claude/hooks/size-guard-skip-sessions. Remove the line to restore the size
 *   check. The TDD and prose guards still run.
 * - TDD guard: reuses tdd-enforcement.ts from the Pi extensions.
 * - Anthropomorphism guard: reuses anthropomorphism-guard's checker on prose files, the
 *   same scope as its OpenCode adapter (.md, .mdx, .txt).
 *
 * Exit 2 blocks the tool call and shows stderr to the model. An "ask" decision is
 * printed as JSON after every blocking check has passed.
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import * as tdd from "../../pi-common/.pi/agent/extensions/tdd-enforcement.ts";
import * as size from "../../pi-common/.pi/agent/extensions/file-size-guard.ts";
const language = await import(join(homedir(), "Projects/anthropomorphism-guard/src/check.mjs"));

const PROSE_FILE = /\.(?:md|mdx|txt)$/i;

const SIZE_GUARD_SKIP_FILE = join(homedir(), ".claude/hooks/size-guard-skip-sessions");

function sizeGuardSkipped(sessionId: unknown): boolean {
  if (typeof sessionId !== "string" || sessionId === "") return false;
  try {
    return readFileSync(SIZE_GUARD_SKIP_FILE, "utf8").split("\n").some((line) => line.trim() === sessionId);
  } catch {
    // Missing or unreadable local configuration leaves the size guard active.
    return false;
  }
}

function block(reason: string): never {
  console.error(reason);
  process.exit(2);
}

/** The file's text before and after this tool call; `after` is null when the input can't say. */
function textAround(sourcePath: string, toolName: string, toolInput: Record<string, unknown>) {
  const before = existsSync(sourcePath) ? readFileSync(sourcePath, "utf8") : null;
  const after = toolName === "Write"
    ? typeof toolInput.content === "string" ? toolInput.content : null
    : before === null || typeof toolInput.old_string !== "string" || typeof toolInput.new_string !== "string"
      ? null
      : size.applyEdits(before, [{
        oldText: toolInput.old_string, newText: toolInput.new_string, replaceAll: toolInput.replace_all === true,
      }]);
  return { before, after };
}

/** Returns the reason to ask about, or null; blocks growth past the limit. */
function checkFileSize(sourcePath: string, before: string | null, after: string | null): string | null {
  const decision = size.fileSizeDecision(sourcePath, before, after);
  if (decision.kind === "block") block(decision.reason);
  return decision.kind === "ask" ? decision.reason : null;
}

function checkTestSurface(cwd: string, filePath: string, after: string | null): void {
  if (tdd.isTestPath(filePath)) return;
  if (filePath.includes("vendor") || filePath.includes("node_modules")) return;

  const sourcePath: string = tdd.resolveSourcePath(cwd, filePath);
  if (!tdd.isTrackedSource(sourcePath)) return;
  if (tdd.findTestEvidence(sourcePath)) return;
  // Content that brings its own tests, inline in Rust or in-source in TypeScript.
  if (after !== null && tdd.findTestEvidenceInText(sourcePath, after)) return;

  block(
    `No test surface exists for ${sourcePath}.\n\n` +
      "Looked for a <file>_test.rs sibling, an inline #[cfg(test)] module, and <crate>/tests/ " +
      "(or .test.ts/.spec.ts/.cy.ts or an import.meta.vitest block for TypeScript).\n\n" +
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
const sourcePath = tdd.resolveSourcePath(cwd, filePath);
const { before, after } = textAround(sourcePath, toolName, toolInput);
const sizeQuestion = sizeGuardSkipped(input.session_id) ? null : checkFileSize(sourcePath, before, after);
checkTestSurface(cwd, filePath, after);
checkProse(filePath, toolName, toolInput);
if (sizeQuestion) {
  console.log(JSON.stringify({
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: sizeQuestion },
  }));
}
