#!/usr/bin/env bun
/**
 * Claude Code MessageDisplay and Stop hook — the reply half of
 * llm-language-guard, which Pi enforces by masking a flagged reply.
 *
 * - MessageDisplay: a streamed batch with findings is replaced on screen by the
 *   checker's WITHHELD notice. Display-only: the transcript keeps the text.
 * - Stop: a finished reply with findings is sent back for a rewrite, once.
 *   `stop_hook_active` stops a reply that still fails from looping.
 *
 * Both print JSON on stdout and exit 0, as the hooks reference specifies for
 * these events' structured output.
 */

import { homedir } from "node:os";
import { join } from "node:path";

const language = await import(join(homedir(), "Notes/Tools/llm-language-guard/src/check.mjs"));

type Finding = { rule: string; text: string; suggestion: string };

const findingsIn = (text: unknown): Finding[] =>
  typeof text === "string" && text.trim() ? language.check(text, { scope: "assistant" }) : [];

const input = JSON.parse(await Bun.stdin.text());

switch (input.hook_event_name) {
  case "MessageDisplay": {
    if (findingsIn(input.delta).length > 0) {
      console.log(JSON.stringify({ displayContent: `${language.WITHHELD}\n` }));
    }
    break;
  }
  case "Stop": {
    if (input.stop_hook_active) break;
    const findings = findingsIn(input.last_assistant_message);
    if (findings.length === 0) break;
    console.log(
      JSON.stringify({
        decision: "block",
        reason:
          "The language check withheld part of the last reply. Rewrite it, describing observable operations:\n" +
          findings.map((f) => `  ${f.rule}: "${f.text}" — ${f.suggestion}`).join("\n"),
      }),
    );
    break;
  }
}
