import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";

const theme = JSON.parse(
  readFileSync(new URL("../themes/nord.json", import.meta.url), "utf8"),
);
const resolve = (role: string): string => {
  const value = theme.colors[role];
  assert.equal(typeof value, "string", `Missing color for ${role}`);
  return theme.vars[value] ?? value;
};
const canonical = [
  "#2E3440", "#3B4252", "#434C5E", "#4C566A",
  "#D8DEE9", "#E5E9F0", "#ECEFF4", "#8FBCBB",
  "#88C0D0", "#81A1C1", "#5E81AC", "#BF616A",
  "#D08770", "#EBCB8B", "#A3BE8C", "#B48EAD",
];

describe("Pi Nord theme", () => {
  it("uses Nord colors with documented comment and error-panel extensions", () => {
    assert.equal(theme.name, "nord");
    assert.equal(theme.appearance, "dark");
    assert.equal(Object.keys(theme.colors).length, 56);
    for (const [index, color] of canonical.entries()) {
      assert.equal(theme.vars[`nord${index}`], color);
    }
    for (const role of Object.keys(theme.colors)) {
      const expected = ["dim", "thinkingText", "syntaxComment"].includes(role)
        ? ["#616E88"]
        : role === "toolErrorBg" ? ["#4D2B2E"] : canonical;
      assert.ok(expected.includes(resolve(role)), `${role}: ${resolve(role)}`);
    }
    for (const value of Object.values(theme.export) as string[]) {
      assert.ok(canonical.includes(theme.vars[value] ?? value));
    }
  });

  it("keeps successful tools and message panels neutral but distinguishes errors", () => {
    assert.equal(resolve("toolErrorBg"), "#4D2B2E");
    assert.notEqual(resolve("toolErrorBg"), resolve("toolSuccessBg"));
    for (const role of [
      "toolPendingBg", "toolSuccessBg",
      "userMessageBg", "customMessageBg",
    ]) {
      assert.equal(resolve(role), "#3B4252", role);
    }
    for (const role of [
      "text", "muted", "toolOutput", "userMessageText",
      "customMessageText", "toolDiffContext",
    ]) {
      assert.equal(resolve(role), "#D8DEE9", role);
    }
    assert.equal(resolve("toolDiffAdded"), "#A3BE8C");
    assert.equal(resolve("toolDiffRemoved"), "#BF616A");
  });

  it("matches Nord Vim syntax assignments", () => {
    const expected = {
      syntaxKeyword: "#81A1C1",
      syntaxType: "#81A1C1",
      syntaxOperator: "#81A1C1",
      syntaxFunction: "#88C0D0",
      syntaxVariable: "#D8DEE9",
      syntaxString: "#A3BE8C",
      syntaxNumber: "#B48EAD",
      syntaxPunctuation: "#ECEFF4",
      syntaxComment: "#616E88",
    };
    for (const [role, color] of Object.entries(expected)) {
      assert.equal(resolve(role), color, role);
    }
  });

  it("matches Nord Vim Markdown assignments with quiet structural borders", () => {
    const expected = {
      mdHeading: "#88C0D0",
      mdLink: "#88C0D0",
      mdLinkUrl: "#D8DEE9",
      mdCode: "#8FBCBB",
      mdCodeBlock: "#8FBCBB",
      mdQuote: "#8FBCBB",
      mdListBullet: "#81A1C1",
      mdCodeBlockBorder: "#4C566A",
      mdQuoteBorder: "#4C566A",
      mdHr: "#4C566A",
    };
    for (const [role, color] of Object.entries(expected)) {
      assert.equal(resolve(role), color, role);
    }
  });

  it("renders failed tools differently with readable output in the installed Pi runtime", {
    skip: !process.env.PI_PACKAGE_DIR,
  }, async () => {
    const moduleAt = (path: string) => import(pathToFileURL(
      `${process.env.PI_PACKAGE_DIR}/${path}`,
    ).href);
    const { loadThemeFromPath, setThemeInstance, setThemeJsonValidator } = await moduleAt(
      "dist/modes/interactive/theme/theme.js",
    );
    const { validateThemeJson } = await moduleAt(
      "dist/modes/interactive/theme/theme-schema.js",
    );
    const { ToolExecutionComponent } = await moduleAt(
      "dist/modes/interactive/components/tool-execution.js",
    );
    const { wcagContrast } = await moduleAt(
      "dist/modes/interactive/theme/system-theme.js",
    );
    setThemeJsonValidator(validateThemeJson);
    setThemeInstance(loadThemeFromPath(
      new URL("../themes/nord.json", import.meta.url).pathname, "truecolor",
    ));
    const render = (isError: boolean) => {
      const tool = new ToolExecutionComponent(
        "bash", "smoke", { command: "printf sample" }, { showImages: false },
        undefined, { requestRender() {} }, process.cwd(),
      );
      tool.updateResult({ content: [{ type: "text", text: "Sample output" }], isError });
      return tool.render(80).join("\n");
    };
    const backgrounds = (text: string) => [...new Set(
      text.match(/\x1b\[48;2;\d+;\d+;\d+m/g),
    )];
    assert.notDeepEqual(backgrounds(render(true)), backgrounds(render(false)));
    assert.ok(render(true).includes("\x1b[48;2;77;43;46m"));
    const rgb = (hex: string) => ({
      r: parseInt(hex.slice(1, 3), 16),
      g: parseInt(hex.slice(3, 5), 16),
      b: parseInt(hex.slice(5, 7), 16),
    });
    assert.ok(wcagContrast(rgb(resolve("toolOutput")), rgb(resolve("toolErrorBg"))) >= 4.5);
  });

  it("selects the shared theme in the home profile", () => {
    const settings = JSON.parse(readFileSync(
      new URL("../../../../pi-home/.pi/agent/settings.json", import.meta.url),
      "utf8",
    ));
    assert.equal(settings.theme, theme.name);
  });
});
