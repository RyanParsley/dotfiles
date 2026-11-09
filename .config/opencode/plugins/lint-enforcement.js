/**
 * Lint Enforcement Plugin — Blocks disabling of linters
 *
 * Prevents commits that contain inline lint disabling comments like:
 * - eslint-disable
 * - stylelint-disable
 * - tslint:disable
 * - disable-next-line
 *
 * Uses the tool execute.before hook to intercept shell git commit calls, reads
 * staged content via `git diff --cached`, and scans it for disable patterns.
 *
 * V2 notes: loaded automatically from the global plugins directory.
 */

import { execFile } from "node:child_process";
import { Plugin } from "@opencode/plugin";

const DISABLE_PATTERNS = [
  /eslint-disable/,
  /stylelint-disable/,
  /tslint:disable/,
  /disable-next-line/,
  /disable-line/,
  /golint:disable/,
  /ruff:disable/,
  /pylint:disable/,
];

const SOURCE_FILE_RE = /\.(js|ts|jsx|tsx|py|go|rs|css|scss|less)$/;

function isGitCommit(command) {
  return (
    typeof command === "string" &&
    command.includes("git commit") &&
    !command.includes("--amend") &&
    !command.includes("--dry-run")
  );
}

function stagedDiff(directory) {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-C", directory, "diff", "--cached", "--unified=0"],
      { maxBuffer: 10 * 1024 * 1024 },
      (error, stdout) => {
        resolve(error ? "" : (stdout ?? ""));
      },
    );
  });
}

export default Plugin.define({
  id: "lint-enforcement",
  async setup(ctx) {
    const directory = ctx.location.directory;

    await ctx.tool.hook("execute.before", async (event) => {
      if (event.tool !== "shell") return;

      const command = event.input?.command || "";
      if (!isGitCommit(command)) return;

      // Get staged diff: added (+) lines only, unified=0 to keep it tight
      const diff = await stagedDiff(directory);
      if (!diff) return;

      // Parse the diff into per-file sections and scan added lines
      const findings = [];
      let currentFile = null;

      for (const line of diff.split("\n")) {
        // +++ b/path/to/file.rs
        if (line.startsWith("+++ b/")) {
          currentFile = line.slice(6);
          continue;
        }

        // Skip files that aren't source files we care about
        if (!currentFile || !SOURCE_FILE_RE.test(currentFile)) continue;

        // Only look at added lines (starts with +, not +++)
        if (!line.startsWith("+") || line.startsWith("+++")) continue;

        const content = line.slice(1); // strip leading +
        for (const pattern of DISABLE_PATTERNS) {
          if (pattern.test(content)) {
            findings.push(`${currentFile}: ${content.trim()}`);
            break;
          }
        }
      }

      if (findings.length === 0) return;

      const list = findings.map((f) => `  ${f}`).join("\n");
      throw new Error(
        `\n❌ Lint disable comments found in staged changes:\n${list}\n\n` +
          `Lint disable comments are not allowed. Fix the underlying issues instead.`,
      );
    });
  },
});
