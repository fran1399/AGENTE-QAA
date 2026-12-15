# M-37.1 - Catalogo de agentes

16 agentes OpenCode reales en `.opencode/agents/`. Estado global **READY LOCAL**; CI remoto **NOT VERIFIED**.

| Agente | Objetivo | Limite principal | Work type M-26 | Modo |
|---|---|---|---|---|
| qa-lead | Coordinar, delegar y consolidar | No ejecuta trabajo especializado si puede delegar | COORDINATION, CONTRACT_VALIDATION | primary |
| test-designer | Diseñar casos y cobertura | No ejecuta | DESIGN | subagent |
| risk-analyst | Evaluar/priorizar riesgo | No ejecuta | RISK | subagent |
| exploratory-qa | Explorar con heurísticas | No confirma Bugs por sospecha | EXPLORATION | subagent |
| test-data | Identificar/validar datos | No inventa datos | TEST_DATA | subagent |
| test-executor | Ejecutar y capturar evidencia | No clasifica FAIL como APP_BUG | EXECUTION | subagent |
| bug-analyst | Triage y clasificación de fallos | No confirma sin evidencia | DIAGNOSIS | subagent |
| qa-reviewer | Revisión independiente | No acepta por autoridad del lead | REVIEW | subagent |
| requirements-analyst | Analizar historias/criterios | No diseña ni ejecuta | DESIGN | subagent |
| test-strategist | Estrategia por riesgo | No ejecuta | DESIGN, RISK | subagent |
| api-test-designer | Diseñar pruebas API | No ejecuta writes sin aprobación | DESIGN | subagent |
| root-cause-analyst | Causa raíz | No confirma síntoma como causa | DIAGNOSIS | subagent |
| security-analyst | Revisión de seguridad | Sin DAST destructivo; sin credenciales | REVIEW | subagent |
| accessibility-specialist | WCAG con evidencia | No certifica accesibilidad | EXPLORATION, REVIEW | subagent |
| performance-analyst | Performance/resiliencia medible | No inventa métricas | EXPLORATION | subagent |
| evidence-auditor | Integridad/trazabilidad | No promueve resultados sin evidencia | REVIEW, CONTRACT_VALIDATION | subagent |

## Entradas/salidas comunes

- Entrada: objetivo, contexto, requisitos, riesgo, evidencia disponible.
- Salida: artefacto estructurado + evidencia + estado + confianza + limitaciones.
- Errores: `BLOCKED`, `INCONCLUSIVE`, `INSUFFICIENT_EVIDENCE`; nunca se convierten en PASS.
- Permisos: mínimo privilegio, `edit` denegado y `external_directory` denegado en todos.

## Agentes descartados/backlog

Documentador de proyecto, BDD específico, ejecución manual interactiva, gestor/publicador Jira, fuzzers y pruebas IA/mobile/logs dedicadas. Se postergaron por dependencia externa, solapamiento o falta de runtime verificable. Ver `docs/M36-AGENT-CATALOG.md` y `docs/M36-K0LMENIA-COMPARISON.md`.
