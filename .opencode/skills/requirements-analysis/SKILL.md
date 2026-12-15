---
name: requirements-analysis
description: Analyzes stories and requirements for testability, ambiguity, missing information, conflicts and traceable acceptance criteria.
compatibility: opencode
---

# Requirements Analysis

## Purpose

Convert a requirement into information a test designer can execute without inventing rules.

## Checklist

- Identify the user, goal, business rules and constraints.
- Restate each acceptance criterion as an observable check.
- Find missing states, permissions, validations, limits, error paths and data.
- Separate facts, assumptions and open questions.
- Mark every gap as `FI-XX` with impact and a concrete question.
- Detect contradictions between story, comments, docs and contracts.
- Classify readiness: `READY_FOR_DESIGN`, `NEEDS_INFORMATION`, `BLOCKED`.

## Rules

- Never invent a threshold, status, field or business rule.
- Do not design or execute tests.
- Keep traceability to requirement/story IDs.
- Evidence over opinion: cite the source of each fact.

## Output

- Requirement/story summary with source references.
- Acceptance criteria restated as observable checks.
- Facts, assumptions and `FI-XX` open questions.
- Risks and suggested test scope.
- Readiness: READY_FOR_DESIGN, NEEDS_INFORMATION or BLOCKED.

## Error Handling

- Missing source -> mark FI-XX; never invent it.
- Contradictory sources -> report both with references.
- Do not design or execute tests from this skill.