# M-30 - Integracion CI/CD

Estado: **READY LOCAL** (pipeline local con runner real). **CI remoto: NOT VERIFIED**. **GitLab CI remoto: NOT VERIFIED / PREPARED**.

## Arquitectura

M-30 es una capa de integracion sobre componentes existentes. No crea otro runner, orquestador, motor de metricas ni sistema de trazabilidad.

```
PROJECT -> PIPELINE -> EVENT -> MISSION -> TASK -> EXECUTION -> EVIDENCE -> RESULT
                                 |            |
                                 |            +-> Runner M-03 / Playwright
                                 +-> M-26 mision + M-27 compose
                                         |
                          M-22 seleccion + M-25 integraciones + M-29 observabilidad
```

Flujo implementado en `automation/pipeline/pipeline-service.ts`:

1. Validar proveedor y origen.
2. Normalizar evento (`PUSH`, `PULL_REQUEST`, `REGRESSION_REQUEST`, `SMOKE_REQUEST`, `SCHEDULE`, ...).
3. Resolver proyecto/repositorio y validar actor/evento/politica.
4. Aplicar idempotencia por `dedup_key` y lock de concurrencia.
5. Analizar cambios (M-22) y seleccionar tests (`AUTO`, `FULL`, `EXPLICIT`).
6. Crear mision M-26 con tareas de contexto, ejecucion, diagnostico, revision y consolidacion.
7. Ejecutar `composeAndRun` M-27 con el runner M-03 real o un executor inyectado en pruebas.
8. Evaluar quality gate.
9. Persistir resultado, ejecucion, reportes JSON/HTML/JUnit, artefactos y trazabilidad.
10. Si la politica lo pide, crear aprobaciones; nunca publicar externamente sin aprobacion y adaptador habilitado.

## Archivos

| Archivo | Rol |
|---|---|
| `automation/pipeline/pipeline-contracts.ts` | Contratos M-30, estados, exit codes, defaults |
| `automation/pipeline/pipeline-providers.ts` | GitHub HMAC, GitLab token, evento local explicito |
| `automation/pipeline/pipeline-store.ts` | Estado por proyecto, idempotencia, locks, historial, aprobaciones, recuperacion |
| `automation/pipeline/pipeline-service.ts` | Flujo evento -> politica -> mision -> ejecucion -> quality gate -> resultado |
| `automation/pipeline/pipeline-artifacts.ts` | Artefactos, hashes, reporte JSON/HTML y JUnit sobre `buildReport`/`writeJUnitXml` |
| `automation/pipeline/cli.ts` | CLI local/CI |
| `automation/pipeline/index.ts` | API publica |
| `automation/pipeline/projects.json` | Politicas demo sin credenciales |
| `automation/pipeline/events/*.json` | Eventos locales de ejemplo |
| `automation/pipeline/tsconfig.json` | Build `build:pipeline` |
| `automation/tests/m30-pipeline.spec.ts` | 42 pruebas de integracion M-30 |
| `automation/tests/m30-e2e-real.spec.ts` | 2 E2E con runner y navegador reales |
| `automation/tests/m30-helpers.ts` | Aislamiento temporal y fixtures de prueba |

## Proveedores

| Proveedor | Estado real | Verificacion | Limitacion |
|---|---|---|---|
| GitHub | `PREPARED`/`CONFIGURED` segun secreto | HMAC-SHA256 local sobre `x-hub-signature-256`; normaliza push/PR/dispatch | Webhook/run remoto **NO VERIFIED** |
| GitLab | `PREPARED`/`CONFIGURED` segun token | Token local `x-gitlab-token`; normaliza push/MR | Integracion remota **NO VERIFIED**; no hay `.gitlab-ci.yml` |
| Local | `READY_LOCAL` solo con `allowUnsignedLocal=true` | Aceptacion explicita y `trusted` | No es webhook remoto |

Los descriptores declaran `verified_remote: false` siempre que no exista evidencia remota. Nunca se auto-declaran `VERIFIED_REMOTE`.

## Contratos

9 schemas registrados en `qa/schema/index.json`:

- `pipeline-provider`
- `pipeline-event`
- `pipeline-execution`
- `pipeline-policy`
- `quality-gate`
- `pipeline-result`
- `pipeline-artifact`
- `pipeline-approval`
- `pipeline-execution-history`

Tipos canonicos requeridos: `PipelineProvider`, `PipelineEvent`, `PipelineExecution`, `PipelinePolicy`, `QualityGate`, `PipelineResult`, `PipelineArtifact`, `PipelineApproval`, `PipelineExecutionHistory`.

## Eventos

- `PUSH`, `PULL_REQUEST`, `BRANCH_UPDATE`, `FILES_CHANGED`, `PIPELINE_STARTED`, `PIPELINE_COMPLETED`, `REGRESSION_REQUEST`, `SMOKE_REQUEST`, `SCHEDULE`.
- El payload crudo **no** se persiste; se guarda evento normalizado, hash y metadata acotada.
- `dedup_key = provider:repository:delivery_id:event_type`.
- Un duplicado reutiliza el resultado existente; si la ejecucion sigue activa, no lanza otra.

## Analisis de cambios y seleccion

- `changed_files` del evento o `git diff` read-only (M-22).
- Modos de politica: `AUTO` (M-22), `FULL` (regresion completa), `EXPLICIT` (lista validada contra el universo).
- Si M-22 recomienda regresion completa o el alcance es `UNKNOWN`, `AUTO` fuerza regresion completa; nunca ejecuta una seleccion vacia como si fuera exhaustiva.
- Politicas demo: smoke, selectiva, full, matriz de navegadores, API, accesibilidad, visual y programada.

## Ejecuciones reales y evidencia

- Runner real M-03 via `createRunnerCliExecutor`; navegador real; manifiesto y puerto aislados en E2E.
- Cada ejecucion tiene `execution_id`, `mission_id`, `trace_id`, nodos de traza, tests con evidencia y artefactos con hash.
- Evidencia: `execution_trace.json`, `report.json/html`, `summary.json`, `preflight_record.json`, `results.raw.json`, `junit.xml`, archivos de evidencia, `pipeline_result.json`, `pipeline_execution.json`.
- E2E M-30 real: 2/2 PASS (regresion completa y matriz Chromium+Firefox).
- CLI real: `npm run pipeline:local` (smoke 1/1 PASS) y `npm run pipeline:full` (2/2 PASS), con mision M-26 y runner M-03.

## Quality gates

Estados: `PASS`, `FAIL`, `BLOCKED`, `ERROR`, `INCONCLUSIVE`, `REQUIRES_APPROVAL`, `CANCELLED`.

Exit codes:

| Estado | Codigo |
|---|---:|
| PASS | 0 |
| FAIL | 1 |
| ERROR | 2 |
| BLOCKED | 3 |
| INCONCLUSIVE | 4 |
| REQUIRES_APPROVAL | 5 |
| CANCELLED | 130 |

Un quality gate no convierte FAIL en PASS. `require_evidence` y `require_runner_artifacts` pueden forzar INCONCLUSIVE si falta evidencia/artefacto. `expected_tests` detecta cobertura incompleta.

## Reportes

- JSON: modelo `execution-report` reutilizado.
- HTML: `generateReports` M-02.
- JUnit: `writeJUnitXml` M-02.
- Resultado consolidado M-30 y ejecucion persistidos por separado.
- `junit.xml` y reportes se incluyen como artefactos verificables (`exists`, `size_bytes`, `sha256`).

## Seguridad

- Sin secretos en repo; solo nombres de variables (`GITHUB_WEBHOOK_SECRET`, `GITLAB_WEBHOOK_TOKEN`).
- HMAC/token comparados con `timingSafeEqual` cuando aplica.
- Evento local requiere habilitacion explicita.
- Actores manuales autorizados por proyecto.
- Aprobadores autorizados por proyecto.
- Redaccion/no persistencia de payload crudo y credenciales.
- Aislamiento de proyecto mediante segmentos seguros y store por proyecto.
- Lock por proyecto para evitar ejecuciones concurrentes sobre el mismo recurso.

## Aprobaciones

- Acciones: `PUBLISH_PR_COMMENT`, `PUBLISH_COMMIT_STATUS`, `PUBLISH_ARTIFACT`, `MODIFY_PIPELINE`, `ACCESS_CREDENTIALS`.
- Estado `PENDING` no autoriza nada.
- Resolucion solo por aprobador autorizado; una aprobacion no autoriza otras acciones.
- Aprobado no significa publicado: no hay adaptador externo habilitado/verificado en esta entrega.

## Recuperacion

- Reintento explicito: nueva ejecucion, mismo evento, `retry_of`, respeta `max_attempts` y `retry_on`.
- Recuperacion de ejecucion interrumpida: usa heartbeat; marca `INTERRUPTED` y resultado `INCONCLUSIVE` (exit 4), nunca PASS.
- Cancelacion: token controlado; tests pendientes no se convierten en PASS; estado `CANCELLED` (exit 130).
- Store corrupto: se conserva copia y se informa el limite; no se inventan resultados historicos.

## Trazabilidad

Cadena: `PROJECT -> PIPELINE -> EVENT -> MISSION -> TASK -> EXECUTION -> EVIDENCE -> RESULT`.

`pipeline_result.json` y `pipeline_execution.json` conservan `event_id`, `policy_id`, `mission_id`, `trace_id`, `trace_node_ids`, `execution_id`, tests y artefactos. El historial por proyecto permite auditar intentos, duplicados y reintentos.

## Pruebas

| Suite | Comando | Resultado |
|---|---|---|
| M-30 integracion | `npx playwright test automation/tests/m30-pipeline.spec.ts --workers=1` | **42/42 PASS** |
| M-30 E2E real | `npx playwright test automation/tests/m30-e2e-real.spec.ts --workers=1` | **2/2 PASS** |
| M-29 | `npx playwright test automation/tests/m29-observability.spec.ts --workers=1` | **30/30 PASS** |
| Suite completa serial | `npx playwright test --workers=1` | **333/333 PASS** |
| Suite completa paralela | `npx playwright test` | Run 1: 323 PASS / 1 FAIL / 9 no ejecutados; Run 2: **333/333 PASS** |
| Contratos Python | `python qa/tools/test_validate_contracts.py` | **53/53 OK** |
| Integracion Python | `npm run test:integration` | **10/10 OK** |
| Contratos `automation` | `python qa/tools/validate_contracts.py --bundle automation/` | **VALID** (0 errores, 5 warnings de deteccion) |
| Contratos `qa` | `python qa/tools/validate_contracts.py --bundle qa/` | **VALID** |
| Typecheck | `npm run typecheck` | OK |
| Build runner/pipeline | `npm run build:runner` / `npm run build:pipeline` | OK |
| Health check | `npm run health:check` | OK (42 schemas) |
| Demo Web+API | `npm run demo` | 4/4 PASS |
| Demo matriz | `npm run demo:matrix` | 6/6 PASS (Chromium/Firefox/WebKit) |

## Deuda de concurrencia

- La suite paralela es no determinista: un run fallo en el E2E real M-28 (`ERROR` en lugar de `FAIL`) y el siguiente paso completo. Los fallos historicos citados en `browsers.spec.ts:709` y `runner.infra.spec.ts:721` no se reprodujeron en esta sesion.
- Clasificacion inicial: `TEST_INFRASTRUCTURE` / causa raiz `INSUFFICIENT_EVIDENCE`. No se redujeron workers ni se desactivaron pruebas.
- **Actualizacion 2026-12-05 (M-31):** causa raiz corregida en Runner M-03 (`testDir` acotado a los specs de la corrida) y reserva de puertos entre workers. La suite completa paso 367/367 serial y 367/367 en dos corridas paralelas consecutivas. Ver `docs/archive/missions/M-31-M-40/M31_FINAL_REPORT.md`.

## CI remoto

- `.github/workflows/ci.yml` extendido con `workflow_dispatch`, build M-30, smoke M-30 y subida de `automation/.pipeline/`.
- **No se ejecuto CI remoto**: sin commit/push/PR/dispatch, no hay run ID, URL ni artefactos remotos. Estado: **NOT VERIFIED**.
- GitLab: proveedor y contratos preparados; sin pipeline remoto. Estado: **PREPARED / NOT VERIFIED**.

## Limites y proximos pasos

- No se implementaron adaptadores de publicacion externa (PR comment, commit status, artifact upload remoto). Solo se prepara la solicitud/aprobacion.
- No hay webhook server; la recepcion se modela por proveedor y se puede invocar desde CI/CLI.
- Para cerrar CI remoto se requiere autorizacion explicita y evidencia del run.
- M-31+ no se implementaron.
