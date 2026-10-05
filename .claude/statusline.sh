#!/usr/bin/env bash
# Claude Code status line: model, directory, git branch.
input=$(cat)
model=$(jq -r '.model.display_name // "?"' <<<"$input")
dir=$(jq -r '.workspace.current_dir // .cwd // empty' <<<"$input")
branch=$(git -C "$dir" branch --show-current 2>/dev/null)
printf '%s · %s%s' "$model" "${dir/#"$HOME"/\~}" "${branch:+ · $branch}"
