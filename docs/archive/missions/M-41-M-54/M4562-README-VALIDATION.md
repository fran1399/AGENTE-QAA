# M-45.6.2 — Validación del README (checklist §6)

**Fecha:** 2026-12-15 · **Método:** script de chequeo sobre el README final + contraste con el repo.

| Chequeo | Resultado |
|---|---|
| Enlaces relativos (extracto `](…)`) | **32 relativos, 0 rotos** (todos los paths existen: `docs/…`, `LICENSE`, `CONTRIBUTING.md`, `ESTADO-REAL-PROYECTO.md`, `ROADMAP-MAESTRO.md`, `docs/assets/banner.svg`) |
| Anchors internos | **23 hash-links, 0 sin destino** (18 `<a name>` explícitos cubren la navegación) |
| Comandos `npm run …` mencionados | **18 comandos, 0 inventados** — todos existen en `package.json` (api:serve, build:*, dashboard:serve, suite*, test:*, pipeline:*, health:check, verify:env, audit:repo, demo, typecheck) |
| Agentes contabilizados | **16** archivos en `.opencode/agents/` = tabla del README (1 coordinador + 15 especialistas, con descripciones del frontmatter real) |
| Skills contabilizadas | **17** directorios en `.opencode/skills/` = tabla del README (descripciones del frontmatter real) |
| Cifras de módulos/tests | 620/620 serial y paralela (M-45), CI runs 49468288889/49469599676 SUCCESS — citados desde evidencia, no de memoria |
| Badges | 1 solo: badge real del workflow `ci.yml` de este repo (existen corridas verdes enlazadas). Sin métricas inventadas |
| Secretos | Escaneo por patrones de alto riesgo (claves privadas, AKIA, ghp_/sk-): **0 hits**. Sin credenciales ni valores en el documento |
| Contradicciones con docs | Estado alineado con `M4561-FINAL-REPORT` (READY REMOTE, autonomous NOT VERIFIED), `M45-FINAL-REPORT` (sandbox parcial) y `M456-CI-STRATEGY` (job test obligatorio / autonomous manual) |
| Markdown | Tablas consistentes, diagrama Mermaid syntax-gallery simple (flowchart con nodos entrecomillados), encabezados con anclas explícitas para móvil/desktop |
| Afirmaciones no demostradas | Ninguna: externos figuran como pendientes/NOT VERIFIED; “production-ready” negado explícitamente |

## Notas de verificación manual

- Los comandos de instalación (`npm ci`, `playwright install`, `build:*`, `api:serve`,
  `dashboard:serve`, `--hash-token`) son los documentados en `M45-BASELINE` y verificados
  en la copia limpia de M-45.6 (README no se ejecutó como código, pero cada comando citado
  existe literal en `package.json` o en los scripts referenciados).
- El ejemplo de hash en `api.config.example.json` citado en Instalación es placeholder
  (`000…0`), verificado en el archivo.
- `docs/assets/banner.svg` existe (incluido en los 32 enlaces relativos validados).
