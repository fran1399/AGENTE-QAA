# M-37.1 - Matriz Agente -> Skill -> Herramientas

Fecha: 2026-12-08. Estado global: **READY LOCAL**. CI remoto: **NOT VERIFIED**.

Leyenda de validacion: **VERIFIED** = archivo real, mapping M-26, skill existente y evaluacion estructural; **PARTIAL** = capability limitada por runtime/credenciales; **MISSING** = brecha real; **N/A** = no aplica.

| Agente | Skill principal | Skills complementarias | Herramientas / permisos | Tareas | Depende de | Colabora con | Evaluacion M-36 | Estado |
|---|---|---|---|---|---|---|---|---|
| qa-lead | contract-validation | regression, error-handling | shell validadores; subagentes permitidos | Coordinar, consolidar, delegar | Requisitos, riesgos, resultados | Todos | Baseline estructural | VERIFIED |
| test-designer | test-design | test-data | read-only | Diseñar casos y cobertura | Requisitos, riesgo | requirements-analyst, test-strategist, test-data | Baseline estructural | VERIFIED |
| risk-analyst | regression | test-design | read-only | Priorizar por riesgo | Cambios, historial | strategist, qa-lead, test-designer | Baseline estructural | VERIFIED |
| exploratory-qa | exploratory-testing | bug-analysis | read-only | Explorar y documentar hallazgos | Contexto, riesgos | root-cause-analyst, risk-analyst | Baseline estructural | VERIFIED |
| test-data | test-data | - | read-only | Identificar y validar datos | Casos, precondiciones | test-designer, test-executor | Baseline estructural | VERIFIED |
| test-executor | playwright-qa | api-testing, pre-flight, retest | shell Playwright/runner validado | Ejecutar y capturar evidencia | Pre-flight, datos, casos | api-test-designer, bug-analyst | Baseline estructural | VERIFIED |
| bug-analyst | bug-analysis | error-handling | read-only | Triage y clasificacion de fallos | Evidencia, trazas | root-cause-analyst, qa-reviewer | Baseline estructural | VERIFIED |
| qa-reviewer | contract-validation | error-handling | read-only | Revision independiente | Resultados, evidencia | evidence-auditor, qa-lead | Baseline estructural | VERIFIED |
| requirements-analyst | requirements-analysis | test-design | read-only | Analizar historias y criterios | Fuentes del proyecto | test-strategist, test-designer | Baseline estructural | VERIFIED |
| test-strategist | test-strategy | test-design, regression | read-only | Definir estrategia y cobertura | Riesgos, requisitos | requirements-analyst, risk-analyst, qa-lead | Baseline estructural | VERIFIED |
| api-test-designer | api-testing | test-design | read-only + validador | Diseñar pruebas API/GraphQL | Contratos, datos | test-executor, bug-analyst | Baseline estructural | VERIFIED |
| root-cause-analyst | root-cause-analysis | bug-analysis, error-handling | shell validadores/preflight | Causa raiz con hipotesis | Fallo, evidencia | bug-analyst, exploratory-qa | Baseline estructural | VERIFIED |
| security-analyst | security-testing | api-testing | read-only + validador; sin DAST destructivo | Revisar seguridad | Codigo, contratos, config | evidence-auditor, qa-reviewer | Baseline estructural | PARTIAL |
| accessibility-specialist | accessibility-testing | playwright-qa | shell `npx playwright *` | Auditar WCAG con evidencia | Paginas, M-09 | qa-reviewer, evidence-auditor | Baseline estructural | VERIFIED |
| performance-analyst | performance-testing | playwright-qa | shell `npx playwright *` | Diseñar/interpretar performance | Entorno, umbrales | test-strategist, qa-lead | Baseline estructural | PARTIAL |
| evidence-auditor | contract-validation | bug-analysis | shell validador | Auditar evidencia y paquetes | Artefactos, trazas | qa-reviewer, bug-analyst | Baseline estructural | VERIFIED |

## Notas

- `PARTIAL` en seguridad: el agente puede revisar codigo/contratos y proponer pruebas, pero no ejecutar DAST real sin aprobacion y entorno autorizado.
- `PARTIAL` en performance: puede diseñar e interpretar, pero no hay un entorno de carga dedicado ni metricas ilimitadas.
- MCP: ningun servidor MCP real conectado; `context7` esta declarado y deshabilitado. No se declara integracion.
- Herramientas MCP: NO VERIFICADAS.
- La relacion agente-skill es la del mapping M-26 (`inferSkills`); no se infiere una asignacion runtime no existente.
