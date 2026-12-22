#!/usr/bin/env bash
# Set the login shell without changing any Stow-managed links.
set -euo pipefail

if ! zsh_path="$(command -v zsh)"; then
  printf 'error: zsh not found. Install zsh, then re-run %s.\n' "$0" >&2
  exit 1
fi

current_shell="${SHELL:-}"
if [[ ${current_shell##*/} == zsh ]]; then
  printf 'zsh is already the login shell: %s\n' "$current_shell"
  exit 0
fi

# Homebrew's zsh may be on PATH without being an approved login shell.
if ! grep -Fxq -- "$zsh_path" /etc/shells; then
  if [[ -x /bin/zsh ]] && grep -Fxq -- /bin/zsh /etc/shells; then
    zsh_path=/bin/zsh
  else
    printf 'error: %s is not listed in /etc/shells. Register it before re-running %s.\n' "$zsh_path" "$0" >&2
    exit 1
  fi
fi

printf 'Setting zsh as the login shell: %s\n' "$zsh_path"
chsh -s "$zsh_path"
printf 'Log out and back in for the change to take effect.\n'
