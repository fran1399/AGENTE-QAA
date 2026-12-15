# M-44 — Architecture (Productization, Intelligence & Developer Experience)

**QANTERA** · 2026-12-10 · Estado: **PARTIAL** (implementacion completa; regresion
autonoma real bloqueada por cuota externa agotada — ver VALIDATION)

> Nota de alcance: la especificacion recibida llego truncada en la Fase E («Filt…»).
> Se implemento todo el alcance visible (Fases A–E) y se aplico el patron estandar
> del repositorio para seguridad/validacion/documentacion/cierre (sin M-45, sin commits).

## Fase A — Matriz de capacidades existentes vs. trabajo M-44

| Capacidad | Existente | Reutilizacion | Trabajo M-44 |
|---|---|---|---|
| Suites/casos | M-42.3 persistencia visual + ejecucion M-30/M-27 | Mismo store, mismo manifest | Campos `assigned_to`/`depends_on`, tipo `EXPLORATORY`, borrador `INACTIVE` |
| Planes de prueba | No existia | — | Entidad `TestPlan` (organiza suites existentes, no las duplica) |
| Requisitos/historias | M-10 `user_stories` con `linked_test_cases` y criterios (sin API de gestion) | Contexto M-10 intacto | Crear historia, vincular/desvincular casos, cobertura calculada |
| Escenarios exploratorios | Tipo de caso sin variante exploratoria | Modelo de caso M-42.3 | Tipo `EXPLORATORY` (+ nombres en UI) |
| Datos de prueba | M-10 `test_data` (restricciones/fuentes) sin gestion | — | Entidad `TestDataSet` (solo esquema) + preview sintetica determinista |
| Plantillas | No existia | `upsertCase` existente | Entidad `TestTemplate` + aplicar (crea caso real) |
| Versiones/cambios | `updated_at/updated_by` por entidad; automaciones M-28 versionadas | Actividad M-29 | Vista de actividad reciente en Studio; sin segunda historia |
| Defectos | Sin entidad (bugs QA en archivos del core) | Ejecuciones M-30 verificadas | Entidad `Defect` en triage creada solo desde ejecuciones existentes |
| Comentarios/asignacion | No existia | Casos M-42.3 | Campos + entidad `Comment` (CASE/SUITE/EXECUTION) |
| Seleccion de agentes | `OpenCodeAgentRegistry` + selector M-26 por work_type/skills | Registro real `.opencode/agents` | `agentRecommendations` determinista (solo capacidades declaradas) |
| Revision independiente | qa-reviewer en planes M-26; evaluacion M-36 | — | Endpoint de consistencia por reglas (evidencia/contradicciones) |
| Evaluacion de respuestas | M-36 EvaluationService (datasets/runs) | Sin cambios | Se consume via vistas existentes; la consistencia no inventa scores |
| Consumo/duracion por agente | M-29 `agentMetrics` + runtime (duracion_ms, intentos) | Vistas Agentes/Metricas | Sin duplicar; recommendations no mide consumo |
| Generacion desde requisitos/historias/AC | M-28 `discover` con source_kind REQUIREMENT/USER_STORY/ACCEPTANCE_CRITERION | Pipeline discover→design→approve→generate intacto | Endpoint `automations/from-stories` |
| Generacion desde contratos API | M-28 no genera specs API (generator web) | Casos visuales M-42.3 | `generate-from-openapi`: casos borrador INACTIVE tipo API (revision humana) |
| Casos redundantes | No existia | Casos M-42.3 | `findDuplicateCandidates` (Jaccard de tokens ≥0.7, solo sugerencia) |
| Escenarios negativos | No existia | Borradores INACTIVE (nuevo) | `suggestNegativeCases` (reglas: vacio/formato/permisos/borde numerico) |
| Datos de prueba generados | No existia | Datasets M-44 | Preview sintetica por heuristica de nombre de campo (sin secretos) |
| Knowledge | M-18/M-19 `ProjectKnowledgeBase` (CONFIRMED/INFERRED/PENDING_VALIDATION) por proyecto, sin endpoint de aprendizaje | `missions.knowledge.learn` con evidencia | Aprendizaje automatico desde ejecuciones visuales verificadas (PASS→TEST_CASE CONFIRMED, FAIL/ERROR→DEFECT CONFIRMED-observado) |
| Notificaciones/actividad | M-35 notificaciones locales, eventos M-29 | Endpoints existentes | Actividad reciente en Studio desde eventos |

## Decisiones

1. **Mismo store, extension aditiva (§1)**: planes/plantillas/datasets/defectos/comentarios
   viven en `test-management.json` (campos nuevos con defaults al leer). Sin segunda persistencia.
2. **Lo generado no se incorpora solo**: OpenAPI crea casos `INACTIVE`; negativos crea
   borradores solo tras accion del usuario; historias generan automatizaciones M-28 en estado
   GENERATED (nunca en suites ni ejecutadas automaticamente).
3. **Recomendaciones sin fantasia**: solo capacidades/skills declaradas en el registro real;
   qa-lead como coordinador cuando hay delegacion multi-area. Sin scores de calidad inventados.
4. **Consistencia por reglas explicitas** (`NO_EVIDENCE`, `CONTRADICTORY_BLOCK`,
   `MISSING_EVIDENCE_FILES`, `PLAN_RUNTIME_MISMATCH`): senala para revision humana de
   qa-lead/qa-reviewer; no resuelve ni acepta conclusiones.
5. **Conocimiento solo con evidencia**: el hook de aprendizaje corre tras ejecuciones
   visuales reales y guarda `evidence_ids` de artefactos del runner; un FAIL se registra
   como fallo observado (`FAIL != APP_BUG`), nunca como bug confirmado.
