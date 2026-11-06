{ lib, runCommand, configurations }:
let
  usesOfficialBinary = configuration:
    let
      config = configuration.config;
    in
    config.homebrew.enable
    && lib.any (tap: tap.name == "anomalyco/tap" && !tap.trusted) config.homebrew.taps
    && lib.any (brew: brew.name == "anomalyco/tap/opencode-v2" && brew.trusted) config.homebrew.brews
    && !lib.any (package: (package.pname or "") == "opencode") config.environment.systemPackages
    && config.environment.variables.OPENCODE_DISABLE_AUTOUPDATE == "true";
in
assert lib.assertMsg (lib.all usesOfficialBinary configurations)
  "OpenCode v2 must use the official Homebrew binary, not the source-built Nix package, on every machine";
runCommand "opencode-installation-check" { } "touch $out"
