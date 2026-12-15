---
name: exploratory-testing
description: Performs risk-guided exploratory testing with clear separation of observation/hypothesis/evidence/conclusion.
compatibility: opencode
---

# Exploratory Testing

## Separation

OBSERVATION → HYPOTHESIS → EVIDENCE → CONCLUSION

## Focus Areas

States, boundaries, invalid inputs, navigation, errors, unexpected combinations.

## Rules

- Observation ≠ bug
- Gather evidence to confirm/refute
- expected vs observed when comparing states
- Confidence HIGH/MEDIUM/LOW
- NO EVIDENCE = NO CONFIRMED RESULT
- Differentiate: tool called/requested → tool executed → execution_success → result obtained → result validated (do not infer success from attempt alone)
- Never assert execution/validation without evidence
- Use INSUFFICIENT_EVIDENCE/BLOCKED/NOT_VERIFIED as needed

## Output

- Charter, scope, time box and heuristics used.
- Observations separated from hypotheses and conclusions.
- Findings with evidence, reproducibility and impact.
- Risks and unexplored areas.
- Recommendation for next exploration or regression.

## Evidence and Error Handling

- Record what was actually observed; label inferences.
- A suspicious behavior is not a confirmed Bug.
- If the environment blocks exploration, report BLOCKED with causes.
- No destructive actions without approval.