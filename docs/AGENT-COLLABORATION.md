# M-37.1 - Colaboracion entre agentes

La orquestacion sigue en M-26 (`AutonomousMissionOrchestrator`, `MissionPlanner`, `selectAgent`). Este documento describe flujos verificables, no un segundo orquestador.

## Flujos evaluados

| Flujo | Entrada | Salida esperada | Prueba |
|---|---|---|---|
| requirements-analyst -> test-strategist -> test-designer | Historia ambigua | Criterios, estrategia y casos | `m37.1-agent-skill-audit.spec.ts` |
| api-test-designer -> test-executor -> bug-analyst | Contrato API | Casos, ejecucion y triage | M-26 selection + M-31 pipeline |
| security-analyst -> evidence-auditor -> qa-reviewer | Hallazgo y evidencia | Verificacion y revision independiente | M-36 + M-37 |
| exploratory-qa -> root-cause-analyst -> risk-analyst | Hallazgo exploratorio | Causa probable o insuficiente y riesgo | M-26 selection |
| performance-analyst -> test-strategist -> qa-lead | Medicion | Decision de cobertura y consolidacion | M-26 selection |

## Reglas de colaboracion

- Cada tarea tiene un owner y un work type; el agente se elige por capacidad y skill verificable.
- Un agente no confirma el resultado de otro sin evidencia; `qa-reviewer` es independiente.
- `root-cause-analyst` investiga causa; `bug-analyst` hace triage. No compiten por la misma tarea.
- `evidence-auditor` valida integridad/trazabilidad; no reemplaza al reviewer.
- `security-analyst` y `performance-analyst` declaran `PARTIAL` si faltan entorno/credenciales.
- Delegacion solo con permisos M-26/M-34 y profundidad/budget acotados.
- Conflictos entre agentes se consolidan en `qa-lead`, con evidencia y estado INCONCLUSIVE si no se resuelven.

## Limites

MCP y conectores externos no estan conectados. La evaluacion conductual LLM real es INCONCLUSIVE sin runtime de modelo. No se crea un bus de eventos ni una memoria de colaboracion paralela.
