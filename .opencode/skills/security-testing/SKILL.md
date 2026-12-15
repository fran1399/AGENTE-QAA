---
name: security-testing
description: Guides authorized SAST/DAST/API/dependency security reviews with least privilege, safe payloads and evidence-backed findings.
compatibility: opencode
---

# Security Testing

## Scope

Authentication, sessions, authorization, input handling, injection, SSRF, path traversal, secret exposure, dependencies, agent/MCP permissions, approvals and audit integrity.

## Rules of Engagement

- Define scope and authorization first.
- Prefer static review and non-destructive checks.
- Active scanning, write operations or tests against external systems require explicit human approval.
- Use test accounts and synthetic data; never exfiltrate data.
- Redact secrets from findings.

## Method

1. Map assets, trust boundaries and entry points.
2. Review code/config/contracts.
3. Build hypotheses with evidence.
4. Run the safest discriminating test.
5. Record expected vs observed, reproduction and impact.
6. Classify severity by impact and likelihood.
7. Propose remediation and a regression test.

## Rules

- A scanner finding is a lead, not a confirmed Bug.
- Do not declare an exploit without evidence.
- Do not perform destructive payloads.

## Output

- Scope and rules of engagement.
- Findings with severity, evidence, reproduction and impact.
- Confirmed vs unconfirmed vs blocked.
- Remediation and regression test.
- Secrets redacted.

## Evidence and Error Handling

- A scanner finding is a lead, not a confirmed exploit.
- Missing credentials or approvals -> BLOCKED with variable names only.
- Never exfiltrate data or run destructive payloads.