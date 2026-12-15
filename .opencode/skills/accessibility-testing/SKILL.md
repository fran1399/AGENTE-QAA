---
name: accessibility-testing
description: Audits web accessibility with automated M-09 checks plus manual keyboard, semantics, focus, contrast and responsive verification.
compatibility: opencode
---

# Accessibility Testing

## Coverage

- Keyboard-only navigation and focus order/visibility.
- Landmarks, headings, names, roles and labels.
- Forms: labels, errors, descriptions, required state.
- Tables, dialogs, tabs, menus and live regions.
- Contrast and non-text content (measure, do not guess).
- Zoom/reflow, mobile viewport, reduced motion.
- Screen-reader review items that cannot be automated.

## Method

1. Define pages and journeys.
2. Run automated scan (M-09 / Playwright).
3. Perform manual keyboard checks.
4. Separate automated, manual and AT-dependent findings.
5. Classify by user impact and WCAG criterion.
6. Propose remediation and a regression test with evidence.

## Rules

- Automated PASS is not full certification.
- No claim without measurement/evidence.
- Do not modify application code from this skill.

## Output

- Scope and pages tested.
- Automated, manual and AT-dependent findings separately.
- WCAG criterion, user impact, severity and evidence per finding.
- Remediation and regression test.
- Overall `PASS`, `FAIL`, `INCONCLUSIVE` or `BLOCKED`.

## Error Handling

- An automated PASS is not full certification.
- If a page cannot load or the scan is unavailable, mark BLOCKED/INCONCLUSIVE.
- Do not claim contrast or screen-reader results without measurement.