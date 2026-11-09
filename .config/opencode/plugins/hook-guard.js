/**
 * Hook Guard Plugin — Global protection against hook bypasses
 *
 * Blocks ALL attempts to bypass git hooks via --no-verify or other mechanisms.
 * This is a HARD guard — it throws and blocks execution.
 *
 * Install: Symlink or copy to ~/.config/opencode/plugins/hook-guard.js
 * V2 notes: loaded automatically from the global plugins directory.
 */

import { Plugin } from "@opencode/plugin";

const BYPASS_PATTERNS = [
  // --no-verify variants
  /--no-verify/,
  // Hooks path overrides
  /-c\s+core\.hooksPath\s*=/,
  // Direct git command with hook bypass env
  /GIT_CONFIG_GLOBAL\s*=/,
  /GIT_CONFIG_SYSTEM\s*=/,
];

const BYPASS_MESSAGE = `\n╔══════════════════════════════════════════════════════════════════╗
║  HOOK BYPASS BLOCKED                                             ║
╠══════════════════════════════════════════════════════════════════╣
║  You are NEVER allowed to bypass git hooks.                      ║
║                                                                  ║
║  Remove --no-verify or any hook bypass flag                      ║
║  and fix the ACTUAL problem instead.                             ║
║                                                                  ║
║  The lefthook pre-commit/pre-push hooks are there to catch       ║
║  exactly the mistakes you're about to make. Do not defeat them.  ║
╚══════════════════════════════════════════════════════════════════╝\n`;

export default Plugin.define({
  id: "hook-guard",
  async setup(ctx) {
    await ctx.tool.hook("execute.before", (event) => {
      if (event.tool !== "shell") return;

      const command = event.input?.command || "";

      for (const pattern of BYPASS_PATTERNS) {
        if (pattern.test(command)) {
          console.error(
            `[hook-guard] Hook bypass attempt blocked: ${command.slice(0, 200)}`,
          );

          throw new Error(BYPASS_MESSAGE);
        }
      }
    });
  },
});
