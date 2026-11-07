---
name: forgejo-actions
description: Author, debug, and operate CI/CD with Forgejo Actions (.forgejo/workflows files). Covers runner labels, checkout without node-based actions, secrets and variables via the fj CLI, triggers including schedule and workflow_dispatch, artifacts/caching/services, reusable workflows, release automation, and the GitHub Actions differences that break ported workflows. Use when setting up or fixing CI/CD on any Forgejo instance (self-hosted or Codeberg-family), editing .forgejo/workflows, act_runner logs, or fj commands.
compatibility: Requires a Forgejo instance with Actions enabled and at least one registered runner. The fj CLI (brew install forgejo-cli) and FORGEJO_ACCESS_TOKEN are needed for managing secrets, variables, and dispatching runs.
metadata:
  author: ryan
  version: "1.0"
---

# Forgejo Actions

Forgejo Actions is GitHub-Actions-*shaped* but explicitly **not compatible** ("familiarity instead of compatibility" per the official docs). Ported workflows usually break on: missing default tools in job containers, actions fetched from a different default registry, and keys that are silently ignored (`permissions:`).

## Known environment (this user's instances)

- Self-hosted instance: `forgejo.parsley.familyds.com` (also `codeberg.org` for some repos; check `git remote -v` — remotes named `forgejo`/`origin` tell you which forge you are pushing to).
- `fj` options are per-subcommand (`fj actions -H <host> -r <owner>/<repo> …`). When the repo's remote is `ssh://…:2222/…`, `-R forgejo` leaks the SSH port into the HTTPS API URL and requests fail with `corrupt message` — use `-H https://<host> -r <owner>/<repo>` instead (see `references/operating.md`). `FORGEJO_ACCESS_TOKEN` is set in the shell environment.
- The instance has a `rust` runner label observed working in `~/Projects/thisisstellar` (image `rustlang/rust:nightly-slim`, Debian trixie, amd64, no git, no node, executes steps as `bash --noprofile --norc -e -o pipefail`). Discover the full label list at `/{owner}/{repo}/settings/actions/runners` — a job with an unknown label sits queued forever.

## Setting up CI for a repository

1. **Confirm runner labels** (page above, or ask the instance admin). `runs-on` is a label match, not an image; the runner's registration decides the backend and default image.
2. **Decide the checkout strategy first.** Default: plain `git` + a scoped read PAT (`CHECKOUT_TOKEN`). Use `uses: actions/checkout@...` only when the job image actually has Node.js — JS actions execute inside the job container, and slim images have no node.
3. **Mirror local gates.** Read the repo's `justfile` / `lefthook.yml` / hooks and reproduce the same commands in CI (fmt, clippy `-D warnings`, tests, prose lint, custom guards). CI and laptop disagreeing is the failure mode to prevent.
4. **Pin the toolchain in a repo-side bootstrap script** shared by all workflows (one source of versions). The container is assumed to have only a package manager as root. If tools come from `rustup`/installers, publish PATH via `echo "$dir" >> "$GITHUB_PATH"` — steps run with `--noprofile --norc`, so profile edits never apply.
5. **Manage secrets/variables with `fj`** (see `references/operating.md`): `fj actions -H https://<host> -r <owner>/<repo> secrets create NAME DATA`. Values are write-once (cannot be read back), so get names right; workflows reference them as `${{ secrets.NAME }}`.
6. **Validate cheaply before merging.** Workflows must be on the branch that triggers them; `schedule` triggers are only read from the **default branch**. Kick a merged workflow manually with `fj actions ... dispatch <workflow-name-or-file> <ref>` instead of waiting for cron.

## Checkout recipe (no node, no actions)

Verified on `forgejo.parsley.familyds.com` (thisisstellar's ci.yml runs exactly this):

```yaml
- name: git, for checkout          # slim images have none; must precede any repo file use
  run: |
    if ! command -v git >/dev/null 2>&1; then
      apt-get update && apt-get install -y --no-install-recommends git ca-certificates
    fi
    git --version
- name: checkout
  env:
    TOKEN: ${{ secrets.CHECKOUT_TOKEN }}    # scoped PAT, read:repository
  run: |
    git init -b main "$GITHUB_WORKSPACE" && cd "$GITHUB_WORKSPACE"
    git remote add origin "https://${GITHUB_REPOSITORY%/*}:${TOKEN}@${GITHUB_SERVER_URL#https://}/${GITHUB_REPOSITORY}.git"
    git fetch --depth 1 origin "$GITHUB_SHA"
    git checkout FETCH_HEAD
```

- Forgejo git-over-HTTPS basic auth wants **the token owner's real username** + token (not GitHub's `x-access-token` convention). `${GITHUB_REPOSITORY%/*}` extracts the owner, which is the token owner for user-owned repos; for org repos with a personal token, use the actual token owner's username (`$FORGEJO_ACTOR` if the actor owns it).
- The automatic token (`FORGEJO_TOKEN`, mirrored as `GITHUB_TOKEN`) is for **API** use against the workflow's own repositories (`Authorization: token ...` at `${FORGEJO_API_URL}`) — reading the repo works even when private, and it has **write** permission there (create releases/labels, merge PRs, push commits). Two consequences:
  - Changes made with it **do not re-trigger workflows** (anti-recursion) — good for release write-backs.
  - It cannot touch other repos at all (404 even for issues). Cross-repo work needs an Authorized Integration.
- For PRs from forks the automatic token is read-only and the `secrets` context is **empty** — design fork-unsafe gates accordingly or restrict triggers.
- Rely on the documented `FORGEJO_*` / `GITHUB_*` variables in steps; do not assume other `CI_*` names exist.

## Release/CD pattern

Prefer an idempotent publish on push to the default branch over tag triggers — it survives both "tag pushed by human" and "version bumped by release PR" flows:

```yaml
on:
  push:
    branches: [main]
jobs:
  release:
    if: forgejo.ref == 'refs/heads/main'
    runs-on: rust
    env:
      CRAFTY_RELEASE_TOKEN: ${{ secrets.FORGEJO_TOKEN }}   # example: script reads this var name
      FORGE_API: ${{ forgejo.api_url }}                    # e.g. https://instance/api/v1
      FORGE_REPO: ${{ forgejo.repository }}                # owner/repo, no remote coupling
    steps:
      # ... checkout ...
      - run: CI_COMMIT_SHA="$FORGEJO_SHA" bash scripts/release.sh publish   # no-op when already tagged
```

Release creation via the forge's own releases API needs no extra secret — pass the automatic token as the script's token variable. Pin the release target to `$FORGEJO_SHA` so the tag lands on the tested commit (many release scripts accept a commit-SHA env var; feed it explicitly rather than assuming it is preset).

## Gotchas

- **`permissions:` and several job keys are ignored.** OIDC is opted in with `enable-openid-connect: true`, not `permissions: id-token: write`.
- **Relative `uses:` resolve against `DEFAULT_ACTIONS_URL` (`https://data.forgejo.org`)**, not github.com. Fully-qualify action URLs (`uses: https://code.forgejo.org/actions/checkout@v7`) and pin commit SHAs — tags can be moved/compromised (CVE-2025-30066).
- **Container images downloaded by the docker backend are never re-pulled** once cached. `latest` tags go stale silently; pin digests for reproducibility.
- **JS actions need node inside the job container**; many rust/alpine images have none. `hashFiles()` also requires node even in `if:`/`with:`.
- **`bash` steps run `bash --noprofile --norc -e -o pipefail {0}`** — `-e -o pipefail` is real. A pipeline ending in `head`/early-exit `awk`/`sed q` SIGPIPEs the producer and the step dies with 141. Use `sed -n '1p'`-style draining forms.
- **`schedule` only fires from the default branch**, and the runner must be registered for the `schedule` event or runs never start (use `fj actions dispatch` as the manual equivalent). DST edge: jobs in the skipped hour don't run; in the repeated hour they run twice.
- **`issue_comment` never uses PR-branch workflows** — the workflow must exist on the default branch tip.
- **String comparison in expressions is case-insensitive**; boolean↔string coercion into action inputs is a debugging trap — pass explicit `'yes'`/`'no'` strings.
- **You cannot reference `env.X` inside the same `env:` block** it is defined in (partial-evaluation rule); `run-name` and `concurrency` see only `forgejo`/`inputs`/`vars` — **no `secrets`** there.
- **No concurrency key = auto-cancel** of older runs for `push`/PR `synchronize`. For deploy/release jobs set `concurrency.group` + `cancel-in-progress: false`.
- **Cache requires runner configuration**; otherwise `actions/cache` fails with the misleading `Cache action is only supported on GHES version >= 3.5`. With Podman+Pasta the cache URL must be overridden to `host.containers.internal` (containers copy the host IP and can't dial it).
- **Artifacts need `actions/upload-artifact@v3` or patched v4** (v4 from GitHub uses an incompatible protocol); artifacts are not reachable from *other* workflow runs (#8004), only within the run.
- **`services:` are docker-backend only** and require the runner's `[container].network` to be unset; service names resolve as hostnames on the job network, no port mapping needed.
- **`container:` jobs run steps as root**, and the entrypoint must stay alive for the whole job (`sleep infinity` pattern) — steps are `docker exec`s, the entrypoint is not re-run per step.
- **Variables (`vars.*`) are not secrets** — names must avoid `FORGEJO_`/`GITHUB_`/`GITEA_` prefixes and `CI`; org/user variables override same-named repo variables.
- **Scoped API tokens require a scope even for public repos** (`read:repository` etc.); details in `references/operating.md`.

## References

- `references/syntax.md` — complete workflow-file reference: every trigger, job/step key, context object, injected env var, expression function, availability matrix. Read when authoring anything beyond the standard push/PR gate (matrix, reusable workflows, services, concurrency expressions).
- `references/operating.md` — `fj actions` command surface, forge API equivalents, token minting, debugging loop. Read when wiring secrets, dispatching runs, or diagnosing queued/failed runs.
- `assets/ci-minimal.yml` — copy-adapt starter: git-install + token checkout + bootstrap + gate placeholders.
