---
name: qrspi-setup-worktree
description: Set up a git worktree for a Jira ticket and sync the ticket into it. Creates a `KOOPA-1234-brief-summary` worktree with `wt`, then runs jira-sync inside it to land a local `ticket.md`. Use when the user wants to start work on a Jira ticket in a fresh worktree, asks to set up or create a worktree for a Jira link or ticket ID, or says "setup worktree" with a ticket.
---

# Setup Worktree

Creates a git worktree named `<KEY>-<brief-summary>` for a Jira ticket, then syncs the ticket into the worktree's `.rpi/tasks/` via the **jira-sync** skill. Run this from inside the target git repository.

## Steps

1. **Get the Jira ticket link**
   If a Jira link or ticket key was not passed as a parameter, ask the user for one with `ask_user` before doing anything else. Done when you have a Jira URL (`https://zendesk.atlassian.net/browse/KOOPA-123`) or a bare `PROJECT-123` key.

2. **Resolve the ticket key**
   Extract the `PROJECT-123`-style key from the input — a Jira URL (`.../browse/KOOPA-123`) or a bare key. Done when you have the exact key (e.g. `KOOPA-1234`).

3. **Fetch the ticket summary**
   Use the **jira** skill's `jview` script (without `--comments`) to fetch the ticket and read the `summary` field — you need only the summary text to name the worktree. Done when you have the summary string.

4. **Derive the worktree name**
   Form `<KEY>-<brief-summary>` where `<brief-summary>` is a 2-4 word kebab-case slug of the summary: lowercase, alphanumerics and hyphens only, grammar/stopwords stripped. Example: `KOOPA-1234-improve-search-relevance`. Done when you have one valid worktree name.

5. **Create the worktree**
   Run `wt switch --create <worktree-name> --yes`. Shell integration may not be installed, so the command will not cd for you — capture the worktree's absolute path from the output (the `worktree @ <path>` line); fall back to `wt list` if you can't find it. Done when the worktree exists on disk and you have its absolute path.

6. **Sync the ticket into the worktree**
   Operate from the worktree directory (`cd` into the path from step 5) and run the **jira-sync** skill with the original Jira link. Do not run jira-sync from the main worktree — it must land `ticket.md` under the new worktree's `.rpi/tasks/`. Done when jira-sync reports that `ticket.md` was written under the worktree's `.rpi/tasks/<KEY>-<slug>/`.

7. **Report**
   Tell the user the worktree path, the branch name, and the task directory path jira-sync created.

## Notes

- The worktree branch name and the `.rpi/tasks/` directory name both follow `<KEY>-<kebab-slug>`, but they are independent — the worktree slug is your 2-4 word summary, while jira-sync derives its own task-directory slug. Don't force them to match.
- If `wt switch --create` reports the branch already exists, reuse it (`wt switch <worktree-name>`) rather than recreating.
