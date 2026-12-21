---
name: qrspi-ticket-to-design
description: Sync a Jira ticket locally, then create QRSPI research questions, research, and an initial OPEN design discussion. Use with `/skill:qrspi-ticket-to-design <Jira URL or KEY-123>`.
disable-model-invocation: true
---

# Ticket-to-Design

You are the parent orchestrator. This skill runs one asynchronous, sequential workflow:

1. `jira-sync` refreshes the ticket and embedded images into a task directory.
2. `qrspi-create-research-questions` writes the next research-questions artifact.
3. `qrspi-create-research` writes the next research artifact.
4. `qrspi-create-design-discussion` writes an initial design discussion with every design question **OPEN**.

The research-to-design stages are deliberately flattened into this workflow rather than launching `qrspi-research-to-design` as a workflow child. The research skill itself may spawn subagents, and nesting an orchestration skill inside this workflow can exceed Pi's default subagent-depth limit.

The executable workflow is [`workflows/ticket-to-design.js`](workflows/ticket-to-design.js). Use it through `workflowScriptPath`; do not rebuild its JavaScript inline or interpolate user input into workflow source.

## 1. Resolve inputs and agents

Require one Jira URL or `PROJECT-123`-style ticket key. If the user did not supply one, ask for it; do not infer it from a task description. Preserve the supplied ticket input unchanged.

The workflow defaults all four stages to the user-level `generic` subagent (`~/.pi/agent/agents/generic.md`). Confirm it is enabled with `subagent({ action: "list", capabilities: true })`. Its `allowNestedSubagents: true` grant is required for `qrspi-create-research` to spawn parallel child researchers. If `generic` is unavailable or lacks that grant, stop and report the missing capability; do not silently substitute an execution mode. Explicit `syncAgent`, `researchAgent`, and `designAgent` workflow arguments remain available when the user requests different configured agents; verify their skills and the research agent's nested-delegation capability before using them.

**Done when** `ticket` and the absolute workflow-script path are concrete strings, and `generic` is enabled (or explicitly requested substitutes are verified).

## 2. Validate and launch the workflow

Resolve `workflows/ticket-to-design.js` relative to this `SKILL.md` into an **absolute** `workflowPath`. Do not pass a relative path: `workflowScriptPath` resolves relative to the request cwd, not the skill directory.

First validate the fixed workflow source with non-secret JSON arguments:

```js
subagent({
  action: "validate",
  workflowScriptPath: workflowPath,
  args: { ticket }
})
```

If validation fails, stop and report its errors. If it succeeds, make exactly one top-level asynchronous workflow launch:

```js
subagent({
  workflowScriptPath: workflowPath,
  args: { ticket },
  async: true
})
```

Do not put secrets in `args`: Pi persists workflow arguments in execution evidence. Do not call `bg_wait` just because the workflow is asynchronous; Pi will notify this session when it settles.

The initial response is only a launch receipt. On completion, the workflow returns dynamically discovered artifact paths and stage-level runtime evidence (`runId`, output references, and artifact paths).

## 3. Verify completion and hand back to the user

When Pi reports workflow completion:

1. Confirm the workflow completed successfully and inspect its stage evidence.
2. Verify that the returned `ticket.md`, research-questions, research, and design-discussion paths each exist and are non-empty.
3. Report the task directory and all four artifact paths.
4. Tell the user to review and resolve the OPEN design questions in the design discussion, then invoke `/skill:qrspi-create-structure-outline`.

Do not proceed to the structure outline in this skill.

## Failure handling

A Jira-sync failure blocks every later stage. A failed child launch, nested research fanout failure, workflow failure, malformed structured path, or missing artifact is a workflow blocker. Report the failed stage, its run/evidence information, and the artifacts that did or did not exist.

Do not automatically rerun the entire workflow or switch execution modes. If one successfully-created artifact needs correction, use the corresponding `/skill:qrspi-iterate-*` skill against that artifact.
