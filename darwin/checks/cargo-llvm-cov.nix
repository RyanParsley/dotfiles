# Use the package set's matching Rust and LLVM tools, not ambient rustup/mise.
{ runCommandCC, cargo, rustc, cargo-llvm-cov, jq }:
runCommandCC "cargo-llvm-cov-coverage-smoke" {
  nativeBuildInputs = [ cargo rustc cargo-llvm-cov jq ];
  LLVM_COV = "${rustc.llvmPackages.llvm}/bin/llvm-cov";
  LLVM_PROFDATA = "${rustc.llvmPackages.llvm}/bin/llvm-profdata";
} ''
  export HOME="$TMPDIR/home"
  export CARGO_HOME="$HOME/.cargo"
  mkdir -p "$CARGO_HOME" fixture/src
  cd fixture

  cat > Cargo.toml <<'EOF'
  [package]
  name = "coverage-smoke"
  version = "0.1.0"
  edition = "2021"
  EOF

  cat > src/lib.rs <<'EOF'
  pub fn double(value: u32) -> u32 {
      value * 2
  }

  #[test]
  fn doubles() {
      assert_eq!(double(21), 42);
  }
  EOF

  cargo build --offline
  cargo test --offline
  cargo llvm-cov --offline --json --output-path coverage.json
  # A successful CLI exit is insufficient: require measured, fully covered lines.
  jq -e '
    .data[0].totals.lines |
    .count > 0 and .covered == .count and .percent == 100
  ' coverage.json
  mkdir -p "$out"
  cp coverage.json "$out/coverage.json"
''
