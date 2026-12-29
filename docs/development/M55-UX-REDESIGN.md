# M-55 - Rediseño integral de experiencia del Dashboard

**Fecha:** 2026-12-22
**Alcance:** organización de navegación, rediseño de Inicio, Asistente y Agentes, sistema visual, microcopy y accesibilidad. Sin cambios de backend de negocio, sin eliminar funcionalidades.

---

## A. Cambios realizados y por qué

| Cambio | Por qué |
|---|---|
| Menú lateral agrupado en 7 grupos funcionales (`details` colapsables, abiertos por defecto) | 31 secciones planas con el mismo peso visual eran difíciles de recorrer |
| Nueva sección **Asistente** (`#/assistant`) | Pedir trabajo en lenguaje natural sin construir payloads JSON |
| Inicio rediseñado | Responde qué puedo hacer, cómo empiezo, qué pasa, qué me necesita y dónde están mis resultados |
| Agentes como Centro de Administración por tarjetas + filtros + pestañas | Evita tabla ancha y muestra la información progresivamente |
| Mensajes de error comprensibles con detalles técnicos expandibles | Antes solo se veía el error crudo |
| Pantalla de acceso simplificada (URL del servidor en configuración avanzada) | El usuario no necesita entender la arquitectura para entrar |
| Badges con etiqueta amigable conservando el color semántico del estado real | Estados internos (`RUNNING`, `REQUIRES_APPROVAL`) ahora se leen en español sin perder el color |
| Sistema visual ampliado (héroe, accesos rápidos, chips, tarjetas de agente, grupos de menú) | Consistencia entre pantallas |

La interacción con QANTERA se apoya en los mecanismos reales existentes: `startAgentTask` (agente directo) y `createMission` + `runMission` (coordinación automática M-26). **No se simula chat**: el Asistente es un flujo de pedido → revisión → ejecución → seguimiento → resultado.

## B. Nueva navegación

| Grupo | Secciones |
|---|---|
| **Inicio** | Inicio |
| **Asistente** | Asistente, Centro de control |
| **Agentes** | Agentes, Evaluación de agentes |
| **Trabajos** | Workspace, Misiones, Ejecuciones, CI/CD, Automatizaciones, Aprobaciones |
| **Herramientas** | Suites y casos, Aplicaciones y entornos, Skills y MCP, Integraciones, Memoria y conocimiento |
| **Calidad** | Métricas y calidad, Alertas y calidad, Insights de calidad, EVALS, Studio QA, Trazabilidad, Observabilidad, Presupuestos |
| **Administración** | Proyectos, Administración, Seguridad, Auditoría, Centro de auditoría, Configuración, Organizaciones, Onboarding |

Todos los grupos son colapsables; el buscador de secciones sigue filtrando en tiempo real. Los grupos se muestran según los permisos de la sesión.

## C. Funcionalidades preservadas (inventario)

Ninguna ruta cambió de hash ni de permiso: solo cambia su ubicación en el menú. Las 31 secciones previas siguen accesibles, más la nueva Asistente.

| Sección | Ruta | Permiso | Grupo nuevo |
|---|---|---|---|
| Inicio | `#/overview` | `project:read` | Inicio |
| Asistente (nueva) | `#/assistant` | `agent:read` | Asistente |
| Centro de control | `#/control-center` | `agent:read` | Asistente |
| Agentes | `#/agents` | `agent:read` | Agentes |
| Evaluación de agentes | `#/agent-evaluation` | `agent-eval:read` | Agentes |
| Workspace | `#/workspace` | `mission:read` | Trabajos |
| Misiones | `#/missions` | `mission:read` | Trabajos |
| Ejecuciones | `#/executions` | `execution:read` | Trabajos |
| CI/CD | `#/pipelines` | `pipeline:read` | Trabajos |
| Automatizaciones | `#/automations` | `automation:read` | Trabajos |
| Aprobaciones | `#/approvals` | `approval:read` | Trabajos |
| Suites y casos | `#/test-management` | `catalog:read` | Herramientas |
| Aplicaciones y entornos | `#/applications` | `catalog:read` | Herramientas |
| Skills y MCP | `#/skills` | `skill:read` | Herramientas |
| Integraciones | `#/integrations` | `integration:read` | Herramientas |
| Memoria y conocimiento | `#/memory` | `memory:read` | Herramientas |
| Métricas y calidad | `#/metrics` | `metrics:read` | Calidad |
| Alertas y calidad | `#/quality` | `quality:read` | Calidad |
| Insights de calidad | `#/insights` | `metrics:read` | Calidad |
| EVALS | `#/evals` | `evals:read` | Calidad |
| Studio QA | `#/studio` | `catalog:read` | Calidad |
| Trazabilidad | `#/traceability` | `trace:read` | Calidad |
| Observabilidad | `#/observability` | `event:read` | Calidad |
| Presupuestos | `#/budgets` | `budget:read` | Calidad |
| Proyectos | `#/projects` | `project:read` | Administración |
| Administración | `#/admin` | `users:read` | Administración |
| Seguridad | `#/security` | `security:read` | Administración |
| Auditoría | `#/audit` | `audit:read` | Administración |
| Centro de auditoría | `#/audit-center` | `audit:read` | Administración |
| Configuración | `#/configuration` | `config:read` | Administración |
| Organizaciones | `#/organizations` | `users:read` | Administración |
| Onboarding | `#/onboarding` | `users:read` | Administración |

Compatibilidad: los enlaces existentes (`#/<seccion>`) siguen funcionando; no se agregaron redirecciones porque no hubo renombres de rutas.

## D. Archivos

**Creados**
- `automation/dashboard/views/assistant.ts` - vista Asistente (pedido, revisión, ejecución y seguimiento reales).
- `automation/tests/m55-ux-redesign.spec.ts` - 5 pruebas: navegación agrupada, Inicio, Asistente y permisos, capturas y accesibilidad.
- `docs/development/M55-UX-REDESIGN.md` - este documento.

**Modificados**
- `automation/dashboard/routes.ts` - grupos funcionales y ruta Asistente.
- `automation/dashboard/app.ts` - menú agrupado, vista Asistente, acceso simplificado, mensajes.
- `automation/dashboard/views/overview.ts` - nuevo Inicio.
- `automation/dashboard/views/agents.ts` - directorio por tarjetas con filtros y detalle por pestañas.
- `automation/dashboard/components.ts` - badges con etiqueta amigable y errores comprensibles.
- `automation/dashboard/view-utils.ts` - estados amigables y resumen de texto.
- `automation/dashboard/api-client.ts` - mensaje de conexión sin códigos internos.
- `automation/dashboard/styles.css` - sistema visual ampliado.
- `automation/api/api-services.ts` - modelo del agente en el detalle.
- `automation/tests/m32-dashboard.spec.ts`, `m42.4-insights.spec.ts`, `m55-agent-administration.spec.ts` - expectativas adaptadas a los nuevos textos y estructura de UI (misma intención, sin eliminar aserciones de comportamiento).

**Eliminados:** ninguno.

## E. Validaciones

| Comando / verificación | Resultado |
|---|---|
| `npm run typecheck` | 0 errores |
| `npm run build:api` / `build:dashboard` | OK |
| `npm run health:check` | OK (16 agentes, 17 skills, 45 schemas) |
| `npx playwright test automation/tests/m32-dashboard.spec.ts` | 38/38 PASS |
| `npx playwright test automation/tests/m42.4-insights.spec.ts` | 4/4 PASS |
| `npx playwright test automation/tests/m55-agent-administration.spec.ts` | 4/4 PASS |
| `npx playwright test automation/tests/m55-ux-redesign.spec.ts` | 5/5 PASS (incluye accesibilidad M-09 sin hallazgos critical/serious) |
| `npm test` (suite completa) | **742/742 PASS** (8,7 min, exit 0) sobre el árbol final |

## F. Evidencias visuales

Capturas reales (Dashboard + API reales, Chromium):

- `qa/evidence/m55-ui/01-inicio.png`
- `qa/evidence/m55-ui/02-asistente-revision.png`
- `qa/evidence/m55-ui/03-agentes.png`
- `qa/evidence/m55-ui/04-trabajos-ejecuciones.png`
- `qa/evidence/m55-ui/05-herramientas-skills.png`
- `qa/evidence/m55-ui/06-calidad-metricas.png`
- `qa/evidence/m55-ui/07-administracion-configuracion.png`
- `qa/evidence/m55-agents/01-agentes-directorio.png`
- `qa/evidence/m55-agents/02-detalle-qa-reviewer.png`

## G. Limitaciones reales

- **Sin chat conversacional**: el Asistente ejecuta un pedido y muestra su seguimiento; no mantiene una conversación multi-turno porque el backend no expone ese contrato.
- **Edición de agentes desde la web: NO DISPONIBLE.** No existe un contrato de escritura seguro en la API para modificar definiciones de agentes; la vista lo informa con el motivo en lugar de mostrar botones falsos.
- **Formularios de configuración**: se mantienen los controles existentes; donde el contrato no permite edición visual se conserva el detalle técnico expandible.
- **Verificación visual**: realizada mediante capturas automatizadas sobre la aplicación real (Chromium) en escritorio; los tamaños tablet/móvil están cubiertos por las pruebas de responsividad existentes (`m32-dashboard` test 26).

## H. Acceso

```powershell
# API (terminal 1)
node automation/.dist/api/cli.js --host 127.0.0.1 --port 3000
# Dashboard (terminal 2)
node automation/.dist/dashboard/server.js --host 127.0.0.1 --port 3100
```

- Dashboard: `http://127.0.0.1:3100` (usar `127.0.0.1`, no `localhost`).
- API: `http://127.0.0.1:3000`.
- Autenticación: API key o usuario/contraseña administrados por el servidor. La configuración local de desarrollo vive en `automation/api/api.config.json` (no versionada; contiene solo un hash de la clave).
- Secciones: menú lateral agrupado (Inicio, Asistente, Agentes, Trabajos, Herramientas, Calidad, Administración) o búsqueda de secciones.

## I. Estado de Git

- Rama `main`, HEAD `68bce83`.
- Resumen del working tree (incluye el trabajo acumulado M-46 a M-55, no solo este rediseño): 133 modificados, 54 nuevos preparados, 2 eliminados, 190 renames y 10 sin trackear.
- Nuevos de este rediseño: `automation/dashboard/views/assistant.ts`, `automation/tests/m55-ux-redesign.spec.ts`, `qa/evidence/m55-ui/`, `qa/evidence/m55-agents/` y este documento.
- `automation/api/api.config.json` (config local de desarrollo) queda excluido por `.gitignore`.
- Sin commit, push, merge, tags ni releases (no autorizados).
