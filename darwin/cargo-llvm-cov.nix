# Temporary workaround for coverage-instrumented test binaries crashing with
# SIGSEGV on aarch64-darwin in nixpkgs 6dadaf4375be35033e1c84395adbd53ff5fded96.
# Tests remain enabled on the fallback package. A derivation guard also catches
# toolchain/packaging changes that do not bump cargo-llvm-cov's version.
{ upstream, fallback }:
let
  brokenDrv = "/nix/store/xif6d7nvqjj5qy7w27y0nbns2b23yy3v-cargo-llvm-cov-0.9.0.drv";
in
if upstream.drvPath == brokenDrv then
  fallback
else
  throw ''
    cargo-llvm-cov workaround needs review: the upstream derivation changed.
    Expected: ${brokenDrv}
    Observed: ${upstream.drvPath}

    Run: just check-cargo-llvm-cov-upstream
    This bypasses the pin and guard, builds upstream with its tests enabled,
    and generates coverage for a Rust fixture using its matching Nix toolchain.
    If it passes, remove the fallback input, selector, guard check and package
    selection in darwin/core.nix. See README.md for the complete removal steps.
    If it fails, investigate and record the new failure before updating brokenDrv.
    A changed derivation is a review trigger, not proof of an upstream fix.
  ''
