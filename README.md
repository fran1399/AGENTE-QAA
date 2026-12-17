<a name="top"></a>

![QANTERA — AI Quality Engineering Platform](docs/assets/banner.svg)

# QANTERA — AI Quality Engineering Platform

**Intelligent agents. Autonomous quality.** · Identificador técnico: `AGENTE-QAA`

[![CI](https://github.com/fran1399/AGENTE-QAA/actions/workflows/ci.yml/badge.svg)](https://github.com/fran1399/AGENTE-QAA/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> **Estado real (verificado):** plataforma completa y consolidada hasta **M-45.8.5**, publicada en `origin/main` (`36b1365`, M-45.9).
> Local: typecheck, builds y regresión serial **651/651 PASS** (M-45.9 y M-45.8.3); paralela M-45.9 **651/651 PASS** (segundo intento, tras 1 flake `TEST_INFRASTRUCTURE` en Firefox bajo carga); histórico condicionado por latencia/cuota del proveedor LLM (último cierre limpio 649/649, M-45.7.6).
> Remoto: baseline publicada en `main` y **CI de GitHub Actions en verde** (job determinista, run `49988558125` sobre `36b1365`).
> Pendiente de validación externa: KMS/HSM, IdP/SSO/MFA reales, conectores autenticados,
> certificado TLS de CA y el job autónomo remoto (requiere secreto del proveedor LLM).
> Sandbox de agentes: proveedor Docker fail-closed implementado (M-45.7.1), pero el
> aislamiento real en contenedor está **NOT VERIFIED** (sin daemon en el entorno de
> desarrollo); por defecto rige el modo local explícito no aislado (ver [Seguridad](#seguridad)).
> Detalle completo y honesto en [Estado actual y limitaciones](#estado-actual).

**Navegación:** [Qué es](#que-es) · [Capacidades](#capacidades) · [Tres modos operativos](#tres-modos) · [Arquitectura](#arquitectura) · [Equipo multiagente](#equipo) · [Skills](#skills) · [Módulos y evolución](#modulos) · [Stack](#stack) · [Instalación](#instalacion) · [Comandos](#comandos) · [Integraciones](#integraciones) · [Seguridad](#seguridad) · [Reportes y evidencia](#reportes) · [Estado actual](#estado-actual) · [Documentación](#documentacion) · [Roadmap](#roadmap) · [Contribución y licencia](#contribucion)

---

<a name="que-es"></a>
## Qué es QANTERA

QANTERA es una **plataforma de AI Quality Engineering**: coordina agentes especializados
dentro de [OpenCode](https://opencode.ai), automatización real (Playwright), evidencia
verificable, análisis de fallos y supervisión para gestionar la calidad de software
desde la interacción manual asistida hasta la operación autónoma completa.

**El problema que resuelve.** En QA asistido por IA es fácil confundir “la herramienta
corrió” con “la prueba pasó”, o declarar un bug sin evidencia suficiente. QANTERA unifica
diseño de pruebas, ejecución, análisis, trazabilidad y reportes en una sola arquitectura
—sin duplicar motores— y obliga a distinguir en todo momento entre lo solicitado, lo
ejecutado, lo exitoso, el resultado obtenido y el resultado **validado**.

**Principios rectores**

- **NO EVIDENCE = NO CONFIRMED RESULT.** Ningún resultado se confirma sin evidencia verificable.
- **FAIL ≠ APP_BUG.** Todo FAIL pasa por *Failure Classification* (`APP_BUG` / `TEST_DATA` / `TEST_INFRASTRUCTURE` / `BLOCKED` / `INSUFFICIENT_EVIDENCE`) antes de declarar un defecto.
- Cada conclusión importante separa **expected / observed / evidence / conclusion / confidence**.
- `BLOCKED` y `NOT VERIFIED` se muestran tal cual: nunca se ocultan ni se rellenan con datos inventados.
- **QA Core decide y valida; los adapters ejecutan.** La lógica de QA está desacoplada de Playwright y del runtime de agentes.
- Mínimo privilegio, lectura por defecto y auditoría de operaciones sensibles.

---

<a name="capacidades"></a>
## Capacidades

| Dominio | Qué ofrece hoy (verificado en local) |
|---|---|
| Ingeniería de pruebas | Proyectos aislados (M-10), suites y casos visuales con pasos editables (M-42.3/M-44), planes de prueba, requisitos M-10 vinculados a casos con cobertura calculada, plantillas y datasets de prueba (solo esquema) |
| Automatización | Runner Playwright real (Web/API, M-27) con pre-flight obligatorio, evidencia por corrida (JSON/HTML/JUnit, capturas, trazas), matriz de navegadores y auto-healing con guardrails (M-05) |
| Orquestación multiagente | `qa-lead` coordina 15 especialistas (M-26/M-41): planificación, delegación por capacidades declaradas, supervisión, cancelación y persistencia de tareas (AgentRuntime sobre OpenCode CLI) |
| Inteligencia QA | Selección de agentes desde el registro real, recomendaciones por objetivo, consistencia de misiones por reglas (evidencia/contradicciones), duplicados y escenarios negativos sugeridos, generación desde historias/criterios (M-28) y desde contratos OpenAPI (borradores) |
| Evidencia y reportes | `report.json` + `report.html`, `execution_trace`, JUnit XML opt-in, capturas/trazas/videos por artefacto, descarga autorizada de evidencias, trazabilidad requisito→caso→resultado (M-21) |
| Observabilidad | Eventos y métricas M-29 (tendencias, flakiness, salud), Insights de calidad por proyecto/aplicación/entorno/suite (M-42.4) |
| Integraciones | 10 conectores Enterprise con vault cifrado, probes reales con timeout/reintentos y estados honestos (M-38) + adaptadores/skills (M-11/M-17/M-25). **Ninguno autenticado contra servicios reales todavía** |
| Administración y seguridad | API keys con hash, usuarios/sesiones/roles/políticas M-34, aprobaciones humanas, auditoría completa, claves con rotación/revocación (M-39/M-43), CSP/CORS/rate limiting |
| Operación y CI/CD | Pipeline local M-30 conectado al CLI de API (M-45.1), CI de GitHub Actions en verde (job determinista), backup/restore verificado con manifiestos SHA-256 (M-43) |

---

<a name="tres-modos"></a>
## Tres modos operativos

Los tres modos comparten backend, agentes, Skills, orquestador, runtime, runner,
persistencia y sistema de evidencias. No hay motores paralelos.

### 1. Manual — interacción directa con agentes
En **Centro de control**, elegís un agente y le enviás una instrucción: se ejecuta en el
runtime real de OpenCode, persiste historial/sesión y podés continuar la sesión o cancelar
la tarea. Ejemplo: pedirle a `test-executor` que corra una verificación puntual y revisar
su salida y evidencia en el historial de tareas.

### 2. Visual — gestión completa desde el navegador
El flujo central de QANTERA recorre, en el Dashboard:

**Proyecto → Aplicación → Entorno → Suite → Casos → Ejecución → Resultados → Evidencias → Insights**

- Proyectos dinámicos creados desde la web (M-42.2), aplicaciones y entornos (M-42.1).
- Suites y casos con pasos, asignados, dependencias y comentarios (M-42.3/M-44).
- Ejecución real con el runner (M-27 vía M-30), evidencias y reportes descargables.
- **Insights de calidad** por aplicación/entorno/suite con tendencias y flakiness (M-42.4).

### 3. Autónomo — objetivo delegado a `qa-lead`
Entregás un objetivo (con tareas delegadas opcionales) y `qa-lead` planifica, delega a
especialistas según capacidades **declaradas**, ejecuta en el runtime real, supervisa y
consolida el resultado con evidencia. El seguimiento en vivo (plan, tareas runtime,
sesiones, bloqueos/aprobaciones, resultado consolidado) se ve en Centro de control y
Workspace (con actividad SSE, archivos y resolución de aprobaciones). Ejemplo:
“Coordiná una revisión QA breve y resumí el plan” → qa-lead + especialistas ejecutan y
dejan resultados/evidencias persistidas, sobrevivientes a recargar la página.

---

<a name="arquitectura"></a>
## Arquitectura

```mermaid
flowchart TB
    U[Usuario / qa-lead] --> DASH[Dashboard + Workspace<br/>SPA sin framework]
    DASH --> API[API central M-31<br/>RBAC · sesiones · auditoria]
    API --> ORQ[Orquestador M-26<br/>misiones, plan, delegacion]
    API --> PIPE[Pipeline M-30<br/>politicas, quality gates]
    ORQ --> RT[AgentRuntime M-41<br/>OpenCode CLI, spawn sin shell]
    PIPE --> RUN[Runner M-27<br/>Playwright real]
    RUN --> APP[Aplicacion objetivo]
    RT --> AG[qa-lead + 15 especialistas]
    API --> OBS[Observabilidad M-29<br/>eventos, tendencias, alertas M-35]
    PIPE --> OBS
    API --> STORE[(Stores por proyecto<br/>JSON: memoria, trazas,<br/>misiones, suites, vault)]
    CORE[QA Core Python<br/>contratos JSON Schema + preflight] --> RUN
```

**Responsabilidades y fronteras**

- **QA Core (`qa/`, Python):** contratos verificables por máquina (JSON Schemas + validador), pre-flight ejecutable y utilidades de reporte. Decide y valida; no ejecuta navegadores.
- **Agentes (`.opencode/agents/`):** prompts con responsabilidades y permisos declarados. Ejecutan vía OpenCode CLI; no se autoasignan capacidades que no tienen.
- **Skills (`.opencode/skills/`):** procedimientos reutilizables que los agentes cargan bajo demanda (ver [Skills](#skills)).
- **AgentRuntime (M-41):** único camino de ejecución de agentes: proceso hijo `shell:false`, entorno sin secretos heredados, TMP por tarea, timeout/cancelación, redacción de prompts y salidas.
- **Orquestador (M-26):** misiones con plan, tareas, dependencias, presupuestos, aprobaciones y consolidación. `qa-lead` coordina; los especialistas ejecutan.
- **Runner (M-27) y Pipeline (M-30):** el runner CLI ejecuta manifiestos de suite con Playwright; M-30 envuelve eventos→políticas→orquestación→quality gates, sin ser un segundo runner.
- **Adapters:** librería técnica para skills/tests (implementación única por familia desde M-45.2). La vía conectada real es **descriptor + probe** (ver [Integraciones](#integraciones)).
- **API (M-31):** única puerta de acceso: autentica, autoriza por permiso y proyecto, valida, audita y delega. No reimplementa motores.
- **Dashboard/Workspace (M-32/M-33):** SPA sin framework que solo consume la API; el token vive en memoria del navegador.
- **Persistencia (M-10):** un store JSON por proyecto (aislamiento); sin base de datos. Una instancia por root.
- **Observabilidad (M-29/M-35):** eventos, métricas, tendencias, flakiness y alertas; las ejecuciones M-30 alimentan M-29 desde M-45.2.

---

<a name="equipo"></a>
## Equipo multiagente

16 agentes definidos en `.opencode/agents/`: **1 coordinador primario y 15 especialistas**.
La selección usa las capacidades **declaradas** en cada definición (work types, skills,
herramientas y permisos); ningún agente se autoasigna capacidades que no tiene.

| Agente | Tipo | Responsabilidad |
|---|---|---|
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

<a name="skills"></a>
## Skills

Las **17 Skills** en `.opencode/skills/<nombre>/SKILL.md` son procedimientos reutilizables
que OpenCode pone a disposición de los agentes. Cada agente dueño referencia su skill en
su prompt (verificación automática en tests). No son código ejecutable por sí mismas:
guían método, formatos de salida y criterios de evidencia.

| Skill | Para qué |
|---|---|
| `pre-flight` | Verificar condiciones previas (target, credenciales, tools, datos) y devolver READY/BLOCKED con causas |
| `test-design` | Diseñar casos funcionales, negativos, de borde y de regresión con resultados esperados claros |
| `test-strategy` | Estrategia basada en riesgo, capas de cobertura y criterios de entrada/salida |
| `requirements-analysis` | Analizar historias/requisitos: testabilidad, ambigüedad, huecos y conflictos |
| `exploratory-testing` | Exploración guiada por riesgo (observación/hipótesis/evidencia/conclusión) |
| `playwright-qa` | Ejecutar y validar tests Web/PWA con Playwright capturando evidencia |
| `api-testing` | Ejecutar/validar requests HTTP (status, headers, payloads) con evidencia |
| `accessibility-testing` | Auditoría WCAG automática (M-09) + manual (teclado, foco, semántica, contraste) |
| `performance-testing` | Chequeos medibles de rendimiento/carga/resiliencia con baselines y umbrales |
| `security-testing` | Revisiones autorizadas SAST/DAST/API/dependencias con payloads seguros |
| `bug-analysis` | Clasificar cada FAIL antes de confirmar bugs, con reproducibilidad y evidencia |
| `root-cause-analysis` | Hipótesis competidoras, reproducibilidad y salidas `INSUFFICIENT_EVIDENCE` explícitas |
| `contract-validation` | Correr el validador ejecutable de contratos como gate, sin transformar resultados |
| `test-data` | Identificar/validar datos de prueba y su trazabilidad; detectar faltantes/inválidos |
| `regression` | Planificar regresiones con datos históricos y riesgo; exige evidencia actual |
| `retest` | Re-ejecutar tras un fix registrando bug/caso/resultado/evidencia y estado del fix |
| `error-handling` | Patrones de reporte, recuperación y escalación de errores sin perder evidencia |

**Cómo agregar una Skill de forma segura:** (1) crear `.opencode/skills/<nombre>/SKILL.md`
con frontmatter `name`/`description`; (2) nombrar al agente dueño y referenciar la skill
en su prompt; (3) mantenerla desacoplada del runtime (instrucciones, no ejecución);
(4) verificar con `npm run health:check` y los tests de auditoría de agentes/skills.

---

<a name="modulos"></a>
## Módulos y evolución

Evolución por etapas (detalle módulo a módulo en [`ESTADO-REAL-PROYECTO.md`](ESTADO-REAL-PROYECTO.md) y [`ROADMAP-MAESTRO.md`](ROADMAP-MAESTRO.md)):

| Etapa | Módulos | Hito |
|---|---|---|
| Núcleo y contratos | M-01–M-06 | QA Core (Python), runner base (M-03), auto-healing (M-05), verificación de datos (M-06) |
| Inteligencia y análisis | M-07–M-25 | Matriz de navegadores, visual/a11y, contexto por proyecto (M-10), memoria/conocimiento, selección, métricas, diagnóstico e integraciones |
| Orquestación autónoma | M-26–M-30 | Orquestador M-26, runner E2E (M-27), generación M-28, observabilidad M-29, pipeline CI/CD local (M-30) |
| Plataforma visual | M-31–M-33 | API central, Dashboard y Workspace |
| Seguridad y calidad continua | M-34–M-37 | Administración/seguridad, alertas, evaluación de agentes, auditoría y trazabilidad |
| Enterprise y hardening | M-38–M-40.5 | Conectores con vault cifrado, claves/OIDC/CSP, validación operativa y auditoría visual |
| Runtime real | M-41.x | Centro de control: manual/visual/autónomo contra OpenCode real (cierre M-41.3.1) |
| Producto visual | M-42.x | Identidad QANTERA, proyectos dinámicos, aplicaciones/entornos, suites/casos ejecutables |
| Enterprise readiness | M-43 | Revocación de claves, OIDC cliente PKCE, TLS opcional, backup/restore |
| Producto inteligente | M-44.x | Studio QA, recomendaciones/consistencia, generación, conocimiento desde ejecuciones |
| Consolidación | M-45.x | Baseline versionada, CLI→M-30 cableado, eventos M-29, adaptadores unificados, primer CI remoto verde |

---

<a name="stack"></a>
## Stack técnico

| Componente | Tecnología real |
|---|---|
| Runtime | Node.js **24.21** · npm **11.19** · Python **3.12** (QA Core/preflight) |
| Lenguaje | TypeScript **5.9** (API, Dashboard, runner, pipeline — solo stdlib en producción) |
| E2E | Playwright Test **1.64** (Chromium/Firefox/WebKit) |
| Agentes | OpenCode CLI (modelos declarados por agente en `.opencode/agents/`) |
| Dashboard | SPA sin framework (TypeScript + DOM), CSP estricta |
| API | Node `http`/`https` stdlib, JSON versionado `/api/v1`, SSE de eventos |
| Persistencia | Archivos JSON por proyecto (sin base de datos); SQLite solo vía adapter de verificación de datos |
| CI | GitHub Actions (`.github/workflows/ci.yml`) + pipeline local M-30 |

---

<a name="instalacion"></a>
## Instalación y primeros pasos

**Prerrequisitos:** Node 24 + npm 11 + Python 3.12. Opcional pero recomendado: OpenCode CLI
autenticado (solo para modos con agentes) y navegadores Firefox/WebKit (solo tests de matriz).

```bash
git clone https://github.com/fran1399/AGENTE-QAA.git
cd AGENTE-QAA
npm ci
npx playwright install chromium   # + firefox webkit solo si/cuando corras la matriz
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
npm run api:serve       # http://127.0.0.1:3000 — registra M-30 automaticamente
npm run dashboard:serve # http://127.0.0.1:3100
```

En el Dashboard ingresá la URL de la API y tu token (vive solo en memoria de la pestaña).
El CLI de API levanta el pipeline M-30 desde `automation/pipeline/projects.json`
(`--pipeline-config` para otra ruta; `--allow-unsigned-local` solo desarrollo local).

**Verificación rápida:** `npm run health:check` y `npm run test:smoke`.
**Variables de entorno:** ver [Stack](#stack) / `docs/M45-BASELINE.md` (nombres, nunca valores):
`QAA_INTEGRATION_MASTER_KEY`, `QAA_PIPELINE_CONFIG`, `OPENCODE_BIN` (opcionales según despliegue).

---

<a name="comandos"></a>
## Comandos útiles

Todos existen en `package.json` (verificado):

| Grupo | Comando |
|---|---|
| Instalación | `npm ci` · `npx playwright install chromium` |
| Desarrollo | `npm run typecheck` · `npm run build:runner` · `npm run build:pipeline` · `npm run build:api` · `npm run build:dashboard` |
| Tests | `npm test` (suite completa) · `npm run test:smoke` · `npm run test:browsers` · `npm run test:integration` (Python) |
| API | `npm run api:serve` · `node automation/.dist/api/cli.js --hash-token <token>` |
| Dashboard | `npm run dashboard:serve` |
| Runner | `npm run suite -- --suite <id> [--tc <id>] [--out <dir>] [--junit]` · `npm run demo` · `npm run suite:demo-web:matrix` |
| Pipeline | `npm run pipeline:local` · `npm run pipeline:full` |
| Agentes/entorno | `npm run health:check` · `npm run verify:env` · `npm run audit:repo` |
| Backup | `node automation/scripts/backup-restore.mjs backup|verify|restore …` (ver `docs/M43-DISASTER-RECOVERY.md`) |

---

<a name="integraciones"></a>
## Integraciones

**Canal real de conexión:** descriptores M-25 + probes TCP/HTTP del servicio Enterprise
(timeout + reintentos, credenciales solo en vault cifrado). Las clases adaptadoras en
`automation/runner/adapters/` son librería para skills/tests (implementación única por
familia desde M-45.2), no una segunda vía de conexión.

| Conector | Familia/probe | Estado real |
|---|---|---|
| jira-xray | HTTP (escritura con aprobación) | Implementado; **sin autenticar** externamente |
| gitlab | HTTP | Implementado; **sin autenticar** |
| figma | HTTP | Implementado; **sin autenticar** |
| cloudwatch | HTTP/TCP según config | Implementado; **sin autenticar** |
| database-postgresql / mysql / mariadb / sqlserver / mongodb | TCP host:puerto (probe de red, no de credenciales de aplicación) | Implementados; **sin autenticar** |
| github-actions | Provider local (probe sin red, `verified:false`) | Implementado; ejecución remota vía CI de este repo, **no** vía conector |

Ningún conector se declara operativo por su adapter o por tests locales: hacen falta
credenciales de mínimo privilegio de un servicio autorizado, `testConnection` con
`verified:true` y una operación real registrada (ver `docs/M43-INTEGRATIONS.md`).

---

<a name="seguridad"></a>
## Seguridad y gobernanza

- **RBAC y aislamiento:** permisos por ruta + políticas M-34 (deny/aprobación), scope por
  proyecto en el servidor, auditoría de cada operación (`request_id`, decisión, riesgo, duración).
- **Secretos:** API keys solo como hash SHA-256; vault enterprise AES-256-GCM con
  rotación y revocación guardada; los agentes **no heredan** secretos del entorno del
  servidor (scrubbing M-43) y trabajan en un TMP propio por tarea (M-45.3).
- **Runtime:** spawn sin shell, timeouts/cancelación, redacción de prompts/salidas,
  presupuestos y aprobaciones humanas para acciones sensibles.
- **Transporte/navegador:** TLS opcional en API/Dashboard (HSTS solo sobre TLS), CSP
  estricta del Dashboard, CORS por allow-list, rate limiting, token solo en memoria.
- **Límites honestos (no resueltos):** **proveedor Docker fail-closed implementado pero aislamiento real NOT VERIFIED (sin daemon en el entorno)** (Docker/VM
  pendiente; el agente corre como el usuario del servidor y su confinamiento depende del
  allowlist de herramientas de OpenCode), sin KMS/HSM externo, sin IdP/SSO/MFA interactivo
  (flujo OIDC+PKCE integrado y probado contra IdP local firmado; login interactivo contra IdP real pendiente), sin conectores autenticados.

---

<a name="reportes"></a>
## Reportes y evidencia

Cada ejecución real produce artefactos verificables en disco:

- `report.json` (resultados por caso) y `report.html` derivado — lectura humana y para herramientas.
- `execution_trace.json` (trazas por caso), capturas y videos según política de captura.
- `junit.xml` **opt-in** (`--junit` en el runner / matriz) para CI externo.
- Evidencia persistida por proyecto: logs, screenshots, trazas y reportes enlazados desde
  el detalle de ejecución (con descarga autorizada por proyecto).

**Interpretación de resultados**

| Valor | Significado |
|---|---|
| `PASS` | El caso cumplió su resultado esperado **con evidencia** adjunta y verificable |
| `FAIL` | El caso no cumplió lo esperado **con evidencia**; requiere Failure Classification (`FAIL ≠ APP_BUG`) |
| `BLOCKED` | No pudo verificarse (precondición, datos o entorno ausentes) — nunca cuenta como PASS |
| `SKIPPED` / `ERROR` | No ejecutado / error de infraestructura; se reportan separados del fallo funcional |
| `NOT VERIFIED` | Capacidad o integración sin evidencia externa suficiente — se declara así, sin fingir cobertura |

---

<a name="estado-actual"></a>
## Estado actual y limitaciones

**Verificado hoy**

- Suite local M-45.9: serial **651/651 PASS** (12.3m); paralela **651/651 PASS** en segundo intento (5.5m; primer intento con 646 PASS + 1 flake de infraestructura Firefox M-07, aislado PASS + 4 no ejecutados). Histórico: serial 651/651 (M-45.8.3); último cierre paralelo limpio 649/649 (M-45.7.6); pasada M-45.8.4: 645 PASS + 3 bloqueados por cuota 429. Ver `docs/M459-FINAL-REPORT.md`.
- **CI remoto en verde** en GitHub Actions (job determinista): corridas
  [49468288889](https://github.com/fran1399/AGENTE-QAA/actions/runs/49468288889),
  [49469599676](https://github.com/fran1399/AGENTE-QAA/actions/runs/49469599676) y
  [49988558125](https://github.com/fran1399/AGENTE-QAA/actions/runs/49988558125) (M-45.9, sobre `36b1365`).
- Baseline publicada en `main`: `a486c14` + `73ca6c5` + `e96e438`; baseline M-45.7.1→M-45.8.5 en `2164d0d` + `119f05a` + `36b1365` (M-45.9).

**Implementado con limitaciones**

- Agentes: proveedor Docker fail-closed implementado (sin daemon aqui); por defecto modo local explicito no aislado (env scrubbing +
  TMP por tarea); sin límites de CPU/memoria/red del SO.
- **Proveedor LLM free-tier** como dependencia de los modos manual/autónomo: cuota y
  latencia variables (hubo ventana de degradación a ~330s/llamada el 2026-12-14).
- El job CI `autonomous` requiere secreto `QAA_LLM_API_KEY` y **no está verificado**.
- Tendencias M-29 por caso dependen de eventos emitidos por el pipeline (conectados en M-45.2;
  sin ejecuciones nuevas figuran correctamente en cero/`INSUFFICIENT`).

**Pendiente / no verificado externamente**

- KMS/HSM externo, IdP OIDC interactivo + MFA, autenticación real de los 10 conectores,
  certificado TLS de CA y proxy desplegado, pentest externo.
- Multiinstancia: los stores son archivos por proceso (una instancia por root).

> En consecuencia, QANTERA **no debe considerarse production-ready** todavía:
> es una plataforma localmente completa y con CI remoto determinista en verde,
> a la espera de las validaciones externas de la sección anterior.

---

<a name="documentacion"></a>
## Documentación

| Documento | Para qué |
|---|---|
| [`ESTADO-REAL-PROYECTO.md`](ESTADO-REAL-PROYECTO.md) | Estado maestro por módulo (fuente de verdad operativa) |
| [`ROADMAP-MAESTRO.md`](ROADMAP-MAESTRO.md) | Roadmap y próximos pasos |
| [`docs/M45-BASELINE.md`](docs/M45-BASELINE.md) | Baseline reproducible (versiones, comandos, entorno) |
| [`docs/M4561-FINAL-REPORT.md`](docs/M4561-FINAL-REPORT.md) | Publicación baseline y primer CI remoto |
| [`docs/M45-FINAL-REPORT.md`](docs/M45-FINAL-REPORT.md) | Consolidación M-45 (CLI→M-30, eventos, adaptadores) |
| [`docs/QAANTERA-CONSOLIDATION-AUDIT.md`](docs/QAANTERA-CONSOLIDATION-AUDIT.md) | Auditoría integral M-45.0 |
| [`docs/M44-FINAL-REPORT.md`](docs/M44-FINAL-REPORT.md) · [`docs/M43-FINAL-REPORT.md`](docs/M43-FINAL-REPORT.md) | Cierres M-44 (PARTIAL→recuperación M-44.1) y M-43 |
| [`docs/AUTOMATION-ARCHITECTURE.md`](docs/AUTOMATION-ARCHITECTURE.md) · [`docs/PLATFORM-ADAPTERS.md`](docs/PLATFORM-ADAPTERS.md) | Arquitectura y adapters |
| [`docs/API-M31.md`](docs/API-M31.md) · [`docs/DASHBOARD-M32.md`](docs/DASHBOARD-M32.md) · [`docs/WORKSPACE-M33.md`](docs/WORKSPACE-M33.md) | API, Dashboard, Workspace |
| [`docs/M43-DEPLOYMENT.md`](docs/M43-DEPLOYMENT.md) · [`docs/M43-DISASTER-RECOVERY.md`](docs/M43-DISASTER-RECOVERY.md) · [`docs/M43-REVERSE-PROXY.example.conf`](docs/M43-REVERSE-PROXY.example.conf) | Despliegue, backup/restore, proxy TLS de ejemplo |
| [`docs/M43-INTEGRATIONS.md`](docs/M43-INTEGRATIONS.md) · [`docs/M43-SECURITY.md`](docs/M43-SECURITY.md) | Estado de integraciones y seguridad |
| [`docs/M456-CI-STRATEGY.md`](docs/M456-CI-STRATEGY.md) | Estrategia CI (jobs, secretos, partición LLM) |
| [`docs/AGENT-CATALOG.md`](docs/AGENT-CATALOG.md) · [`docs/SKILL-CATALOG.md`](docs/SKILL-CATALOG.md) · [`docs/AGENT-SKILL-MATRIX.md`](docs/AGENT-SKILL-MATRIX.md) | Inventarios de agentes y skills |
| [`docs/AGENT-CONTRACTS.md`](docs/AGENT-CONTRACTS.md) · [`docs/CONTRACTS-VALIDATION.md`](docs/CONTRACTS-VALIDATION.md) | Contratos del QA Core |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Guía de contribución |

---

<a name="roadmap"></a>
## Roadmap

Según [`ROADMAP-MAESTRO.md`](ROADMAP-MAESTRO.md) (sin módulos aprobados nuevos):

1. **Job autónomo remoto:** provisionar `QAA_LLM_API_KEY` (y mapeo de modelos) y verificar el job `autonomous` por dispatch manual.
2. **Verificar el sandbox Docker** contra un daemon real (construir la imagen `qantera/agent-runtime` y correr la suite m4571 contra Docker).
3. **Externos mínimos verificables:** 1 KMS, 1 IdP OIDC real con login, 2–3 conectores autenticados con evidencia, TLS de CA detrás del proxy.
4. Recién entonces reevaluar `READY FOR CANDIDATE`. M-46 solo con nueva autorización.

---

<a name="contribucion"></a>
## Contribución y licencia

Ver [`CONTRIBUTING.md`](CONTRIBUTING.md) para agregar agentes, skills y módulos.
Licencia **MIT** — ver [`LICENSE`](LICENSE).

---

## English summary

QANTERA is an evidence-first, multi-agent AI Quality Engineering platform: a Python QA Core
(contracts/preflight), specialized OpenCode agents coordinated by `qa-lead`, a real
Playwright runner and M-30 pipeline behind a versioned API, and a visual Dashboard/Studio
for projects, suites, cases, executions, evidence and insights. Locally verified
(651 tests; serial 651/651 PASS, parallel gated by the free LLM provider quota) and published with green GitHub Actions CI for the
deterministic suite. Honest pending items: Docker sandbox provider implemented but real container isolation not yet verified (no daemon here), no external
KMS/IdP/connector authentication verified, and the remote autonomous CI job still
requires a provider secret. See [Estado actual y limitaciones](#estado-actual).
