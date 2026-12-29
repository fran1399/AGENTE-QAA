# M-46 — Proceso de Release (QANTERA / AGENTE-QAA)

**Fecha:** 2026-12-17
**Estado:** Proceso de release reproducible documentado. No se publican releases, tags ni commits en esta misión sin autorización adicional explícita.
**Producto real:** QANTERA (AGENTE-QAA), rama `main`, SHA `68bce83` (M-45.9).
**No es Release Candidate ni Production Ready.**

---

## 1. Propósito

Definir un proceso de release reproducible y controlado para QANTERA, alineado con los criterios de aceptación de M-46 y las restricciones del repositorio (no commits/push/tags/releases sin autorización; no force push; no alterar el workflow autónomo para simular ejecución sin credenciales).

---

## 2. Etapas del proceso de release

| # | Etapa | Descripción | Artefacto / evidencias |
|---|---|---|---|
| 1 | Validación de cambios | Revisar `git status`, `git log`, sincronización con `origin/main`; ningún cambio ajeno al alcance. | `git status -sb`, `git log --oneline` |
| 2 | Typecheck | `npm run typecheck` (0 errores) | Salida de tsc |
| 3 | Builds | `npm run build:runner`, `build:pipeline`, `build:api`, `build:dashboard` | Directorios `.dist` |
| 4 | Pruebas dirigidas | Pruebas específicas de cada modificación (config, Docker estática, persistencia, backup/restore, shutdown, TLS, seguridad, despliegue, smoke) | Reportes Playwright |
| 5 | Auditoría de seguridad | `npm audit --audit-level=high` (0 vulnerabilidades altas/críticas); escaneo de secretos (0 reales) | `npm audit`, `docs/archive/missions/M-41-M-54/M459-PUBLICATION-TRACEABILITY.md` |
| 6 | Validación de configuración | `assertTransportConfig` por perfil; perfiles `staging`/`production` fail-closed | Tests m4575 + m46 |
| 7 | Construcción de artefactos | Build de API, runner, pipeline, dashboard; imagen Docker (receta, no verificada contra daemon) | `.dist/`, `Dockerfile` |
| 8 | Generación de metadatos de versión | `package.json` versión, `API_VERSION = 'v1'`, SHA de commit | `package.json`, `api-contracts.ts` |
| 9 | Publicación controlada | Commit + push a `main` (solo con autorización); disparo del workflow CI | GitHub Actions run ID |
| 10 | Verificación posterior | CI remoto verde (job determinista `test`); job `autonomous` solo con `QAA_LLM_API_KEY` | Run ID y URL de GitHub Actions |

---

## 3. Workflow CI existente (`.github/workflows/ci.yml`)

- Jobs: `test` (determinista, obligatorio, `push`/`pull_request` a `main`) y `autonomous` (manual, `workflow_dispatch`, requiere `QAA_LLM_API_KEY`).
- Steps del job `test`: checkout, Node 24, Python 3.12, `npm ci`, Playwright browsers, typecheck, builds, `npm audit --audit-level=high`, build M-30 pipeline, `pipeline:local`, Playwright determinista (excluye tests de agentes reales OpenCode por partición externa explícita), Python unit tests (5 suites), integración Python, uploads de artefactos.
- Resultado M-45.9: run `49988558125` SUCCESS (job `test` PASS, `autonomous` SKIPPED).
- **No se altera el workflow autónomo para simular que se ejecutó sin credenciales.** El job `autonomous` permanece `NOT VERIFIED` mientras falte el secreto.

---

## 4. Elementos incorporados cuando sea técnicamente viable

| Elemento | Estado en M-46 | Notas |
|---|---|---|
| SBOM | No implementado | Documentado como gap; no se crea un segundo sistema |
| Identificación de dependencias | `package-lock.json` (reproducible vía `npm ci`) | Lockfile presente |
| Provenance de artefactos | No implementado | Documentado como gap |
| Verificación de integridad | SHA-256 en backup/restore; `npm audit` | No hay firma de artefactos |
| Versionado semántico | `package.json` versión `0.1.0`; `API_VERSION = 'v1'` | No se crean tags/releases en M-46 |
| Notas de release | No generadas | Documentadas como gap |
| Procedimiento de rollback | Restaurar backup verificado (`docs/archive/missions/M-41-M-54/M46-BACKUP-RESTORE.md`) | No hay rollback automático de despliegue |

---

## 5. Restricciones del proceso de release (M-46)

- **No se publican releases ni se crean tags** sin autorización adicional explícita.
- **No se realizan commits, push, tags ni releases** en esta misión sin autorización adicional.
- **No se realiza force push** ni reescritura de historial.
- No se altera el workflow autónomo para simular ejecución sin `QAA_LLM_API_KEY`.
- No se declara Production Ready ni Release Candidate mientras las brechas externas (Docker, KMS/HSM, IdP, conectores, CA/proxy) sigan `NOT VERIFIED`.

---

## 6. Decisión de release para M-46

QANTERA queda en estado `READY LOCAL + CI REMOTE PASS + EXTERNAL VALIDATION PENDING` (estado M-45.9, mantenido). El proceso de release está documentado y funcional dentro del alcance local/CI, pero **no se ejecuta una publicación** en M-46. Cualquier release requiere autorización explícita y validación previa de las dependencias externas críticas.
