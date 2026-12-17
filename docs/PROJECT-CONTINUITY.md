# PROJECT CONTINUITY — QANTERA

**Documento maestro de continuidad** · Actualizado: 2026-12-16 (M-45.8.5)
Este documento permite retomar el proyecto sin la conversación histórica. El detalle
completo vive en los documentos referenciados; nada histórico fue borrado.

## A. Identidad del proyecto

- **Nombre:** QANTERA (identificador técnico `AGENTE-QAA`; repo `fran1399/AGENTE-QAA`).
- **Objetivo:** plataforma de AI Quality Engineering que coordina agentes especializados
  con automatización real, evidencia verificable, análisis de fallos y supervisión, para
  gestionar calidad de software desde la asistencia manual hasta operaciones autónomas.
- **Arquitectura esencial:** QA Core Python (contratos/preflight) · agentes y Skills
  OpenCode · AgentRuntime real (M-41) · orquestador M-26 · runner M-27 + pipeline M-30 ·
  API M-31 · Dashboard/Workspace M-32/M-33 · persistencia JSON por proyecto (M-10) ·
  seguridad M-34/M-39/M-43 · observabilidad M-29/M-35 · integraciones M-38.
- **Principios fundamentales:** NO EVIDENCE = NO CONFIRMED RESULT · FAIL ≠ APP_BUG ·
  expected/observed/evidence/conclusion/confidence · diferenciar solicitado → ejecutado →
  exitoso → resultado → validado · nunca ocultar BLOCKED/NOT VERIFIED · núcleo separado
  de adaptadores.

## B. Estado actual (M-01 → M-45.8.4)

| Bloque | Estado |
|---|---|
| M-01 → M-42.4 | Consolidados: suite completa verde en las fases de cierre documentadas por módulo |
| M-43 | READY LOCAL + EXTERNAL VALIDATION PENDING (KMS/IdP/conectores/CA/TLS reales) |
| M-44 / M-44.1 | Implementado; recuperación de proveedor: autonomos aislados PASS, serial 614/614 |
| M-45 / M-45.6 / M-45.6.1 | Consolidación local + publicación baseline y **CI remoto determinista verde** sobre `df6b65a` |
| M-45.6.2 | README público actualizado y publicado (`b48e544`, CI verde) |
| M-45.7.1 → M-45.7.5 | Sandbox fail-closed, envelope/KMS-facade, OIDC/MFA-política, conectores con auth real de probes + SigV4, TLS fail-closed. Todos con regresión completa verde al cierre |
| M-45.7.6 / M-45.8.1 | Auditorías: todos los controles locales PASS; externos `NOT VERIFIED` |
| M-45.8.2 | Plan maestro: brechas G-01…G-15, dependencias E-01…E-09 |
| M-45.8.3 | F-01 SigV4 resuelto; README/conteos; serial **651/651 PASS** |
| M-45.8.4 | Decisión final: **READY LOCAL + EXTERNAL VALIDATION PENDING** (no RC ni PROD READY) |
| M-45.9 | **READY LOCAL + CI REMOTE PASS + EXTERNAL VALIDATION PENDING**: baseline M-45.7.1→M-45.8.5 publicada en `origin/main` (`36b1365`) con CI determinista verde (run `49988558125`); job autónomo `NOT VERIFIED`; externos `NOT VERIFIED` |

- **Evidencias:** informes por módulo en `docs/` (`M*-FINAL-REPORT.md`) y suites en `automation/tests/`.
- **Limitaciones:** sin sandbox de SO efectivo en local, KMS/IdP/conectores/CA reales y CI autónomo remoto sin verificar; proveedor LLM free-tier con cuota/latencia variable.
- **Pendientes inmediatos:** verificaciones externas (Docker daemon, KMS/HSM, IdP, conectores, CA/proxy) y secreto `QAA_LLM_API_KEY` para el job autónomo remoto; el trabajo M-45.7.x→M-45.8.5 ya fue publicado en M-45.9 (`36b1365`, CI run `49988558125`).

## C. Arquitectura vigente (resumen; detalle en `docs/M4581-ARCHITECTURE-REVIEW.md`)

- **Runtime:** único camino de ejecución de agentes (`automation/agents/agent-runtime.ts`)
  con `SandboxProvider` (local explícito | docker fail-closed), scrub de entorno y TMP por tarea.
- **Runner:** `automation/runner/runner.ts` (Playwright CLI, manifiestos, reportes JSON/HTML/JUnit).
- **Orquestador:** M-26 (`automation/orchestration/`) con `qa-lead` coordinando.
- **API:** M-31 (`automation/api/`), única puerta; ~219 rutas; RBAC + políticas M-34 + auditoría.
- **Dashboard:** `automation/dashboard/` SPA sin framework (29 vistas) consumiendo solo la API.
- **Persistencia:** stores JSON por proyecto bajo `data_root` (`automation/.api/projects/...`);
  escritura atómica; una instancia por root.
- **Integraciones:** `IntegrationManager` (descriptores) + probes de `EnterpriseIntegrationService`
  con vault envelope; clases adaptadoras planas como librería.
- **Agentes/Skills:** 16 agentes y 17 skills en `.opencode/` (fuente real del inventario).
- **Seguridad:** M-34 RBAC/sesiones, M-39/M-43 claves y OIDC, M-45.7.x sandbox/envelope/identity/connectors/transport.

## D. Decisiones inmutables

1. `qa-lead` es el coordinador principal; los especialistas no se autoasignan capacidades.
2. No duplicar infraestructura existente (otro runner, runtime, orquestador, API, persistencia, registros, permisos o evidencias).
3. NO EVIDENCE = NO CONFIRMED RESULT.
4. FAIL ≠ APP_BUG (clasificación obligatoria antes de confirmar defectos).
5. Separación entre QA Core (decide/valida) y adaptadores (ejecutan).
6. No declarar capacidades externas sin evidencia real: un arnés local no es un servicio real.

## E. Restricciones operativas

- No publicar (commit/push/tags/releases) sin autorización explícita de la tarea.
- No force push ni reescritura de historial.
- No almacenar secretos en el repositorio ni en documentos (referenciar variables por nombre).
- No eliminar módulos del roadmap ni documentación histórica.
- No falsear pruebas: sin reducir workers, cambiar expectativas o deshabilitar tests para obtener verde.
- No usar mocks como evidencia de integración real.

## F. Próximas misiones y condiciones de inicio

| Misión | Objetivo | Condiciones de inicio |
|---|---|---|
| **M-45.9** | Publicar el árbol actual (M-45.7.x→M-45.8.5) y obtener CI verde sobre él | **COMPLETADA** (2026-12-17): publicado `36b1365` + CI verde `49988558125`; externos y job autónomo `NOT VERIFIED`. Ver `docs/M459-FINAL-REPORT.md` |
| **M-46** | Enterprise Release & Deployment | M-45.9 publicado; certificado CA + proxy + infraestructura de despliegue (E-05/E-06); opcional secreto CI para job autónomo (E-07) |
| **M-47** | Multi-Tenant & Team Management | Baseline publicada; multi-tenant sobre M-34/M-42 |
| **M-48** | Integrations & Ecosystem | Cuentas reales de conectores (E-04); base de M-45.13 |
| **M-49** | Advanced QA Intelligence | Sin bloqueo externo; sobre Studio M-44 |
| **M-50** | Commercial Product Experience | Sin bloqueo externo; sobre Dashboard/Insights |
| **M-51** | Final Product Validation | Requiere el cierre externo de las anteriores |

Detalle de secuencia y dependencias: `docs/M4582-RELEASE-PLAN.md` y `docs/M4582-EXTERNAL-DEPENDENCIES.md`.
