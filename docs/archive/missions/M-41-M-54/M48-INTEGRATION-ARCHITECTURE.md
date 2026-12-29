# M-48 — Arquitectura de Integraciones (QANTERA / AGENTE-QAA)

**Fecha:** 2026-12-17
**Estado:** Documentación de la arquitectura de integraciones empresariales.
**Producto real:** QANTERA (AGENTE-QAA), rama `main`, cambios en working tree (sin commits/push/tags/releases).
**No es Release Candidate ni Production Ready.**

---

## 1. Objetivo y alcance

Consolidar QANTERA como plataforma extensible, capaz de conectarse de manera segura y mantenible con herramientas de desarrollo, gestión, observabilidad, bases de datos y servicios empresariales.

La arquitectura se basa en **M-25 (IntegrationManager)** y **M-38 (EnterpriseIntegrationService)** sin duplicar ninguno. M-48 añade una capa de contrato unificado, registro de conectores con contexto de tenant (M-47), ciclo de vida del adaptador y operaciones funcionales por dominio de proveedor.

No se crean adaptadores paralelos ni se duplica el IntegrationManager existente.

---

## 2. Componentes de la arquitectura

| Componente | Archivo | Responsabilidad | Origen |
|---|---|---|---|
| Contratos de integración | `automation/integrations/integration-contract.ts` | Descriptor unificado, ciclo de vida, validación de contratos, operaciones por dominio | M-48 |
| Registro unificado | `automation/integrations/integration-registry.ts` | Catálogo unificado, estado por conector/tenant, ejecución de operaciones con aislamiento | M-48 |
| Gestor de integraciones | `automation/integrations/integration-manager.ts` | Descriptores M-25, validación de configuración, estado por proyecto, verifyConnection | M-25 |
| Servicio Enterprise | `automation/integrations/enterprise/enterprise-service.ts` | Catálogo M-38, conexiones, vault de secretos, health checks, SSRF guard, SigV4, auditoría | M-38 |
| Contratos M-25 | `automation/integrations/integration-base.ts` | Modelos IntegrationDescriptor, IntegrationStatus, IntegrationCapability | M-25 |
| Seguridad | `automation/security/security-service.ts` | RBAC, sesiones, API keys, políticas, aprobaciones | M-34 |
| Vault de secretos | `automation/security/envelope-crypto.ts` | Envelope AES-256-GCM, DEK por secreto, KEK versionada | M-43/M-45.7.2 |
| Aislamiento tenant | `automation/security/multitenant-service.ts` | Organizaciones, equipos, membresías, TenantContext derivado en servidor | M-47 |

---

## 3. Modelo de datos unificado

### 3.1 UnifiedIntegrationDescriptor

Extiende `IntegrationDescriptor` (M-25) con campos de M-48:

| Campo | Tipo | Descripción |
|---|---|---|
| `adapter_id` | string | Identificador del adaptador M-25 |
| `m38_connector_id` | string \| null | Identificador del conector M-38 |
| `name` | string | Nombre legible |
| `platform` | string | Plataforma (JIRA, GITLAB, FIGMA, etc.) |
| `contract_version` | string | Versión del contrato (ej. '1.0.0') |
| `tenant_scope` | 'GLOBAL' \| 'ORGANIZATION' \| 'TEAM' \| 'PROJECT' | Alcance de visibilidad |
| `domain` | 'work-management' \| 'source-control-ci' \| 'design' \| 'observability' \| 'database' | Dominio funcional |
| `lifecycle_stage` | 'REGISTERED' \| ... \| 'REVOKED' | Etapa del ciclo de vida |
| `operations` | ProviderOperation[] | Operaciones funcionales declaradas |
| `required_config` | string[] | Campos de configuración requeridos |
| `required_secrets` | string[] | Secretos requeridos (vault) |
| `credential_env_vars` | string[] | Variables de entorno de credenciales |
| `supports_health_check` | boolean | Si soporta health check |
| `supports_write` | boolean | Si soporta operaciones de escritura |
| `capabilities` | IntegrationCapability[] | Capacidades M-25 |
| `dependencies` | string[] | Dependencias del adaptador |

### 3.2 UnifiedIntegrationStatus

Estado unificado de un conector para un proyecto/tenant:

| Campo | Tipo | Descripción |
|---|---|---|
| `connector_id` | string | ID del conector |
| `adapter_id` | string \| null | ID del adaptador M-25 |
| `m38_connector_id` | string \| null | ID del conector M-38 |
| `project_id` | string | Proyecto |
| `organization_id` | string \| null | Organización (M-47) |
| `team_id` | string \| null | Equipo (M-47) |
| `lifecycle_stage` | string | Etapa del ciclo de vida |
| `m25_state` | string | Estado M-25 (NOT_CONFIGURED, CONFIGURED, AUTHENTICATED, etc.) |
| `m38_state` | EnterpriseState \| null | Estado M-38 |
| `configuration` | 'COMPLETE' \| 'INCOMPLETE' \| 'NOT_CONFIGURED' | Estado de configuración |
| `authentication` | 'VERIFIED' \| 'AUTHENTICATED' \| 'NOT_VERIFIED' | Estado de autenticación |
| `connectivity` | 'REACHABLE' \| 'UNREACHABLE' \| 'NOT_TESTED' | Estado de conectividad |
| `last_probe` | object \| null | Último probe de conexión |
| `capabilities` | ProviderOperation[] | Operaciones disponibles |
| `limitations` | string[] | Limitaciones honestas |

---

## 4. Ciclo de vida del adaptador

```
REGISTERED → CONFIGURED → AUTHENTICATED → CONNECTED → OPERATIONAL → VERIFIED
                                    ↓                                 ↓
                              DISABLED ←────────────── REVOKED
```

| Etapa | Descripción |
|---|---|
| `REGISTERED` | Conector registrado en el catálogo, sin configuración |
| `CONFIGURED` | Configuración y secretos completos, sin prueba real |
| `AUTHENTICATED` | Credenciales válidas, sin prueba de conexión real |
| `CONNECTED` | Prueba de conexión exitosa, autenticación verificada |
| `OPERATIONAL` | Operaciones funcionales verificadas |
| `VERIFIED` | Conexión completamente verificada con evidencia |
| `DISABLED` | Conector deshabilitado temporalmente |
| `REVOKED` | Conector revocado, secretos eliminados |

**Regla:** Un conector no puede pasar de `AUTHENTICATED` a `CONNECTED` sin una prueba real (`verifyConnection`) con evidencia. Un conector `REVOKED` no puede reactivarse.

---

## 5. Dominios funcionales y operaciones

| Dominio | Descripción | Operaciones ejemplo |
|---|---|---|
| `work-management` | Gestión de trabajo (proyectos, historias, incidencias) | leer proyectos, leer incidencias, crear incidencia, vincular ejecución |
| `source-control-ci` | Control de código y CI (repositorios, pipelines) | leer repositorios, leer pipelines, leer commits, asociar ejecución |
| `design` | Diseño (archivos, componentes Figma) | leer diseños, leer componentes, vincular con requisitos |
| `observability` | Observabilidad (logs, eventos, métricas) | leer logs, leer eventos, correlacionar errores, leer métricas |
| `database` | Bases de datos (consultas read-only) | leer esquema, ejecutar consulta SELECT |

Cada operación declara: `id`, `domain`, `description`, `read_only`, `human_approval_required`, `required_permission`.

---

## 6. Aislamiento por tenant (M-47)

El aislamiento de datos se aplica en el backend mediante `TenantContext` derivado en servidor:

- Cada conector está asociado a un `project_id` que pertenece a una `organization_id` (opcional) y `team_id` (opcional).
- `getUnifiedStatus` verifica que el conector sea visible para el tenant del usuario antes de devolver estado.
- `executeOperation` verifica aislamiento por tenant antes de ejecutar cualquier operación.
- Las operaciones de escritura requieren aprobación humana (M-34) y verifican que el usuario pertenezca a la organización del conector.
- Nunca se confía en `organization_id` o `team_id` enviados por el cliente; se derivan de la identidad/sesión validadas.

---

## 7. Seguridad

- **Autenticación:** API keys Bearer con hash SHA-256 (M-34), sesiones, OIDC cliente (M-45.7.3).
- **Secretos:** Vault con envelope AES-256-GCM, DEK por secreto envuelta por KEK versionada (M-43/M-45.7.2). Los secretos nunca se almacenan en claro ni se devuelven en respuestas.
- **SSRF guard:** `assertSafeConnectorUrl` bloquea esquemas no http(s), credenciales embebidas y hosts privados/internal (excepto loopback).
- **Rate limiting:** `RateLimiter` en memoria por clave (IP o key_id).
- **CORS y CSP:** Allow-list de orígenes, sin wildcard en producción, CSP estricta.
- **Auditoría:** `SecurityEvent` + `IntegrationAuditEvent` para cada operación de conector.
- **Fail-closed:** `CONNECTED`/`OPERATIONAL`/`VERIFIED` requieren prueba real con evidencia.

---

## 8. Extensibilidad

El contrato de integración permite incorporar nuevos proveedores sin alterar el núcleo QA:

1. Registrar el conector con `registerConnector` (descriptor unificado validado).
2. Configurar conexión con `configure` (config + secretos en vault).
3. Probar conexión con `testConnection` (probe real con evidencia).
4. Ejecutar operaciones con `executeOperation` (aislamiento por tenant).

No se permiten plugins arbitrarios con acceso irrestricto al proceso principal. Todos los adaptadores deben declarar capacidades, operaciones y requisitos.

---

## 9. Limitaciones

- Los conectores externos (KMS/HSM, IdP, servicios reales) siguen `NOT VERIFIED` (heredado de M-45.9/M-46/M-47).
- No hay marketplace de extensiones ni anuncios de integraciones no disponibles.
- Las operaciones de escritura requieren aprobación humana explícita.
- No se ejecutan migraciones destructivas sobre datos reales.
