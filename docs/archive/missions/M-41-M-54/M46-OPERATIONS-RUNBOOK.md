# M-46 — Operations Runbook (QANTERA / AGENTE-QAA)

**Fecha:** 2026-12-17
**Estado:** Procedimientos operativos verificables para despliegues empresariales controlados.
**Producto real:** QANTERA (AGENTE-QAA), rama `main`, SHA `68bce83` (M-45.9).
**No es Release Candidate ni Production Ready.**

---

## 1. Propósito

Runbook operativo de QANTERA: health/readiness, cierre graceful, logs, backup/restore, recuperación y rollback. Reutiliza M-29 (observabilidad) y M-35 (alertas) sin crear un segundo sistema de métricas ni alertas.

Todos los comandos hacen referencia a scripts y archivos existentes del repositorio. No se inventan comandos, variables ni endpoints.

---

## 2. Endpoints operativos (API central, puerto 3000)

| Endpoint | Método | Auth | Propósito |
|---|---|---|---|
| `GET /api/v1/health` | GET | No | Salud del proceso API (`{ status: 'ok', api_version, time }`). Sonda de liveness. |
| `GET /api/v1/ready` | GET | No | Readiness (M-46): `{ status, api_version, time, profile, tls_configured, tls_terminated_by_proxy, pipeline_configured, security_configured }`. Sonda de readiness para orquestación. |
| `GET /api/v1/openapi.json` | GET | No | Especificación OpenAPI de la API. |

El healthcheck del Dockerfile y del compose apunta a `http://127.0.0.1:3000/api/v1/health` (intervalo 30s, timeout 5s, 3 reintentos).

---

## 3. Cierre graceful y señales

La API (`automation/api/cli.ts`) registra manejadores para `SIGINT` y `SIGTERM`:

```ts
process.once('SIGINT',  () => { void shutdown(); });
process.once('SIGTERM', () => { void shutdown(); });
```

donde `shutdown` invoca `server.stop()` (`QaApiServer.stop`, `automation/api/api-server.ts`), que llama `closeAllConnections()` y cierra el servidor esperando a que finalicen las conexiones activas.

- Entrypoint del contenedor: `/sbin/tini --` (reaper de PID 1, reenvía señales correctamente).
- Comando de arranque: `node automation/.dist/api/cli.js --config /data/api/api.config.production.json`.
- `QaApiServer.start()` valida la configuración de transporte antes de escuchar (`assertTransportConfig`). En `staging`/`production`, sin TLS ni proxy de confianza, el servidor **no arranca** (fail-closed).

Comprobación de cierre (verificada en M-46, `m4575-transport.spec.ts` test 4): tras `server.stop()`, solicitudes posteriores al endpoint fallan (conexión rechazada).

---

## 4. Logs estructurados y correlación

- Cada respuesta HTTP incluye el header `x-request-id` (correlation ID, `randomUUID()`).
- El header se expone al cliente mediante `access-control-expose-headers: x-request-id, ...`.
- Observabilidad M-29: eventos estructurados con `correlation_id`, `trace_id`, `mission_id`, `execution_id`, `source`, `severity`, `status`, `metadata`.
- Los eventos se emiten desde el orquestador M-26, el pipeline M-30, el runner M-27 y la seguridad M-34.
- No hay un segundo sistema de logs paralelo; se reutiliza el store de eventos por proyecto.

**Retención de registros:** no hay un scheduler de retención automática implementado. La política de retención de paquetes de auditoría es configurable vía API (`/api/v1/projects/:projectId/audit-center/retention`, M-37). Los archivos de ejecución (`.runs/`, `.artifacts/`) no se borran automáticamente; el operador debe definir una retención externa según el entorno.

---

## 5. Backup y restore (M-43 + M-46)

Script: `automation/scripts/backup-restore.mjs` (solo Node stdlib, SHA-256 por archivo).

### 5.1 Backup

```
node automation/scripts/backup-restore.mjs backup <destDir> <srcDir> [srcDir...]
```

- Copia los árboles indicados a `<destDir>/files/<nombre_restaurar>/...`.
- Escribe `<destDir>/manifest.json` con SHA-256 por archivo, `schema_version`, `kind: qantera-backup`, `created_at`, totales.
- El destino debe existir y estar vacío; de lo contrario falla.
- Los symlinks se registran como `skipped_symlinks` y no se copian.

### 5.2 Verificación de integridad

```
node automation/scripts/backup-restore.mjs verify <backupDir>
```

- Recorre el manifiesto y comprueba existencia, tamaño y SHA-256 de cada archivo almacenado.
- Falla con código 1 si hay cualquier discrepancia.

### 5.3 Restore

```
node automation/scripts/backup-restore.mjs restore <backupDir> <targetDir> [--force]
```

- Verifica el backup (`verifyInternal`) **antes** de copiar; si falla, aborta la restauración.
- Copia cada archivo validado al destino, preservando la estructura `files/<nombre_restaurar>/...`.
- `--force` sobrescribe un destino no vacío.

### 5.4 Prueba reproducible sobre datos de prueba (M-46)

Ejecutada en M-46 sobre directorio de prueba (no datos productivos):

1. `backup` → `{"ok":true,"command":"backup","files":1,"bytes":150,"skipped_symlinks":0}`
2. `verify` → `{"ok":true,"command":"verify","checked":1,"failures":0}`
3. `restore --force` → `{"ok":true,"command":"restore","restored":1}`
4. Contenido restaurado coincide con el original.

No se utilizan datos productivos reales para pruebas.

---

## 6. Recuperación y rollback

### 6.1 Detección de estado inconsistente

- `assertTransportConfig` rechaza configuraciones inválidas de transporte al arranque (no se degrada en silencio).
- El pipeline M-30 rechaza una configuración de proyectos inválida con error explícito (no arranca con datos corruptos).
- `verify` del backup detecta manipulación o corrupción antes de cualquier restore.

### 6.2 Procedimiento de recuperación

1. Detener el servicio (`SIGTERM`).
2. Verificar el backup disponible (`backup-restore.mjs verify`).
3. Restaurar sobre un directorio limpio (`backup-restore.mjs restore --force`).
4. Arrancar el servicio apuntando al `data_root` restaurado.
5. Comprobar `GET /api/v1/health` (200) y `GET /api/v1/ready` (200).

### 6.3 Estrategia de rollback

- No hay migraciones SQL destructivas (persistencia JSON por proyecto con escritura atómica).
- El rollback se realiza restaurando el último backup verificado (SHA-256).
- Cada versión de aplicación se asocia a su backup; se recomienda mantener al menos un backup previo antes de cualquier cambio de configuración o versión.

---

## 7. Operaciones de contenedores (Docker)

**NOT VERIFIED contra daemon real** (no hay Docker en el entorno de desarrollo). Procedimiento documentado:

| Acción | Comando de referencia |
|---|---|
| Construir imagen | `docker build -t qantera:local .` |
| Iniciar servicios | `docker compose -f docker-compose.example.yml up -d` |
| Comprobar healthcheck | `docker inspect --format='{{.State.Health.Status}}' <contenedor-api>` |
| Ver logs | `docker logs <contenedor>` |
| Reinicio | `docker compose restart <servicio>` |
| Cierre | `docker compose down` (envía SIGTERM vía tini) |
| Aislamiento/permisos | Usuario `qantera` no root; volúmenes montados; secretos solo por variable de entorno |

Nunca afirmar aislamiento real basándose únicamente en la inspección del Dockerfile. Validación real pendiente (E-01).

---

## 8. Separación de perfiles (no mezclar)

- `development`/`testing`: solo local / CI efímero. No exponer a red externa sin TLS.
- `staging`/`production`: fail-closed, TLS obligatorio, CORS sin wildcard, secretos por entorno.
- El valor por defecto de `profile` es `development`. El operador debe establecer explícitamente `production` o `staging` en entornos no locales. Nunca se infiere `production` automáticamente.

---

## 9. Limitaciones conocidas

- Sin scheduler de retención automática de logs (retención externa a definir por el operador).
- Sin segundo sistema de métricas/alertas (se reutiliza M-29/M-35).
- Backups no automatizados por cron (ejecución manual o vía orquestador externo).
- Multiinstancia: stores son archivos por proceso (una instancia por root); no hay base de datos central ni modo multi-activo.
- Docker/KMS/IdP/conectores/CA reales: `NOT VERIFIED` (sin infraestructura real).
