# M-46 — Backup y Restore (QANTERA / AGENTE-QAA)

**Fecha:** 2026-12-17
**Estado:** Procedimiento de backup, verificación y restore documentado y probado sobre datos de prueba.
**Producto real:** QANTERA (AGENTE-QAA), rama `main`, SHA `68bce83` (M-45.9).
**No es Release Candidate ni Production Ready.**

---

## 1. Propósito

Definir el procedimiento de backup consistente, restore verificable, validación de integridad y estrategia de rollback para los directorios de datos de QANTERA. Reutiliza `automation/scripts/backup-restore.mjs` (M-43, Fase F) sin crear un segundo sistema de backup.

No se utilizan datos productivos reales para pruebas. No se realizan migraciones destructivas sin mecanismos de recuperación.

---

## 2. Componente de backup

Script: `automation/scripts/backup-restore.mjs` (solo Node stdlib).

Comandos:

| Comando | Uso | Salida |
|---|---|---|
| `backup` | `backup <destDir> <srcDir> [srcDir...]` | JSON `{ ok, command, dest, files, bytes, skipped_symlinks }` |
| `verify` | `verify <backupDir>` | JSON `{ ok, command, checked, failures }` |
| `restore` | `restore <backupDir> <targetDir> [--force]` | JSON `{ ok, command, target, restored }` |

Códigos de salida: 0 = OK, 1 = verificación fallida, 2 = uso/IO.

### 2.1 Backup

- Copia los árboles indicados a `<destDir>/files/<nombre_restaurar>/...` (nombre = basename del origen, desduplicado).
- Escribe `<destDir>/manifest.json` con:
  - `schema_version: 1`, `kind: 'qantera-backup'`
  - `created_at` (ISO 8601)
  - `sources[]`: `input`, `restore_name`, `files[]` con `source_path`, `stored`, `size`, `sha256`
  - `skipped_symlinks[]`
  - `totals: { files, bytes }`
- El destino debe existir y estar vacío; si no, falla (código 2).
- Los symlinks se registran en `skipped_symlinks` y no se copian.
- Operación atómica respecto al destino: escribe en `.tmp-<pid>` y renombra al final.

### 2.2 Verificación de integridad

- Recorre el manifiesto y comprueba, para cada archivo almacenado: existencia, tamaño y SHA-256.
- Si hay alguna discrepancia (`missing`, `size_mismatch`, `sha256_mismatch`), falla con código 1 y lista los fallos (máximo 20).
- Se invoca internamente al inicio de `restore` (`verifyInternal`); si falla, el restore se aborta antes de copiar nada.

### 2.3 Restore

- Verifica el backup (`verifyInternal`) antes de copiar.
- Copia cada archivo validado a `<targetDir>/<nombre_restaurar>/<ruta_origen>`.
- `--force` sobrescribe un destino no vacío; sin `--force`, falla si el destino no está vacío.
- Preserva la estructura de directorios y el nombre de restore.

---

## 3. Qué se respalda (directorios persistentes)

| Directorio | Contenido | Origen |
|---|---|---|
| `/data/api` | Estado de la API, auditoría | M-31 |
| `/data/projects` | Stores JSON por proyecto (memoria, trazas, misiones, suites, vault) | M-10/M-12/M-20/M-21/M-25/M-26/M-29 |
| `/data/pipeline` | Estado del pipeline M-30 | M-30 |
| `automation/.api` | Stores locales (desarrollo) | M-10 |

No se respaldan secretos en claro (no existen en el repositorio); las API keys se almacenan como hash SHA-256. Los directorios `automation/.runs`, `automation/.artifacts`, `.dist/`, `.projects/` (local), `*.log` están ignorados por `.gitignore` y no se distribuyen.

---

## 4. Prueba reproducible sobre datos de prueba (M-46)

Ejecutada en M-46 sobre un directorio de prueba sintético (no datos productivos):

1. Creación de datos de prueba: `{"project":"test","version":"1.0","cases":[{"id":"C1","status":"PASS"}]}`.
2. `backup` → `{"ok":true,"command":"backup","dest":"...","files":1,"bytes":150,"skipped_symlinks":0}`
3. `verify` → `{"ok":true,"command":"verify","checked":1,"failures":0}`
4. `restore --force` → `{"ok":true,"command":"restore","target":"...","restored":1}`
5. Comparación del contenido restaurado con el original: coincide.

Resultado: **backup, verify y restore PASS sobre datos de prueba.**

---

## 5. Procedimiento de recuperación (operador)

1. Detener el servicio (`SIGTERM` → `server.stop()` vía tini).
2. Localizar el último backup verificado.
3. `backup-restore.mjs verify <backupDir>` → debe reportar `failures: 0`.
4. `backup-restore.mjs restore <backupDir> <targetDir> --force` sobre un directorio limpio.
5. Arrancar el servicio apuntando `data_root` al directorio restaurado.
6. Comprobar `GET /api/v1/health` (200) y `GET /api/v1/ready` (200).

---

## 6. Detección de estado inconsistente y migraciones incompletas

- No hay migraciones SQL tradicionales (persistencia JSON por proyecto con escritura atómica).
- `assertTransportConfig` rechaza configuraciones de transporte inválidas al arranque (fail-closed en `staging`/`production`).
- El pipeline M-30 rechaza una configuración de proyectos inválida con error explícito.
- `verify` del backup detecta manipulación o corrupción antes de cualquier restore.

---

## 7. Estrategia de rollback

- El rollback se realiza restaurando el último backup verificado (manifiesto SHA-256).
- Se recomienda mantener al menos un backup previo antes de cualquier cambio de configuración, versión o migración de esquema.
- Cada versión de aplicación se asocia a su backup correspondiente.
- Dado que no hay migraciones destructivas, el rollback a una versión previa consiste en restaurar el backup tomado antes de esa versión.

---

## 8. Limitaciones

- No hay scheduler de backup automático (ejecución manual o vía orquestador externo; no se introduce un segundo programador).
- No hay compresión ni cifrado de los archivos de backup en reposo (el cifrado de secretos se aplica a nivel de vault, no al paquete de backup).
- Multiinstancia: stores son archivos por proceso (una instancia por root); un backup cubre un solo root.
- Docker/KMS/IdP/conectores/CA reales: `NOT VERIFIED`.
