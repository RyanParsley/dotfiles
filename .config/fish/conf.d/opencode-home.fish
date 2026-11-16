# OpenCode overlay: home by default. On the work machine,
# ~/.dotfiles-local stows conf.d/opencode-work.fish, which sorts after this
# file and replaces the value.
set -q OPENCODE_CONFIG; or set -gx OPENCODE_CONFIG ~/dotfiles/.config/opencode/opencode.home.jsonc
