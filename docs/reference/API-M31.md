# M-31 - API central de servicios QA

Estado: **READY LOCAL**. Integraciones remotas: **NOT VERIFIED**. Dashboard/Workspace: no implementados (fuera de alcance).

## 1. Objetivo y arquitectura

La API es una capa de acceso sobre motores existentes. No reimplementa QA Core, no crea un segundo store de misiones/ejecuciones/automatizaciones/metricas/trazabilidad y no traslada logica de negocio al controlador HTTP.

```
Cliente autorizado
   |
   v
QaApiServer (HTTP stdlib)
   |-- autenticacion API key / roles / proyectos
   |-- validacion de entrada y allow-list
   |-- rate limit
   |-- auditoria append-only
   v
QaApiServices (por proyecto, stores aislados)
   |-- M-10 contexto de proyecto
   |-- M-20/M-28 automatizaciones
   |-- M-21 trazabilidad
   |-- M-23 metricas
   |-- M-25 integraciones
   |-- M-26 misiones
   |-- M-29 observabilidad/eventos
   |-- M-30 pipelines/ejecuciones -> M-27 -> M-03 Runner
```

## 2. Archivos

- `automation/api/api-contracts.ts` - contratos API, recursos, roles y permisos.
- `automation/api/api-auth.ts` - API keys Bearer con hash SHA-256, roles, permisos y rate limiter.
- `automation/api/api-audit.ts` - auditoria JSONL append-only con redaccion.
- `automation/api/api-services.ts` - integracion por proyecto con los motores existentes.
- `automation/api/api-server.ts` - servidor HTTP, tabla de rutas, validacion, autorizacion, errores, SSE y OpenAPI.
- `automation/api/api-openapi.ts` - especificacion OpenAPI 3.1 generada desde las rutas reales.
- `automation/api/api-errors.ts` - errores controlados.
- `automation/api/cli.ts` - servidor/CLI y calculo de hash de token.
- `automation/api/index.ts` - API publica.
- `automation/api/tsconfig.json` - build `build:api`.
- `automation/api/api.config.example.json` - configuracion de ejemplo sin tokens reales.
- `automation/tests/m31-api.spec.ts` - 32 pruebas de API.
- `automation/tests/m31-e2e-real.spec.ts` - 2 E2E con servicios reales (incluye runner/navegador real).
- `automation/tests/m31-helpers.ts` - servidor real, stores temporales y fixtures.
- `automation/tests/port-lock.ts` - reserva de puertos entre workers (deuda de concurrencia).

## 3. Rutas

Base: `/api/v1`. Todas requieren `Authorization: Bearer <api-key>` salvo `GET /health`.

| Grupo | Rutas |
|---|---|
| Proyectos | `GET /projects`, `GET /projects/{id}`, `GET /projects/{id}/status`, `GET /projects/{id}/health` |
| Misiones | `GET/POST /projects/{id}/missions`, `GET .../{missionId}`, `.../plan`, `.../tasks`, `.../tasks/{taskId}`, `.../agents`, `.../activity`, `.../files`, `.../files/{fileId}/content`, `.../result`, `.../approvals`, `POST .../cancel`, `POST .../approvals/{approvalId}/resolve` |
| Ejecuciones | `GET/POST /projects/{id}/executions`, `GET .../{executionId}`, `.../cases`, `.../evidence`, `.../evidence/{artifactId}/content`, `.../reports`, `POST .../cancel`, `POST .../retry` |
| Automatizaciones | `GET /projects/{id}/automations`, `POST .../generate`, `GET .../{automationId}`, `.../versions`, `.../validations`, `POST .../validate`, `.../execute`, `.../maintenance`, `.../ready` |
| Metricas | `GET .../metrics`, `.../metrics/agents/{agentId}`, `.../metrics/automations/{automationId}`, `.../metrics/suites/{suiteId}`, `.../metrics/trends`, `.../alerts` |
| Eventos | `GET .../events`, `GET .../events/stream` (SSE) |
| Trazabilidad | `GET .../traceability`, `.../traceability/{nodeId}`, `.../requirements/{id}/tests`, `.../incidents/{id}/requirements`, `.../evidences` |
| Integraciones | `GET .../integrations`, `GET .../integrations/{adapterId}` |
| Pipelines | `GET .../pipelines`, `.../policies`, `.../providers`, `.../events`, `.../approvals`, `.../{executionId}`, `.../{executionId}/result`, `.../{executionId}/artifacts`, `POST .../approvals/{approvalId}/resolve` |
| Aprobaciones | `GET .../approvals` (M-26 + M-30 unificadas, solo lectura) |
| Auditoria | `GET .../audit` |
| Agentes | `GET .../agents`, `GET .../agents/{agentId}` |
| Skills y MCP | `GET .../skills`, `GET .../mcp` |
| Memoria y conocimiento | `GET .../memory`, `GET .../knowledge`, `GET .../flakiness` |
| EVALS | `GET .../evals` |
| Presupuestos | `GET .../budgets` |
| Configuracion | `GET .../configuration` |
| Identidad | `GET /me` (principal, roles, permisos y proyectos autorizados) |
| Auth M-34 | `POST /auth/login`, `POST /auth/logout`, `GET /auth/sessions`, `POST /auth/sessions/{sessionId}/revoke` |
| Admin M-34 | `/admin/users*`, `/admin/roles*`, `/admin/permissions`, `/admin/api-keys*`, `/admin/sessions*`, `/admin/policies*`, `/admin/approvals*`, `/admin/security*` |
| Evidencia | `GET .../executions/{executionId}/evidence/{artifactId}/content` (contenido acotado si la ruta esta en roots autorizados) |
| OpenAPI | `GET /openapi.json` |
| Salud | `GET /health` |

## 4. Contratos y versionado

Contratos TypeScript: `APIRequest`, `APIResponse`, `APIError`, `ProjectResource`, `MissionResource`, `ExecutionResource`, `AutomationResource`, `MetricsResource`, `EvidenceResource`, `IntegrationResource`, `ApprovalResource`, `PipelineResource`, `EventResource`.

Respuesta:

```json
{ "api_version": "v1", "request_id": "uuid", "data": {}, "meta": { "pagination": { "limit": 50, "offset": 0, "total": 1, "has_more": false } } }
```

Error:

```json
{ "api_version": "v1", "request_id": "uuid", "error": { "code": "FORBIDDEN", "message": "...", "retryable": false } }
```

- Version en el path (`/api/v1`) y en la envoltura (`api_version`).
- Paginacion `limit` (1..500, default 50) y `offset` (>= 0).
- Filtros por query string documentados en OpenAPI.
- Compatibilidad: cambios aditivos en `v1`; un cambio incompatible requiere `v2`.
- Schemas M-01: `api-response`, `api-error`, `api-audit-record`.

## 5. Autenticacion

Implementada: API key Bearer local y, con M-34 habilitado, sesiones Bearer emitidas por login usuario/password. La configuracion guarda solo `token_sha256`; la comparacion usa `timingSafeEqual`. Los passwords usan scrypt con salt. No se inventa OAuth/OIDC.

**Limitacion explicita:** es una base local de autenticacion, no un sistema de identidad empresarial. Para produccion se debe integrar un proveedor real (OIDC/SSO) sin cambiar los contratos de autorizacion. Ver `docs/security/ADMIN-SECURITY-M34.md`.

## 6. Autorizacion

Roles: `viewer`, `tester`, `lead`, `admin`.

| Rol | Capacidades principales |
|---|---|
| viewer | lectura de proyectos, misiones, ejecuciones, automatizaciones, metricas, traza, evidencias, integraciones, aprobaciones, pipelines, eventos |
| tester | viewer + crear misiones, iniciar ejecuciones, generar/validar/ejecutar automatizaciones |
| lead | tester + cancelar mision/ejecucion, mantenimiento, aprobar READY, resolver aprobaciones, leer auditoria |
| admin | todos los permisos |

Cada key declara `projects` (`*` o lista). Una key sin proyectos no lista ninguno. El servidor valida permiso y proyecto antes de ejecutar el handler (least privilege).

## 7. Aislamiento

- Un `ApiProjectConfig` tiene su propio `data_root`; los stores M-12/M-20/M-21/M-25/M-26/M-28/M-29 se construyen debajo de esa raiz.
- `project_id` se valida contra la lista configurada y los proyectos de la key.
- Trace queries filtran por `project_id`; un nodo de otro proyecto responde 404.
- La auditoria filtra por proyecto autorizado.
- M-30 mantiene su propio aislamiento y lock por proyecto.

## 8. Servicios reutilizados

| Capacidad API | Servicio real |
|---|---|
| Proyectos | M-10 `getProjectContext` + configuracion API |
| Misiones | M-26 `AutonomousMissionOrchestrator` |
| Ejecuciones | M-30 `PipelineService` -> M-27 `composeAndRun` -> M-03 runner |
| Automatizaciones | M-20 registry + M-28 `M28AutomationService` |
| Metricas | M-23 `MetricsEngine` + M-29 `MetricsAggregator` |
| Eventos | M-29 `EventStore` (SSE hace tailing; no hay bus paralelo) |
| Trazabilidad | M-21 `TraceStore` |
| Integraciones | M-25 `IntegrationManager` |
| Aprobaciones | M-26 `approveAction` + M-30 `resolveApproval` |
| CI/CD | M-30 `PipelineService`/`PipelineStore` |

## 9. Eventos en tiempo real

Se eligio **SSE** porque el flujo es servidor -> cliente y no requiere duplex. `GET /events/stream` hace tailing del `EventStore` de M-29 (polling configurable), envia `id`, `event: qa-event`, `data` JSON y heartbeats. WebSocket no se implemento porque no hay necesidad tecnica demostrada. No se creo un segundo sistema de eventos.

## 10. Seguridad

- Sin secretos en repo ni en respuestas; solo nombres de variables y hashes.
- Tokens nunca se auditan ni se registran.
- Validacion de cuerpo con allow-list de campos.
- Limite de cuerpo (`max_body_bytes`) y de solicitudes por ventana.
- Errores sin stack trace.
- Aprobaciones humanas para acciones externas; `PENDING` no autoriza nada.
- M-30 conserva sus propios quality gates y aprobaciones.
- CORS: solo origenes declarados en `cors_allowed_origins`; nunca `*`. El preflight no autentica y no ejecuta handlers.
- Contenido de evidencia: solo artefactos de la ejecucion, con tamano maximo, encoding declarado y validacion de que la ruta pertenece a un root autorizado (repo, data root o pipeline root).

## 11. Auditoria

Cada solicitud autenticada produce un registro JSONL con `audit_id`, timestamp, request, sujeto, roles, metodo, path, proyecto, operacion, motivo (`x-qa-reason` o body), alcance, riesgo, decision, HTTP, resultado, codigo de error, aprobador/decision cuando corresponde y duracion. No guarda tokens, credenciales ni cuerpos completos.

## 12. OpenAPI

`GET /api/v1/openapi.json` devuelve OpenAPI 3.1 generado desde la tabla real de rutas, con `bearerAuth`, parametros de path, `ApiResponse`/`ApiErrorResponse` y metadatos `x-qa-permission`, `x-qa-project-scoped`, `x-qa-risk`.

## 13. Pruebas

| Suite | Comando | Resultado |
|---|---|---|
| M-31 API | `npx playwright test automation/tests/m31-api.spec.ts --workers=1` | **36/36 PASS** |
| M-31 E2E | `npx playwright test automation/tests/m31-e2e-real.spec.ts --workers=1` | **2/2 PASS** |
| M-31 completo | ambos archivos | **38/38 PASS** |
| Suite completa serial | `npx playwright test --workers=1` | **367/367 PASS** |
| Suite completa paralela | `npx playwright test` | **367/367 PASS** en dos corridas consecutivas posteriores a la correccion de aislamiento del runner. Historial previo: 4 corridas con fallos intermitentes (M-28/M-31 E2E y `runner.infra`). |
| Contratos Python | `python qa/tools/test_validate_contracts.py` | **59/59 OK** |
| Integracion Python | `npm run test:integration` | **10/10 OK** |
| Bundle `automation` | `python qa/tools/validate_contracts.py --bundle automation/` | **VALID** (0 errores, 7 warnings de deteccion) |
| Bundle `qa` | `python qa/tools/validate_contracts.py --bundle qa/` | **VALID** |
| Typecheck | `npm run typecheck` | OK |
| Build API | `npm run build:api` | OK |
| Health check | `npm run health:check` | OK (45 schemas) |

## 14. Deuda y limitaciones

- **Concurrencia paralela - causa raiz corregida:** el runner de M-03 usaba `testDir = repoRoot`; Playwright recorria `.artifacts` y otros directorios runtime mientras tests concurrentes los creaban/borraban, produciendo `ENOENT` o specs no asociados (M-28/M-31 E2E y `runner.infra`). Ahora el runner acota el descubrimiento al ancestro comun de los specs de la corrida (`QAA_TEST_DIR`) y el mapeo resuelve el `file` del reporte contra ese `testDir`. Tambien se agregaron reservas de puertos entre workers (`port-lock.ts`). No se redujeron workers ni se desactivaron pruebas. Resultado posterior: **367/367 PASS en dos corridas paralelas consecutivas** y **367/367 PASS serial**.
- Sin OIDC/SSO ni usuarios reales: autenticacion local por API key claramente identificada.
- Sin Dashboard/Workspace (M-32+).
- Sin publicacion externa real (PR comment/commit status/artefacto remoto); solo aprobaciones.
- Integraciones M-25 siguen sujetas a credenciales/conectividad reales.
- CI remoto: **NOT VERIFIED**.

## 15. Como ejecutar

```bash
npm run typecheck
npm run build:api
node automation/.dist/api/cli.js --hash-token <token>
node automation/.dist/api/cli.js --config automation/api/api.config.json
```

No usar tokens reales en archivos versionados. `automation/.api/` es runtime y esta ignorado.
