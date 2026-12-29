# M-55 (complemento) - Arquitectura de agentes y Centro de Administración

**Fecha:** 2026-12-21
**Alcance:** arquitectura definitiva de agentes, delegación directa del lead y Centro de Administración de Agentes en el Dashboard.

---

## 1. Arquitectura definitiva de agentes

- **16 agentes** en `.opencode/agents/`: **1 primario** (`qa-lead`) y **15 especialistas** (`subagent`).
- `qa-lead` delega **directamente en los 15 especialistas** por permisos `subagent` explícitos (`deny *` como base + `allow` por agente).
- **Profundidad 1, sin ciclos:** ningún especialista tiene permisos `subagent`.
- **M-26 sigue siendo el orquestador** de flujos complejos (selección automática, planificación, misiones). La delegación directa del lead no crea un segundo orquestador.
- Cada agente mantiene `edit: deny` y `external_directory: deny`; solo `qa-lead` tiene delegación.

### Nombres anteriores y nuevos

**No hubo renombres.** La auditoría de los 16 agentes no encontró ningún identificador `M-XX` como nombre de agente: todos usan ya nombres funcionales estables (`qa-lead`, `test-designer`, `risk-analyst`, ...). Se conservan sin cambios para no romper descubrimiento, permisos ni referencias.

## 2. Matriz de delegación

| Origen | Destino | Tipo |
|---|---|---|
| qa-lead | test-designer | directa |
| qa-lead | exploratory-qa | directa |
| qa-lead | risk-analyst | directa |
| qa-lead | test-executor | directa |
| qa-lead | test-data | directa |
| qa-lead | bug-analyst | directa |
| qa-lead | qa-reviewer | directa |
| qa-lead | requirements-analyst | directa (habilitada en M-55) |
| qa-lead | test-strategist | directa (habilitada en M-55) |
| qa-lead | api-test-designer | directa (habilitada en M-55) |
| qa-lead | root-cause-analyst | directa (habilitada en M-55) |
| qa-lead | security-analyst | directa (habilitada en M-55) |
| qa-lead | accessibility-specialist | directa (habilitada en M-55) |
| qa-lead | performance-analyst | directa (habilitada en M-55) |
| qa-lead | evidence-auditor | directa (habilitada en M-55) |
| (especialistas) | - | sin delegación |

La API expone la matriz real por agente: `delegates_to` y `delegated_by` en `GET /api/v1/projects/:projectId/agents` y `.../agents/:agentId`.

## 3. Centro de Administración de Agentes

### Pantallas y rutas exactas del Dashboard

| Sección | Ruta | Qué muestra | API real |
|---|---|---|---|
| **Agentes** | `#/agents` (nav lateral "Agentes") | Panel general (16 agentes, 15 delegaciones, sin coordinador, skills y herramientas únicas), jerarquía visual, directorio de 16 agentes con modo/modelo/especialidades/delegaciones/skills/herramientas/disponibilidad, accesos de administración | `GET /projects/:id/agents` |
| Detalle de agente | `#/agents` → clic en fila | Identidad y configuración (modelo, modo, fuente, delegaciones), herramientas, operaciones (disponibles/no disponibles con motivo), permisos, misiones, tareas, tareas runtime (salida y cancelación), historial, resultados, errores | `GET /agents/:agentId`, `GET /agent-tasks`, `POST /agent-tasks/:taskId/cancel` |
| Skills y MCP | `#/skills` | Skills de `.opencode` y servidores MCP declarados | `GET /skills`, MCP |
| Evaluación de agentes | `#/agent-evaluation` | Datasets, runs, comparación, propuestas y rollback | endpoints M-36 |
| Seguridad y permisos | `#/security` | Políticas efectivas y matriz de agentes | `GET /admin/security/agents` |
| Centro de control | `#/control-center` | Ejecutar agentes (manual/visual/autónomo), cancelar tareas, lanzar misiones | `POST /agent-tasks`, `POST /missions`, `POST /missions/:id/run` |
| Ejecuciones | `#/executions` | Ejecuciones QA, casos y evidencias | endpoints M-30/M-31 |
| Configuración | `#/configuration` | Configuración soportada y estado operativo (sin credenciales) | `GET /configuration` |
| Aprobaciones | `#/approvals` | Aprobaciones humanas | endpoints M-26/M-30/M-34 |

### Capturas

- `qa/evidence/m55-agents/01-agentes-directorio.png` - Centro de Administración: panel, jerarquía y directorio.
- `qa/evidence/m55-agents/02-detalle-qa-reviewer.png` - detalle individual con configuración, permisos, tareas y runtime.

### Funcionalidades operativas

- Consulta del directorio completo de agentes y subagentes, con modelo, skills, herramientas, permisos y disponibilidad.
- Jerarquía de delegación real (qa-lead → 15) y detección de especialistas sin coordinador.
- Detalle por agente con permisos, misiones, tareas, tareas runtime (salida y cancelación), historial, resultados y errores.
- Ejecución y cancelación de agentes desde el Centro de control.
- Matriz de permisos efectivos desde Seguridad.
- Navegación directa desde Agentes a Skills, Evaluación, Seguridad, Control, Ejecuciones, Configuración y Aprobaciones.

### Funcionalidades pendientes (declaradas honestamente)

- **Edición de la definición de un agente desde la web** (descripción, modelo, permisos): NO DISPONIBLE. No existe un contrato de escritura seguro en M-31/M-34 y el catálogo OpenCode es estático. La vista lo muestra como `NO DISPONIBLE` con el motivo.
- **Activar/desactivar agentes**: NO DISPONIBLE por la misma razón (sin registro runtime mutable).
- Los conectores externos y los proveedores reales siguen sujetos a las dependencias E-01..E-07.

## 4. Cambios de código

| Archivo | Cambio |
|---|---|
| `.opencode/agents/qa-lead.md` | 8 permisos `subagent allow` nuevos (los 15 especialistas en total) y sección Delegation ampliada |
| `automation/orchestration/agent-selector.ts` | `AgentCapability` expone `model` y `delegates_to` (derivado de permisos reales) |
| `automation/api/api-services.ts` | `listAgents`/`getAgent` exponen `delegated_by`, `delegates_to` y `model` |
| `automation/dashboard/views/agents.ts` | Centro de Administración: panel, jerarquía, directorio único, accesos y detalle ampliado |
| `automation/dashboard/styles.css` | Estilos de jerarquía y de identificadores en tablas |
| `automation/tests/m55-agent-administration.spec.ts` | 4 pruebas nuevas (catálogo, jerarquía, API, UI real) |
| `automation/tests/m32-dashboard.spec.ts` | Localizador de fila de qa-lead por `data-row-key` (más preciso, misma intención) |
| `docs/reference/AGENT-CATALOG.md` | Matriz de delegación |
| `docs/architecture/AGENT-COLLABORATION.md` | Delegación efectiva actualizada (15 especialistas) |

## 5. Resultados de pruebas

| Verificación | Resultado |
|---|---|
| Typecheck | 0 errores |
| Builds (api, dashboard) | OK |
| Health check | OK (16 agentes, 17 skills, 45 schemas) |
| Spec M-55 (catálogo, jerarquía, API, UI) | 4/4 PASS |
| Regresión dirigida (M-26, M-31, M-32, M-34, M-37, M-41) | 42/42 PASS |
| m42.4 test 4 (regresión detectada y corregida) | PASS tras quitar la columna ambigua |
| Suite completa | **737/737 PASS** (7,7 min, exit 0) |

## 6. Estado Git

- Rama `main`, HEAD `68bce83`. Sin commit, push, tags ni releases (no autorizados).
- Los cambios quedan en el working tree junto con el trabajo previo M-46..M-55.
