# ROADMAP MAESTRO Ã¢â‚¬â€ AGENTE-QAA

> **Fecha:** 2026-12-03 (actualizaciÃƒÂ³n M-26 orquestador autÃƒÂ³nomo)  
> **Alcance:** M-01 a M-39. Este documento refleja el estado real del repositorio y la planificaciÃƒÂ³n consolidada.  
> **Fuentes:** `ESTADO-REAL-PROYECTO.md`, `ARQUITECTURA-AGENTES-SKILLS.md`, cÃƒÂ³digo en `automation/`, `qa/`, `.opencode/`, docs, y validaciones locales actuales.  
> **Regla:** no se marca CI remoto como verificado sin evidencia de ejecuciÃƒÂ³n remota. No se inventan integraciones operativas.

## 1. VisiÃƒÂ³n y principios

AGENTE-QAA evoluciona como motor QA multiagente, persistente, evaluable y trazable. El roadmap debe preservar:

- `NO EVIDENCE = NO CONFIRMED RESULT`
- `FAIL Ã¢â€°Â  APP_BUG`
- SeparaciÃƒÂ³n `expected / observed / evidence / conclusion / confidence`
- No inventar Test Data
- QA Core desacoplado de adapters (Playwright, API, MCP, integraciones)
- Acciones sensibles con aprobaciÃƒÂ³n humana
- ReutilizaciÃƒÂ³n antes de duplicaciÃƒÂ³n

## 2. Estado consolidado M-01 a M-27

| Rango | Estado consolidado | Evidencia local actual | Bloqueos |
|---|---|---|---|
| **M-01..M-11** | Consolidados | Suite 238/238 PASS, 10/10 Python integraciÃƒÂ³n, typecheck/build/health OK | CI remoto NOT VERIFIED |
| **M-12..M-21** | Consolidados | Tests M-12/M-18/M-19/M-20/M-21 en suite 259/259 | Persistencia local JSON; no DB central |
| **M-22..M-25** | Implementados, probados localmente e integrados E2E por composiciÃƒÂ³n | `m22` 5/5, `m23` 7/7, `m24` 8/8, `m25` 9/9, `m27` 8/8; suite 238/238 | CI remoto NOT VERIFIED; integraciones externas reales BLOCKED por credenciales/conectividad |
| **M-26..M-28** | Implementados y validados localmente | `m26` 26/26+2/2; `m27` 8/8+1/1; `m28` 21/21; suite 259/259; contratos QA 45/45 | **READY LOCAL**; CI remoto **NOT VERIFIED**; integraciones externas **BLOCKED/NOT VERIFIED** |

Detalle por mÃƒÂ³dulo: ver `ESTADO-REAL-PROYECTO.md`.

## 3. Dependencias transversales

```mermaid
flowchart LR
  M01[M-01 Contratos] --> M02[M-02 Reportes]
  M01 --> M03[M-03 Runner]
  M01 --> M04[M-04 Preflight]
  M03 --> M05[M-05 Auto-healing]
  M03 --> M06[M-06 SQLite]
  M03 --> M07[M-07 Browser matrix]
  M03 --> M08[M-08 Visual regression]
  M03 --> M09[M-09 Accessibility]
  M10[M-10 Project isolation] --> M12[M-12 Memoria]
  M12 --> M18[M-18 Evals]
  M12 --> M19[M-19 Knowledge]
  M12 --> M20[M-20 Automation registry]
  M01 --> M20
  M20 --> M21[M-21 Trazabilidad]
  M12 --> M22[M-22 SelecciÃƒÂ³n inteligente]
  M19 --> M22
  M12 --> M23[M-23 MÃƒÂ©tricas/flakiness]
  M21 --> M23
  M12 --> M24[M-24 DiagnÃƒÂ³stico]
  M23 --> M24
  M11[M-11 Skill/Adapter base] --> M25[M-25 Integraciones]
  M13[M-13 Figma] --> M25
  M14[M-14 DB] --> M25
  M15[M-15 CloudWatch] --> M25
  M16[M-16 GitLab] --> M25
  M17[M-17 Jira/Xray] --> M25
  M22 --> M27[M-27 ComposiciÃƒÂ³n E2E]
  M23 --> M27
  M24 --> M27
  M25 --> M27
  M20 --> M27
  M21 --> M27
  M12 --> M26[M-26 Orquestador autÃƒÂ³nomo]
  M18 --> M26
  M19 --> M26
  M21 --> M26
  M22 --> M26
  M23 --> M26
  M24 --> M26
  M25 --> M26
  M27 --> M26
  M26 --> M28[M-28 GeneraciÃƒÂ³n automatizaciones]
  M28 --> M29[M-29 Observabilidad]
  M25 --> M30[M-30 Integraciones CI/CD]
  M27 --> M31[M-31 API/servicios producto]
  M31 --> M32[M-32 Dashboard]
  M32 --> M33[M-33 Workspace ejecuciones]
  M33 --> M34[M-34 Admin/seguridad/aprobaciones]
  M29 --> M35[M-35 Alertas/calidad continua]
  M18 --> M36[M-36 EvaluaciÃƒÂ³n continua agentes]
  M21 --> M37[M-37 AuditorÃƒÂ­a/compliance]
  M30 --> M38[M-38 Integraciones enterprise]
  M34 --> M39[M-39 Release/productizaciÃƒÂ³n]
```

## 4. Roadmap detallado M-01 a M-39

### 4.1 Completados/consolidados e implementados recientes (M-01..M-27)

| MÃƒÂ³dulo | Objetivo | Estado | Criterio de aceptaciÃƒÂ³n (consolidaciÃƒÂ³n) | Evidencia |
|---|---|---|---|---|
| M-01 | Contratos y validaciÃƒÂ³n | Consolidado | Schemas + validador; gate no transforma resultados | 25 schemas, validador, 10/10 Python |
| M-02 | Reportes JSON/HTML | Consolidado | Reporte por corrida con evidencia y trazabilidad | runner report + render_qa_report.py |
| M-03 | Runner Playwright reutilizable | Consolidado | EjecuciÃƒÂ³n determinista, sin IA por paso, evidencia | runner.ts, suite 238/238 |
| M-04 | Pre-flight | Consolidado | READY/BLOCKED con causas, contrato validado | preflight.py + tests |
| M-05 | Auto-healing | Consolidado | RecuperaciÃƒÂ³n con guardrails; no PASS falso | healed.ts + tests |
| M-06 | SQLite verification | Consolidado | Read-only, evidencia, row_count documentado | sqlite-adapter + 25 tests |
| M-07 | Browser matrix | Consolidado | Aislamiento por browser, comparativa, no bug confirmado automÃƒÂ¡tico | browsers.ts + 20 tests |
| M-08 | Visual regression | Consolidado | Pixel diff, baseline, diff evidence | image-comparison + tests |
| M-09 | Accessibility | Consolidado | Hallazgos heurÃƒÂ­sticos WCAG con evidencia | accessibility + tests |
| M-10 | Project isolation | Consolidado | Contextos/runs/evidencia aislados por proyecto | project-context/registry + tests |
| M-11 | Skills/adapters/MCP base | Consolidado | Base reusable, adapters preparados, MCP default off | skill/adapter/mcp base + m11 tests |
| M-12 | Memoria persistente | Consolidado | Historial, riesgo, flakiness, priorizaciÃƒÂ³n por proyecto | memory store + 13 tests |
| M-13 | Figma adapter | Preparado/blocked externo | Descubrimiento/capabilities; sin credencial no verificado | adapter + M-25 descriptor |
| M-14 | Database adapter | Preparado/blocked externo | Contrato de integraciÃƒÂ³n; SQLite local ya verificado en M-06 | adapter + M-25 descriptor |
| M-15 | CloudWatch adapter | Preparado/blocked externo | Estado honesto; sin credenciales | adapter + M-25 descriptor |
| M-16 | GitLab adapter | Preparado/blocked externo | Estado honesto; sin credenciales | adapter + M-25 descriptor |
| M-17 | Jira/Xray | Parcial/blocked externo | Lectura/escritura controlada con aprobaciÃƒÂ³n humana | skill/adapter + M-25 descriptor |
| M-18 | EVALS | Consolidado | EvaluaciÃƒÂ³n reproducible de agentes/casos | evals.ts + tests |
| M-19 | Knowledge base | Consolidado | CONFIRMED/INFERRED/PENDING por proyecto | knowledge.ts + tests |
| M-20 | Automatizaciones reutilizables | Consolidado | DISCOVERÃ¢â€ â€™REUSE, aprobaciÃƒÂ³n, obsolescencia | automation registry/generator + 5 tests |
| M-21 | Trazabilidad integral | Consolidado | Grafo bidireccional; confirmResult requiere evidencia | trace-store + 6 tests |
| M-22 | SelecciÃƒÂ³n inteligente | Consolidado local | CambiosÃ¢â€ â€™impactoÃ¢â€ â€™selecciÃƒÂ³n; incertidumbre => regresiÃƒÂ³n completa | impact-analyzer + git-changes + 5 tests |
| M-23 | MÃƒÂ©tricas/flakiness | Consolidado local | MÃƒÂ©tricas reales, tendencia, <5 obs INCONCLUSIVE | metrics-engine + 7 tests |
| M-24 | DiagnÃƒÂ³stico inteligente | Consolidado local | FAILÃ¢â€°Â APP_BUG, confianza, sin acciÃƒÂ³n externa automÃƒÂ¡tica | failure-diagnoser + 8 tests |
| M-25 | Onboarding integraciones | Consolidado local | Estados honestos, verify real, sin exponer secretos | integration-manager + 9 tests |
| M-26 | Orquestador autÃƒÂ³nomo | Implementado / READY LOCAL | Estados, planificaciÃƒÂ³n, selecciÃƒÂ³n, presupuestos, supervisiÃƒÂ³n, aprobaciones, memoria/EVALS, trazabilidad; no duplica runner/store | autonomous-orchestrator + 26 tests + 2 E2E; suite 238/238 |
| M-27 | ComposiciÃƒÂ³n E2E operativa | READY LOCAL / CI remoto NOT VERIFIED | `composeAndRun` real, runner CLI M-03, navegador real, artefactos, trazabilidad | m27-e2e-real-runner 1/1; m27-e2e-integration 8/8 |

### 4.2 Pendientes / propuestos (M-28..M-39)

| MÃƒÂ³dulo | Objetivo | Dependencias | Reutiliza | Criterios de aceptaciÃƒÂ³n | Riesgos / notas |
|---|---|---|---|---|---|
| **M-28 GeneraciÃƒÂ³n/autorÃƒÂ­a de automatizaciones** | Generar candidatos de automatizaciÃƒÂ³n desde casos aprobados y evidencia | M-20, M-21, M-03, M-18 | `AutomationRegistry`, `generator.ts`, runner manifests | Candidatos en DRAFT; aprobaciÃƒÂ³n humana antes de APPROVED; no ejecuta drafts como confiables | No generar cÃƒÂ³digo inseguro; validar contratos |
| **M-29 Observabilidad QA** | Dashboard interno de mÃƒÂ©tricas, flakiness, fallos, cobertura y tendencias | M-23, M-24, M-21, M-12 | `MetricsEngine`, `FailureDiagnoser`, stores | API de mÃƒÂ©tricas con filtros por proyecto/run; series temporales; sin datos cruzados | Definir retenciÃƒÂ³n y costo de agregaciÃƒÂ³n |
| **M-30 Integraciones CI/CD** | Ejecutar QA en CI remoto y publicar estados/evidencia | M-25, M-03, M-27 | GitHub Actions config, IntegrationManager | Run remoto con ID/URL/artifacts; estado por commit/PR; secretos en vault | Actualmente NOT VERIFIED; requiere credenciales/entorno |
| **M-31 API de servicios QA** | Exponer capacidades QA por API estable para UI y automatizaciÃƒÂ³n | M-27, M-20, M-21, M-23, M-25 | QAComposition, stores, contracts | Endpoints versionados, auth, contratos validados, idempotencia bÃƒÂ¡sica | No crear lÃƒÂ³gica QA paralela |
| **M-32 Dashboard web** | UI principal de estado QA por proyecto | M-31, M-29, M-21 | Report model, metrics, trace graph | Vistas dashboard/proyectos/reportes; datos desde API; solo lectura inicial | Evitar duplicar render/report logic |
| **M-33 Workspace de ejecuciÃƒÂ³n** | Ejecutar suites/casos, ver navegador/evidencia en tiempo real | M-32, M-31, M-03, M-27 | runner, evidence, compose | Lanzar runs, streaming de estado/logs, evidencias accesibles; aislamiento por proyecto | Sesiones browser seguras; control de recursos |
| **M-34 Admin, seguridad y aprobaciones** | GestiÃƒÂ³n de usuarios, permisos, aprobaciones humanas, secretos | M-31, M-25, M-17 | IntegrationManager, human_approved pattern | RBAC, audit log, approval gate para acciones sensibles; secretos nunca expuestos | Riesgo alto si se omite; bloquear escrituras externas sin aprobaciÃƒÂ³n |
| **M-35 Alertas y calidad continua** | Alertar regresiones, flakiness, degradaciÃƒÂ³n de mÃƒÂ©tricas | M-29, M-23, M-24 | MetricsEngine, diagnosis | Reglas configurables; alertas con evidencia; sin auto-crear incidentes externos por defecto | Evitar ruido; umbrales ajustables |
| **M-36 EvaluaciÃƒÂ³n continua de agentes/skills** | Evals periÃƒÂ³dicos, scorecards y regresiÃƒÂ³n de comportamiento | M-18, M-11, M-31 | Evals, skill catalog | Evals versionadas, baseline, tendencia; bloqueo si eval crÃƒÂ­tica falla | Costo/runtime de evals; datasets controlados |
| **M-37 AuditorÃƒÂ­a y compliance** | AuditorÃƒÂ­a de acciones, evidencia, aprobaciones y trazabilidad | M-21, M-34, M-25 | TraceStore, audit logs | Cadena auditable inmutable lÃƒÂ³gica; export; filtros por proyecto/actor/run | No almacenar secretos en logs |
| **M-38 Integraciones enterprise** | Profundizar Jira/Xray/GitLab/DB/observabilidad con permisos finos | M-25, M-30, M-34 | IntegrationManager, adapters | Conectores verificados con credenciales reales; write actions aprobadas; pruebas de contrato | Depende de entornos y credenciales |
| **M-39 ProductizaciÃƒÂ³n/release** | Empaquetado, docs, onboarding, versionado, readiness de producto | M-32..M-38 | toda la base | Checklist de release, CI verde, docs maestros, migraciÃƒÂ³n/configuraciÃƒÂ³n, seguridad revisada | No release sin CI remoto verde y aprobaciÃƒÂ³n explÃƒÂ­cita |

## 5. Orden de ejecuciÃƒÂ³n recomendado

1. **M-30 CI/CD**: cerrar la brecha de CI remoto con run ID/URL/artefactos antes de avanzar a UI.
2. **M-28/M-29**: autorÃƒÂ­a de automatizaciones y observabilidad sobre datos existentes.
3. **M-31 API**: capa ÃƒÂºnica para producto, reutilizando M-26/M-27.
4. **M-32/M-33/M-34**: dashboard/workspace/admin con approval gates.
5. **M-35..M-38**: calidad continua, evals, auditorÃƒÂ­a, integraciones enterprise.
6. **M-39**: productizaciÃƒÂ³n solo con evidencia completa.

## 6. Criterios de aceptaciÃƒÂ³n globales por etapa

| Etapa | Criterios |
|---|---|
| DiseÃƒÂ±o | Documento/contrato actualizado; dependencias y riesgos explÃƒÂ­citos; no duplica lÃƒÂ³gica existente |
| ImplementaciÃƒÂ³n | Typecheck/build OK; tests del mÃƒÂ³dulo PASS; contratos validados |
| IntegraciÃƒÂ³n | E2E o integraciÃƒÂ³n con mÃƒÂ³dulos dependientes; trazabilidad; estados honestos |
| VerificaciÃƒÂ³n CI | EjecuciÃƒÂ³n remota con run ID/URL/logs; artefactos accesibles |
| Release readiness | Sin secretos, RBAC/aprobaciones donde aplique, docs maestros alineados, CI verde |

## 7. ReutilizaciÃƒÂ³n y anti-duplicaciÃƒÂ³n

- **No crear segundo runner**: extender `automation/runner`.
- **No crear segunda orquestaciÃƒÂ³n de ejecuciÃƒÂ³n**: M-26 coordina por DI y delega en `QAComposition`/`composeAndRun`; no duplica runner, persistencia ni trazabilidad.
- **No crear segunda validaciÃƒÂ³n de contratos**: usar `qa/schema` + `validate_contracts.py`.
- **No crear segundo modelo de reporte**: usar `qa-report-model` / `render_qa_report.py`.
- **No crear segundo store por proyecto**: extender `PersistentMemoryStore` / stores existentes con interfaces claras.
- **No crear lÃƒÂ³gica QA paralela en UI**: UI consume API sobre motores existentes.
- **Skills OpenCode vs runtime capabilities**: mantener catÃƒÂ¡logo unificado, artefactos separados.

## 8. Bloqueos conocidos (actuales)

- **CI remoto:** NOT VERIFIED.
- **Integraciones externas reales:** Figma/DB/CloudWatch/GitLab/Jira-Xray sin verificaciÃƒÂ³n real por credenciales/conectividad.
- **Escrituras Jira/Xray:** requieren `human_approved: true`.
- **Working tree:** cambios sin commit; requiere decisiÃƒÂ³n del usuario antes de commit/push/tag/release.

## 9. Gobierno del roadmap

- Los IDs M-01..M-39 se mantienen estables.
- Todo cambio de alcance requiere justificaciÃƒÂ³n arquitectÃƒÂ³nica explÃƒÂ­cita y actualizaciÃƒÂ³n de los 3 docs maestros.
- Un mÃƒÂ³dulo no se marca `VERIFICADO EN CI` sin evidencia remota.
- Un mÃƒÂ³dulo externo no se marca operativo sin prueba real con credenciales/configuraciÃƒÂ³n vÃƒÂ¡lidas.
---

## 10. Estado de ejecucion 2026-12-05 - M-29 y M-30

| Modulo | Estado | Que falta |
|---|---|---|
| M-29 Observabilidad QA | **READY LOCAL** | Dashboard/Workspace (M-32+) y backend remoto; no incluidos |
| M-30 Integraciones CI/CD | **READY LOCAL** | CI remoto verificado, adaptadores de publicacion externa y webhook server |
| M-30 CI remoto GitHub | **NOT VERIFIED** | Autorizacion para commit/push/PR/dispatch; run ID/URL/artefactos |
| M-30 GitLab CI | **PREPARED / NOT VERIFIED** | Pipeline remoto, credenciales y run verificado |
| M-31 API | **READY LOCAL** | 36/36 tests M-31; ver seccion 11 |

### Evidencia local

- M-29: 30/30 tests.
- M-30: 42/42 tests de integracion + 2/2 E2E reales; CLI smoke/full PASS.
- Suite completa serial: 333/333 PASS.
- Suite completa paralela: flaky (un run con 1 FAIL de infraestructura; siguiente run 333/333 PASS). No se redujeron workers ni se desactivaron pruebas.
- Contratos: 53/53 tests Python; bundles `automation` y `qa` VALID.
- Demos Web/API y matriz de 3 navegadores PASS.

### Proximos pasos

1. Con autorizacion explicita, publicar en rama/PR y ejecutar GitHub Actions; registrar evidencia remota.
2. Implementar publicacion externa (PR comment/commit status/artefacto) detras de aprobacion humana y credenciales verificadas.
3. Si se exige gate paralelo estable, instrumentar recursos/aislamiento y corregir la causa demostrada de flakiness.
4. Continuar M-31 solo cuando la mision lo autorice.
---

## 11. Estado de ejecucion 2026-12-05 - M-31 API central

| Modulo | Estado | Que falta |
|---|---|---|
| M-31 API de servicios QA | **READY LOCAL** | SSO/OIDC real, publicacion externa y verificacion remota |
| M-31 autenticacion/autorizacion | **READY LOCAL (base)** | Identidad empresarial y gestion de usuarios (M-34) |
| M-31 integracion M-30 | **READY LOCAL** | CI remoto verificado |
| M-32 Dashboard | **NO INICIADO** | Fuera de alcance |

### Evidencia

- M-31: 34 tests de API + 2 E2E reales.
- Suite completa serial: 367/367 PASS.
- Suite completa paralela: los fallos de infraestructura se investigaron y corrigieron en la consolidacion M-31 (ver seccion 12). No se redujeron workers ni se desactivaron pruebas.
- Contratos: 59/59 tests Python; bundles `automation` y `qa` VALID.
- Health check: OK (45 schemas).

### Proximos pasos

1. Con autorizacion explicita, commit/push/PR y ejecutar CI remoto; registrar run ID, URL, SHA y artefactos.
2. Integrar un proveedor de identidad real (OIDC/SSO) y RBAC persistente en M-34.
3. Implementar publicacion externa solo con aprobacion humana y credenciales verificadas.
4. Si se exige gate paralelo estable, instrumentar recursos/artefactos compartidos y corregir la causa demostrada.
---

## 12. Consolidacion de concurrencia (2026-12-05)

- **Causa raiz:** el runner M-03 usaba la raiz del repo como `testDir`; Playwright recorria directorios runtime (`.artifacts`, etc.) mientras otros tests los borraban, generando `ENOENT` y desasociacion de specs.
- **Correccion:** `QAA_TEST_DIR` acota el descubrimiento al ancestro comun de los specs de la corrida; el mapeo de resultados resuelve contra ese directorio. Se agrego reserva de puertos entre workers.
- **Evidencia posterior:** suite completa **367/367 PASS en serial** y **367/367 PASS en dos corridas paralelas consecutivas** al cierre de M-31 (407/407 tras la ampliacion M-32). M-31: 36/36; contratos Python: 59/59.
- No se redujeron workers ni se desactivaron pruebas. CI remoto: **NOT VERIFIED**.
---

## 13. Estado de ejecucion 2026-12-05 - M-32 Dashboard central

| Modulo | Estado | Que falta |
|---|---|---|
| M-32 Dashboard central | **READY LOCAL** | SSO/RBAC persistente (M-34), publicacion externa y verificacion remota |
| Cliente API M-31 | **READY LOCAL** | Endpoints `/me`, CORS explicito y contenido de evidencia acotado |
| M-33 Workspace | **NO INICIADO** | Fuera de alcance |

### Evidencia

- M-32: 37/37 pruebas UI/E2E con API M-31 real.
- M-31: 36/36 (34 API + 2 E2E).
- Suite completa: 407/407 serial y 407/407 paralela.
- Accesibilidad M-09: sin hallazgos critical/serious.
- Contratos Python: 59/59; bundles `automation` y `qa` VALID; health check OK (45 schemas).
- Demos Web/API y matriz de 3 navegadores: PASS.

### Proximos pasos

1. Con autorizacion explicita, ejecutar CI remoto y registrar run ID/URL/artefactos.
2. M-34: identidad real (OIDC/SSO), RBAC persistente y gestion de aprobaciones.
3. M-33 Workspace solo con nueva autorizacion.
---

## 14. Estado de ejecucion 2026-12-06 - M-33 Workspace

| Modulo | Estado | Que falta |
|---|---|---|
| M-33 Workspace | **READY LOCAL** | Pausa/reanudacion real y acciones por tarea (dependen de M-26) |
| M-32 Dashboard | **READY LOCAL** | SSO/RBAC persistente y publicacion externa |
| M-34 Administracion/identidad | **NO INICIADO** | Fuera de alcance |

### Evidencia

- M-33: 10/10 pruebas UI/E2E contra M-31 real.
- M-32: 38/38; M-31: 38/38 (36 API + 2 E2E).
- Suite completa: **419/419 serial** y **419/419 paralela**.
- Contratos Python: 59/59; bundles `automation` y `qa` VALID; health check OK (45 schemas).
- Demos Web/API y matriz de 3 navegadores: PASS.

### Proximos pasos

1. M-34: identidad real, RBAC persistente, gestion de aprobaciones/secretos.
2. Implementar pausa/reanudacion y acciones por tarea solo si M-26 las define.
3. Ejecutar CI remoto con autorizacion explicita.
---

## 15. Estado de ejecucion 2026-12-07 - M-34 Administracion y seguridad

| Modulo | Estado | Que falta |
|---|---|---|
| M-34 identidad/RBAC/sesiones/API keys | **READY LOCAL** | OIDC/SSO/MFA y recuperacion externa de password |
| M-34 politicas | **READY LOCAL** | Editor avanzado de reglas y notificaciones |
| M-34 aprobaciones | **READY LOCAL** | Notificacion externa de solicitudes |
| M-34 auditoria/UI | **READY LOCAL** | Exportacion externa de auditoria |
| M-35 | **NO INICIADO** | Fuera de alcance |

### Evidencia

- M-34: 36/36 (25 pruebas API + 11 de UI).
- Suite completa: 455/455 serial y 455/455 paralela.
- Contratos Python: 59/59; bundles `automation` y `qa` VALID; health check OK (45 schemas).
- Demos Web/API y matriz de 3 navegadores: PASS.

### Proximos pasos

1. Integrar un proveedor OIDC/SSO real y MFA cuando exista entorno autorizado.
2. Implementar notificaciones seguras de aprobaciones y recuperacion de password.
3. Ejecutar CI remoto con autorizacion explicita.
4. M-35 solo con nueva autorizacion.
---

## 16. Estado de ejecucion 2026-12-07 - M-35 Alertas y calidad continua

| Modulo | Estado | Que falta |
|---|---|---|
| M-35 alertas/reglas/gestion | **READY LOCAL** | Scheduler periodico y notificaciones externas |
| M-35 calidad continua | **READY LOCAL** | Series historicas dedicadas y umbrales por equipo |
| M-35 acciones controladas | **PARCIAL** | Aprobaciones M-34 para acciones que la politica exija |
| M-36 | **NO INICIADO** | Fuera de alcance |

### Evidencia

- M-35: 29/29 (18 API + 11 UI); M-29 30/30.
- Suite completa: **484/484 serial** y **484/484 paralela**.
- Contratos Python 59/59; bundles `automation` y `qa` VALID; health check OK (45 schemas); demos y matriz PASS.
- CI remoto **NOT VERIFIED**.

### Proximos pasos

1. Implementar scheduler de evaluacion y notificaciones EMAIL/WEBHOOK con credenciales verificadas.
2. Integrar un sistema externo de incidentes solo con aprobacion y evidencia.
3. Ejecutar CI remoto con autorizacion explicita.
4. M-36 solo con nueva autorizacion.
---

## 17. Estado de ejecucion 2026-12-08 - M-36

| Modulo | Estado | Que falta |
|---|---|---|
| M-36 evaluacion de agentes/Skills | **READY LOCAL** | Runtime LLM para evaluacion conductual libre |
| M-36 catalogo multiagente | **READY LOCAL** | 8 agentes incorporados; resto en backlog |
| K0lmenIA Pro (111) | **NO VERIFICADO** | ZIP no disponible |
| M-37 | **NO INICIADO** | Fuera de alcance |

### Evidencia

- M-36: 22/22 (16 API + 6 UI).
- Suite completa: 506/506 serial y 506/506 paralela.
- Health check: 16 agentes, 17 skills; contratos 59/59; bundles VALID; demos y matriz PASS.
- CI remoto **NOT VERIFIED**.

### Proximos pasos

1. Aportar el ZIP Pro en una ubicacion accesible para completar la comparacion autorizada.
2. Definir runtime de modelos/datasets conductuales si se quiere evaluar mas alla de reglas deterministas.
3. Integrar OIDC/SSO/MFA y canales externos de notificacion cuando existan entornos verificados.
4. M-37 solo con nueva autorizacion.
---

## 18. Estado de ejecucion 2026-12-08 - M-37

| Modulo | Estado | Que falta |
|---|---|---|
| M-37 auditoria/integridad/paquetes | **READY LOCAL** | Firma criptografica y custodia de claves |
| M-37 controles/cumplimiento | **READY LOCAL (mapeo)** | Auditoria y certificacion externa |
| M-38 | **NO INICIADO** | Fuera de alcance |

### Evidencia

- M-37: 21/21 (15 API + 6 UI).
- Suite completa: 527/527 serial y 527/527 paralela.
- Contratos 59/59; bundles VALID; health check OK; demos y matriz PASS.
- CI remoto **NOT VERIFIED**.

### Proximos pasos

1. Definir custodia de claves y firma si el negocio la requiere.
2. Auditoria externa de los marcos aplicables; no declarar cumplimiento sin dictamen.
3. Ejecutar CI remoto con autorizacion explicita.
4. M-38 solo con nueva autorizacion.

---

## 19. Estado de ejecucion 2026-12-09 - M-42.3

| Modulo | Estado | Que falta |
|---|---|---|
| M-42.3 suites/casos visuales + ejecucion M-27 | **READY LOCAL** | Solo casos con binding spec+test_name se ejecutan (documentales no simulados) |
| M-43 | **NO INICIADO** | Fuera de alcance; requiere autorizacion explicita |

### Evidencia

- M-42.3: 5/5 especificas (API CRUD/persistencia/aislamiento/permisos + ejecucion real M-30/M-27 + E2E Chromium con recarga, mobile y capturas).
- Suite completa: 594/594 serial y 594/594 paralela (incluye autonoma M-41.3.1). M-42.1/M-42.2 sin regresiones (12/12).
- Typecheck/builds PASS; health check OK.
- CI remoto **NOT VERIFIED**.

### Proximos pasos

1. Ejecutar CI remoto con autorizacion explicita (commit/push/PR) cuando se autorice.
2. Verificar externamente (con entornos/credenciales autorizados): IdP/SSO/MFA, KMS/HSM y conectores M-38.
3. M-43 solo con nueva autorizacion.

---

## 20. Estado de ejecucion 2026-12-10 - M-42.4

| Modulo | Estado | Que falta |
|---|---|---|
| M-42.4 Insights & Autonomous Operations | **READY LOCAL** | Tendencias M-29 en cero sin eventos M-29 (honesto); asociacion app/entorno vigente de la suite |
| M-43 | **NO INICIADO** | Fuera de alcance; requiere autorizacion explicita |

### Evidencia

- M-42.4: 4/4 especificas (API insights real, UI calidad/descarga/recarga, autonomo UI COMPLETED con qa-lead+especialistas, supervision runtime).
- Suite completa: 598/598 serial y 598/598 paralela (incluye autonoma M-41.3.1). M-42.1/M-42.2/M-42.3 sin regresiones (17/17).
- Typecheck/builds PASS; health check OK; 9 capturas nuevas en `automation/.artifacts/m42.4/screens/`.
- CI remoto **NOT VERIFIED**.

### Proximos pasos

1. Ejecutar CI remoto con autorizacion explicita (commit/push/PR) cuando se autorice.
2. Verificar externamente (con entornos/credenciales autorizados): IdP/SSO/MFA, KMS/HSM y conectores M-38.
3. M-43 solo con nueva autorizacion.
---

## 21. Estado de ejecucion 2026-12-10 - M-43

| Modulo | Estado | Que falta |
|---|---|---|
| M-43 Enterprise Readiness & Production Hardening | **READY LOCAL + EXTERNAL VALIDATION PENDING** | KMS/HSM externo, IdP/SSO/MFA reales, 10 conectores autenticados, certificado TLS de CA + proxy desplegado, CI remoto, sandbox de SO |
| M-44 | **NO INICIADO** | Fuera de alcance; requiere autorizacion explicita |

### Evidencia

- M-43: 11/11 nuevas (claves/revocacion, vault+conector inalcanzable honesto, OIDC local PKCE, TLS+headers, backup/restore, traversal, runtime scrub/cancel/timeout).
- Suite completa: 609/609 serial y 609/609 paralela (incluye autonoma M-41.3.1 y regresion M-42.1 a M-42.4).
- Typecheck/builds PASS; health check OK; `npm audit` 0 vulnerabilidades.
- CI remoto **NOT VERIFIED** (workflow mejorado localmente; sin push autorizado).

### Proximos pasos

1. Autorizar push para ejecutar CI remoto y obtener run ID/URL/artefactos.
2. Proveer entornos/credenciales autorizados: KMS/HSM, IdP OIDC (+MFA), conectores enterprise y certificado TLS; validar cada uno y recien entonces evaluar `PRODUCTION CANDIDATE`.
3. Sandbox de SO para agentes (contenedor/VM) en un entorno que lo soporte.
4. M-44 solo con nueva autorizacion.

---

## 22. Estado de ejecucion 2026-12-10 - M-44

| Modulo | Estado | Que falta |
|---|---|---|
| M-44 Productization, Intelligence & Developer Experience | **PARTIAL** | Revalidar regresion autonoma real cuando resetee la cuota LLM (~19h) o haya proveedor valido; resto implementado |
| M-45 | **NO INICIADO** | Fuera de alcance; requiere autorizacion explicita |

### Evidencia

- M-44: 5/5 especificas (Studio API/UI, requisitos+cobertura, generacion M-28 desde AC, OpenAPI borradores, recomendaciones/consistencia, conocimiento).
- Suites: serial 611/613 e paralela 607/613 con fallos unicamente en tests de agentes LLM reales por cuota externa 429 (DeepSeek guardado 401); todo lo demas PASS.
- Typecheck/builds PASS; 5 capturas nuevas en `automation/.artifacts/m44/screens/`.
- CI remoto **NOT VERIFIED**.

### Proximos pasos

1. Al resetear la cuota (o conectar proveedor valido): repetir `m41.2-autonomous-real`, `m41-control-center` t2 y `m42.4` t3 aislados; si pasan, repetir suites serial/paralela y cerrar M-44 como READY LOCAL.
2. Autorizar push para CI remoto cuando corresponda.
3. M-45 solo con nueva autorizacion (y especificacion completa: la de M-44 llego truncada en Fase E).

---

## 23. Estado de ejecucion 2026-12-14 - M-45

| Modulo | Estado | Que falta |
|---|---|---|
| M-45 Consolidacion integral (45.1-45.5) | **PARTIAL** | P0: versionar baseline + CI remoto real (requieren autorizacion); P1: sandbox de SO y externos minimos |
| M-46 | **NO INICIADO** | Fuera de alcance; requiere autorizacion explicita |

### Evidencia

- M-45: 6/6 nuevas (CLI→M-30 real, operaciones, eventos M-29, skills 17/17, adaptadores ===, TMP por tarea).
- Suite completa: 620/620 serial y 620/620 paralela (incluye autonoma M-41.3.1 y regresion M-42.1-M-44).
- Dirigidas afectadas: 112/112 PASS. Typecheck/builds PASS.
- Auditoria previa: `docs/QAANTERA-CONSOLIDATION-AUDIT.md` (M-45.0). Baseline: `docs/M45-BASELINE.md`.
- CI remoto **NOT VERIFIED**.

### Proximos pasos

1. **P0:** autorizar commits por hitos (M-04→M-45) y push para la primera corrida real de CI remoto con artefactos.
2. **P1:** sandbox de runtime (Docker/VM) y externos minimos verificables (KMS, IdP real con login, 2-3 conectores, TLS de CA).
3. Recien entonces reevaluar `READY FOR CANDIDATE`. M-46 solo con nueva autorizacion.
> **M-45.6.2 (2026-12-15):** README publico actualizado a la QANTERA real M-01→M-45.6.1 y publicado (`b48e544`, CI run 49470957976 SUCCESS; contenido remoto verificado via API). Detalle: `docs/M4562-README-REPORT.md`.

---

## 25. Estado de ejecucion 2026-12-15 - M-45.6.1

| Modulo | Estado | Que falta |
|---|---|---|
| M-45.6.1 Publicacion controlada y primer CI remoto | **READY REMOTE** | Job `autonomous` remoto (secreto + modelos del proveedor); resto de externos de M-45.7 |
| M-46 | **NO INICIADO** | Fuera de alcance; requiere autorizacion explicita |

### Evidencia

- Commits publicados en `origin/main`: baseline `a486c14` (427 archivos) + correccion CI `73ca6c5` (2 archivos). Pushes normales verificados por `ls-remote`; sin force, sin tags/releases.
- CI remoto: run 49468288889 **SUCCESS** (job `test` 8m30s; artefactos playwright-report y m27-real-runner). Corrida previa 49466876843 roja por 2 fallos reales (timestamp M-10 y overflow movil Linux) corregidos en raiz.
- Backup externo pre-publicacion verificado (6748 archivos, hash coincidente). Escaneo de secretos: 0 hallazgos.
- Informe: `docs/M4561-FINAL-REPORT.md`.

### Proximos pasos

1. Provisionar `QAA_LLM_API_KEY` (y mapeo de modelos si aplica) y despachar el job `autonomous` para verificarlo en remoto.
2. M-45.7: sandbox de SO y externos minimos (KMS, IdP real, conectores autenticados, TLS de CA).
3. M-46 solo con nueva autorizacion.

---

## 24. Estado de ejecucion 2026-12-15 - M-45.6

| Modulo | Estado | Que falta |
|---|---|---|
| M-45.6 Versionado controlado y primera validacion CI | **READY LOCAL** (preparacion) | Autorizacion explicita para `git add/commit/push` + corrida CI remota real |
| M-46 | **NO INICIADO** | Fuera de alcance; requiere autorizacion explicita |

### Evidencia

- Inventario completo (555 archivos baseline, ~5 MB, 0 secretos reales) y plan en `docs/M456-GIT-INVENTORY.md` / `M456-COMMIT-PLAN.md`.
- Copia limpia reproducible: `npm ci` + typecheck/builds + spec M-45 6/6 PASS (`docs/M456-REPRODUCIBILITY.md`).
- Workflow CI auditado y particionado (determinista obligatorio + autonomo manual con secreto); YAML valido, **sin ejecutar en remoto**.
- Suites locales: 620/620 serial y 620/620 paralela PASS en esta fase.
- CI remoto **NOT VERIFIED**; nada staged/commiteado/pusheado.

### Proximos pasos

1. Autorizar la Fase G: backup externo → `git add` revisado → commit baseline unico → push.
2. Observar CI remoto (job `test` verde con artefactos); provisionar `QAA_LLM_API_KEY` y despachar `autonomous`.
3. Con evidencia remota: declarar el estado que corresponda y planificar M-45.7 (sandbox de SO + externos minimos). M-46 solo con nueva autorizacion.

> **M-44.1 (2026-12-14):** cuota recuperada y autonomos aislados PASS; serial 614/614 PASS; paralela aun bloqueada por latencia degradada del proveedor gratuito (330s/llamada). M-44 sigue **PARTIAL** solo por esa dependencia externa; al normalizarse la latencia, repetir la paralela cierra el modulo sin tocar codigo.
