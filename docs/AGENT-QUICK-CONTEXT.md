# AGENT QUICK CONTEXT (resumen operativo, ~1 página)

**Producto:** QANTERA (`AGENTE-QAA`) — plataforma AI Quality Engineering multiagente en OpenCode.
**Estado real:** M-01→M-45.8.5 consolidados y publicados en `origin/main` (`36b1365`, M-45.9); decisión vigente **READY LOCAL + CI REMOTE PASS + EXTERNAL VALIDATION PENDING** (no RC, no production-ready). Serial **651/651 PASS** (M-45.9, nuevo; histórico M-45.8.3 651/651); paralela M-45.9 651/651 PASS en segundo intento (primer intento con 1 flake `TEST_INFRASTRUCTURE` Firefox).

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
- Comandos: `npm run typecheck`, `build:{runner,pipeline,api,dashboard}`, `npm test`, `api:serve`, `dashboard:serve`, `health:check` (todos en `package.json`).
- Verificación: `NO EVIDENCE = NO CONFIRMED RESULT`; `FAIL ≠ APP_BUG`.
- Idioma de trabajo con el usuario: español; documentación del repo en español.

## Fuentes de verdad (leer solo lo necesario)
| Necesito… | Leer |
|---|---|
| Estado actual | `ESTADO-REAL-PROYECTO.md` (autoridad) |
| Roadmap / próximos pasos | `ROADMAP-MAESTRO.md` |
| Continuidad completa | `docs/PROJECT-CONTINUITY.md` |
| Brechas y plan | `docs/M4582-GAP-ANALYSIS.md`, `docs/M4582-RELEASE-PLAN.md` |
| Controles de seguridad | `docs/M4576-SECURITY-TRACEABILITY.md` |
| Agentes / Skills reales | `.opencode/agents/`, `.opencode/skills/`, `docs/AGENT-CATALOG.md`, `docs/SKILL-CATALOG.md` |
| Arquitectura | `docs/M4581-ARCHITECTURE-REVIEW.md`, `docs/AUTOMATION-ARCHITECTURE.md` |
| Dependencias externas | `docs/M4582-EXTERNAL-DEPENDENCIES.md` |
| Resumen público | `README.md` |

## Misión siguiente
**M-45.9 completada** (2026-12-17): baseline publicada en `origin/main` (`36b1365`) y CI determinista verde (run `49988558125`); job autónomo `NOT VERIFIED` (sin `QAA_LLM_API_KEY`). Próximo paso: validaciones externas E-01..E-07 y reevaluar; M-46 solo con autorización explícita y externos validados; M-47…M-51 según `ROADMAP-MAESTRO.md` y `docs/M459-FINAL-REPORT.md`.

## Dependencias obligatorias de cualquier misión
Leer su especificación completa · verificar `git status`/HEAD · no asumir que lo documentado coincide con el código · confirmar dependencias de misiones previas · registrar evidencias en `docs/`.
