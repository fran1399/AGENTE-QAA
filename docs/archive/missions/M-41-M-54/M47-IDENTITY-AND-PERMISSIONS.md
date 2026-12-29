# M-47 — Identidad y Permisos (QANTERA / AGENTE-QAA)

**Fecha:** 2026-12-17
**Estado:** Modelo de identidad, roles y permisos para multi-tenancy.
**Producto real:** QANTERA (AGENTE-QAA), rama `main`, cambios en working tree (sin commits/push/tags/releases).
**No es Release Candidate ni Production Ready.**

---

## 1. Principio

M-47 **reutiliza M-34** (identidad, RBAC, sesiones, API keys, políticas y aprobaciones) sin duplicar autenticación ni autorización. Los roles y permisos de M-34 son la base; el modelo multi-tenant añade el ámbito de organización y equipo como capa de aislamiento sobre los roles existentes.

No se crea un segundo sistema de identidad, RBAC ni permisos.

---

## 2. Roles y permisos (M-34, reutilizados)

Los roles de M-34 (`API_ROLES`) y sus permisos (`ROLE_PERMISSIONS`) se mantienen sin cambios:

| Rol | Permisos representativos |
|---|---|
| `viewer` | Lectura de proyectos, misiones, ejecuciones, métricas, trazabilidad, evidencia |
| `tester` | Lectura + crear misiones/ejecuciones/automatizaciones, ejecutar agentes |
| `lead` | Lectura + cancelar misiones/ejecuciones, aprobar automatizaciones, aprobar aprobaciones, leer usuarios/roles/políticas, gestionar calidad/alertas |
| `admin` | Todos los permisos de la API |

Los permisos se listan en `API_PERMISSIONS` (`automation/api/api-contracts.ts`).

---

## 3. Modelo de identidad extendido (M-47)

M-34 ya define `UserRecord` (usuario con `user_id`, `username`, `roles`, `project_scopes`, `status`). M-47 no duplica este modelo: **los usuarios siguen siendo de M-34**.

M-47 añade (en `automation/security/multitenant-contracts.ts`):

| Entidad | Campo clave | Descripción |
|---|---|---|
| `MembershipRecord` | `user_id` | Usuario de M-34 (no se duplica) |
| `MembershipRecord` | `organization_id` | Organización a la que pertenece |
| `MembershipRecord` | `team_id` | Equipo opcional dentro de la organización |
| `MembershipRecord` | `role` | Rol dentro de la organización (adapta `ApiRole` de M-34) |
| `MembershipRecord` | `permissions` | Permisos efectivos derivados del rol (cálculo en servidor) |
| `MembershipRecord` | `status` | `ACTIVE` / `INVITED` / `SUSPENDED` / `REVOKED` |

Un usuario puede tener **múltiples membresías** (una por organización), cada una con su propio rol y permisos efectivos.

---

## 4. Derivación de permisos efectivos

Los permisos efectivos de un usuario en una organización se calculan en servidor (`TenantService.permissionsForRoleFromSecurity`) a partir de los roles definidos en el estado de seguridad de M-34 (`SecurityState.roles`). No se duplica `ROLE_PERMISSIONS`.

Flujo de autorización para una operación:

1. El cliente se autentica (API key o sesión M-34) → `principal` con `user_id`, `roles`, `project_scopes`, `permissions` (globales).
2. El servidor deriva el `TenantContext` para el `user_id` y la organización/equipo solicitados.
3. Se verifican los permisos de la membresía en la organización activa (`ctx.tenantContext.permissions`).
4. `requirePermission(ctx, permiso)` rechaza con 403 si el permiso no está en la membresía.
5. `requireProjectAccess(ctx, projectId)` verifica además que el proyecto pertenezca a la organización activa (403 si no).

El contexto de tenant **se deriva en servidor**; el cliente nunca impone un `organization_id` ni `team_id`.

---

## 5. Matriz de roles propuesta para multi-tenant

Los roles de M-34 se adaptan al ámbito de organización. Esta es una propuesta inicial que debe justificarse frente a las convenciones existentes.

| Rol de organización | Alcance | Permisos efectivos (derivados de M-34) |
|---|---|---|
| `viewer` | Organización | Lectura de organizaciones, equipos, miembros, proyectos de la org, ejecuciones, métricas, evidencia |
| `tester` | Organización | Lectura + crear misiones, ejecuciones, automatizaciones, ejecutar agentes dentro de la org |
| `lead` | Organización | Lectura + cancelar misiones/ejecuciones, aprobar automatizaciones, leer usuarios/roles/políticas de la org, gestionar calidad/alertas |
| `admin` | Organización | Todos los permisos dentro de la organización (excepto operaciones globales que requieren `admin` de plataforma) |
| `Organization Owner` | Organización | Propietario de la organización; no puede ser revocado (`CANNOT_REVOKE_OWNER`); puede suspender/reactivar/archivar la organización |
| `Team Administrator` | Equipo | Gestionar miembros del equipo, crear equipos, suspender/activar equipos |

**Regla importante:** Un administrador de equipo **no se convierte en administrador global** ni en propietario de la organización automáticamente. Los roles de equipo son independientes de los roles de organización y de los roles de plataforma (M-34).

---

## 6. Operaciones administrativas y auditoría

Toda acción administrativa (crear organización, crear equipo, agregar miembro, cambiar rol, revocar membresía, invitar, aceptar invitación, suspender organización) genera un evento de auditoría (`SecurityEvent` de M-34) con:
- `actor` (usuario que ejecuta)
- `organization_id` (implícita vía el proyecto o el contexto de tenant)
- `action` y `resource`
- `result` (`SUCCESS` / `DENIED`)
- `reason`

Los eventos se reflejan en M-29 (observabilidad) y en los paquetes de auditoría de M-37.

---

## 7. Validaciones y denegación por defecto

| Validación | Comportamiento |
|---|---|
| Usuario no miembro de la organización | Permisos vacíos; acceso denegado (403) |
| Organización no activa | Acceso denegado (403) |
| Rol inválido | 400 `VALIDATION_ERROR` |
| Usuario ya miembro activo | 409 `ALREADY_MEMBER` |
| Revocar propietario de organización | 403 `CANNOT_REVOKE_OWNER` |
| Invitación expirada | 410 `INVITATION_INVALID` |
| Token de invitación inválido | 403 `INVITATION_INVALID` |
| Dominio de correo no permitido | 403 `FORBIDDEN` |

---

## 8. Limitaciones

- El dashboard tiene una vista de administración (`#/organizations`), pero el **selector de organización activa en el header del shell** queda como mejora futura (requiere cambios en `DashboardSession` para rastrear la organización activa del usuario).
- No hay SSO/OIDC/MFA real (heredado de M-45.9/M-46: `NOT VERIFIED`).
- Los permisos son en memoria del servidor; no hay persistencia separada de permisos por organización (se derivan de los roles M-34).
