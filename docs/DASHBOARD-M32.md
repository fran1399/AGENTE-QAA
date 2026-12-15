# M-32 - Dashboard central de AGENTE-QAA

Estado: **READY LOCAL**. CI remoto: **NOT VERIFIED**. Workspace (M-33) y administracion/SSO (M-34): no implementados.

## 1. Arquitectura

```
Navegador
  └─ Dashboard SPA (TypeScript + DOM nativo + CSS)
       └─ QaApiClient (cliente HTTP versionado v1)
            └─ API M-31 (Bearer API key, permisos, aislamiento, auditoria)
                 └─ Servicios QA M-10/M-20/M-21/M-23/M-25/M-26/M-28/M-29/M-30
                      └─ Motores existentes (Runner M-03, M-27, stores M-12/M-21...)
```

El Dashboard no lee stores internos ni archivos privados del motor. Solo consume M-31. No hay un segundo motor, store, orquestador ni sistema de eventos.

## 2. Tecnologias

- TypeScript estricto, modulos ES.
- DOM nativo; sin framework ni bundler.
- CSS propio, responsive, sin assets externos.
- Servidor estatico Node stdlib (`automation/dashboard/server.ts`).
- Pruebas Playwright contra API M-31 real y stores temporales aislados.
- Reutiliza M-09 (`scanAccessibility`) para la prueba de accesibilidad.

## 3. Pantallas

| Modulo | Ruta | Contenido |
|---|---|---|
| M32.1 Inicio | `#/overview` | Indicadores, misiones, ejecuciones, automatizaciones, alertas, integraciones, pipelines y calidad |
| M32.2 Proyectos | `#/projects` | Proyectos autorizados, detalle, salud, actividad, configuracion y cambio de proyecto |
| M32.3 Misiones | `#/missions` | Misiones, estado, prioridad, progreso, tareas, agentes, resultado, creacion y cancelacion |
| M32.4 Ejecuciones | `#/executions` | Ejecuciones, suite, navegadores, casos, errores, evidencias, reportes, inicio y cancelacion |
| M32.5 Automatizaciones | `#/automations` | Automatizaciones, versiones, estados, validaciones, ejecucion, mantenimiento y READY aprobado |
| M32.6 Metricas | `#/metrics` | Proyecto, agente, automatizacion, suite, tendencias, alertas y suficiencia de datos |
| M32.7 Observabilidad | `#/observability` | Salud, alertas, eventos, filtros, paginacion y SSE en tiempo real |
| M32.8 Trazabilidad | `#/traceability` | Nodos, cadena forward/backward, requisitos, incidencias y evidencias |
| M32.9 Integraciones | `#/integrations` | Adaptadores M-25, estado, disponibilidad, capacidades y faltantes sin credenciales |
| M32.10 CI/CD | `#/pipelines` | Pipelines, quality gates, artefactos, politicas, proveedores y eventos |
| M32.11 Aprobaciones | `#/approvals` | Solicitudes M-26/M-30, riesgo, estado, historial y decision autorizada |
| M32.12 Auditoria | `#/audit` | Actor, proyecto, operacion, decision, resultado y paginacion |
| Ampliacion - Agentes | `#/agents` | Catalogo, especialidades, permisos, skills, herramientas, tareas, misiones, historial, resultados, errores y disponibilidad |
| Ampliacion - Skills y MCP | `#/skills` | Skills, agentes relacionados, adaptadores, dependencias declaradas, servidores MCP, estado y tools verificadas |
| Ampliacion - Memoria | `#/memory` | Memoria M-12, conocimiento M-18/M-19, conflictos, pendientes y flakiness M-29 |
| Ampliacion - EVALS | `#/evals` | Reportes, metricas por agente, zonas de riesgo, priorizacion y disponibilidad de lanzamiento |
| Ampliacion - Presupuestos | `#/budgets` | Limites M-26, consumo, reintentos, replanificaciones, restricciones y politicas M-30 |
| Ampliacion - Configuracion | `#/configuration` | Configuracion segura, estado operativo, integraciones, MCP y operaciones de escritura disponibles/no disponibles |

## 4. Componentes reutilizables

`automation/dashboard/components.ts`:

- `DataTable<T>`: tabla accesible con busqueda, ordenamiento, estado vacio, filas navegables por teclado y caption.
- `card`, `statCard`, `badge`, `pageHeader`.
- Formularios (`formField`, `input`, `select`, `textarea`).
- Estados (`loadingState`, `emptyState`, `errorState`).
- `pager`, `jsonDetails`, `kvGrid`, `toast`, `confirmAction`.

## 5. Navegacion

Sidebar con 22 secciones, filtradas por permisos de la sesion. Header con selector de proyecto activo, usuario/roles y logout. Router por hash. Menu movil con `aria-expanded` y foco visible. Busqueda de secciones en el sidebar y busqueda por tabla en las vistas.

## 6. Integracion API

- `automation/dashboard/api-client.ts`: unica via de datos.
- Envoltura M-31 `{api_version, request_id, data, meta}` y errores `{error:{code,message,details,retryable}}`.
- `GET /api/v1/me` aporta sujeto, roles, permisos y proyectos para la UI.
- Paginacion y filtros se delegan a M-31.
- Ningun componente importa stores de QA.

## 7. Autenticacion

- API key Bearer ingresada por el usuario.
- El token vive **solo en memoria**; recargar exige reingresarlo.
- La URL de API y el proyecto activo (no sensibles) pueden persistir en `localStorage`.
- No hay SSO/OIDC ni usuarios persistentes: limitacion documentada para M-34.
- El Dashboard no es una barrera de seguridad: M-31 autoriza cada operacion.

## 8. Permisos

Roles M-31: `viewer`, `tester`, `lead`, `admin`; cada key declara proyectos. La UI:

- oculta secciones sin permiso (por ejemplo Auditoria para viewer);
- muestra u oculta acciones de escritura segun permiso;
- mantiene el proyecto activo dentro de los autorizados;
- nunca accede a datos de otro proyecto.

Estados de integracion y aprobaciones se muestran sin exagerar verificacion remota.

## 9. Eventos en tiempo real

`QaApiClient.openEventStream()` usa `fetch` con `Authorization` y parsea `text/event-stream` (EventSource no permite cabeceras). Consume el SSE de M-31 montado sobre el `EventStore` de M-29. La vista de Observabilidad permite iniciar/detener el stream y actualiza la tabla con eventos reales. WebSocket no se usa: no hay necesidad duplex demostrada.

## 10. Configuracion

API por defecto: `http://127.0.0.1:3000`. Se puede fijar por query string:

```
http://127.0.0.1:3100/?api=http://127.0.0.1:3000
```

El servidor M-31 debe permitir el origen del Dashboard en `cors_allowed_origins`.

## 11. Ejecucion

```bash
npm run typecheck
npm run build:dashboard
npm run build:api
node automation/.dist/api/cli.js --config automation/api/api.config.json
npm run dashboard:serve
```

Abrir `http://127.0.0.1:3100` e ingresar la API key.

## 12. Pruebas

Comando:

```bash
npx playwright test automation/tests/m32-dashboard.spec.ts --workers=1
```

Resultado: **38/38 PASS**. Cubre inicio, navegacion, autenticacion, roles, permisos, cambio de proyecto, aislamiento, inicio, misiones, ejecuciones, detalle, automatizaciones, agentes, skills/MCP, memoria/conocimiento, EVALS, presupuestos, configuracion, metricas, observabilidad, SSE, trazabilidad, evidencias, integraciones, pipelines, aprobaciones, auditoria, filtros, paginacion, errores, estados vacios, responsividad, accesibilidad M-09, actualizacion en tiempo real, operaciones sensibles y E2E integrado con M-31.

## 13. Limitaciones

- API key local en memoria; no hay SSO ni RBAC persistente (M-34).
- No hay backend de sesiones: el navegador llama directamente a M-31 con CORS explicito.
- Sin publicacion externa: aprobaciones no equivalen a publicacion.
- Sin Workspace M-33.
- Sin Dashboard remoto verificado: CI remoto **NOT VERIFIED**.
- La suite completa paso **419/419 en serial** y **419/419 en paralelo** tras la ampliacion; se mantiene seguimiento por historial previo de flakiness ya corregida.
