# M-32 - Matriz de cobertura del ecosistema

Fecha: 2026-12-06. Estado global: **READY LOCAL** (Web/API locales). CI remoto: **NOT VERIFIED**. M-33 Workspace implementado como READY LOCAL; M-34 no implementado.

Clasificacion: **COMPLETA** = operacion real disponible; **PARCIAL** = parte real, parte bloqueada; **SOLO CONSULTA** = lectura real sin escritura; **NO DISPONIBLE** = no existe operacion; **BLOQUEADA** = existe pero falta condicion externa.

| Capacidad | Modulo origen | Implementacion real | API disponible | UI disponible | Accion pendiente |
|---|---|---|---|---|---|
| Catalogo de agentes | M-26 | `OpenCodeAgentRegistry` lee `.opencode/agents` | `GET /agents` | Agentes | Ninguna (lectura) |
| Detalle de agente (permisos, skills, tareas, misiones, historial, errores) | M-26/M-12/M-21 | Registro + snapshots de mision + memoria | `GET /agents/{id}` | Agentes | Configurar/activar: NO DISPONIBLE (M-34) |
| Disponibilidad de agente | M-26 | Derivada de tareas activas; sin probe de salud | `GET /agents/{id}` | Agentes | Probe runtime futuro |
| Skills disponibles | OpenCode | Lectura de `.opencode/skills/*/SKILL.md` | `GET /skills` | Skills y MCP | Escritura: NO DISPONIBLE |
| Relacion agente-skill | M-26 | `inferSkills` por rol (inferencia, no asignacion runtime) | `GET /skills` | Skills y MCP | Asignacion real si M-26 la expone |
| Adaptadores M-25 | M-25 | `IntegrationManager` + descriptores | `GET /integrations` | Integraciones | Verificacion remota con credenciales |
| Servidores MCP | OpenCode/M-11 | `opencode.json` + `MCPBase` abstracto | `GET /mcp` | Skills y MCP | Conexion/tools: NO DISPONIBLE |
| Runner M-03 | M-03 | Runner CLI real | Via M-30 | Ejecuciones/CI-CD | Ninguna local |
| Casos de prueba | M-03/M-28 | Manifests y specs | Via ejecuciones/automatizaciones | Ejecuciones | CRUD directo no expuesto |
| Automatizaciones | M-20/M-28 | Registry + `M28AutomationService` | `/automations*` | Automatizaciones | Ninguna local adicional |
| Orquestacion de misiones | M-26 | `AutonomousMissionOrchestrator` | `/missions*` | Misiones | Ejecutar mision por API: PARCIAL (via pipeline) |
| Misiones (crear/consultar/cancelar) | M-26 | State machine + persistencia | Si | Misiones | Pausar/reanudar: NO DISPONIBLE en API |
| Memoria por proyecto | M-12 | `PersistentMemoryStore` | `GET /memory` | Memoria y conocimiento | Borrado: NO DISPONIBLE |
| Historial de ejecuciones | M-12/M-30 | Memoria RESULT + pipeline | `/memory`, `/executions` | Memoria/Ejecuciones | Consolidacion historica: PARCIAL |
| Base de conocimiento | M-18/M-19 | `ProjectKnowledgeBase` | `GET /knowledge` | Memoria y conocimiento | Escritura directa: NO DISPONIBLE |
| EVALS | M-18/M-19 | `AgentEvaluationSystem` | `GET /evals` | EVALS | Lanzar evaluacion: NO DISPONIBLE (sin dataset/servicio) |
| Seleccion inteligente | M-22 | Integrada en M-27/M-30 | Resultado en pipeline | Ejecuciones | Vista dedicada: PARCIAL |
| Analisis de impacto | M-22 | `ChangeImpactAnalyzer` | `change_analysis` en resultado | Ejecuciones | Endpoint independiente: NO DISPONIBLE |
| Metricas | M-23/M-29 | `MetricsEngine` + `MetricsAggregator` | `/metrics*` | Metricas | Ninguna (lectura) |
| Diagnostico | M-24 | Integrado en composicion | Resultado en ejecucion | Ejecuciones | Vista dedicada: PARCIAL |
| Integraciones | M-25 | Adapters + estados persistidos | `/integrations` | Integraciones/Configuracion | Escritura externa: BLOQUEADA por credenciales |
| Observabilidad | M-29 | Event store, metricas, alertas, salud | `/events`, `/alerts`, SSE | Observabilidad | Ninguna (lectura) |
| CI/CD | M-30 | `PipelineService` + provider contracts | `/pipelines*` | CI/CD | Remoto: NOT VERIFIED |
| Aprobaciones | M-26/M-30 | Approval records + resolucion autorizada | `/approvals*` | Aprobaciones | Publicacion externa: NO DISPONIBLE |
| Auditoria | M-31 | JSONL append-only | `GET /audit` | Auditoria | Ninguna (lectura) |
| API central | M-31 | Servidor HTTP con auth/roles/proyectos | Si | Cliente del Dashboard | SSO/OIDC: NO DISPONIBLE (M-34) |
| Dashboard | M-32 | SPA TypeScript/DOM/CSS | Consume M-31 | 19 secciones | Ninguna (M-33 integrado) |
| Presupuestos/consumo | M-26/M-30 | Budget, resource units, decisiones | `GET /budgets` | Presupuestos | Medicion de costo monetario: NO DISPONIBLE |
| Configuracion | M-31 | Config segura + estado operativo | `GET /configuration` | Configuracion | Escritura: NO DISPONIBLE |
| Flakiness | M-29 | `MetricsAggregator.flakiness` | `GET /flakiness` | Memoria | Requiere eventos con test_case_id |
| RBAC/identidad | M-34 | Usuarios, roles, sesiones, API keys y politicas persistentes | `/auth/*`, `/admin/*` | Administracion/Seguridad | SSO/OIDC y MFA: NO DISPONIBLE |
| Workspace operativo | M-33 | Panel de misiones, tareas, agentes, actividad SSE, archivos/evidencias, aprobaciones y resultados sobre M-31 | `GET .../missions/{id}/plan|tasks/{taskId}|activity|files`; retry de ejecucion | Workspace | Pausa/reanudacion de mision: NO DISPONIBLE (M-26 no lo soporta) |
| Publicacion externa | M-25/M-30 | Solo solicitud/aprobacion | No | No | Adaptador verificado + aprobacion |

## Resumen

- **COMPLETA (lectura/operacion local):** agentes (lectura), skills (lectura), automatizaciones, ejecuciones, metricas, observabilidad, aprobaciones, auditoria, API y Dashboard.
- **PARCIAL:** Workspace (operativo; pausa/reanudacion de mision no soportadas por M-26), historial, seleccion/impacto, diagnostico, integraciones (sin verificacion remota), flakiness condicionada a eventos.
- **SOLO CONSULTA:** memoria, conocimiento, EVALS, presupuestos, configuracion, agentes/skills/MCP.
- **NO DISPONIBLE:** configuracion de agentes/skills/MCP, pausa/reanudacion de misiones, SSO/RBAC persistente y publicacion externa.
- **BLOQUEADA:** integraciones externas reales sin credenciales/conectividad; CI remoto sin ejecucion autorizada.

No se declaro operativa ninguna funcion sin servicio real detras.

## Ampliacion M-34

| Capacidad | Estado | Evidencia |
|---|---|---|
| Usuarios e identidad | COMPLETA (local) | `SecurityService`/`SecurityStore`; scrypt; UI `#/admin` |
| Autenticacion API key | COMPLETA | Hash SHA-256, alcance, expiracion y revocacion |
| Sesiones | COMPLETA | Login/logout, expiracion, revocacion y listado |
| Roles y permisos | COMPLETA | RBAC persistente y modificable; validacion en servidor |
| Politicas | COMPLETA (local) | Reglas persistentes aplicadas a operaciones y evidencias |
| Aprobaciones | PARCIAL | M-26/M-30/M-34 integradas; sin notificaciones externas |
| Auditoria | COMPLETA | AuditLog + SecurityEvent + espejo M-29 por proyecto |
| Aislamiento por proyecto | COMPLETA | Verificado en API y UI |
| Seguridad de agentes | SOLO CONSULTA | Matriz de permisos efectivos; sin escritura de agentes |
| Seguridad de integraciones | SOLO CONSULTA | Estados M-25 sin credenciales |
| SSO/OIDC/MFA | NO DISPONIBLE | Requiere proveedor externo; contrato documentado |

M-34 se declara **READY LOCAL** para seguridad local; la identidad empresarial federada queda **NOT VERIFIED**.
## Ampliacion M-35

| Capacidad | Estado | Evidencia |
|---|---|---|
| Motor de alertas | COMPLETA (local) | M-29 AlertEngine extendido; un solo motor |
| Reglas configurables | COMPLETA (local) | Persistencia, activacion/desactivacion y alcance |
| Gestion de alertas | COMPLETA (local) | ACK/RESOLVED/DISMISSED, owner, historial, dedupe y grupos |
| Calidad continua | PARCIAL | Indicadores de motores existentes; sin scheduler periodico |
| Acciones automaticas controladas | PARCIAL | Mision, analisis, informe, recomendacion y notificacion local; aprobaciones M-34 |
| Notificaciones | PARCIAL | IN_APP/SSE reales; EMAIL/WEBHOOK NO CONFIGURADOS |
| UI de alertas/calidad | COMPLETA (local) | `#/quality` y panel en Workspace |
| M-36+ | NO DISPONIBLE | Fuera de alcance |

M-35 se declara **READY LOCAL**; los canales externos y CI remoto quedan **NOT VERIFIED**.