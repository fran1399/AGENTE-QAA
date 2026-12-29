# M-47 — Aislamiento de Datos (QANTERA / AGENTE-QAA)

**Fecha:** 2026-12-17
**Estado:** Controles de aislamiento de datos por organización/equipo.
**Producto real:** QANTERA (AGENTE-QAA), rama `main`, cambios en working tree (sin commits/push/tags/releases).
**No es Release Candidate ni Production Ready.**

---

## 1. Principio

El aislamiento de datos se aplica **en el backend**, nunca únicamente en el frontend. Una respuesta visualmente oculta no demuestra aislamiento. Toda consulta, operación, recurso y proceso autónomo debe derivar el contexto de organización desde la identidad y sesión validadas en el servidor.

---

## 2. Capas con aislamiento de tenant

### 2.1 API y middleware (M-31 + M-47)

- `QaApiServer.handle()` deriva un `TenantContext` para cada request autenticado, usando `TenantService.deriveTenantContext(user_id)`.
- El `TenantContext` incluye `organization_id`, `team_id`, `membership`, `permissions` y `scope` (`GLOBAL` / `ORGANIZATION` / `TEAM`).
- `requireProjectAccess(ctx, projectId)` verifica que el proyecto consultado pertenezca a la organización activa del usuario (`projectCfg.organization_id === ctx.tenantContext.organization_id`). Si no, responde **403 FORBIDDEN**.
- `requirePermission(ctx, permission)` verifica que la membresía del usuario tenga el permiso solicitado; si no, **403 FORBIDDEN**.

### 2.2 Consultas y repositorios

- `QaApiServices.projectConfig(projectId)` devuelve `ApiProjectConfig` que incluye `organization_id` (campo añadido en M-47).
- Los proyectos legacy sin `organization_id` siguen funcionando (compatibilidad histórica); solo se aplica aislamiento estricto cuando el proyecto tiene organización asignada y el usuario tiene una organización activa.

### 2.3 Persistencia (M-10 + M-47)

- Los stores JSON por proyecto (`automation/.projects/<project_id>/...`) están acotados a un proyecto.
- Cada proyecto tiene su `organization_id`, por lo que todos los datos de un proyecto (baselines M-08, stores M-05, evidencias, reportes, conocimiento M-12/M-19) pertenecen indirectamente a una organización.
- No hay una segunda persistencia; se extiende el modelo existente con `organization_id`.

### 2.4 Ejecuciones y misiones autónomas (M-26 + M-30 + M-27)

- Las misiones y ejecuciones se inician con el `user_id` del usuario autenticado.
- El contexto de organización del usuario se hereda a la misión y la ejecución.
- Los procesos autónomos (agentes M-41) ejecutan con el contexto del usuario que inició la tarea; no pueden acceder a proyectos de otra organización.

### 2.5 Evidencias y archivos (M-02 + M-21 + M-37)

- Las evidencias y reportes se almacenan por proyecto (directorios aislados).
- Los paquetes de auditoría (M-37) acotan al proyecto/organización del solicitante.
- No hay exportación de datos entre organizaciones.

### 2.6 Secretos e integraciones (M-43 + M-38 + M-45.7.x)

- El vault de secretos (envelope AES-256-GCM) está por proyecto.
- Las conexiones enterprise están por proyecto (M-38/M-45.7.4).
- Los proyectos pertenecen a una organización, por lo que los secretos e integraciones quedan acotados a la organización del proyecto.

### 2.7 Knowledge y memoria (M-12 + M-19)

- El conocimiento y la memoria se almacenan por proyecto (M-10).
- Quedan acotados a la organización del proyecto.

### 2.8 Logs y reportes (M-29 + M-35)

- Los eventos de observabilidad incluyen `project_id`; el proyecto acota la organización.
- Las alertas (M-35) se evalúan por proyecto/organización.

### 2.9 Operaciones administrativas (M-34 + M-37)

- Cada acción administrativa genera un `SecurityEvent` con actor, acción, recurso y resultado.
- Los paquetes de auditoría y la cadena de hashes (M-37) permiten verificar la integridad de las acciones administrativas por organización.

---

## 3. Prevención de ataques específicos

| Ataque | Control implementado | Verificación |
|---|---|---|
| IDOR (acceso directo a objetos inseguros) | `requireProjectAccess` rechaza proyectos de otra organización (403) | Prueba M-47 API: usuario de Org A → proyecto de Org B = 403 |
| Acceso cruzado por IDs conocidos | `organization_id` del proyecto se compara contra el contexto de tenant del servidor | Prueba M-47 API |
| Confusión de tenant | Contexto derivado de identidad/sesión, nunca de IDs del cliente | `deriveTenantContext` en servidor |
| Escalamiento horizontal (más datos) | Permisos calculados desde rol de membresía; sin herencia implícita entre organizaciones | `permissionsForRoleFromSecurity` |
| Escalamiento vertical (más privilegios) | Un `viewer` en una organización no obtiene permisos de `lead`/`admin` en otra | Prueba M-47 backend: escalamiento de privilegios |
| Fuga por búsquedas | `GET /api/v1/organizations` filtra solo organizaciones donde el usuario es miembro activo | Servicio M-47 |
| Fuga por exportaciones | Paquetes de auditoría acotados al proyecto/organización del solicitante | M-37 |
| Fuga por cachés | No hay cachés compartidas entre organizaciones | Arquitectura M-47 |
| Fuga por tareas asíncronas | Misiones M-26 heredan el `user_id` y contexto de organización del creador | M-26 + M-47 |
| Reutilización indebida de sesiones | Sesiones M-34 vinculadas a un usuario; contexto re-derivado por request | M-34 + M-47 |
| Acceso indirecto por agentes/herramientas | Agentes M-41 ejecutan con contexto del usuario que inició la tarea | M-41 + M-47 |

---

## 4. Denegación por defecto

Toda operación deriva el contexto autorizado desde la identidad y sesión validadas. Si no hay membresía activa en la organización solicitada, los permisos son vacíos y el acceso se deniega.

---

## 5. Pruebas de aislamiento (M-47)

| Prueba | Archivo | Resultado |
|---|---|---|
| Usuario de Org A no accede a proyecto de Org B (HTTP 403) | `automation/tests/m47-multitenant-api.spec.ts` | PASS |
| Usuario de Org A accede a proyecto de Org A (HTTP 200) | `automation/tests/m47-multitenant-api.spec.ts` | PASS |
| No se deriva contexto en organización donde no es miembro | `automation/tests/m47-multitenant.spec.ts` (#5) | PASS |
| `requirePermission` deniega permiso no asignado | `automation/tests/m47-multitenant.spec.ts` (#6) | PASS |
| No se puede revocar al propietario de organización | `automation/tests/m47-multitenant.spec.ts` (#9) | PASS |
| Escalamiento de privilegios (viewer en dos organizaciones) | `automation/tests/m47-multitenant.spec.ts` (#10) | PASS |

---

## 6. Limitaciones

- El selector de organización activa en el header del dashboard queda como mejora futura.
- No hay aislamiento físico de bases de datos (persistencia JSON por proyecto, una instancia por root).
- Docker/KMS/IdP/conectores/CA reales siguen `NOT VERIFIED` (heredado de M-45.9/M-46).
