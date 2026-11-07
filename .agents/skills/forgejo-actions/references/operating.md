# Operating Forgejo Actions: fj CLI and API

`fj` (forgejo-cli, `brew install forgejo-cli`) speaks to the repo inferred from a local git remote. Options live **on each subcommand**, not at the top level: `fj actions -R forgejo tasks`, not `fj -R forgejo actions tasks`. Selectors: `-H <host>`, `-R <remote>` (pick remote by name, default `origin`), `-r owner/repo`, `-C <dir>`. Auth via `FORGEJO_ACCESS_TOKEN` (or `CODEBERG_ACCESS_TOKEN` for codeberg.org).

**Trap (verified 2026-10-17):** when the remote is `ssh://git@host:2222/…`, `-R <remote>` derives the API base from it and puts the *SSH port* on the HTTPS URL (`https://host:2222/api/v1/…` → `received corrupt message of type InvalidContentType`); `-H` passed alongside `-R` does not fix it. For ssh-remoted repos use `-H https://<host> -r <owner>/<repo>` explicitly instead of `-R`.

## Actions management

```bash
# verified working form for an instance reached via ssh remote:
fj actions -H https://<instance-host> -r <owner>/<repo> tasks                        # recent tasks (20/page, -p N)
fj actions -H https://<instance-host> -r <owner>/<repo> secrets list
fj actions -H https://<instance-host> -r <owner>/<repo> secrets create NAME 'value'  # write-once; delete+recreate to rotate
fj actions ... secrets delete NAME
fj actions ... variables list
fj actions ... variables create NAME value   # editable later; -f to overwrite existing
fj actions ... variables delete NAME
fj actions ... dispatch <name> <ref>         # name = workflow file or declared workflow name
fj actions ... dispatch nightly main -I '{"key":"value"}'   # -I inputs JSON
# with an https remote, `-R <remote>` is fine: fj actions -R origin secrets list
```

Secrets/variables also exist at org level (`/org/{org}/settings/actions/*`) and user level (`/user/settings/actions/*`); user/org `vars` override repo ones. Values are only revealed as `${{ secrets.* }}` / `${{ vars.* }}` at run time.

## Minting scoped tokens (for CHECKOUT_TOKEN etc.)

Tokens **must carry a scope, even for public repos**. Minimal choices: `read:repository` for CI checkout, `write:repository` for publishing releases. UI: Settings → Applications → Generate Token (choose scope + optionally restrict to specific repositories — only repository/issue scopes are allowed on repo-restricted tokens). API:

```bash
curl -s -X POST -H "Authorization: token $FORGEJO_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"ci-checkout","scopes":["read:repository"]}' \
  "https://<instance>/api/v1/users/<token-owner>/tokens"
```

**Verified 2026-10-17:** a scoped token cannot mint other tokens — the call above returns **403** unless the calling token carries `write:user`. Token creation is normally a signed-in-browser task; treat it as a human step and rotate later. Also verified: git-over-HTTPS basic auth with `username:<pat>` works against `https://<instance>/<owner>/<repo>.git` (`git ls-remote` succeeds), so any stored secret just needs the owner's username paired with it.

Feed the returned `sha` (shown once) to `fj actions secrets create CHECKOUT_TOKEN <sha>`. Never echo it into logs; the plain `$FORGEJO_ACCESS_TOKEN` env var is for local `fj`/API use only, not for stuffing into workflows.

## API fallbacks (when fj lacks a verb)

Gitea-compatible REST under `https://<instance>/api/v1`:

- Dispatch: `POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches` body `{"ref":"main","inputs":{...}}` (`workflow_id` = file name like `nightly.yml` or declared workflow name).
- Tasks list: `GET /repos/{owner}/{repo}/actions/tasks`.
- Secrets raw API needs the runner public key + encrypting the value (libsodium box) — use `fj` instead; hand-rolling crypto here is a trap.
- Releases for CD: `POST /repos/{owner}/{repo}/releases` with `Authorization: token $FORGEJO_TOKEN` (the per-run automatic token — write scope on its own repo, and its actions never re-trigger workflows).

## Debug loop

1. **Job stuck queued** → `runs-on` label has no online runner. Check `/{owner}/{repo}/settings/actions/runners`.
2. **Step died with code 141** → pipeline ending in `head`/early-exit awk under `-e -o pipefail`. Rewrite with draining forms (`sed -n '1p'`).
3. **Action won't resolve / JS action crashes** → `uses:` relative name resolved against `DEFAULT_ACTIONS_URL` (data.forgejo.org), or image lacks node. Fully-qualify the URL or drop to plain `run:` scripts.
4. **Tool missing mid-job** → slim images have no git/curl/xz even though the *runner* can clone. Install before the step that needs it (the git-install-before-checkout pattern).
5. **PATH from an installer ignored** → append to `$GITHUB_PATH` (or `$FORGEJO_PATH`); `~/.bashrc` edits are pointless, steps run `bash --noprofile --norc`.
6. **schedule never fires** → workflow not on default branch, or runner not registered for `schedule` events. Manual equivalent: `fj actions dispatch <wf> main`.
7. **Secrets empty in a PR run** → fork PR. Restrict the workflow to same-repo PRs (`forgejo.event.pull_request.head.repo.full_name == forgejo.repository`) or accept a reduced gate.
8. **Dump the whole context** once to learn what an event gives you:

```yaml
- name: debug context
  run: |
    cat <<'EOF'
    ${{ toJSON(forgejo) }}
    EOF
```

(`token` is masked in logs; don't print it on instances you care about.)

## Validation without burning runner cycles

- Local: pre-commit hook `repo: https://code.forgejo.org/forgejo/runner` / `id: forgejo-runner-validate` (pin `rev:` to a runner release) checks workflow syntax.
- Ship one tiny probe workflow (hello-world on `workflow_dispatch`) to a new repo before writing the full pipeline — it validates labels, images, and tool availability in one run. Log the probe's `uname -m`, `ldd --version`, `sed -n 1p /etc/os-release` and bake those facts into the bootstrap script's platform asserts.
