# M-45.8.1 — Revisión operativa

**Fecha:** 2026-12-16 · Solo lectura.

## Instalación y reproducibilidad

- **PASS (local):** copia limpia de 555 archivos instaló con `npm ci`, compiló (4 builds) y
  pasó el spec de consolidación (M-45.6) y luego las suites completas en el árbol real.
- **FAIL para candidato:** el trabajo M-45.7.1→M-45.7.6 (10 modificados + 28 untracked) **no
  está versionado**; el HEAD remoto (`df6b65a`) no contiene esos controles. Una instalación
  desde GitHub hoy no reproduce el producto auditado.

## Configuración y entorno

- Variables documentadas sin valores (`docs/archive/missions/M-41-M-54/M45-BASELINE.md` actualizada en M-45.6): master
  key, pipeline, OpenCode binario, CI. Configs de ejemplo con placeholders; producción
  fail-closed por perfil (M-45.7.5) verificada en local.
- Migraciones: ninguna (JSON con normalización al leer; compatibilidad v1→v2 en vault verificada).

## Backups, recuperación, logs, health, shutdown

- Backup/restore con manifiesto SHA-256 verificado (M-43), incluido backup pre-publicación (M-45.6.1).
- Health: `GET /api/v1/health` + probes de observabilidad; shutdown idempotente probado (m4575.4).
- Logs: auditoría JSON por request + eventos M-29; sin secretos en respuestas (asertado en suites).

## CI/CD y workflows (job `test` vs `autonomous`)

- Job **`test` (obligatorio, determinista): PASS remoto** sobre `df6b65a` y antecesores
  (runs 49468288889, 49469599676, 49470957976, 49472098627 — todas SUCCESS, con artefactos).
- Job **`autonomous` (manual): NOT VERIFIED** — solo corre por `workflow_dispatch` y exige
  el secreto `QAA_LLM_API_KEY` (ausente en el repo, verificado con `gh secret list` vacío en M-45.6.1);
  omitido en pushes por diseño. Nunca se declaró verde.
- El workflow actual ya no duplica demos/matriz (cubiertas por la suite) desde M-45.6.

## Documentación y consistencia

- README público **actualizado y publicado** (M-45.6.2) y consistente en lo sustancial;
  única desactualización menor: el header cita 620/620 (estado ya 649/649 tras M-45.7.x).
- `ESTADO-REAL-PROYECTO.md` y `ROADMAP-MAESTRO.md` al día hasta M-45.7.6 (+ nota WAITING de M-45.8.2).
- Informes por módulo completos en `docs/`; excepciones históricas menores (raíz vs `docs/`) sin impacto funcional.

## Dependencias y artefactos

- `npm audit`: **0 vulnerabilidades** (2026-12-10) y gate `high` en CI.
- Artefactos ignorados correctamente (`.dist/.artifacts/.runs/.api/.projects/generated`):
  verificados fuera de la copia limpia y del commit baseline.

## Conclusión operativa

La operación local es reproducible y recuperable; lo que falta para candidato es
**publicar este árbol y verificarlo en CI**, más la infraestructura externa real
(sección siguiente del informe principal).
