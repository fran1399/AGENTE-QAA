# M-45.6 — Estrategia de CI (Fase E)

**Fecha:** 2026-12-15 · **Estado remoto: NOT VERIFIED** (sin push autorizado; el workflow
nunca corrio en GitHub). Este documento audita el workflow local y sus mejoras M-45.6.

## Cobertura actual del workflow (`.github/workflows/ci.yml`)

| # | Chequeo requerido | Estado en el workflow |
|---|---|---|
| 1 | Instalacion reproducible | ✅ `npm ci` (lockfile) |
| 2 | Validacion de lockfiles | ✅ implicita en `npm ci` (falla si lock desincronizado) |
| 3 | Lint | ⚠️ **No existe** script de lint en el repo (typecheck cubre tipado; no se inventa lint nuevo en M-45.6) |
| 4 | Typecheck | ✅ `npm run typecheck` |
| 5 | Tests unitarios/integracion (Playwright) | ✅ job `test` (suite determinista) |
| 6 | Tests de integracion Python | ✅ `qa/tools/test_*.py` (5 archivos) + `test:integration` |
| 7 | E2E | ✅ dentro de la suite Playwright (Chromium/Firefox/WebKit instalados) |
| 8 | Regresion completa | ✅ misma corrida (620 tests; ver particion LLM abajo) |
| 9 | Build de todos los paquetes | ✅ runner/API/Dashboard (M-43) + pipeline; `pretest` reconstruye al correr `npm test` |
| 10 | Seguridad de dependencias | ✅ `npm audit --audit-level=high` (falla en high/critical) |
| 11 | Validacion de artefactos | ✅ uploads con `if-no-files-found: ignore` (M-30, reporte Playwright, M-27) |
| 12 | Publicacion de reportes | ✅ artefactos del job; resumen del job con links a artefactos si el run existe |

## Particion por dependencia externa (implementada en M-45.6)

- **Job `test` (obligatorio en PR/push):** suite **determinista** completa
  (`--grep-invert` de los 3 tests que ejecutan agentes LLM reales). No es reduccion de
  cobertura determinista: esos 3 tests dependen de un proveedor LLM externo y corren
  en su propio job. `timeout-minutes: 90` + concurrencia con cancelacion en PRs.
- **Job `autonomous` (solo `workflow_dispatch`):** instala OpenCode CLI
  (`npm install -g opencode-ai`, verificado: paquete existe, latest 1.19.6 a 2026-12-15),
  exige el secreto `QAA_LLM_API_KEY`, instala Chromium y corre **solo** los 3 tests
  LLM-dependientes con `--workers=1`. Sin el secreto (y el mapeo de modelos al proveedor
  en config de OpenCode) falla rapido y explicito — nunca verde falso.
- **Eliminado por duplicacion:** pasos `demo` y `demo:matrix` del job principal
  (su cobertura ya esta en la suite: specs demo + matriz de navegadores). Los uploads
  de reportes demo quedan como no-op con `if-no-files-found: ignore`.

## Checks por tipo

| Tipo | Jobs/checks |
|---|---|
| Obligatorios (PR/push a main) | `test` completo (typecheck, builds, audit high, suite determinista, Python, integracion, smoke M-30) |
| Integracion | `pipeline:local` (evento local confiable, sin webhook remoto) dentro de `test` |
| Nocturnos/manuales | `autonomous` (dispatch manual con secreto LLM) |
| Externos/credenciales | `autonomous` (requiere `QAA_LLM_API_KEY` + modelos mapeados); ningun otro job usa secretos |
| Manuales locales | Suites completas con LLM (M-44.1), demos, matriz extendida |

## Secretos en CI

- Ningun secreto en el YAML (solo referencia `${{ secrets.QAA_LLM_API_KEY }}` en el job manual).
- El job principal no requiere secretos: providers M-30 quedan en modo local
  (la config `projects.json` no contiene credenciales; webhooks GitHub/GitLab remotos
  seguirian requiriendo sus propios secretos por entorno — fuera de alcance M-45.6).

## Validacion del YAML

- Parseado OK con Python (`yaml.safe_load`): jobs `test` y `autonomous` (2026-12-15).
- **No verificado en remoto**: sin push no hay run ID/URL/artefactos que citar.

## Pendiente para declarar CI verificado

1. Autorizar commit/push de la baseline (Fase G de M-45.6).
2. Observar la corrida `test` en verde (checkout limpio → artefactos).
3. Provisionar `QAA_LLM_API_KEY` (y mapeo de modelos) y despachar `autonomous` en verde,
   o aceptar explicitamente que lo autonomo se valida solo en local.
