import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import defaultFactory, {
  crateRootOf,
  findTestEvidence,
  findTestEvidenceInText,
  isTestPath,
  isTrackedSource,
  resolveSourcePath,
} from "../extensions/tdd-enforcement.ts";

/** A module that carries its own Vitest tests, as Rust carries `#[cfg(test)]`. */
const IN_SOURCE_TS = [
  "export const render = () => 1;",
  "",
  "if (import.meta.vitest) {",
  "  const { it, expect } = import.meta.vitest;",
  "  it(\"renders\", () => expect(render()).toBe(1));",
  "}",
  "",
].join("\n");

/**
 * A scratch fixture tree is used instead of a real repository so the suite does
 * not depend on what happens to exist on disk outside the temp directory.
 */
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "tdd-enforcement-"));
  mkdirSync(join(root, "crates/core/src/components"), { recursive: true });
  mkdirSync(join(root, "crates/ui/src"), { recursive: true });
  writeFileSync(join(root, "crates/core/Cargo.toml"), "[package]\nname = \"core\"\n");
  writeFileSync(join(root, "crates/ui/Cargo.toml"), "[package]\nname = \"ui\"\n");
  return root;
}

describe("resolveSourcePath", () => {
  it("keeps absolute paths as-is instead of doubling cwd", () => {
    assert.equal(
      resolveSourcePath("/repo", "/repo/crates/core/src/lib.rs"),
      "/repo/crates/core/src/lib.rs",
    );
  });

  it("joins relative paths onto cwd", () => {
    assert.equal(resolveSourcePath("/repo", "crates/core/src/lib.rs"), "/repo/crates/core/src/lib.rs");
  });
});

describe("isTestPath", () => {
  it("recognises Rust integration tests and BDD features", () => {
    assert.equal(isTestPath("/repo/crates/ui/tests/integration.rs"), true);
    assert.equal(isTestPath("/repo/crates/ui/tests/cucumber.rs"), true);
    assert.equal(isTestPath("/repo/features/navigation.feature"), true);
    assert.equal(isTestPath("/repo/crates/ui/src/components/journal.rs"), false);
  });

  it("recognises *_test.rs, .test.ts, and Cypress .cy.ts files", () => {
    assert.equal(isTestPath("/repo/src/db/pins_test.rs"), true);
    assert.equal(isTestPath("/repo/extensions/main.test.ts"), true);
    assert.equal(isTestPath("/repo/src/widget.component.cy.ts"), true);
    assert.equal(isTestPath("/repo/src/widget.component.cy.tsx"), true);
    assert.equal(isTestPath("/repo/src/dto.contract.test-d.ts"), true);
  });

  it("recognises Storybook stories and story-only support modules", () => {
    assert.equal(isTestPath("/repo/src/widget.component.stories.ts"), true);
    assert.equal(isTestPath("/repo/src/widget.story-harness.ts"), true);
    assert.equal(isTestPath("/repo/src/widget.story-fixtures.ts"), true);
    assert.equal(isTestPath("/repo/libs/app/.storybook/preview.ts"), true);
  });

  it("recognises test support: mocks, fixtures, test data and integration-test libraries", () => {
    assert.equal(isTestPath("/repo/libs/loads/load-integration/support/load.mocks.ts"), true);
    assert.equal(isTestPath("/repo/libs/loads/load-integration/integration/load/x.ts"), true);
    assert.equal(isTestPath("/repo/libs/shared/playwright-shared/src/env/env.ts"), true);
    assert.equal(isTestPath("/repo/libs/app/cypress/support/mount.ts"), true);
    assert.equal(isTestPath("/repo/libs/app/fixtures/order.ts"), true);
    assert.equal(isTestPath("/repo/libs/app/src/load-details-test-data.ts"), true);
    assert.equal(isTestPath("/repo/libs/app/src/grid.mock-data.ts"), true);
    assert.equal(isTestPath("/repo/libs/app/src/support.service.ts"), false);
    assert.equal(isTestPath("/repo/libs/app/src/integration.service.ts"), false);
    assert.equal(isTestPath("/repo/src/history.ts"), false);
    assert.equal(isTestPath("/repo/src/story.service.ts"), false);
  });

  it("is not fooled by module names that merely contain the word", () => {
    assert.equal(isTestPath("/repo/crates/core/src/untested.rs"), false);
    assert.equal(isTestPath("/repo/src/latest.rs"), false);
    assert.equal(isTestPath("/repo/src/contest.rs"), false);
    assert.equal(isTestPath("/repo/src/test-helpers.rs"), false);
  });
});

describe("crateRootOf", () => {
  it("finds the nearest ancestor holding a Cargo.toml", () => {
    const root = fixture();
    try {
      const source = join(root, "crates/core/src/components/journal.rs");
      assert.equal(crateRootOf(source), join(root, "crates/core"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("returns null when no manifest is above the file", () => {
    assert.equal(crateRootOf("/definitely/not/anywhere/here/src/lib.rs"), null);
  });
});

describe("findTestEvidence — rust", () => {
  it("counts an inline #[cfg(test)] module", () => {
    const root = fixture();
    try {
      const source = join(root, "crates/core/src/components/journal.rs");
      writeFileSync(source, "pub struct Journal;\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn renders() {}\n}\n");
      assert.match(findTestEvidence(source) ?? "", /#\[cfg\(test\)\]/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("counts a feature-gated inline module: #[cfg(all(test, feature))]", () => {
    // Regression: `includes("#[cfg(test)]")` missed the common gated form,
    // blocking edits to files that plainly have tests.
    const root = fixture();
    try {
      const source = join(root, "crates/core/src/components/gated.rs");
      writeFileSync(
        source,
        "pub struct Gated;\n\n#[cfg(all(test, feature = \"ssr\"))]\nmod tests {\n    #[test]\n    fn renders() {}\n}\n",
      );
      assert.match(findTestEvidence(source) ?? "", /#\[cfg/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("does not mistake a test-utils feature gate for test code", () => {
    const root = fixture();
    try {
      const source = join(root, "crates/core/src/components/utils.rs");
      writeFileSync(
        source,
        "#[cfg(feature = \"test-utils\")]\npub mod test_support {}\n",
      );
      assert.equal(findTestEvidence(source), null);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("counts crate integration coverage in a tests subdirectory", () => {
    // Regression: tests/e2e/main.rs (a [[test]] target in a subdir) was not
    // seen by the shallow readdir, blocking every src file in the crate.
    const root = fixture();
    try {
      const source = join(root, "crates/ui/src/widgets.rs");
      writeFileSync(source, "pub struct Widgets;\n");
      mkdirSync(join(root, "crates/ui/tests/e2e"), { recursive: true });
      writeFileSync(join(root, "crates/ui/tests/e2e/main.rs"), "fn main() {}\n");
      assert.match(findTestEvidence(source) ?? "", /tests/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("counts a sibling _test.rs", () => {
    const root = fixture();
    try {
      const source = join(root, "crates/core/src/storage.rs");
      writeFileSync(source, "pub fn store() {}\n");
      writeFileSync(join(root, "crates/core/src/storage_test.rs"), "#[test]\nfn stores() {}\n");
      assert.equal(findTestEvidence(source), join(root, "crates/core/src/storage_test.rs"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("counts a matching integration test file", () => {
    const root = fixture();
    try {
      const source = join(root, "crates/ui/src/report.rs");
      writeFileSync(source, "pub fn render() {}\n");
      mkdirSync(join(root, "crates/ui/tests"), { recursive: true });
      writeFileSync(join(root, "crates/ui/tests/report.rs"), "#[test]\nfn renders() {}\n");
      assert.equal(findTestEvidence(source), join(root, "crates/ui/tests/report.rs"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("counts crate integration coverage for a module with no own tests", () => {
    const root = fixture();
    try {
      const source = join(root, "crates/ui/src/widgets.rs");
      writeFileSync(source, "pub struct Widgets;\n");
      mkdirSync(join(root, "crates/ui/tests"), { recursive: true });
      writeFileSync(join(root, "crates/ui/tests/integration.rs"), "#[test]\nfn boots() {}\n");
      assert.match(findTestEvidence(source) ?? "", /tests/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports no evidence for a source file with no test surface at all", () => {
    const root = fixture();
    try {
      const source = join(root, "crates/core/src/components/untested.rs");
      writeFileSync(source, "pub struct Untested;\n");
      assert.equal(findTestEvidence(source), null);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("findTestEvidence — typescript", () => {
  it("counts a sibling .test.ts", () => {
    const root = fixture();
    try {
      const source = join(root, "packages/app/src/render.ts");
      mkdirSync(join(root, "packages/app/src"), { recursive: true });
      writeFileSync(source, "export const render = () => {};\n");
      writeFileSync(join(root, "packages/app/src/render.test.ts"), "export {};\n");
      assert.equal(findTestEvidence(source), join(root, "packages/app/src/render.test.ts"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("counts in-source Vitest tests in the module itself", () => {
    const root = fixture();
    try {
      const source = join(root, "packages/app/src/render.ts");
      mkdirSync(join(root, "packages/app/src"), { recursive: true });
      writeFileSync(source, IN_SOURCE_TS);
      assert.equal(findTestEvidence(source), `${source}: import.meta.vitest block`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("counts a companion under a sibling tests directory", () => {
    const root = fixture();
    try {
      const source = join(root, "packages/app/src/render.ts");
      mkdirSync(join(root, "packages/app/src"), { recursive: true });
      mkdirSync(join(root, "packages/app/tests"), { recursive: true });
      writeFileSync(source, "export const render = () => {};\n");
      writeFileSync(join(root, "packages/app/tests/render.test.ts"), "export {};\n");
      assert.equal(findTestEvidence(source), join(root, "packages/app/tests/render.test.ts"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("counts a sibling Cypress component spec", () => {
    const root = fixture();
    try {
      const source = join(root, "libs/app/src/list.component.ts");
      mkdirSync(join(root, "libs/app/src"), { recursive: true });
      writeFileSync(source, "export class ListComponent {}\n");
      writeFileSync(join(root, "libs/app/src/list.component.cy.ts"), "export {};\n");
      assert.equal(findTestEvidence(source), join(root, "libs/app/src/list.component.cy.ts"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("treats an index.ts that only re-exports as needing no test", () => {
    const root = fixture();
    try {
      const barrel = join(root, "libs/api/src/index.ts");
      mkdirSync(join(root, "libs/api/src"), { recursive: true });
      writeFileSync(barrel, [
        "// Public API",
        "export * from './a.service';",
        "export { B } from './b';",
        "export type {",
        "  C, D,",
        "} from './c.interface';",
        "",
      ].join("\n"));
      assert.match(findTestEvidence(barrel) ?? "", /re-exports only/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("still guards an index.ts that declares code", () => {
    const root = fixture();
    try {
      const index = join(root, "libs/api/src/index.ts");
      mkdirSync(join(root, "libs/api/src"), { recursive: true });
      writeFileSync(index, "export * from './a';\nexport const total = 1 + 2;\n");
      assert.equal(findTestEvidence(index), null);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("treats a module that only declares types as needing no test", () => {
    const root = fixture();
    try {
      mkdirSync(join(root, "libs/api/src"), { recursive: true });
      const types = join(root, "libs/api/src/query.interface.ts");
      writeFileSync(types, [
        "/** Query shapes. */",
        "import { ESAggregation } from '@scope/common';",
        "import type {",
        "  Status,",
        "} from './status.enum';",
        "",
        "// Sent with every grid request.",
        "export interface Query<T = unknown> extends Base {",
        "  status: Status;",
        "  aggs?: { reasons: ESAggregation<{ codes: ESAggregation }> };",
        "  label: 'a{b';",
        "}",
        "",
        "export type Aggregations =",
        "  | GridAggregations",
        "  | TenderAggregations;",
        "type Pair = { left: string; right: string }",
        "export declare type Loose = Record<string, never>;",
        "",
        "export declare enum Kind {",
        "  Rail = 'R',",
        "  Truck = 'T',",
        "}",
        "export declare const enum Flag { On, Off }",
        "export type { Other } from './other';",
        "",
      ].join("\n"));
      assert.match(findTestEvidence(types) ?? "", /type declarations only/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("still guards a types module that also declares runtime code", () => {
    const root = fixture();
    try {
      mkdirSync(join(root, "libs/api/src"), { recursive: true });
      const cases: Record<string, string> = {
        "const.interface.ts": "export interface A { x: number }\nexport const DEFAULT: A = { x: 1 };\n",
        "fn.interface.ts": "export type A = string;\nexport function isA(value: unknown): value is A { return true; }\n",
        "class.model.ts": "export interface A { x: number }\nexport class B implements A { x = 1; }\n",
        "side-effect.interface.ts": "import './polyfill';\nexport interface A { x: number }\n",
        "unbalanced.interface.ts": "export interface A { x: number\n",
        "computed.enum.ts": "export enum Kind { Value = runProductionCode() }\n",
        "literal.enum.ts": "export enum Kind { On = 'on', Off = 'off' }\n",
        "const.enum.ts": "export const enum Flag { On, Off }\n",
      };
      for (const [name, code] of Object.entries(cases)) {
        const file = join(root, "libs/api/src", name);
        writeFileSync(file, code);
        assert.equal(findTestEvidence(file), null, name);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("stays out of the way for languages it does not model", () => {
    assert.equal(findTestEvidence("/repo/README.md"), null);
    assert.equal(findTestEvidence("/repo/main.py"), null);
  });
});

describe("findTestEvidenceInText", () => {
  it("counts an inline Rust test module in the text being written", () => {
    assert.equal(
      findTestEvidenceInText("/repo/crates/core/src/new.rs", "pub fn f() {}\n\n#[cfg(test)]\nmod tests {}\n"),
      "/repo/crates/core/src/new.rs: #[cfg(test)] mod tests",
    );
  });

  it("counts in-source Vitest tests in the text being written", () => {
    assert.equal(
      findTestEvidenceInText("/repo/src/render.ts", IN_SOURCE_TS),
      "/repo/src/render.ts: import.meta.vitest block",
    );
  });

  it("finds nothing in text without tests", () => {
    assert.equal(findTestEvidenceInText("/repo/src/render.ts", "export const render = () => 1;\n"), null);
    assert.equal(findTestEvidenceInText("/repo/crates/core/src/new.rs", "pub fn f() {}\n"), null);
  });

  it("stays out of the way for languages it does not model", () => {
    assert.equal(findTestEvidenceInText("/repo/main.py", "import pytest\n"), null);
  });
});

describe("isTrackedSource", () => {
  it("tracks only the languages whose test layout it understands", () => {
    assert.equal(isTrackedSource("/repo/crates/core/src/storage.rs"), true);
    assert.equal(isTrackedSource("/repo/extensions/guard.ts"), true);
    assert.equal(isTrackedSource("/repo/packages/app/render.tsx"), true);
  });

  it("stays out of the way of tool configuration written in TypeScript", () => {
    for (const path of ["/repo/eslint.config.ts", "/repo/vitest.config.ts", "/repo/packages/web/vite.config.ts"]) {
      assert.equal(isTrackedSource(path), false, `${path} is tool configuration`);
    }
  });

  it("still tracks a module merely named config", () => {
    assert.equal(isTrackedSource("/repo/src/config.ts"), true);
    assert.equal(isTrackedSource("/repo/src/app-config.ts"), true);
  });

  it("stays out of the way of build, docs and data files", () => {
    for (const path of [
      "/repo/crates/cerebro/Cargo.toml",
      "/repo/AGENTS.md",
      "/repo/.woodpecker/ci.yml",
      "/repo/justfile",
      "/repo/main.py",
      "/repo/assets/logo.svg",
    ]) {
      assert.equal(isTrackedSource(path), false, `${path} is not a tracked source file`);
    }
  });
});

describe("tool_call handler", () => {
  /** Loads the extension with a stub API and returns its tool_call handler. */
  function handler() {
    const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<unknown>>();
    defaultFactory({ on: (event: string, fn: never) => handlers.set(event, fn) } as never);
    return (path: string) =>
      handlers.get("tool_call")!({ toolName: "edit", input: { path } }, { cwd: "/repo" });
  }

  /** Like `handler`, for a write that carries the new file's content. */
  function writeHandler() {
    const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<unknown>>();
    defaultFactory({ on: (event: string, fn: never) => handlers.set(event, fn) } as never);
    return (path: string, content: string) =>
      handlers.get("tool_call")!({ toolName: "write", input: { path, content } }, { cwd: "/repo" });
  }

  it("does not block a new file that arrives with its own tests", async () => {
    const root = fixture();
    try {
      const write = writeHandler();
      assert.equal(await write(join(root, "crates/core/src/new.ts"), IN_SOURCE_TS), undefined);
      assert.equal(
        await write(join(root, "crates/core/src/new.rs"), "pub fn f() {}\n\n#[cfg(test)]\nmod tests {}\n"),
        undefined,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("blocks a new file whose content has no tests", async () => {
    const root = fixture();
    try {
      const write = writeHandler();
      const result = (await write(join(root, "crates/core/src/new.ts"), "export const f = 1;\n")) as {
        block?: boolean;
      };
      assert.equal(result?.block, true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("does not demand a companion test for a Cypress spec", async () => {
    const ask = handler();
    assert.equal(await ask("/repo/src/widget.component.cy.ts"), undefined);
  });

  it("does not block untracked file types", async () => {
    const ask = handler();
    assert.equal(await ask("/repo/crates/cerebro/Cargo.toml"), undefined);
    assert.equal(await ask("crates/cerebro/Cargo.toml"), undefined);
    assert.equal(await ask("AGENTS.md"), undefined);
  });

  it("does not block tracked source that has a test surface", async () => {
    const root = fixture();
    try {
      const source = join(root, "crates/core/src/inline.rs");
      writeFileSync(source, "pub struct Inline;\n\n#[cfg(test)]\nmod tests {}\n");
      const ask = handler();
      assert.equal(await ask(source), undefined);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("blocks tracked source with no test surface", async () => {
    const root = fixture();
    try {
      const source = join(root, "crates/core/src/untested.rs");
      writeFileSync(source, "pub struct Untested;\n");
      const ask = handler();
      const result = (await ask(source)) as { block?: boolean; reason?: string };
      assert.equal(result?.block, true);
      assert.match(result?.reason ?? "", /No test surface/);
      assert.match(result?.reason ?? "", /crates\/core\/tests/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("fixture hygiene", () => {
  const roots: string[] = [];
  before(() => {
    roots.push(fixture());
  });
  after(() => {
    for (const root of roots) {
      assert.equal(existsSync(root), false, "temp fixtures must be removed after the run");
      rmSync(root, { recursive: true, force: true });
    }
  });
  it("creates a scratch tree that is cleaned up", () => {
    assert.equal(existsSync(roots[0]), true);
    rmSync(roots[0], { recursive: true, force: true });
  });
});
