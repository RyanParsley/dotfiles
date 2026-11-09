import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { Plugin } from "@opencode/plugin";

const TEST_COVERAGE_BLOCK_MESSAGE = `
╔══════════════════════════════════════════════════════════════════╗
║  TEST COVERAGE REQUIRED                                          ║
╠══════════════════════════════════════════════════════════════════╣
║  No test exists for this source file.                             ║
║                                                                  ║
║  RULES (per AGENTS.md "Definition of Done"):                      ║
║  - New component/widget: at least one snapshot test              ║
║  - New function/method: unit tests for happy path + edge cases    ║
║  - Bug fix: regression test that would have caught the bug       ║
║                                                                  ║
║  Write tests BEFORE committing source code changes.              ║
║  The test IS the log - don't add prints, add assertions.          ║
╚══════════════════════════════════════════════════════════════════╝
`;

function getTestFileForSource(sourcePath: string): string | null {
  if (sourcePath.endsWith(".rs")) {
    const base = sourcePath.replace(/\.rs$/, "");
    return `${base}_test.rs`;
  }
  if (sourcePath.endsWith(".ts") || sourcePath.endsWith(".tsx")) {
    const base = sourcePath.replace(/\.tsx?$/, "");
    return `${base}.test.ts`;
  }
  return null;
}

export default Plugin.define({
  id: "tdd-enforcement",
  async setup(ctx) {
    const directory = ctx.location.directory;

    function checkTestCoverage(filePath: string): boolean {
      const testFile = getTestFileForSource(filePath);
      if (!testFile) return true;

      const testPath = resolve(directory, testFile);
      return existsSync(testPath);
    }

    await ctx.tool.hook("execute.before", (event) => {
      const tool = event.tool;
      const isEditTool = tool === "edit" || tool === "write";

      if (!isEditTool) return;

      const filePath = event.input?.filePath || "";
      if (!filePath) return;

      if (filePath.includes("test") || filePath.includes("spec")) return;
      if (filePath.includes("vendor")) return;

      const hasCoverage = checkTestCoverage(filePath);
      if (!hasCoverage) {
        console.error(
          `[tdd-enforcement] TEST COVERAGE BLOCKED: ${filePath} has no test file`,
        );

        throw new Error(TEST_COVERAGE_BLOCK_MESSAGE);
      }
    });
  },
});
