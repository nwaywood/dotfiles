const { ticket, qPath, rPath, dPath, researchAgent = "generic", designAgent = researchAgent } = args;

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

function evidence(result) {
  return {
    runId: result.runId,
    outputReference: result.outputReference,
    outputPathMapping: result.outputPathMapping,
    artifactPaths: result.artifactPaths
  };
}

requireNonEmptyString("ticket", ticket);
requireNonEmptyString("qPath", qPath);
requireNonEmptyString("rPath", rPath);
requireNonEmptyString("dPath", dPath);
requireNonEmptyString("researchAgent", researchAgent);
requireNonEmptyString("designAgent", designAgent);

const questions = assertSucceeded("Research-questions stage", await runs.run("research-questions", {
  label: "Create research questions",
  agent: researchAgent,
  skill: ["qrspi-create-research-questions"],
  task: [
    "Objective: create factual research questions for this QRSPI task.",
    "Task or ticket: " + ticket,
    "Write exactly one research-questions artifact to: " + qPath,
    "Follow the qrspi-create-research-questions skill's template and constraints.",
    "Do not make code changes. Before finishing, verify that exact path exists.",
    "Report the written path and a concise verification result."
  ].join("\n")
}));

const research = assertSucceeded("Research stage", await runs.run("research", {
  label: "Research the codebase",
  agent: researchAgent,
  skill: ["qrspi-create-research"],
  task: [
    "Objective: document the codebase as it exists today using the supplied research questions.",
    "Research questions artifact: " + qPath,
    "Write exactly one research artifact to: " + rPath,
    "Follow the qrspi-create-research skill's template and constraints.",
    "Do not propose changes or read unrelated task artifacts. Before finishing, verify that exact path exists.",
    "Report the written path and a concise verification result."
  ].join("\n")
}));

const design = assertSucceeded("Design-discussion stage", await runs.run("design-discussion", {
  label: "Draft design discussion",
  agent: designAgent,
  skill: ["qrspi-create-design-discussion"],
  task: [
    "Objective: draft the initial QRSPI design discussion from existing evidence.",
    "Task or ticket: " + ticket,
    "Research artifact: " + rPath,
    "Write exactly one design-discussion artifact to: " + dPath,
    "Follow the qrspi-create-design-discussion skill's template and constraints.",
    "Leave every design question OPEN; do not resolve, close, or ask the user to resolve any question.",
    "Do not make code changes. Before finishing, verify that exact path exists.",
    "Report the written path and a concise verification result."
  ].join("\n")
}));

return {
  artifacts: { questions: qPath, research: rPath, design: dPath },
  stages: {
    questions: evidence(questions),
    research: evidence(research),
    design: evidence(design)
  }
};
