# Informe final M-31 - API central de servicios QA

**Estado final: READY LOCAL.** Integraciones remotas: **NOT VERIFIED**. Dashboard/Workspace: no implementados (fuera de alcance).

## 1. Estado final M-31

API funcional, servidor HTTP real, contratos versionados `v1`, autorizacion por roles/proyecto, auditoria, SSE, OpenAPI y pruebas específicas/E2E sobre servicios existentes. La suite completa pasa **367/367 en serial** y **367/367 en dos corridas paralelas consecutivas** despues de corregir la causa raiz de concurrencia (descubrimiento de Playwright acotado a los specs de la corrida). No se redujeron workers ni se desactivaron pruebas.

## 2. Arquitectura

Capa de acceso y normalizacion: `cliente -> QaApiServer -> QaApiServices -> motores M-10/M-20/M-21/M-23/M-25/M-26/M-28/M-29/M-30 -> M-27 -> Runner M-03`. El controlador HTTP no contiene logica de QA; solo valida, autoriza, delega, normaliza y audita. No hay una segunda persistencia de misiones, ejecuciones, automatizaciones, metricas o trazabilidad.

## 3. Servicios reutilizados

- M-10 contexto de proyecto.
- M-20 registry y M-28 servicio de automatizaciones.
- M-21 `TraceStore`.
- M-23 `MetricsEngine`.
- M-25 `IntegrationManager`.
- M-26 `AutonomousMissionOrchestrator`.
- M-28 `M28AutomationService`.
- M-29 `ObservabilityService`/`EventStore`.
- M-30 `PipelineService`/`PipelineStore` -> M-27 `composeAndRun` -> M-03 runner.

## 4. Archivos creados y modificados

Creados: `automation/api/*` (contratos, auth, audit, servicios, servidor, OpenAPI, errores, CLI, index, tsconfig, config de ejemplo), `automation/tests/m31-api.spec.ts`, `m31-e2e-real.spec.ts`, `m31-helpers.ts`, `port-lock.ts`, `docs/reference/API-M31.md`, `docs/archive/missions/M-31-M-40/M31_FINAL_REPORT.md`, schemas `api-*`.

Modificados: `package.json` (`build:api`, `api:serve`, pretest), `.gitignore` (`.api`), `qa/schema/index.json`, `qa/tools/test_validate_contracts.py`, `docs/reference/AGENT-CONTRACTS.md`, tres documentos maestros, `CHANGELOG.md`, `automation/runner/runner.ts` y `automation/runner/config.ts` (descubrimiento acotado a los specs de la corrida), `automation/traceability/trace-store.ts` (lectura aislada `listNodes`/`listEdges`), `automation/observability/observability-service.ts` (probe de runner compilado) y tests E2E de M-27/M-28/M-30 para reserva de puertos.

## 5. Rutas

Base `/api/v1`: proyectos, misiones, ejecuciones, automatizaciones, metricas, eventos (JSON y SSE), trazabilidad, evidencias, integraciones, pipelines, aprobaciones, auditoria, OpenAPI y health. El listado completo esta en `docs/reference/API-M31.md` y en `GET /api/v1/openapi.json`.

## 6. Contratos

`APIRequest`, `APIResponse`, `APIError`, `ProjectResource`, `MissionResource`, `ExecutionResource`, `AutomationResource`, `MetricsResource`, `EvidenceResource`, `IntegrationResource`, `ApprovalResource`, `PipelineResource`, `EventResource`. Schemas M-01: `api-response`, `api-error`, `api-audit-record`.

## 7. Versionado

`v1` en el path y en la envoltura. Cambios incompatibles requieren `v2`. Paginacion `limit`/`offset` con metadata; filtros por query string; limites de cuerpo y de solicitudes configurables.

## 8. Autenticacion

API key Bearer local con hash SHA-256 en configuracion y comparacion timing-safe. No se almacenan tokens en claro. **Limitacion:** es una base local, no un sistema de identidad empresarial; OIDC/SSO queda para M-34 o una integracion posterior.

## 9. Autorizacion

Roles `viewer`, `tester`, `lead`, `admin` con permisos explicitos y `projects` por key. El servidor comprueba permiso y acceso al proyecto antes de invocar el servicio. Aprobaciones y operaciones sensibles exigen permisos especificos.

## 10. Aislamiento

Un `data_root` por proyecto; stores independientes. El acceso horizontal se bloquea con la lista de proyectos autorizados y con filtros de `project_id` en trazabilidad/auditoria. Un nodo de otro proyecto devuelve 404, no datos ajenos.

## 11. Integracion con proyectos

Listado, detalle, estado y salud. La salud consume M-29 `HealthMonitor`; el contexto M-10 se consulta solo si existe. Una key sin proyectos no lista ninguno.

## 12. Misiones

Creacion via M-26 (no ejecuta la mision), consulta, tareas, agentes asignados, progreso, resultado persistido, aprobaciones y cancelacion. Los resultados se muestran como datos persistidos, sin inferir APP_BUG ni confirmar PASS sin evidencia.

## 13. Ejecuciones

Inicio via M-30 con actor autenticado, politica y acciones solicitadas; consulta de estado, casos, duracion, evidencias y reportes; cancelacion delegada a M-30. Idempotencia por `idempotency_key`. Una ejecucion finalizada no se puede cancelar (409). No se duplica el runner.

## 14. Automatizaciones

Listado, detalle, versiones, validaciones, estado e historial; generacion, validacion, ejecucion y mantenimiento via M-28. La transicion a READY exige permiso `automation:approve` y el sujeto autenticado como aprobador; no se acepta un aprobador declarado en el body.

## 15. Metricas

Metricas de proyecto combinando M-23 `MetricsEngine` y M-29 `MetricsAggregator`; por agente/automatizacion via M-29; por suite via M-23 sobre historial filtrado por `suite_id`. Sin datos se devuelve `INSUFFICIENT`, no valores inventados. Tendencias y alertas via M-29.

## 16. Evidencias y trazabilidad

Evidencias de M-21 y artefactos de M-30 con existencia/hash. La trazabilidad expone nodos, cadena forward/backward, requisitos vinculados e incidencias, siempre aislada por proyecto. No se confirma un resultado sin evidencia.

## 17. Integraciones y CI/CD

M-25: adaptadores, estado, capacidades, configuracion no sensible y faltantes; nunca valores de credenciales. Estados `NOT_CONFIGURED`/`CONFIGURED`/`AUTHENTICATED` no equivalen a verificacion remota. M-30: pipelines, eventos, ejecuciones, politicas, quality gates, artefactos y resultados. GitHub/GitLab remotos: **NOT VERIFIED**; GitLab CI: **PREPARED / NOT VERIFIED**.

## 18. Aprobaciones

Listado unificado M-26/M-30 y resolucion por rutas separadas con permiso `approval:resolve` y aprobador autorizado. Una aprobacion no autoriza otras acciones. Aprobado no significa publicado: no hay adaptador externo habilitado ni se envio nada.

## 19. Eventos

SSE sobre el `EventStore` de M-29 (`/events/stream`), con polling configurable, IDs, heartbeats y filtros. WebSocket no se implemento por no existir necesidad duplex demostrada. No se creo un bus de eventos paralelo.

## 20. Pruebas, validaciones, limitaciones y proximos pasos

| Validacion | Resultado |
|---|---|
| M-31 API | 36/36 PASS |
| M-31 E2E | 2/2 PASS |
| M-31 completo | 38/38 PASS |
| Suite completa serial | 367/367 PASS |
| Suite completa paralela | **367/367 PASS x2 consecutivas** tras corregir `testDir` del runner y agregar reserva de puertos. Historial previo: 4 corridas con fallos intermitentes de infraestructura |
| Contratos Python | 59/59 OK |
| Integracion Python | 10/10 OK |
| Bundle automation | VALID (0 errores, 7 warnings) |
| Bundle qa | VALID |
| Typecheck / build API | OK |
| Health check | OK (45 schemas) |
| Demos Web+API / matriz | 4/4 PASS / 6/6 PASS (3 navegadores) |

**Limitaciones:** API key local sin SSO/OIDC; sin publicacion externa real; sin CI remoto verificado; M-32+ no implementados. La concurrencia paralela quedo corregida y validada, pero se mantiene monitoreo porque la estabilidad se demostro en dos corridas consecutivas, no en un historico prolongado.

**Proximos pasos:** integrar identidad real y RBAC persistente (M-34), implementar publicacion externa con aprobacion humana y credenciales verificadas y ejecutar CI remoto con autorizacion explicita. No se avanzó a M-32.

---

## 21. Consolidacion 2026-12-05 - cierre de concurrencia

**Estado final:** `READY LOCAL`. La suite completa pasa en serial y en paralelo; CI remoto sigue `NOT VERIFIED`.

**Defectos encontrados**

1. El runner M-03 usaba `testDir = repoRoot`, por lo que Playwright recorria `.artifacts` y otros directorios runtime mientras otros tests los creaban/borraban.
2. El mapeo de `results.raw.json` asumia que `file` era relativo a la raiz del repo; al acotar `testDir`, los specs dejaban de asociarse.
3. Varios E2E obtenian puertos libres sin coordinacion entre workers.

**Causa raiz:** descubrimiento de tests demasiado amplio y compartido entre procesos concurrentes; carrera entre creacion/borrado de artefactos y escaneo, agravada por puertos sin reserva.

**Correcciones realizadas**

- `automation/runner/runner.ts`: calcula el ancestro comun de los specs de la corrida y lo publica como `QAA_TEST_DIR`; el mapeo resuelve `file` contra ese directorio.
- `automation/runner/config.ts`: usa `QAA_TEST_DIR` como `testDir` (fallback historico: raiz del repo).
- `automation/tests/port-lock.ts`: reserva de puertos entre workers para E2E de M-27/M-28/M-30/M-31.
- `automation/api/api-services.ts` y contratos: diagnostico de artefactos del runner expuesto en recursos de ejecucion (sin secretos).

**Pruebas seriales:** 367/367 PASS (posterior a la correccion).

**Pruebas paralelas:** 367/367 PASS en dos corridas consecutivas posteriores a la correccion. Antes de la correccion se observaron 4 corridas con fallos intermitentes en M-28 E2E, M-31 E2E y `runner.infra`.

**Validacion de seguridad:** API key con hash SHA-256 y comparacion timing-safe; sin tokens en respuestas/auditoria; autorizacion antes de handlers; aprobaciones humanas; 38/38 pruebas M-31.

**Validacion de aislamiento:** stores por proyecto; acceso horizontal 403/404; trazabilidad filtrada por `project_id`; auditoria por proyecto; E2E M-31 con persistencia y reapertura de stores.

**Integracion M-20 a M-30:** API consume M-20/M-21/M-23/M-25/M-26/M-28/M-29/M-30; ejecuciones delegan en M-30 -> M-27 -> Runner M-03. No se duplico ningun motor.

**Limitaciones pendientes:** autenticacion local sin SSO/OIDC ni RBAC persistente (M-34); sin publicacion externa real; sin CI remoto verificado. La estabilidad paralela se demostro en dos corridas consecutivas, recomenda seguimiento.

**Estado de CI remoto:** `NOT VERIFIED`.

**Recomendacion para iniciar M-32:** el backend M-31 esta `READY LOCAL`; M-32 puede consumir la API con OpenAPI y contratos existentes. Antes de un release conviene ejecutar CI remoto y decidir si M-34 aporta identidad/RBAC persistente. No se avanzo a M-32.