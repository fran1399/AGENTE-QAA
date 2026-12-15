# M-43 — Disaster Recovery (backup y restauracion)

**QANTERA** · 2026-12-10 · Estado: **READY LOCAL**

## Herramienta

`automation/scripts/backup-restore.mjs` (Node stdlib, sin dependencias):

```powershell
# Backup (atomico: escribe en <dest>.tmp-<pid> y renombra)
node automation/scripts/backup-restore.mjs backup <destDir> <srcDir> [srcDir...]
# Verificar integridad (SHA-256 por archivo)
node automation/scripts/backup-restore.mjs verify <backupDir>
# Restaurar (verifica hashes antes de copiar; --force solo si el destino no esta vacio)
node automation/scripts/backup-restore.mjs restore <backupDir> <targetDir> [--force]
```

- Salida: una linea JSON en stdout. Codigos de salida: `0` ok, `1` verificacion
  fallida (hash/tamaño), `2` uso/IO.
- Manifiesto: `<dest>/manifest.json` con `sources[]` (ruta origen, `restore_name`,
  archivos con `size` y `sha256`), totales y symlinks omitidos (contados).
- Restauracion: cada origen vuelve a `<target>/<restore_name>/...` (nombre final
  del directorio origen, desambiguado con sufijos si colisionan).
- Verificado en test: backup de 2 origenes → restore byte-identico; manipulacion de
  un byte en lo almacenado → `verify` exit 1; restore sin `--force` sobre destino
  no vacio → exit 2. Ver `m43-enterprise.spec.ts` test 6.

## Que respaldar

| Dato | Ubicacion tipica | Nota |
|---|---|---|
| API root (auditoria, registry de proyectos dinamicos, evals) | `root_dir` de la config de API | Incluye `audit/` y `projects/registry.json` |
| Datos por proyecto | `data_root` de cada proyecto | Misiones, memoria, trazas, catalogo, suites/casos, ejecuciones pipeline |
| Seguridad M-34 | root del `SecurityService` | Usuarios/sesiones/politicas (sin secretos en claro: hashes) |
| Vault enterprise + claves | `<api-root>/.../enterprise-integrations/` (por proyecto) | **Cifradas**; sin la master key el restore no sirve para secretos: respaldar tambien `QAA_INTEGRATION_MASTER_KEY` en el gestor de secretos (nunca junto al backup en texto plano) |
| Contextos M-10 | `automation/.projects/<project_id>` | Identidad de proyectos dinamicos |
| Codigo/config | repo Git | Los backups no reemplazan el control de versiones |

Fuera del backup por defecto: `node_modules`, `.dist` (reconstruible), `.artifacts`
de pruebas (evidencia historica de suites demo si se quiere conservar: incluir
`automation/.runs` explicitamente si aplica).

## Procedimiento de recuperacion (controlado)

1. Detener API y Dashboard (nada escribiendo en los stores).
2. `verify <backup>` — si falla, **no restaurar**: buscar otro backup.
3. `restore <backup> <target>` nuevo (o `--force` solo con confirmacion del operador).
4. Repuntar la config (`root_dir`, `data_root`, security root) al target restaurado,
   o mover el target sobre la ubicacion original con la app detenida.
5. Levantar, verificar: `GET /health`, login, proyecto visible, una ejecucion de humo
   y que los secretos del vault resuelven (probe de un conector o status de claves).
6. Registrar en la auditoria operativa: fecha, backup usado, resultado de verify.

## Frecuencia y retencion (recomendacion operativa)

- Backup diario/pre-despliegue; retencion sugerida 7 diarios + 4 semanales (fuera del repo:
  el backup contiene datos de proyecto y material cifrado — tratarlo como sensible).
- Programar con el Task Scheduler de Windows o cron del proxy/host (ejemplos de comandos
  arriba); la herramienta no instala schedulers por si misma.
- Probar un restore al menos tras cada cambio de version mayor (el test corre en CI local).

## Limitaciones

- Consistencia: backup con la app detenida o aceptando que archivos en escritura
  concurrente pueden quedar de la version anterior (los writes son atomicos tmp+rename
  en la mayoria de los stores, lo que reduce ventanas de corrupcion).
- Sin cifrado del backup en reposo por la herramienta: cifrar el destino con la
  herramienta del host (BitLocker/cifrado de volumen/clave de backup del proveedor).
- Sin replicacion ni alta disponibilidad (una instancia, ver Deployment).
