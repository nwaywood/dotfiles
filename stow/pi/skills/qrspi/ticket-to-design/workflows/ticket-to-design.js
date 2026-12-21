const { ticket, syncAgent = "generic", researchAgent = "generic", designAgent = researchAgent } = args;

function requireNonEmptyString(name, value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("args." + name + " must be a non-empty string.");
  }
  return value;
}

function assertSucceeded(stage, result) {
  if (!result || result.ok !== true) {
    throw new Error(stage + " did not complete successfully.");
  }
  return result;
}

function requireStructuredPath(stage, result, key) {
  const value = result.structuredOutput?.[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(stage + " did not return structuredOutput." + key + ".");
  }
  return value;
}

function evidence(result) {
  return {
    runId: result.runId,
    outputReference: result.outputReference,
    outputPathMapping: result.outputPathMapping,
    artifactPaths: result.artifactPaths
  };
}

requireNonEmptyString("ticket", ticket);
requireNonEmptyString("syncAgent", syncAgent);
requireNonEmptyString("researchAgent", researchAgent);
requireNonEmptyString("designAgent", designAgent);

const sync = assertSucceeded("Jira-sync stage", await runs.run("jira-sync", {
  label: "Sync Jira ticket",
  agent: syncAgent,
  skill: ["jira-sync"],
  outputSchema: {
    type: "object",
    properties: {
      taskDir: { type: "string" },
      ticketPath: { type: "string" }
    },
    required: ["taskDir", "ticketPath"],
    additionalProperties: false
  },
  task: [
    "Objective: synchronise the Jira ticket and its embedded images into the local task directory.",
    "Ticket: " + ticket,
    "Follow the jira-sync skill exactly. Do not begin research or design work.",
    "Before finishing, verify that ticket.md exists.",
    "Return structured output with taskDir and ticketPath only."
  ].join("\n")
}));

const taskDir = requireStructuredPath("Jira-sync stage", sync, "taskDir");
const ticketPath = requireStructuredPath("Jira-sync stage", sync, "ticketPath");

const questions = assertSucceeded("Research-questions stage", await runs.run("research-questions", {
  label: "Create research questions",
  agent: researchAgent,
  skill: ["qrspi-create-research-questions"],
  outputSchema: {
    type: "object",
    properties: { path: { type: "string" } },
    required: ["path"],
    additionalProperties: false
  },
  task: [
    "Objective: create factual research questions for the synced Jira task.",
    "Task directory: " + taskDir,
    "Ticket artifact: " + ticketPath,
    "Follow the qrspi-create-research-questions skill's template and constraints.",
    "Create the next chronological research-questions artifact in the supplied task directory; do not overwrite an existing artifact.",
    "Do not make code changes. Before finishing, verify that artifact exists.",
    "Return structured output with its path only."
  ].join("\n")
}));

const qPath = requireStructuredPath("Research-questions stage", questions, "path");

const research = assertSucceeded("Research stage", await runs.run("research", {
  label: "Research the codebase",
  agent: researchAgent,
  skill: ["qrspi-create-research"],
  outputSchema: {
    type: "object",
    properties: { path: { type: "string" } },
    required: ["path"],
    additionalProperties: false
  },
  task: [
    "Objective: document the codebase as it exists today using the supplied research questions.",
    "Task directory: " + taskDir,
    "Research questions artifact: " + qPath,
    "Follow the qrspi-create-research skill's template and constraints.",
    "Create the next chronological research artifact in the supplied task directory; do not overwrite an existing artifact.",
    "Do not propose code changes or read ticket.md. Before finishing, verify that artifact exists.",
    "Return structured output with its path only."
  ].join("\n")
}));

const rPath = requireStructuredPath("Research stage", research, "path");

const design = assertSucceeded("Design-discussion stage", await runs.run("design-discussion", {
  label: "Draft design discussion",
  agent: designAgent,
  skill: ["qrspi-create-design-discussion"],
  outputSchema: {
    type: "object",
    properties: { path: { type: "string" } },
    required: ["path"],
    additionalProperties: false
  },
  task: [
    "Objective: draft the initial QRSPI design discussion from the synced ticket and research evidence.",
    "Task directory: " + taskDir,
    "Ticket artifact: " + ticketPath,
    "Research artifact: " + rPath,
    "Follow the qrspi-create-design-discussion skill's template and constraints.",
    "Create the next chronological design-discussion artifact in the supplied task directory; do not overwrite an existing artifact.",
    "Leave every design question OPEN; do not resolve, close, or ask the user to resolve any question.",
    "Do not make code changes. Before finishing, verify that artifact exists.",
    "Return structured output with its path only."
  ].join("\n")
}));

const dPath = requireStructuredPath("Design-discussion stage", design, "path");

return {
  artifacts: {
    taskDir,
    ticket: ticketPath,
    questions: qPath,
    research: rPath,
    design: dPath
  },
  stages: {
    sync: evidence(sync),
    questions: evidence(questions),
    research: evidence(research),
    design: evidence(design)
  }
};
