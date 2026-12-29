# AGENT QUICK CONTEXT (resumen operativo, ~1 página)

**Producto:** QANTERA (`AGENTE-QAA`) — plataforma AI Quality Engineering multiagente en OpenCode.
**Estado real:** QANTERA **v1.0.0** — M-01 a M-59 consolidadas en el árbol de trabajo; **APTO para release local/controlado** (commit/tag pendiente de autorización) y **NO APTO para producción plena** (externos `BLOCKED`/`NOT VERIFIED`). Cierre funcional M-58 con misión real **COMPLETED 8/8**, suite **775/775 PASS (9.0m)** y revisión independiente `ACCEPT_WITH_CONDITIONS`; validaciones M-59 en `docs/development/M59-FINAL-REPORT.md`; versión `1.0.0` y notas en `RELEASE_NOTES.md`.

## Arquitectura esencial
QA Core Python (`qa/`: contratos+preflight) · agentes/Skills `.opencode/` (16+17) · AgentRuntime `automation/agents/` · orquestador M-26 `automation/orchestration/` · runner M-27 `automation/runner/` · pipeline M-30 `automation/pipeline/` · API M-31 `automation/api/` · Dashboard M-32 `automation/dashboard/` · stores JSON por proyecto (M-10) · seguridad M-34 `automation/security/`.

## Restricciones de trabajo
1. Sin commits/push/tags/releases salvo autorización explícita de la tarea.
2. Nunca `git reset --hard`, `git clean` ni checkout destructivo: hay trabajo sin versionar en el working tree.
3. No duplicar motores (runner/runtime/orquestador/API/persistencia/registros/permisos/evidencias).
4. No tocar workers/timeouts/expectativas para obtener verde; clasificar fallos (PRODUCT_BUG/TEST_BUG/TEST_INFRASTRUCTURE/ENVIRONMENT_BLOCKED).
5. No secretos en documentos ni repo; referenciar variables por nombre.
6. SERVICIOS EXTERNOS: nunca declarar PASS sin infraestructura real (Docker/KMS/IdP/conectores/CA/CI remoto).

## Convenciones
- Comandos: `npm run typecheck`, `build:{runner,pipeline,api,dashboard}`, `npm test`, `api:serve`, `dashboard:serve`, `health:check`, `verify:env`, `audit:repo`, `test:integration` (todos en `package.json`; no existe script `lint`).
- Verificación: `NO EVIDENCE = NO CONFIRMED RESULT`; `FAIL ≠ APP_BUG`.
- Idioma de trabajo con el usuario: español; documentación del repo en español.

## Fuentes de verdad (leer solo lo necesario)
| Necesito… | Leer |
|---|---|
| Estado actual | `ESTADO-REAL-PROYECTO.md` (autoridad) |
| Roadmap / próximos pasos | `ROADMAP-MAESTRO.md` |
| Continuidad completa | `docs/development/PROJECT-CONTINUITY.md` |
| Brechas y plan | `docs/archive/missions/M-41-M-54/M4582-GAP-ANALYSIS.md`, `docs/archive/missions/M-41-M-54/M4582-RELEASE-PLAN.md` |
| Controles de seguridad | `docs/archive/missions/M-41-M-54/M4576-SECURITY-TRACEABILITY.md` |
| Agentes / Skills reales | `.opencode/agents/`, `.opencode/skills/`, `docs/reference/AGENT-CATALOG.md`, `docs/reference/SKILL-CATALOG.md` |
| Arquitectura | `docs/archive/missions/M-41-M-54/M4581-ARCHITECTURE-REVIEW.md`, `docs/architecture/AUTOMATION-ARCHITECTURE.md` |
| Dependencias externas | `docs/archive/missions/M-41-M-54/M4582-EXTERNAL-DEPENDENCIES.md` |
| Resumen público | `README.md` |

## Estado de misiones y próximo paso
- **M-49 → M-54:** inteligencia QA de 14 etapas, producto comercial (onboarding/planes/facturación sandbox), validación y auditoría final, cierre visual, publicación bloqueada por permiso del entorno y reestructuración documental. Ver `docs/archive/missions/index.md`.
- **M-55 → M-57:** reestructuración documental, rediseño UX simple/avanzado, centro operativo y pulido final (suite 767/767 en M-57). Ver `docs/development/M55-*.md` .. `M57-FINAL-POLISH.md`.
- **M-58 (2026-12-27):** cierre funcional real — Asistente IA persistente, organizaciones/equipos/invitaciones con RBAC y multi-tenant, comercial, integraciones cableadas, runtime OpenCode y coordinación multiagente; misión real `MIS-1798423134027-abe525` **COMPLETED 8/8**, suite **775/775 PASS**, revisión independiente `ACCEPT_WITH_CONDITIONS`. Ver `docs/development/M58-FUNCTIONAL-CLOSURE.md`.
- **M-59 (2026-12-29):** cierre de release **v1.0.0** — versión coherente, `VERSION`, `RELEASE_NOTES.md`, `.env.example`, README/estado/roadmap/índice actualizados, limpieza conservadora de encoding y validaciones de cierre. Ver `docs/development/M59-FINAL-REPORT.md`.
- **Próximo paso:** autorización del usuario para commit/tag de release v1.0.0 y ejecución de CI remoto sobre ese commit; luego desbloqueos productivos (credenciales/probes de las 10 integraciones, correo de invitaciones, `QAA_INTEGRATION_MASTER_KEY`/TLS, tokens productivos, KMS/IdP, sandbox Docker, carga/pentest). Todo lo externo sigue `BLOCKED`/`NOT VERIFIED`.

## Dependencias obligatorias de cualquier misión
Leer su especificación completa · verificar `git status`/HEAD · no asumir que lo documentado coincide con el código · confirmar dependencias de misiones previas · registrar evidencias en `docs/`.
