# M-34 - Administracion, seguridad y aprobaciones

Estado: **READY LOCAL** (seguridad local y persistente). SSO/OIDC empresarial: **NOT VERIFIED / contrato preparado**. CI remoto: **NOT VERIFIED**.

## 1. Arquitectura

```
Dashboard M-32 / Workspace M-33
   └─ API M-31 (Bearer API key o session token)
        ├─ SecurityService M-34 (identidad, RBAC, sesiones, API keys, politicas, aprobaciones)
        │    └─ SecurityStore (JSON global + lock + escritura atomica)
        ├─ AuditLog M-31 (JSONL de solicitudes)
        ├─ M-29 ObservabilityService (eventos de seguridad por proyecto)
        └─ M-26/M-30 aprobaciones existentes
             └─ motores QA
```

M-34 no reemplaza M-26/M-30: complementa la seguridad administrativa y unifica la consulta de aprobaciones. La autorizacion se aplica en el servidor M-31 antes de los handlers.

## 2. Modelo de identidad

- `UserRecord`: `user_id` estable, username unico, display name, email opcional, estado `ACTIVE|INACTIVE|BLOCKED`, roles, alcance de proyectos (`*` o lista), credencial de password, contadores de intentos y bloqueo temporal.
- Los roles internos son `viewer`, `tester`, `lead`, `admin` (la UI puede mostrarlos en mayusculas).
- Los usuarios son globales; el alcance de proyectos se aplica por usuario/API key/sesion.
- No se inventa federacion de identidad: `sso: false` se declara en la API y la UI.

## 3. Autenticacion

### Password

- `scrypt` con salt aleatorio de 16 bytes, `N=16384`, `r=8`, `p=1`, key length 64.
- Se persisten solo `salt_hex`/`hash_hex` y parametros; nunca el password.
- Comparacion con `timingSafeEqual`.
- Tras 5 fallos la cuenta se bloquea 15 minutos (configurable).

### Sesiones

- Token opaco `qaa_sess_<32 bytes base64url>`; se persiste solo SHA-256.
- TTL por defecto 8 horas; expiracion y revocacion verificadas en cada request.
- Estado `ACTIVE|REVOKED|EXPIRED`; se revocan al bloquear/desactivar usuario o resetear password.
- Logout revoca la sesion actual.

### API keys

- Token `qaa_key_<32 bytes base64url>`; se muestra **una sola vez** al crearla.
- Se persiste solo SHA-256, roles, proyectos, expiracion/revocacion y creador.
- Una key no puede tener roles o proyectos que excedan a su usuario/creador.
- Revocacion inmediata: deja de autenticar.

### Compatibilidad

Las keys de configuracion (`ApiKeyConfig`) se importan al SecurityStore en el bootstrap (solo sus hashes). Los clientes existentes siguen funcionando. Si M-34 no esta configurado, M-31 conserva el modo legacy de API keys de configuracion.

## 4. Roles y permisos (RBAC)

Roles: `viewer`, `tester`, `lead`, `admin`.

Permisos administrados (entre otros): `projects:read`, `agents:read|manage`, `skills:read|manage`, `missions:create|cancel`, `executions:run|retry`, `approvals:read|resolve`, `integrations:read|manage`, `policies:read|manage`, `users:manage`, `roles:manage`, `audit:read`, `security:manage`.

Reglas:

- Denegacion por defecto.
- Rol modificable en runtime; el servidor recalcula permisos en cada request.
- No se puede otorgar un permiso/rol que el actor no posee.
- ADMIN conserva permisos criticos (`users:manage`, `roles:manage`, `security:manage`).
- No se puede eliminar/desactivar al ultimo administrador activo.
- El alcance por proyecto se valida contra la lista configurada.

## 5. Politicas

`PolicyRecord`:

- `scope`: `GLOBAL` o `PROJECT`.
- Reglas: limites de ejecucion/presupuesto, acciones permitidas/prohibidas, operaciones que requieren aprobacion, TTL de aprobacion, prohibicion de autoaprobacion, binding de contenido, retries, concurrencia, acceso a evidencias, escritura de integraciones y publicacion externa.
- Metadatos: estado, ultima modificacion, responsable y motivo.

La politica efectiva es la de proyecto habilitada mas reciente; si no existe, la global. Se aplica en:

- `missions:create`, `executions:run`, `executions:retry`, `evidence:read`, `automations:execute`, `automations:ready`;
- operaciones administrativas (`policies:manage`, roles/API keys cuando la politica lo declare).

`DENY` devuelve 403. `REQUIRE_APPROVAL` devuelve 409 con detalle o genera una aprobacion administrativa (202) en operaciones administrativas.

## 6. Aprobaciones

M-34 agrega aprobaciones administrativas persistentes:

- `approval_id`, proyecto/alcance, operacion, hash del payload, resumen, solicitante, fecha, expiracion, politica, estado, aprobador, decision y motivo.
- Estados: `PENDING`, `APPROVED`, `REJECTED`, `EXPIRED`, `CANCELLED`, `CONSUMED`.
- Controles: vencimiento, resolucion unica, no reutilizacion, verificacion de hash de contenido, no autoaprobacion si la politica lo prohibe y acceso solo con permiso.
- Una aprobacion NO publica resultados externos.

`GET /approvals` unifica M-26/M-30 y (si esta configurado) M-34; la resolucion mantiene rutas separadas por origen.

## 7. Auditoria

- `AuditLog` M-31: cada request autenticado, decision, HTTP, motivo, alcance, riesgo, aprobador y duracion; sin tokens ni cuerpos.
- `SecurityEvent` M-34: login, fallos, revocaciones, cambios de roles/permisos/politicas, API keys, aprobaciones y operaciones administrativas.
- Eventos de seguridad de proyecto se reflejan ademas en M-29.
- Correlacion con `mission_id`, `execution_id`, `task_id` y `trace_id` en metadata cuando esta disponible.
- Solo lectura para usuarios; no hay endpoint de borrado.

## 8. Persistencia y aislamiento

- `automation/.security/security.json` (runtime, ignorado por Git).
- Lock de escritura + archivo temporal + rename; archivo corrupto se conserva como `.corrupt-<timestamp>` y no se pisa.
- Usuarios/roles/politicas: globales.
- Sesiones/API keys: por usuario.
- Politicas y eventos: por proyecto cuando aplica.
- El acceso horizontal se bloquea antes de los handlers.

## 9. API

Autenticacion:

- `POST /api/v1/auth/login`
- `POST /api/v1/auth/logout`
- `GET /api/v1/auth/sessions`
- `POST /api/v1/auth/sessions/{sessionId}/revoke`
- `GET /api/v1/me`

Administracion:

- `GET/POST /api/v1/admin/users`, `GET /admin/users/{id}`
- `POST /admin/users/{id}/roles`, `/status`, `/password`
- `GET /admin/roles`, `GET /admin/permissions`, `POST /admin/roles/{role}/permissions`
- `GET/POST /admin/api-keys`, `POST /admin/api-keys/{id}/revoke`
- `GET /admin/sessions`, `POST /admin/sessions/{id}/revoke`
- `GET/POST /admin/policies`
- `GET /admin/approvals`, `POST /admin/approvals/{id}/resolve`
- `GET /admin/security`, `/admin/security/events`, `/admin/security/agents`

OpenAPI se sirve desde `GET /api/v1/openapi.json`.

## 10. Interfaz

M-32 agrega `#/admin` y `#/security`; M-33 muestra el panel "Seguridad de la sesion"; `#/approvals` incluye aprobaciones M-34 y `#/audit` el registro de solicitudes.

- `#/admin`: usuarios, roles/permisos, API keys, sesiones y politicas.
- `#/security`: resumen, autenticacion, politica efectiva, matriz de agentes por permisos reales y eventos de seguridad.

La UI nunca es la barrera de seguridad: cada accion se autoriza en M-31.

## 11. Pruebas

- `automation/tests/m34-security.spec.ts`: 25 pruebas API (auth, sesiones, revocacion, roles, proyectos, cross-project, default deny, escalamiento, politicas, aprobaciones, auditoria, secretos, evidencia, SSE, administracion e integracion).
- `automation/tests/m34-dashboard.spec.ts`: 11 pruebas de UI (login usuario/password, navegacion/permisos, usuarios, roles, API keys, sesiones, politicas, seguridad, aprobaciones M34, panel de Workspace y accesibilidad).
- Total M-34: **36/36 PASS**.

## 12. Configuracion

1. Definir al menos una API key bootstrap en `ApiServerConfig.auth.keys` (hash SHA-256, nunca el token).
2. Iniciar M-31 con `SecurityService` y un `rootDir` runtime (por defecto `automation/.security`).
3. Ingresar al Dashboard con la key bootstrap.
4. Crear usuarios, asignar roles/alcance, rotar keys y definir politicas desde `#/admin`.
5. Revocar keys/sesiones y revisar `#/security`.

Para un despliegue empresarial faltan OIDC/SSO, MFA, recuperacion de password por canal seguro y un proveedor de identidad real.

## 13. Limitaciones reales

- Sin OIDC/SSO/MFA ni recuperacion de password externa.
- Sin sesiones por cookie: se usa Bearer, por lo que CSRF no aplica; si se agregan cookies debera implementarse.
- Sin envio de notificaciones de aprobacion.
- Sin publicacion externa: aprobaciones no habilitan escrituras remotas por si solas.
- Sin M-35 ni modulos posteriores.
- CI remoto **NOT VERIFIED**.
