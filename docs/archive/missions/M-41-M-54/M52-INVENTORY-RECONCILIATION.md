# M-52 — Reconciliación de Inventario: Agentes, Skills y Schemas

> **Estado:** completada y verificada.  
> **Fecha:** 2026-12-19  
> **Hallazgo principal:** M-51 afirmó erróneamente "8 agentes". El inventario real es 16 agentes y 17 skills, confirmado por el health check y el inventario físico.

## 1. Matriz de reconciliación

| Elemento | Archivos existentes | Registrados | Detectados por health check | Estado |
|----------|:---:|:---:|:---:|:---:|
| Agentes | 16 (`.opencode/agents/*.md`) | 16 | 16 | ✅ Coherente |
| Skills | 17 (`.opencode/skills/*/SKILL.md`) | 17 | 17 | ✅ Coherente |
| Schemas JSON | 45 (`qa/schema/*.json`) | 45 | 45 | ✅ Coherente |

## 2. Detalle de agentes (16)

| # | Agente | Tipo | Archivo |
|---|--------|------|---------|
| 1 | qa-lead | Coordinador | `.opencode/agents/qa-lead.md` |
| 2 | test-designer | Especialista | `.opencode/agents/test-designer.md` |
| 3 | requirements-analyst | Especialista | `.opencode/agents/requirements-analyst.md` |
| 4 | risk-analyst | Especialista | `.opencode/agents/risk-analyst.md` |
| 5 | test-data | Especialista | `.opencode/agents/test-data.md` |
| 6 | test-executor | Especialista | `.opencode/agents/test-executor.md` |
| 7 | exploratory-qa | Especialista | `.opencode/agents/exploratory-qa.md` |
| 8 | api-test-designer | Especialista | `.opencode/agents/api-test-designer.md` |
| 9 | accessibility-specialist | Especialista | `.opencode/agents/accessibility-specialist.md` |
| 10 | performance-analyst | Especialista | `.opencode/agents/performance-analyst.md` |
| 11 | security-analyst | Especialista | `.opencode/agents/security-analyst.md` |
| 12 | bug-analyst | Especialista | `.opencode/agents/bug-analyst.md` |
| 13 | root-cause-analyst | Especialista | `.opencode/agents/root-cause-analyst.md` |
| 14 | evidence-auditor | Especialista | `.opencode/agents/evidence-auditor.md` |
| 15 | qa-reviewer | Especialista | `.opencode/agents/qa-reviewer.md` |
| 16 | test-strategist | Especialista | `.opencode/agents/test-strategist.md` |

## 3. Detalle de skills (17)

| # | Skill | Directorio |
|---|-------|------------|
| 1 | pre-flight | `.opencode/skills/pre-flight/` |
| 2 | test-design | `.opencode/skills/test-design/` |
| 3 | test-strategy | `.opencode/skills/test-strategy/` |
| 4 | requirements-analysis | `.opencode/skills/requirements-analysis/` |
| 5 | exploratory-testing | `.opencode/skills/exploratory-testing/` |
| 6 | playwright-qa | `.opencode/skills/playwright-qa/` |
| 7 | api-testing | `.opencode/skills/api-testing/` |
| 8 | accessibility-testing | `.opencode/skills/accessibility-testing/` |
| 9 | performance-testing | `.opencode/skills/performance-testing/` |
| 10 | security-testing | `.opencode/skills/security-testing/` |
| 11 | bug-analysis | `.opencode/skills/bug-analysis/` |
| 12 | root-cause-analysis | `.opencode/skills/root-cause-analysis/` |
| 13 | contract-validation | `.opencode/skills/contract-validation/` |
| 14 | test-data | `.opencode/skills/test-data/` |
| 15 | regression | `.opencode/skills/regression/` |
| 16 | retest | `.opencode/skills/retest/` |
| 17 | error-handling | `.opencode/skills/error-handling/` |

## 4. Detalle de schemas JSON (45)

Todos los schemas en `qa/schema/` son detectados por el health check. Lista completa:

`_common.schema.json`, `api-audit-record.schema.json`, `api-error.schema.json`, `api-response.schema.json`, `auto-heal-record.schema.json`, `automation-artifact.schema.json`, `automation-validation.schema.json`, `bug-record.schema.json`, `data-verification.schema.json`, `execution-report.schema.json`, `execution-trace.schema.json`, `exploratory-finding.schema.json`, `failure-classification.schema.json`, `generic-result.schema.json`, `jira-integration.schema.json`, `lead-consolidation-report.schema.json`, `memory-record.schema.json`, `mission-record.schema.json`, `observability-alert.schema.json`, `observability-event.schema.json`, `observability-health.schema.json`, `observability-metric.schema.json`, `pipeline-approval.schema.json`, `pipeline-artifact.schema.json`, `pipeline-event.schema.json`, `pipeline-execution-history.schema.json`, `pipeline-execution.schema.json`, `pipeline-policy.schema.json`, `pipeline-provider.schema.json`, `pipeline-result.schema.json`, `platform-adapter.schema.json`, `pre-flight-record.schema.json`, `project-context.schema.json`, `project-registry.schema.json`, `qa-report-model.schema.json`, `reviewer-verdict.schema.json`, `retest-record.schema.json`, `risk-record.schema.json`, `skill-definition.schema.json`, `suite-manifest.schema.json`, `test-case.schema.json`, `test-data-record.schema.json`, `test-result.schema.json`.

## 5. Hallazgo de discrepancia (M-52 §4)

**M-51 afirmó "8 agentes" en el contexto del health check.** Esta cifra es incorrecta.

- **Inventario físico:** 16 archivos `.md` en `.opencode/agents/`
- **Health check real:** 16 agentes detectados (todos los esperados pasan)
- **M-51 afirma:** 8 agentes (discrepancia no justificada)

**Causa:** Error de transcripción en el informe M-51. No hay fundamento técnico para la cifra de 8.

**Corrección:** Se corrigió `ESTADO-REAL-PROYECTO.md` línea 21 de "(8 agentes, 11 skills, 28 schemas)" a "(16 agentes, 17 skills, 45 schemas)".

## 5.1 Decisión de reconciliación

**COHERENTE:** El inventario físico (16 agentes, 17 skills, 45 schemas) coincide exactamente con el health check. No se eliminaron agentes ni skills válidas para hacer coincidir cifras.
