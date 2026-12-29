# PROJECT CONTINUITY — QANTERA

**Documento maestro de continuidad** · Actualizado: 2026-12-29 (M-59 — release v1.0.0)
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
| M-46 | **READY LOCAL + EXTERNAL VALIDATION PENDING**: Enterprise Release & Deployment ejecutada (2026-12-17) — arquitectura de despliegue con 4 perfiles (development/testing/staging/production) y fail-closed, endpoint de readiness `GET /api/v1/ready`, Docker endurecido (receta estática, sin daemon real), backup/restore probado sobre datos de prueba, CI/CD documentado, 6 documentos de operaciones creados (`docs/M46-*.md`). Cambios en working tree, sin commits/push/tags/releases. Externos E-01..E-07 siguen `NOT VERIFIED`; no se declara Production Ready. |
| M-47 | **READY LOCAL + ISOLATION VERIFIED** (localmente): Multi-Tenant & Team Management ejecutado (2026-12-17) — modelo de organizaciones, equipos, membresías e invitaciones; aislamiento de datos en backend (requireProjectAccess, TenantContext derivado en servidor); 8 rutas de API; UI de administración (`#/organizations`); 12 pruebas de aislamiento (backend + API) PASS, incluyendo acceso cruzado 403. Cambios en working tree, sin commits/push/tags/releases. Externos E-01..E-07 siguen `NOT VERIFIED`. |
| M-48 | **READY LOCAL + INTEGRATIONS VERIFIED** (localmente): Integrations & Ecosystem ejecutado (2026-12-17) — contrato unificado de integraciones, registro unificado (M-25 + M-38), ciclo de vida del adaptador, operaciones funcionales por dominio, autenticación segura por proveedor, secretos en vault, SSRF guard, aislamiento por tenant, UI de administración (`#/organizations`), 14 pruebas de contratos/aislamiento/ejecución PASS. Cambios en working tree, sin commits/push/tags/releases. Externos E-01..E-07 siguen `NOT VERIFIED`. |
| M-49 → M-54 | Motor de inteligencia QA, producto comercial, validación/auditoría final, identidad visual y reestructuración documental; M-54 bloqueada por permiso de commit; ver `docs/archive/missions/index.md` y `docs/development/M55-REORGANIZATION-REPORT.md`. |
| M-55 → M-57 | Reestructuración documental, rediseño UX simple/avanzado, centro operativo, Asistente IA visual y pulido final; suite 767/767 en M-57. Ver `docs/development/M55-*.md`, `M56-UX-REDESIGN.md`, `M57-FINAL-POLISH.md`. |
| M-58 | **Cierre funcional real**: Asistente IA persistente por proyecto/organización/usuario, organizaciones/equipos/invitaciones con RBAC y multi-tenant, comercial, integraciones cableadas, runtime OpenCode y coordinación multiagente. Misión real `MIS-1798423134027-abe525` **COMPLETED 8/8**; suite **775/775 PASS (9.0m)**; revisión independiente `ACCEPT_WITH_CONDITIONS`. Sin commit/push. Ver `docs/development/M58-FUNCTIONAL-CLOSURE.md`. |
| M-59 | **Cierre de release v1.0.0**: versión coherente (`package.json`, `package-lock.json`, `VERSION`, `CHANGELOG.md`, `RELEASE_NOTES.md`), `.env.example`, README/estado/roadmap/índice actualizados, limpieza conservadora de encoding y validaciones de cierre. Listo para commit/tag de release local/controlado; sin commit/tag/push por restricción. Ver `docs/development/M59-FINAL-REPORT.md`. |

- **Evidencias:** informes por módulo en `docs/archive/` y `docs/development/`; evidencia durable en `qa/evidence/` (incluida `qa/evidence/m58-e2e/`); suites en `automation/tests/`.
- **Limitaciones:** integraciones externas 0/10 operativas (`NOT_VERIFIED`/`NOT_TESTED`), correo de invitaciones `NOT_CONFIGURED`, sin KMS/IdP/TLS productivos, sandbox Docker sin daemon real, proveedor LLM free-tier con cuota/latencia variable, sin lint configurado, persistencia JSON de una instancia por root.
- **Pendientes inmediatos:** commit/tag de release autorizado y CI remoto en verde sobre ese commit; luego desbloqueos productivos (credenciales/probes de integraciones, correo, master key/TLS, tokens productivos, KMS/IdP, sandbox Docker, carga/pentest).

## C. Arquitectura vigente (resumen; detalle en `docs/archive/missions/M-41-M-54/M4581-ARCHITECTURE-REVIEW.md`)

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
| **M-45.9** | Publicar el árbol actual (M-45.7.x→M-45.8.5) y obtener CI verde sobre él | **COMPLETADA** (2026-12-17): publicado `36b1365` + CI verde `49988558125`; externos y job autónomo `NOT VERIFIED`. Ver `docs/archive/missions/M-41-M-54/M459-FINAL-REPORT.md` |
| **M-46** | Enterprise Release & Deployment | M-45.9 publicado; certificado CA + proxy + infraestructura de despliegue (E-05/E-06); opcional secreto CI para job autónomo (E-07) | **EJECUTADA** (2026-12-17) |
| **M-47** | Multi-Tenant & Team Management | Baseline publicada; multi-tenant sobre M-34/M-42 | **EJECUTADA** (2026-12-17) |
| **M-48** | Integrations & Ecosystem | Cuentas reales de conectores (E-04); base de M-45.13 | **EJECUTADA** (2026-12-17) |
| **M-49** | Advanced QA Intelligence | Sin bloqueo externo; sobre Studio M-44 | **EJECUTADA** (2026-12-19): contratos y motor de flujo de 14 etapas creados; typecheck limpio. 33 pruebas dirigidas PASS. Ver `docs/archive/missions/M-41-M-54/M51-*.md` |
| **M-50** | Commercial Product Experience | Sin bloqueo externo; sobre Dashboard/Insights | **EJECUTADA** (2026-12-19): onboarding 10 pasos, 5 planes, entitlements backend, facturación sandbox, rutas API comerciales, 18 pruebas PASS. Estado: `READY LOCAL`. |
| **M-51** | Final Product Validation | Requiere el cierre externo de las anteriores | **EJECUTADA** (2026-12-19): auditoría integral completa, arquitectura consolidada, seguridad evaluada, multi-tenancy verificado, integraciones auditadas, regresión 700/700 PASS, 7 documentos M-51 creados. Decisión: `PRODUCT COMPLETE — EXTERNAL VALIDATION PENDING`. |
| **M-52** | Final Audit | Cierre de M-51 | **EJECUTADA** (2026-12-19): auditoría de integridad, reconciliación de inventario, verificación de seguridad y deudas restantes; 6 documentos; suite 733/733 PASS. |
| **M-53** | Cierre técnico y visual | Sobre el working tree de M-52 | **EJECUTADA**: README QANTERA, SVG con identidad grafito/amarillo, corrección de carrera de traces (`workers: 2`). |
| **M-54** | Publicación definitiva | Requiere autorización explícita | **BLOQUEADA** (2026-12-21): el entorno denegó `git commit` (`external_directory`); cambios en staging, sin commit ni push. |
| **M-55** | Reestructuración integral, limpieza y optimización | Sobre el árbol de M-54 | **EJECUTADA** (2026-12-21): 226 archivos movidos con `git mv` a `docs/archive/missions/` y carpetas temáticas; referencias actualizadas; 0 enlaces relativos rotos (269 Markdown); typecheck/builds/health OK; suite 733/733 PASS. Sin commit ni push. |
| **M-56 / M-57** | Rediseño UX simple/avanzado y pulido final | Sobre M-55 | **EJECUTADAS** (2026-12-27): modo simple de 8 secciones, Asistente visual, Nuevo trabajo, Mis trabajos/Resultados/Evidencias, centro operativo; suite 767/767 en M-57. Sin commit ni push. |
| **M-58** | Cierre funcional e integración real | Sobre M-57 | **EJECUTADA** (2026-12-27): Asistente persistente, organizaciones/invitaciones reales, runtime y coordinación multiagente; misión real COMPLETED 8/8, suite 775/775 PASS, `ACCEPT_WITH_CONDITIONS`. Sin commit ni push. |
| **M-59** | Cierre definitivo y preparación de release v1.0.0 | Sobre M-58 | **EJECUTADA** (2026-12-29): versión 1.0.0, `VERSION`, `RELEASE_NOTES.md`, `.env.example`, documentación coherente, limpieza conservadora y validaciones de cierre. Listo para commit/tag autorizado; sin commit/tag/push. |

Detalle de secuencia y dependencias: `docs/archive/missions/M-41-M-54/M4582-RELEASE-PLAN.md` y `docs/archive/missions/M-41-M-54/M4582-EXTERNAL-DEPENDENCIES.md`.
Estado vigente consolidado: `ESTADO-REAL-PROYECTO.md`, `ROADMAP-MAESTRO.md`, `RELEASE_NOTES.md` y `docs/development/M59-FINAL-REPORT.md`.
