# M-33 - Workspace operativo de AGENTE-QAA

Estado: **READY LOCAL**. Integrado en M-32. CI remoto: **NOT VERIFIED**. M-34: no implementado.

## 1. Objetivo y arquitectura

Workspace es una seccion mas del Dashboard M-32 (`#/workspace`), no otra aplicacion.

```
Workspace (M-32 SPA)
  -> QaApiClient v1
    -> API M-31
      -> M-26 misiones/plan/tareas/agentes/aprobaciones
      -> M-29 eventos y SSE
      -> M-30 ejecuciones/retry
      -> M-21 evidencias/trazabilidad
```

No hay stores nuevos ni orquestacion paralela. La UI no accede al filesystem: solo a endpoints M-31 acotados.

## 2. Pantallas

| Area | Contenido |
|---|---|
| Panel de misiones | Lista por proyecto, estado, progreso, seleccion, creacion |
| Workbench | Objetivo, estado, prioridad, progreso, acciones |
| Plan y tareas | Plan M-26, presupuesto, agentes/skills asignados, dependencias, tabla de tareas |
| Espacio de tarea | Objetivo, agente, estado, dependencias, presupuesto, evidencia, resultado, historial, errores, operaciones |
| Agentes | Panel de catalogo, disponibilidad, detalle, skills, herramientas, permisos, tareas e historial |
| Actividad | Historial de estados, decisiones, aprobaciones y eventos M-29; stream SSE en vivo |
| Archivos | Evidencias controladas de mision con existencia, tamano y contenido acotado |
| Aprobaciones | Solicitudes M-26, decision humana autorizada |
| Resultados | Snapshot persistido de resultados M-26 |

## 3. Capacidades reales

- Crear mision con objetivo, prioridad y contexto JSON.
- Consultar plan, tareas, dependencias, agentes asignados, skills y presupuesto.
- Consultar y cancelar mision segun estado/permiso.
- Consultar tarea y su detalle.
- Consultar agentes y su disponibilidad derivada.
- Ver actividad y recibir eventos SSE de M-29.
- Listar y leer archivos de evidencia autorizados.
- Aprobar/rechazar solicitudes cuando el usuario tiene permiso.
- Reintentar ejecuciones M-30 si la politica lo permite.

## 4. No disponible (declarado en la UI)

- **Pausar/reanudar mision:** M-26 no define estado PAUSED ni operacion de pausa.
- **Reintentar mision M-26 desde la API:** no hay executor M-26 autorizado en M-31; el retry disponible es de ejecuciones M-30.
- **Acciones sobre tareas:** no hay retry/cancel de tarea por API.
- **Configurar agentes/skills/MCP:** no hay servicio de escritura; M-34.
- **Publicacion externa:** las aprobaciones no publican nada.

## 5. Servicios reutilizados

M-26, M-29, M-30, M-21, M-12, M-28 y el cliente/API M-31. No se duplicaron.

## 6. Archivos

- `automation/dashboard/views/workspace.ts`
- `automation/dashboard/routes.ts`, `app.ts`, `styles.css`
- `automation/api/api-services.ts`, `api-server.ts`, `api-contracts.ts`
- `automation/tests/m33-workspace.spec.ts`
- `automation/tests/m31-api.spec.ts` (endpoints de workspace)

## 7. Pruebas

`npx playwright test automation/tests/m33-workspace.spec.ts --workers=1` -> **10/10 PASS**.

Cubre: workspace vacio, creacion de mision, plan, tareas, dependencias, presupuesto, detalle de tarea, operaciones no soportadas, cancelacion, SSE, archivos, aprobaciones, resultados, panel de agentes, permisos y aislamiento.

## 8. Validaciones

| Validacion | Resultado |
|---|---|
| Typecheck | OK |
| Builds runner/API/Dashboard | OK |
| M-33 | 10/10 PASS |
| M-32 | 38/38 PASS |
| M-31 | 38/38 PASS (36 API + 2 E2E) |
| Suite completa serial | **419/419 PASS** |
| Suite completa paralela | **419/419 PASS** |
| Contratos Python | 59/59 OK |
| Bundle automation / qa | VALID / VALID |
| Health check | OK (45 schemas) |
| Demos / matriz | PASS / PASS (3 navegadores) |

## 9. Limitaciones

- API key local en memoria; sin SSO/RBAC persistente (M-34).
- Workspace usa `window.confirm`/`prompt` para confirmaciones sensibles; no es un modal avanzado.
- La evidencia solo es accesible si esta listada por M-26 y dentro de roots autorizados.
- La disponibilidad de agentes es derivada, sin probe runtime de salud.
- CI remoto no verificado.

## 10. Estado real

`READY LOCAL`: integracion funcional, probada contra M-31 real, serial y paralela. No se declaro soporte de pausa/reanudacion ni de configuracion de agentes porque los motores no lo ofrecen.
