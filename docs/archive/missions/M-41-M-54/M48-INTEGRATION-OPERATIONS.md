# M-48 — Operaciones de Integración (QANTERA / AGENTE-QAA)

**Fecha:** 2026-12-17
**Estado:** Operaciones funcionales de integraciones por dominio.
**Producto real:** QANTERA (AGENTE-QAA), rama `main`, cambios en working tree (sin commits/push/tags/releases).
**No es Release Candidate ni Production Ready.**

---

## 1. Principio

Implementar operaciones de valor real según las capacidades de cada proveedor, sin implementar escrituras sin autorización explícita y caso de uso definido. Las operaciones se ejecutan con aislamiento por tenant y auditoría completa.

---

## 2. Gestión de trabajo (Jira / Xray)

### 2.1 Operaciones de lectura (sin aprobación humana)

| Operación | Descripción | Endpoint M-31 |
|---|---|---|
| `jira.read_projects` | Leer proyectos Jira | `GET /api/v1/projects/:projectId/enterprise-integrations/connections/jira-xray/test` |
| `jira.read_issues` | Leer incidencias por JQL o clave | `POST /api/v1/projects/:projectId/enterprise-integrations/connections/jira-xray/test` |
| `jira.read_test_cases` | Leer Test Sets y Test Cases de Xray | `POST /api/v1/projects/:projectId/enterprise-integrations/connections/jira-xray/test` |
| `jira.read_test_results` | Obtener resultados de ejecución Xray | `POST /api/v1/projects/:projectId/enterprise-integrations/connections/jira-xray/test` |

### 2.2 Operaciones de escritura (requieren aprobación humana M-34)

| Operación | Descripción | Aprobación |
|---|---|---|
| `jira.create_issue` | Crear incidencias en Jira | Sí |
| `jira.update_issue` | Actualizar incidencias existentes | Sí |
| `jira.transition_issue` | Transicionar estado de incidencia | Sí |
| `jira.add_comment` | Agregar comentarios con evidencia | Sí |
| `jira.add_attachment` | Adjuntar evidencia a incidencia | Sí |
| `jira.sync_results` | Sincronizar resultados en Xray | Sí |

**Vinculación de ejecuciones y evidencias:** Cada ejecución de QA puede vincularse a una incidencia Jira mediante el campo `execution_id` en el payload de la operación, manteniendo trazabilidad bidireccional.

---

## 3. Control de código y CI (GitLab, GitHub Actions)

### 3.1 GitLab

| Operación | Descripción |
|---|---|
| `gitlab.read_projects` | Listar proyectos y grupos |
| `gitlab.read_pipelines` | Consultar pipelines y estado |
| `gitlab.read_commits` | Leer commits y merge requests |

### 3.2 GitHub Actions (provider local M-30)

| Operación | Descripción |
|---|---|
| `pipeline.read` | Consultar pipelines y resultados M-30 |
| `pipeline.status` | Consultar estado de provider GitHub |

**Asociación de ejecuciones QA con builds:** Las ejecuciones de QA pueden asociarse a builds de CI mediante el campo `pipeline_project_id` en el proyecto y el `execution_id` en la operación de integración.

---

## 4. Diseño (Figma)

| Operación | Descripción |
|---|---|
| `figma.read_designs` | Consultar diseños y páginas de un archivo Figma |
| `figma.read_components` | Leer componentes y propiedades visuales |

**Vinculación con requisitos:** Los diseños de Figma pueden vincularse a requisitos de QA mediante el campo `application_id` y `base_url` en el catálogo visual (M-42.1).

**Preservación de permisos:** Los permisos del proveedor Figma se respetan; QANTERA no almacena credenciales de Figma en claro.

---

## 5. Observabilidad (CloudWatch)

| Operación | Descripción |
|---|---|
| `cloudwatch.query_logs` | Consultar logs con filtros de nivel, tiempo y patrón |
| `cloudwatch.correlate_execution` | Correlacionar logs con ejecuciones de Test Cases |
| `cloudwatch.detect_patterns` | Detectar patrones recurrentes de errores |

**Correlación de errores:** Los errores de CloudWatch pueden correlacionarse con ejecuciones de QA mediante el `correlation_id` y `trace_id` en los eventos de observabilidad (M-29).

**Preservación de timestamps:** Los timestamps de origen se preservan en los eventos de observabilidad.

---

## 6. Bases de datos

| Operación | Descripción | Límite |
|---|---|---|
| `database.read_query` | Ejecutar consultas SELECT de solo lectura | Tiempo límite configurable |
| `database.read_schema` | Consultar metadatos del esquema | Tiempo límite configurable |

**Protecciones:**
- Acceso de solo lectura por defecto (no se permiten escrituras)
- Límites de tiempo (timeout configurable)
- Límites de resultados (row_count documentado)
- Protección de información sensible (no se almacenan credenciales en logs)
- TCP probe para verificación de alcanzabilidad (no valida credenciales de aplicación)

---

## 7. Ejecución de operaciones vía API

### 7.1 Endpoint

```
POST /api/v1/projects/:projectId/integrations/:connectorId/execute
```

### 7.2 Cuerpo de solicitud

```json
{
  "operation_id": "jira.read_issues",
  "payload": {
    "jql": "project = QA AND status = Open"
  }
}
```

### 7.3 Respuesta

```json
{
  "api_version": "v1",
  "request_id": "...",
  "data": {
    "connector_id": "jira-xray",
    "operation_id": "jira.read_issues",
    "success": true,
    "data": { ... },
    "error": null,
    "evidence": ["connector_jira-xray_status_AUTHENTICATED"],
    "duration_ms": 123,
    "timestamp": "2026-12-17T00:00:00Z"
  }
}
```

### 7.4 Códigos de respuesta

| Código | Significado |
|---|---|
| 200 | Operación ejecutada exitosamente |
| 403 | Acceso denegado (no pertenece al tenant o falta aprobación humana) |
| 404 | Conector o operación no encontrado |
| 503 | Dependencia no configurada (registro de integraciones no inicializado) |

---

## 8. Estado de conectores

| Estado | Significado |
|---|---|
| `NOT_CONFIGURED` | Falta configuración o credenciales |
| `CONFIGURED` | Configuración completa, sin prueba real |
| `AUTHENTICATED` | Credenciales válidas, sin prueba de conexión |
| `CONNECTED` | Prueba de conexión exitosa |
| `OPERATIONAL` | Operaciones funcionales verificadas |
| `VERIFIED` | Conexión completamente verificada |
| `DISABLED` | Conector deshabilitado |
| `REVOKED` | Conector revocado, secretos eliminados |

---

## 9. UI de administración (Dashboard)

La vista `#/organizations` incluye pestañas para:

| Pestaña | Funcionalidad |
|---|---|
| Organizaciones | Crear, listar, suspender, reactivar, archivar organizaciones |
| Equipos | Crear, listar, suspender, reactivar, archivar equipos por organización |
| Miembros | Agregar, cambiar rol, suspender, revocar miembros de organización |
| Invitaciones | Invitar usuarios, aceptar invitaciones, revocar invitaciones pendientes |

**Estado de cada integración:**
- `NOT_CONFIGURED`: Sin configurar
- `CONFIGURED`: Configurado, sin credenciales
- `AUTHENTICATED`: Autenticado, sin prueba real
- `CONNECTED`: Conectado, prueba exitosa
- `OPERATIONAL`: Operativo
- `VERIFIED`: Verificado con evidencia
- `REVOKED`: Revocado

**La interfaz nunca es el único control de seguridad:** Todo el aislamiento y autorización se aplica en el servidor M-31.

---

## 10. Limitaciones

- No se implementan escrituras en proveedores sin autorización explícita y caso de uso definido.
- No se declara soporte de proveedores no comprobado.
- Los conectores externos (KMS/HSM, IdP, servicios reales) siguen `NOT VERIFIED`.
- No hay sincronización automática bidireccional con proveedores externos.
- Las operaciones de lectura de bases de datos son de solo lectura por defecto.
