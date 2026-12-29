# Changelog

Todos los cambios notables de este proyecto se documentan en este archivo.

El formato se basa en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/),
y este proyecto se adhiere a [Semantic Versioning](https://semver.org/lang/es/).

## [1.0.0] - 2026-12-29

### Agregado
- **QANTERA 1.0 (M-39 a M-58):** runtime real de agentes OpenCode (M-41), Dashboard/Workspace con identidad QANTERA y proyectos dinámicos (M-42), endurecimiento de seguridad/revocación/OIDC/TLS/backup (M-43), Studio QA y conocimiento desde ejecuciones (M-44), consolidación y baseline reproducible (M-45), arquitectura de despliegue y operación (M-46), aislamiento multi-tenant (M-47), autenticación/seguridad de conectores y extensibilidad (M-48), flujo de inteligencia QA de 14 etapas (M-49), onboarding/planes/entitlements/facturación sandbox (M-50), auditorías de readiness e integridad (M-51/M-52) y rediseño UX simple/avanzado (M-55/M-56).
- **Asistente IA persistente (M-58):** conversaciones y mensajes persistidos en `<dataRoot>/assistant/conversations.json` por proyecto, organización y usuario; nueva conversación, historial recuperable, contexto hacia misión y subagentes.
- **Organizaciones, equipos, invitaciones y comercial (M-58):** wiring real de seguridad/tenant/comercial/integraciones, RBAC y aislamiento multi-tenant estricto, invitaciones con revocación/aceptación y facturación sandbox; correo declarado `NOT_CONFIGURED`.
- **Coordinación multiagente real (M-58):** contexto de conversación, `prior_agent_output` entre dependencias, reparación JSON acotada y validada por contrato; misión E2E real `MIS-1798423134027-abe525` **COMPLETED 8/8** con 7 agentes y 4/4 pruebas demo PASS.
- **Release v1.0.0 (M-59):** `VERSION`, `RELEASE_NOTES.md`, `.env.example`, versión `1.0.0` en `package.json`/`package-lock.json`, documentación vigente actualizada (README, estado, roadmap, índice) y saneamiento de codificación en documentos vivos.
- M-07: matriz multi-navegador (Chromium, Firefox, WebKit) con `--browsers`, evidencia y stores aislados por motor, reporte consolidado con pestaña **Comparativa** accesible, comparación de capturas lado a lado y JUnit coherente.
- `automation/runner/browsers.ts`, `automation/tests/browsers.spec.ts` (20 tests) y `docs/reference/BROWSER-MATRIX-M07.md`.
- CI instala los tres motores y ejecuta `npm run demo:matrix`.
- M-08: regresión visual automática con `automation/runner/image-comparison.ts` (comparación píxel a píxel sin dependencias externas), `automation/runner/baseline-manager.ts` (gestión de baselines versionadas), `automation/tests/visual-comparison.spec.ts` (8 tests) y `automation/tests/baseline-manager.spec.ts` (9 tests) y `docs/reference/VISUAL-REGRESSION-M08.md`.
- M-09: evaluación de accesibilidad WCAG con `automation/runner/accessibility.ts`, `automation/runner/support.ts` (`attachAccessibility`), `automation/tests/accessibility.spec.ts` (5 tests), `automation/tests/accessibility.integration.spec.ts` (7 tests) y `docs/reference/ACCESSIBILITY-M09.md`.
- `docs/integrations/JIRA-MCP.md`: diseño de integración con Jira mediante MCP (solo consulta, credenciales nunca en el repo).
- M-10: gestión de contexto independiente por proyecto con `automation/runner/global-context.ts`, `automation/runner/project-context.ts`, `automation/runner/project-registry.ts`, `automation/runner/project-types.ts`. Aislamiento de baselines, stores, evidencias y reportes por proyecto. Soporte para `--project` en el runner.
- `automation/tests/` - Tests de M-10/M-11 pendientes de implementar (ver pruebas de aislamiento en plan de desarrollo).
- M-11: skills especializadas con `automation/runner/skill-base.ts`, adaptadores con `automation/runner/adapter-base.ts`, MCP con `automation/runner/mcp-base.ts`. Adaptador Jira/Xray (`automation/runner/adapters/jira-xray.ts`, `automation/runner/skills/jira-xray.ts`). Adaptadores de preparación para Figma, DB, CloudWatch, GitLab.
- `qa/schema/project-context.schema.json`, `qa/schema/project-registry.schema.json`, `qa/schema/skill-definition.schema.json`, `qa/schema/platform-adapter.schema.json`, `qa/schema/jira-integration.schema.json`.
- M-29: observabilidad QA en `automation/observability/` (eventos, correlacion, metricas por proyecto/mision/agente/automatizacion, flakiness, salud, alertas, tendencias, recomendaciones, persistencia aislada, retencion y recuperacion). 30 tests + contratos `observability-*`; documentacion en `docs/architecture/OBSERVABILITY-M29.md`.
- M-30: integracion CI/CD en `automation/pipeline/` reutilizando Runner M-03, M-22, M-25, M-26, M-27 y M-29. Incluye proveedores GitHub/GitLab/local, idempotencia, locks, politicas, quality gates, reportes JSON/HTML/JUnit, exit codes, artefactos, aprobaciones, reintentos, recuperacion, cancelacion y trazabilidad. 42 tests + 2 E2E reales; 9 contratos `pipeline-*`/`quality-gate`; documentacion en `docs/architecture/PIPELINE-M30.md`.
- CI: `workflow_dispatch`, build M-30, smoke del pipeline y subida de artefactos `automation/.pipeline/`. CI remoto sigue **NOT VERIFIED** sin run ID/URL.
- Contratos: `suite-manifest` + deteccion por firmas; `.pipeline` excluido del discovery de artefactos runtime. Bundle `automation` VALID.
- M-31: API central de servicios QA en `automation/api/` (servidor HTTP stdlib, contratos versionados `v1`, autenticacion Bearer por API key con hash, roles/permisos, aislamiento por proyecto, auditoria, rate limit, SSE sobre M-29, OpenAPI 3.1). Integra M-10/M-20/M-21/M-23/M-25/M-26/M-28/M-29/M-30 sin duplicar motores. 34 tests de API + 2 E2E reales; documentacion en `docs/reference/API-M31.md`.
- M-32: Dashboard central en `automation/dashboard/` (TypeScript + DOM nativo + CSS, servidor estatico Node, cliente API v1, sesion en memoria, router hash, 18 secciones, tablas accesibles, SSE por fetch y OpenAPI). 37 pruebas Playwright contra API M-31 real; documentacion en `docs/reference/DASHBOARD-M32.md` y matriz en `docs/archive/missions/M-31-M-40/M32-COVERAGE-MATRIX.md`.
- M-32 ampliacion integral: vistas de Agentes, Skills y MCP, Memoria y conocimiento, EVALS, Presupuestos y Configuracion; sin operaciones de escritura inventadas.
- M-31 ampliado para M-32: `GET /api/v1/me`, CORS con origenes explicitos, suite/navegadores en recursos de ejecucion, endpoint acotado de contenido de evidencia autorizada y endpoints de agentes, skills, MCP, memoria, conocimiento, EVALS, presupuestos, flakiness y configuracion.
- M-33: Workspace operativo integrado en M-32 (`#/workspace`) con panel de misiones, plan/tareas/dependencias/presupuesto, espacio de tarea, panel de agentes, actividad SSE M-29, archivos/evidencias acotados, aprobaciones y resultados. Incluye `missionPlan`, `missionTask`, `missionActivity`, `missionFiles`, `missionFileContent` y retry de ejecucion M-30 en M-31. 10 pruebas M-33; documentacion en `docs/reference/WORKSPACE-M33.md`.
- M-34: administracion y seguridad en `automation/security/` (usuarios con password scrypt, sesiones revocables, API keys con hash/secreto unico, RBAC persistente y modificable, politicas aplicadas, aprobaciones administrativas con binding de contenido/vencimiento/no reutilizacion, eventos de seguridad y espejo M-29) integrada en M-31/M-32/M-33. Endpoints `/auth/*` y `/admin/*`, UI `#/admin` y `#/security`. 25 pruebas API + 11 de UI; documentacion en `docs/security/ADMIN-SECURITY-M34.md`.
- M-35: alertas y calidad continua en `automation/quality/` sobre el `AlertEngine` de M-29 extendido (reglas persistentes, dedupe, agrupacion, owner, historial, estados y correlacion), con indicadores de M-23/M-26/M-28/M-29/M-30/M-21, acciones controladas, aprobaciones M-34 y notificaciones locales. Endpoints `/quality/*`, UI `#/quality` y panel de alertas en Workspace. 18 pruebas API + 11 de UI; documentacion en `docs/archive/missions/M-31-M-40/QUALITY-M35.md`.
- M-36: evaluacion continua en `automation/evaluation/` (versiones por hash, datasets versionados, runs por proyecto, metricas con evidencia, evaluador independiente, comparacion, historial, propuestas, apply/rollback con M-34) y expansion multiagente (8 agentes + 5 skills; 16 agentes/17 skills). Endpoints `/agent-evaluation/*`, UI `#/agent-evaluation`. 16 pruebas API + 6 de UI; documentacion en `docs/M36-*.md` y `docs/archive/missions/M-31-M-40/M36_FINAL_REPORT.md`. K0lmenIA Pro no disponible: 111 definiciones NO VERIFICADAS.
- M-38A: integraciones Enterprise en `automation/integrations/enterprise/` sobre M-25/M-30: catalogo uniforme de 10 conectores, ciclo de vida con estados honestos, health checks, retry/timeout, vault AES-256-GCM, permisos `integration:read|manage`, politicas M-34, eventos M-29, API `/enterprise-integrations/*` y UI en `#/integrations`. 16 pruebas API + 5 de UI; documentacion en `docs/M38-*.md` y `M38A-FINAL-REPORT.md`. Conexiones externas reales: ninguna verificada.
- M-37: auditoria integral en `automation/audit/` sobre M-21/M-29/M-30/M-31/M-34/M-36: inventario de evidencia con SHA-256 e integridad, deteccion de faltantes/modificadas/duplicadas/inconsistentes, paquetes exportables JSON/Markdown con manifiesto y cadena de hashes, controles ISO 29119/27001, SOC 2, PCI DSS, IEC 62304 y OWASP, retencion configurable y access log. Endpoints `/audit-center/*`, UI `#/audit-center`; `evidence-auditor` ampliado. 15 pruebas API + 6 de UI; documentacion en `docs/M37-*.md` y `docs/archive/missions/M-31-M-40/M37_FINAL_REPORT.md`. Un hash NO es firma digital.

### Corregido
- `AutomationBundleSanitationTest`/`ApiContractsTest`: registro de 38 contratos y validacion de `api-response`, `api-error` y `api-audit-record`.
- `.pipeline` excluido del discovery de contratos runtime; `automation` bundle VALID.
- Health probe de M-29 apunta al runner compilado real (`automation/.dist/runner/runner.js`).
- Reserva de puertos entre workers Playwright (`automation/tests/port-lock.ts`) para reducir colisiones de web servers en E2E paralelos; no se redujeron workers ni se desactivaron pruebas.
- Runner M-03: Playwright se acota al ancestro comun de los specs de la corrida (`QAA_TEST_DIR`) y el mapeo de resultados resuelve contra ese `testDir`. Evita `ENOENT` y desasociacion por escanear `.artifacts` mientras otros tests los crean/borran. Suite completa 367/367 en serial y en dos corridas paralelas consecutivas.

### Corregido
- La matriz M-07 fuerza `deviceScaleFactor: 1` en Chromium, Firefox y WebKit: el perfil `Desktop Safari` de WebKit usa 2 por defecto y generaba PNG de 2560×1440. Las capturas reales ahora coinciden en 1280×720; el reporte conserva la detección de escala para configuraciones futuras.
- Las capturas de evidencia incluyen el `test_case_id` en el nombre para evitar sobrescrituras entre Test Cases.
- `summary.executed`/`omitted` describen ejecuciones de Test Case y no se inflan con verificaciones de datos de sesión.
- JUnit representa los FAIL de verificación de datos como `<failure type="DATA_VERIFICATION">` sintético para conservar `summary.failed`.

## [0.1.0] - 2026-10-17

### Agregado
- Sistema multiagente de 8 agentes: `qa-lead`, `test-designer`, `risk-analyst`, `exploratory-qa`, `test-data`, `test-executor`, `bug-analyst`, `qa-reviewer`.
- M-01: Validación de contratos con JSON Schema (Python 3 stdlib) — 39 tests.
- M-02: Reportes de ejecución `report.json` + `report.html`.
- M-03: Runner reusable (Playwright Test, Web + API) — 32 tests.
- M-04: Pre-flight ejecutable — 48 tests.
- M-05: Auto-healing con guardrails (`OFF` / `OBSERVE` / `HIGH_CONFIDENCE`).
- M-06: Verificación de datos SQLite de solo lectura — 25 tests.
- 11 skills reutilizables en `.opencode/skills/` (incluye `error-handling`).
- 13 documentos de contratos, arquitectura y políticas en `docs/`.
- Health check script (`automation/scripts/health-check.mjs`).
- Tests de integración multiagente (`tests/integration/`).

### Corregido
- Migración de `opencode.json` de formato V1 a V2.
- Migración de los 8 agentes de formato V1 a V2 (permisos, campos).
- Modelos actualizados a IDs disponibles en el entorno.

### Conocido
- Las plataformas Hybrid y Native están planificadas, no implementadas.
- La calidad de los modelos LLM no está validada.
- No incluye CI/CD ni aplicación de producto publicada.
