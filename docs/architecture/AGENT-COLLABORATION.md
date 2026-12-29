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

## Delegacion efectiva (auditoria M-55)

- `qa-lead` (primary) puede invocar por permiso explicito a los 15 subagentes: `test-designer`, `exploratory-qa`, `risk-analyst`, `test-executor`, `test-data`, `bug-analyst`, `qa-reviewer`, `requirements-analyst`, `test-strategist`, `api-test-designer`, `root-cause-analyst`, `security-analyst`, `accessibility-specialist`, `performance-analyst`, `evidence-auditor`.
- Jerarquia de profundidad 1 sin ciclos: `qa-lead` es el unico agente con permisos `subagent`, y ningun subagente delega.
- M-26 sigue siendo el orquestador de flujos complejos (seleccion automatica, planificacion y misiones); la delegacion directa del lead no crea un segundo orquestador.
- La jerarquia real se expone en la API (`/projects/:id/agents`: `delegates_to`, `delegated_by`) y en el Dashboard, seccion **Agentes** (`#/agents`).

## Limites

MCP y conectores externos no estan conectados. La evaluacion conductual LLM real es INCONCLUSIVE sin runtime de modelo. No se crea un bus de eventos ni una memoria de colaboracion paralela.
