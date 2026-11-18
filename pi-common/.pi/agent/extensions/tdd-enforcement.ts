/**
 * TDD Enforcement — Pi extension
 *
 * Blocks editing a source file that has no test surface, so behaviour changes
 * land with tests (AGENTS.md "Definition of Done").
 *
 * Rust keeps tests in three shapes, only one of which is a `<file>_test.rs`
 * sibling: an inline `#[cfg(test)] mod tests`, a `<crate>/tests/<name>.rs`
 * integration test, or a `<crate>/tests/<name>/` test module directory. All
 * three count as evidence, so idiomatic Rust is not blocked. When a file has
 * no evidence at all the edit is refused — that is the guard working as
 * intended, and the fix is to add the test first.
 *
 * Only Rust and TypeScript are policed, because those are the layouts this
 * guard understands. Build files, docs and data have no test-surface notion
 * here at all: "I do not know where the tests for this would live" must never
 * be reported as "there are no tests for this".
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";

function blockMessage(sourcePath: string, lookedFor: string[]): string {
  const candidates = lookedFor.map((candidate) => `  - ${candidate}`).join("\n");
  return (
    `No test surface exists for ${sourcePath}.\n\n` +
    `Looked for:\n${candidates}\n\n` +
    "RULES (per AGENTS.md 'Definition of Done'):\n" +
    "- New component/widget: at least one snapshot test\n" +
    "- New function/method: unit tests for happy path + edge cases\n" +
    "- Bug fix: regression test that would have caught the bug\n\n" +
    "Write tests BEFORE changing source.\n" +
    "The test IS the log - don't add prints, add assertions."
  );
}

export function resolveSourcePath(cwd: string, filePath: string): string {
  return isAbsolute(filePath) ? filePath : join(cwd, filePath);
}

/**
 * True when the path is itself test or specification code.
 *
 * Matches on path segments and filename shapes rather than a substring, so a
 * module merely *named* around the word (untested.rs, latest.rs, contest.rs)
 * does not exempt itself from the guard.
 */
export function isTestPath(filePath: string): boolean {
  const parts = filePath.split(/[/\\]/).filter(Boolean);
  const file = parts[parts.length - 1] ?? "";
  const stem = file.replace(/\.[^.]+$/, "");

  if (file.endsWith(".feature")) return true;
  // `-d` is Vitest's type-test suffix, e.g. `dto.test-d.ts`.
  if (/\.(test|spec|cy|stories)(-d)?\.[cm]?[jt]sx?$/.test(file)) return true;
  // Storybook-only support modules, e.g. `widget.story-harness.ts`.
  if (/\.story-[\w-]+\.[cm]?[jt]sx?$/.test(file)) return true;
  if (/^test_.+$/.test(stem) || /.+_test$/.test(stem)) return true;
  // Test support that lives outside test-named files: mocks, mock data and test data.
  if (/[.-](?:mocks?|mock-data|test-data)\.[cm]?[jt]sx?$/.test(file)) return true;

  return parts
    .slice(0, -1)
    .some((dir) => ["test", "tests", "spec", "specs", "__tests__", "features", ".storybook", "support", "fixtures",
      "playwright-shared"].includes(dir) || dir.endsWith("-integration"));
}

/** Languages whose test layout this guard can reason about. */
export function isTrackedSource(filePath: string): boolean {
  // Tool configuration such as `eslint.config.ts` is a build file, like Cargo.toml.
  if (/\.config\.tsx?$/.test(basename(filePath))) return false;
  return filePath.endsWith(".rs") || filePath.endsWith(".ts") || filePath.endsWith(".tsx");
}

/** Nearest ancestor directory holding a Cargo.toml, i.e. the crate root. */
export function crateRootOf(sourcePath: string): string | null {
  let dir = dirname(sourcePath);
  for (;;) {
    if (existsSync(join(dir, "Cargo.toml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// Tests inside the source: `#[cfg(test)]` or a gated form like `#[cfg(all(test, feature = "ssr"))]`
// (a `test-utils` gate is not test code), or Vitest's in-source `if (import.meta.vitest)` block.
const INLINE_RUST_TESTS = /#\s*\[\s*cfg\s*\([^#\]]*\btest\b(?!-)[^#\]]*\)\s*\]/;
const IN_SOURCE_VITEST = /\bimport\.meta\.vitest\b/;

/** Evidence that `text`, the current or new content of `sourcePath`, carries its own tests. */
export function findTestEvidenceInText(sourcePath: string, text: string): string | null {
  if (sourcePath.endsWith(".rs") && INLINE_RUST_TESTS.test(text)) return `${sourcePath}: #[cfg(test)] mod tests`;
  if (/\.tsx?$/.test(sourcePath) && IN_SOURCE_VITEST.test(text)) return `${sourcePath}: import.meta.vitest block`;
  return null;
}

function inlineEvidenceOnDisk(sourcePath: string): string | null {
  try {
    return findTestEvidenceInText(sourcePath, readFileSync(sourcePath, "utf8"));
  } catch {
    return null;
  }
}

function directoryHasRustFiles(dir: string, depth = 3): boolean {
  try {
    return readdirSync(dir, { withFileTypes: true }).some((entry) => {
      if (entry.isFile()) return entry.name.endsWith(".rs");
      // Cargo test targets may live in subdirectories (tests/e2e/main.rs),
      // so look a few levels down rather than only at direct children.
      return depth > 0 && entry.isDirectory()
        ? directoryHasRustFiles(join(dir, entry.name), depth - 1)
        : false;
    });
  } catch {
    return false;
  }
}

export function findRustTestEvidence(sourcePath: string): string | null {
  const dir = dirname(sourcePath);
  const stem = basename(sourcePath, ".rs");

  const sibling = join(dir, `${stem}_test.rs`);
  if (existsSync(sibling)) return sibling;

  const inline = inlineEvidenceOnDisk(sourcePath);
  if (inline) return inline;

  const crate = crateRootOf(sourcePath);
  if (!crate) return null;

  const integrationFile = join(crate, "tests", `${stem}.rs`);
  if (existsSync(integrationFile)) return integrationFile;

  const integrationDir = join(crate, "tests", stem);
  if (existsSync(integrationDir)) return integrationDir;

  const testsDir = join(crate, "tests");
  if (directoryHasRustFiles(testsDir)) return `${testsDir}: crate-level integration tests`;

  return null;
}

const REEXPORT = /export\s+(?:type\s+)?(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s+from\s+["'][^"']+["']\s*;?/g;

/** True for an index.ts(x) whose every statement re-exports from another module. */
function isReexportBarrel(sourcePath: string): boolean {
  if (!/^index\.tsx?$/.test(basename(sourcePath)) || !existsSync(sourcePath)) return false;
  const code = readFileSync(sourcePath, "utf-8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  return code.replace(REEXPORT, "").trim() === "";
}

const IMPORT_FROM = /^import\s+(?:type\s+)?[^;'"]*?\sfrom\s+["'][^"']+["']\s*;?/;
const TYPE_ALIAS = /^(?:export\s+)?(?:declare\s+)?type\s+\w+(?:<[^=]*>)?\s*=/;
const BRACED_DECLARATION = /^(?:export\s+)?(?:(?:declare\s+)?interface|declare\s+(?:const\s+)?enum)\s+[^{;]+\{/;
const STATEMENT_START = /^(?:export|import|declare|interface|type|enum|const|let|var|function|class)\b/;

/** Skips the quoted text opening at `i`; returns its closing quote's index, or -1 when unterminated. */
function closeOfQuote(code: string, i: number): number {
  return code.indexOf(code[i], i + 1);
}

/** Index just past the brace opened at `open`, or -1 when it never closes. */
function closeOfBrace(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    const ch = code[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      i = closeOfQuote(code, i);
      if (i === -1) return -1;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}" && --depth === 0) {
      return i + 1;
    }
  }
  return -1;
}

/** Index just past a type alias's right-hand side: a top-level `;`, or a line that starts a new statement. */
function endOfTypeAlias(code: string, start: number): number {
  let depth = 0;
  for (let i = start; i < code.length; i++) {
    const ch = code[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      i = closeOfQuote(code, i);
      if (i === -1) return -1;
    } else if ("{([".includes(ch)) {
      depth++;
    } else if ("})]".includes(ch)) {
      depth--;
    } else if (depth === 0 && ch === ";") {
      return i + 1;
    } else if (depth === 0 && ch === "\n" && STATEMENT_START.test(code.slice(i + 1).trimStart())) {
      return i + 1;
    }
  }
  return depth === 0 ? code.length : -1;
}

/**
 * True for a module that holds only type-level declarations: imports with a `from`, interfaces,
 * type aliases, ambient enums and re-exports. Ordinary enums can execute initializers and
 * keep the guard, as do side-effect imports and other runtime statements.
 */
function isTypeOnlyModule(sourcePath: string): boolean {
  if (!existsSync(sourcePath)) return false;
  let code = readFileSync(sourcePath, "utf-8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const reexport = new RegExp(`^${REEXPORT.source}`);
  while ((code = code.trimStart()) !== "") {
    const simple = reexport.exec(code) ?? IMPORT_FROM.exec(code);
    if (simple) {
      code = code.slice(simple[0].length);
      continue;
    }
    const alias = TYPE_ALIAS.exec(code);
    const braced = alias ? null : BRACED_DECLARATION.exec(code);
    const end = alias
      ? endOfTypeAlias(code, alias[0].length)
      : braced ? closeOfBrace(code, braced[0].length - 1) : -1;
    if (end === -1) return false;
    code = code.slice(end).replace(/^\s*;/, "");
  }
  return true;
}

export function findTypeScriptTestEvidence(sourcePath: string): string | null {
  if (isReexportBarrel(sourcePath)) return `${sourcePath} (re-exports only)`;
  if (isTypeOnlyModule(sourcePath)) return `${sourcePath} (type declarations only)`;
  const inline = inlineEvidenceOnDisk(sourcePath);
  if (inline) return inline;
  const base = sourcePath.replace(/\.tsx?$/, "");
  const stem = basename(base, ".tsx");
  const candidates = [
    `${base}.test.ts`,
    `${base}.spec.ts`,
    `${base}.cy.ts`,
    join(dirname(base), "__tests__", `${stem}.test.ts`),
    join(dirname(base), "..", "tests", `${stem}.test.ts`),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

/** Returns a description of the test surface, or null when there is none. */
export function findTestEvidence(sourcePath: string): string | null {
  if (sourcePath.endsWith(".rs")) return findRustTestEvidence(sourcePath);
  if (sourcePath.endsWith(".ts") || sourcePath.endsWith(".tsx")) {
    return findTypeScriptTestEvidence(sourcePath);
  }
  return null;
}

function lookedForCandidates(sourcePath: string): string[] {
  if (sourcePath.endsWith(".rs")) {
    const dir = dirname(sourcePath);
    const stem = basename(sourcePath, ".rs");
    const crate = crateRootOf(sourcePath);
    return [
      join(dir, `${stem}_test.rs`),
      `${sourcePath} containing #[cfg(test)]`,
      ...(crate ? [join(crate, "tests", `${stem}.rs`), join(crate, "tests")] : []),
    ];
  }
  if (sourcePath.endsWith(".ts") || sourcePath.endsWith(".tsx")) {
    const base = sourcePath.replace(/\.tsx?$/, "");
    return [`${base}.test.ts`, `${base}.spec.ts`, `${base}.cy.ts`, `${sourcePath} containing import.meta.vitest`];
  }
  return [];
}

export default function (pi: ExtensionAPI) {
  pi.on("tool_call", async (event, ctx) => {
    const tool = event.toolName;
    if (tool !== "write" && tool !== "edit") return;

    const filePath = event.input?.path || event.input?.filePath || "";
    if (!filePath) return;

    if (isTestPath(filePath)) return;
    if (filePath.includes("vendor") || filePath.includes("node_modules")) return;

    const sourcePath = resolveSourcePath(ctx.cwd, filePath);
    if (!isTrackedSource(sourcePath)) return;
    if (findTestEvidence(sourcePath)) return;

    // A write that brings its own tests, inline in Rust or in-source in
    // TypeScript, needs no test file to exist beforehand.
    const content = event.input?.content;
    if (tool === "write" && typeof content === "string" && findTestEvidenceInText(sourcePath, content)) return;

    // A brand new file can be created alongside the test that covers it, so an
    // absent file only blocks when the crate/module has no test surface at all.
    return { block: true, reason: blockMessage(sourcePath, lookedForCandidates(sourcePath)) };
  });
}
