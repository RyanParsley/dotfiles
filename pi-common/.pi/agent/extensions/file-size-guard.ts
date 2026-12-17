/**
 * File Size Guard — Pi extension
 *
 * Smell detection in the Refactoring tradition (Fowler): smells are named
 * conditions that trigger a review, never numeric verdicts to satisfy. Two
 * smells, each measured on CODE lines with comments and blank lines removed,
 * because prose is not structure and must not drive splits:
 *
 * - Large Class (file level): a module that may carry several
 *   responsibilities. The remedy, if any, is a split along module
 *   boundaries, chosen by Ousterhout's depth test (does the extraction
 *   shrink the interface relative to the behavior?). See the Classitis
 *   caution in A Philosophy of Software Design ch. 4: splitting deep
 *   modules to meet a count manufactures shallow ones. Test files and
 *   inline test modules are exempt: in Rust the tests live beside the code
 *   they verify, and moving them out would be the count optimizing itself.
 *
 * - Long Method (function level): one function whose body outgrows the
 *   review threshold, where extraction of intent-revealing steps is worth
 *   considering. Measured for Rust and JS/TS function bodies.
 *
 * A smell asks; it does not lecture. The escape is always a recorded
 * decision, not a suppressed check.
 *
 * `fileSizeDecision` is shared with the Claude Code pre-edit hook.
 */

import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import { isTestPath } from "./tdd-enforcement.ts";

/** Review threshold for the Large Class smell, in code lines. */
export const MAX_LINES = 600;

/** Review threshold for the Long Method smell, in code lines. */
export const FN_LINES = 100;

const CODE_FILE =
  /\.(?:rs|ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rb|swift|kt|kts|java|scala|c|h|cc|cpp|hpp|cs|lua|sh|bash|zsh|nu|css|scss|less|vue|svelte)$/i;

const HASH_COMMENT_FILE = /\.(?:py|sh|bash|zsh|nu|rb)$/i;
const FN_LANG_FILE = /\.(?:rs|ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i;

export type FileSizeDecision =
  | { kind: "allow" }
  | { kind: "ask"; reason: string }
  | { kind: "block"; reason: string };

export interface TextEdit {
  oldText: string;
  newText: string;
  replaceAll?: boolean;
}

const lineCount = (text: string): number => (text.length === 0 ? 0 : text.split("\n").length);

/**
 * Remove comments and blank lines, leaving code. Block comments first (for
 * `//`-comment languages), then line comments, then blanks. The `//` inside a
 * string literal is treated as a comment opener, which can only undercount a
 * code line; undercounting is the safe direction for a review prompt.
 */
export function codeLines(text: string, path: string): string {
  let stripped = HASH_COMMENT_FILE.test(path) ? text : text.replace(/\/\*[\s\S]*?\*\//g, " ");
  const marker = HASH_COMMENT_FILE.test(path) ? "#" : "//";
  stripped = stripped
    .split("\n")
    .map((line) => {
      const at = line.indexOf(marker);
      return at === -1 ? line : line.slice(0, at);
    })
    .filter((line) => line.trim().length > 0)
    .join("\n");
  return stripped;
}

/**
 * The longest function body in `text`, in code lines. 0 when the language
 * has no cheap syntactic marker for function starts (go, python, ...). The
 * brace walk is a heuristic; braces inside string literals can end a body
 * early, which only undercounts, in the safe direction.
 */
export function longestFunction(text: string, path: string): number {
  if (!FN_LANG_FILE.test(path)) return 0;
  const fnRe = path.endsWith(".rs") ? /\bfn\b/g : /\bfunction\b/g;
  let longest = 0;
  let match: RegExpExecArray | null;
  while ((match = fnRe.exec(text)) !== null) {
    const open = text.indexOf("{", match.index);
    if (open === -1) continue;
    let depth = 0;
    let close = open;
    for (let at = open; at < text.length; at++) {
      if (text[at] === "{") depth++;
      else if (text[at] === "}") {
        depth--;
        if (depth === 0) {
          close = at;
          break;
        }
      }
    }
    const body = text.slice(open, close + 1);
    longest = Math.max(longest, lineCount(body));
  }
  return longest;
}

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
 * `before` is the file's current text (null for a new file); `after` is the text the
 * tool would write (null when unknown, in which case the current size decides).
 */
export function fileSizeDecision(path: string, before: string | null, after: string | null): FileSizeDecision {
  if (!CODE_FILE.test(path) || path.includes("vendor") || path.includes("node_modules")) return { kind: "allow" };
  if (isTestPath(path)) return { kind: "allow" };

  const beforeCode = before === null ? null : lineCount(codeLines(before, path));
  const size = after === null ? beforeCode ?? 0 : lineCount(codeLines(after, path));

  const reasons: string[] = [];
  let blocking = false;

  if (beforeCode !== null && beforeCode > MAX_LINES) {
    reasons.push(
      `${path} already carries ${beforeCode} code lines (review threshold ${MAX_LINES}). ` +
        "Large Class smell: check whether this is one deep module or several responsibilities. " +
        "Split only along module boundaries; do not split tests, and never split to meet a count.",
    );
  } else if (size > MAX_LINES) {
    if (before === null) {
      // A new file barely over the threshold is a review; one far past it is
      // a shape that was never reviewed at all, so it does not start.
      blocking = size >= MAX_LINES * 2;
      reasons.push(
        `A new file starting at ${size} code lines is past the review threshold (${MAX_LINES}). ` +
          (blocking
            ? "Start modular: one responsibility per file, in the layout sibling code uses."
            : "Check whether this is one deep module or several responsibilities; start modular where it is not."),
      );
    } else {
      reasons.push(
        `This change grows ${path} to ${size} code lines (review threshold ${MAX_LINES}). ` +
          "Large Class smell: consider a split along module boundaries, or record why it stays one module.",
      );
    }
  }

  const fnSize = longestFunction(after ?? before ?? "", path);
  if (fnSize > FN_LINES) {
    reasons.push(
      `Long Method smell: a function body spans about ${fnSize} code lines (review threshold ${FN_LINES}). ` +
        "Consider extracting steps with intent-revealing names; if the function is one deep abstraction, say so where it lives.",
    );
  }

  if (reasons.length === 0) return { kind: "allow" };
  if (blocking) return { kind: "block", reason: reasons.join("\n\n") };
  return { kind: "ask", reason: reasons.join("\n\n") };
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
      // Without a person to ask, a smell-flagged edit proceeds: the guard prompts review, it does not gate work.
      if (!ctx.hasUI) return;
      const approved = await ctx.ui.confirm("Code smell review", decision.reason);
      if (!approved) return { block: true, reason: "Edit declined: the smell review was not approved." };
    }
  });
}
