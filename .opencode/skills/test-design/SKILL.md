---
name: test-design
description: Designs functional, negative, boundary and regression test cases with clear expected results and traceability.
compatibility: opencode
---

# Test Design

## Requirements per Case

- ID, objective, priority, risk, preconditions, data, steps, expected
- Test Data requirements declared for validation/traceability (Test Data Agent)
- Evidence required, confidence rationale

## Guidelines

- Design for verifiability (must be executable and checkable)
- Prioritize by risk
- Do not invent requirements
- Keep expected vs observed distinct
- NO EVIDENCE = NO CONFIRMED RESULT
- Avoid asserting execution/validation
- Trace to risks when applicable

## Output

- Test cases with traceability, preconditions, data, steps, expected result and evidence required.
- Coverage summary by requirement and risk.
- Open questions (`FI-XX`) and assumptions.
- Cases that cannot be designed with current information marked BLOCKED.

## Evidence and Error Handling

- NO EVIDENCE = NO CONFIRMED RESULT.
- Do not invent requirements, data or expected results.
- If the requirement is ambiguous, stop the affected case and request clarification.
- Never declare a case executed or passed from design alone.