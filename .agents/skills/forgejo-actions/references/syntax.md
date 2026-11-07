# Forgejo Actions workflow-file reference (v17.0)

Condensed from https://forgejo.org/docs/latest/user/actions/reference/ plus basic-concepts. Where GitHub Actions docs contradict this, this page wins — Forgejo is familiar, not compatible.

Files live in `.forgejo/workflows/*.yml|*.yaml`. `run-name`, expressions etc. below were verified against the v17.0 docs.

## Triggers (`on:`)

| Event | Key params | Notes |
|---|---|---|
| `push` | `branches`, `tags`, `paths` | branches+paths must both match; do not combine `tags` with `branches`/`paths` |
| `pull_request` | `types` | default `[opened, synchronize, reopened]`; fork PRs: no secrets, auto token read-only |
| `pull_request_target` | `types` | runs **target-branch** workflow with base-repo secrets + write token; checkout gets default branch, not PR code. Treat as dangerous with untrusted PR content |
| `issues` | `types` | default `[opened, edited]`; also closed/reopened/labeled/unlabeled/assigned/unassigned |
| `issue_comment` | `types` | default `[created, edited, deleted]`; workflow must be on default-branch tip |
| `release` | `types` | `published`, `edited`, `deleted` |
| `schedule` | `cron` (+ `timezone`) | POSIX cron; UTC unless timezone given; **default branch only**; DST: skipped/run-twice in changeover hours; runner must be registered for `schedule` |
| `workflow_dispatch` | `inputs` | inputs typed `choice`/`boolean`/`number`/`string`, each `required`/`description`/`default`; fire via UI, API, or `fj actions dispatch` |
| `workflow_call` | `inputs`, `outputs` | reusable workflow; see below |

## Top-level keys

- `name` — shown in Actions tab (defaults to filename).
- `run-name` — per-run title; evaluated **server-side once** at run creation; only `forgejo`, `inputs`, `vars` contexts (no secrets/env).
- `on` — table above.
- `env` — workflow-wide variables; reachable as `${{ env.K }}` and real env vars.
- `concurrency.group` / `.cancel-in-progress` — case-insensitive group names; best-effort single execution. Omitted `concurrency`: push & PR-synchronize runs of the same workflow auto-cancel older runs (`cancel-in-progress` defaults true there). `false` + group = queue sequentially (order best-effort). Use group+`false` for deploys. Expressions see only `forgejo`/`inputs`/`vars`.
- `defaults.run.shell` / `.working-directory` — workflow-level; per-job `defaults` overrides; per-step `shell:`/`working-directory:` overrides again.
- `enable-email-notifications: true` — email to the triggering user (repo/org owner for unattached runs); no effect on webhooks.
- `enable-openid-connect: true` — sets `ACTIONS_ID_TOKEN_REQUEST_URL/_TOKEN`; job-level overrides workflow-level; disabled for fork PRs. (Replaces GitHub's `permissions: id-token: write`, which Forgejo **ignores**.)
- `jobs.<id>.permissions` and similar GitHub-only subkeys: **ignored**.

## Jobs (`jobs.<id>`)

- `runs-on` — runner *label* match (backends seen in the wild: `docker`, `lxc`, custom labels like `rust`). Job queues indefinitely if no online runner has the label. Label→image mapping is the runner's registration, not the workflow's. Optional when the job uses `uses:` (reusable workflow).
- `if` — contexts `env, forgejo, inputs, needs, secrets, vars`; functions `success()`, `always()`, `failure()`, `!cancelled()` (quote the expression so YAML doesn't eat `!`).
- `needs` — string or list; otherwise jobs run in parallel, each in its own container sharing nothing.
- `timeout-minutes`.
- `outputs.<o>: ${{ steps.<id>.outputs.<k> }}` — steps write `k=v` lines to `$FORGEJO_OUTPUT`; consumers use `needs.<job>.outputs.<o>`.
- `uses: <path|repo-path@ref|https-url@ref>` + `with:` + `secrets:` (`inherit` or mapping) — reusable workflow. Local form `./.forgejo/workflows/x.yml`; remote/cross-instance forms need **public** target repos. Omit `runs-on` to get *expansion* (target's jobs appear natively with their own labels).
- `strategy.matrix` — cartesian over lists, or list of objects (`matrix.info.version`), or dynamic via `fromJSON(needs.gen.outputs.k)` where the generator job wrote JSON arrays to `$GITHUB_OUTPUT`/`$FORGEJO_OUTPUT`. Matrix jobs need unique `name:` (`name-${{ matrix.x }}`).
- `container` (docker/podman backends): `image`, `entrypoint` (must stay alive whole job, e.g. `['/usr/bin/sleep','infinity']`; steps run via `docker exec`), `env`, `credentials.{username,password}`, `init`, `tty`, `options` (restricted docker-run flags: `--volume --tmpfs --hostname --memory --health-* --no-healthcheck`), `volumes` (whitelisted by runner config). **Pulled images are never refreshed** — pin digests. No node ⇒ `uses:` JS actions break. LXC backend reads `image:` as `template:release`.
- `services.<name>` — side containers (docker backend only; runner `[container].network` must be unset). Reachable at `http(s)://<name>:<exposed-port>` without port mapping. Keys: `image`, `cmd`, `entrypoint`, `env`, `credentials`, `init`, `tty`, `options`, `volumes`.

## Steps

- `run` — script executed **as root** in the job container/host.
- `shell` — alias or command line with `{0}` = script path:
  - `bash` ⇒ `bash --noprofile --norc -e -o pipefail {0}` (default when available, runner ≥8.0.0 falls back to `sh`)
  - `sh` ⇒ `sh -e {0}`; `node` ⇒ `node {0}`; `python` ⇒ `python {0}`
- `working-directory` — relative to workspace or absolute.
- `id` — required to read `steps.<id>.outputs` / `.outcome` / `.conclusion`.
- `if` — adds `job`, `runner`, `steps`, `strategy` contexts + `hashFiles` (needs node in container!).
- `uses` — action ref:
  - relative names resolve under `DEFAULT_ACTIONS_URL` (typically `https://data.forgejo.org`) — **write fully-qualified URLs** instead;
  - pin **commit SHA** over tags (tags can be force-moved; CVE-2025-30066);
  - `docker://host/image:tag` container actions; `with.args`/`with.entrypoint` override CMD/ENTRYPOINT;
  - local actions `./.forgejo/some-action` require checkout first (most common mistake);
  - action kinds: `action.yml` (composite/node/docker) or bare `Dockerfile` (built+run; writes outside workspace are lost at step end).
- `env` — step-scoped; can read `secrets`/`vars`/etc.
- `continue-on-error: true` — failed step sets `outcome=failure`, `conclusion=success`, job may still go green.
- `timeout-minutes`.

## Contexts and availability

`${{ <expr> }}`; `if:` keys evaluate implicitly. `forge` ≡ `forgejo` ≡ `github` (alias kept for ported workflows).

| Context | Contents / notes |
|---|---|
| `secrets` | repo/org/user secrets; **empty for fork PRs**; `secrets.FORGEJO_TOKEN` = auto token. Allowed in: workflow `env`, `jobs.<id>.env`, `jobs.<id>.if`, step `if`/`env`/`run`…, container/service `credentials`. **Not** in `run-name`/`concurrency` |
| `vars` | repo/org/user variables (values editable, unlike secrets); names `[A-Za-z_][A-Za-z0-9_]*`, no `FORGEJO_`/`GITHUB_`/`GITEA_` prefix, not `CI`, case-insensitive, org/user level wins over repo |
| `env` | only vars defined in the workflow's `env:` keys — injected step vars (`CI`, `FORGEJO_*`, `RUNNER_*`) are **not** in `env`; no self-reference inside the same block |
| `forgejo` | see table below |
| `matrix` | current matrix cell |
| `steps.<id>` | `outputs`, `outcome`, `conclusion` (only for steps with `id` that have run) |
| `needs.<job>` | `outputs` of completed needed jobs |
| `inputs` | `with:`-provided action inputs; workflow-level `inputs` for dispatch/call |
| `runner` | `os`, `arch`, `temp`, `tool_cache` (also `RUNNER_*` env); GitHub-shaped enums only, else `undefined` |

### `forgejo` object (mirrors `FORGEJO_*` env)

`action`, `action_path`, `action_repository`, `actor`, `api_url`, `base_ref`/`head_ref` (PRs only), `event` (full webhook payload JSON), `event_name`, `event_path`, `job`, `output`, `path`, `ref` (`refs/heads/main`), `ref_name` (`main`), `ref_type`, `repository` (`owner/repo`), `repository_owner`, `run_attempt`, `run_id`, `run_number`, `server_url`, `sha`, `token`, `workflow_ref` (`owner/repo/.forgejo/workflows/x.yml@refs/heads/main`).

Inspect everything with a debug step: `cat <<'EOF'` + `${{ toJSON(forgejo) }}` (`token` shows masked).

### Injected env vars (in steps, not in `env` context)

`CI=true`, `FORGEJO_ACTION`, `FORGEJO_ACTION_PATH`, `FORGEJO_ACTION_REPOSITORY`, `FORGEJO_ACTIONS=true`, `FORGEJO_ACTOR`, `FORGEJO_API_URL`, `FORGEJO_BASE_REF`, `FORGEJO_ENV` (workflow-command file), `FORGEJO_EVENT_NAME`, `FORGEJO_EVENT_PATH`, `FORGEJO_HEAD_REF`, `FORGEJO_JOB`, `FORGEJO_OUTPUT`, `FORGEJO_PATH` (PATH additions file), `FORGEJO_REF`, `FORGEJO_REF_NAME`, `FORGEJO_REPOSITORY`, `FORGEJO_REPOSITORY_OWNER`, `FORGEJO_RUN_ATTEMPT`, `FORGEJO_RUN_NUMBER`, `FORGEJO_RUN_ID`, `FORGEJO_SERVER_URL`, `FORGEJO_SHA`, `FORGEJO_TOKEN`, `FORGEJO_WORKSPACE`, `FORGEJO_WORKFLOW_REF`, `FORGEJO_STEP_SUMMARY` (job-summary Markdown file). Every `FORGEJO_*` also exists as `GITHUB_*`; `RUNNER_*` per runner context.

Workflow commands (modify PATH / write outputs / set env): append to `$FORGEJO_PATH`, `$FORGEJO_OUTPUT`, `$FORGEJO_ENV` (`GITHUB_PATH` etc. equivalent). Multi-line output value pattern:

```bash
cat >> "$FORGEJO_OUTPUT" <<EOF
thekey<<STRING
line 1
line 2
STRING
EOF
```

## Expression language

Literals: `true/false`, `null`, JSON numbers, `'single-quoted'` strings. Operators: `() [] . ! < <= > >= == != && ||`. **String comparisons are case-insensitive.**

Functions: `contains(search,item)` (array membership or substring, case-insensitive, string-cast), `startsWith`, `endsWith`, `format('{0}{1}', a, b)` (escape braces as `{{`), `join(array, sep=',')`, `toJSON(v)`, `fromJSON(v)`, `hashFiles(pat,...)` (needs node; empty string when nothing matches), `case(p1,v1, ...,default)` (odd arg count, trailing default required).

Cast rules for comparisons: `null`→`''`, bool→`'true'/'false'`, numbers→decimal (exponential if huge), arrays/objects are never stringified. Boolean coercion into action inputs is confusing — pass explicit `'yes'`/`'no'`.

`always()` in a step `if` runs even on cancel; for "run regardless of prior failure" the docs' recommended form is `'!cancelled()'`.

## Artifacts, cache, summaries (advanced-features page)

- Artifacts: `actions/upload-artifact`/`download-artifact` at **v3 or patched v4** from code.forgejo.org; expire ~90d; 255-char name cap; no cross-run retrieval (#8004 open).
- Cache: `actions/cache` only if the **runner** serves it (`[cache]` configured) — otherwise `Cache action is only supported on GHES version >= 3.5` error. No ordering guarantees between jobs; use artifacts for reliable exchange. `zstd` in image speeds it; mismatched presence silently skips restore. Podman+Pasta needs runner `cache.actions_cache_url_override: 'http://host.containers.internal:<proxy_port>'`.
- Job summaries: append Markdown (Mermaid, KaTeX ok) to `$FORGEJO_STEP_SUMMARY`, ≤1 MiB/step, rendered atop the job page.
- Log groups: `echo "##[group]Title" … "##[endgroup]"`, nestable.
- Run prioritization: UI *Options → Prioritize run*; best-effort; not exposed to API/webhooks.
- Config validation pre-commit hook: `repo: https://code.forgejo.org/forgejo/runner`, `hooks: [{id: forgejo-runner-validate}]` (pin `rev:` to a runner tag).

## Known GitHub→Forgejo deltas (github-actions page)

- Default runner image differs (Debian bookworm + node for `docker` label typically; GitHub's fat ubuntu image does not exist here).
- Some `github` context keys missing.
- `permissions:` and certain job subkeys ignored.
- OIDC via `enable-openid-connect: true`.
- `DEFAULT_ACTIONS_URL` is data.forgejo.org; GitHub-only actions may not resolve.
