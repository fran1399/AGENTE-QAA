![QANTERA — AI Quality Engineering Platform](docs/assets/banner.svg)

# QANTERA

**AI Quality Engineering Platform** · Versión **1.0.0** · Identificador técnico `AGENTE-QAA`

[![Versión](https://img.shields.io/badge/version-1.0.0-0ea5e9?style=flat-square)](RELEASE_NOTES.md)
[![Licencia](https://img.shields.io/badge/license-MIT-22c55e?style=flat-square)](LICENSE)
[![Node](https://img.shields.io/badge/Node-24.x-339933?style=flat-square)](package.json)
[![Playwright](https://img.shields.io/badge/Playwright-1.64-2EAD33?style=flat-square)](https://playwright.dev/)

**Planificá, ejecutá y validá calidad con IA y automatización real.** QANTERA convierte un pedido en lenguaje natural en un trabajo de QA trazable: interpreta el alcance, diseña las pruebas, las ejecuta con Playwright cuando corresponde y entrega resultados respaldados por evidencia.

[Qué es](#qué-es-qantera) · [Capacidades](#capacidades) · [Flujo](#flujo-de-trabajo) · [Instalación](#instalación) · [Primera tarea](#tu-primera-tarea-qa) · [Resultados](#cómo-interpretar-los-resultados) · [Documentación](#documentación)

---

## Qué es QANTERA

QANTERA es una plataforma de **AI Quality Engineering** para equipos que necesitan respuestas confiables sobre la calidad de su software, no solo la salida de una herramienta. Un asistente en lenguaje natural, un equipo de agentes especializados, un runner real de Playwright y un Dashboard web comparten el mismo backend, la misma evidencia y las mismas reglas de validación.

### Qué resuelve

En QA asistido por IA es fácil confundir «la herramienta corrió» con «la prueba pasó», o declarar un defecto sin evidencia suficiente. QANTERA separa en todo momento **lo pedido, lo planificado, lo ejecutado, lo obtenido y lo validado**, y exige evidencia para confirmar cualquier resultado.

### Para quién es

- **Equipos de QA y líderes de calidad** que necesitan ordenar pedidos, planes, pruebas y evidencia en un solo lugar.
- **Equipos de desarrollo y producto** que quieren saber qué se probó, qué falló, por qué y qué conviene hacer ahora.
- **Organizaciones con varios proyectos y equipos** que requieren roles, aislamiento de datos y trazabilidad de cada operación.

![Inicio del Dashboard de QANTERA](docs/assets/product-home.png)

*Inicio del Dashboard: proyecto activo, accesos a Nuevo trabajo, Asistente IA, Mis trabajos, Resultados, Evidencias y estado real del proyecto.*

---

## Capacidades

| Capacidad | Qué aporta |
|---|---|
| **Asistente IA persistente** | Pedidos en lenguaje natural con revisión previa, ejecución real y conversaciones guardadas en el servidor por proyecto, organización y usuario para retomarlas después. |
| **Coordinación multiagente** | Agentes especializados de QA trabajan sobre un plan común: análisis, riesgos, diseño, datos, ejecución, análisis de fallos y revisión independiente. |
| **Automatización Web y API** | Runner Playwright real con pre-flight obligatorio, suites y casos reutilizables, matriz Chromium/Firefox/WebKit, auto-healing configurable y reportes por corrida. |
| **Evidencia y trazabilidad** | Cada resultado enlaza reportes, capturas, trazas y artefactos por proyecto; la trazabilidad conecta requisitos, casos y resultados. |
| **Resultados comprensibles** | El Dashboard muestra primero qué pasó, los hallazgos y los próximos pasos, y deja el detalle técnico a un clic. |
| **Calidad y observabilidad** | Métricas, tendencias, flakiness, insights por aplicación, entorno y suite, y alertas sobre datos reales del proyecto. |
| **Seguridad y administración** | API keys con hash SHA-256, roles y permisos, aprobaciones humanas, auditoría de operaciones, organizaciones, equipos e invitaciones multi-tenant. |
| **Operación** | Pipeline local de calidad, API versionada `/api/v1` con SSE, respaldo y restauración con manifiestos SHA-256, y sandbox Docker fail-closed cuando hay daemon disponible. |
| **Integraciones Enterprise** | Catálogo de conectores (Jira/Xray, GitLab, Figma, CloudWatch, GitHub Actions y bases de datos) con vault cifrado; las conexiones externas todavía no están autenticadas ni verificadas contra servicios reales. |

---

## Flujo de trabajo

**SOLICITUD → ANÁLISIS → PLANIFICACIÓN → DISEÑO → EJECUCIÓN → VALIDACIÓN → RESULTADOS**

![Flujo de trabajo de QANTERA](docs/assets/flow-qantera.svg)

| Etapa | Qué ocurre | Dónde lo ves |
|---|---|---|
| **01 · Solicitud** | Contás qué querés revisar o ejecutar, en lenguaje natural o con la guía paso a paso de Nuevo trabajo. | Inicio · Asistente IA · Nuevo trabajo |
| **02 · Análisis** | Se acota el alcance, se identifican requisitos y riesgos y se detectan datos faltantes. Si falta una condición indispensable, el trabajo queda `BLOCKED` en lugar de inventar datos. | Asistente IA · Mis trabajos |
| **03 · Planificación** | Se define la estrategia, las prioridades y las dependencias entre tareas. | Mis trabajos |
| **04 · Diseño** | Se preparan casos, datos de prueba y el pre-flight que confirma que el entorno puede ejecutarse. | Mis trabajos · Resultados |
| **05 · Ejecución** | El runner real ejecuta pruebas Web y API; cada caso deja reporte, captura o traza cuando corresponde. | Mis trabajos · Evidencias |
| **06 · Validación** | Se revisa críticamente la evidencia y se clasifican los fallos antes de confirmar un bug: un `FAIL` no es automáticamente un bug de la aplicación. | Resultados · Evidencias |
| **07 · Resultados** | Se presenta una conclusión clara con hallazgos, próximos pasos y acceso a la evidencia. | Resultados · Evidencias |

---

## Instalación

### Requisitos

- **Node.js 24.x** y **npm 11.x**.
- **Python 3.12** para el QA Core y la verificación de entorno.
- **Git**.
- Navegador **Chromium** de Playwright; Firefox y WebKit solo son necesarios para la matriz de navegadores.
- **OpenCode CLI autenticado** para los trabajos que usan agentes. El runner de suites puede ejecutarse sin agentes.

### Puesta en marcha

```bash
# 1. Clonar el repositorio
git clone https://github.com/fran1399/AGENTE-QAA.git
cd AGENTE-QAA

# 2. Instalar dependencias y el navegador principal
npm ci
npx playwright install chromium

# 3. Verificar el entorno, compilar y validar la instalación
npm run verify:env
npm run typecheck
npm run build:runner && npm run build:pipeline && npm run build:api && npm run build:dashboard
npm run health:check
```

**Verificación opcional:** `npm run test:smoke` valida la infraestructura de pruebas; `npm run demo` ejecuta las suites demo Web y API reales contra una aplicación local aislada (sin red externa) y deja reportes en `automation/.runs/`.

### Levantar la API y el Dashboard

```bash
# 1. Crear la configuración local de la API (archivo ignorado por git)
cp automation/api/api.config.example.json automation/api/api.config.json

# 2. Generar el hash SHA-256 de tu token local (el token en claro no se guarda)
node automation/.dist/api/cli.js --hash-token TU_TOKEN_LOCAL
```

> En Windows podés usar `Copy-Item automation/api/api.config.example.json automation/api/api.config.json` en lugar de `cp`.

Editá `automation/api/api.config.json`: pegá el hash generado en `auth.keys[0].token_sha256` y ajustá la API key local. La configuración de ejemplo trae el rol `viewer`, que es de solo lectura; para crear y ejecutar trabajos usá `lead` (o `admin`):

```json
{
  "key_id": "KEY-LOCAL-DEV",
  "token_sha256": "<hash generado>",
  "subject": "dev-local",
  "roles": ["lead"],
  "projects": ["PROJ-DEMO-QAA"]
}
```

Luego levantá ambos servicios, cada uno en su propia terminal:

```bash
npm run api:serve -- --allow-unsigned-local   # API local en http://127.0.0.1:3000
npm run dashboard:serve                       # Dashboard en http://127.0.0.1:3100
```

La API registra automáticamente el pipeline local configurado en `automation/pipeline/projects.json`. `--allow-unsigned-local` habilita eventos locales sin firma para poder iniciar ejecuciones de pruebas desde el Dashboard en desarrollo local; usalo solo en local. Para cambiar la configuración del pipeline pasá `--pipeline-config` al mismo CLI.

**Variables opcionales:** [`.env.example`](.env.example) documenta las variables disponibles (por ejemplo `OPENCODE_BIN` si el ejecutable de OpenCode no está en el `PATH`). Los procesos leen las variables del entorno de tu shell; no cargan un archivo `.env` automáticamente. Nunca guardes tokens en claro en archivos versionados.

---

## Tu primera tarea QA

Con la API y el Dashboard en marcha:

1. **Ingresá al Dashboard.** Abrí `http://127.0.0.1:3100`. Si la URL de la API no aparece cargada, abrí **Configuración avanzada de conexión** y usá `http://127.0.0.1:3000`; elegí **API key** e ingresá tu token local. El token vive solo en memoria de la pestaña: al recargar hay que volver a ingresarlo. También existe acceso con usuario y contraseña si configurás usuarios.
2. **Elegí el proyecto activo** en el selector superior, por ejemplo `Demo QAA · PROJ-DEMO-QAA`.
3. **Pedí un trabajo.** Desde **Inicio** tenés dos caminos:
   - **Asistente IA:** abrí **Abrir Asistente IA**, creá una **Nueva conversación** y escribí el pedido —por ejemplo, «Revisá la calidad de este proyecto y resumí los problemas encontrados.»—. Usá **Revisar pedido** para confirmar proyecto, responsable e instrucción antes de **Ejecutar**. El avance aparece en **Actividad de la conversación** y podés retomar el hilo desde **Conversaciones anteriores**. Cada conversación procesa un pedido por vez.
   - **Nuevo trabajo:** guía paso a paso. Elegí qué querés hacer (trabajo coordinado, ejecución de pruebas, evaluar calidad, revisar cobertura de requisitos o delegar una tarea a un agente), completá objetivo y prioridad, revisá el resumen y confirmá.
4. **Seguí el trabajo** en **Mis trabajos**: estado, etapas y detalle de cada trabajo.
5. **Leé el resultado** en **Resultados** (qué pasó, hallazgos y próximos pasos) y revisá **Evidencias** (archivos y pruebas agrupados por trabajo, con vista previa y descarga autorizada).
6. **Ajustá tu experiencia** en **Configuración**: modo Simple o Avanzado, apariencia y estado seguro de la plataforma. Las credenciales nunca se muestran.

> Para los trabajos que usan agentes, OpenCode CLI debe estar instalado y autenticado con un proveedor de modelos disponible. La cuota y la latencia del proveedor pueden variar.

---

## Cómo interpretar los resultados

| Valor | Significado |
|---|---|
| **PASS** | El caso cumplió el resultado esperado y tiene evidencia asociada. |
| **FAIL** | El caso no cumplió lo esperado con evidencia. Requiere clasificación antes de confirmar un bug. |
| **BLOCKED** | No pudo verificarse por una precondición, un dato o un entorno ausente. Nunca cuenta como `PASS`. |
| **SKIPPED** | No se ejecutó. Se informa separado del resultado funcional. |
| **ERROR** | Error de infraestructura durante la ejecución. |
| **NOT VERIFIED** | Capacidad o integración sin evidencia externa suficiente. Se declara explícitamente. |

Un `FAIL` no equivale automáticamente a un bug de la aplicación (`FAIL ≠ APP_BUG`): antes se clasifica como `APP_BUG`, `TEST_DATA`, `TEST_INFRASTRUCTURE`, `BLOCKED` o `INSUFFICIENT_EVIDENCE`. La regla de la plataforma es simple: **sin evidencia no hay resultado confirmado** (`NO EVIDENCE = NO CONFIRMED RESULT`).

Cada ejecución real deja artefactos en disco: `report.json` y `report.html`, `execution_trace.json`, capturas y trazas según la política de captura y, de forma opt-in, `junit.xml`.

---

## Funciones avanzadas

- **Runner y matriz de navegadores:** `npm run demo` ejecuta las suites demo Web y API; `npm run suite -- --suite SUITE-demo-qaa-web --out automation/.runs/suite-web --junit` corre una suite puntual con exportación JUnit XML opcional; `npm run demo:matrix` recorre Chromium, Firefox y WebKit.
- **Auto-healing:** modos `OFF`, `OBSERVE` y `HIGH_CONFIDENCE` mediante `QAA_AUTOHEAL_MODE`. En `OBSERVE` los candidatos se registran pero no se usan; en `HIGH_CONFIDENCE` la sustitución se aplica solo con criterios estrictos.
- **Pipeline local de calidad:** `npm run pipeline:local` y `npm run pipeline:full` procesan eventos, políticas, gates de calidad y reintentos con la configuración de `automation/pipeline/projects.json`.
- **API versionada:** `/api/v1` con autenticación Bearer, RBAC por rol y proyecto, rate limiting, SSE de eventos y especificación OpenAPI. El CLI admite `--hash-token`, `--pipeline-config` y `--allow-unsigned-local` (solo desarrollo local).
- **Organizaciones y equipos:** organizaciones, miembros, invitaciones con aceptación y revocación, y roles `viewer`, `tester`, `lead` y `admin`. La entrega de correo de invitaciones figura como `NOT_CONFIGURED`.
- **Observabilidad e insights:** eventos, métricas, tendencias, flakiness, alertas e insights por aplicación, entorno y suite.
- **Integraciones Enterprise:** conectores con vault cifrado AES-256-GCM y probes con timeout y reintentos. Requieren credenciales reales de mínimo privilegio para pasar de `NOT_VERIFIED` a operativos; hoy ninguno está autenticado contra un servicio real.
- **Respaldo y recuperación:** `automation/scripts/backup-restore.mjs` con manifiestos SHA-256; los procedimientos están en la documentación de despliegue y recuperación.

---

## Estado de la versión y límites

**Versión 1.0.0 — release local / controlado.** QANTERA es apta para uso y evaluación local, pero **todavía no es production-ready**.

**Verificado en entorno local**

- Flujo completo del Asistente IA con coordinación multiagente real, ejecución de pruebas demo Web y API y evidencia persistida en disco.
- Conversaciones persistentes recuperables tras recargar, historial por usuario y proyecto, y seguimiento de trabajos.
- Organizaciones, equipos, invitaciones y control de acceso multi-tenant validados en vivo.
- Runner Playwright real, validaciones de cierre de la versión: typecheck, builds, health check, integración Python y validación de contratos QA.

**Pendiente o no verificado**

- Integraciones externas: **0/10 autenticadas y verificadas** contra servicios reales.
- Entrega de correo de invitaciones: `NOT_CONFIGURED`.
- Endurecimiento productivo: `QAA_INTEGRATION_MASTER_KEY`, TLS/reverse proxy, tokens productivos, KMS/HSM e IdP OIDC interactivo con MFA.
- CI remoto del commit de release: **sin verificación en verde**.
- Sandbox Docker: implementado fail-closed, no verificado en este entorno por ausencia de daemon; por defecto se usa el modo local explícito con limpieza de entorno y directorio temporal por tarea.
- Proveedor de modelos: los agentes dependen de la sesión de OpenCode y de modelos sujetos a cuota y latencia; el job autónomo de CI con `QAA_LLM_API_KEY` no está verificado.
- Persistencia: archivos JSON por proyecto, una instancia por raíz, sin base de datos.
- El E2E multimensaje encadenado no se ejecutó en vivo; los tests cubren el caso.

El detalle completo está en [RELEASE_NOTES.md](RELEASE_NOTES.md) y [ESTADO-REAL-PROYECTO.md](ESTADO-REAL-PROYECTO.md).

---

## Documentación

El índice completo está en [docs/README.md](docs/README.md).

| Tema | Documento |
|---|---|
| Notas de release, cambios y versión | [RELEASE_NOTES.md](RELEASE_NOTES.md) · [CHANGELOG.md](CHANGELOG.md) · [VERSION](VERSION) |
| Estado real y roadmap | [ESTADO-REAL-PROYECTO.md](ESTADO-REAL-PROYECTO.md) · [ROADMAP-MAESTRO.md](ROADMAP-MAESTRO.md) |
| Interfaz y modos de reporte | [Interfaz de uso](docs/getting-started/USER-INTERFACE.md) · [Reportes FAST/DETAIL](docs/getting-started/REPORT-MODES.md) |
| Arquitectura | [Automatización](docs/architecture/AUTOMATION-ARCHITECTURE.md) · [Adaptadores de plataforma](docs/architecture/PLATFORM-ADAPTERS.md) · [Colaboración entre agentes](docs/architecture/AGENT-COLLABORATION.md) |
| Agentes y skills | [Catálogo de agentes](docs/reference/AGENT-CATALOG.md) · [Catálogo de skills](docs/reference/SKILL-CATALOG.md) · [Matriz de capacidades](docs/reference/AGENT-SKILL-MATRIX.md) |
| Contratos y validación | [Contratos de agentes](docs/reference/AGENT-CONTRACTS.md) · [Validación de contratos](docs/development/CONTRACTS-VALIDATION.md) |
| Variables de entorno | [.env.example](.env.example) |
| API, Dashboard, Workspace, seguridad, despliegue y recuperación | [Índice de documentación](docs/README.md) |

---

## Contribución y licencia

Las contribuciones son bienvenidas. Antes de abrir un cambio, revisá [CONTRIBUTING.md](CONTRIBUTING.md) y verificá el entorno con `npm run health:check` y `npm run typecheck`.

QANTERA se distribuye bajo licencia **MIT**. Ver [LICENSE](LICENSE).

---

## English overview

**QANTERA** is an AI Quality Engineering platform that turns natural-language QA requests into traceable work: scope and risk analysis, test design, real Playwright Web/API execution, independent validation and evidence-backed results. Version 1.0.0 is a locally verified, controlled release; external integrations (0/10), invitation email delivery (`NOT_CONFIGURED`), production TLS/master-key hardening and remote CI for the release commit remain pending or unverified. See [RELEASE_NOTES.md](RELEASE_NOTES.md) and [docs/README.md](docs/README.md).
