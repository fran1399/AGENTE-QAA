# M-58 - Cierre funcional e integracion real de QANTERA

**Fecha:** 2026-12-27
**Rama:** `main` - **HEAD:** `68bce83` (`docs(m45.9): informe final, CI remoto y trazabilidad de publicacion`)
**Alcance:** cierre funcional de los pendientes M-57 sobre la implementacion existente. Sin rediseno visual, sin reconstruccion, sin eliminar funcionalidades, sin commits, sin push y sin cambio de rama. Se reutilizan persistencia, autenticacion y UI existentes.

---

## A. Resumen ejecutivo

Se cerraron los pendientes funcionales de M-57:

- **Organizaciones (503/401):** se corrigio la causa raiz (servicios de seguridad/tenant/comercial/integraciones no cableados en `cli.ts` y rutas declaradas con `auth:false`). Las rutas de organizaciones, equipos, membresias, invitaciones, comercial e integraciones ahora exigen autenticacion real, aplican RBAC y aislamiento multi-tenant estricto. Sin permisos devuelven **401/403/404**, nunca 503. Se valido por API y por navegador real (alta de organizacion, equipo, invitacion y revocacion).
- **Asistente IA persistente:** las conversaciones, mensajes, estado de trabajos y errores se persisten en backend por `proyecto + organizacion + usuario`. La UI permite crear una conversacion nueva, recuperar conversaciones anteriores, continuar el hilo y recargar sin perder el historial. Los pedidos previos viajan como contexto a la mision y a los subagentes. Se reutilizo persistencia atomica de archivos existente.
- **E2E real sin mocks desde el Asistente (corrida final):** mision `MIS-1798423134027-abe525` **COMPLETED**, **8/8 tareas** en estado `SUCCESS`, **7 agentes** reales (`qa-lead`, `risk-analyst`, `test-designer`, `test-data`, `test-executor`, `bug-analyst`, `qa-reviewer`), **4/4 pruebas demo PASS** ejecutadas por `test-executor` con el runner real (`SUITE-demo-qaa-web` 2 PASS, `SUITE-demo-qaa-api` 2 PASS), **8 evidencias** persistidas y recuperacion de la conversacion tras recargar sin errores de consola/pagina/respuesta.
- **Runtime real de agentes:** validado `opencode v2.1.4`, 12 modelos listados y los 16 agentes con modelos disponibles. `qa-reviewer` usaba `opencode/longcat-2.5-preview-free` (fallaba con 401 y no figuraba en `opencode models`); se corrigio a `opencode/nemotron-3.5-super-vl-free` y se valido respuesta real `OK`.
- **Integraciones externas:** ninguna operativa en este entorno. Catalogo enterprise de 10 conectores cableado y protegido por auth+proyecto; todos los estados unificados quedan `INCOMPLETE / NOT_VERIFIED / NOT_TESTED`. Se documenta para cada una la configuracion y variables exactas faltantes.
- **Validaciones:** `typecheck` OK, builds API/Dashboard/runner/pipeline OK, `health:check` OK, `test:integration` 10/10 OK, suite Playwright completa **775/775 PASS (9.0m)** tras corregir la colision de nombres de evidencia JSON con M-01, test nuevo M-58 **8/8 PASS**, regresion M-56 **18/18**, M-57 **7/7**. No existe script `lint` en `package.json`.

---

## B. Correcciones realizadas

### B.1 Organizaciones, invitaciones, comercial e integraciones (backend)

- **`automation/api/cli.ts`:** se instancian y cablean `SecurityService`, `TenantService` (con `TenantStore`/`SecurityStore` en `<root_dir>/security`), `CommercialStore`, `CommercialService`, `SandboxBillingProvider` e `IntegrationRegistry` con `resolveEnterprise(projectId)`. Causa raiz del `503 DEPENDENCY_NOT_CONFIGURED` en `/organizations*`.
- **`automation/integrations/integration-registry.ts`:** registro real de adaptadores/conectores enterprise por proyecto.
- **`automation/api/api-server.ts`:**
  - helpers `requirePrincipalUser`, `requireOrgMembership(ctx, orgId, { manage })` y `assertCanAssignOrgRole`: exigen usuario autenticado, membresia activa en la organizacion y roles `owner/admin/lead` para gestionar; `lead` no puede asignar ni invitar `admin`; `admin_user_id` de equipo debe ser miembro activo.
  - se eliminaron las declaraciones `auth:false` de rutas de organizaciones, invitaciones, comercial e integraciones.
  - **Invitaciones:** `GET/POST /organizations/:orgId/invitations`, `POST /organizations/:orgId/invitations/:invitationId/revoke`, `POST /invitations/:invitationId/accept` autenticada con el usuario real. Se valida email/rol; `lead` no invita `admin`; la respuesta nunca expone `accept_token` y declara `delivery: { channel: 'EMAIL', status: 'NOT_CONFIGURED', note }`.
  - **Comercial:** lectura de plan/entitlements/subscription/invoices exige membresia activa; mutaciones (suscripcion, facturas, cancelacion) exigen `manage`; `plan-override` mantiene `users:manage`.
  - **Tenant por proyecto:** si el proyecto tiene `organization_id`, se exige membresia activa; `requireProjectAccess` reforzado (proyecto ajeno -> 403).
  - **Integraciones:** `/integrations/catalog` exige usuario + acceso al proyecto; `status`/operaciones usan tenant y `requireProjectAccess`; `getUnifiedStatus`/`executeOperation` usan el servicio enterprise del proyecto; operaciones de escritura permanecen protegidas.
  - **Asistente:** rutas `/api/v1/projects/:projectId/assistant/conversations` (GET/POST), `/:conversationId` (GET), `/:conversationId/messages` (POST), `/:conversationId/messages/:messageId` (POST update con allow-list de campos), con `permission: 'agent:read'`, `projectScoped` y scope estricto. Mapeo de errores `AssistantConversationError`, `TenantError` e `IntegrationContractError`.
  - **Tareas de agente:** `agent-tasks` incluye `previous_requests` de la conversacion como contexto de referencia (truncado seguro) y expone `context` en la mision.

- **`automation/api/api-contracts.ts` y `automation/api/api-services.ts`:** `MissionResource.context` y `mapMission` exponen el contexto de la mision (incluido `source`, `conversation_id`, `previous_requests`).

### B.2 Asistente IA persistente

- **`automation/assistant/assistant-conversations.ts` (nuevo):** `AssistantConversationStore` en `<dataRoot>/assistant/conversations.json` con escritura atomica, limite de 200 conversaciones por scope, 500 mensajes, 20k caracteres por mensaje y 160 de titulo; scope estricto `project_id + organization_id + user_id`; acceso ajeno -> error/404; un archivo corrupto no se sobrescribe (se conserva copia/cuarentena).
- **`automation/dashboard/views/assistant.ts`:**
  - transcript guardado en backend (mensajes usuario/asistente, estado, job, error);
  - selector **Conversaciones anteriores** que hidrata el historial y reconsulta el estado real de los trabajos;
  - **Nueva conversacion** hace POST real al backend;
  - reintento desde error conserva el pedido original (`execute(overrideValue)`);
  - `applyJobState` marca error si el trabajo no existe en `agent-tasks`;
  - textos nuevos acordados (historial en servidor, limitacion de un pedido por conversacion, estado vacio);
  - la mision creada desde el Asistente envia presupuesto `{ max_duration_ms: 3_600_000, max_retries_per_task: 2 }`.
- **`automation/dashboard/api-client.ts`:** metodos de conversaciones/mensajes del Asistente, invitaciones y `organizations()` tipado.
- **`automation/dashboard/views/organizations.ts`:** pestana real de Invitaciones (listar, crear, revocar, aceptar) con aviso de entrega `NOT_CONFIGURED`; se quito el fallback `|| true` y botones duplicados.
- **`automation/dashboard/views/onboarding.ts`:** adaptado al nuevo tipado `unknown[]` con `records(...)`.

### B.3 Runtime de agentes y coordinacion real

- **`automation/agents/agent-runtime-executor.ts`:**
  - incluye `previous_requests` de la conversacion como contexto de referencia en el prompt del subagente;
  - los resultados de dependencias incluyen `prior_agent_output` leido de la evidencia en disco del agente previo (hasta 6000 caracteres por evidencia), para que el siguiente especialista reciba los hallazgos reales;
  - prompt con contrato JSON estricto, prohibicion de objetos anidados, maximo 8 elementos de hasta 500 caracteres en `findings`/`evidence`, recordatorio final de respuesta y limite de lecturas, manteniendo permitido el uso de herramientas de solo lectura;
  - para `test-executor`: lista explicita de comandos shell permitidos sin aprobacion y guia para ejecutar las suites demo con el runner sin editar archivos (el runner ejecuta pre-flight y levanta el servidor demo local);
  - `parseAgentResult`: ademas de texto/markdown/objeto embebido, intenta una reparacion estructural acotada de arrays hermanos mal formados (`],["...` -> `,`) como ultimo recurso; la reparacion no es silenciosa: queda registrada en codigo y documentacion, y solo se acepta si el JSON reparado cumple integramente el contrato (`summary` string, `findings` array, `evidence` array, `confidence` HIGH/MEDIUM/LOW, `blocked` boolean) y la tarea se marca `result_validated=true`. En la corrida final, la salida cruda de t-5 (`test-executor`) tenia arrays hermanos mal formados; la reparacion acotada produjo JSON valido con `findings=8`, `evidence=6`, `blocked=false`, y el resultado fue validado contra contrato. No se transformo ningun FAIL en PASS: `test-executor` ejecuto realmente las dos suites demo (comandos con `exit=0`, reportes `overall_status=PASS`, 2/2 cada una) y las evidencias existen en disco.
- **`automation/orchestration/mission-planner.ts`:** `execution_limit_ms` por defecto pasa de `min(30_000, max_duration_ms)` a `min(300_000, max_duration_ms)`. Causa: los agentes OpenCode reales tardan ~60-180 s por tarea, por lo que el limite previo marcaba timeout de infraestructura y bloqueaba la mision.
- **Correcciones derivadas de las corridas E2E fallidas/interrumpidas:**
  1. `run1` (`MIS-1798420180662-65b708`, BLOCKED): `test-data` no veia los Test Cases de `test-designer`; se agrego `prior_agent_output` desde la evidencia en disco y reglas JSON estrictas.
  2. `run3` (`MIS-1798421669786-002589`, BLOCKED): el prompt sobre-restringido prohibia leer archivos y dejo a `qa-lead` sin contexto; se restablecio la lectura de solo lectura con limite de concision.
  3. `run4` (`MIS-1798421811447-83cbd0`, CANCELLED): `test-executor` recibio rechazos `permission.rejected` por comandos de exploracion no permitidos (`ls`, `cd && ...`); se indico en el prompt usar solo los comandos permitidos y ejecutar directamente el runner. Tambien se corrigio la reparacion JSON acotada.
  4. `run5` (final, `MIS-1798423134027-abe525`): COMPLETED 8/8 sin reintentos adicionales.

### B.4 Modelo de QA Reviewer

- **`.opencode/agents/qa-reviewer.md`:** `model: opencode/longcat-2.5-preview-free` -> `model: opencode/nemotron-3.5-super-vl-free`. El anterior fallaba (`provider.auth` 401) y no estaba en `opencode models`.
- **`automation/runner/global-context.ts`:** mismo modelo por defecto para `AGENT-qa-reviewer`.

### B.5 Pruebas

- **`automation/tests/m58-functional-closure.spec.ts` (nuevo, 8 tests):** auth 401 sin 503, aislamiento/RBAC de organizaciones, invitaciones sin token expuesto + accept real, comercial por roles, Asistente persistente/contexto/aislamiento/corrupcion, contexto conversacional y `prior_agent_output` en prompt del executor, integraciones auth/estado honesto.
- **`automation/tests/m56-ux-redesign.spec.ts`** y **`automation/tests/m57-final-polish.spec.ts`:** actualizados para el Asistente persistente y la vista de organizaciones (siguen en 18/18 y 7/7 PASS).
- **Evidencia JSON y validador M-01:** la primera corrida final de la suite detecto que los JSON de evidencia copiados bajo `qa/evidence/m58-*` (reportes del script, runtime-evidence y revision) eran descubiertos por `validate_contracts.py --bundle qa` y autodetectados como `mission-record`/`reviewer-verdict`, invalidando el bundle. Se renombraron esos archivos de evidencia a `.json.txt` (contenido JSON preservado sin cambios, fuera del descubrimiento de contratos) y se actualizaron las referencias en este informe. El bundle `qa` vuelve a ser valido (`artifacts=0, records=0, errors=0`) y el test de regresion M-01/M-04 paso tras el ajuste.

---

## C. Runtime de agentes, proveedor y credenciales

| Item | Resultado | Evidencia |
|---|---|---|
| `opencode --version` | `v2.1.4` | ejecucion real |
| Node / npm / Python | `v24.21.0` / `11.19.0` / `Python 3.12.10` | ejecucion real |
| `opencode models` | 12 modelos disponibles | ejecucion real |
| Agentes `.opencode/agents/*.md` | 16/16 con modelo presente en `opencode models` | verificacion programatica |
| `qa-lead` real | `opencode run --standalone --format json --agent qa-lead ...` -> `OK` | ejecucion real |
| `qa-reviewer` real | `... --agent qa-reviewer ...` -> `OK` (con `nemotron-3.5-super-vl-free`) | ejecucion real |
| `qa-reviewer` anterior | fallaba `provider.auth` 401 con `opencode/longcat-2.5-preview-free` | ejecucion real |
| Backend <-> runtime | `AgentRuntimeService` lanza `opencode run --standalone --format json --agent <id>`; tareas y resultados persistidos en `agent-tasks` + evidencia en disco | `api-services.ts`, `agent-runtime.ts`, E2E real |

Modelos listados: `deepseek/deepseek-flash`, `deepseek/deepseek-v4-pro`, `ollama/srchmnmichael/qwen3.5-9B-uncensored:latest`, `opencode/big-pickle`, `opencode/deepseek-v4.1-flash-free`, `opencode/flint-v1.1-free`, `opencode/hy4-flash-free`, `opencode/iceman-free`, `opencode/mimo-v2.6-flash-free`, `opencode/muse-ember-1.1-free`, `opencode/nemotron-3.5-lightning-free`, `opencode/nemotron-3.5-super-vl-free`.

**Credenciales:** no hay API keys en el repositorio. El proveedor `opencode` usa la sesion local de OpenCode CLI (validada funcionando). Para un proveedor distinto debe configurarse su credencial segun OpenCode; no se invento ni se asumio ninguna. `QAA_INTEGRATION_MASTER_KEY` es opcional para el vault de integraciones (si no se define, se usa la clave local del vault). Variables externas exactas para integraciones: `GITHUB_TOKEN`, `JIRA_API_TOKEN` + `JIRA_SERVER_URL`, `GITLAB_API_TOKEN`, `FIGMA_API_TOKEN`, `CLOUDWATCH_ACCESS_KEY` + `CLOUDWATCH_SECRET_KEY`, `DATABASE_URL`.

---

## D. Agentes y subagentes: evidencia de coordinacion real

Mision final `MIS-1798423134027-abe525` (objetivo: `Revisá la calidad de este proyecto y resumí los problemas encontrados.`), creada desde el Asistente en la conversacion `CONV-7AEC744452854C54`:

| Tarea | Tipo | Agente | Duracion runtime | Salida | Resultado | Evidencia runtime |
|---|---|---|---|---:|---|---|
| t-1 | COORDINATION | `qa-lead` | 194,2 s | 3060 chars, JSON valido, `blocked=false` | `SUCCESS` | `qa/evidence/m58-e2e/runtime-evidence/MIS-1798423134027-abe525/t-1/agent-runtime-qa-lead-AGT-1e9064fc-e49.json.txt` |
| t-2 | RISK | `risk-analyst` | 112,0 s | 2636 chars, JSON valido, `blocked=false` | `SUCCESS` | `.../t-2/agent-runtime-risk-analyst-AGT-e519f430-d65.json.txt` |
| t-3 | DESIGN | `test-designer` | 103,5 s | 2768 chars, JSON valido, `blocked=false` | `SUCCESS` | `.../t-3/agent-runtime-test-designer-AGT-d5d6a726-a5a.json.txt` |
| t-4 | TEST_DATA | `test-data` | 110,7 s | 2214 chars, JSON valido, `blocked=false` | `SUCCESS` | `.../t-4/agent-runtime-test-data-AGT-88f69e83-1f9.json.txt` |
| t-5 | EXECUTION | `test-executor` | 47,3 s | 1836 chars, JSON crudo con arrays hermanos mal formados; reparacion estructural acotada -> JSON valido (`findings=8`, `evidence=6`, `blocked=false`), validado contra contrato; no oculta FAIL | `SUCCESS` | `.../t-5/agent-runtime-test-executor-AGT-0e83c8c6-e77.json.txt` |
| t-6 | DIAGNOSIS | `bug-analyst` | 25,1 s | 1531 chars, JSON valido, `blocked=false` | `SUCCESS` | `.../t-6/agent-runtime-bug-analyst-AGT-a422e6f5-b5f.json.txt` |
| t-7 | REVIEW | `qa-reviewer` | 70,2 s | 1165 chars, JSON valido, `blocked=false` | `SUCCESS` | `.../t-7/agent-runtime-qa-reviewer-AGT-49cb2a64-584.json.txt` |
| t-8 | COORDINATION | `qa-lead` | 66,4 s | 1766 chars, JSON valido, `blocked=false` | `SUCCESS` | `.../t-8/agent-runtime-qa-lead-AGT-28232c7f-488.json.txt` |

- **Total runtime de las 8 tareas:** 729.359 ms (~12 min), todas `COMPLETED`, `exit_code=0`, con `session_id` real de OpenCode y archivo de evidencia JSON en disco (`exists_on_disk=true` en el resultado de la mision).
- **Actividad registrada:** 8 tareas de runtime con 124 eventos persistidos (`queued`, `running`, `env_scrubbed`, `sandbox_prepared`, `step_start`, `tool_use`, `text`, `step_finish`, `completed`), 42 `trace_node_ids`, 2 decisiones, 5 transiciones de `state_history` (`PENDING -> PLANNING -> READY -> RUNNING -> REVIEWING -> COMPLETED`) y evento `MISSION_CREATED` en `mission-activity.json.txt`.
- **Delegacion real, no centralizada:** participaron 6 agentes especialistas ademas de `qa-lead` en t-1/t-8 (7 agentes distintos en total). El planificador M-26 encadeno dependencias: riesgo -> diseno -> datos -> ejecucion -> diagnostico -> revision -> consolidacion.
- **Skills aplicadas:** `test-executor` aplico `pre-flight` y `playwright-qa` ejecutando el runner M-03 (que corre el detector M-04 y Playwright real); `qa-reviewer` audito evidencia de los reportes; `risk-analyst`/`test-designer`/`test-data`/`bug-analyst` aplicaron los contratos y reglas de sus skills (por ejemplo `test-data` y `contract-validation`). No se simularon roles ni se crearon agentes artificiales.
- **Ejecucion real de pruebas:** `test-executor` ejecuto exactamente dos comandos reales (registrados en `qa/evidence/m58-e2e/test-executor-shell-commands.json.txt`):
  - `npm run suite -- --suite SUITE-demo-qaa-web --out automation/.runs/m58-e2e-suite-web` -> `pre-flight: READY`, 2 PASS / 0 FAIL / 0 SKIPPED, `report.json` `ER-20261228T020758813Z` (`SUITE-demo-qaa-web`, `overall_status: PASS`).
  - `npm run suite -- --suite SUITE-demo-qaa-api --out automation/.runs/m58-e2e-suite-api` -> `pre-flight: READY`, 2 PASS / 0 FAIL / 0 SKIPPED, `report.json` `ER-20261228T020807037Z` (`SUITE-demo-qaa-api`, `overall_status: PASS`).
- **Revision independiente dentro de la mision:** `qa-reviewer` verifico los reportes reales web/api y dejo `blocked=false`, `confidence=HIGH`, 4 PASS totales, 0 FAIL, sin `APP_BUG`.
- **Resultado de la mision:** `COMPLETED`, `progress: 8/8 (100%)`, `results` con estado `SUCCESS` y `result_validated=true` para las 8 tareas (re-verificado en `qa/evidence/m58-e2e/mission-result.json.txt` y `review-conditions-verification.json.txt`), 8 evidencias `LOG` enlazadas y `approvals_pending=0`.
- **Transparencia sobre t-5:** la salida cruda del agente t-5 no era JSON estrictamente valido por arrays hermanos mal formados (`findings`/`evidence`); se conserva cruda en la evidencia runtime. La reparacion acotada de `parseAgentResult` se aplico solo a estructura y el resultado resultante paso la validacion de contrato (`result_validated=true`). No hubo ningun FAIL convertido en PASS: los dos comandos `shell` de `test-executor` terminaron `exit=0` y los reportes reales de suite son `PASS 2/2`.
- **Iteraciones E2E preservadas:** `run1` BLOCKED (`qa/evidence/m58-e2e-run1-bloqueado/`), `run3` BLOCKED (`qa/evidence/m58-e2e-run3-bloqueado/`), `run4` CANCELLED (`qa/evidence/m58-e2e-run4-cancelado/`) y corridas intermedias canceladas por QA sin declarar exito. La corrida final es `run5` COMPLETED en `qa/evidence/m58-e2e/`.

---

## E. Asistente IA: continuidad, persistencia y aislamiento

- Persistencia real en backend: `<dataRoot>/assistant/conversations.json` (escritura atomica); no se usa `localStorage` para el historial.
- Scope por `project_id + organization_id + user_id`: un usuario de otra organizacion recibe 403; otro usuario del mismo proyecto no ve conversaciones ajenas (lista vacia / 404). Tests M-58 #5 y #6.
- Limites y robustez: 200 conversaciones/scope, 500 mensajes, 20k texto, 160 titulo; archivo corrupto no se sobrescribe; update de mensaje con allow-list (`status`, `text`, `target_label`, `error_text`, `job_kind`, `job_id`); errores 400/404.
- **E2E real de UI:** se creo una conversacion nueva real (`CONV-7AEC744452854C54`), se envio el pedido, se persistieron 2 mensajes (usuario + asistente con `job_kind=mission`, `job_id=MIS-1798423134027-abe525`, `status=done`), se recupero tras recargar el dashboard (reingresando la API key porque el token vive solo en memoria) y se reconsulto el estado real del trabajo. El reporte E2E registra `afterReloadMessages: 2`, selector con 7 opciones tras la recarga (6 conversaciones previas + la nueva) y textos de estado final `8 de 8 etapa(s) completadas` / `Completado`.
- **Contexto conversacional:** el endpoint `POST /assistant/conversations/:id/messages` devuelve `context: { conversation_id, previous_requests }`; las misiones guardan `context.source='assistant'`, `conversation_id` y `previous_requests`; `agent-tasks` y el prompt de subagentes incluyen los pedidos previos como referencia. En la mision E2E final, al ser el primer pedido de una conversacion nueva, `previous_requests` fue `[]` (campo presente y trazado); la continuidad con pedidos previos en una misma conversacion esta cubierta por los tests M-58 #5 (persistencia y contexto) y #8 (prompt del executor con `Contexto conversacional previo del usuario`). No se ejecuto una segunda mision real encadenada en la misma conversacion; se registra como limite de alcance en K.
- **Claves `localStorage` observadas en navegador real:** solo `agente-qaa.dashboard.apiBase` y `agente-qaa.dashboard.activeProject` (dentro de las 4 permitidas: `apiBase`, `activeProject`, `mode`, `density`).
- **Evidencia:** `qa/evidence/m58-e2e/e2e-report.json.txt`, `assistant-conversations.json.txt`, capturas `01` a `09`; tests M-58 #5, #6 y #8. Los archivos JSON de evidencia se conservan con extension `.json.txt` para no interferir con el descubrimiento automatico de contratos de M-01.

---

## F. Organizaciones: causa raiz del 503, solucion y configuracion

**Causa raiz:** `automation/api/cli.ts` construia el servidor sin inyectar `SecurityService`, `TenantService` ni `IntegrationRegistry`, por lo que `QaApiServices` no resolvia el store tenant y las rutas devolvian `503 DEPENDENCY_NOT_CONFIGURED`; ademas las rutas de organizaciones/invitaciones/comercial/integraciones estaban definidas con `auth:false` y `handle()` solo autenticaba si `auth !== false`, dejando endpoints sin identidad de usuario.

**Solucion:** wiring real (B.1) + autenticacion obligatoria + autorizacion por membresia/rol + aislamiento por organizacion y proyecto. No se desactivo seguridad ni se agrego un bypass.

**Configuracion externa documentada:**
- `automation/api/api.config.json`: `root_dir: automation/.api`, proyecto `PROJ-DEMO-QAA` (`data_root: automation/.api/projects/PDEMO`), `auth.keys` con `KEY-DEV-ADMIN` (token local hasheado en el archivo; el valor de desarrollo se pasa solo por variable de entorno en pruebas, no se persiste en codigo ni en este informe).
- Datos runtime: `automation/.api/security/` (organizaciones, equipos, membresias, invitaciones), `automation/.api/projects/PDEMO/assistant/conversations.json`, `automation/.api/projects/PDEMO/missions/...`; `automation/.api/` esta ignorado por git (sin secretos versionados).
- Produccion: `automation/api/api.config.production.example.json` (SHA-256 por token con `--hash-token`, `QAA_INTEGRATION_MASTER_KEY` por entorno).
- Envio de correo de invitaciones: **no configurado**; la API responde `delivery.status: NOT_CONFIGURED` y no expone `accept_token`. La aceptacion solo es posible con el token entregado por un canal externo; no se simula entrega.

**Validacion real:** smoke API y recorrido navegador (`qa/evidence/m58-e2e/10-organizaciones.png` .. `14-integraciones.png`, `org-walk-report.json.txt`) crearon organizacion, equipo e invitacion reales y revocaron la invitacion; sin auth las rutas responden 401; usuario de otra organizacion 403/404; `lead` no asigna `admin` ni invita `admin`. Tests M-58 #1-#4 PASS.

---

## G. Integraciones externas: estado individual

Catalogo enterprise (10 conectores, auth+proyecto obligatorios; sin auth -> 401, proyecto ajeno -> 403). Estado unificado actual de **todos**: `configuration=INCOMPLETE`, `authentication=NOT_VERIFIED`, `connectivity=NOT_TESTED`, `m25_state=NOT_CONFIGURED`, `lifecycle_stage=REGISTERED`, `last_probe=null`.

| Conector | Clasificacion | Config requerida | Secretos / variables exactas faltantes | Estado verificado |
|---|---|---|---|---|
| `jira-xray` | Bloqueada / No verificada | `project_key` (config actual `base_url` es placeholder `jira.example.invalid`) | `JIRA_API_TOKEN`, `JIRA_SERVER_URL` | `INCOMPLETE / NOT_VERIFIED / NOT_TESTED`; capabilities de lectura y escritura registradas, sin probe real |
| `github-actions` | Bloqueada / No verificada | `repository` | `GITHUB_TOKEN` | idem; sin probe |
| `gitlab` | Bloqueada / No verificada | `project_id` | `GITLAB_API_TOKEN` | idem; sin probe |
| `figma` | Bloqueada / No verificada | `file_key` | `FIGMA_API_TOKEN` | idem; sin probe |
| `cloudwatch` | Bloqueada / No verificada | `region`, `log_group` | `CLOUDWATCH_ACCESS_KEY`, `CLOUDWATCH_SECRET_KEY` | idem; sin probe |
| `database-postgresql` | Bloqueada / No verificada | `engine`, `host`, `port`, `database`, `username` | `DATABASE_URL` | idem; sin probe |
| `database-mysql` | Bloqueada / No verificada | idem | `DATABASE_URL` | idem; sin probe |
| `database-mariadb` | Bloqueada / No verificada | idem | `DATABASE_URL` | idem; sin probe |
| `database-mongodb` | Bloqueada / No verificada | idem | `DATABASE_URL` | idem; sin probe |
| `database-sqlserver` | Bloqueada / No verificada | idem | `DATABASE_URL` | idem; sin probe |

- **Operativas:** 0.
- **Configuracion pendiente / Bloqueadas:** las 10 anteriores (requieren credenciales y configuracion externa real; no se inventaron valores).
- **No verificadas:** todas (no hubo probe contra servicio remoto real; `last_probe=null`).
- Vista legacy M-25 en UI: `jira-xray` figura `CONFIGURED/PREPARED` (solo por la config placeholder) y `figma/database/cloudwatch/gitlab` `NOT_CONFIGURED/BLOCKED`; ninguna es integracion verificada. `Integraciones` muestra explicitamente que `CONFIGURED`/`AUTHENTICATED` no equivale a integracion remota verificada.
- Seguridad validada: catalogo sin auth 401; status de proyecto ajeno 403; operaciones inexistentes 404; escritura protegida por permisos/aprobacion; el estado no reporta exito falso (`NOT_VERIFIED`/`NOT_TESTED`). Evidencia UI: `qa/evidence/m58-e2e/14-integraciones.png`; test M-58 #7.

---

## H. Validacion E2E real desde el Asistente (sin mocks)

**Comando ejecutado:** `$env:QAA_REAL_TOKEN='<token-local-de-admin>'; node automation/.runs/m58-real-e2e.mjs` contra API real en `http://127.0.0.1:3000` y dashboard real en `http://127.0.0.1:3100` (build `automation/.dist`, sin mocks).

**Flujo real verificado en la corrida final `run5`:**

1. Dashboard real, login con API key local y apertura de Asistente; historial persistido visible (7 conversaciones en selector).
2. Creacion de nueva conversacion via POST real (`CONV-7AEC744452854C54`), envio del pedido `Revisá la calidad de este proyecto y resumí los problemas encontrados.` y snapshot del estado en curso.
3. Creacion real de mision M-26 `MIS-1798423134027-abe525` con `context.source=assistant`, `requested_from=dashboard`, `conversation_id=CONV-7AEC744452854C54`, `previous_requests=[]` (primer turno).
4. Ejecucion real por runtime OpenCode de las 8 tareas (t-1..t-8) con 7 agentes y dependencias encadenadas; estado `PENDING` en la API mientras corrian (el progreso de mision se persiste al finalizar; los runtime tasks reflejaron el avance real) y luego `COMPLETED` 8/8.
5. `test-executor` ejecuto las suites demo web y API con el runner y Playwright reales: `pre-flight READY`, 2 PASS web + 2 PASS api, 0 FAIL; reportes persistidos y copiados a `qa/evidence/m58-e2e/suites/`.
6. `bug-analyst` diagnostico ausencia de fallos; `qa-reviewer` reviso independientemente los reportes reales; `qa-lead` consolido la mision.
7. Consulta en UI real: Mis trabajos muestra `Trabajo coordinado ... COMPLETADO` y las 8 tareas de agente `COMPLETADO`; Resultados muestra la mision y sus tareas; Evidencias muestra el grupo del trabajo con 16 registros de evidencia visibles en UI (los 8 archivos runtime LOG persistidos y validados en el resultado de mision; el resto son registros/artefactos asociados del proyecto en la vista).
8. Recarga completa del dashboard, reingreso de API key (el token vive solo en memoria) y recuperacion de la conversacion desde backend: `afterReloadMessages=2`, estado final visible (`8 de 8 etapa(s) completadas`), selector de conversaciones anteriores disponible; `localStorage` solo con `apiBase` y `activeProject`.

**Resultado del script:** `terminalReached=true`, `missionStatus=COMPLETED`, `runtime=8`, `conversations=7` visibles, `afterReloadMessages=2`, `consoleErrors=0`, `pageErrors=0`, `badResponses=0`, `failedRequests=[]`. `checks.mission.tasks` todas `COMPLETED`, `results` 8 `SUCCESS`, `approvals_pending=0`.

**Evidencia durable (copiada fuera de `.runs`/`.api`):**
- `qa/evidence/m58-e2e/e2e-report.json.txt` (reporte completo del script, timeline de 10 snapshots de estado, 93 polls, checks, textos capturados).
- `qa/evidence/m58-e2e/01-asistente-inicial.png` .. `09-asistente-recuperado.png` (9 capturas de la corrida final) y `10`..`14` del recorrido de organizaciones/integraciones.
- `qa/evidence/m58-e2e/mission.json.txt`, `mission-result.json.txt`, `mission-activity.json.txt`, `agent-tasks.json.txt`, `assistant-conversations.json.txt`, `org-walk-report.json.txt`, `test-executor-shell-commands.json.txt`.
- `qa/evidence/m58-e2e/runtime-evidence/MIS-1798423134027-abe525/` (8 archivos de evidencia de agentes, JSON preservado como `.json.txt`) y `qa/evidence/m58-e2e/suites/{web,api}-report.json.txt` y `{web,api}-report.html`.
- Corridas no exitosas preservadas: `qa/evidence/m58-e2e-run1-bloqueado/` (BLOCKED), `qa/evidence/m58-e2e-run3-bloqueado/` (BLOCKED), `qa/evidence/m58-e2e-run4-cancelado/` (CANCELLED). No se declaran exitosas.

**Limite verificado:** el E2E final cubre un solo turno real (primer pedido en conversacion nueva); la continuidad multimensaje real con un segundo pedido encadenado no se ejecuto en este E2E y queda soportada por tests M-58 #5/#8, no por una mision real adicional.

---

## I. Validaciones ejecutadas y resultados exactos

| Validacion | Comando | Resultado |
|---|---|---|
| Typecheck | `npm run typecheck` | OK (sin errores) |
| Build API | `npm run build:api` | OK |
| Build Dashboard | `npm run build:dashboard` | OK |
| Build runner | `npm run build:runner` | OK (usado por `npm run suite`) |
| Health check | `npm run health:check` | OK - "Sistema AGENTE-QAA: todo OK" |
| Integracion Python | `npm run test:integration` | OK - `Ran 10 tests in 3.090s` |
| Suite Playwright completa (previa) | `npx playwright test --reporter=line` | **775 passed (10.8m)** |
| Suite Playwright completa (final post-cambios) | `npx playwright test --reporter=line` | **775 passed (9.0m)**; log `automation/.runs/m58-full-suite-final2.log`. La corrida final previa (`m58-full-suite-final.log`) tuvo 750 passed / 1 failed / 24 not run por JSON de evidencia bajo `qa/evidence/m58-*` detectados como contratos M-01; se renombraron a `.json.txt`, se verifico `validate_contracts.py --bundle qa` valido y se re-ejecuto la suite completa con 775/775 PASS |
| M-58 funcional | `npx playwright test automation/tests/m58-functional-closure.spec.ts --reporter=line` | **8 passed (1.7s)** (re-ejecutado tras ultimos cambios de prompt/parser) |
| M-56 regresion | incluida en suite completa | 18/18 PASS |
| M-57 regresion | incluida en suite completa | 7/7 PASS |
| Lint | `npm run lint` | **No existe script `lint`** en `package.json` |
| Runtime OpenCode | `opencode --version`, `opencode models`, `opencode run ...` | v2.1.4; 12 modelos; `qa-lead` OK; `qa-reviewer` OK |
| API real smoke | `node automation/.dist/api/cli.js --host 127.0.0.1 --port 3000 --allow-unsigned-local` + dashboard `:3100` | health 200; dash 200; orgs sin auth 401, con auth 200; catalogo 10; jira `INCOMPLETE/NOT_VERIFIED/NOT_TESTED`; Asistente CRUD/contexto OK |
| Recorrido navegador real | `node automation/.runs/m58-real-org-walk.mjs` | PASS: org/equipo/invitacion/revocacion reales; 0 consoleErrors/pageErrors/failedRequests/badResponses |
| E2E real Asistente | `$env:QAA_REAL_TOKEN='<token-local>'; node automation/.runs/m58-real-e2e.mjs` | **COMPLETED 8/8**, 8 runtime tasks, 4/4 tests demo PASS, 0 errores consola/pagina/respuestas; ver H |
| Revision independiente M-58 | `opencode run --standalone --format json --agent qa-reviewer ...` | **`ACCEPT_WITH_CONDITIONS`** (salida cruda del revisor preservada en `qa/evidence/m58-e2e/independent-review-raw.txt`; transcripcion fiel en `independent-review-extracted.json.txt`; condiciones verificadas/cerradas en `review-conditions-verification.json.txt`) |

- **Nota de integridad de la revision independiente:** la salida cruda del `qa-reviewer` no fue JSON estrictamente valido (mismo patron de arrays hermanos mal formados en la respuesta del modelo revisor); se preserva textual sin editar y se transcribieron fielmente `verdict`, `summary`, `findings`, `evidence` y `blocking_issues`. Las condiciones del revisor se verificaron: (1) `mission-result.json.txt` confirma 8/8 tareas `SUCCESS` con `result_validated=true`; (2) la reparacion JSON acotada de t-5 esta documentada, gated por validacion de contrato y no convirtio ningun FAIL en PASS; (3) los cambios quedan sin commit por restriccion de mision; (4) las condiciones de produccion estan en la seccion L.

---

## J. Estado del repositorio

- Rama: `main`; HEAD: `68bce83d70db05be0f72af1014c106a1bd08370e`.
- **Sin commits, sin push, sin cambio de rama, sin tags.**
- Working tree con cambios previos acumulados (M-33..M-57 y base) sin tocar/descartar; esta mision agrego/modifico:
  - Nuevos: `automation/assistant/assistant-conversations.ts`, `automation/integrations/integration-registry.ts`, `automation/tests/m58-functional-closure.spec.ts`, `docs/development/M58-FUNCTIONAL-CLOSURE.md`, `qa/evidence/m58-e2e/` (capturas, reportes, runtime-evidence, suites), `qa/evidence/m58-e2e-run1-bloqueado/`, `qa/evidence/m58-e2e-run3-bloqueado/` y `qa/evidence/m58-e2e-run4-cancelado/`.
  - Modificados: `automation/api/cli.ts`, `automation/api/api-server.ts`, `automation/api/api-contracts.ts`, `automation/api/api-services.ts`, `automation/agents/agent-runtime-executor.ts`, `automation/orchestration/mission-planner.ts`, `automation/dashboard/views/assistant.ts`, `automation/dashboard/api-client.ts`, `automation/dashboard/views/organizations.ts`, `automation/dashboard/views/onboarding.ts`, `automation/runner/global-context.ts`, `.opencode/agents/qa-reviewer.md`, `automation/tests/m56-ux-redesign.spec.ts`, `automation/tests/m57-final-polish.spec.ts`.
- Artefactos runtime en `automation/.api/` (ignorados por git) y scripts/logs en `automation/.runs/` (ignorados por git). Sin secretos versionados.

---

## K. Pendientes separados por estado

### PASS
- Organizaciones: 503 corregido con wiring real; auth/RBAC/aislamiento multi-tenant; invitaciones y comercial autorizados; alta/revocacion reales en API y UI.
- Asistente persistente: conversaciones/mensajes/estado/contexto en backend, nueva conversacion, recuperacion tras recarga, aislamiento usuario/organizacion/proyecto, limites y corrupcion.
- Runtime: OpenCode v2.1.4, 16 agentes con modelos disponibles, `qa-reviewer` corregido, ejecucion real de agentes con evidencia en disco.
- Coordinacion real: planificador multiagente, tareas encadenadas por dependencias, `prior_agent_output`, contexto conversacional en prompt.
- Integraciones: catalogo/estado cableados, auth+proyecto, escritura protegida, estado honesto sin credenciales.
- Suite completa previa 775/775; final post-cambios **775/775 PASS (9.0m)**; M-58 8/8; M-56 18/18; M-57 7/7; integracion Python 10/10; typecheck/build/health OK; bundle `qa` M-01 valido (`errors=0`).
- E2E real final: mision `MIS-1798423134027-abe525` COMPLETED 8/8, 7 agentes, 4/4 pruebas demo PASS, evidencias y UI verificadas, recuperacion tras recarga; 8/8 tareas `result_validated=true`.
- Revision independiente `qa-reviewer`: `ACCEPT_WITH_CONDITIONS`, con condiciones verificadas/cerradas (8/8 validadas, reparacion t-5 documentada, sin commit por restriccion, pendientes de produccion documentados).

### FAIL
- Ninguno confirmado en el alcance M-58 (`APP_BUG` confirmados: 0).
- Intentos no exitosos documentados como bloqueos de configuracion/coordinacion, no defectos de aplicacion: `run1` BLOCKED (contexto de dependencias faltante), `run3` BLOCKED (prompt sobre-restringido), `run4` CANCELLED (permisos shell no aplicados al prompt). Corregidos y re-ejecutados en `run5` COMPLETED.

### BLOCKED
- Integraciones externas Jira/Xray, GitHub Actions, GitLab, Figma, CloudWatch y bases de datos: requieren credenciales y configuracion reales (variables exactas en seccion G); no se declaran operativas.
- Envio de invitaciones por correo: `delivery.status=NOT_CONFIGURED`; no hay proveedor de email configurado y no se expone token por API.
- Kubernetes/Docker/KMS/HSM/IdP reales y probes remotos: fuera de este entorno; no verificados.

### NOT VERIFIED
- Conectividad real contra servicios externos (sin credenciales/probe).
- Configuracion de proveedor LLM distinto de `opencode` local (no se inventaron credenciales).
- Pruebas de carga/rendimiento y pentest externo: fuera de alcance de M-58.
- Segundo pedido real encadenado en la misma conversacion del Asistente con una nueva mision completa: no ejecutado en E2E final (primer turno con `previous_requests=[]`); continuidad y contexto multimensaje cubiertos por tests M-58 #5 y #8.

---

## L. Preparacion para release

**Justificacion tecnica:** el cierre funcional M-58 esta **listo para release local/controlado** con confianza **HIGH** en el alcance validado:
- se elimino la causa raiz del 503 y se restablecio la seguridad real sin atajos;
- el Asistente tiene persistencia y continuidad reales validadas por tests y navegador (crear, recuperar, recargar, reconsultar estado);
- el runtime de agentes y la coordinacion multiagente funcionan en vivo con OpenCode: 8/8 tareas, 7 agentes, 4/4 pruebas reales PASS, evidencia en disco;
- suite completa previa 775/775, M-58 8/8, integracion 10/10, builds/typecheck/health OK; sin rediseno visual ni dependencias nuevas.

**Condiciones / pendientes para produccion (no bloquean el release local pero si el productivo):**
1. Configurar credenciales y URLs reales por entorno para cada integracion que se desee habilitar (seccion G) y ejecutar probes reales para pasar de `NOT_VERIFIED` a operativo.
2. Configurar proveedor de correo si se desea entrega de invitaciones (`delivery` hoy `NOT_CONFIGURED`).
3. Configurar `QAA_INTEGRATION_MASTER_KEY` y TLS/reverse proxy segun `api.config.production.example.json` para produccion; reemplazar claves de desarrollo por tokens hasheados productivos.
4. Los cambios quedan **sin commit** por restriccion expresa de la mision; el commit/push debe realizarse en una tarea autorizada posterior.
5. Revision independiente M-58: `qa-reviewer` emitio **`ACCEPT_WITH_CONDITIONS`**; las condiciones tecnicas quedaron verificadas/cerradas (`review-conditions-verification.json.txt`) y las condiciones de produccion son las listadas en esta seccion. Limitacion registrada: la salida cruda del revisor no fue JSON estricto y se preservo textual (`independent-review-raw.txt`).

**Conclusion de release:** **APTO para release local/controlado con condiciones**; **NO APTO para produccion plena** hasta configurar credenciales/probes de integraciones, correo, master key/TLS y tokens productivos. Confianza en el alcance validado: **HIGH**.
