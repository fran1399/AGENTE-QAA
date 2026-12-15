# M-36 - Catalogo de agentes y Skills

Fecha: 2026-12-08. Estado: **READY LOCAL** para los agentes incorporados y evaluables. K0lmenIA Pro (ZIP de 111 definiciones): **NO INSPECCIONADO / NO DISPONIBLE**.

## Agentes existentes (8)

`qa-lead`, `test-designer`, `risk-analyst`, `exploratory-qa`, `test-data`, `test-executor`, `bug-analyst`, `qa-reviewer`.

## Agentes incorporados en M-36 (8)

| Agente | Especialidad | Work types M-26 | Skills | Por que se incorporo |
|---|---|---|---|---|
| `requirements-analyst` | Analisis de historias, criterios, ambiguedades y faltantes | DESIGN | requirements-analysis, test-design | Brecha real: no habia analisis estructurado antes del diseno |
| `test-strategist` | Estrategia por riesgo, capas, criterios de entrada/salida | DESIGN, RISK | test-strategy, test-design, regression | Evita ejecutar sin plan de cobertura |
| `api-test-designer` | Casos API negativos, limites, auth, idempotencia y datos | DESIGN | api-testing, test-design | `test-designer` es generico; API requiere contrato especifico |
| `root-cause-analyst` | Causa raiz con hipotesis competidoras | DIAGNOSIS | bug-analysis, error-handling | Complementa triage de `bug-analyst` sin duplicarlo |
| `security-analyst` | SAST/DAST guiado, permisos, secretos y dependencias | REVIEW | security-testing, api-testing | No habia especialista de seguridad |
| `accessibility-specialist` | WCAG automatico + manual | EXPLORATION, REVIEW | accessibility-testing, playwright-qa | M-09 existia como motor, faltaba especialista |
| `performance-analyst` | Performance, concurrencia y resiliencia medibles | EXPLORATION | performance-testing, playwright-qa | Faltaba interpretacion y diseno de umbrales |
| `evidence-auditor` | Integridad, trazabilidad y contratos de evidencia | REVIEW, CONTRACT_VALIDATION | contract-validation, bug-analysis | Evita promover resultados sin evidencia |

Cada agente tiene archivo real en `.opencode/agents/`, permisos declarados, skills asociadas y mapping en `agent-selector.ts`. M-26 los descubre y selecciona por work type/skill.

## Skills nuevas (6)

- `requirements-analysis`
- `test-strategy`
- `security-testing`
- `accessibility-testing`
- `performance-testing`\n- `root-cause-analysis`

## Agentes descartados o en backlog

| Candidato | Decision | Razon |
|---|---|---|
| documentador-proyecto | BACKLOG | Valor alto, pero requiere integracion de documentos y conectores externos; no se agrega sin ese flujo |
| generador-casos-bdd | BACKLOG | `test-designer` cubre la tecnica; BDD especifico requiere formato/runner propio |
| generador-casos-manuales | YA EXISTE PARCIAL | `test-designer` |
| revisor-casos | YA EXISTE PARCIAL | `qa-reviewer` |
| triador-bugs | YA EXISTE | `bug-analyst` |
| ejecutor-e2e/api | YA EXISTE PARCIAL | `test-executor` + adaptadores |
| asistente-ejecucion-manual | BACKLOG | Requiere interaccion humana paso a paso en runtime |
| web-mapper/api-mapper | YA EXISTE PARCIAL | M-28 genera automatizaciones desde disenos |
| gestor-pruebas/publicador-resultados | BACKLOG / M-25 | Dependen de Jira/Xray y aprobaciones externas |
| selector-casos | YA EXISTE | M-22 |

No se agregaron agentes solo para aumentar el catalogo.
