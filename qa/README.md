# QA Runtime Data

Separation of concerns for QA artifacts:

- `tests/` - Test definitions and generated test cases (QA-owned)
- `evidence/` - Verifiable evidence (screenshots, traces, videos, logs, console, network)
- `bugs/` - Structured bug records with traceable evidence
- `reports/` - QA reports and summaries
- `memory/` - Historical QA information for regression and system learning (see Memory Record Contract in docs/reference/AGENT-CONTRACTS.md)

Guidelines:
- Do not commit secrets or sensitive production data
- All important artifacts must reference evidence paths
- Keep artifacts traceable back to findings/conclusions
- Historical data is not current evidence. Any use must be validated against current evidence and current application behavior.

## Validation Infrastructure

Contract validation tooling lives under `qa/` (see `docs/development/CONTRACTS-VALIDATION.md`):

- `schema/` - JSON Schemas for the contracts (`docs/reference/AGENT-CONTRACTS.md`); registry in `schema/index.json`
- `tools/` - executable contract validator and its automated tests

Run it before consolidating results:

```bash
python qa/tools/validate_contracts.py --bundle qa/
```

## Report rendering

The shared HTML report renderer lives in `qa/tools/` (see `docs/getting-started/REPORT-MODES.md`):

- `tools/render_qa_report.py` - renders the report model (JSON) into the canonical QA HTML report.

```bash
python qa/tools/render_qa_report.py --model qa/reports/<report>.model.json --out qa/reports/<report>.html
# FAST chat summary, from the SAME model (cannot contradict the HTML):
python qa/tools/render_qa_report.py --model qa/reports/<report>.model.json --summary
```

It derives the metrics from the data (counts, Maximum Risk, confirmed Bugs), renders only the sections that have data and keeps the AGENTE-QAA visual identity (light/dark).
