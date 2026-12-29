# M-45.6 — Reproducibilidad en entorno limpio (Fase D)

**Fecha:** 2026-12-15 · **Resultado: REPRODUCIBLE** (copia limpia verificada)

## Metodo

Se copio el conjunto baseline (trackeados + untracked no ignorados = **555 archivos**,
0 faltantes) a un directorio vacio y se ejecuto la cadena completa sin `node_modules`
previo ni archivos locales no versionables:

```powershell
npm ci                 # added 6 packages (devDeps), 0 vulnerabilities
npm run typecheck      # PASS
npm run build:runner   # PASS
npm run build:pipeline # PASS
npm run build:api      # PASS
npm run build:dashboard# PASS
npx playwright test automation/tests/m45-consolidation.spec.ts --workers=1
                       # 6/6 PASS (incluye ejecucion real demo via CLI→M-30)
```

La copia se hizo dentro de `automation/.artifacts/` (ignorado) y se elimino al terminar;
no queda residuo en el arbol.

## Versiones y requisitos comprobados

| Componente | Version / requisito | Verificacion |
|---|---|---|
| Node.js | v24.21.0 (`engines >=24 <25`) | host de la copia |
| npm | 11.19.0, lockfile `package-lock.json` presente | `npm ci` OK (6 paquetes dev: playwright, types, TS) |
| Python | 3.12.10 | preflight del runner + `qa/tools` (no ejercitado en la copia: solo builds/tests TS) |
| Playwright browsers | cache global del host (`~/.cache/ms-playwright`) | los tests de la copia lanzaron Chromium real |
| OpenCode CLI | solo para tests autonomos (no usado en la copia: el spec M-45 no depende de LLM) | n/a |

## Variables de entorno (nombres; sin valores)

`QAA_INTEGRATION_MASTER_KEY` (opcional; si falta se genera clave local de desarrollo),
`QAA_PIPELINE_CONFIG`, `QAA_PIPELINE_ALLOW_UNSIGNED_LOCAL=1` (solo desarrollo),
`OPENCODE_BIN` (solo agentes), `CI` (automatica). Detalle en `docs/archive/missions/M-41-M-54/M45-BASELINE.md`.

## Servicios

- **Requeridos para builds/tests deterministas:** ninguno (sin BD ni servicios externos;
  los stores son archivos en directorios locales ignorados).
- **Opcionales:** OpenCode CLI + proveedor LLM (modos manual/autonomo), Python (preflight
  del runner en ejecuciones reales), navegadores Firefox/WebKit (solo tests de matriz).

## Configuracion necesaria

- API: `automation/api/api.config.example.json` (desarrollo) o
  `api.config.production.example.json` (placeholders; hashes reales via `--hash-token`).
- Pipeline M-30: `automation/pipeline/projects.json` (incluido en la copia; el CLI lo
  registra automaticamente desde M-45.1).
- Runner/Dashboard: sin config obligatoria (defaults en codigo).

## Migraciones

No hay base de datos ni migraciones: la persistencia es JSON por proyecto con
normalizacion al leer (campos nuevos con defaults); los datos historicos siguen legibles
(verificado por la suite completa sobre el arbol real en M-45).

## Limpieza segura de datos de prueba

Los tests usan `mkdtemp` en el SO y stores temporales; los artefactos de corrida van a
directorios ignorados (`.artifacts/`, `.runs/`, `.api/`). La copia de verificacion se
elimino con `Remove-Item -Recurse` sobre su propio directorio ignorado.

## Limitaciones de la verificacion

- La copia se probo en el mismo host (mismos navegadores cacheados y Python del sistema);
  un entorno realmente limpio adicional requeriria `playwright install` (documentado en CI).
- No se ejecuto la suite completa dentro de la copia (se ejecuto el spec M-45 completo,
  que incluye una ejecucion real via CLI→M-30→runner).
