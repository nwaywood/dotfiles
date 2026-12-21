# cc-plugin

Import Claude Code marketplaces and plugins into pi. Marketplace repos are
tracked globally; each plugin's skills, prompts, subagents, and MCP servers
can be installed either globally (`~/.pi/agent`) or scoped to the current
project (`.pi/` in the project root).

## Commands

### `/cc-plugin` or `/cc-plugin status`

Shows installed marketplaces (always global) plus installed plugins for
**both** the global and current-project scopes.

```
/cc-plugin status
```

### `/cc-plugin marketplace add <github-repo>`

Clones (or updates, if already added) a Claude Code marketplace repository.
Marketplaces are always global — the checkout is shared across all projects,
regardless of whether plugins from it are later installed globally or
locally.

Accepts:
- `owner/repo` shorthand (resolved to `https://github.com/owner/repo`)
- A full `https://` or `git@` URL
- An optional `@ref` suffix to pin a branch/tag, e.g. `owner/repo@v2`

```
/cc-plugin marketplace add zendesk/koopa-claude-code-marketplace
/cc-plugin marketplace add owner/repo@main
/cc-plugin marketplace add git@github.com:owner/repo.git
```

### `/cc-plugin install <plugin-name> [--local]`

Finds `<plugin-name>` in any added marketplace and installs its resources.

- **Without `--local`** (default): installs globally into `~/.pi/agent/`
  (`settings.json` skills/prompts, `agents/`, `mcp.json`).
- **With `--local`**: installs into the current project's `.pi/` directory
  instead (`.pi/settings.json`, `.pi/agents/`, `.pi/mcp.json`). Useful for
  plugins that only make sense for one repo, or for keeping a project's
  toolset self-contained and shareable via version control.

```
/cc-plugin install core
/cc-plugin install core --local
```

Reinstalling a plugin (same name + scope) is idempotent: it updates in
place rather than duplicating skills, prompts, agent files, or MCP servers.
Installing the same plugin in both scopes keeps two fully independent
records — disabling, reinstalling, or uninstalling one scope never touches
the other.

### `/cc-plugin uninstall <plugin-name> [--local]`

Removes an installed plugin from the given scope (default: global; add
`--local` for the current project's `.pi/` install).

```
/cc-plugin uninstall core
/cc-plugin uninstall core --local
```

What it removes:

- Imported subagent files recorded in the plugin's registry entry
  (`~/.pi/agent/agents/*.md` or `.pi/agents/*.md`).
- The `skills`/`prompts` entries it added to `settings.json` — entries
  shared with another installed plugin in the same scope are kept.
- MCP servers it owns in the target `mcp.json` — but only when the current
  definition still matches what the plugin installed and no other plugin
  manages the same server. Modified or contested servers are left untouched.
- The plugin's entry in the registry file and in `settings.json`.

What it keeps: the marketplace checkout (`~/.pi/agent/claude-code-marketplaces/`)
and any files it can't confidently attribute to the plugin. Run `/reload`
(done automatically after uninstall) to drop the removed skills, prompts,
and subagents without restarting pi.

## What gets installed, and where

| Resource | Global (default) | `--local` |
|---|---|---|
| Marketplace checkout | `~/.pi/agent/claude-code-marketplaces/` | *(always global)* |
| Plugin registry | `~/.pi/agent/claude-code-plugins.json` | `.pi/claude-code-plugins.json` |
| Skills | `skills` entry in `~/.pi/agent/settings.json` | `skills` entry in `.pi/settings.json` |
| Prompts/commands | `prompts` entry in `~/.pi/agent/settings.json` | `prompts` entry in `.pi/settings.json` |
| Subagents | `~/.pi/agent/agents/*.md` | `.pi/agents/*.md` |
| MCP servers | `~/.pi/agent/mcp.json` | `.pi/mcp.json` |

Claude Code `agents/*.md` files are converted to pi subagent frontmatter
(`systemPromptMode: append`, `inheritProjectContext: true`,
`inheritSkills: true`) on import.

MCP servers declared in a plugin's `plugin.json` are merged into the target
`mcp.json`: new servers are added, identical ones are reused, servers this
plugin previously owned are updated, and any server this extension doesn't
recognize is left untouched (reported as a conflict) rather than overwritten.
If `pi-mcp-adapter` isn't installed, the install notification will say so.

## Notes on `--local`

- `.pi/settings.json`, `.pi/agents/`, and `.pi/mcp.json` are project-local
  resources that pi only loads once the project is **trusted**. If the
  project isn't trusted yet, the install still succeeds but the command
  will remind you to run `/trust` (or restart pi in that directory).
- If a server with the same name is defined in both the global and a
  project `mcp.json`, pi-mcp-adapter merges configs with the project
  definition taking precedence at runtime.
- Run `/reload` (done automatically after install) to pick up newly
  registered skills, prompts, and subagents without restarting pi.
