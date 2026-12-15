---
name: root-cause-analysis
description: Investigates failures with competing hypotheses, evidence, reproducibility and explicit INSUFFICIENT_EVIDENCE outcomes.
compatibility: opencode
---

# Root Cause Analysis

## Purpose

Explain why a failure occurred, or state honestly that the evidence is insufficient. Separate symptom, cause, contributing factors and non-causes.

## Method

1. Restate expected vs observed with evidence references.
2. Build a timeline (change, execution, log, event).
3. Generate competing hypotheses.
4. For each hypothesis record supporting evidence, contradicting evidence and a discriminating test.
5. Check product, data, environment, automation and process causes.
6. Rate reproducibility and confidence.
7. Conclude `ROOT_CAUSE_CONFIRMED`, `LIKELY` or `INSUFFICIENT_EVIDENCE`.

## Output

- Failure summary and proposed Failure Classification.
- Hypotheses table with verdict and evidence.
- Confirmed cause or unresolved gaps.
- Minimal reproduction and next discriminating test.
- Impact, severity/priority suggestion and confidence rationale.

## Rules

- FAIL != APP_BUG.
- Never invent logs, stacks, reproductions or evidence.
- Absence of evidence lowers confidence; it does not confirm a cause.
- Read-only: no destructive experiments or code changes.
