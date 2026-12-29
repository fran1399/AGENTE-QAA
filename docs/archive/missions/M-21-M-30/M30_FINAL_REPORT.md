# Informe final M-30 - Integracion CI/CD

Estado: **READY LOCAL** para el pipeline local con runner real. **VERIFIED REMOTE: NO**. **CI remoto: NOT VERIFIED**. **GitLab CI: PREPARED / NOT VERIFIED**.

## 1. Arquitectura

M-30 es una capa de integracion, no un segundo motor QA. Reutiliza Runner M-03, `QAComposition`/`composeAndRun` M-27, mision M-26, seleccion M-22, adaptadores M-25 y observabilidad M-29.

`PROJECT -> PIPELINE -> EVENT -> MISSION -> TASK -> EXECUTION -> EVIDENCE -> RESULT`

`PipelineService` valida origen, normaliza evento, resuelve proyecto/politica, aplica idempotencia y lock, analiza cambios, selecciona tests, crea una mision M-26, ejecuta M-27/M-03, evalua quality gate y persiste resultado/artefactos/aprobaciones.

## 2. Proveedores

| Proveedor | Estado | Verificacion |
|---|---|---|
| GitHub | PREPARED/CONFIGURED segun secreto | HMAC-SHA256 local; normaliza push/PR/dispatch |
| GitLab | PREPARED/CONFIGURED segun token | Token local; normaliza push/MR |
| Local | READY_LOCAL solo con `allowUnsignedLocal=true` | Aceptacion explicita |

`verified_remote` permanece `false`; ningun descriptor se auto-declara `VERIFIED_REMOTE`.

## 3. Contratos

9 schemas registrados: `pipeline-provider`, `pipeline-event`, `pipeline-execution`, `pipeline-policy`, `quality-gate`, `pipeline-result`, `pipeline-artifact`, `pipeline-approval`, `pipeline-execution-history`. Tipos: `PipelineProvider`, `PipelineEvent`, `PipelineExecution`, `PipelinePolicy`, `QualityGate`, `PipelineResult`, `PipelineArtifact`, `PipelineApproval`, `PipelineExecutionHistory`.

## 4. Eventos

`PUSH`, `PULL_REQUEST`, `BRANCH_UPDATE`, `FILES_CHANGED`, `PIPELINE_STARTED`, `PIPELINE_COMPLETED`, `REGRESSION_REQUEST`, `SMOKE_REQUEST`, `SCHEDULE`. El payload crudo no se persiste. `dedup_key` = proveedor:repositorio:delivery:evento.

## 5. Analisis de cambios

Cambios del evento o `git diff` read-only (M-22). Alcance `UNKNOWN` o recomendacion de regresion completa fuerza seleccion completa. No se presenta una seleccion parcial vacia como exhaustiva.

## 6. Seleccion de pruebas

Modos `AUTO`, `FULL`, `EXPLICIT`. `EXPLICIT` se valida contra el universo; IDs inexistentes o exceso de `max_cases` bloquean. Politicas demo: smoke, selectiva, full, matriz, API, accesibilidad, visual y programada.

## 7. Ejecuciones reales

- E2E real con runner M-03, Playwright y navegador: **2/2 PASS** (regresion completa y matriz Chromium+Firefox).
- CLI `npm run pipeline:local`: smoke **1/1 PASS**.
- CLI `npm run pipeline:full`: **2/2 PASS**.
- Cada ejecucion tiene mision M-26, `execution_id`, `trace_id` y nodos de traza.

## 8. Evidencias

Artefactos verificables con `exists`, `size_bytes` y `sha256`: `execution_trace.json`, `report.json/html`, `summary.json`, `preflight_record.json`, `results.raw.json`, `junit.xml`, evidencias del runner, `pipeline_result.json`, `pipeline_execution.json`. Runtime en `automation/.pipeline/` (gitignored).

## 9. Quality gates

Estados: `PASS`, `FAIL`, `BLOCKED`, `ERROR`, `INCONCLUSIVE`, `REQUIRES_APPROVAL`, `CANCELLED`. Exit codes: 0, 1, 2, 3, 4, 5, 130. Un gate no convierte FAIL en PASS; falta de evidencia/artefactos puede producir INCONCLUSIVE.

## 10. Reportes

JSON (modelo `execution-report`), HTML (`generateReports`) y JUnit (`writeJUnitXml`), reutilizando M-02. Resultado consolidado y ejecucion se persisten por separado.

## 11. Seguridad

Sin secretos en repo; solo nombres de variables. HMAC/token con comparacion timing-safe. Evento local explicito. Actores y aprobadores autorizados. Payload crudo no persistido. Aislamiento por proyecto y lock de concurrencia.

## 12. Aprobaciones

Acciones: `PUBLISH_PR_COMMENT`, `PUBLISH_COMMIT_STATUS`, `PUBLISH_ARTIFACT`, `MODIFY_PIPELINE`, `ACCESS_CREDENTIALS`. `PENDING` no autoriza nada. Solo un aprobador autorizado resuelve. Aprobado no significa publicado: no hay adaptador externo habilitado.

## 13. Recuperacion

Reintento explicito con `retry_of`, `max_attempts` y `retry_on`. Ejecucion interrumpida -> `INTERRUPTED` + resultado `INCONCLUSIVE` (exit 4), nunca PASS. Cancelacion -> `CANCELLED` (exit 130). Store corrupto conserva copia y no inventa historial.

## 14. Trazabilidad

Cadena completa en `pipeline_result.json`/`pipeline_execution.json` y historial por proyecto. Se conservan evento, politica, mision, traza, ejecucion, tests y artefactos.

## 15. Pruebas

| Suite | Resultado |
|---|---|
| M-30 integracion (42) | **42/42 PASS** |
| M-30 E2E real (2) | **2/2 PASS** |
| M-29 (30) | **30/30 PASS** |
| Suite completa serial | **333/333 PASS** |
| Suite completa paralela | Run 1: 323 PASS / 1 FAIL / 9 no ejecutados; Run 2: **333/333 PASS** |

## 16. Validaciones

| Validacion | Resultado |
|---|---|
| `npm run typecheck` | OK |
| `npm run build:runner` | OK |
| `npm run build:pipeline` | OK |
| `python qa/tools/test_validate_contracts.py` | **53/53 OK** |
| `npm run test:integration` | **10/10 OK** |
| Bundle `automation` | **VALID** (0 errores, 5 warnings) |
| Bundle `qa` | **VALID** |
| `npm run health:check` | OK (42 schemas) |
| `npm run demo` | 4/4 PASS |
| `npm run demo:matrix` | 6/6 PASS (3 navegadores) |

## 17. Errores corregidos

- `composeAndRun` ahora soporta `TestSelectionOverride` (`AUTO`/`FULL`/`EXPLICIT`) y cae a regresion completa si M-22 la recomienda o el alcance es `UNKNOWN`; evita ejecutar una seleccion vacia como si fuera completa.
- `createRunnerCliExecutor` soporta timeout de proceso y expone `junit` y `evidence_paths`.
- Se agrego `.pipeline` a las exclusiones de discovery del validador de contratos (runtime, no fuente).
- Se corrigio el registro de contratos (35) y se agregaron pruebas de `pipeline-result`/`pipeline-approval`.
- Se preservo el saneamiento `suite-manifest` + deteccion por firmas.

## 18. Deuda

- Suite paralela no determinista (clasificacion `TEST_INFRASTRUCTURE`, causa raiz `INSUFFICIENT_EVIDENCE` en el momento de este informe). **Actualizacion 2026-12-05:** la causa raiz se corrigio en la consolidacion M-31 (descubrimiento de Playwright acotado); la suite completa paso 367/367 en serial y en dos corridas paralelas consecutivas. Ver `docs/archive/missions/M-31-M-40/M31_FINAL_REPORT.md`.
- Sin adaptadores de publicacion externa ni webhook server.
- Sin `.gitlab-ci.yml` ni integracion GitLab remota.
- CI remoto sin ejecutar.

## 19. CI remoto

`.github/workflows/ci.yml` se extendio con `workflow_dispatch`, build M-30, smoke del pipeline y subida de `automation/.pipeline/`. **No se ejecuto CI remoto**: sin commit/push/PR/dispatch no hay run ID, URL ni artefactos remotos. Estado: **NOT VERIFIED**. No se realizaron commits, push, tags ni releases.

## 20. Proximos pasos

1. Con autorizacion explicita, publicar rama/PR y ejecutar GitHub Actions; registrar run ID, URL, SHA y artefactos.
2. Implementar publicacion externa detras de aprobacion humana y credenciales verificadas.
3. Instrumentar la flakiness paralela si se exige un gate paralelo estable.
4. No avanzar a M-31 sin nueva autorizacion.
