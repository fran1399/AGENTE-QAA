# M-47 — Arquitectura Multi-Tenant (QANTERA / AGENTE-QAA)

**Fecha:** 2026-12-17
**Estado:** Documentación de la arquitectura multi-tenant de M-47.
**Producto real:** QANTERA (AGENTE-QAA), rama `main`, cambios en working tree (sin commits/push/tags/releases).
**No es Release Candidate ni Production Ready.**

---

## 1. Objetivo y alcance

Evolucionar QANTERA para soportar múltiples organizaciones y equipos dentro de una misma plataforma, con **aislamiento real de datos** en el backend, las consultas, las operaciones, los recursos y los procesos autónomos.

No se implementa un multi-tenant superficial basado únicamente en filtros visuales. El aislamiento se aplica en el servidor (M-31 API) y se deriva de la identidad/sesión validada, nunca de un identificador enviado por el cliente.

La arquitectura **reutiliza** M-10 (proyectos), M-34 (identidad/RBAC), M-31 (API), M-26 (misiones), M-30 (pipeline), M-29/M-35 (observabilidad/alertas) y M-37 (auditoría). No se duplica autenticación, RBAC, proyectos, persistencia, API ni gestión de usuarios.

---

## 2. Modelo de datos multi-tenant

### 2.1 Entidades

| Entidad | Descripción | Relaciones |
|---|---|---|
| **Organization** | Tenant / organización propietaria de recursos. Tiene un `owner_user_id` (usuario M-34). | 1:N con Team, 1:N con Membership, 1:N con Project (vía `organization_id`) |
| **Team** | Equipo dentro de una organización. Tiene un `admin_user_id` opcional. | N:1 con Organization, N:M con Membership (vía `team_id`) |
| **Membership** | Relación usuario ↔ organización. Un usuario puede pertenecer a varias organizaciones. Tiene `role` y `permissions` efectivos. | N:1 con Organization, N:1 con Team (opcional), N:1 con User (M-34) |
| **Invitation** | Invitación de un correo a unirse a una organización (o equipo). Token de un solo uso. | N:1 con Organization, N:1 con Team (opcional) |
| **Project** (M-10) | Proyecto existente. Ahora lleva `organization_id` (opcional; proyectos legacy sin organización siguen funcionando). | N:1 con Organization |

### 2.2 Jerarquía

```
Organization (tenant)
├── Owner (usuario M-34)
├── Teams
│   └── Members (con rol dentro del equipo)
├── Memberships (usuario ↔ organización, con rol y permisos efectivos)
├── Invitaciones (pendientes de aceptación)
└── Projects (cada proyecto pertenece a una organización)
```

### 2.3 Reglas del modelo

- Un usuario puede pertenecer a **varias organizaciones** (vía múltiples membresías).
- Una organización puede tener **varios equipos**.
- Los equipos acceden únicamente a recursos autorizados (vía membresía en el equipo).
- Un proyecto **pertenece a una organización** (`organization_id` en `ApiProjectConfig`).
- Las membresías tienen estados y ciclo de vida: `ACTIVE`, `INVITED`, `SUSPENDED`, `REVOKED`.
- El cambio de organización activa se valida en servidor (se deriva del contexto de tenant, no del cliente).
- Los identificadores de tenant **nunca se confían únicamente al frontend**.

---

## 3. Aislamiento de datos (backend)

### 3.1 Capas con aislamiento

| Capa | Mecanismo de aislamiento |
|---|---|
| API y middleware | `GET /api/v1/ready` + contexto de tenant derivado en `QaApiServer.handle()`; `requireProjectAccess` verifica que el proyecto pertenezca a la organización activa del usuario |
| Consultas y repositorios | `projectConfig(projectId)` devuelve `organization_id`; se rechaza acceso cruzado con 403 |
| Persistencia | Stores JSON por proyecto (M-10); cada proyecto tiene su `organization_id` |
| Ejecuciones | M-26/M-30/M-27: las misiones y ejecuciones heredan el contexto de organización del usuario que las inicia |
| Evidencias | Almacenadas por proyecto (M-02/M-21); el proyecto está acotado a una organización |
| Archivos y artefactos | Directorios por proyecto bajo `data_root` (M-10) |
| Secretos | Vault por proyecto (M-43/M-45.7.2); el proyecto pertenece a una organización |
| Integraciones | Conexiones enterprise por proyecto (M-38/M-45.7.4) |
| Knowledge y memoria | Por proyecto (M-12/M-19) |
| Logs y reportes | Eventos con `project_id`; el proyecto acota la organización |
| Operaciones administrativas | Auditoría de cada acción (M-37) con `organization_id` implícita vía proyecto |

### 3.2 Prevención de ataques

| Amenaza | Control |
|---|---|
| IDOR | `requireProjectAccess` rechaza acceso a proyectos de otra organización (403) |
| Acceso cruzado por IDs conocidos | El `organization_id` del proyecto se compara contra el contexto de tenant del servidor |
| Confusión de tenant | El contexto se deriva de la identidad/sesión, nunca de IDs enviados por el cliente |
| Escalamiento horizontal/vertical | Los permisos efectivos se calculan desde el rol de membresía; un `viewer` no obtiene permisos de `lead` al cambiar de organización |
| Fuga por búsquedas | `GET /api/v1/organizations` filtra solo las organizaciones donde el usuario es miembro activo |
| Fuga por exportaciones | Los paquetes de auditoría (M-37) acotan al proyecto/organización del solicitante |
| Fuga por cachés | No hay cachés compartidas entre organizaciones; cada sesión deriva su propio contexto |
| Fuga por tareas asíncronas | Las misiones M-26 heredan el `user_id` y el contexto de organización del creador |
| Reutilización indebida de sesiones | Las sesiones M-34 están vinculadas a un usuario; el contexto de tenant se re-deriva por request |
| Acceso indirecto por agentes | Los agentes M-41 ejecutan con el contexto del usuario que inició la tarea |

### 3.3 Denegación por defecto

Toda operación deriva el contexto autorizado desde la identidad y sesión validadas. Si no hay membresía activa en la organización solicitada, los permisos son vacíos y el acceso se deniega.

---

## 4. Componentes implementados (M-47)

| Componente | Archivo | Responsabilidad |
|---|---|---|
| Contratos de multi-tenant | `automation/security/multitenant-contracts.ts` | Interfaces de Organization, Team, Membership, Invitation, TenantContext, errores |
| Servicio de multi-tenant | `automation/security/multitenant-service.ts` | CRUD de organizaciones, equipos, membresías, invitaciones; derivación de TenantContext en servidor |
| Persistencia de tenant | `automation/security/tenant-store.ts` | Archivo `automation/.security/tenants.json` con lock y escritura atómica (mismo patrón que SecurityStore M-34) |
| Aislamiento en API | `automation/api/api-server.ts` | `tenantService` inyectado; `tenantContext` derivado en `handle()`; `requireProjectAccess` verifica `organization_id` |
| Contrato de proyecto | `automation/api/api-contracts.ts` | `ApiProjectConfig.organization_id` (opcional; proyectos legacy sin organización siguen funcionando) |
| Cliente API (Dashboard) | `automation/dashboard/api-client.ts` | Métodos para organizaciones, equipos, membresías, aceptación de invitaciones |
| UI de administración | `automation/dashboard/views/organizations.ts` | Vista unificada con pestañas (organizaciones, equipos, miembros, invitaciones) |
| Rutas del dashboard | `automation/dashboard/routes.ts`, `app.ts` | Ruta `#/organizations` registrada en el router y el shell |

---

## 5. Reutilización y anti-duplicación

- **No se duplica RBAC ni autenticación:** se reutiliza M-34 (SecurityService, SecurityStore, roles, permisos, sesiones, API keys). Los permisos efectivos de una membresía se derivan de los roles M-34.
- **No se duplica persistencia:** `TenantStore` usa el mismo patrón (JSON + lock + escritura atómica) que `SecurityStore` de M-34, en el mismo directorio `automation/.security/`, con archivo `tenants.json` separado (no se modifica `SecurityState` de M-34).
- **No se duplica el modelo de proyectos:** `ProjectContext` de M-10 se extiende con `organization_id` en `ApiProjectConfig`; no se crea un segundo modelo de proyecto.
- **No se crea un segundo runner, runtime, orquestador, API, persistencia ni sistema de métricas/alertas.**

---

## 6. Estados permitidos y limitaciones

- Los cambios de M-47 están en **working tree** (sin commits/push/tags/releases).
- El dashboard tiene una vista de administración de organizaciones (`#/organizations`). El selector de organización en el header del shell queda como mejora futura (requiere cambios en `DashboardSession` para rastrear la organización activa).
- Los proyectos legacy sin `organization_id` siguen funcionando (compatibilidad histórica).
- Docker/KMS/IdP/conectores/CA reales siguen `NOT VERIFIED` (heredado de M-45.9/M-46).
