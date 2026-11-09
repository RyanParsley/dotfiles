---
name: handoff
description: Compact the current conversation into the repo-tracked handoff document at docs/tickets/handoff.md so a fresh session can continue the work.
argument-hint: "What will the next session be used for?"
disable-model-invocation: true
---

Write a handoff document summarising the current conversation so a fresh agent can
continue the work.

## Where it goes

`docs/tickets/handoff.md` in the current repository. **Rewrite the file from
scratch; do not append to it.** Stale session state in a handoff is worse than no
handoff, because the next agent trusts it.

That path is chosen deliberately: it is version-controlled, it travels with the
branch, and in a `rust-standard` repo `docs/tickets/**` is excluded from the prose
and markdown gates (vale, rumdl, docs-check), so a working record does not have to
read like a book page.

If the repo has no `docs/tickets/`, create it. If there is no repository at all,
fall back to the OS temporary directory and say so in the reply.

If `AGENTS.md` (or the project's steering file) has no line telling a session to
read the handoff first, add one. A handoff nothing points at is a file nobody opens.

## Headings

If the file already exists, keep its headings stable so sessions stay comparable.
When creating it fresh, use:

- **Where things stand** - branch, committed or pushed or clean, in-flight CI, gate result.
- **The instruction that changed an answer** - any standing preference the human
  stated, and the decision it overturned.
- **Records waiting on a human** - decisions settled in conversation but not yet
  accepted, with the exact command that accepts each.
- **Frontier, and what is blocked** - what is open, unblocked, and blocked, plus the
  per-session rules that apply (for wayfinding: one ticket per session, research
  exempt).
- **Facts a fresh session should not rediscover** - environment measurements, tool
  versions on both sides of a gate, CLI quirks and their working form.
- **Open questions that are not tickets yet** - things noticed but not framed.

## Verify, do not remember

Fill each fact by running the command that proves it, in this repo:

- `git status --short`, `git log origin/<branch>..HEAD --oneline` for push state.
- `just ci` for the gate, and read the output rather than the exit code.
- `adrs list` and `adrs doctor` for record status and health.
- `fj actions -H <host> -r <owner>/<repo> tasks` for pipeline state; job logs come
  from `GET /api/v1/repos/<owner>/<repo>/actions/jobs/<id>/logs`.

Substitute the equivalents in other repos. Where a command is not available, go find
out some other way or write down explicitly that the claim is unverified. Never state
an API name, version, schedule, config key, or file path that has not just been read
from the source, the crate, a registry response, or tool output. The typical failure
of a handoff is that it records what the agent believed.

## Content rules

- Do not duplicate what other artifacts already hold (specs, plans, ADRs, tickets,
  commits, diffs). Reference them by path and move on.
- Capture the four things that are easiest to lose: whether work is committed,
  pushed, and clean (say all three); every decision awaiting human acceptance with
  its accepting command; any recommendation in the docs resting on preference rather
  than evidence, written as something owed and filed in the ticket that must pay it;
  and expensive-to-rederive environment facts.
- Flag drift you notice on the way, especially a tool pinned in CI whose version
  differs from the machine writing the content. Fix it in the same pass or open a
  record for it, and say which you did.
- Redact secrets: token *values*, passwords, keys, PII. Referring to a secret by
  *name* (`FORGEJO_ACCESS_TOKEN`, `secrets.FORGEJO_TOKEN`) is fine and useful.
- Include **Suggested skills** for the next session, and mark which ones the human
  must type. Skills marked `disable-model-invocation: true` (for example `wayfinder`,
  `to-tickets`, `to-spec`, `triage`, `handoff` itself) are invisible to the next
  agent's skill list, so a suggestion the agent cannot invoke is noise unless it is
  labelled as a command for the human.

## Closing the session

Batch remaining edits into one commit, then push once. A handoff that lives only in a
local working tree cannot be read by a session on another machine.

Do not hold commits back to protect a CI measurement that the next run would take
anyway: prefer pushed work over a pristine log. If a run genuinely must not be
cancelled, set a `concurrency` group with `cancel-in-progress: false` instead of
parking commits, and say in the handoff that you did.

End the reply with one line a fresh session can act on: the next ticket to claim, or
the one command that reveals the outstanding measurement.

If the user passed arguments, treat them as a description of what the next session
will focus on and tailor the document accordingly.
