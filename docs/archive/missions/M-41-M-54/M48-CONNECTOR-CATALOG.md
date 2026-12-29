# M-48 — Catálogo de Conectores (QANTERA / AGENTE-QAA)

**Fecha:** 2026-12-17
**Estado:** Inventario real de conectores e integraciones.
**Producto real:** QANTERA (AGENTE-QAA), rama `main`, cambios en working tree (sin commits/push/tags/releases).
**No es Release Candidate ni Production Ready.**

---

## 1. Principio

No se declara soporte de proveedores no comprobado. Cada conector documenta su estado real: `IMPLEMENTED` (código existe), `VERIFIED` (prueba real con evidencia), o `NOT VERIFIED` (sin infraestructura/credenciales reales). No se presentan mocks como integraciones reales.

---

## 2. Catálogo de conectores

| Conector | Familia | Dominio | Adaptador M-25 | Conector M-38 | Operaciones | Autenticación | Estado |
|---|---|---|---|---|---|---|---|
| jira-xray | JIRA | work-management | ✅ | ✅ | Leer proyectos, incidencias, test cases, test results; Crear/actualizar/transitionar incidencias; Sincronizar resultados | Bearer token (vault) | IMPLEMENTED local / NOT VERIFIED externo |
| gitlab | GITLAB | source-control-ci | ✅ | ✅ | Leer proyectos, pipelines, commits | PRIVATE-TOKEN (vault) | IMPLEMENTED local / NOT VERIFIED externo |
| figma | FIGMA | design | ✅ | ✅ | Leer diseños, leer componentes | x-figma-token (vault) | IMPLEMENTED local / NOT VERIFIED externo |
| cloudwatch | CLOUDWATCH | observability | ✅ | ✅ | Consultar logs, correlacionar ejecución, detectar patrones; SigV4 | SigV4 (vault) | IMPLEMENTED local / NOT VERIFIED externo |
| database-postgresql | DATABASE | database | ✅ | ✅ | TCP probe, consultas SELECT read-only | DATABASE_URL (vault) | IMPLEMENTED local / NOT VERIFIED externo |
| database-mysql | DATABASE | database | ✅ | ✅ | TCP probe, consultas SELECT read-only | DATABASE_URL (vault) | IMPLEMENTED local / NOT VERIFIED externo |
| database-mariadb | DATABASE | database | ✅ | ✅ | TCP probe, consultas SELECT read-only | DATABASE_URL (vault) | IMPLEMENTED local / NOT VERIFIED externo |
| database-sqlserver | DATABASE | database | ✅ | ✅ | TCP probe, consultas SELECT read-only | DATABASE_URL (vault) | IMPLEMENTED local / NOT VERIFIED externo |
| database-mongodb | DATABASE | database | ✅ | ✅ | TCP probe, consultas SELECT read-only | DATABASE_URL (vault) | IMPLEMENTED local / NOT VERIFIED externo |
| github-actions | GITHUB | source-control-ci | ✅ (M-30) | ✅ | Consultar pipelines y resultados M-30; Estado de provider GitHub | GITHUB_TOKEN | PARTIAL (provider local, no verificado) |

---

## 3. Detalle por conector

### 3.1 Jira / Xray

| Campo | Valor |
|---|---|
| `adapter_id` | `jira-xray` |
| `connector_id` | `jira-xray` |
| `platform` | `JIRA` |
| `domain` | `work-management` |
| `required_config` | `project_key` |
| `required_secrets` | `JIRA_API_TOKEN`, `JIRA_SERVER_URL` |
| `capabilities de lectura` | `jira.read_projects`, `jira.read_issues`, `jira.read_test_cases`, `jira.read_test_results` |
| `capacidades de escritura` | `jira.create_issue`, `jira.update_issue`, `jira.transition_issue`, `jira.add_comment`, `jira.add_attachment`, `jira.sync_results` |
| `human_approval_required` | Sí (escrituras) |
| `soporte health_check` | Sí |
| `estado` | IMPLEMENTED local / NOT VERIFIED externo |

### 3.2 GitLab

| Campo | Valor |
|---|---|
| `adapter_id` | `gitlab` |
| `connector_id` | `gitlab` |
| `platform` | `GITLAB` |
| `domain` | `source-control-ci` |
| `required_config` | `project_id` |
| `required_secrets` | `GITLAB_API_TOKEN` |
| `capacidades de lectura` | `gitlab.read_projects`, `gitlab.read_pipelines`, `gitlab.read_commits` |
| `human_approval_required` | No (solo lectura) |
| `soporte health_check` | Sí |
| `estado` | IMPLEMENTED local / NOT VERIFIED externo |

### 3.3 Figma

| Campo | Valor |
|---|---|
| `adapter_id` | `figma` |
| `connector_id` | `figma` |
| `platform` | `FIGMA` |
| `domain` | `design` |
| `required_config` | `file_key` |
| `required_secrets` | `FIGMA_API_TOKEN` |
| `capacidades de lectura` | `figma.read_designs`, `figma.read_components` |
| `human_approval_required` | No (solo lectura) |
| `soporte health_check` | Sí |
| `estado` | IMPLEMENTED local / NOT VERIFIED externo |

### 3.4 CloudWatch

| Campo | Valor |
|---|---|
| `adapter_id` | `cloudwatch` |
| `connector_id` | `cloudwatch` |
| `platform` | `CLOUDWATCH` |
| `domain` | `observability` |
| `required_config` | `region`, `log_group` |
| `required_secrets` | `CLOUDWATCH_ACCESS_KEY`, `CLOUDWATCH_SECRET_KEY` |
| `capacidades de lectura` | `cloudwatch.query_logs`, `cloudwatch.correlate_execution`, `cloudwatch.detect_patterns` |
| `autenticación` | SigV4 (M-45.8.3 F-01) |
| `human_approval_required` | No (solo lectura) |
| `soporte health_check` | Sí |
| `estado` | IMPLEMENTED local / NOT VERIFIED externo |

### 3.5 Bases de datos (PostgreSQL, MySQL, MariaDB, SQL Server, MongoDB)

| Campo | Valor |
|---|---|
| `adapter_id` | `database` |
| `connector_id` | `database-{engine}` |
| `platform` | `DATABASE` |
| `domain` | `database` |
| `required_config` | `engine`, `host`, `port`, `database`, `username` |
| `required_secrets` | `DATABASE_URL` |
| `capacidades de lectura` | `database.read_query` (SELECT read-only), `database.read_schema` |
| `autenticación` | Credenciales en vault |
| `límite` | TCP probe (no ejecuta consultas reales); acceso de solo lectura por defecto |
| `estado` | IMPLEMENTED local / NOT VERIFIED externo |

### 3.6 GitHub Actions

| Campo | Valor |
|---|---|
| `adapter_id` | `github-actions` (M-30 provider local) |
| `connector_id` | `github-actions` |
| `platform` | `GITHUB` |
| `domain` | `source-control-ci` |
| `required_config` | `repository` |
| `required_secrets` | `GITHUB_TOKEN` |
| `capacidades de lectura` | `pipeline.read`, `pipeline.status` |
| `nota` | Provider local M-30; ejecución remota no verificada |
| `estado` | PARTIAL |

---

## 4. Matriz de validación externa honesta

| Conector | Autenticación real | Conexión real | Operación real | Estado general |
|---|---|---|---|---|
| jira-xray | ❌ No verificado | ❌ No verificado | ❌ No verificado | NOT VERIFIED |
| gitlab | ❌ No verificado | ❌ No verificado | ❌ No verificado | NOT VERIFIED |
| figma | ❌ No verificado | ❌ No verificado | ❌ No verificado | NOT VERIFIED |
| cloudwatch | ❌ No verificado | ❌ No verificado | ❌ No verificado | NOT VERIFIED |
| database-* | ❌ No verificado | ❌ No verificado | ❌ No verificado | NOT VERIFIED |
| github-actions | ❌ No verificado | ❌ No verificado | ❌ No verificado | NOT VERIFIED |

**No hay conectores autenticados contra servicios reales.** Todos los conectores están implementados localmente con probes y estados honestos, pero ninguno se ha autenticado contra un proveedor real.

---

## 5. SSRF guard

El proxy de seguridad `assertSafeConnectorUrl` (M-45.7.4) aplica a todos los conectores HTTP:

- Bloquea esquemas no http(s)
- Bloquea credenciales embebidas en URLs
- Bloquea hosts privados/internal (excepto loopback 127.0.0.1/localhost para desarrollo)
- Permite solo destinos públicos HTTPS

---

## 6. Rate limiting y timeouts

- **Rate limiting:** `RateLimiter` en memoria por clave (IP o `key_id`), configurable por ventana y máximo de solicitudes.
- **Timeouts:** `timeoutMs` configurable por conector (default 3000ms).
- **Reintentos:** `retries` configurable (default 2) con backoff acotado.
- **HTTP 429:** Detectado como bloqueo por rate limit del proveedor; se respeta `Retry-After`.

---

## 7. Limitaciones

- Ningún conector está autenticado contra un servicio real.
- Los probes TCP para bases de datos verifican alcanzabilidad, no credenciales de aplicación.
- El provider GitHub Actions es local (M-30); no ejecuta contra GitHub real.
- No hay operaciones de escritura autenticadas contra proveedores externos.
- No hay sincronización automática de estados entre QANTERA y proveedores externos.
