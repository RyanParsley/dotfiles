/**
 * File Size Guard — Pi extension
 *
 * Keeps production code under MAX_LINES without forcing splits on existing code:
 * - blocks an edit or new file that grows code past the limit;
 * - asks before editing code that was already over the limit, so a person reviews the diff;
 * - never limits tests or test support, where one file per unit is the usual layout.
 *
 * `fileSizeDecision` is shared with the Claude Code pre-edit hook.
 */

import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import { isTestPath } from "./tdd-enforcement.ts";

export const MAX_LINES = 300;

const CODE_FILE =
  /\.(?:rs|ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rb|swift|kt|kts|java|scala|c|h|cc|cpp|hpp|cs|lua|sh|bash|zsh|nu|css|scss|less|vue|svelte)$/i;

export type FileSizeDecision =
  | { kind: "allow" }
  | { kind: "ask"; reason: string }
  | { kind: "block"; reason: string };

export interface TextEdit {
  oldText: string;
  newText: string;
  replaceAll?: boolean;
}

const lineCount = (text: string): number => text.split("\n").length;

/** The text after the edits, or null when an edit does not match and the result is unknown. */
export function applyEdits(original: string, edits: TextEdit[]): string | null {
  let text = original;
  for (const edit of edits) {
    if (!edit.oldText || !text.includes(edit.oldText)) return null;
    text = edit.replaceAll ? text.split(edit.oldText).join(edit.newText) : text.replace(edit.oldText, () => edit.newText);
  }
  return text;
}

/**
 * `before` is the file's current text (null for a new file); `after` is the text the tool
 * would write (null when unknown, in which case the current size decides).
 */
export function fileSizeDecision(path: string, before: string | null, after: string | null): FileSizeDecision {
  if (!CODE_FILE.test(path) || path.includes("vendor") || path.includes("node_modules")) return { kind: "allow" };
  if (isTestPath(path)) return { kind: "allow" };

  if (before !== null && lineCount(before) > MAX_LINES) {
    return {
      kind: "ask",
      reason: `${path} is already ${lineCount(before)} lines (limit ${MAX_LINES}). Review this edit; ` +
        "split the file only along the repository's existing layout, never to meet a line count.",
    };
  }
  const size = lineCount(after ?? before ?? "");
  if (size <= MAX_LINES) return { kind: "allow" };
  return {
    kind: "block",
    reason: `This change would grow ${path} past ${MAX_LINES} lines (${size}). ` +
      "Extract a cohesive unit the way sibling code in this repository is organised; " +
      "do not split tests or create files only to meet the limit.",
  };
}

function readIfExists(path: string): string | null {
  try {
    return existsSync(path) ? readFileSync(path, "utf-8") : null;
  } catch {
    return null;
  }
}

export default function (pi: ExtensionAPI) {
  pi.on("tool_call", async (event, ctx) => {
    if (event.toolName !== "write" && event.toolName !== "edit") return;
    const input = event.input as { path?: string; content?: string; edits?: TextEdit[] };
    if (!input?.path) return;

    const fullPath = isAbsolute(input.path) ? input.path : join(ctx.cwd, input.path);
    const before = readIfExists(fullPath);
    const after = event.toolName === "write"
      ? input.content ?? null
      : before === null ? null : applyEdits(before, input.edits ?? []);

    const decision = fileSizeDecision(input.path, before, after);
    if (decision.kind === "block") return { block: true, reason: decision.reason };
    if (decision.kind === "ask") {
      // Without a person to ask, an edit to existing large code proceeds: the guard only stops growth.
      if (!ctx.hasUI) return;
      const approved = await ctx.ui.confirm("File over size limit", decision.reason);
      if (!approved) return { block: true, reason: "Edit declined: the file is over the size limit." };
    }
  });
}
