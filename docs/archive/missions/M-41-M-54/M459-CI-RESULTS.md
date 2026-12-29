# M-45.9 — Resultados de CI remoto

**Fecha:** 2026-12-17
**Workflow:** `.github/workflows/ci.yml` (`name: CI`) — job determinista obligatorio `test` + job manual `autonomous`
**Repositorio:** `fran1399/AGENTE-QAA`

## 1. Ejecución sobre la baseline publicada

| Campo | Valor |
|---|---|
| Run ID | `49988558125` |
| URL | https://github.com/fran1399/AGENTE-QAA/actions/runs/49988558125 |
| Evento | `push` a `main` |
| SHA evaluado | `36b13655c5c78b10e88d4416bd6a577996f23027` |
| Título | `docs(m45.7.6-m45.8.5): auditorias, plan maestro, validaciones y continuidad` |
| Inicio | 2026-12-17T06:02:36Z |
| Fin | 2026-12-17T06:11:12Z |
| Duración total | ~8m36s |
| Resultado global | **SUCCESS** |

## 2. Jobs

| Job | Estado | Duración | Detalle |
|---|---|---|---|
| `test` (determinista, obligatorio) | **PASS** | 8m33s | Todos los steps en verde |
| `autonomous` (manual) | **SKIPPED** | 0s | Solo se ejecuta con `workflow_dispatch`; `QAA_LLM_API_KEY` no configurado (ver §4) |

### Steps del job `test`

| Step | Resultado |
|---|---|
| Checkout | PASS |
| Set up Node.js (24) | PASS |
| Set up Python (3.12) | PASS |
| Install Node dependencies (`npm ci`) | PASS |
| Install Playwright browsers (Chromium, Firefox, WebKit) | PASS |
| Typecheck | PASS |
| Build runner, API and Dashboard | PASS |
| Dependency audit (`npm audit --audit-level=high`) | PASS |
| Build M-30 pipeline | PASS |
| M-30 pipeline smoke (`pipeline:local`) | PASS |
| Playwright tests (deterministic, `--grep-invert` autónomos) | PASS |
| Python unit tests (5 suites) | PASS |
| Integration tests (`npm run test:integration`) | PASS |
| Uploads de artefactos (M-30, Playwright report, demo, matrix, M-27) | PASS |

No hubo fallos ni jobs en rojo en esta ejecución.

## 3. Alcance del job determinista

- Excluye por diseño los tests que invocan agentes reales de OpenCode (partición explícita por dependencia externa, documentada en el workflow y en `docs/M4583-*` F-02).
- No reduce cobertura determinista: los tests LLM-reales viven en el job `autonomous` (manual).

## 4. Job autónomo

- Depende del secreto de repositorio `QAA_LLM_API_KEY`.
- Verificación de configuración sin revelar valores: `gh secret list` devolvió lista vacía → el secreto **no está configurado**.
- En el run `49988558125` el job `autonomous` quedó `skipped` por diseño (`if: github.event_name == 'workflow_dispatch'`).
- Estado: **NOT VERIFIED**. No se inventó ejecución; no se modificaron secretos ni configuración del repositorio.

## 5. Nota de trazabilidad

La publicación del commit documental de M-45.9 (hijo de `36b1365`) dispara una nueva ejecución del mismo workflow sobre ese SHA final. El SHA del commit documental y el resultado de esa ejecución se registran en el informe final de la misión (respuesta al usuario) y son verificables con `gh run list --commit <sha> --json ...`.
