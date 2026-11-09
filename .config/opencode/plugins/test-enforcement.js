/**
 * Test Enforcement Plugin
 *
 * Auto-detects the test framework for a project and provides helpful
 * test-running and pre-commit gating. Never lectures. Only activates
 * when a known framework is detected.
 *
 * Supports: Rust (cargo), Node (npm/pnpm/yarn), Python (pytest),
 * Go (go test), Ruby (rspec/cucumber).
 *
 * Install: Place in ~/.config/opencode/plugins/test-enforcement.js
 * V2 notes: loaded automatically from the global plugins directory.
 */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Plugin } from "@opencode/plugin";

const DEBOUNCE_MS = 2000;

function runCommand(command, args, directory) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { cwd: directory, maxBuffer: 10 * 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({ ok: !error, stdout: stdout ?? "", stderr: stderr ?? "" });
      },
    );
  });
}

// Framework detection rules: ordered by specificity
const FRAMEWORKS = [
  {
    name: "rust",
    files: ["Cargo.toml"],
    run: async (directory) => {
      const result = await runCommand("cargo", ["test"], directory);
      return parseCargoOutput(result);
    },
    watchPatterns: [".rs"],
  },
  {
    name: "node",
    files: ["package.json"],
    run: async (directory) => {
      // Prefer pnpm > yarn > npm
      const pkgManager = existsSync(join(directory, "pnpm-lock.yaml"))
        ? "pnpm"
        : existsSync(join(directory, "yarn.lock"))
          ? "yarn"
          : "npm";
      const result = await runCommand(pkgManager, ["test"], directory);
      return parseGenericOutput(result, "node");
    },
    watchPatterns: [".test.", ".spec.", "test/", "tests/", "__tests__/"],
  },
  {
    name: "python",
    files: ["pytest.ini", "pyproject.toml", "setup.py", "setup.cfg"],
    run: async (directory) => {
      const result = await runCommand("python", ["-m", "pytest"], directory);
      return parseGenericOutput(result, "pytest");
    },
    watchPatterns: ["test_", "_test.py", "tests/"],
  },
  {
    name: "go",
    files: ["go.mod"],
    run: async (directory) => {
      const result = await runCommand("go", ["test", "./..."], directory);
      return parseGoOutput(result);
    },
    watchPatterns: ["_test.go"],
  },
  {
    name: "ruby",
    files: [".rspec", "features/"],
    run: async (directory) => {
      if (existsSync(join(directory, "features"))) {
        const result = await runCommand("bundle", ["exec", "cucumber"], directory);
        return parseCucumberOutput(result);
      }
      const result = await runCommand("bundle", ["exec", "rspec"], directory);
      return parseGenericOutput(result, "rspec");
    },
    watchPatterns: ["_spec.rb", ".feature", "features/"],
  },
];

function parseCargoOutput(result) {
  const output = stringify(result);
  const passMatch = output.match(/(\d+) passed/);
  const failMatch = output.match(/(\d+) failed/);
  const totalMatch = output.match(/running (\d+) test/);
  const total = totalMatch ? parseInt(totalMatch[1]) : 0;
  const passed = passMatch ? parseInt(passMatch[1]) : 0;
  const failed = failMatch ? parseInt(failMatch[1]) : 0;
  return {
    total,
    passed,
    failed,
    allPassed: failed === 0 && total > 0,
    output: output.slice(0, 500),
  };
}

function parseGoOutput(result) {
  const output = stringify(result);
  const passMatch = output.match(/^(ok\s+\d+|[\s\S]*?PASS)/m);
  const failMatch = output.match(/^(FAIL|[\s\S]*?--- FAIL:)/m);
  const allPassed = !failMatch && passMatch;
  return {
    total: null,
    passed: allPassed ? 1 : 0,
    failed: allPassed ? 0 : 1,
    allPassed,
    output: output.slice(0, 500),
  };
}

function parseCucumberOutput(result) {
  const output = stringify(result);
  const scenariosMatch = output.match(
    /(\d+) scenarios? \((\d+) passed, (\d+) skipped, (\d+) failed\)/,
  );
  if (!scenariosMatch) return null;
  const failed = parseInt(scenariosMatch[4]);
  const total = parseInt(scenariosMatch[1]);
  return {
    total,
    passed: parseInt(scenariosMatch[2]),
    skipped: parseInt(scenariosMatch[3]),
    failed,
    allPassed: failed === 0,
    output: output.slice(0, 500),
  };
}

function parseGenericOutput(result, label) {
  const output = stringify(result);
  // Heuristic: look for common pass/fail indicators
  const failMatch =
    output.match(/(\d+)\s+failed/) ||
    output.match(/FAIL/) ||
    output.match(/Error:/);
  const passMatch =
    output.match(/(\d+)\s+passed/) ||
    output.match(/success/i) ||
    output.match(/PASS/);
  const failed = failMatch ? parseInt(failMatch[1]) || 1 : 0;
  const passed = passMatch ? parseInt(passMatch[1]) || 1 : 0;
  return {
    total: passed + failed,
    passed,
    failed,
    allPassed: failed === 0 && passed > 0,
    output: output.slice(0, 500),
  };
}

function stringify(result) {
  return result.stdout ? result.stdout : result.stderr ? result.stderr : "";
}

function detectFramework(directory) {
  for (const fw of FRAMEWORKS) {
    if (fw.files.some((f) => existsSync(join(directory, f)))) {
      return fw;
    }
  }
  return null;
}

function isWatchedFile(filePath, framework) {
  if (!filePath) return false;
  return framework.watchPatterns.some((pattern) => filePath.includes(pattern));
}

function isGitCommitCommand(args) {
  if (!args || !args.command) return false;
  const cmd = args.command;
  return (
    cmd.includes("git commit") &&
    !cmd.includes("git commit --amend") &&
    !cmd.includes("--dry-run")
  );
}

export default Plugin.define({
  id: "test-enforcement",
  async setup(ctx) {
    const directory = ctx.location.directory;
    const framework = detectFramework(directory);

    if (!framework) {
      // Quietly exit: no test framework detected
      return;
    }

    let lastResult = null;
    let lastRunTime = 0;
    let isRunning = false;

    console.log(
      `[test-enforcement] Detected ${framework.name} test framework — auto-test enabled`,
    );

    async function runTests() {
      const now = Date.now();
      if (now - lastRunTime < DEBOUNCE_MS || isRunning) return;
      isRunning = true;
      lastRunTime = now;

      try {
        const result = await framework.run(directory);
        lastResult = result;

        if (result) {
          const message =
            result.failed > 0
              ? `${result.failed} test(s) failing — ${framework.name}`
              : result.passed > 0
                ? `${result.passed} test(s) passing — ${framework.name}`
                : `Tests ran — no results parsed — ${framework.name}`;

          if (result.failed > 0) {
            console.warn(`[test-enforcement] ${message}`);
          } else {
            console.log(`[test-enforcement] ${message}`);
          }
        }
      } catch (e) {
        lastResult = null;
        console.error(`[test-enforcement] Test run failed: ${e.message}`);
      } finally {
        isRunning = false;
      }
    }

    // Auto-run on watched file changes
    const controller = new AbortController();
    void (async () => {
      for await (const event of ctx.event.subscribe({
        types: ["filesystem.changed"],
        signal: controller.signal,
      })) {
        if (event.data?.event === "unlink") continue;
        if (isWatchedFile(event.data?.file, framework)) {
          await runTests();
        }
      }
    })().catch((error) => {
      console.error("[test-enforcement] Event subscription failed", error);
    });

    // Pre-commit gate: only if we have a failing result
    await ctx.tool.hook("execute.before", async (event) => {
      if (event.tool !== "shell") return;
      if (!isGitCommitCommand(event.input)) return;

      // Re-run fresh before allowing commit
      await runTests();

      if (lastResult && !lastResult.allPassed) {
        const { failed, passed, total } = lastResult;
        const msg =
          `Test enforcement: ${failed} test(s) failing (${passed}/${total} passing).\n` +
          `Fix the failing tests before committing.`;
        throw new Error(msg);
      }
    });

    return () => controller.abort();
  },
});
