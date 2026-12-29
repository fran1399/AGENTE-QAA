![QANTERA — AI Quality Engineering Platform](docs/assets/banner.svg)

# QANTERA

**AI Quality Engineering Platform** · Versión **1.0.0** · Identificador técnico `AGENTE-QAA`

[![Versión](https://img.shields.io/badge/version-1.0.0-0ea5e9?style=flat-square)](RELEASE_NOTES.md)
[![Licencia](https://img.shields.io/badge/license-MIT-22c55e?style=flat-square)](LICENSE)

Calidad de software con agentes especializados, automatización real y evidencia verificable. QANTERA organiza y ejecuta actividades de Quality Engineering desde una sola plataforma, combinando gestión visual con interacción conversacional inteligente.

[Qué es QANTERA](#qué-es-qantera) · [Problemas que resuelve](#problemas-que-resuelve) · [Dos formas de interactuar](#dos-formas-de-interactuar) · [Ecosistema de agentes](#ecosistema-de-agentes) · [Skills y capacidades](#skills-y-capacidades) · [Ejemplo de trabajo real](#ejemplo-de-un-trabajo-real) · [Instalación](#instalación-y-primeros-pasos) · [Documentación](#documentación-contribución-y-licencia)

---

## Qué es QANTERA

QANTERA es una plataforma de **AI Quality Engineering** que permite a equipos de calidad organizar, ejecutar y validar actividades de prueba de forma trazable. Combina tres elementos en un mismo entorno:

- **Agentes especializados**: perfiles de QA con responsabilidades claras que colaboran en el ciclo de trabajo.
- **Automatización real**: ejecución de pruebas Web y API con Playwright, generación de evidencias y reportes verificables.
- **Gestión centralizada**: panel interactivo para administrar trabajos, ejecuciones, resultados y evidencias, además de un chat conversacional para solicitar tareas en lenguaje natural.

El objetivo es que una solicitud de calidad se convierta en un trabajo concreto, ejecutado y respaldado por evidencia, sin depender de herramientas sueltas ni de afirmaciones sin soporte.

---

## Problemas que resuelve

| Situación sin QANTERA | Cómo ayuda QANTERA |
|---|---|
| Confundir «la herramienta corrió» con «la prueba pasó». | Separa lo pedido, lo planificado, lo ejecutado, lo obtenido y lo validado, exigiendo evidencia para cada resultado. |
| Declarar un defecto sin evidencia suficiente. | Cada `FAIL` pasa por una clasificación de fallos antes de confirmar un bug; `FAIL ≠ APP_BUG`. |
| Trabajar con pruebas sueltas y sin trazabilidad. | Conecta requisitos, casos de prueba, ejecuciones y evidencias por proyecto. |
| No saber qué se probó ni qué conviene hacer ahora. | El panel muestra resultados comprensibles con hallazgos y próximos pasos. |
| Datos de prueba inventados o no verificados. | El agente de datos de prueba valida la disponibilidad y usabilidad antes de la ejecución. |

---

## Dos formas de interactuar

QANTERA ofrece dos modalidades complementarias. Ninguna sustituye a la otra; se usan según el momento y el objetivo.

### A. Panel interactivo

El panel web permite gestionar visualmente la plataforma:

- **Trabajos**: iniciar, seguir y consultar el estado de cada trabajo de QA.
- **Ejecuciones**: ver qué se ejecutó, con qué política y con qué resultado.
- **Resultados**: interpretar lo que pasó, los hallazgos y los próximos pasos.
- **Evidencias**: explorar archivos y pruebas organizadas por trabajo, con vista previa y descarga autorizada.
- **Configuración**: ajustar preferencias, modo de experiencia (simple/avanzado) y consultar el estado seguro de la plataforma.

El panel es el punto de entrada para quien prefiere una interfaz gráfica y necesita una visión general del estado de calidad del proyecto.

### B. Chat conversacional con el agente

También es posible interactuar directamente con el agente mediante el chat:

- **Solicitar tareas de QA** en lenguaje natural, sin armar JSON ni conocer identificadores internos.
- **Dar instrucciones** sobre qué validar, revisar o ejecutar.
- **Realizar consultas** sobre el estado de trabajos, ejecuciones y evidencias.
- **Proporcionar contexto** adicional para que el agente acote el alcance.
- **Revisar avances** y continuar una conversación previa.
- **Solicitar análisis y resultados** respaldados por evidencia.

El chat guarda el historial por proyecto, organización y usuario, por lo que se puede retomar una conversación anterior y continuar el hilo de trabajo.

> Ambas modalidades comparten el mismo backend, la misma evidencia y las mismas reglas de validación. El panel no es la única interfaz, y el chat no es una función secundaria.

---

## Ecosistema de agentes

QANTERA cuenta con un equipo de agentes especializados, cada uno con una responsabilidad definida en el ciclo de calidad. La selección de agentes se hace de forma proporcional al alcance, la complejidad y el riesgo de cada tarea.

### Coordinación

| Agente | Responsabilidad |
|---|---|
| **QA Lead** | Coordina el sistema QA. Planifica, delega a los especialistas adecuados, consolida resultados y exige evidencia verificable sin asumir que sus propias conclusiones son correctas. |

### Análisis y estrategia

| Agente | Responsabilidad |
|---|---|
| **Test Strategist** | Define la estrategia de pruebas basada en riesgo: capas de cobertura, entornos y criterios de entrada y salida. |
| **Risk Analyst** | Identifica, evalúa y prioriza riesgos para dimensionar el esfuerzo de validación. |
| **Requirements Analyst** | Analiza historias y requisitos: detecta ambigüedades, huecos, conflictos y criterios de aceptación testeables. |

### Diseño y ejecución

| Agente | Responsabilidad |
|---|---|
| **Test Designer** | Diseña casos de prueba, cobertura y trazabilidad basados en riesgos y requisitos. |
| **Test Data** | Identifica y valida los datos de prueba, mantiene la trazabilidad con los casos y reporta cuando un caso queda bloqueado por datos. |
| **Test Executor** | Ejecuta pruebas de forma controlada (Web y API con Playwright cuando corresponde) y captura evidencia verificable. |
| **Exploratory QA** | Explora el comportamiento del sistema guiado por riesgo, separando observación, hipótesis, evidencia y conclusión. |

### Validación y seguridad

| Agente | Responsabilidad |
|---|---|
| **Bug Analyst** | Analiza fallos, clasifica cada `FAIL` antes de confirmar un bug y determina severidad y prioridad. |
| **Root Cause Analyst** | Investiga la causa raíz de fallos con hipótesis competidoras; nunca confirma un bug a partir de un síntoma aislado. |
| **QA Reviewer** | Revisor independiente que desafía conclusiones importantes y exige evidencia suficiente antes de aceptar un resultado. |
| **Evidence Auditor** | Audita la integridad de la evidencia, la trazabilidad y la validez de los contratos. |

### Especialidades técnicas

| Agente | Responsabilidad |
|---|---|
| **API Test Designer** | Diseña casos de prueba de API desde contratos OpenAPI/GraphQL, incluyendo negativos, bordes, autenticación e idempotencia. |
| **Accessibility Specialist** | Audita accesibilidad web (WCAG) con comprobaciones automáticas y manuales. |
| **Performance Analyst** | Diseña e interpreta comprobaciones de rendimiento, carga, concurrencia y resiliencia. |
| **Security Analyst** | Revisa seguridad de aplicación, API y dependencias con menor privilegio y aprobación para pruebas activas. |

**Cómo colaboran:** el QA Lead recibe un objetivo, lo acota y lo divide en tareas que delega a los especialistas según sus capacidades declaradas. Cada agente produce evidencia rastreable y el QA Lead consolida el resultado final antes de presentarlo al usuario.

---

## Skills y capacidades

Las **skills** son procedimientos reutilizables que amplían o especializan las capacidades de los agentes. Permiten que cada agente aborde tareas concretas sin salir de su responsabilidad definida.

| Categoría | Skills | Qué aportan |
|---|---|---|
| **Ejecución** | `playwright-qa`, `api-testing` | Adaptadores para ejecutar pruebas Web/PWA y API/HTTP con captura de evidencia y trazabilidad. |
| **Validación de calidad** | `pre-flight`, `contract-validation` | Verificación de condiciones previas a la ejecución y validación de artefactos contra sus contratos. |
| **Diseño de pruebas** | `test-design`, `test-strategy`, `requirements-analysis` | Diseño de casos testeables, estrategia basada en riesgo y análisis de requisitos. |
| **Análisis de fallos** | `bug-analysis`, `root-cause-analysis` | Clasificación de `FAIL` y búsqueda de causa raíz sin sobre diagnosticar. |
| **Datos y evidencia** | `test-data`, `evidence-auditor` | Gestión de datos de prueba, trazabilidad y auditoría de evidencia. |
| **Especialidades técnicas** | `api-testing`, `accessibility-testing`, `performance-testing`, `security-testing`, `error-handling`, `regression`, `retest`, `exploratory-testing` | Capacidades técnicas específicas para API, accesibilidad, rendimiento, seguridad, manejo de errores, regresión, re-test y exploración. |

Las skills no son archivos internos que el usuario deba gestionar: son capacidades operativas que los agentes aplican dentro de cada trabajo de QA.

---

## Ejemplo de un trabajo real

Un ejemplo sencillo: validar el proceso de inicio de sesión de una aplicación web.

1. **Solicitud:** el usuario pide validar que el formulario de login funcione correctamente con credenciales válidas e inválidas.
2. **Análisis:** el QA Lead acota el alcance (pantalla de login, credenciales, mensajes de error) y detecta si faltan datos de prueba.
3. **Planificación:** se define la estrategia de validación (casos positivos, negativos, bordes) y los criterios de aprobación.
4. **Diseño:** el Test Designer prepara los casos de prueba con pasos, datos de entrada y resultados esperados.
5. **Ejecución:** el Test Executor ejecuta las pruebas con Playwright, capturando capturas y trazas de cada caso.
6. **Validación:** el Bug Analyst revisa los `FAIL` (si los hay) y los clasifica antes de confirmar cualquier defecto de la aplicación.
7. **Entrega:** el usuario recibe un resumen con qué pasó, hallazgos, próximos pasos y acceso a las evidencias.

Este ejemplo ilustra el flujo de trabajo; no garantiza automatación total ni atribuye capacidades que la plataforma no implemente.

---

## Flujo de trabajo y resultados

**SOLICITUD → ANÁLISIS → PLANIFICACIÓN → DISEÑO → EJECUCIÓN → VALIDACIÓN → RESULTADOS**

![Flujo de trabajo de QANTERA](docs/assets/flow-qantera.svg)

| Etapa | Qué ocurre |
|---|---|
| **1 · Solicitud** | El usuario plantea qué necesita validar o ejecutar, en lenguaje natural o desde el panel. |
| **2 · Análisis** | Los agentes acotan el alcance, identifican requisitos y riesgos, y detectan datos faltantes. |
| **3 · Planificación** | Se define la estrategia, prioridades y dependencias entre tareas. |
| **4 · Diseño** | Se preparan casos de prueba, datos de prueba y la verificación previa al entorno. |
| **5 · Ejecución** | Se ejecutan las pruebas Web y API; cada caso deja reporte, captura o traza cuando corresponde. |
| **6 · Validación** | Se revisa la evidencia y se clasifican los fallos; un `FAIL` no es automáticamente un bug. |
| **7 · Resultados** | El usuario obtiene una conclusión clara con hallazgos y próximos pasos. |

---

## Capturas de la plataforma

![Inicio del Dashboard de QANTERA](docs/assets/product-home.png)

*Inicio del Dashboard: proyecto activo, accesos a Nuevo trabajo, Asistente IA, Mis trabajos, Resultados, Evidencias y estado real del proyecto.*

---

## Funcionalidades principales

### Gestión de trabajos
Iniciar, seguir y consultar trabajos de QA desde el panel o el chat conversacional.

### Agentes inteligentes
Equipo de agentes especializados que colaboran bajo la coordinación del QA Lead.

### Skills y capacidades
Procedimientos reutilizables que especializan a los agentes en ejecución, diseño, análisis de fallos, datos, evidencia y más.

### Ejecución de pruebas
Runner real de Playwright para Web y API, con pre-flight obligatorio, captura de evidencia y reportes por corrida.

### Resultados y evidencias
Interpretación comprensible de resultados, trazabilidad requisito → caso → resultado y acceso a capturas, trazas y reportes.

### Automatización
Matriz de navegadores (Chromium, Firefox, WebKit), auto-healing configurable y suites reutilizables.

### Integraciones
Catálogo de conectores Enterprise con vault cifrado. Las conexiones externas requieren credenciales reales y todavía no están autenticadas contra servicios reales.

### API
API versionada (`/api/v1`) con autenticación, autorización por rol y proyecto, y eventos en tiempo real.

### Gestión de organizaciones
Organizaciones, equipos, invitaciones y control de acceso multi-tenant con roles y permisos.

### Observabilidad
Eventos, métricas, tendencias, flakiness e insights de calidad por aplicación, entorno y suite.

### Administración
API keys con hash SHA-256, usuarios, sesiones, roles, políticas, aprobaciones humanas y auditoría de operaciones.

---

## Instalación y primeros pasos

### Requisitos previos

- **Node.js 24.x** y **npm 11.x**.
- **Python 3.12** para el QA Core y la verificación de entorno.
- **Git**.
- Navegador **Chromium** de Playwright; Firefox y WebKit solo son necesarios para la matriz de navegadores.
- **OpenCode CLI autenticado** para los trabajos que usan agentes. El runner de suites puede ejecutarse sin agentes.

### Instalación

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

### Configuración inicial

```bash
# 1. Crear la configuración local de la API (archivo ignorado por git)
cp automation/api/api.config.example.json automation/api/api.config.json

# 2. Generar el hash SHA-256 de tu token local
node automation/.dist/api/cli.js --hash-token TU_TOKEN_LOCAL
```

Edita `automation/api/api.config.json`: pega el hash generado en `auth.keys[0].token_sha256` y asigna el rol adecuado (`lead` o `admin` para crear y ejecutar trabajos; `viewer` es solo lectura).

> En Windows usa `Copy-Item automation/api/api.config.example.json automation/api/api.config.json` en lugar de `cp`.

### Inicio de la plataforma

Levanta ambos servicios, cada uno en su propia terminal:

```bash
npm run api:serve -- --allow-unsigned-local   # API en http://127.0.0.1:3000
npm run dashboard:serve                       # Dashboard en http://127.0.0.1:3100
```

`--allow-unsigned-local` habilita eventos locales sin firma para iniciar ejecuciones de pruebas en desarrollo local; úsalo solo en local.

### Primer trabajo de QA

1. Abre `http://127.0.0.1:3100` e ingresa con tu API key (o usuario/contraseña si los configuraste).
2. Selecciona el proyecto activo, por ejemplo `Demo QAA · PROJ-DEMO-QAA`.
3. Desde **Inicio**, elige:
   - **Panel:** usa **Nuevo trabajo** para una guía paso a paso.
   - **Chat:** abre **Asistente IA**, crea una **Nueva conversación**, escribe tu pedido y usa **Revisar pedido** antes de **Ejecutar**.
4. Sigue el trabajo en **Mis trabajos** y lee el resultado en **Resultados** y **Evidencias**.

---

## Interpretación de resultados

| Valor | Significado |
|---|---|
| **PASS** | El caso cumplió el resultado esperado y tiene evidencia asociada. |
| **FAIL** | El caso no cumplió lo esperado con evidencia. Requiere análisis antes de confirmar un defecto. |
| **BLOCKED** | No pudo verificarse por una precondición, dato o entorno ausente. Nunca cuenta como `PASS`. |
| **SKIPPED** | No se ejecutó. Se informa separado del resultado funcional. |
| **ERROR** | Error de infraestructura durante la ejecución. |
| **NOT VERIFIED** | Capacidad o integración sin evidencia externa suficiente. Se declara explícitamente. |

Un `FAIL` no implica automáticamente un defecto de la aplicación (`FAIL ≠ APP_BUG`): puede representar una validación fallida que requiere análisis de causa, datos o infraestructura. La regla de la plataforma es simple: **sin evidencia no hay resultado confirmado** (`NO EVIDENCE = NO CONFIRMED RESULT`).

Cada ejecución real deja artefactos en disco: `report.json`, `report.html`, `execution_trace.json`, capturas y trazas según la política de captura y, de forma opt-in, `junit.xml`.

---

## Arquitectura resumida

QANTERA está organizada en capas con responsabilidades claras:

- **QA Core (Python):** contratos JSON Schema verificables por máquina y pre-flight ejecutable. Decide y valida; no ejecuta navegadores.
- **Agentes (`.opencode/agents/`):** perfiles especializados con responsabilidades y permisos declarados.
- **Skills (`.opencode/skills/`):** procedimientos reutilizables que los agentes aplican bajo demanda.
- **AgentRuntime:** ejecuta tareas de forma aislada, sin heredar secretos del entorno y con timeout y cancelación.
- **Runner (Playwright):** ejecución real de pruebas Web y API con evidencia por corrida.
- **Pipeline local de calidad:** procesa eventos, políticas, gates de calidad y reintentos.
- **API central:** única puerta de acceso; autentica, autoriza por permiso y proyecto, valida, audita y delega.
- **Dashboard web:** panel que consume la API; el token vive solo en memoria del navegador.
- **Persistencia:** archivos JSON por proyecto, sin base de datos; una instancia por raíz.

Para detalles técnicos, consulta la [documentación de arquitectura](docs/architecture/AUTOMATION-ARCHITECTURE.md) y la [referencia de la API](docs/reference/API-M31.md).

---

## Estado del producto

**Versión 1.0.0 — release local / controlado.** QANTERA es apta para uso y evaluación local, pero todavía no está lista para producción plena.

**Verificado en entorno local:**
- Flujo completo del Asistente IA con coordinación multiagente real, ejecución de pruebas demo Web y API y evidencia persistida en disco.
- Conversaciones persistentes recuperables tras recargar y seguimiento de trabajos por proyecto.
- Organizaciones, equipos, invitaciones y control de acceso multi-tenant validados en vivo.
- Runner Playwright real, typecheck, builds, health check, integración Python y validación de contratos QA.

**Pendiente o no verificado:**
- Integraciones externas: 0/10 autenticadas y verificadas contra servicios reales.
- Entrega de correo de invitaciones: `NOT_CONFIGURED`.
- Endurecimiento productivo: `QAA_INTEGRATION_MASTER_KEY`, TLS/reverse proxy, tokens productivos, KMS/HSM e IdP OIDC interactivo con MFA.
- CI remoto del commit de release: sin verificación en verde.
- Sandbox Docker: implementado fail-closed, no verificado en este entorno por ausencia de daemon.

El detalle completo está en [RELEASE_NOTES.md](RELEASE_NOTES.md) y [ESTADO-REAL-PROYECTO.md](ESTADO-REAL-PROYECTO.md).

---

## Documentación, contribución y licencia

El índice completo está en [docs/README.md](docs/README.md).

| Tema | Documento |
|---|---|
| Notas de release, cambios y versión | [RELEASE_NOTES.md](RELEASE_NOTES.md) · [CHANGELOG.md](CHANGELOG.md) · [VERSION](VERSION) |
| Estado real y roadmap | [ESTADO-REAL-PROYECTO.md](ESTADO-REAL-PROYECTO.md) · [ROADMAP-MAESTRO.md](ROADMAP-MAESTRO.md) |
| Interfaz y modos de reporte | [Interfaz de uso](docs/getting-started/USER-INTERFACE.md) · [Reportes FAST/DETAIL](docs/getting-started/REPORT-MODES.md) |
| Arquitectura | [Automatización](docs/architecture/AUTOMATION-ARCHITECTURE.md) · [Adaptadores de plataforma](docs/architecture/PLATFORM-ADAPTERS.md) |
| Agentes y skills | [Catálogo de agentes](docs/reference/AGENT-CATALOG.md) · [Catálogo de skills](docs/reference/SKILL-CATALOG.md) · [Matriz de capacidades](docs/reference/AGENT-SKILL-MATRIX.md) |
| Contratos y validación | [Contratos de agentes](docs/reference/AGENT-CONTRACTS.md) · [Validación de contratos](docs/development/CONTRACTS-VALIDATION.md) |
| Variables de entorno | [.env.example](.env.example) |
| API, Dashboard, Workspace, seguridad, despliegue y recuperación | [Índice de documentación](docs/README.md) |

Las contribuciones son bienvenidas. Antes de abrir un cambio, revisa [CONTRIBUTING.md](CONTRIBUTING.md) y verifica el entorno con `npm run health:check` y `npm run typecheck`.

QANTERA se distribuye bajo licencia **MIT**. Ver [LICENSE](LICENSE).

---

## English overview

**QANTERA** is an AI Quality Engineering platform that turns natural-language QA requests into traceable work: scope and risk analysis, test design, real Playwright Web/API execution, independent validation and evidence-backed results. It offers two complementary interaction modes: a visual dashboard and a conversational agent chat. Version 1.0.0 is a locally verified, controlled release; external integrations (0/10), invitation email delivery (`NOT_CONFIGURED`), production hardening and remote CI for the release commit remain pending or unverified. See [RELEASE_NOTES.md](RELEASE_NOTES.md) and [docs/README.md](docs/README.md).
