# Informe final M-32 - Dashboard central de AGENTE-QAA

**Estado final: READY LOCAL.** CI remoto: **NOT VERIFIED**. M-33 Workspace y M-34 no implementados.

## 1. Estado final M-32

Dashboard funcional conectado a la API M-31, con 22 secciones operativas, autenticacion local por API key, autorizacion por roles/proyecto, tablas accesibles, filtros, paginacion, estados de carga/vacio/error, acciones sensibles con confirmacion y SSE. No es un prototipo visual: las pruebas ejercitan la API M-31 real y stores temporales aislados.

## 2. Arquitectura

`Dashboard (SPA) -> QaApiClient v1 -> API M-31 -> servicios QA M-10/M-20/M-21/M-23/M-25/M-26/M-28/M-29/M-30 -> motores existentes`.

El Dashboard no importa stores internos ni lee archivos privados del motor. No se creo un segundo motor, store, orquestador ni sistema de eventos.

## 3. Tecnologias utilizadas

- TypeScript estricto, modulos ES.
- DOM nativo y CSS propio; sin framework ni bundler.
- Servidor estatico Node stdlib.
- Playwright para pruebas de UI/E2E.
- M-09 `scanAccessibility` para accesibilidad automatizada.
- M-31 como unico backend.

## 4. Pantallas

1. Inicio / resumen general.
2. Proyectos.
3. Misiones.
4. Ejecuciones QA.
5. Automatizaciones.
6. Metricas y calidad.
7. Observabilidad.
8. Trazabilidad y evidencias.
9. Integraciones.
10. CI/CD.
11. Aprobaciones.
12. Auditoria.

Cada pantalla consume los endpoints M-31 correspondientes y muestra estados vacios cuando no hay datos.

## 5. Componentes

- `DataTable<T>` accesible: busqueda, ordenamiento, caption, filas navegables con Enter/Espacio y estado vacio.
- `card`, `statCard`, `badge`, `pageHeader`.
- Formularios (`formField`, `input`, `select`, `textarea`).
- `loadingState`, `emptyState`, `errorState`.
- `pager`, `jsonDetails`, `kvGrid`, `toast`, `confirmAction`.

## 6. Rutas de navegacion

Router por hash: `#/overview`, `#/projects`, `#/missions`, `#/executions`, `#/automations`, `#/metrics`, `#/observability`, `#/traceability`, `#/integrations`, `#/pipelines`, `#/approvals`, `#/audit`.

La navegacion se filtra por permisos. El selector de proyecto activo se mantiene en el header.

## 7. Integracion API

- Cliente unico `automation/dashboard/api-client.ts`.
- Envoltura versionada M-31 y errores normalizados.
- `GET /api/v1/me` para sujeto, roles, permisos y proyectos.
- Paginacion/filtros delegados a M-31.
- SSE con `fetch` streaming y `Authorization` (EventSource no permite cabeceras).
- OpenAPI disponible en M-31 para clientes futuros.

## 8. Autenticacion

API key Bearer local. El token se mantiene **solo en memoria**; recargar exige reingresarlo. URL de API y proyecto activo no sensibles pueden persistir en `localStorage`. No se implemento SSO/OIDC ni usuarios persistidos: limitacion para M-34.

## 9. Permisos

Roles M-31 `viewer`, `tester`, `lead`, `admin`, con proyectos autorizados por key. La UI oculta secciones/acciones sin permiso, pero la autorizacion real la aplica siempre M-31. Viewer no ve Auditoria ni botones de escritura; tester crea misiones e inicia ejecuciones; lead aprueba/cancela; admin tiene todos los permisos.

## 10. Actualizacion en tiempo real

SSE sobre el `EventStore` de M-29. La vista de Observabilidad permite iniciar/detener el stream y actualiza la tabla con eventos reales. WebSocket no se uso porque no hay necesidad duplex demostrada.

## 11. Accesibilidad

- Landmarks, skip link, jerarquia de encabezados y etiquetas de formulario.
- Foco visible, navegacion por teclado, tablas con caption y `aria-sort`.
- `aria-live` para toasts/estados.
- Escaneo M-09 sin hallazgos `critical` ni `serious`.

## 12. Responsividad

Diseno adaptable de escritorio a movil: sidebar off-canvas con boton `aria-expanded`, grillas que colapsan, tablas con scroll horizontal y header reorganizado. Probado a 390x844 y en viewport de escritorio.

## 13. Pruebas

`npx playwright test automation/tests/m32-dashboard.spec.ts --workers=1` -> **38/38 PASS**.

Cubre: inicio, navegacion, autenticacion, roles, permisos, cambio de proyecto, aislamiento, resumen, misiones, ejecuciones y detalle, automatizaciones, metricas, observabilidad, SSE, trazabilidad, evidencias, integraciones, pipelines, aprobaciones, auditoria, filtros, paginacion, errores API, estados vacios, responsividad, accesibilidad, actualizacion en tiempo real, operaciones sensibles y E2E integrado con M-31.

## 14. Validaciones

| Validacion | Resultado |
|---|---|
| Typecheck | OK |
| Build runner/API/Dashboard | OK |
| M-32 | 38/38 PASS |
| M-31 | 38/38 PASS (36 API + 2 E2E) |
| Suite completa serial | **419/419 PASS** |
| Suite completa paralela | **419/419 PASS** |
| Integracion Python | 10/10 OK |
| Contratos Python | 59/59 OK |
| Bundle automation / qa | VALID / VALID |
| Health check | OK (45 schemas) |
| Demos Web/API | PASS |
| Matriz navegadores | PASS (Chromium/Firefox/WebKit) |

## 15. Archivos creados y modificados

Creados: `automation/dashboard/*` (app, cliente, sesion, router, rutas, componentes, utilidades, 12 vistas, HTML, CSS, servidor, tsconfig), `automation/tests/m32-dashboard.spec.ts`, `m32-helpers.ts`, `docs/reference/DASHBOARD-M32.md`, `docs/archive/missions/M-31-M-40/M32_FINAL_REPORT.md`, schemas/registros API previos.

Modificados: `package.json` (`build:dashboard`, `dashboard:serve`, pretest), M-31 (`/me`, CORS, suite/navegadores, contenido de evidencia), `qa` registry/tests, documentos maestros, `CHANGELOG.md`, `docs/reference/API-M31.md`, `docs/archive/missions/M-31-M-40/M31_FINAL_REPORT.md`.

## 16. Limitaciones

- API key local en memoria; sin SSO/OIDC ni RBAC persistente (M-34).
- Sin backend de sesiones: el navegador llama a M-31 con CORS explicito.
- Sin publicacion externa: una aprobacion no publica nada.
- Sin M-33 Workspace.
- CI remoto no verificado.
- La estabilidad paralela se demostro en dos corridas consecutivas; se mantiene seguimiento.

## 17. Estado de CI remoto

**NOT VERIFIED.** No se ejecuto GitHub Actions/GitLab CI remoto; no hay run ID, URL ni artefactos remotos. No se hicieron commits, push, tags ni releases.

## 18. Proximos pasos

1. Ejecutar CI remoto con autorizacion explicita y registrar evidencia.
2. M-34: identidad real, RBAC persistente, gestion de usuarios/secretos y aprobaciones.
3. M-33 Workspace solo con nueva autorizacion.
4. Mantener el Dashboard como consumidor de M-31; no mover logica QA a la UI.

---

## 19. Ampliacion integral 2026-12-06

Se amplio M-32 sin reconstruirlo: 22 secciones y 37 pruebas UI/E2E.

**Nuevas pantallas:** Agentes, Skills y MCP, Memoria y conocimiento, EVALS, Presupuestos, Configuracion.

**Nuevos endpoints M-31:** `/agents`, `/agents/{id}`, `/skills`, `/mcp`, `/memory`, `/knowledge`, `/evals`, `/budgets`, `/flakiness` y `/configuration`, con permisos de lectura, aislamiento por proyecto y auditoria.

**Capacidades reales agregadas:** catalogo de agentes con permisos M-26 y actividad derivada de misiones; skills OpenCode y relaciones inferidas; MCP declarado sin conexion simulada; memoria/conocimiento paginados y redactados; flakiness M-29; EVALS existentes; presupuestos/consumo M-26; configuracion segura sin escrituras.

**No disponible (declarado en UI y API):** configurar/activar/desactivar agentes, escribir skills o MCP, lanzar EVALS sin dataset, borrar memoria/conocimiento, SSO/RBAC persistente, publicacion externa y Workspace M-33.

Matriz completa: `docs/archive/missions/M-31-M-40/M32-COVERAGE-MATRIX.md`.