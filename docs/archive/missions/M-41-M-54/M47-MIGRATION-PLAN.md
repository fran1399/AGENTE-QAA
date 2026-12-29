# M-47 — Plan de Migración y Compatibilidad (QANTERA / AGENTE-QAA)

**Fecha:** 2026-12-17
**Estado:** Plan de migración segura de datos actuales al modelo multi-tenant.
**Producto real:** QANTERA (AGENTE-QAA), rama `main`, cambios en working tree (sin commits/push/tags/releases).
**No es Release Candidate ni Production Ready.**

---

## 1. Objetivo

Migrar los datos existentes (proyectos, usuarios, ejecuciones, evidencias, suites, casos, etc.) al modelo multi-tenant sin pérdida de información, con compatibilidad histórica, backup previo, validación de integridad y asignación explícita a una organización inicial.

No se ejecutan migraciones destructivas sobre datos reales.

---

## 2. Estado actual (línea de base M-45.9 / M-46)

| Elemento | Modelo actual | Modelo multi-tenant (M-47) |
|---|---|---|
| Proyectos (M-10) | `ProjectContext` con `project_id`, sin `organization_id` | `ApiProjectConfig.organization_id` (opcional) |
| Usuarios (M-34) | `UserRecord` con `user_id`, `roles`, `project_scopes` | Sin cambios; se vincula vía `MembershipRecord` |
| Proyectos en API M-31 | `ApiProjectConfig` sin `organization_id` | Se añade `organization_id` opcional |
| Ejecuciones/misiones | Por proyecto (M-26/M-30) | Heredan organización del proyecto/usuario |
| Evidencias/reportes | Por proyecto (M-02/M-21/M-37) | Acotadas a organización del proyecto |
| Integraciones | Por proyecto (M-38) | Acotadas a organización del proyecto |

---

## 3. Estrategia de migración

### 3.1 Principios

- **Compatibilidad histórica:** los proyectos existentes sin `organization_id` siguen funcionando (campo opcional).
- **Asignación explícita:** cada dato existente se asigna a una organización inicial cuando corresponde.
- **Migraciones reversibles cuando sea viable:** se puede desasignar `organization_id` (volver a proyecto legacy) si no hay dependencias.
- **Backup previo:** se ejecuta `backup-restore.mjs` antes de cualquier cambio.
- **Validación de integridad:** `verify` del backup antes y después de la migración.
- **Ausencia de asignaciones ambiguas:** cada proyecto tiene a lo sumo una organización.
- **No pérdida de datos:** no se borran ejecuciones, evidencias ni proyectos.

### 3.2 Pasos de migración

1. **Backup completo:** ejecutar `node automation/scripts/backup-restore.mjs backup <dest> <orígenes>` sobre los directorios de datos (`automation/.projects`, `automation/.security`, `automation/.api`, etc.).
2. **Verificación del backup:** `node automation/scripts/backup-restore.mjs verify <backupDir>` (0 fallos).
3. **Crear organización inicial:** usar la API `POST /api/v1/organizations` o el servicio `TenantService.createOrganization` para crear la organización que albergará los datos existentes.
4. **Asignar proyectos existentes a la organización:** actualizar `ApiProjectConfig` de cada proyecto existente con `organization_id` de la organización inicial.
5. **Crear membresías:** vincular los usuarios existentes (M-34) a la organización inicial como miembros (rol adecuado, por ejemplo `lead` para el creador del proyecto, `viewer` para el resto).
6. **Validar integridad:** ejecutar `verify` del backup post-migración y comprobar que `GET /api/v1/organizations` y `GET /api/v1/projects` devuelven los datos esperados.
7. **Probar aislamiento:** ejecutar las pruebas de M-47 (acceso entre tenants, entre equipos) para confirmar que no hay fugas.

### 3.3 Script de migración (procedimiento, no ejecutado en M-47)

La migración no se ejecuta automáticamente en M-47. El operador debe ejecutar los pasos anteriores manualmente con autorización. No se proporciona un script destructivo.

---

## 4. Backup y rollback

| Acción | Comando | Propósito |
|---|---|---|
| Backup previo | `node automation/scripts/backup-restore.mjs backup <dest> <srcDir> [...]` | Copia con manifiesto SHA-256 por archivo |
| Verificación | `node automation/scripts/backup-restore.mjs verify <backupDir>` | Comprueba integridad antes de migrar |
| Restore (rollback) | `node automation/scripts/backup-restore.mjs restore <backupDir> <targetDir> --force` | Restaura desde backup verificado si algo falla |

El restore verifica hashes **antes** de copiar (no se restaura si el backup está corrupto).

---

## 5. Compatibilidad histórica

- Los proyectos existentes sin `organization_id` se consideran **proyectos legacy** y siguen siendo accesibles para usuarios con `project_scopes` que los incluya (comportamiento M-34 actual).
- Cuando un usuario tiene una organización activa, solo ve proyectos de esa organización (aislamiento M-47). Cuando no tiene organización activa, se aplica el comportamiento legacy de M-34.
- No se eliminan proyectos, usuarios, ejecuciones ni evidencias.

---

## 6. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Asignación ambigua de proyecto a organización | Cada proyecto tiene a lo sumo una `organization_id`; se valida antes de asignar |
| Pérdida de datos en migración | Backup previo + verify + restore con verificación de hash |
| Acceso cruzado durante migración | El aislamiento M-47 solo se activa cuando `organization_id` está presente y el usuario tiene organización activa |
| Cambios no reversibles | `organization_id` es opcional; se puede desasignar si no hay dependencias |

---

## 7. Criterios de éxito

- Backup previo verificado (0 fallos en `verify`).
- Todos los proyectos existentes asignados a una organización inicial o mantenidos como legacy sin ambigüedades.
- Los usuarios existentes tienen membresía en al menos una organización.
- Las pruebas de aislamiento de M-47 (backend y API) pasan.
- No hay pérdida de ejecuciones, evidencias ni proyectos.
