---
name: test-strategy
description: Builds risk-based test strategy, coverage layers, environments, entry/exit criteria and evidence expectations before execution.
compatibility: opencode
---

# Test Strategy

## Inputs

Objectives, requirements analysis, risks, existing suites, adapters, history, budgets and known blockers.

## Method

1. State scope and non-goals.
2. Rank risks by impact and likelihood.
3. Map each risk to the cheapest effective layer: contract, API, web, E2E, exploratory, accessibility, performance, security or data.
4. Reuse an existing suite before proposing a new one.
5. Define data, environment, dependencies, locks and stop conditions.
6. Define entry/exit criteria and quality gates.
7. Define evidence per result and how FAIL will be classified.

## Output

- Risk -> test -> evidence matrix.
- Execution order and parallelization.
- Data/environment needs.
- Blocked items with reasons.
- Assumptions and confidence.

## Rules

- Do not claim coverage without executable tests.
- Do not invent environments or tools.
- Prefer regression by risk over exhaustive repetition.
