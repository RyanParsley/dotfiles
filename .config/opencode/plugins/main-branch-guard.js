/**
 * Main Branch Guard Plugin — Global protection against committing to main/default branch
 *
 * Blocks ALL attempts to commit directly to the default branch.
 * This is a HARD guard — it throws and blocks execution.
 *
 * Checks the actual current branch via git, not the command string.
 * Also checks worktree branches — if any worktree is on a feature branch,
 * assumes the user is working there and allows the commit.
 *
 * V2 notes: loaded automatically from the global plugins directory.
 */

import { execFile } from "node:child_process";
import { Plugin } from "@opencode/plugin";

const BLOCK_MESSAGE = `\n╔══════════════════════════════════════════════════════════════════╗
║  MAIN BRANCH COMMIT BLOCKED                                      ║
╠══════════════════════════════════════════════════════════════════╣
║  NEVER commit directly to main (or the default branch).          ║
║                                                                  ║
║  Always work on a feature/fix branch and merge via PR.           ║
║                                                                  ║
║  Correct workflow:                                               ║
║  1. git worktree add ../project-{branch} -b {branch}             ║
║  2. Make changes and commit on the branch                        ║
║  3. Rebase onto main before pushing                              ║
║  4. Push and create a PR                                         ║
╚══════════════════════════════════════════════════════════════════╝\n`;

function git(args) {
  return new Promise((resolve) => {
    execFile(
      "git",
      args,
      { maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({ ok: !error, stdout: stdout ?? "", stderr: stderr ?? "" });
      },
    );
  });
}

export default Plugin.define({
  id: "main-branch-guard",
  async setup(ctx) {
    const repoDir = ctx.location.directory;

    await ctx.tool.hook("execute.before", async (event) => {
      if (event.tool !== "shell") return;

      const command = event.input?.command || "";

      // Only intercept git commit or git push commands
      const isCommit = /^git\s+commit\b/.test(command);
      const isPush = /^git\s+push\b/.test(command);

      if (!isCommit && !isPush) return;

      // Get the default branch
      let defaultBranch = "main";
      const head = await git([
        "-C",
        repoDir,
        "symbolic-ref",
        "refs/remotes/origin/HEAD",
      ]);
      if (head.ok) {
        const ref = head.stdout.trim();
        if (ref) defaultBranch = ref.split("/").pop() || "main";
      }

      // Check the main repo branch
      const branchResult = await git(["-C", repoDir, "branch", "--show-current"]);
      if (!branchResult.ok) return; // Can't determine, allow
      const mainBranch = branchResult.stdout.trim();

      // If main repo is on a feature branch, allow
      if (
        mainBranch !== defaultBranch &&
        mainBranch !== "main" &&
        mainBranch !== "master"
      ) {
        return;
      }

      // Check worktrees — if any worktree is on a feature branch, allow
      const wtResult = await git([
        "-C",
        repoDir,
        "worktree",
        "list",
        "--porcelain",
      ]);
      if (wtResult.ok) {
        const worktrees = wtResult.stdout.trim().split("\n\n").filter(Boolean);

        for (const wt of worktrees) {
          const wtBranch = wt.match(/^branch\s+(.+)$/m)?.[1];
          if (wtBranch) {
            // branch line looks like: branch refs/heads/feat/my-feature
            const branchName = wtBranch.split("/").slice(3).join("/");
            if (
              branchName !== defaultBranch &&
              branchName !== "main" &&
              branchName !== "master"
            ) {
              return; // Allow — there's a worktree on a feature branch
            }
          }
        }
      }

      // All checks indicate we're on the default branch
      console.error(
        `[main-branch-guard] Blocked ${isCommit ? "commit" : "push"} on ${mainBranch}: ${command.slice(0, 200)}`,
      );

      throw new Error(BLOCK_MESSAGE);
    });
  },
});
