# M-44 — Implementation

**QANTERA** · 2026-12-10 · Estado: **PARTIAL** (bloqueo externo de cuota LLM en regresion autonoma)

> Especificacion recibida truncada en Fase E; resto aplicado con el patron estandar del repo
> (seguridad/validacion/docs M44-*, sin M-45, sin commits).

## Servicio: extension de `automation/catalog/test-management.ts`

- **Casos**: `assigned_to`, `depends_on[]` (valida existencia en proyecto, no a si mismo,
  sin ciclos → 409), `status` solo al crear (`INACTIVE` = borrador), tipo `EXPLORATORY`.
- **Planes** (`TestPlanRecord`): CRUD + toggle/archive; `suite_ids` validadas (404),
  nombre unico entre no archivados (409).
- **Plantillas** (`TestTemplateRecord`): CRUD; `applyTemplate` crea el caso real via
  `upsertCase` (suite debe estar ACTIVE).
- **Datasets** (`TestDataSetRecord`): CRUD (solo esquema: campos validados por patron);
  `previewDataset` filas sinteticas deterministas por heuristica de nombre de campo.
- **Defectos** (`DefectRecord`): creacion en servicio + verificacion de ejecucion en
  capa API; estados `OPEN→IN_TRIAGE→RESOLVED→CLOSED`; `suite_id` derivado del caso.
- **Comentarios** (`CommentRecord`): CASE/SUITE verificados en servicio, EXECUTION en API;
  cuerpo ≤2000, autor = subject autenticado.
- **Duplicados**: `findDuplicateCandidates()` Jaccard ≥0.7 sobre nombre+pasos+esperado.
- **Negativos**: `suggestNegativeCases()` reglas (vacios, formato, sin permisos, borde `n+1`).
- **Orden topologico**: `orderByDependencies()` aplicado en la ejecucion visual
  (dependencias dentro de la seleccion van primero).

Estado: arrays nuevos normalizados a `[]` al leer (compatibilidad con archivos M-42.3).

## Servicios API (`automation/api/api-services.ts`)

- `createRequirement` / `linkCaseToRequirement(link|unlink)` sobre el contexto M-10
  (`updateProjectContext` con `user_stories`); `requirementsCoverage` (vinculados,
  existentes, ejecutados, brechas `sin_casos_vinculados`).
- `agentRecommendations(objective)`: scoring determinista sobre el registry real
  (work_types ×3, skills ×2, mencion ×2; qa-lead coordinador si hay delegacion/multi-area).
- `missionConsistency(missionId)`: reglas sobre mision M-26 + tareas runtime +
  archivos en `runtime-evidence` (cuenta recursiva).
- `createDefect` / `addComment`: verifican la ejecucion en M-30 (`getExecution`, 404/503 honestos).
- `generateCasesFromOpenApi(suiteId, openapi)`: recorre paths/metodos (cap 50), crea casos
  `INACTIVE` tipo API con pasos `Request…/Assert status …`.
- `generateFromStories(storyId?)`: por cada criterio → `discover` (ACCEPTANCE_CRITERION) →
  `design` (navigate + assert_text) → `designer.approve` → `generate` M-28 (artifact GENERATED, no ejecutado).
- **Aprendizaje (Fase D)**: al final de `startVisualExecution`, por cada test del resultado:
  PASS → `knowledge.learn(TEST_CASE, CONFIRMED, evidence_ids=artefactos)`; FAIL/ERROR →
  `knowledge.learn(DEFECT, CONFIRMED-observado, nota FAIL!=APP_BUG)`. Best-effort (try/catch).

## Endpoints nuevos (prefijo `/api/v1/projects/:projectId`)

| Ruta | Permiso |
|---|---|
| `GET/POST /test-plans`, `GET /test-plans/:planId`, `POST .../toggle`, `POST .../archive` | `catalog:read` / `catalog:manage` |
| `GET/POST /test-templates`, `POST /test-templates/:id/apply`, `POST .../archive` | idem |
| `GET/POST /test-data-sets`, `GET /test-data-sets/:id/preview`, `POST .../archive` | idem |
| `GET /defects`, `POST /defects` (201), `POST /defects/:id/status` | `catalog:read` / `execution:create` |
| `GET /comments?target_type&target_id`, `POST /comments` (201) | `catalog:read` / `execution:create` |
| `GET /requirements/coverage` | `project:read` |
| `POST /requirements`, `POST /requirements/:storyId/link-case`, `.../unlink-case` | `catalog:manage` |
| `GET /test-cases/duplicates` (registrada antes de `:testCaseId`) | `catalog:read` |
| `GET /test-cases/:testCaseId/negative-suggestions` | `catalog:read` |
| `POST /test-suites/:suiteId/generate-from-openapi` | `catalog:manage` |
| `POST /automations/from-stories` | `automation:generate` |
| `GET /agent-recommendations?objective=` | `agent:read` |
| `GET /missions/:missionId/consistency` | `mission:read` |

Escrituras con `enforceSecurityPolicy('catalog:manage')` donde aplica el patron existente;
defectos/comentarios por permiso de ruta (sin operacion M-34 nueva inventada).

## Dashboard

- **Nueva vista Studio QA** (`#/studio`, `catalog:manage` para escribir): planes (checks de
  suites), requisitos M-10 con vincular/desvincular y generacion desde historias, plantillas
  (+aplicar), datasets (+preview), defectos (triage), panel de inteligencia (recomendar,
  duplicados) y actividad reciente (eventos M-29).
- **Suites y casos (M-42.3)**: campos Asignado/Depende de en el formulario, columna Asignado,
  filtro por asignado (incl. «Mis casos asignados» por subject de sesion), botones
  **Comentarios** (panel con alta) y **Sugerir negativos** (crear borrador INACTIVE).
- **Misiones**: tarjeta «Consistencia IA (M-44)» en el detalle (flags por reglas o estado limpio).
- Sin cambios en M-26/M-27/M-28/M-34 ni contratos base (campos aditivos en registros propios).

## Archivos

Creados: `automation/dashboard/views/studio.ts`, `automation/tests/m44-studio.spec.ts`, `docs/M44-*.md` (6).
Modificados: `automation/catalog/test-management.ts`, `automation/api/api-services.ts`,
`automation/api/api-server.ts`, `automation/dashboard/api-client.ts`,
`automation/dashboard/routes.ts`, `automation/dashboard/app.ts`,
`automation/dashboard/views/test-suites.ts`, `automation/dashboard/views/missions.ts`,
`ESTADO-REAL-PROYECTO.md`, `ROADMAP-MAESTRO.md`.
