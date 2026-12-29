# M-56 - Rediseño de la experiencia de usuario de QANTERA

**Fecha:** 2026-12-27
**Alcance:** convertir el Dashboard en una plataforma QA simple por defecto para un QA Junior, manteniendo todo el backend real y la profundidad técnica en modo avanzado. Sin cambios de backend de negocio, sin eliminar rutas, agentes, subagentes, skills, tools ni endpoints y sin debilitar permisos.

---

## A. Resultado para el usuario

- **Modo simple por defecto** con 8 secciones en el orden aprobado: Inicio, Asistente IA, Nuevo trabajo, Mis trabajos, Resultados, Evidencias, Agentes, Configuración.
- **Modo avanzado** opcional (recordado en `localStorage`) que muestra los 7 grupos funcionales con las 36 secciones y búsqueda de secciones. El modo cambia solo la presentación: los permisos y la seguridad los sigue aplicando el servidor.
- **Nuevo trabajo** como asistente guiado de 5 pasos con validación en español, opciones avanzadas plegadas, confirmación, progreso y resultado comprensible con detalle técnico expandible.
- **Asistente IA** con ejemplos, pedido en lenguaje natural, confirmación previa, estado de ejecución y resultado con enlace a evidencias relacionadas. Informa explícitamente que el contrato actual permite un pedido por vez y no mantiene conversación multi-turno.
- **Mis trabajos / Resultados / Evidencias** reorganizados alrededor del trabajo: lista simple con búsqueda y filtros, interpretación antes que JSON, evidencias agrupadas por trabajo con vista previa y descarga cuando el servidor lo permite.
- **Agentes** por tarjetas con nombre legible, especialidad, disponibilidad, detalle por pestañas con teclado y handoff al Asistente.
- **Configuración** con preferencias de usuario (modo y densidad persistidas), secciones administrativas solo en modo avanzado y según permisos reales, y configuración de plataforma real en modo lectura.
- **Microcopy y errores**: los fallos de API muestran un mensaje comprensible en español con el detalle técnico plegable; nunca se inventan resultados ni recomendaciones.

## B. Navegación

### Modo simple (menú principal aprobado, en orden)

| Orden | Etiqueta | Ruta | Permiso |
|---|---|---|---|
| 1 | Inicio | `#/overview` | `project:read` |
| 2 | Asistente IA | `#/assistant` | `agent:read` |
| 3 | Nuevo trabajo | `#/new-job` | `project:read` |
| 4 | Mis trabajos | `#/my-jobs` | `mission:read` |
| 5 | Resultados | `#/results` | `metrics:read` |
| 6 | Evidencias | `#/evidences` | `evidence:read` |
| 7 | Agentes | `#/agents` | `agent:read` |
| 8 | Configuración | `#/configuration` | `config:read` |

- Sidebar colapsable, iconos consistentes, estado activo visible (`aria-current="page"` y clase activa) y sin submenús.
- Los ítems se filtran por permisos reales de la sesión.
- El sidebar se colapsa en escritorio y se abre como panel deslizable en móvil.

### Modo avanzado (mismos grupos de M-55, ahora bajo demanda)

| Grupo | Secciones |
|---|---|
| Inicio | Inicio |
| Asistente | Asistente, Centro de control |
| Agentes | Agentes, Evaluación de agentes |
| Trabajos | Nuevo trabajo, Mis trabajos, Workspace, Misiones, Ejecuciones, CI/CD, Automatizaciones, Aprobaciones |
| Herramientas | Suites y casos, Aplicaciones y entornos, Skills y MCP, Integraciones, Memoria y conocimiento |
| Calidad | Resultados, Evidencias, Métricas y calidad, Alertas y calidad, Insights de calidad, EVALS, Studio QA, Trazabilidad, Observabilidad, Presupuestos |
| Administración | Proyectos, Administración, Seguridad, Auditoría, Centro de auditoría, Configuración, Organizaciones, Onboarding |

- Se conservan los 7 grupos `details[data-nav-group]`, el buscador de secciones y las 36 rutas existentes (32 legadas + 4 nuevas de M-56).
- Al pasar de avanzado a simple desde una ruta fuera de `SIMPLE_NAV`, la UI redirige a Inicio. Un hash directo no redirige: el gating de permisos de `renderRoute` sigue actuando igual.

## C. Mapa función vieja -> nueva ubicación

| Función existente | Ubicación anterior (M-55) | Ubicación M-56 |
|---|---|---|
| Inicio | Grupo Inicio | Simple: Inicio (1) / Avanzado: Inicio |
| Asistente IA | Grupo Asistente | Simple: Asistente IA (2) / Avanzado: Asistente |
| Centro de control | Grupo Asistente | Avanzado: Asistente |
| Nuevo trabajo guiado | No existía como flujo único | Simple: Nuevo trabajo (3) / Avanzado: Trabajos |
| Mis trabajos (seguimiento) | Disperso en Workspace/Misiones/Ejecuciones | Simple: Mis trabajos (4) / Avanzado: Trabajos |
| Resultados (interpretación) | Disperso en Métricas/Insights/Misiones | Simple: Resultados (5) / Avanzado: Calidad |
| Evidencias | Trazabilidad / Ejecuciones | Simple: Evidencias (6) / Avanzado: Calidad |
| Agentes | Grupo Agentes | Simple: Agentes (7) / Avanzado: Agentes |
| Configuración | Grupo Administración | Simple: Configuración (8) / Avanzado: Administración |
| Workspace | Grupo Trabajos | Avanzado: Trabajos (`#/workspace`) |
| Misiones | Grupo Trabajos | Avanzado: Trabajos (`#/missions`) |
| Ejecuciones QA | Grupo Trabajos | Avanzado: Trabajos (`#/executions`) |
| CI/CD (Pipelines) | Grupo Trabajos | Avanzado: Trabajos (`#/pipelines`) |
| Automatizaciones | Grupo Trabajos | Avanzado: Trabajos (`#/automations`) |
| Aprobaciones | Grupo Trabajos | Avanzado: Trabajos (`#/approvals`) |
| Suites y casos | Grupo Herramientas | Avanzado: Herramientas (`#/test-management`) |
| Aplicaciones y entornos | Grupo Herramientas | Avanzado: Herramientas (`#/applications`) |
| Skills y MCP | Grupo Herramientas | Avanzado: Herramientas (`#/skills`) |
| Integraciones | Grupo Herramientas | Avanzado: Herramientas (`#/integrations`) |
| Memoria y conocimiento | Grupo Herramientas | Avanzado: Herramientas (`#/memory`) |
| Métricas y calidad | Grupo Calidad | Avanzado: Calidad (`#/metrics`) |
| Alertas y calidad | Grupo Calidad | Avanzado: Calidad (`#/quality`) |
| Insights de calidad | Grupo Calidad | Avanzado: Calidad (`#/insights`) |
| EVALS | Grupo Calidad | Avanzado: Calidad (`#/evals`) |
| Studio QA | Grupo Calidad | Avanzado: Calidad (`#/studio`) |
| Trazabilidad | Grupo Calidad | Avanzado: Calidad (`#/traceability`) |
| Observabilidad | Grupo Calidad | Avanzado: Calidad (`#/observability`) |
| Presupuestos | Grupo Calidad | Avanzado: Calidad (`#/budgets`) |
| Evaluación de agentes | Grupo Agentes | Avanzado: Agentes (`#/agent-evaluation`) |
| Proyectos | Grupo Administración | Avanzado: Administración (`#/projects`) y en Configuración avanzada |
| Administración | Grupo Administración | Avanzado: Administración (`#/admin`) y en Configuración avanzada |
| Seguridad | Grupo Administración | Avanzado: Administración (`#/security`) y en Configuración avanzada |
| Auditoría | Grupo Administración | Avanzado: Administración (`#/audit`) |
| Centro de auditoría | Grupo Administración | Avanzado: Administración (`#/audit-center`) |
| Organizaciones | Grupo Administración | Avanzado: Administración (`#/organizations`) |
| Onboarding | Grupo Administración | Avanzado: Administración (`#/onboarding`) |

**Preservación:** no se eliminó ninguna ruta, hash, permiso, agente, subagente, skill, tool ni endpoint. Los 32 IDs legados de ruta conservan su hash y su permiso. El detalle de los 16 agentes, 17 skills y permisos reales se mantiene igual que en M-55.

## D. Cambios por sección

### Inicio (`#/overview`)
- Bienvenida y título, botón primario **Nuevo trabajo**, acceso rápido a **Asistente IA**.
- Trabajos recientes reales y alertas solo cuando el servidor informa alertas abiertas.
- Estado vacío amigable sin métricas en cero ni tarjetas vacías.
- No se muestran estadísticas acumuladas ni información duplicada.

### Asistente IA (`#/assistant`)
- Input conversacional con ejemplos iniciales que se ocultan al escribir.
- Selección automática de agente cuando el backend lo permite; selección manual del responsable en **Opciones avanzadas**.
- Tarjeta de revisión/confirmación antes de ejecutar, indicador de procesamiento y estado de ejecución con polling real.
- Resultado interpretado, acceso a evidencias relacionadas y detalle técnico plegable.
- Limitaciones honestas visibles: un pedido por vez, sin memoria conversacional; no hay funcionalidades simuladas.

### Nuevo trabajo (`#/new-job`)
- Wizard de 5 pasos:
  1. ¿Qué querés hacer? (solo capacidades reales disponibles según permisos: trabajo coordinado, ejecución de pruebas, evaluación de calidad, cobertura de requisitos, tarea de agente).
  2. Datos necesarios y **Opciones avanzadas** plegadas. En ejecución de pruebas, **Acciones solicitadas** vacío significa “la política decide según el tipo de evento”; el texto de ayuda y el resumen lo explican (antes el campo vacío bloqueaba el paso con un mensaje contradictorio y `RUN_FULL` forzado devolvía 409 en la API real).
  3. Confirmación simple.
  4. Inicio y progreso.
  5. Resultado comprensible con detalle técnico a demanda y accesos a Mis trabajos, Resultados y Evidencias.
- Volver atrás conserva lo ingresado (incluido el texto del objetivo en `textarea`).
- Capacidades no permitidas se muestran deshabilitadas con el motivo y los permisos faltantes; nunca se ejecutan.

### Mis trabajos (`#/my-jobs`)
- Lista simple con Nombre, Tipo de trabajo, Estado, Fecha y acción para consultar.
- Búsqueda, filtros simples (especialidad/tipo/estado) y filtros avanzados plegados.
- Detalle con enlaces a Resultados y Evidencias del trabajo.
- Si una fuente falla, se informa el fallo parcial y se muestran las fuentes que sí respondieron; si fallan todas, estado de error comprensible con reintento.

### Resultados (`#/results`)
- Interpretación primero: qué corrió, si salió bien, hallazgos, problemas y acciones recomendadas (solo derivadas de datos reales).
- JSON, logs, IDs y trazabilidad técnica detrás de **Detalle técnico** expandible.
- Selector de trabajo para cambiar de resultado sin salir de la sección.

### Evidencias (`#/evidences`)
- Agrupadas por trabajo vinculado (ejecución, misión, registros de trazabilidad sin trabajo asociado).
- Búsqueda, filtro por trabajo, detalle, vista previa de texto/JSON/imagen, descarga cuando el servidor la permite y acción **Abrir trabajo**.
- Nombres amigables en lugar de IDs internos; si el servidor informa que el archivo no está disponible o no expone descarga, se muestra el motivo y los botones quedan deshabilitados (badge **No disponible**).

### Agentes (`#/agents`)
- Tarjetas con nombre legible, rol + ID técnico, descripción corta en español, especialidad, disponibilidad, skills y acciones **Ver detalle** / **Pedir tarea** (esta última solo con permiso `agent:execute`). La descripción original en inglés del catálogo queda plegada dentro del detalle.
- La jerarquía de delegación se muestra en un `<details>` plegado por defecto (divulgación progresiva); los datos reales de 16 agentes y 15 delegaciones siguen disponibles.
- Filtros por texto, especialidad, rol y estado.
- Detalle por pestañas (Resumen, Capacidades, Herramientas y skills, Delegaciones, Actividad, Configuración avanzada) con navegación por teclado (`ArrowLeft/ArrowRight/Home/End`) y `role="tab"`.
- Handoff al Asistente con agente preseleccionado y opciones avanzadas abiertas.

### Configuración (`#/configuration`)
- **Preferencias de usuario**: modo simple/avanzado y densidad cómoda/compacta, persistidas en `localStorage` (`agente-qaa.dashboard.mode`, `agente-qaa.dashboard.density`) y aplicadas al instante.
- **Administración, seguridad e integraciones**: en modo simple se ofrece activar modo avanzado; en avanzado se listan solo los accesos permitidos por los permisos reales (por ejemplo, un viewer ve Proyectos e Integraciones, no Administración/Seguridad/Auditoría/Organizaciones/Onboarding).
- **Configuración de plataforma** real (API, agentes, skills, MCP, pipeline, integraciones) en solo lectura; las operaciones de escritura no disponibles se muestran como `NO DISPONIBLE` con su motivo. Las tarjetas de resumen usan tipografía y columnas ajustadas para que valores largos (`PROJ-DEMO-QAA`, `CONFIGURADO`) entren en una línea.

## E. Auditoría de interactividad, estados y errores

- **Estado de selección**: navegación activa (`nav-link--active`, `aria-current`), pasos del wizard (`stepper__item--current`/`stepper__step--active`), opciones (`choice-card--selected`), pestañas (`aria-selected`), preferencias (`aria-pressed` + `choice-btn--active`). Los tests cubren el feedback visual y semántico.
- **Botones/controles**: todos los controles visibles tienen nombre accesible; no hay enlaces `href="#"` ni botones sin handler; los controles sin permiso se deshabilitan con motivo visible o se ocultan cuando correspondía por diseño (p. ej. acciones de ejecución para viewer).
- **Errores de API**: `friendlyErrorMessage` traduce red, 401, 403, 404, 409, 4xx y 5xx a español comprensible y conserva el detalle técnico en `<details>`; `DEPENDENCY_NOT_CONFIGURED` explica que falta configurar un servicio y no ofrece reintento. El mensaje de API key inválida se conserva por claridad.
- **Estados de carga**: `loadingState`/`busy` con `role="status"` y texto en español; los procesamientos del Asistente y del wizard muestran estado explícito.
- **Arreglos detectados en la auditoría**:
  - `textarea()` ahora asigna el valor real al control (antes se perdía al volver atrás en el wizard).
  - `.assistant-examples` respeta `hidden` (regla global `[hidden] { display: none !important; }`).
  - Evidencias de trazabilidad muestran `No disponible` con el motivo cuando el servidor no expone archivo.
  - Errores de servicio no configurado se muestran con mensaje comprensible y sin botón Reintentar inútil.
  - Hallazgos del recorrido real (QA Junior): (1) las tarjetas de capacidad del paso 1 tenían título y descripción pegados; se corrigió `.choice-card__body` con layout en columna y separación; (2) la alerta de Inicio mostraba la descripción técnica cruda del backend como texto principal; ahora muestra un titular comprensible con la cantidad de componentes a revisar y el detalle queda en Alertas y calidad; (3) el campo **Acciones solicitadas** bloqueaba el paso si se vaciaba y el valor por defecto `RUN_FULL` devolvía 409 de política para el actor local; vacío ahora significa automático según el evento y el resumen lo refleja; (4) la jerarquía de Agentes y la descripción original del catálogo se plegaron en divulgación progresiva y las tarjetas muestran la especialidad en español; (5) las tarjetas de Configuración partían valores largos; se ajustó tipografía/ancho de columnas; (6) el panel de progreso del paso 4 separaba spinner y texto a los extremos; se alineó a la izquierda.
- **Recorrido integral**: test automatizado recorre las 36 rutas y verifica heading principal, controles accesibles y que cualquier estado de error corresponda a un servicio no configurado en el harness, con mensaje comprensible y sin códigos internos visibles.

## F. Archivos principales

**Nuevos/reescritos para M-56**
- `automation/dashboard/views/new-job.ts` (wizard de 5 pasos).
- `automation/dashboard/views/my-jobs.ts` (Mis trabajos).
- `automation/dashboard/views/results.ts` (Resultados).
- `automation/dashboard/views/evidences.ts` (Evidencias).
- `automation/dashboard/views/job-data.ts` (recolección real de trabajos desde misiones, ejecuciones, tareas y pipeline).
- `automation/dashboard/views/view-shared.ts` (interpretación y labels amigables).
- `automation/dashboard/views/assistant.ts` (Asistente real con revisión y seguimiento).
- `automation/dashboard/views/overview.ts` (Inicio limpio).
- `automation/dashboard/views/configuration.ts` (preferencias y accesos por modo/permisos).
- `automation/dashboard/views/agents.ts` (directorio en tarjetas y detalle por pestañas).
- `automation/tests/m56-ux-redesign.spec.ts` (18 tests).
- `docs/development/M56-UX-REDESIGN.md` (este documento).

**Modificados**
- `automation/dashboard/routes.ts` (36 rutas, `SIMPLE_NAV`, modo simple/avanzado).
- `automation/dashboard/session.ts` (preferencias de modo/densidad persistidas).
- `automation/dashboard/app.ts` (shell, sidebar simple/avanzada, colapso, modo, gating).
- `automation/dashboard/components.ts` (`textarea`, `errorState`, `friendlyErrorMessage`, `busy`).
- `automation/dashboard/styles.css` (sistema visual M-56, regla `[hidden]`).
- `automation/dashboard/api-client.ts` y vistas legadas con mejoras compatibles de presentación/errores.
- `automation/tests/m32-helpers.ts` (`goTo` consciente de modo/móvil).
- Tests existentes ajustados solo donde cambió la presentación/navegación de M-56.

**Eliminados:** ninguno.

## G. Validación

### G.1 Build y typecheck
- `npm run typecheck` → OK.
- `npm run build:runner`, `build:pipeline`, `build:api`, `build:dashboard` → OK.

### G.2 Tests automatizados
- Suite M-56 `automation/tests/m56-ux-redesign.spec.ts` → **18/18 PASS** (corrida final tras el último ajuste visual: 43,4 s).
- Corrida dirigida M-56 + M-55 `m55-agent-administration.spec.ts` → **22/22 PASS** (51,7 s).
- Suite completa `npm test` → **760/760 PASS (11,2 min, exit 0)**, log en `automation/.runs/m56_full_suite.log`. Incluye los 18 tests de M-56, M-55, M-32 y el resto de la regresión. El único cambio posterior a esa corrida fue el ajuste cosmético de alineación del panel de progreso en `styles.css` y este documento; se reconstruyó el dashboard y se repitió M-56 (18/18 PASS).

### G.3 Recorrido real como QA Junior (app real, sin mocks)
- Servidores: API real `node automation/.dist/api/cli.js --host 127.0.0.1 --port 3000 --allow-unsigned-local` y Dashboard `node automation/.dist/dashboard/server.js --host 127.0.0.1 --port 3100`, con proyecto `PROJ-DEMO-QAA` y token local de desarrollo (sin cambios de backend ni de `projects.json`).
- Script reproducible: `automation/.runs/m56-real-walk.mjs` (Playwright, viewport 1440×1000 y móvil 390×844) contra `http://127.0.0.1:3100/?api=http://127.0.0.1:3000`.
- Resultado (`automation/.runs/m56-real-walk.json`): **22 pasos**, `fatal: null`, **0 consoleErrors**, **0 pageErrors**, **0 failedRequests**, **0 respuestas de API ≥400**.
- Recorrido verificado:
  - Login → modo simple por defecto con las 8 etiquetas exactas aprobadas.
  - Inicio: botón primario **Nuevo trabajo**, acceso a **Asistente IA**, alerta real con titular comprensible (“Hay 3 componente(s) de la plataforma que requieren revisión.”) y trabajos recientes reales.
  - Asistente IA: ejemplos, limitación de un pedido por vez visible y historial real.
  - Nuevo trabajo (ejecución de pruebas): 5 pasos, opciones avanzadas plegadas, acciones automáticas (`requested_actions: []`), confirmación, progreso y resultado real **PASS 2/2** (`PEX-20261227023700-dba8bde7`, suite `SUITE-demo-qaa-web`) con detalle técnico plegable.
  - Nuevo trabajo (cobertura de requisitos): resultado honesto **“Todavía no hay requisitos cargados para analizar.”** (0 historias), sin inventar datos.
  - Mis trabajos: 3 ejecuciones reales listadas con estado **APROBADO**, detalle con interpretación y accesos a Resultados/Evidencias.
  - Resultados: interpretación real de la ejecución seleccionada y detalle técnico expandible.
  - Evidencias: 93 evidencias reales agrupadas en 3 trabajos, nombres amigables, detalle con vista previa/descarga habilitadas solo cuando el archivo existe y acción **Abrir trabajo**; las no disponibles muestran el motivo.
  - Agentes: 16 tarjetas reales con especialidad en español y disponibilidad; detalle de `test-designer` por pestañas; jerarquía plegada por defecto.
  - Configuración: preferencias de usuario, estadísticas legibles (`PROJ-DEMO-QAA`, `CONFIGURADO` en una línea), secciones admin solo en avanzado y según permisos, integraciones/escrituras en solo lectura.
  - Modo avanzado: 7 grupos y 36 secciones; vuelta a simple y persistencia.
  - Móvil 390×844: Inicio, menú lateral desplegable, Mis trabajos y Agentes sin desbordes horizontales.

### G.4 Hallazgos reales y correcciones aplicadas
1. Paso 1 de Nuevo trabajo: título y descripción de capacidad pegados → corregido layout `.choice-card__body` (columna con separación).
2. Inicio: alerta con descripción técnica cruda (`Componentes no saludables: contracts.validator, runner.build, traceability.store`) → titular amigable con cantidad; el detalle técnico sigue en Alertas y calidad.
3. Paso 2 de Nuevo trabajo (API real): campo **Acciones solicitadas** vacío bloqueaba el avance con mensaje contradictorio; además `RUN_FULL` manual devolvía `409 POLICY` (“Actor dev-admin no autorizado para solicitudes manuales en PROJ-DEMO-QAA”), mientras `requested_actions: []` creaba la ejecución (`201`, PASS). Se corrigió el microcopy, la validación y el resumen: vacío = automático según el tipo de evento.
4. Agentes: tarjetas mostraban la descripción en inglés del catálogo; ahora muestran la especialidad en español y la descripción original queda plegada en el detalle. La jerarquía de delegación se plegó por defecto.
5. Configuración: valores largos (`PROJ-DEMO-QAA`, `CONFIGURADO`) se partían en dos líneas → se ajustaron ancho mínimo y tipografía de las tarjetas; verificado que cada valor ocupa una sola línea.
6. Paso 4 de Nuevo trabajo: spinner y texto quedaban en extremos opuestos → alineados a la izquierda.

### G.5 Limitaciones y pendientes (explícitas)
- El CLI real de la API usa `automation/.api/pipeline` como raíz de pipeline (vacía al inicio); los PEX históricos de `automation/.pipeline/...` no aparecen hasta crear ejecuciones nuevas. No se modificó el backend ni la configuración.
- En la configuración actual del servidor real no están inyectados los servicios de organizaciones/integraciones: `GET /organizations` responde `503 DEPENDENCY_NOT_CONFIGURED`; la UI lo explica sin botón de reintento. Es comportamiento previo del backend, no un defecto introducido por M-56.
- `RUN_FULL` explícito con el actor local `dev-admin` es rechazado por la política real (`authorized_actors`); el flujo real validado usa acciones automáticas. No se debilitaron permisos ni se editó `projects.json`.
- El contrato actual no tiene chat multi-turno; el Asistente procesa un pedido por vez y lo informa en pantalla.
- En el recorrido real no se lanzó un trabajo coordinado pesado (implica invocar el runtime externo de agentes); su flujo está cubierto por el harness determinista de tests y queda como ejecución real pesada **NOT_VERIFIED**.
- Las validaciones externas E-01..E-07 (Docker/KMS/IdP/connectors/TLS/deployment/CI secret) no forman parte de M-56 y siguen **NOT_VERIFIED**.

## H. Evidencias visuales

Capturas reales de la app en `qa/evidence/m56-ui/` (tomadas por `m56-real-walk.mjs` contra los servidores reales):

| Archivo | Pantalla / momento |
|---|---|
| `01-login.png` | Login con API real |
| `02-inicio.png` | Inicio con alerta real y trabajos recientes |
| `02-inicio-estado-inicial.png` | Inicio en estado vacío inicial (sin trabajos) |
| `03-asistente.png` | Asistente IA con ejemplos y limitación visible |
| `04-nuevo-trabajo-paso1.png` | Nuevo trabajo · Paso 1 (capacidades reales) |
| `05-nuevo-trabajo-paso2.png` | Paso 2 con Opciones avanzadas y acciones automáticas |
| `06-nuevo-trabajo-revision.png` | Paso 3 · Confirmación |
| `06b-nuevo-trabajo-progreso.png` | Paso 4 · Inicio y progreso |
| `07-nuevo-trabajo-resultado.png` | Paso 5 · Resultado real PASS 2/2 |
| `07b-cobertura-requisitos.png` | Paso 5 · Cobertura sin requisitos (resultado honesto) |
| `08-mis-trabajos-vacio.png` / `08-mis-trabajos.png` | Mis trabajos vacío / con 3 ejecuciones reales |
| `08b-mis-trabajos-detalle.png` | Detalle de trabajo con accesos a Resultados y Evidencias |
| `09-resultados-vacio.png` / `09-resultados.png` | Resultados vacío / interpretación real |
| `10-evidencias-vacio.png` / `10-evidencias.png` | Evidencias vacío / 93 evidencias en 3 grupos |
| `10b-evidencias-detalle.png` | Detalle de evidencia con vista previa/descarga condicionadas |
| `11-agentes.png` | Directorio de 16 agentes con especialidad en español |
| `12-agente-detalle.png` | Detalle de `test-designer` por pestañas |
| `13-configuracion.png` | Configuración en modo simple |
| `14-modo-avanzado.png` | Configuración en modo avanzado con 8 accesos admin |
| `15-movil-inicio.png` | Inicio responsive 390×844 |
| `15b-movil-menu.png` | Menú lateral móvil abierto |
| `15c-movil-mis-trabajos.png` | Mis trabajos en móvil |
| `15d-movil-agentes.png` | Agentes en móvil |

Evidencia técnica adicional: `automation/.runs/m56-real-walk.json` (resultado estructurado del recorrido), `automation/.runs/m56-real-walk.mjs` (script), `automation/.runs/api-real.log`, `automation/.runs/dashboard-real.log`, `automation/.runs/m56_full_suite.log` (suite completa)._

## I. Acceso y estado

- Dashboard: `http://127.0.0.1:3100`
- API: `http://127.0.0.1:3000`
- Rama `main`, HEAD `68bce83`. Sin commit, push, merge ni tags (no autorizados).
