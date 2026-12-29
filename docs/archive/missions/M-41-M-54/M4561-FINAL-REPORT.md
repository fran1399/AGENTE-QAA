# M-45.6.1 — Publicación Controlada, Commit Baseline y Primer CI Remoto · Informe final

- **Estado final: `READY REMOTE`**
  (commit publicado + push verificado + CI remoto real PASS del job obligatorio `test`;
  el job manual `autonomous` queda `NOT VERIFIED` por falta de secreto LLM en el repo)
- Fecha: 2026-12-15

## 1. Estado final

READY REMOTE segun criterios §9 de M-45.6.1: commit publicado, push verificado,
arbol coherente, CI remoto real PASS (job `test`) y evidencias/logs disponibles.
El job `autonomous` (manual, requiere `QAA_LLM_API_KEY`) no se ejecuto: no hay
secretos configurados en el repositorio (verificado con `gh secret list`: vacio).

## 2. Resumen ejecutivo

Se audito el estado actual (coherente con el inventario M-45.6: 393 untracked expandidos
= 387 + 6 docs M456), se creo y verifico un backup externo previo, se re-escaneo el
arbol (**0 secretos reales** en 560 archivos candidatos), se excluyo
`_full_suite_serial.json` (artefacto de corrida) via `.gitignore`, y se publico la
baseline en dos commits: el baseline consolidado y una correccion minima de dos
fallos reales detectados por la primera corrida CI. La segunda corrida remota
paso limpia.

## 3. Backup realizado y verificado (Fase 3)

- Destino: `C:\Users\Frann\AppData\Local\Temp\opencode\qantera-backup-20261215-prepublication`
  (fuera del arbol Git, no subido a GitHub).
- Metodo: `robocopy` del repo excluyendo solo runtime ignorado
  (`.git`, `node_modules`, `.dist/.artifacts/.runs/.api/.projects/.pipeline/.security/.observability/generated`, `__pycache__`).
- Verificacion: **6748 archivos, 57.6 MB**; hash SHA-256 de `package.json` identico
  origen/destino. Fecha: 2026-12-15 (previo al primer commit).

## 4. Seguridad previa (Fase 4)

- Re-escaneo de alto riesgo sobre 560 archivos candidatos a publicar: **0 hallazgos**
  (sin claves privadas, sin tokens reales; hashes placeholder excluidos).
- `.projects/` y `automation/generated/` ignorados y **ausentes del commit** (verificado
  en la lista staged). `_full_suite_serial.json` (415 KB, dump de corrida del 2026-12-05)
  excluido con regla nueva en `.gitignore` + comentario; queda en local, no versionado.

## 5. Commit y push (Fases 5–6)

| Commit | Hash | Contenido |
|---|---|---|
| Baseline | `a486c146655faefdd351b994ded08e20e4588eb9` | 427 archivos (+71.378/−237): todo M-01→M-45 verificado |
| Correccion CI | `73ca6c52e8c99ce23aceba2c4b80eb6bf95f81c3` | 2 archivos: `project-context.ts`, `styles.css` |

- Previo al push: `fetch` sin divergencia (`origin/main` == `5a61b01`, ahead 1/behind 0);
  push normal sin force (`5a61b01..a486c14`), verificado con `git ls-remote`.
- Segundo push de la correccion: `a486c14..73ca6c5`, verificado igual.
- URL del commit: https://github.com/fran1399/AGENTE-QAA/commit/a486c146655faefdd351b994ded08e20e4588eb9
- URL correccion: https://github.com/fran1399/AGENTE-QAA/commit/73ca6c52e8c99ce23aceba2c4b80eb6bf95f81c3

## 6. Primera validacion CI remota (Fase 7)

**Corrida 1 — run 49466876843 (baseline): FAILURE en el step Playwright.**
603 passed / 2 failed (6.2m de suite; job 7m27s):
1. `project-isolation` — `updated_at` igual a `created_at` (mismo ms en CI rapido).
   **Clasificacion: TEST_BUG** con causa raiz de producto menor (timestamps no monotones).
2. `m40.5-visual-audit` overview@mobile — overflow horizontal real en Linux
   (docScroll 408 > 392). **Clasificacion: PRODUCT_BUG** (CSS responsive).
Correccion quirurgica (commit `73ca6c5`, 2 archivos, sin tocar expectativas):
`updated_at` estrictamente creciente en `updateProjectContext` y `min-width:0` en
items de grid/flex + `max-width:100%` en tablas/selects. Verificacion local previa al
push: typecheck/builds PASS y archivos afectados **18/18 PASS**.

**Corrida 2 — run 49468288889 (con correccion): SUCCESS.**
- Job `test` **PASS en 8m30s**: checkout, setup Node/Python, `npm ci`, Playwright
  (3 browsers), typecheck, builds runner/API/Dashboard, `npm audit --audit-level=high`,
  build + smoke M-30, suite Playwright determinista, tests Python, integracion.
- Job `autonomous`: **skipped** (solo `workflow_dispatch`; sin secreto configurado).
- Artefactos: `m27-real-runner-artifacts`, `playwright-report`
  (los uploads de demo/matriz quedan vacios por `if-no-files-found: ignore` tras
  retirar esos pasos duplicados en M-45.6).
- URL: https://github.com/fran1399/AGENTE-QAA/actions/runs/49468288889

## 7. Archivos publicados y excluidos

Publicados: 427 archivos en el baseline (+2 en la correccion ya incluidos en el conteo
de cambio, 12 inserciones/1 eliminacion en el diff del segundo commit).
Excluidos (ignorados, quedan en local): `node_modules/`, `.dist/`, `.artifacts/`,
`.runs/`, `.pipeline/`, `.api/`, `.security/`, `.observability/`, `.projects/`,
`automation/generated/`, `.env*`, `_full_suite_serial.json`, logs del SO.

## 8. Estado Git final

`main` local == `origin/main` == `73ca6c5`; working tree limpio salvo ignorados.
Sin tags ni releases (fuera de alcance). Historial previo (`5a61b01` y anteriores) intacto.

## 9. Incidencias

- Corrida CI 1 roja por los 2 fallos clasificados arriba (ambos corregidos en raiz,
  **sin** reducir workers, tocar timeouts ni expectativas).
- Warnings de deprecacion de Node 20 en acciones v4 (forzadas a Node 24 por GitHub):
  informativo, sin impacto en el resultado.

## 10. Riesgos pendientes

- Job `autonomous` sin verificar (requiere `QAA_LLM_API_KEY` + mapeo de modelos).
- Sandbox de SO, KMS/HSM, IdP/MFA, conectores autenticados y TLS real: siguen
  `NOT VERIFIED` (pertenecen a M-45.7).
- El push fue a `main` directo (asi lo autorizo la tarea); branch protection no verificada.

## 11. Confirmaciones

- Sin force-push, sin reescritura de historial, sin tags/releases.
- Backup previo creado y verificado fuera del repo; no subido.
- **M-45.7 y M-46 no iniciados.**
