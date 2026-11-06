# A fresh start (sort of)

In an effort to simplify my dotfile game, I've moved to a stow + nix-darwin approach.

## Bootstrap (macOS)

1. Install Nix via the Lix installer:
   ```bash
   curl -sSf -L https://install.lix.systems/lix | sh -s -- install
   ```

2. Clone this repo:
   ```bash
   git clone https://codeberg.org/rparsley/dotfiles ~/dotfiles
   ```

3. Bootstrap nix-darwin (first run only):
   ```bash
   sudo nix run nix-darwin/master#darwin-rebuild -- switch --flake ~/dotfiles
   ```

4. Subsequent rebuilds (stow is now managed by nix):
   ```bash
   just switch
   ```

5. Stow dotfiles:
   ```bash
   just restow
   cd ~/dotfiles && stow ghostty nvim yazi
   ```

## OpenCode v2

OpenCode v2 is installed through the official `anomalyco/tap/opencode-v2`
Homebrew formula, declared in `darwin/core.nix`. The formula downloads a
checksum-verified native release binary. It avoids the npm dependency build
used by both nixpkgs and OpenCode's upstream Nix flake.

Do not also install OpenCode through Nix, npm, mise or the curl installer.
`just switch` installs the formula; `just update` also runs `brew upgrade`.
Homebrew owns updates, and OpenCode's self-updater is disabled. The version
follows the Homebrew tap, not `flake.lock`.

`just check-opencode-installation` checks both machine configurations.
After activation, `just verify-system` checks that a fresh shell resolves
Homebrew's binary, reports v2, and starts the CLI successfully.

## Temporary cargo-llvm-cov pin

The main nixpkgs input stays on unstable. Only `cargo-llvm-cov` comes from
`nixpkgs-cargo-llvm-cov`, pinned to the previous nixpkgs revision. Its package
tests remain enabled. The unmodified package at nixpkgs
`6dadaf4375be35033e1c84395adbd53ff5fded96` fails on Apple Silicon because
coverage-instrumented test binaries crash with SIGSEGV.

`darwin/cargo-llvm-cov.nix` compares the unmodified upstream derivation against
the known-broken derivation. A changed package, dependency or toolchain stops
system evaluation with removal instructions, even if the package version stays
the same. This is a review trigger, not proof that upstream is fixed.

```bash
# Verify the selected package, coverage output and guard behavior.
just check-cargo-llvm-cov

# Bypass the pin and guard, build upstream and generate real coverage.
# Expected to fail while the upstream package is broken.
just check-cargo-llvm-cov-upstream
```

Both coverage checks use the Rust and LLVM tools from their respective nixpkgs
revision, in an isolated Nix build with an offline, dependency-free Rust fixture.
They build and test the fixture, then require a coverage report with measured
lines and 100% line coverage. This does not certify every project-specific Rust
or LLVM toolchain installed through rustup or mise.

When the guard fires:

1. Run `just check-cargo-llvm-cov-upstream`. It remains evaluable even when the
   guard rejects the system configuration.
2. If it passes, restore `pkgs.cargo-llvm-cov` in `darwin/core.nix`. Remove
   `darwin/cargo-llvm-cov.nix`, the `nixpkgs-cargo-llvm-cov` input, `coveragePkgs`,
   `selectCargoLlvmCov`, `cargoLlvmCov`, and the guard check from `flake.nix`.
   Point the normal coverage check at the main `pkgs` instead. Remove the
   temporary package outputs, upstream recipe and this section. Run
   `nix flake lock` to prune the unused input, then `just check-cargo-llvm-cov`
   and a nix-darwin build before switching. Update the normal recipe to omit
   the removed guard check.
3. If it still fails, record the new failure in the selector before updating
   `brokenDrv`. Do not automatically accept a new derivation or disable tests.

## Mac only symlink for nushell support
So long as [this is open], you'll need to create a symlink if you want to keep nushell config in your home directory instead of Application Support. I didn't link the folder because I don't want to share history.txt.

```
ln -s ~/dotfiles/.config/nushell/* "/Users/ryan/Library/Application Support/nushell/"
```

## Pi coding agent runtime

Pi is enabled through nix-darwin and pinned to Nix's Node runtime so native packages like `better-sqlite3` build against a stable ABI.

Pi configuration is split into mutually exclusive Stow profiles:

- `pi-common` installs shared extensions, the Nord theme, and project defaults on every machine.
- `pi-home` installs home settings and models. It shows OpenCode and Ollama models and defaults to Qwen on Ollama.
- `~/.dotfiles-local/pi-work` installs private work settings and models. It shows Copilot and Gemma models and defaults to Gemma 4 on Ollama.

`just restow` installs `pi-home` when no work profile is present. `just restow-all` installs `pi-common` and the private `pi-work` profile. Both profiles own `~/.pi/agent/settings.json` and `~/.pi/agent/models.json`, so they must not be installed together.

The home profile selects `nord` by default. On work machines, select `nord` in `/settings` after installing `pi-common` and running `/reload`. The theme uses Nord's Polar Night grays for panels and matches `nordtheme/vim` for syntax and Markdown colors. Two noncanonical shades are used: Nord Vim's brighter comment color, `#616E88`, for comments and dim text, and [OneNord's dark red diff background](https://github.com/rmehri01/onenord.nvim/blob/main/lua/onenord/colors/onenord.lua), `#4D2B2E`, for failed tools. Successful and pending tools keep neutral gray panels. Pi's default tool renderer uses the panel background to distinguish success from failure; identical backgrounds hide that distinction. Tool output stays foreground-colored for readability, while status text and diffs use Nord green and red.

If you ever change the Pi runtime and see a stale native-addon error again, do a one-time cleanup of the user package cache and restart Pi:

```bash
rm -rf ~/.pi/agent/npm
```

Do not hand-rebuild Pi's `node_modules`; let the Nix-managed wrapper and Pi's own package installer recreate them.

## Agent skills

Agent Skills ([agentskills.io](https://agentskills.io)) work with Pi, OpenCode, Claude Code, and other compatible agents.

`~/.agents/skills/` is an aggregate directory populated by Stow without directory folding:

- `~/dotfiles/.agents/skills/` provides public skills on every machine.
- `~/.dotfiles-local/.agents/skills/` adds private work skills on work machines.

Keeping the aggregate directory separate lets both repositories contribute skills without linking the whole `~/.agents/` directory to either repository. Run `just restow` for public skills or `just restow-all` on a work machine.

Stowed skill files must remain symlinks. If a tool replaces one with a regular file, the same skill can appear once globally and once as a project skill when working in this repository. `just stow-check` and `just check-links` catch this drift.
