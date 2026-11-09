/**
 * File Size Guard Plugin — Blocks oversized files
 *
 * Enforces maximum line count per file to prevent the "huge files"
 * anti-pattern. Configurable threshold (default: 300 lines).
 *
 * Install: Place in ~/.config/opencode/plugins/file-size-guard.js
 * V2 notes: loaded automatically from the global plugins directory.
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Plugin } from "@opencode/plugin";

const MAX_LINES = 300;

const SIZE_BLOCK_MESSAGE = `
╔══════════════════════════════════════════════════════════════════╗
║  FILE SIZE LIMIT EXCEEDED                                         ║
╠══════════════════════════════════════════════════════════════════╣
║  This file exceeds ${MAX_LINES} lines.                              ║
║                                                                  ║
║  REFACTOR REQUIRED:                                               ║
║  - Split into smaller modules/files                               ║
║  - Extract related functions into separate files                  ║
║  - Use composition over monolith                                  ║
║                                                                  ║
║  Small files are easier to: read, test, review, and reason about.  ║
╚══════════════════════════════════════════════════════════════════╝
`;

export default Plugin.define({
  id: "file-size-guard",
  async setup(ctx) {
    const directory = ctx.location.directory;

    function getLineCount(filePath) {
      const content = readFileSync(filePath, "utf-8");
      return content.split("\n").length;
    }

    await ctx.tool.hook("execute.before", (event) => {
      if (event.tool !== "edit" && event.tool !== "write") return;

      const filePath = event.input?.filePath || "";
      if (!filePath) return;

      if (filePath.includes("vendor") || filePath.includes("node_modules")) {
        return;
      }

      const fullPath = resolve(directory, filePath);
      if (!existsSync(fullPath)) return;

      const lineCount = getLineCount(fullPath);
      if (lineCount > MAX_LINES) {
        console.error(
          `[file-size-guard] File too large: ${filePath} has ${lineCount} lines (max: ${MAX_LINES})`,
        );

        throw new Error(SIZE_BLOCK_MESSAGE);
      }
    });
  },
});
