---
name: qrspi-research-to-design
description: Run the QRSPI research-to-design wave in one pass — research questions, research, then an initial design discussion with all decisions left open.
disable-model-invocation: true
---

# Research-to-Design Wave

You are the parent orchestrator. This skill runs the factual prefix of a QRSPI task — research questions → research → design discussion — as one asynchronous, sequential workflow. Each child loads its corresponding QRSPI skill and writes a preallocated task artifact.

The wave ends with an initial design-discussion document in which **every design question is OPEN**. Do not resolve design questions in this wave. After completion, hand the artifact to the user so they can make the decisions before proceeding to a structure outline.

The executable workflow is [`workflows/research-to-design.js`](workflows/research-to-design.js). Use it through `workflowScriptPath`; do not rebuild its JavaScript inline or interpolate user input into workflow source.

## 1. Resolve and prepare inputs

Before launching, resolve these concrete values:

- **ticket** — a Jira URL, ticket ID, or the user's task description. If none was given, ask for one; do not guess.
- **taskDir** — `.rpi/tasks/<slug>`. Reuse an existing matching directory if present; otherwise derive `<slug>` from the ticket ID plus a short description.
- **desc** — a 2–4-word kebab-case filename slug, such as `auth-refactor`.
- **qPath**, **rPath**, and **dPath** — exact artifact paths. List `taskDir`, find the highest existing `NN-` prefix, then reserve the next three zero-padded indices. For a fresh task directory, use `01-research-questions-<desc>.md`, `02-research-<desc>.md`, and `03-design-discussion-<desc>.md`.

Create the task directory before launch, then list it again to ensure the paths are available. Do not overwrite an existing artifact.

The workflow defaults all three stages to the user-level `generic` subagent (`~/.pi/agent/agents/generic.md`). Confirm it is enabled with `subagent({ action: "list", capabilities: true })`. Its `allowNestedSubagents: true` grant is required for `qrspi-create-research` to spawn parallel child researchers. If `generic` is unavailable or lacks that grant, stop and report the missing capability; do not silently substitute an execution mode. Explicit `researchAgent` and `designAgent` workflow arguments remain available when the user requests a different configured agent; verify the replacement's skill access, and nested delegation if replacing `researchAgent`.

**Done when** `ticket`, `qPath`, `rPath`, `dPath`, and the absolute workflow-script path are concrete, `taskDir` exists, and `generic` is enabled (or an explicitly requested substitute is verified).

## 2. Validate and launch the workflow

Resolve `workflows/research-to-design.js` relative to this `SKILL.md` into an **absolute** `workflowPath`. Do not pass it as a relative path: `workflowScriptPath` resolves relative to the request cwd, not the skill directory.

First validate the fixed workflow source using the resolved values as non-secret JSON data:

```js
subagent({
  action: "validate",
  workflowScriptPath: workflowPath,
  args: { ticket, qPath, rPath, dPath }
})
```

If validation fails, stop and report its errors. If it succeeds, make exactly one top-level asynchronous workflow launch:

```js
subagent({
  workflowScriptPath: workflowPath,
  args: { ticket, qPath, rPath, dPath },
  async: true
})
```

Do not put secrets in `args`: Pi persists workflow arguments in its execution evidence. Do not call `bg_wait` just because the workflow is asynchronous; Pi will notify this session when it settles.

The initial response is a launch receipt, not proof that the documents exist. On completion, the returned result includes the requested artifact paths and stage-level runtime evidence (`runId`, output references, and artifact paths).

## 3. Verify completion and hand back to the user

When Pi reports workflow completion:

1. Confirm the workflow completed successfully and inspect its stage evidence.
2. Verify that `qPath`, `rPath`, and `dPath` each exist and are non-empty.
3. Report all three artifact paths and the next step:
   - the user reviews and resolves the OPEN design questions in `dPath`;
   - then invoke `/skill:qrspi-create-structure-outline`.

Do not proceed to the structure outline in this skill.

## Failure handling

A failed child launch, nested research fanout failure, workflow failure, or missing artifact is a workflow blocker. Report the failed stage, its run/evidence information, and the paths that did or did not exist. Do not automatically rerun the entire wave or switch execution modes.

If a single artifact needs correction after successful completion, use the corresponding `/skill:qrspi-iterate-*` skill against that artifact. This wave is forward-only.
