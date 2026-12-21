## GitHub

- Use the `gh` command through the Bash tool for all GitHub-related tasks, including issues, pull requests, checks, and releases.
- When given a GitHub URL, use `gh` to retrieve the necessary information rather than fetching the URL directly.

## Git publication safety

Never push, force-push, merge, or revert directly to a remote default branch (main, master, or the remote HEAD) unless the user explicitly instructs that exact remote action; a request to create or update a PR never authorizes updating the default branch. A worktree is not a safety boundary — its branch may still target main.

## Git worktrees

Always use worktrunk, `wt`, for working with git worktrees


## Browser automation

Use `agent-browser` for browser automation, run `agent-browser skills get core` to load skills on how to use it.


## pi-intercom

Coordinate with other local pi sessions on related codebases. Use `/skill:pi-intercom` for patterns.

**When:** Same codebase and same worktree (parallel work), reference codebase (consulting patterns), related repos (shared libraries).

**Not when:** Unrelated codebases, trivial questions, different git worktrees for the same codebase, or when you can proceed independently.

**Principle:** Prefer `send` for notifications; `ask` only when blocked waiting for input.
