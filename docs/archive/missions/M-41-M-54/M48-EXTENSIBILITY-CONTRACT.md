# M-48 — Contrato de Extensibilidad (QANTERA / AGENTE-QAA)

**Fecha:** 2026-12-17
**Estado:** Contrato para incorporar nuevos proveedores sin alterar el núcleo QA.
**Producto real:** QANTERA (AGENTE-QAA), rama `main`, cambios en working tree (sin commits/push/tags/releases).
**No es Release Candidate ni Production Ready.**

---

## 1. Objetivo

Permitir incorporar nuevos proveedores de integración sin alterar el núcleo QA (runner, orquestador, API, persistencia, métricas, alertas). El contrato define cómo se registra, configura, autentica y opera un nuevo conector de forma segura y mantenible.

No se permite plugins arbitrarios con acceso irrestricto al proceso principal. No se desarrolla un marketplace ficticio.

---

## 2. Contrato de integración

El contrato unificado (M-48) define la interfaz que todo conector debe cumplir:

### 2.1 UnifiedIntegrationDescriptor

```typescript
interface UnifiedIntegrationDescriptor {
  adapter_id: string;              // ID único del adaptador M-25
  m38_connector_id: string | null; // ID del conector M-38
  name: string;                    // Nombre legible
  platform: string;                // Plataforma (JIRA, GITLAB, etc.)
  contract_version: string;        // Versión del contrato (ej. '1.0.0')
  tenant_scope: IntegrationTenantScope; // 'GLOBAL' | 'ORGANIZATION' | 'TEAM' | 'PROJECT'
  domain: ProviderDomain;          // 'work-management' \| 'source-control-ci' \| 'design' \| 'observability' \| 'database'
  lifecycle_stage: IntegrationLifecycleStage; // REGISTERED | ... | REVOKED
  operations: ProviderOperation[]; // Operaciones funcionales declaradas
  required_config: string[];       // Campos de configuración requeridos
  required_secrets: string[];      // Secretos requeridos (vault)
  credential_env_vars: string[];   // Variables de entorno de credenciales
  supports_health_check: boolean;  // Si soporta health check
  supports_write: boolean;         // Si soporta escritura
  capabilities: IntegrationCapability[]; // Capacidades M-25
  dependencies: string[];          // Dependencias del adaptador
}
```

### 3. Validación de contrato

La función `validateUnifiedDescriptor` verifica:

- `adapter_id` con formato válido (alfanumérico, guiones, guiones bajos)
- `contract_version` presente y coincidente con `INTEGRATION_CONTRACT_VERSION`
- `tenant_scope` válido (GLOBAL/ORGANIZATION/TEAM/PROJECT)
- `domain` válido (work-management/source-control-ci/design/observability/database)
- IDs de operación únicos dentro del descriptor
- Operaciones de escritura requieren `human_approval_required: true`
- `required_secrets` no aparece en `required_config` (no mezclar configuración con credenciales)
- Nombres de secretos con patrón válido (token, secret, password, credential, api_key, private_key)

---

## 4. Ciclo de vida del adaptador

```
REGISTERED → CONFIGURED → AUTHENTICATED → CONNECTED → OPERATIONAL → VERIFIED
                                    ↓                                 ↓
                              DISABLED ←────────────── REVOKED
```

### 4.1 Etapas

| Etapa | Qué significa | Cómo se alcanza |
|---|---|---|
| `REGISTERED` | Conector declarado en el catálogo | `registerConnector` |
| `CONFIGURED` | Configuración y secretos completos | `configure` |
| `AUTHENTICATED` | Credenciales válidas (sin prueba real) | `configure` con secretos válidos |
| `CONNECTED` | Prueba de conexión exitosa | `testConnection` con probe real |
| `OPERATIONAL` | Operaciones funcionales verificadas | `executeOperation` exitosa |
| `VERIFIED` | Conexión completamente verificada | `testConnection` con `verified: true` |
| `DISABLED` | Conector deshabilitado temporalmente | `disableConnector` |
| `REVOKED` | Conector revocado, secretos eliminados | `revokeConnector` |

### 4.2 Reglas de transición

- Un conector `REVOKED` no puede reactivarse.
- Un conector `DISABLED` puede reactivarse con `enableConnector`.
- El avance de `AUTHENTICATED` a `CONNECTED` requiere una prueba real (`verifyConnection`) con evidencia.
- No se avanza a `OPERATIONAL`/`VERIFIED` sin evidencia real de operación.

---

## 5. Registro y descubrimiento

### 5.1 Registro de un nuevo conector

```typescript
registry.registerConnector({
  connector_id: 'mi-proveedor',
  name: 'Mi Proveedor',
  domain: 'work-management',
  tenant_scope: 'ORGANIZATION',
  description: 'Conector para Mi Proveedor',
  operations: [
    { id: 'leer_recursos', domain: 'work-management', description: 'Leer recursos', read_only: true, human_approval_required: false },
    { id: 'crear_recurso', domain: 'work-management', description: 'Crear recurso', read_only: false, human_approval_required: true, required_permission: 'integrations:write' },
  ],
  required_config: ['endpoint_url'],
  required_secrets: ['MI_PROVEEDOR_TOKEN'],
}, 'usuario-admin');
```

### 5.2 Descubrimiento

- `getCatalog()` devuelve todos los conectores registrados con descriptor unificado.
- `getDescriptor(connectorId)` devuelve el descriptor de un conector específico.
- `listEntries()` devuelve las entradas de registro con metadatos.

---

## 6. Operaciones funcionales

Cada operación declara:

| Campo | Tipo | Descripción |
|---|---|---|
| `id` | string | ID único de la operación |
| `domain` | ProviderDomain | Dominio funcional |
| `description` | string | Descripción legible |
| `read_only` | boolean | Si es solo lectura |
| `human_approval_required` | boolean | Si requiere aprobación humana |
| `required_permission?` | ApiPermission | Permiso M-34 requerido |

**Regla:** Las operaciones de escritura (`read_only: false`) requieren `human_approval_required: true` y deben declarar `required_permission`.

---

## 7. Ejecución de operaciones

`executeOperation(connectorId, input, tenant, actor)`:

1. Verifica que el conector exista y esté registrado.
2. Verifica aislamiento por tenant (el usuario debe pertenecer a la organización del conector).
3. Verifica que la operación exista en el conector.
4. Si es escritura, verifica aprobación humana.
5. Delegar en M-38 (EnterpriseIntegrationService) para operaciones de diagnóstico (`connection.test`, `connection.health_check`).
6. Para otras operaciones, devolver el estado del conector (no ejecutar llamada real sin credenciales validadas).

---

## 8. Reglas de anti-duplicación

- **No duplicar IntegrationManager:** M-25 sigue siendo el gestor de descriptores M-25.
- **No duplicar EnterpriseIntegrationService:** M-38 sigue siendo el servicio de conexiones M-38.
- **No crear adaptadores paralelos:** Todo conector nuevo debe usar el descriptor unificado y delegar en M-38.
- **No crear segundo runner, runtime, orquestador, API, persistencia ni sistema de métricas/alertas.**

---

## 9. Proceso para agregar un nuevo proveedor

1. Diseñar el `UnifiedIntegrationDescriptor` con `adapter_id`, `domain`, `operations`, `required_config`, `required_secrets`.
2. Validar con `validateUnifiedDescriptor`.
3. Registrar con `registerConnector`.
4. Configurar conexión con `configure` (config + secretos en vault).
5. Probar con `testConnection` (probe real con evidencia).
6. Ejecutar operaciones con `executeOperation` (aislamiento por tenant).
7. Documentar en el catálogo de conectores (M48-CONNECTOR-CATALOG.md).

---

## 10. Limitaciones

- No se permiten plugins arbitrarios con acceso irrestricto al proceso principal.
- No se desarrolla un marketplace de extensiones.
- No se anuncian integraciones que no estén disponibles.
- Los nuevos proveedores deben seguir el mismo modelo de seguridad (vault, SSRF, rate limiting, auditoría).
