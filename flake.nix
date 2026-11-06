{
  description = "Ryan's nix-darwin configuration";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    # Temporary package-only fallback. See darwin/cargo-llvm-cov.nix.
    nixpkgs-cargo-llvm-cov = {
      url = "github:NixOS/nixpkgs/319e4cebef10cbb636c6ea392137b52ad105336a";
      flake = false;
    };
    nix-darwin.url = "github:nix-darwin/nix-darwin/master";
    nix-darwin.inputs.nixpkgs.follows = "nixpkgs";
    pi-nix.url = "github:lukasl-dev/pi.nix";
    pi-nix.inputs.nixpkgs.follows = "nixpkgs";
  };

  outputs = inputs@{ self, nix-darwin, nixpkgs, nixpkgs-cargo-llvm-cov, pi-nix, ... }:
    let
      system = "aarch64-darwin";
      pkgs = nixpkgs.legacyPackages.${system};
      coveragePkgs = import nixpkgs-cargo-llvm-cov { inherit system; };
      selectCargoLlvmCov = import ./darwin/cargo-llvm-cov.nix;
      cargoLlvmCov = selectCargoLlvmCov {
        upstream = pkgs.cargo-llvm-cov;
        fallback = coveragePkgs.cargo-llvm-cov;
      };
      # pi.nix only publishes its coding-agent module under `nixosModules`
      # and `homeModules` flake outputs. Newer nixpkgs/nix-darwin infers a
      # module's `_class` from that conventional output attribute name and
      # rejects `nixosModules.*` inside a `darwinSystem` evaluation, even
      # though the module itself has nothing NixOS-specific. Import the
      # module file directly (bypassing the tagged flake output) so it's
      # evaluated untagged and accepted under the darwin module class.
      pi-coding-agent-module = import "${pi-nix}/coding-agent/module.nix" {
        self = pi-nix;
        inherit (pi-nix.inputs) jail-nix;
      };
    in {
    packages.${system} = {
      cargo-llvm-cov = cargoLlvmCov;
      # Deliberately bypass the guard so the replacement can be tested.
      cargo-llvm-cov-upstream = pkgs.cargo-llvm-cov;
      cargo-llvm-cov-upstream-check = pkgs.callPackage ./darwin/checks/cargo-llvm-cov.nix { };
    };
    checks.${system} = {
      opencode-installation = pkgs.callPackage ./darwin/checks/opencode-installation.nix {
        configurations = builtins.attrValues self.darwinConfigurations;
      };
      cargo-llvm-cov = coveragePkgs.callPackage ./darwin/checks/cargo-llvm-cov.nix {
        cargo-llvm-cov = cargoLlvmCov;
      };
      cargo-llvm-cov-guard =
        let
          fallback = { marker = "fallback"; };
          changed = builtins.tryEval (selectCargoLlvmCov {
            upstream = { drvPath = "/nix/store/upstream-changed.drv"; };
            inherit fallback;
          });
        in
        assert (selectCargoLlvmCov {
          upstream = pkgs.cargo-llvm-cov;
          inherit fallback;
        }).marker == "fallback";
        assert !changed.success;
        pkgs.runCommand "cargo-llvm-cov-guard" { } "touch $out";
    };
    darwinConfigurations."Daddio-M4" = nix-darwin.lib.darwinSystem {
      modules = [ ./darwin/core.nix ./darwin/home.nix pi-coding-agent-module ];
      specialArgs = { inherit inputs; };
    };
    darwinConfigurations."MACX-410869RX" = nix-darwin.lib.darwinSystem {
      modules = [ ./darwin/core.nix ./darwin/work.nix pi-coding-agent-module ];
      specialArgs = { inherit inputs; };
    };
  };
}
