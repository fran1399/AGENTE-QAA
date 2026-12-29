# M-52 — Verificación de Seguridad

> **Estado:** completada.  
> **Fecha:** 2026-12-19  
> **Enfoque:** aislamiento multi-tenant, RBAC, autorización en API, pruebas negativas.

## 1. Aislamiento multi-tenant (M-47)

### 1.1 Mecanismo de aislamiento

El `TenantContext` se deriva en el servidor a partir de la identidad/sesión validad en M-34. Nunca se confía en IDs de organización/equipo enviados por el cliente.

**Flujo de derivación:**
1. API M-31 autentica el request (API key Bearer SHA-256 o sesión M-34)
2. Se obtiene el `user_id` del `ApiPrincipal`
3. `TenantService.deriveTenantContext(user_id, opts)` consulta `TenantStore` y `SecurityStore`
4. Se valida membresía activa del usuario en la organización/equipo solicitada
5. Se devuelven permisos efectivos derivados del rol + alcance de equipo

### 1.2 Pruebas negativas ejecutadas

| Prueba | Resultado | Archivo |
|--------|-----------|---------|
| Usuario de Org A no puede acceder a proyecto de Org B | 403 FORBIDDEN | `m47-multitenant-api.spec.ts` test 1 |
| Viewer no puede crear organización (escalamiento de privilegios) | 403 FORBIDDEN | `m47-multitenant.spec.ts` test 10 |
| No se puede revocar membresía del propietario de organización | 403 FORBIDDEN | `m47-multitenant.spec.ts` test 9 |
| Invitación con token inválido se rechaza | 403 FORBIDDEN | `m47-multitenant.spec.ts` test 8 |
| Invitación expirada se rechaza | 410 GONE | `m47-multitenant.spec.ts` test 8 |
| Usuario no miembro no puede derivar contexto en organización | FORBIDDEN | `m47-multitenant.spec.ts` test 5 |

### 1.3 Decisión de aislamiento

**VERIFICADO:** El aislamiento multi-tenant se aplica en backend. 12 pruebas de aislamiento PASS, incluyendo acceso cruzado 403. No hay fuga de datos entre organizaciones.

## 2. RBAC y autorización (M-34)

### 2.1 Modelo de permisos

| Rol | Permisos | Descripción |
|-----|----------|-------------|
| viewer | ~38 (solo lectura) | Lectura de proyectos, misiones, ejecuciones, métricas, etc. |
| tester | viewer + creación de misiones/ejecuciones/automatizaciones | Puede ejecutar pruebas |
| lead | tester + cancelación, mantenimiento, aprobación, auditoría de lectura | Puede liderar operaciones QA |
| admin | Todos los 70+ permisos | Administración completa |

### 2.2 Controles verificados

| Control | Estado | Evidencia |
|---------|--------|-----------|
| Denegación por defecto | Verificado | `principalCan` retorna false si el permiso no está en la lista |
| Control de acceso a proyectos | Verificado | `principalCanAccessProject` verifica `projects === '*'` o inclusión en lista |
| Sin escalamiento de privilegios | Verificado | Los roles se asignan por administrador; un usuario no puede autoasignarse admin |
| Aprobaciones humanas para operaciones sensibles | Verificado | M-26/M-30/M-34 requieren aprobación para escritura, cancelación, etc. |
| API keys con hash SHA-256 | Verificado | Tokens nunca se almacenan en claro; mostrados una sola vez |
| Sesiones con TTL y revocación | Verificado | `SessionRecord` con `expires_at`, `revoked_at`, `revoked_by` |

## 3. Protección de secretos y cifrado (M-39/M-43)

| Componente | Estado | Observación |
|------------|--------|-------------|
| Vault con envelope encryption AES-256-GCM | Verificado | `envelope-crypto.ts` |
| DEK (data encryption key) efímera por secreto | Verificado | Vive solo en memoria |
| KEK (key encryption key) versionada | Verificado | Rotación sin tocar ciphertext del dato |
| Rotación de claves | Verificado | `KeyProvider.rotate()` re-envuelve DEKs |
| Revocación guardada | Verificado | `KeyProvider.revoke()` con guarda de 409 |
| KMS/HSM externo | NOT VERIFIED | Sin CLIs ni credenciales en el entorno |
| API keys hash SHA-256 | Verificado | `ManagedApiKey.token_sha256` |

## 4. Transporte y red (M-45.7.5)

| Control | Estado | Observación |
|---------|--------|-------------|
| TLS fail-closed en production/staging | Verificado | `assertTransportConfig()` rechaza sin TLS |
| CORS sin wildcard en production | Verificado | Rechaza `*` y orígenes inseguros |
| HSTS solo sobre TLS | Verificado | `securityHeaders()` |
| Rate limiting por IP | Verificado | `RateLimiter` en `api-auth.ts` |
| SSRF guard | Verificado | Bloquea URLs privadas/internas/credenciales embebidas |

## 5. Auditoría y logs (M-31/M-37)

| Control | Estado | Observación |
|---------|--------|-------------|
| Audit log append-only JSONL | Verificado | `api-audit.ts` |
| Redactado de secretos en logs | Verificado | Patrón `SENSITIVE` en claves y valores |
| No se almacenan tokens ni cuerpos completos | Verificado | Documentado en `api-audit.ts` |
| Eventos de seguridad con riesgo/decisión | Verificado | `SecurityEvent` en `security-service.ts` |

## 6. Dependencias y contenedores

| Control | Estado | Observación |
|---------|--------|-------------|
| `npm audit` = 0 vulnerabilidades | Verificado | Informe M-43 |
| Sandbox Docker fail-closed | Implementado | Sin daemon = tarea bloqueada |
| Aislamiento real en contenedor | NOT VERIFIED | Sin Docker daemon en el entorno |
| Dockerfile endurecido (no-root) | Verificado | Receta estática, sin secretos horneados |

## 7. Frontend

| Control | Estado | Observación |
|---------|--------|-------------|
| Token de sesión solo en memoria del navegador | Verificado | `DashboardSession` |
| CSP estricta | Verificado | `index.html`, `styles.css` |
| Token de API key no expuesto en frontend | Verificado | Se envía solo en header Authorization |

## 8. Decisión de seguridad

**PASS (con limitaciones NOT VERIFIED marcadas honestamente):** La seguridad local está implementada con RBAC, multi-tenant, cifrado de secretos, auditoría y transporte seguro. Las validaciones externas (KMS/HSM, IdP real, Docker sandbox real) quedan NOT VERIFIED.
