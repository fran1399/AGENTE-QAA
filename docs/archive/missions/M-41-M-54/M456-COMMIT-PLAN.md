# M-45.6 — Plan de versionado por hitos (Fase C — NO ejecutado)

**Estado: SOLO PLAN.** Este documento no autoriza ni ejecuta `git add/commit/push`.
La ejecucion requiere autorizacion explicita separada (Fase G/H de M-45.6).

## Diagnostico de reconstruccion

El working tree mezcla trabajo M-04→M-45 en los mismos archivos
(`api-services.ts` crecio de M-31 a M-45; `test-management.ts` nacio en M-42.3 y
crecio en M-44; `agent-runtime.ts` cambio en M-41/M-43/M-45...). Reconstruir la
historia hito a hito separando por rutas produciria commits intermedios que
**no compilan** (dependencias cruzadas entre grupos). Inventar esa historia seria
falsear la trazabilidad.

## Estrategia recomendada (alternativa segura)

**Un commit baseline unico** que incorpore el estado actual completo y verificado,
seguido de commits pequeños por correccion posterior. Es la unica secuencia que
preserva integramente el estado actual sin inventar cambios.

### Commit 1 (propuesto): `baseline: QANTERA consolidado M-01 a M-45 (READY LOCAL)`

- **Incluye:** los 555 archivos de la copia limpia verificada en M-45.6
  (168 trackeados en su estado actual + 387 untracked no ignorados):
  codigo (`automation/`, `.opencode/`), tests (`automation/tests/`, `tests/`),
  QA Core Python (`qa/`), fixtures/manifests, configuracion de ejemplo,
  `docs/`, informes finales historicos, CI (`.github/workflows/ci.yml`),
  `package.json`/`package-lock.json`, `.gitignore` actualizado.
- **Excluye (ignorado):** `node_modules/`, `.dist/`, `.artifacts/`, `.runs/`,
  `.pipeline/`, `.api/`, `.security/`, `.observability/`, `.projects/`,
  `automation/generated/`, `.env*`, logs del SO.
- **Decision humana previa:** `_full_suite_serial.json` (artefacto de corrida en raiz):
  incluir como evidencia historica o ignorar — no incluido por defecto en la copia limpia
  de verificacion? (si estaba: es untracked no ignorado → entra; decidir al stage).
- **Dependencias:** ninguna interna pendiente (arbol completo autocontenido: la copia
  limpia instalo con `npm ci` y paso typecheck/builds/tests sin archivos locales extra).
- **Validaciones asociadas:** las de M-45.6 Fase F (typecheck, builds, suites limpias
  620/620 serial y paralela antes de commitear; repetir typecheck tras el stage).
- **Riesgo:** bajo (preserva todo; el unico riesgo es de contenido revisado en Fase B:
  0 secretos reales detectados).

### Commits siguientes (solo tras CI remoto verde)

2. `ci: ajustar workflow segun primera corrida remota` (solo si la corrida real exige cambios).
3. `docs: registrar run CI remoto (run id/URL) en baseline/estado`.
4. Hitos futuros M-46+ en commits atomicos por modulo (ya con CI como gate).

## Secuencia alternativa por grupos (documentada, NO recomendada como ejecucion)

Si se exigiera historia por areas, el orden por dependencias seria:
1. Núcleo/QA Core (M-01) → 2. Runner M-03/M-27 → 3. Agentes/Skills (M-11/M-36) →
4. Orquestacion M-26/M-41 → 5. API M-31 → 6. Dashboard M-32/M-33 → 7. Seguridad M-34/M-39 →
8. Integraciones M-38 → 9. Observabilidad/calidad M-29/M-35/M-37 → 10. Producto M-42/M-44 →
11. Documentacion/CI M-40/M-43/M-45.
**Riesgo:** cada commit intermedio probablemente no compila (imports cruzados);
validar cada paso exigiria stubs historicos = falsificar el pasado. Por eso se
recomienda el commit baseline unico.

## Antes de publicar (checklist de autorizacion)

- [ ] Revision humana del escaneo de fixtures (tokens falsos de tests explicitos).
- [ ] Decision sobre `_full_suite_serial.json`.
- [ ] Confirmar rama destino (`main`) y remoto (`origin` github.com/fran1399/AGENTE-QAA).
- [ ] Re-correr typecheck + builds sobre el arbol staged (`git add` + `git diff --cached --stat` revisado).
- [ ] Backup externo del arbol completo (`backup-restore.mjs`) antes del primer push.
