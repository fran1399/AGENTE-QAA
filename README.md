<a name="top"></a>

![QANTERA — AI Quality Engineering Platform](docs/assets/banner.svg)

# QANTERA

**Intelligent agents. Autonomous quality.** · Versión **1.0.0** · Identificador técnico: `AGENTE-QAA`

[![CI](https://github.com/fran1399/AGENTE-QAA/actions/workflows/ci.yml/badge.svg)](https://github.com/fran1399/AGENTE-QAA/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-blue.svg)](https://www.typescriptlang.org/)
[![Playwright](https://img.shields.io/badge/Playwright-1.64-blue.svg)](https://playwright.dev/)

---

## Qué es QANTERA

QANTERA es una **plataforma de AI Quality Engineering**: coordina agentes especializados dentro de [OpenCode](https://opencode.ai), con automatización real (Playwright), evidencia verificable, análisis de fallos y supervisión para gestionar la calidad de software desde la asistencia manual hasta la operación autónoma.

### El problema que resuelve

En QA asistido por IA es fácil confundir “la herramienta corrió” con “la prueba pasó”, o declarar un defecto sin evidencia suficiente. QANTERA unifica diseño de pruebas, ejecución, análisis, trazabilidad y reportes en una sola arquitectura —sin duplicar motores— y obliga a distinguir en todo momento entre lo solicitado, lo ejecutado, lo exitoso, el resultado obtenido y el resultado **validado**.

---

## Principales funcionalidades

| Dominio | Capacidades |
|---------|-------------|
| **Ingeniería de pruebas** | Proyectos aislados, suites y casos visuales con pasos editables, planes de prueba, requisitos vinculados a casos con cobertura calculada, plantillas y datasets de prueba |
| **Automatización** | Runner Playwright real (Web/API) con pre-flight obligatorio, evidencia por corrida (JSON/HTML/JUnit, capturas, trazas), matriz de navegadores y auto-healing |
| **Orquestación multiagente** | `qa-lead` coordina 16 agentes: planificación, delegación por capacidades declaradas, supervisión, cancelación y persistencia de tareas |
| **Inteligencia QA** | Selección de agentes por capacidades, recomendaciones por objetivo, duplicados y negativos sugeridos, generación desde historias y contratos OpenAPI, flujo de inteligencia de 14 etapas |
| **Evidencia y reportes** | `report.json` + `report.html`, `execution_trace`, JUnit XML opt-in, capturas y trazadas por artefacto, trazabilidad requisito → caso → resultado |
| **Observabilidad** | Eventos y métricas, tendencias y flakiness, Insights de calidad por aplicación/entorno/suite |
| **Integraciones** | 10 conectores Enterprise con vault cifrado, probes reales con timeout/reintentos y estados honestos (**ninguno autenticado contra servicios reales todavía**) |
| **Administración y seguridad** | API keys con hash SHA-256, usuarios/sesiones/roles/políticas, aprobaciones humanas, auditoría completa, claves con rotación y revocación |
| **Operación y CI/CD** | Pipeline local conectado al CLI de API, CI de GitHub Actions en verde (job determinista para baseline `36b1365`), backup/restore verificado con manifiestos SHA-256 |
| **Producto comercial** | Onboarding progresivo de 10 pasos, catálogo de 5 planes (Free/Trial/Team/Business/Enterprise), entitlements aplicados en backend, facturación sandbox |

---

## 3. Tres modos operativos

Los tres modos comparten backend, agentes, Skills, orquestador, runtime, runner, persistencia y sistema de evidencias. No hay motores paralelos.

### Manual — interacción directa con agentes

En **Centro de control**, elegís un agente y le enviás una instrucción: se ejecuta en el runtime real de OpenCode, persiste historial/sesión y podés continuar la sesión o cancelar la tarea.

### Visual — gestión completa desde el navegador

**Proyecto → Aplicación → Entorno → Suite → Casos → Ejecución → Resultados → Evidencias → Insights**

Proyectos dinámicos desde la web, suites y casos con pasos/asignados/comentarios, ejecución real con el runner (M-27 vía M-30), evidencias y reportes descargables, e Insights de calidad por aplicación/entorno/suite.

### Autónomo — objetivo delegado a `qa-lead`

Entregás un objetivo (con tareas delegadas opcionales) y `qa-lead` planifica, delega a especialistas según capacidades declaradas, ejecuta en el runtime real, supervisa y consolida el resultado con evidencia.

---

## 4. Arquitectura

```mermaid
flowchart TB
    U[Usuario / qa-lead] --> DASH[Dashboard + Workspace]
    DASH --> API[API central M-31]
    API --> ORQ[Orquestador M-26]
    API --> PIPE[Pipeline M-30]
    ORQ --> RT[AgentRuntime M-41]
    PIPE --> RUN[Runner M-27]
    RUN --> APP[Aplicación objetivo]
    RT --> AG[qa-lead + 16 agentes]
    API --> OBS[Observabilidad M-29]
    PIPE --> OBS
    API --> STORE[(Stores por proyecto)]
    CORE[QA Core Python] --> RUN
```

### Capas de responsabilidad

- **QA Core (`qa/`, Python):** contratos JSON Schema verificables por máquina, pre-flight ejecutable. Decide y valida; no ejecuta navegadores.
- **Agentes (`.opencode/agents/`):** 16 agentes con responsabilidades y permisos declarados. Ejecutan vía OpenCode CLI.
- **Skills (`.opencode/skills/`):** procedimientos reutilizables que los agentes cargan bajo demanda.
- **AgentRuntime (M-41):** proceso hijo `shell:false`, entorno sin secretos heredados, TMP por tarea, timeout/cancelación.
- **Orquestador (M-26):** misiones con plan, tareas, dependencias, presupuestos y aprobaciones.
- **Runner (M-27) y Pipeline (M-30):** el runner CLI ejecuta manifiestos de suite con Playwright; M-30 envuelve eventos → políticas → orquestación → quality gates.
- **API (M-31):** única puerta de acceso: autentica, autoriza por permiso y proyecto, valida, audita y delega.
- **Dashboard/Workspace (M-32/M-33):** SPA sin framework que solo consume la API; el token vive en memoria del navegador.
- **Persistencia (M-10):** un store JSON por proyecto (aislamiento); sin base de datos. Una instancia por root.
- **Observabilidad (M-29/M-35):** eventos, métricas, tendencias, flakiness y alertas.

---

## 5. Sistema multiagente

**16 agentes** definidos en `.opencode/agents/`: **1 coordinador primario y 15 especialistas**. La selección usa las capacidades **declaradas** en cada definición (work types, skills, herramientas y permisos); ningún agente se autoasigna capacidades que no tiene.

| Agente | Tipo | Responsabilidad |
|--------|------|-----------------|
| `qa-lead` | Coordinador | Orquesta el sistema QA: coordina especialistas y consolida decisiones sin asumir corrección |
| `test-strategist` | Especialista | Estrategia basada en riesgo: capas de cobertura, entornos y criterios de entrada/salida |
| `test-designer` | Especialista | Diseña casos, cobertura y trazabilidad desde riesgos y requisitos |
| `requirements-analyst` | Especialista | Analiza historias/requisitos: ambigüedad, huecos, conflictos y criterios aceptables |
| `risk-analyst` | Especialista | Identifica, evalúa y prioriza riesgos para dimensionar la validación |
| `test-data` | Especialista | Identifica/valida datos de prueba y trazabilidad; reporta `BLOCKED`-by-data sin inventar valores |
| `test-executor` | Especialista | Ejecuta pruebas de forma controlada (Playwright cuando aplica) capturando evidencia verificable |
| `exploratory-qa` | Especialista | Exploración guiada por riesgo separando observación, hipótesis, evidencia y conclusión |
| `api-test-designer` | Especialista | Diseña casos API desde contratos OpenAPI/GraphQL (negativos, bordes, auth, idempotencia) |
| `accessibility-specialist` | Especialista | Auditoría WCAG automática y manual con hallazgos respaldados y tests de regresión |
| `performance-analyst` | Especialista | Diseña e interpreta chequeos de rendimiento/carga/concurrencia con umbrales medibles |
| `security-analyst` | Especialista | Revisión de seguridad (SAST/DAST/API/dependencias) con menor privilegio y aprobación para pruebas activas |
| `bug-analyst` | Especialista | Analiza fallos: evidencia, reproducibilidad, severidad/prioridad y causa probable sin sobrediagnosticar |
| `root-cause-analyst` | Especialista | Causa raíz con hipótesis competidoras; nunca confirma un bug desde un síntoma solo |
| `evidence-auditor` | Especialista | Audita integridad de evidencia y validez de contratos; nunca promueve resultados sin evidencia |
| `qa-reviewer` | Especialista | Revisor independiente: desafía conclusiones importantes y exige evidencia suficiente |

---

## 6. Módulos y evolución

QANTERA está organizado en etapas de evolución:

| Etapa | Módulos | Hito |
|-------|---------|------|
| **Núcleo y contratos** | M-01–M-06 | QA Core (Python), runner base (M-03), auto-healing (M-05), verificación de datos (M-06) |
| **Inteligencia y análisis** | M-07–M-25 | Matriz de navegadores, visual/a11y, contexto por proyecto (M-10), memoria/conocimiento, selección, métricas, diagnóstico e integraciones |
| **Orquestación autónoma** | M-26–M-30 | Orquestador M-26, runner E2E (M-27), generación M-28, observabilidad M-29, pipeline CI/CD local (M-30) |
| **Plataforma visual** | M-31–M-33 | API central, Dashboard y Workspace |
| **Seguridad y calidad continua** | M-34–M-37 | Administración/seguridad, alertas, evaluación de agentes, auditoría y trazabilidad |
| **Enterprise y hardening** | M-38–M-43 | Conectores con vault cifrado, claves/OIDC/CSP, validación operativa y auditoría visual |
| **Runtime real** | M-41.x | Centro de control: manual/visual/autónomo contra OpenCode real (cierre M-41.3.1) |
| **Producto visual** | M-42.x | Identidad QANTERA, proyectos dinámicos, aplicaciones/entornos, suites/casos ejecutables |
| **Enterprise readiness** | M-43 | Revocación de claves, OIDC cliente PKCE, TLS opcional, backup/restore |
| **Producto inteligente** | M-44.x | Studio QA, recomendaciones/consistencia, generación, conocimiento desde ejecuciones |
| **Consolidación** | M-45.x | Baseline versionada, CLI→M-30 cableado, eventos M-29, adaptadores unificados, primer CI remoto verde |
| **Inteligencia QA** | M-49 | Motor de flujo de 14 etapas (requirements → validated_learning), reutiliza módulos existentes |
| **Producto comercial** | M-50 | Onboarding progresivo, planes y entitlements, facturación sandbox, administración comercial |
| **Validación final** | M-51 | Auditoría integral, arquitectura, seguridad, multi-tenancy, integraciones, release readiness |
| **Cierre del producto** | M-52 | Auditoría de integridad, corrección y cierre del producto |
| **Experiencia de producto** | M-55–M-57 | Rediseño UX simple/avanzado, centro operativo, Asistente IA visual y pulido final |
| **Cierre funcional** | M-58 | Asistente IA persistente, organizaciones/equipos/invitaciones reales, runtime de agentes y coordinación multiagente validados en vivo |
| **Release** | M-59 | Versión `1.0.0`, `.env.example`, `RELEASE_NOTES.md`, documentación coherente y validaciones de cierre |

---

## 7. Stack técnico

| Componente | Tecnología real |
|------------|-----------------|
| Versión | **1.0.0** (`package.json`, `package-lock.json`, `VERSION`, `CHANGELOG.md`, `RELEASE_NOTES.md`) |
| Runtime | Node.js **24.21** · npm **11.19** · Python **3.12** (QA Core/preflight) |
| Lenguaje | TypeScript **5.9** (API, Dashboard, runner, pipeline — solo stdlib en producción) |
| E2E | Playwright Test **1.64** (Chromium/Firefox/WebKit) |
| Agentes | OpenCode CLI (modelos declarados por agente en `.opencode/agents/`) |
| Dashboard | SPA sin framework (TypeScript + DOM), CSP estricta |
| API | Node `http`/`https` stdlib, JSON versionado `/api/v1`, SSE de eventos |
| Persistencia | Archivos JSON por proyecto (sin base de datos); SQLite solo vía adapter de verificación de datos |
| CI | GitHub Actions (`.github/workflows/ci.yml`) + pipeline local M-30 |

---

## 8. Instalación paso a paso

**Prerrequisitos:** Node 24 + npm 11 + Python 3.12. Opcional pero recomendado: OpenCode CLI autenticado (solo para modos con agentes) y navegadores Firefox/WebKit (solo tests de matriz).

```bash
# 1. Clonar el repositorio
git clone https://github.com/fran1399/AGENTE-QAA.git
cd AGENTE-QAA

# 2. Instalar dependencias (requiere Node 24.x y npm 11.x)
npm ci

# 3. Instalar navegadores Playwright (Chromium es el predeterminado; Firefox/WebKit solo para matriz)
npx playwright install chromium

# 4. Variables de entorno (opcional; copiar solo si necesitás configurar algo)
# cp .env.example .env

# 5. Ejecutar typecheck y builds
npm run typecheck
npm run build:runner && npm run build:pipeline && npm run build:api && npm run build:dashboard
```

**Configurar la API** (los hashes nunca van en claro al repo):

```bash
cp automation/api/api.config.example.json automation/api/api.config.json
# Generar el hash de tu token local (no commitear el token):
npm run build:api
node automation/.dist/api/cli.js --hash-token TU_TOKEN_LOCAL
# Pegar el hash en api.config.json (key_id/subject/roles/projects de tu entorno)
npm run api:serve       # http://127.0.0.1:3000 — registra M-30 automáticamente
npm run dashboard:serve # http://127.0.0.1:3100
```

En el Dashboard ingresá la URL de la API y tu token (vive solo en memoria de la pestaña). El CLI de API levanta el pipeline M-30 desde `automation/pipeline/projects.json` (`--pipeline-config` para otra ruta; `--allow-unsigned-local` solo desarrollo local).

**Verificación rápida:** `npm run verify:env`, `npm run health:check` y `npm run test:smoke`.

**Variables de entorno:** ver [`.env.example`](.env.example) (solo nombres y valores ficticios, nunca secretos reales). Las principales son `OPENCODE_BIN`, `QAA_INTEGRATION_MASTER_KEY`, `QAA_PIPELINE_CONFIG`, `QAA_PIPELINE_ALLOW_UNSIGNED_LOCAL`, `QAA_LLM_API_KEY` y las credenciales de integraciones externas (`JIRA_API_TOKEN`, `GITHUB_TOKEN`, `GITLAB_API_TOKEN`, `FIGMA_API_TOKEN`, `CLOUDWATCH_*`, `DATABASE_URL`), todas opcionales según el entorno. El detalle de baseline reproducible está en `docs/archive/missions/M-41-M-54/M45-BASELINE.md`.

---

## 9. Comandos útiles

Todos existen en `package.json` (verificado):

| Grupo | Comando |
|-------|---------|
| Instalación | `npm ci` · `npx playwright install chromium` |
| Desarrollo | `npm run typecheck` · `npm run build:runner` · `npm run build:pipeline` · `npm run build:api` · `npm run build:dashboard` |
| Tests | `npm test` (suite completa) · `npm run test:smoke` · `npm run test:browsers` · `npm run test:integration` (Python) |
| API | `npm run api:serve` · `node automation/.dist/api/cli.js --hash-token <token>` |
| Dashboard | `npm run dashboard:serve` |
| Runner | `npm run suite -- --suite <id> [--tc <id>] [--out <dir>] [--junit]` · `npm run demo` · `npm run suite:demo-web:matrix` |
| Pipeline | `npm run pipeline:local` · `npm run pipeline:full` |
| Agentes/entorno | `npm run health:check` · `npm run verify:env` · `npm run audit:repo` |
| Backup | `node automation/scripts/backup-restore.mjs backup\|verify\|restore …` (ver `docs/archive/missions/M-41-M-54/M43-DISASTER-RECOVERY.md`) |

---

## 10. Integraciones disponibles

**Canal real de conexión:** descriptores M-25 + probes TCP/HTTP del servicio Enterprise (timeout + reintentos, credenciales solo en vault cifrado). Las clases adaptadoras en `automation/runner/adapters/` son librería para skills/tests (implementación única por familia desde M-45.2), no una segunda vía de conexión.

| Conector | Familia / Probe | Estado real |
|----------|---------------|-------------|
| **jira-xray** | HTTP (escritura con aprobación) | Implementado; **sin autenticar externamente** |
| **gitlab** | HTTP | Implementado; **sin autenticar** |
| **figma** | HTTP | Implementado; **sin autenticar** |
| **cloudwatch** | HTTP/TCP según config | Implementado; **sin autenticar** |
| **database-postgresql / mysql / mariadb / sqlserver / mongodb** | TCP host:puerto (probe de red, no de credenciales de aplicación) | Implementados; **sin autenticar** |
| **github-actions** | Provider local (probe sin red, `verified:false`) | Implementado; ejecución remota vía CI de este repo, **no** vía conector |

> Ningún conector se declara operativo por su adapter o por tests locales: hacen falta credenciales de mínimo privilegio de un servicio autorizado, `testConnection` con `verified:true` y una operación real registrada (ver `docs/archive/missions/M-41-M-54/M43-INTEGRATIONS.md`).

---

## 11. Seguridad y multi-tenancia

- **RBAC y aislamiento:** permisos por ruta + políticas M-34 (deny/aprobación), scope por proyecto en el servidor, auditoría de cada operación (`request_id`, decisión, riesgo, duración).
- **Secretos:** API keys solo como hash SHA-256; vault enterprise AES-256-GCM con rotación y revocación guardada; los agentes **no heredan** secretos del entorno del servidor (scrubbing M-43) y trabajan en un TMP propio por tarea (M-45.3).
- **Runtime:** spawn sin shell, timeouts/cancelación, redacción de prompts/salidas, presupuestos y aprobaciones humanas para acciones sensibles.
- **Transporte/navegador:** TLS opcional en API/Dashboard (HSTS solo sobre TLS), CSP estricta del Dashboard, CORS por allow-list, rate limiting, token solo en memoria.
- **Multi-tenancy:** aislamiento de datos en backend (`TenantContext` derivado en servidor, nunca del cliente); 12 pruebas de aislamiento (backend + API) PASS, incluyendo acceso cruzado 403.

---

## 12. Reportes y evidencia

Cada ejecución real produce artefactos verificables en disco:

- `report.json` (resultados por caso) y `report.html` derivado — lectura humana y para herramientas.
- `execution_trace.json` (trazas por caso), capturas y videos según política de captura.
- `junit.xml` **opt-in** (`--junit` en el runner / matriz) para CI externo.
- Evidencia persistida por proyecto: logs, screenshots, trazas y reportes enlazados desde el detalle de ejecución (con descarga autorizada por proyecto).

**Interpretación de resultados**

| Valor | Significado |
|-------|-------------|
| `PASS` | El caso cumplió su resultado esperado **con evidencia** adjunta y verificable |
| `FAIL` | El caso no cumplió lo esperado **con evidencia**; requiere Failure Classification (`FAIL ≠ APP_BUG`) |
| `BLOCKED` | No pudo verificarse (precondición, datos o entorno ausentes) — nunca cuenta como PASS |
| `SKIPPED` / `ERROR` | No ejecutado / error de infraestructura; se reportan separados del fallo funcional |
| `NOT VERIFIED` | Capacidad o integración sin evidencia externa suficiente — se declara así, sin fingir cobertura |

---

## 13. Estado actual y limitaciones

**Verificado en esta versión (v1.0.0)**

- **Versión `1.0.0`** coherente en `package.json`, `package-lock.json`, `VERSION`, `CHANGELOG.md` y `RELEASE_NOTES.md`. Ver [`RELEASE_NOTES.md`](RELEASE_NOTES.md).
- **Cierre funcional M-58:** Asistente IA persistente, organizaciones/equipos/invitaciones con RBAC y multi-tenant reales, runtime OpenCode y coordinación multiagente validados en vivo. Misión real `MIS-1798423134027-abe525` **COMPLETED 8/8** con 7 agentes, 4/4 pruebas demo reales PASS y 0 errores de consola/página/respuestas. Evidencia durable en `qa/evidence/m58-e2e/` y detalle en [`docs/development/M58-FUNCTIONAL-CLOSURE.md`](docs/development/M58-FUNCTIONAL-CLOSURE.md).
- **Suite Playwright completa:** **775/775 PASS (9.0m)** en M-58; revalidación M-59 registrada en [`docs/development/M59-FINAL-REPORT.md`](docs/development/M59-FINAL-REPORT.md). `typecheck`, builds, `health:check`, `verify:env`, `test:integration` (10/10), tests Python y validación de contratos `qa` OK. `npm audit --audit-level=high`: 0 vulnerabilidades.
- **Revisión independiente M-58:** `qa-reviewer` emitió `ACCEPT_WITH_CONDITIONS`; condiciones técnicas cerradas y condiciones de producción documentadas.
- **CI remoto:** el último verde corresponde al baseline histórico `36b1365` (M-45.9); el CI del commit de release v1.0.0 queda pendiente de ejecución remota tras el commit/tag autorizado.

**Implementado con limitaciones**

- Agentes: proveedor Docker fail-closed implementado (sin daemon aquí); por defecto modo local explícito no aislado (env scrubbing + TMP por tarea); sin límites de CPU/memoria/red del SO.
- **Proveedor LLM free-tier** como dependencia de los modos manual/autónomo: cuota y latencia variables (hubo ventana de degradación a ~330s/llamada el 2026-12-14).
- El job CI `autonomous` requiere secreto `QAA_LLM_API_KEY` y **no está verificado**.
- Tendencias M-29 por caso dependen de eventos emitidos por el pipeline (conectados en M-45.2; sin ejecuciones nuevas figuran correctamente en cero/`INSUFFICIENT`).

**Pendiente / no verificado externamente**

- KMS/HSM externo, IdP OIDC interactivo + MFA, autenticación real de los 10 conectores, certificado TLS de CA y proxy desplegado, pentest externo.
- Multiinstancia: los stores son archivos por proceso (una instancia por root).

> **QANTERA v1.0.0 es apta para release local/controlado**, pero **no debe considerarse production-ready todavía:** las integraciones externas (0/10 operativas), el correo de invitaciones, la master key/TLS, los tokens productivos y el CI remoto del commit de release siguen pendientes o no verificados (ver sección anterior y [`RELEASE_NOTES.md`](RELEASE_NOTES.md)).

---

## 14. Documentación adicional

| Documento | Para qué |
|-----------|----------|
| [`RELEASE_NOTES.md`](RELEASE_NOTES.md) · [`CHANGELOG.md`](CHANGELOG.md) · [`VERSION`](VERSION) | Notas de release v1.0.0, historial de cambios y versión vigente |
| [`.env.example`](.env.example) | Variables de entorno de ejemplo (valores ficticios, sin secretos) |
| [`ESTADO-REAL-PROYECTO.md`](ESTADO-REAL-PROYECTO.md) | Estado maestro por dominio y pendientes (fuente de verdad operativa) |
| [`ROADMAP-MAESTRO.md`](ROADMAP-MAESTRO.md) | Etapas completadas, backlog post-1.0 y criterios de producción |
| [`docs/README.md`](docs/README.md) | Índice completo de la documentación |
| [`docs/development/M58-FUNCTIONAL-CLOSURE.md`](docs/development/M58-FUNCTIONAL-CLOSURE.md) · [`docs/development/M59-FINAL-REPORT.md`](docs/development/M59-FINAL-REPORT.md) | Cierre funcional M-58 y cierre de release M-59 |
| [`docs/development/PROJECT-CONTINUITY.md`](docs/development/PROJECT-CONTINUITY.md) | Continuidad operativa del proyecto |
| [`docs/archive/missions/M-41-M-54/M45-BASELINE.md`](docs/archive/missions/M-41-M-54/M45-BASELINE.md) | Baseline reproducible (versiones, comandos, entorno) |
| [`docs/archive/missions/M-41-M-54/M4561-FINAL-REPORT.md`](docs/archive/missions/M-41-M-54/M4561-FINAL-REPORT.md) | Publicación baseline y primer CI remoto |
| [`docs/archive/missions/M-41-M-54/M45-FINAL-REPORT.md`](docs/archive/missions/M-41-M-54/M45-FINAL-REPORT.md) | Consolidación M-45 (CLI→M-30, eventos, adaptadores) |
| [`docs/archive/audits/QAANTERA-CONSOLIDATION-AUDIT.md`](docs/archive/audits/QAANTERA-CONSOLIDATION-AUDIT.md) | Auditoría integral M-45.0 |
| [`docs/archive/missions/M-41-M-54/M44-FINAL-REPORT.md`](docs/archive/missions/M-41-M-54/M44-FINAL-REPORT.md) · [`docs/archive/missions/M-41-M-54/M43-FINAL-REPORT.md`](docs/archive/missions/M-41-M-54/M43-FINAL-REPORT.md) | Cierres M-44 (PARTIAL→recuperación M-44.1) y M-43 |
| [`docs/architecture/AUTOMATION-ARCHITECTURE.md`](docs/architecture/AUTOMATION-ARCHITECTURE.md) · [`docs/architecture/PLATFORM-ADAPTERS.md`](docs/architecture/PLATFORM-ADAPTERS.md) | Arquitectura y adapters |
| [`docs/reference/API-M31.md`](docs/reference/API-M31.md) · [`docs/reference/DASHBOARD-M32.md`](docs/reference/DASHBOARD-M32.md) · [`docs/reference/WORKSPACE-M33.md`](docs/reference/WORKSPACE-M33.md) | API, Dashboard, Workspace |
| [`docs/archive/missions/M-41-M-54/M43-DEPLOYMENT.md`](docs/archive/missions/M-41-M-54/M43-DEPLOYMENT.md) · [`docs/archive/missions/M-41-M-54/M43-DISASTER-RECOVERY.md`](docs/archive/missions/M-41-M-54/M43-DISASTER-RECOVERY.md) · [`docs/M43-REVERSE-PROXY.example.conf`](docs/M43-REVERSE-PROXY.example.conf) | Despliegue, backup/restore, proxy TLS de ejemplo |
| [`docs/archive/missions/M-41-M-54/M43-INTEGRATIONS.md`](docs/archive/missions/M-41-M-54/M43-INTEGRATIONS.md) · [`docs/archive/missions/M-41-M-54/M43-SECURITY.md`](docs/archive/missions/M-41-M-54/M43-SECURITY.md) | Estado de integraciones y seguridad |
| [`docs/archive/missions/M-41-M-54/M456-CI-STRATEGY.md`](docs/archive/missions/M-41-M-54/M456-CI-STRATEGY.md) | Estrategia CI (jobs, secretos, partición LLM) |
| [`docs/reference/AGENT-CATALOG.md`](docs/reference/AGENT-CATALOG.md) · [`docs/reference/SKILL-CATALOG.md`](docs/reference/SKILL-CATALOG.md) · [`docs/reference/AGENT-SKILL-MATRIX.md`](docs/reference/AGENT-SKILL-MATRIX.md) | Inventarios de agentes y skills |
| [`docs/reference/AGENT-CONTRACTS.md`](docs/reference/AGENT-CONTRACTS.md) · [`docs/development/CONTRACTS-VALIDATION.md`](docs/development/CONTRACTS-VALIDATION.md) | Contratos del QA Core |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Guía de contribución |

---

## 15. Contribución y licencia

Ver [`CONTRIBUTING.md`](CONTRIBUTING.md) para agregar agentes, skills y módulos.

Licencia **MIT** — ver [`LICENSE`](LICENSE).

---

## 16. Resumen en inglés

QANTERA v1.0.0 is an evidence-first, multi-agent AI Quality Engineering platform: a Python QA Core (contracts/preflight), 16 specialized OpenCode agents coordinated by `qa-lead`, a real Playwright runner and M-30 pipeline behind a versioned API, and a visual Dashboard/Workspace with a persistent AI Assistant for projects, suites, cases, executions, evidence and insights. Locally verified (775/775 Playwright tests in M-58, real end-to-end assistant mission 8/8, Python integration 10/10, builds/typecheck/health OK). Honest pending items: 0/10 external integrations verified, invitation email delivery NOT_CONFIGURED, production master key/TLS/hashed tokens pending, Docker sandbox isolation not verified, and remote CI for the v1.0.0 commit pending. See [Estado actual y limitaciones](#estado-actual-y-limitaciones) and [RELEASE_NOTES.md](RELEASE_NOTES.md).