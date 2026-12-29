# M-51 — Resultados de Seguridad

> **Estado:** evaluada localmente.  
> **Fecha:** 2026-12-19  
> **Clasificación:** Hallazgos confirmados vs. riesgos teóricos claramente diferenciados.

## 1. Autenticación

| Componente | Implementación | Estado | Evidencia |
|------------|---------------|--------|-----------|
| API keys | SHA-256 hash, nunca en claro | READY LOCAL | `api-auth.ts`, `security-service.ts` |
| Usuario/password | scrypt+salt, sesiones M-34 | READY LOCAL | `security-contracts.ts`, `security-service.ts` |
| Sesiones | Token opaco hasheado, TTL, revocable | READY LOCAL | `SessionRecord`, `SecurityStore` |
| OIDC/SSO | Flujo Authorization Code + PKCE integrado | NOT VERIFIED (IdP real) | `identity-service.ts`, pruebas con IdP local firmado |
| MFA | Delegado al IdP, evidencia `amr`/`acr` requerida | NOT VERIFIED (IdP real) | `identity-service.ts` |

**Hallazgo:** No hay credenciales en claro en el repositorio ni documentos. La autenticación local es base identificada, no identidad empresarial.

## 2. Autorización y RBAC

| Componente | Implementación | Estado | Evidencia |
|------------|---------------|--------|-----------|
| Roles | viewer, tester, lead, admin | READY LOCAL | `API_ROLES`, `ROLE_PERMISSIONS` |
| Permisos | 70+ permisos granulares | READY LOCAL | `API_PERMISSIONS` |
| Control de acceso | `principalCan`, `principalCanAccessProject` | READY LOCAL | `api-auth.ts` |
| Denegación por defecto | Sí, sin escalamiento de privilegios | READY LOCAL | `SecurityService`, `TenantService` |
| Aprobaciones humanas | Para operaciones sensibles (M-26/M-30/M-34) | READY LOCAL | `AdminApproval`, `PolicyRecord` |

**Hallazgo confirmado:** La autorización se aplica en servidor (M-31 + M-34 + M-47), nunca decidida por el frontend. No se puede escalar privilegios desde el cliente.

## 3. Multi-tenancy y aislamiento de datos

| Componente | Implementación | Estado | Evidencia |
|------------|---------------|--------|-----------|
| Organizaciones | M-47 `OrganizationRecord` | READY LOCAL | `multitenant-service.ts` |
| Equipos | M-47 `TeamRecord` | READY LOCAL | `multitenant-service.ts` |
| Membresías | M-47 `MembershipRecord` con rol y permisos | READY LOCAL | `multitenant-service.ts` |
| TenantContext | Derivado en servidor, nunca del cliente | READY LOCAL | `deriveTenantContext()` |
| Aislamiento de proyectos | `requireProjectAccess`, proyecto por organización | READY LOCAL | M-31 + M-47 |
| Pruebas de aislamiento | 12 pruebas PASS incluyendo acceso cruzado 403 | VERIFIED LOCAL | `m47-multitenant.spec.ts`, `m47-multitenant-api.spec.ts` |

**Hallazgo confirmado:** El aislamiento multi-tenant se aplica en backend. El `TenantContext` se deriva de la identidad/sesión validad en servidor; nunca se confía en IDs enviados por el cliente.

## 4. Gestión de secretos y cifrado

| Componente | Implementación | Estado | Evidencia |
|------------|---------------|--------|-----------|
| Vault | Envelope encryption AES-256-GCM | READY LOCAL | `envelope-crypto.ts`, `key-provider.ts` |
| DEK por secreto | Sí, efímera en memoria | READY LOCAL | `envelope-crypto.ts` |
| KEK versionada | Sí, rotación sin tocar ciphertext | READY LOCAL | `envelope-crypto.ts` |
| Rotación de claves | Sí, re-envoltura de DEKs | READY LOCAL | `KeyProvider.rotate()` |
| Revocación | Sí, guardada (409 con referentes) | READY LOCAL | `KeyProvider.revoke()` |
| KMS/HSM externo | `KmsCliBackend` fail-closed | NOT VERIFIED | Sin CLI de KMS en el entorno |
| API keys | Hash SHA-256, mostradas una sola vez | READY LOCAL | `ManagedApiKey` |

**Hallazgo:** El cifrado local está implementado y verificado. KMS/HSM externo queda NOT VERIFIED (sin infraestructura/credenciales reales).

## 5. Transporte y red

| Componente | Implementación | Estado | Evidencia |
|------------|---------------|--------|-----------|
| TLS | Opcional en API/Dashboard, fail-closed en production | READY LOCAL | `transport-security.ts` |
| HSTS | Solo sobre TLS | READY LOCAL | `securityHeaders()` |
| CORS | Por allow-list, sin wildcard en production | READY LOCAL | `assertTransportConfig()` |
| Rate limiting | Sí, por IP | READY LOCAL | `RateLimiter` |
| SSRF guard | Bloquea privados/internos/credenciales embebidas | READY LOCAL | `enterprise-service.ts` |
| Headers de seguridad | CSP, CORS, rate limiting | READY LOCAL | `transport-security.ts` |

**Hallazgo:** El transporte seguro está implementado con perfil de despliegue fail-closed para production/staging.

## 6. Auditoría y logs

| Componente | Implementación | Estado | Evidencia |
|------------|---------------|--------|-----------|
| Audit log | Append-only JSONL, redacta secretos | READY LOCAL | `api-audit.ts` |
| Redacción de secretos | Patrón `SENSITIVE` en claves y valores | READY LOCAL | `redact()` en `api-audit.ts` |
| Eventos de seguridad | `SecurityEvent` con riesgo/decisión | READY LOCAL | `security-service.ts` |
| Exportación de auditoría | M-37 auditoría/integridad | READY LOCAL | `audit-service.ts` |

**Hallazgo:** La auditoría es append-only y nunca almacena tokens, cuerpos completos ni secretos.

## 7. Dependencias y contenedores

| Componente | Implementación | Estado | Evidencia |
|------------|---------------|--------|-----------|
| `npm audit` | 0 vulnerabilidades | READY LOCAL | Informe M-43 |
| Sandbox Docker | Proveedor fail-closed implementado | NOT VERIFIED (sin daemon) | `sandbox-provider.ts`, `m4571-sandbox.spec.ts` |
| Contenedores | Dockerfile endurecido (no-root, sin secretos) | READY LOCAL (receta estática) | `docker-compose.example.yml`, `M43-DEPLOYMENT.md` |

**Hallazgo:** No hay vulnerabilidades de dependencias conocidas. El sandbox Docker está implementado pero el aislamiento real en contenedor está NOT VERIFIED.

## 8. Frontend

| Componente | Implementación | Estado | Evidencia |
|------------|---------------|--------|-----------|
| Token en memoria | Solo en memoria del navegador | READY LOCAL | `DashboardSession` |
| CSP | Política estricta | READY LOCAL | `styles.css`, `index.html` |
| Accesibilidad | M-09 sin hallazgos critical/serious | READY LOCAL | `accessibility.spec.ts` |

**Hallazgo:** No hay exposición de secretos en el frontend. El token de sesión vive solo en memoria de la pestaña.

## 9. Decisión de seguridad

**PASS (con limitaciones NOT VERIFIED marcadas):** La seguridad local está implementada con RBAC, multi-tenant, cifrado de secretos, auditoría y transporte seguro. Las validaciones externas (KMS/HSM, IdP real, Docker sandbox real) quedan NOT VERIFIED.

## 10. Riesgos teóricos (no confirmados)

- Ataque a la cadena de suministro de dependencias npm (mitigado por `npm audit` = 0 vuln)
- Ataque al runtime de OpenCode (depende del allowlist de herramientas)
- Ataque de red al tráfico entre API y Dashboard (mitigado por TLS opcional/fail-closed)
