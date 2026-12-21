# QRSPI Plugin

A comprehensive Claude Code plugin implementing the **Research-Plan-Implement v2 (QRSPI)** framework for spec-driven development (SDD). This plugin provides a systematic, phase-based workflow for researching, designing, planning, and implementing software development tasks with thoroughness and precision.

## Overview

The QRSPI framework is designed to help you:
- Systematically research codebases before making changes
- Collaborate on design decisions through structured discussions
- Create phased implementation approaches using vertical slicing
- Develop detailed, validated implementation plans
- Implement plans phase by phase with continuous verification
- Iterate on any phase based on learnings and feedback
- Maintain clear documentation throughout the development process

QRSPI is the successor to the original [rpi plugin](../rpi/), featuring enhanced agent orchestration, a more granular workflow, and improved support for iterative development.

## RPI vs QRSPI

The original Research-Plan-Implement (RPI) methodology proved powerful but had critical shortcomings that became clear through real-world usage:

**What Was Wrong with RPI:**
- **Instruction Budget Overload**: RPI used a single monolithic planning prompt with 85+ instructions. Research shows frontier LLMs can only consistently follow 150-200 instructions, meaning RPI was hitting that limit and getting inconsistent results.
- **"Magic Words" Problem**: Getting good results required saying specific phrases like "work back and forth with me starting with your open questions." This was embarrassing and not scalable to teams.
- **Wrong Leverage Point**: RPI advocated reading 1,000-line plans before implementation, then reading different 1,000 lines of code after. This wasn't leverage - just duplicated work.
- **Opinionated Research**: When people gave RPI their ticket directly, research became opinionated instead of purely factual, leading to premature design decisions.

**What QRSPI Does Differently:**
- **Smaller, Focused Prompts**: Splits the monolithic 85-instruction prompt into discrete phases (Questions → Research → Design → Structure → Plan), each with <40 instructions for consistent execution.
- **Better Leverage**: Instead of reviewing plans, QRSPI creates shorter design documents (~200 lines) and structure outlines (~2 pages) that provide human-agent alignment *before* writing detailed code. You review where the agent is going, not what it already wrote.
- **Deterministic Control Flow**: Uses actual control flow (if statements) instead of prompt-based control flow. Hides the ticket from research context to keep research purely factual.
- **Vertical Slicing by Default**: Structure outlines force vertical phases (schema → API → UI → tests per phase) instead of horizontal ones (all database, then all services, then all frontend), creating natural verification checkpoints.
- **Read the Code**: QRSPI abandons the "don't read the code" philosophy. For production systems, you *must* read the code. Aim for 2-3x productivity with quality, not 10x with slop.

The name "QRSPI" comes from the workflow phases: **Q**uestions, **R**esearch, De**S**ign, **P**lan, **I**mplement (the PR step is implied).

Watch the full talk for details: https://www.youtube.com/watch?v=YwZR6tc7qYg

## Workflow

The plugin supports a comprehensive software development workflow:

```mermaid
graph TB
    subgraph Research
        A[Create Research Questions] --> B[Create Research]
    end
    
    subgraph Plan
        C[Create Design Discussion] --> D[Create Structure Outline]
        D --> E[Create Plan]
    end
    
    B --> C
    E --> F[Implement Plan/Outline]
    F --> G[CI Commit]
    
    style A fill:#e1f5ff
    style B fill:#e1f5ff
    style C fill:#fff4e1
    style D fill:#fff4e1
    style E fill:#e8f5e9
    style F fill:#f3e5f5
    style G fill:#fce4ec
```

### Workflow Steps

1. **Research Questions** - Generate research questions based on your task
2. **Research** - Parallel agents research the codebase comprehensively
3. **Design Discussion** - Collaborative design decision-making
4. **Structure Outline** - Create phased implementation approach using vertical slices
5. **Plan** - Convert structure outline into detailed implementation plan with code examples
6. **Implementation** - Execute the plan phase by phase with automated and manual verification
7. **Commit** - Create clean, logical git commits

### Key Principles

- **Vertical Slicing**: Each phase touches multiple layers (schema → API → UI → tests)
- **End-to-End Testability**: Every phase is independently verifiable
- **Document Precedence**: Later documents override earlier ones (plan > outline > design > research > ticket)
- **Iteration Support**: Any phase can be iterated based on feedback and learnings
- **Progress Tracking**: Checkboxes track completion status throughout implementation

## Getting Started

1. **Research Planning:** Use `/qrspi:create-research-questions` to generate research queries based on your task
2. **Research Execution:** Use `/qrspi:create-research` to spawn parallel agents that comprehensively research the codebase
3. **Design Decisions:** Use `/qrspi:create-design-discussion` to facilitate collaborative design decision-making
4. **Structure Planning:** Use `/qrspi:create-structure-outline` to create a phased implementation approach using vertical slices
5. **Detailed Planning:** Use `/qrspi:create-plan` to convert the structure outline into a detailed implementation plan
6. **Implementation:** Use `/qrspi:implement-plan` or `/qrspi:implement-outline` to execute your plan phase by phase
7. **Commit Changes:** Use `/qrspi:ci-commit` to create clean, logical git commits
8. **Iterate As Needed:** Use iteration skills (`/qrspi:iterate-*`) to refine any phase based on feedback

## Best Practices

- **Always research before planning** - Understanding the existing codebase prevents mistakes and identifies reusable patterns
- **Collaborate on design** - Use design discussions to reach alignment on approach before diving into details
- **Think in vertical slices** - Each phase should deliver end-to-end functionality, not horizontal layers
- **Verify continuously** - Check your work at each phase boundary with both automated and manual verification
- **Document thoroughly** - Good documentation enables smooth iteration and future understanding
- **Iterate when needed** - Plans and designs can evolve as you learn more during implementation
- **Use document precedence** - Always consult the most recent document (plan overrides outline, outline overrides design, etc.)

## Skills

### Research Phase

#### `/qrspi:create-research-questions`
Generate a research query plan based on a task specification.

**Features:**
- Analyzes task requirements to identify research needs
- Creates structured research questions
- Focuses on understanding existing code and patterns
- Outputs questions to `.rpi/tasks/` directory

**Use when:** Starting a new task and need to identify what to research.

---

#### `/qrspi:create-research`
Conduct comprehensive codebase research via parallel sub-agents.

**Features:**
- Spawns multiple specialized agents in parallel
- Uses codebase-locator, codebase-analyzer, codebase-pattern-finder, and web-search-researcher
- Creates detailed research documents with file:line references
- Synthesizes findings from multiple sources
- Documents what exists without suggesting improvements

**Use when:** You need to understand existing code before planning changes.

---

#### `/qrspi:iterate-research-questions`
Refine research questions based on feedback or new information.

**Features:**
- Updates existing research questions document
- Makes surgical, precise edits
- Maintains document quality and consistency
- Interactive confirmation of changes

**Use when:** Initial research questions need adjustment or expansion.

---

#### `/qrspi:iterate-research`
Update research documents based on feedback or new findings.

**Features:**
- Performs additional targeted research
- Updates existing research document
- Maintains comprehensive documentation
- Validates technical feasibility of updates

**Use when:** You need to deepen or adjust existing research.

---

### Design Phase

#### `/qrspi:create-design-discussion`
Facilitate design decision discussions and document outcomes.

**Features:**
- Structures collaborative design conversations
- Documents design alternatives and trade-offs
- Records design decisions with rationale
- Creates foundation for structure outline

**Use when:** You need to make design decisions with stakeholder input.

---

#### `/qrspi:iterate-design-discussion`
Update design discussions based on new insights or feedback.

**Features:**
- Refines design decisions
- Documents additional alternatives or constraints
- Maintains design decision history
- Updates rationale as understanding evolves

**Use when:** Design decisions need revision or expansion.

---

### Structure Phase

#### `/qrspi:create-structure-outline`
Create a phased implementation plan using vertical slicing.

**Features:**
- Breaks work into end-to-end vertical slices
- Defines phase boundaries with clear verification criteria
- Each phase is independently testable
- Uses checkbox format for progress tracking
- Based on research and design discussion

**Use when:** You're ready to plan the implementation approach after design decisions.

---

#### `/qrspi:iterate-structure-outline`
Update the structure outline based on feedback or learnings.

**Features:**
- Refines phase definitions and boundaries
- Adjusts vertical slicing strategy
- Updates verification criteria
- Maintains phase independence

**Use when:** The phased approach needs adjustment before detailed planning.

---

### Planning Phase

#### `/qrspi:create-plan`
Convert structure outline into a detailed implementation plan.

**Features:**
- Expands each phase with specific code changes
- Includes code examples and file:line references
- Defines automated and manual verification steps
- Creates executable, unambiguous plan
- Maintains checkbox progress tracking

**Use when:** Structure outline is approved and you need detailed implementation guidance.

---

#### `/qrspi:iterate-plan`
Update existing implementation plans based on feedback.

**Features:**
- Makes precise, surgical edits to plans
- Researches technical feasibility of changes
- Maintains plan quality and consistency
- Interactive confirmation of changes
- Updates code examples and references as needed

**Use when:** You need to refine or adjust an existing plan.

---

### Implementation Phase

#### `/qrspi:implement-plan`
Orchestrate phased implementation of detailed plans.

**Features:**
- Reads the entire plan completely before starting
- Creates a todo list to track progress
- Spawns implementer-agent for each phase
- Verifies each phase before moving to the next
- Pauses for manual verification after automated checks
- Updates checkboxes as work completes

**Use when:** You're ready to execute an approved detailed plan.

---

#### `/qrspi:implement-outline`
Implement a structure outline directly (without detailed plan).

**Features:**
- Works from structure outline document
- Implements each phase incrementally
- Progress tracking via checkboxes
- Phase-by-phase verification
- Suitable for simpler tasks that don't need detailed planning

**Use when:** Structure outline has sufficient detail to implement without a full plan.

---

#### `/qrspi:iterate-implementation`
Iterate on implementation based on user feedback or test failures.

**Features:**
- Makes targeted fixes to implementation
- Re-runs verification steps
- Updates progress tracking
- Maintains phase boundaries

**Use when:** Implementation needs adjustments based on testing or review.

---

#### `/qrspi:ci-commit`
Create git commits for implemented changes.

**Features:**
- Reviews changes using `git status` and `git diff`
- Plans commits logically and groups related changes
- Gets user confirmation before committing
- Follows repository commit conventions
- Does not add Claude attribution

**Use when:** You're ready to commit implemented changes.

---

## Specialized Agents

The plugin includes seven specialized agents that power the skills:

### Codebase Analyzer
Explains HOW code works through deep-dive analysis.

**Capabilities:**
- Traces data flow through the codebase
- Analyzes implementation specifics
- Identifies architectural patterns and decisions
- Provides precise file:line referenced documentation
- Documents what exists without suggesting improvements

**Tools:** Read, Grep, Glob, LS

---

### Codebase Locator
Finds WHERE files and components live in the codebase.

**Capabilities:**
- Searches for files by keywords and patterns
- Categorizes findings by purpose (implementation, tests, config, docs)
- Provides organized lists with full file paths
- Identifies directory structures and conventions
- Locates relevant code for features or concepts

**Tools:** Grep, Glob, LS

---

### Codebase Pattern Finder
Discovers SIMILAR implementations and existing patterns.

**Capabilities:**
- Finds existing implementations to use as templates
- Extracts concrete code examples
- Identifies reusable patterns
- Highlights variations in implementation approaches
- Provides examples to model new code after

**Tools:** Grep, Glob, Read, LS

---

### Web Search Researcher
Researches external documentation, SDKs, libraries, and best practices.

**Capabilities:**
- Executes strategic web searches
- Fetches and analyzes authoritative documentation
- Synthesizes findings from multiple sources
- Prioritizes recent and official information
- Documents external APIs, libraries, and frameworks

**Tools:** WebSearch, WebFetch, TodoWrite, Read, Grep, Glob, LS

---

### Implementer Agent
Implements approved technical plans phase by phase.

**Capabilities:**
- Reads and follows detailed implementation plans
- Makes precise code changes per phase specifications
- Runs automated verification (typecheck, tests, lint, build)
- Pauses for manual verification
- Updates progress checkboxes
- Documents implementation decisions

**Tools:** Read, Edit, Write, Bash, TodoWrite

---

### Outline Implementer Agent
Implements structure outlines with progress tracking.

**Capabilities:**
- Works from structure outline documents
- Implements each vertical slice incrementally
- Tracks progress via checkbox updates
- Runs phase verification
- Suitable for outline-level implementation without detailed plans

**Tools:** Read, Edit, Write, Bash, TodoWrite

---

### Implementation Reviewer
Compares planned vs. actual implementation to identify deviations.

**Capabilities:**
- Reviews implementation against plan specifications
- Identifies what was implemented vs. what was planned
- Documents deviations and their rationale
- Generates content for PR descriptions
- Validates success criteria completion

**Tools:** Read, Grep, Glob, LS, Bash

---

## The .rpi Directory

The `.rpi` directory is a working directory pattern used for storing task-specific documents during development. It is typically not committed to git.

### Purpose

The `.rpi/tasks/` directory stores:
- Research questions
- Research documents
- Design discussions
- Structure outlines
- Implementation plans
- Progress tracking artifacts
- Iteration documents

### Directory Structure

```
.rpi/
└── tasks/
    └── ENG-XXXX-short-description/          # Task-specific directory
        ├── 01-research-questions-DESCRIPTION.md
        ├── 02-research-DESCRIPTION.md
        ├── 03-design-discussion-DESCRIPTION.md
        ├── 04-structure-outline-DESCRIPTION.md
        ├── 05-plan-DESCRIPTION.md
        ├── 06-implementation-DESCRIPTION.md
        └── 07-iteration-DESCRIPTION.md
```

### File Naming Conventions

**Chronological Numbering:**
Documents are numbered in the order they're created:
- `01-research-questions-*.md` - First research questions
- `02-research-*.md` - Initial research
- `03-design-discussion-*.md` - Design decisions
- `04-structure-outline-*.md` - Phased structure
- `05-plan-*.md` - Detailed plan
- Iteration documents continue the numbering sequence

**Naming Pattern:**
`NN-document-type-description.md`
- `NN` = Chronological sequence number (01, 02, 03...)
- `document-type` = Type of document (research, plan, design-discussion, etc.)
- `description` = Brief kebab-case description

## Example Usage

**Create Research Questions:**

From a ticket URL:
```
/qrspi:create-research-questions https://company.atlassian.net/browse/ENG-1234
```

With explicit guidance:
```
/qrspi:create-research-questions 
Ticket: https://company.atlassian.net/browse/ENG-1234

Focus research questions on:
- Existing authentication patterns
- API rate limiting implementation
- Test infrastructure for integration tests
```

**Create Research:**

From research questions:
```
/qrspi:create-research .rpi/tasks/ENG-1234-auth-refactor/01-research-questions-auth.md
```

With explicit research questions:
```
/qrspi:create-research 
Research questions:
1. How is authentication currently implemented?
2. What are the existing rate limiting patterns?
3. Where are integration tests located?
```

**Create Design Discussion:**

From research and ticket:
```
/qrspi:create-design-discussion
Ticket: https://company.atlassian.net/browse/ENG-1234
Research: .rpi/tasks/ENG-1234-auth-refactor/02-research-auth.md

Key design questions:
- OAuth vs JWT?
- Centralized vs distributed rate limiting?
- Migration strategy for existing users?
```

**Create Structure Outline:**

From design discussion and research:
```
/qrspi:create-structure-outline
Ticket: https://company.atlassian.net/browse/ENG-1234
Research: .rpi/tasks/ENG-1234-auth-refactor/02-research-auth.md
Design: .rpi/tasks/ENG-1234-auth-refactor/03-design-discussion-auth.md
```

**Create Plan:**

From structure outline:
```
/qrspi:create-plan .rpi/tasks/ENG-1234-auth-refactor/04-structure-outline-auth.md
```

**Implement:**

From plan:
```
/qrspi:implement-plan .rpi/tasks/ENG-1234-auth-refactor/05-plan-auth.md
```

From structure outline:
```
/qrspi:implement-outline .rpi/tasks/ENG-1234-auth-refactor/04-structure-outline-auth.md
```
