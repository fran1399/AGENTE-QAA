# M-45.6 — Versionado Controlado, Baseline Reproducible y Primera Validación CI · Informe final

- **Estado final: `READY LOCAL`** (preparación de publicación completa y verificada en local;
  **publicación y CI remoto: `NOT VERIFIED`** — pendientes de autorización explícita, Fase G/H no ejecutadas)
- Fecha: 2026-12-15

## 1. Estado final

READY LOCAL. El árbol quedó inventariado, escaneado, con plan de versionado seguro,
reproducibilidad demostrada en copia limpia y CI auditado/mejorado. No se ejecutó
ningún `git add/commit/push/tag/release` (barrera explícita de la Fase G, no autorizada en esta orden).

## 2. Resumen ejecutivo

Se preparó todo lo necesario para versionar QANTERA de forma segura sin perder nada:
inventario completo clasificado por hito/categoría (555 archivos de baseline, ~5 MB),
escaneo de secretos con **0 hallazgos de riesgo**, regla `.gitignore` para
`automation/generated/` (981 artefactos que ensuciaban el conteo), reproducibilidad
demostrada desde una copia limpia (`npm ci` + typecheck + 4 builds + spec M-45 6/6),
workflow CI dividido en job determinista obligatorio + job autónomo manual con secreto,
y regresión completa local limpia (**620/620 serial y paralela**) tras recuperarse la
latencia del proveedor LLM.

## 3. Estado Git inicial y final

| | Inicial (M-45.6) | Final (este informe) |
|---|---|---|
| HEAD | `5a61b01` | `5a61b01` (sin cambios) |
| Rama / remoto | `main` / `origin` github.com/fran1399/AGENTE-QAA | igual, sin publicar |
| Trackeados | 168 | 168 (nada staged: `git diff --cached` = 0) |
| Entradas porcelain | 293 | 296+ (nuevos docs/specs de M-45.6) |
| Untracked expandidos | 1368 (con generated) | 387 (generated/.projects ignorados) |

## 4. Cantidad de archivos inventariados

555 archivos en la baseline verificada (168 trackeados en su versión de trabajo +
387 untracked no ignorados), 0 faltantes al copiar. Detalle y mapeo por hito en
`docs/archive/missions/M-41-M-54/M456-GIT-INVENTORY.md`.

## 5. Clasificación de cambios

Codigo 156 · Tests 56 · Documentacion 157 · Configuracion 52 · Generados 981 (excluidos
por ignore). Correspondencia por hito en el inventario (docs M-38/39/40/42.3/42.4/44,
codigo M-31…M-45, tests por modulo). 34 trackeados modificados listados nominalmente.

## 6. Hallazgos de seguridad

Escaneo de alto riesgo (claves privadas, AKIA, ghp_/github_pat_, sk-…, hashes reales):
**0 hallazgos**. 82 archivos con menciones sensibles = fixtures de test/docs (falsos por
diseño) y placeholders. `.projects/` y `generated/` ahora ignorados; `.env*`/runtime ya
lo estaban. Sin hooks activos. Detalle en `docs/archive/missions/M-41-M-54/M456-SECURITY-INVENTORY.md`.

## 7. Estrategia de versionado

**Un commit baseline único** (`baseline: QANTERA consolidado M-01 a M-45`) como estrategia
recomendada: reconstruir historia por hitos produciría commits intermedios que no compilan
(dependencias cruzadas) y falsearía la trazabilidad. Plan completo, checklist de
autorización y alternativa por grupos documentados en `docs/archive/missions/M-41-M-54/M456-COMMIT-PLAN.md`.
**No ejecutado** (Fase G): sin `git add` siquiera.

## 8. Reproducibilidad

Demostrada en copia limpia (555 archivos): `npm ci` OK (0 vulnerabilidades),
typecheck + 4 builds PASS, spec M-45 6/6 PASS (incluye ejecución real demo vía CLI→M-30).
Versiones: Node v24.21.0, npm 11.19.0, Python 3.12.10; runtime solo stdlib.
Detalle en `docs/archive/missions/M-41-M-54/M456-REPRODUCIBILITY.md` y actualización de `docs/archive/missions/M-41-M-54/M45-BASELINE.md`.

## 9. Estado de CI

Workflow auditado y mejorado localmente (Fase E): job `test` determinista obligatorio
(timeout/concurrencia, sin duplicar demo/matrix) + job `autonomous` solo manual con
secreto `QAA_LLM_API_KEY` e instalación de `opencode-ai` (paquete verificado: 1.19.6).
YAML parseado OK. **Remoto: NOT VERIFIED** (sin push no hay run). Estrategia en
`docs/archive/missions/M-41-M-54/M456-CI-STRATEGY.md`.

## 10. Validaciones ejecutadas

Typecheck, builds (runner/pipeline/API/Dashboard), spec M-45 (6/6), dirigidas de módulos
tocados en M-45 (112/112 en su fase), reproducibilidad en copia limpia, escaneos de
secretos, parseo YAML del workflow, sonda LLM única (11.1s) antes de las suites.

## 11. Resultados seriales y paralelos

- **Serial: 620/620 PASS** (11.9m), sin did-not-run.
- **Paralela: 620/620 PASS** (5.1m), sin did-not-run.
Consecutivas y limpias tras la recuperación de latencia del proveedor; sin tocar
workers/timeouts/expectativas.

## 12. Estado de los tres modos

Manual, visual y autónomo **demostrados** dentro de ambas suites (autónomos LLM
incluidos: `m41.2`, control-center manual, `m42.4` UI autónomo — todos PASS en esta
corrida, sin mocks).

## 13. Incidencias

Ningún FAIL en las corridas finales de M-45.6. Clasificación de lo observado en el camino:
`TEST_INFRASTRUCTURE` (solo en tests M-45 de desarrollo: mapeo de handler `assigned_to`
y selectores UI — corregidos en tests/código menor: mapeo de campos en handler,
`defaultStatus: 201`, tipado de test OpenAPI). Sin `PRODUCT_BUG` en regresión.

## 14. Riesgos pendientes

Sin baseline versionada ni CI remoto (P0, requiere autorización); sandbox de SO ausente;
KMS/IdP/conectores externos sin verificar; proveedor LLM free-tier como dependencia
variable (latencia/cuota); multiinstancia no soportada.

## 15. Acciones que requieren autorización

1. `git add` + commit baseline (revisar `--cached --stat` y el checklist de COMMIT-PLAN).
2. Push a `origin/main` (o rama acordada) → corrida real de CI (jobs `test` y, con
   secreto provisionado, `autonomous` por dispatch).
3. Decisión sobre `_full_suite_serial.json` (incluir como evidencia o ignorar).
4. Recién entonces: tag/release si el dueño lo decide (fuera de M-45.6).

## 16. Archivos creados o modificados

Creados: `docs/archive/missions/M-41-M-54/M456-GIT-INVENTORY.md`, `docs/archive/missions/M-41-M-54/M456-SECURITY-INVENTORY.md`,
`docs/archive/missions/M-41-M-54/M456-COMMIT-PLAN.md`, `docs/archive/missions/M-41-M-54/M456-REPRODUCIBILITY.md`, `docs/archive/missions/M-41-M-54/M456-CI-STRATEGY.md`,
este informe. Modificados: `.gitignore` (+`automation/generated/`; `.projects/` ya en M-45),
`.github/workflows/ci.yml` (timeout/concurrencia, partición LLM, job autonomous),
`docs/archive/missions/M-41-M-54/M45-BASELINE.md`, `docs/ROADMAP-MAESTRO.md`, `docs/ESTADO-REAL-PROYECTO.md`.
Sin cambios de código funcional en M-45.6 (solo `.gitignore` y workflow).

## 17. Recomendación para M-45.7

Ejecutar la Fase G/H apenas se autorice: commit baseline → push → CI real (jobs test y
autonomous con secreto) → registrar run ID/URL/artefactos → declarar el estado que
corresponda (`READY REMOTE` solo con esa evidencia). En paralelo de planificación:
sandbox de runtime (Docker/VM) y externos mínimos (KMS, IdP, conectores, TLS real)
pertenecen a M-45.7. **M-46 no iniciado.**
