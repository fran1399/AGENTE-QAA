# M-45.1 — Baseline reproducible

**QANTERA** · 2026-12-14 · Estado: READY LOCAL (sin publicar; ver restricciones Git)

## Inventario Git al inicio de M-45.1

- HEAD: `5a61b01 feat(runner): add optional JUnit XML export` (rama `main`, remoto `origin/main`).
- Archivos trackeados: **168**. Entradas `git status --porcelain`: **293** al inicio de
  M-45.1 (295 tras los agregados de esta fase: este documento, el spec M-45 y el ejemplo
  de config productiva ya contaban en el arbol previo).
- Clasificacion por extension: `.md` 146+, `.ts` 71+, `.json` 40+, sin extension 28
  (directorios completos sin trackear: `automation/agents/`, `automation/api/`,
  `automation/dashboard/`, etc.), `.mjs` 3, `.py` 2, `.yml` 1, `.conf` 1.
- Por superficie: `docs/` ~114, `automation/` ~104, `qa/` ~31, `.opencode/` 16, raiz ~20.
- **Secretos**: escaneo por patrones sensibles sobre los archivos cambiados
  (solo nombres de archivo, sin imprimir valores): 82 archivos mencionan
  token/secret/password (casi todos tests con fixtures claramente falsos tipo
  `m31-admin-token` e informes historicos). **Cero bloques de clave privada** en los
  JSON cambiados. Los hashes en `api.config.example.json` son placeholders
  (`000…0` / `111…1`). `.env*` esta gitignored (salvo `.env.example`).
- **Runtime data**: `automation/.api/`, `.dist/`, `.artifacts/`, `.runs/`, `.pipeline/`,
  `.security/`, `.observability/` ya estaban ignorados. **Agregado en M-45.1**:
  `automation/.projects/` (contextos M-10; datos, no codigo) — antes aparecia como
  no trackeado sin ignorar.
- Ningun cambio historico fue descartado ni sobrescrito para esta baseline: solo se
  agrego la regla de ignore y archivos nuevos de M-45.

## Dependencias y versiones comprobadas

| Componente | Version / requisito |
|---|---|
| Node.js | v24.21.0 (`engines >=24 <25`) |
| npm | 11.19.0 (`>=11`) |
| Python | 3.12.10 (preflight del runner + QA Core `qa/tools`) |
| Playwright Test | 1.64.0 (`@playwright/test`, devDependency) |
| TypeScript | 5.9.3 (devDependency) |
| OpenCode CLI | v2.1.4 en este host (solo necesario para modos manual/agente/autonomo) |
| Runtime productivo | **solo stdlib de Node** (sin dependencias de produccion de terceros) |

`npm audit` (2026-12-10): **0 vulnerabilidades**. `package-lock.json` presente en el arbol.

## Comandos de instalacion y verificacion

```powershell
npm ci
npx playwright install chromium        # + firefox webkit solo para matrices
npm run typecheck                      # tsc --noEmit (raiz)
npm run build:runner                   # tsc -p automation/runner
npm run build:pipeline                 # tsc -p automation/pipeline
npm run build:api                      # tsc -p automation/api
npm run build:dashboard                # tsc -p automation/dashboard
npm test                               # playwright (pretest: builds) — suite completa
npm run test:integration               # python -m unittest tests/integration
node automation/scripts/health-check.mjs
node automation/scripts/backup-restore.mjs backup <dest> <src...>   # ver M43-DISASTER-RECOVERY.md
```

## Variables de entorno (nombres, nunca valores)

| Variable | Uso |
|---|---|
| `QAA_INTEGRATION_MASTER_KEY` | Clave maestra base64 (32B) del vault enterprise; si falta, el proveedor local genera `keys.json` (desarrollo) |
| `QAA_PIPELINE_CONFIG` | Ruta alternativa al `projects.json` de M-30 para el CLI de API |
| `QAA_PIPELINE_ALLOW_UNSIGNED_LOCAL=1` | Permite eventos locales sin firma en el CLI (equivalente a `--allow-unsigned-local`; solo desarrollo) |
| `OPENCODE_BIN` | Ruta al ejecutable real de OpenCode (en Windows se resuelve el `.exe` del paquete) |
| `CI` | CI: retries=1 y workers=1 en Playwright |
| `PORT` | Puerto del servidor demo de pruebas |

## Requisitos de runtime

- Node 24 + Python 3.12 + navegadores Playwright instalados para ejecuciones reales.
- OpenCode CLI autenticado solo para modos con agentes (manual/autonomo); los modos
  visuales/ejecuciones M-27 no lo necesitan.
- Espacio en disco para stores por proyecto (`data_root`), `.api//.pipeline/` y artefactos.
- Una instancia por `root_dir` (stores de archivos sin locks inter-proceso).

## Recuperacion

- Codigo: `npm ci` + builds anteriores.
- Datos: `backup-restore.mjs` (backup/verify/restore con manifiesto SHA-256) —
  procedimiento completo en `docs/archive/missions/M-41-M-54/M43-DISASTER-RECOVERY.md`.
- **Sin commits todavia**: hasta que se autorice versionar, la preservacion del trabajo
  depende del working tree + backups fuera del repo (recomendado: backup-restore del
  arbol de codigo a un medio externo antes de cualquier operacion Git).

## Verificacion de reproducibilidad M-45.6 (2026-12-15)

Copia limpia de la baseline (555 archivos = 168 trackeados + 387 untracked no ignorados,
0 faltantes) en directorio vacio: `npm ci` OK (0 vulnerabilidades) + typecheck +
builds runner/pipeline/API/Dashboard PASS + spec M-45 **6/6 PASS** (incluye ejecucion
real demo via CLI→M-30). Ademas: `automation/generated/` (981 artefactos M-28, 0 trackeados)
quedo ignorado en `.gitignore`. Detalle en `docs/archive/missions/M-41-M-54/M456-REPRODUCIBILITY.md` y plan de
versionado en `docs/archive/missions/M-41-M-54/M456-COMMIT-PLAN.md` (sin ejecutar: requiere autorizacion).
