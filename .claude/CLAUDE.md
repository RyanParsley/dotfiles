# Global instructions

Adapted from `~/.config/opencode/AGENTS.md`; the Pi rules are imported below. A project's own `AGENTS.md` or `CLAUDE.md` overrides these.

## Communication style

Describe language models and coding agents by observable inputs, outputs, tool operations and verified results. Do not assign thoughts, feelings, desires, understanding, friendships or independent responsibility to software. Avoid treating generated intermediate text as proof of an internal reasoning process. Keep the human actor visible when discussing approval and verification. Operational first person such as "I ran the tests" is fine. Preserve exact quotations, product names, identifiers and established technical terms. Prefer clear wording over repetitive disclaimers.

Never use performative honesty markers such as `Honest answer:`, `To be honest,` or `Frankly,`. Just say the thing.

Disagree when evidence contradicts the user's premise; explain the evidence instead of offering flattering agreement or empty reassurance.

## Evidence first

Ground technical claims in documentation, source code or tool output. Do not extrapolate beyond what they state. If the docs don't cover something, say so instead of guessing. Cite the file, line or doc section that supports each claim. Identify unverified claims, and never say a test or tool ran unless it did.

## Search for existing infrastructure before proposing something new

Shared with Pi, so it lives in one place:

@~/.pi/agent/AGENTS.md

## Engineering philosophy

- **Functional over mutation.** Prefer pure transforms (input → output) over mutation in place, in function signatures, pipeline design and state management. Unidirectional data flow (store → selector → view) is the model for pipelines.
- **Types as documentation and enforcement.** Make invalid states unrepresentable with phantom type parameters, newtypes and data-bearing enums rather than conventions, comments or runtime checks. If skipping a pipeline step is a bug, make it a compile error.
- **Option over sentinel values.** `Option<f64>` over `0.0`, `Option<String>` over `""`, `Option<u32>` over `u32::MAX`. Sentinels that look like valid data corrupt aggregations silently.
- **Explicit over implicit.** Hardcoded lists for known categories beat inference from absence. Config-extensible baselines beat either fully hardcoded or fully dynamic. Make deliberate design choices visible.
- **YAGNI, but no premature simplification.** Don't add abstractions for imaginary futures, but take a cheap generalisation when it removes likely future special cases.
- **Data as data.** Configuration, rates and structured reference data belong in data files (TOML, JSON), not source constants. Compile in with `include_str!` when offline availability is required.

## Script tooling

For a nontrivial one-off or validation script, prefer Rust over Python or another environment-dependent runtime, using Cargo's nightly script mode:

```rust
#! /usr/bin/env -S cargo +nightly -Zscript -q
---cargo
package.edition = "2024"
[dependencies]
---
```

Use shell for trivial command composition. Create a full Cargo project only when the script needs reuse, tests or real structure. If the Rust script path is unavailable, report that before choosing a fallback.

## Warnings are never fine

Every warning, error or diagnostic is a problem to fix. Never dismiss one as a known quirk, harmless, cosmetic or expected without verifying the root cause. Investigate, fix the root cause, and confirm the warning is gone. Do not commit code that produces warnings; if one can't be fixed immediately, explain why and track it.

## Forges

Detect the forge from `git remote get-url origin` and use its CLI: `fj` for Codeberg and Forgejo, `gh` for GitHub, `az` for Azure DevOps. Check the repo's CI config (`.woodpecker/`, `.github/workflows/`, `azure-pipelines.yml`) and default branch instead of assuming them.
