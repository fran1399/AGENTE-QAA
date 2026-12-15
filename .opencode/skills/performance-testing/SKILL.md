---
name: performance-testing
description: Designs measurable performance, load, concurrency and resilience checks with baselines, thresholds and evidence-based interpretation.
compatibility: opencode
---

# Performance Testing

## Define First

- Workload and user journey.
- Environment and data.
- Acceptance thresholds agreed with the project.
- Baseline and candidate.
- Warm-up, repetitions and isolation.

## Metrics

Latency (avg/p50/p95/p99), throughput, errors, timeouts, retries, resource use where measurable, variance and data sufficiency.

## Interpretation

- One run is not a conclusion.
- Separate environment noise from product behavior.
- Report `REGRESSION`, `IMPROVEMENT`, `INCONCLUSIVE` or `ENVIRONMENT_LIMITED`.
- Never invent a bottleneck or a number.

## Safety

Do not run destructive load against real systems without approval. Prefer local/isolated environments.

## Output

- Workload, environment, data and agreed thresholds.
- Baseline vs candidate results with p50/p95/p99, errors and variance.
- Data sufficiency and `INCONCLUSIVE` when applicable.
- Classification and evidence references.
- Next experiment or remediation proposal.

## Error Handling

- A single run is not a conclusion.
- Do not invent metrics or bottlenecks.
- If the environment is noisy or unstable, report `ENVIRONMENT_LIMITED`/`INCONCLUSIVE`.
- No destructive load without approval.