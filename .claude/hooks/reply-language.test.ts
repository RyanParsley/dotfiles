import { describe, expect, test } from "bun:test";
import { runHook } from "./test-support.test.ts";

const FLAGGED = "Claude thinks the tests pass.\n";
const CLEAN = "I ran the tests; 12 passed.\n";

const display = (delta: string) =>
  runHook("reply-language.ts", {
    hook_event_name: "MessageDisplay",
    message_id: "m1",
    index: 0,
    final: true,
    delta,
  });

const stop = (message: string, active = false) =>
  runHook("reply-language.ts", {
    hook_event_name: "Stop",
    stop_hook_active: active,
    last_assistant_message: message,
  });

describe("MessageDisplay", () => {
  test("withholds a flagged batch on screen", () => {
    const run = display(FLAGGED);
    expect(run.code).toBe(0);
    expect(JSON.parse(run.stdout).displayContent).toContain("withheld");
  });

  test("leaves a clean batch unchanged", () => {
    const run = display(CLEAN);
    expect(run.code).toBe(0);
    expect(run.stdout.trim()).toBe("");
  });
});

describe("Stop", () => {
  test("asks for a rewrite of a flagged reply", () => {
    const output = JSON.parse(stop(FLAGGED).stdout);
    expect(output.decision).toBe("block");
    expect(output.reason).toContain("ascribed-mental-state");
  });

  test("lets a clean reply finish", () => {
    expect(stop(CLEAN).stdout.trim()).toBe("");
  });

  test("does not block again while already continuing from a stop hook", () => {
    expect(stop(FLAGGED, true).stdout.trim()).toBe("");
  });
});
