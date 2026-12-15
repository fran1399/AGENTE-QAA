# ARQUITECTURA DE AGENTES Y SKILLS Ã¢â‚¬â€ AGENTE-QAA

> **Fecha:** 2026-12-03 (actualizaciÃ³n M-28)  
> **Alcance:** consolidaciÃƒÂ³n arquitectÃƒÂ³nica M-01 a M-27 y preparaciÃƒÂ³n M-28 a M-39.  
> **Fuente:** `.opencode/agents/*.md`, `.opencode/skills/*/SKILL.md`, `opencode.json`, cÃƒÂ³digo en `automation/`, `qa/`, docs y validaciones locales actuales (259/259 Playwright, 10/10 Python integraciÃ³n, 45/45 contratos Python, typecheck/build/health OK).  
> **Estado de esta misiÃƒÂ³n:** M-26 Orquestador autÃƒÂ³nomo = **READY LOCAL**; CI remoto = **NOT VERIFIED**. SÃƒÂ³lo se documenta como implementado lo que tiene cÃƒÂ³digo y tests locales verificables.

## 1. Inventario de agentes existentes (8)

| Agente | Tipo | Responsabilidad | MÃƒÂ³dulos/ÃƒÂ¡reas que usa | Skills asignadas (explÃƒÂ­citas/operativas) | Herramientas/permisos | Entradas | Salidas | Dependencias | DelegaciÃƒÂ³n | Solapamientos/observaciones |
|---|---|---|---|---|---|---|---|---|---|---|
| `qa-lead` | primary | Orquesta QA end-to-end, consolida decisiÃƒÂ³n final | M-01..M-27 (coordinaciÃƒÂ³n), M-04 gate, M-02 reportes, M-26 misiÃƒÂ³n autÃƒÂ³noma, M-21 trazabilidad conceptual | contract-validation, pre-flight, retest, regression; aplica report modes/UI | Edit denied; shell ask/allow para validate_contracts y preflight; subagents permitidos solo 7 especialistas | Objetivo usuario, contexto, evidencia, resultados de agentes | Lead Consolidation Report, decisiÃƒÂ³n final, modo FAST/DETAIL | AGENTS.md, REPORT-MODES, AGENT-CONTRACTS, VALIDATION-POLICY | Puede delegar a 7 subagentes; no en cadena | Solapa con risk-analyst en priorizaciÃƒÂ³n de alto nivel, pero debe delegar evaluaciÃƒÂ³n formal |
| `test-designer` | subagent | DiseÃƒÂ±a casos, cobertura, trazabilidad | M-01 contratos de test case, M-12/M-19 contexto (vÃƒÂ­a lead), M-22 entradas | test-design | Read-only; sin shell/subagent/edit | Requisitos, riesgos, alcance | Test Cases estructurados | AGENT-CONTRACTS, VALIDATION-POLICY | No delega | Solapa parcialmente con exploratory-qa en identificaciÃƒÂ³n de escenarios; distinto enfoque (diseÃƒÂ±o vs exploraciÃƒÂ³n) |
| `risk-analyst` | subagent | Identifica/evalÃƒÂºa/prioriza riesgos | M-01 Risk Record, M-12 riesgo/priorizaciÃƒÂ³n, M-22 selecciÃƒÂ³n | (usa criterios de riesgo; no skill OpenCode dedicada) | Read-only; sin shell/subagent/edit | Alcance, contexto, hallazgos | Risk Records, recomendaciÃƒÂ³n de evidencia/revisiÃƒÂ³n | VALIDATION-POLICY, AGENT-CONTRACTS | No delega | Solapa con qa-lead en decisiÃƒÂ³n de esfuerzo; su salida debe alimentar selecciÃƒÂ³n M-22 |
| `exploratory-qa` | subagent | ExploraciÃƒÂ³n guiada por riesgo, hipÃƒÂ³tesis | M-24 entrada de hallazgos, M-23 flakiness potencial | exploratory-testing | Read-only; sin shell/subagent/edit | Scope, riesgos, comportamiento observado | Exploratory Findings | AGENT-CONTRACTS | No delega | Solapa con test-executor en observaciÃƒÂ³n, pero no ejecuta automatizaciÃƒÂ³n controlada como owner |
| `test-data` | subagent | Identifica/valida Test Data; bloquea por datos | M-04 preflight data check, M-01 Test Data Record | test-data | Read-only; sin shell/subagent/edit | Test cases, precondiciones, scope | Test Data Records, BLOCKED-by-data | AGENT-CONTRACTS, pre-flight | No delega | Solapa con test-executor en detecciÃƒÂ³n de datos invÃƒÂ¡lidos durante ejecuciÃƒÂ³n; ejecuciÃƒÂ³n no prepara datos |
| `test-executor` | subagent | Ejecuta pruebas controladas y captura evidencia | M-03 runner, M-04 preflight, M-05 healing, M-06 data verification, M-07 matrix, M-08 visual, M-09 a11y, M-20 reutilizaciÃƒÂ³n | playwright-qa, api-testing, pre-flight, contract-validation | Shell allowlist (playwright/npm/suite/runner/python validate/preflight, git read-only); edit denied | Test cases, manifests, requisitos, datos disponibles | Execution traces, evidence, status PASS/FAIL/BLOCKED/SKIPPED | Playwright, Node, Python tools, qa/evidence | No delega | ÃƒÅ¡nico con ejecuciÃƒÂ³n; solapa con bug-analyst solo en reporte de FAIL, no en clasificaciÃƒÂ³n final |
| `bug-analyst` | subagent | Clasifica FAIL, analiza reproducibilidad/causa probable | M-01 Failure/Bug contracts, M-23 flakiness, M-24 diagnÃƒÂ³stico | bug-analysis, contract-validation | Shell ask + allow validate_contracts; read-only | FAILs, evidencia, trazas, test data | Failure Classification, Bug Records | AGENT-CONTRACTS, VALIDATION-POLICY | No delega | Solapa con M-24 FailureDiagnoser (motor automÃƒÂ¡tico); agente aporta juicio/evidencia contextual |
| `qa-reviewer` | subagent | RevisiÃƒÂ³n independiente/challenge | M-01 Reviewer Verdict, M-05 healing review, M-21/M-24 coherencia | contract-validation (como evidencia, sin ejecutar) | Read-only; sin shell/subagent/edit | Artefactos, hallazgos, conclusiones propuestas | Reviewer Verdict ACCEPT/CHALLENGE/INSUFFICIENT_EVIDENCE | AGENT-CONTRACTS, VALIDATION-POLICY | No delega | No solapa en autoridad final; complementa qa-lead |

## 2. CatÃƒÂ¡logo de Skills existentes (OpenCode, 11)

| Skill ID | Responsabilidad | Entradas | Salidas | Herramientas/recursos | Agentes que la usan | Dependencias | Criterios de calidad | Versionado | Tests/evals |
|---|---|---|---|---|---|---|---|---|---|
| `api-testing` | Adapter API/HTTP | Endpoint, mÃƒÂ©todo, headers/body, esperado | Request/response evidence, resultado validado | HTTP client bajo permisos executor | test-executor | AGENT-CONTRACTS, test-executor permissions | No inventar endpoints; diferenciar ejecutado/validado; evidencia en qa/evidence | No versionada explÃƒÂ­citamente en frontmatter | Indirecto por runner/contratos; sin suite dedicada API skill aislada |
| `bug-analysis` | ClasificaciÃƒÂ³n FAIL antes de bug | FAIL, evidencia, trazas, test data | Failure Classification / Bug Record | contract-validation | bug-analyst | AGENT-CONTRACTS, M-24 conceptos | FAILÃ¢â€°Â APP_BUG; causa hipotÃƒÂ©tica marcada; evidencia suficiente | No explÃƒÂ­cito | Indirecto; M-24 cubre lÃƒÂ³gica automÃƒÂ¡tica relacionada |
| `contract-validation` | Gate de conformidad de artefactos | Artifact/bundle, contrato | Reporte valid/invalid, errores por campo | `qa/tools/validate_contracts.py` | qa-lead, bug-analyst, test-executor (segÃƒÂºn permisos) | qa/schema, AGENT-CONTRACTS | No transforma resultados; bloquea consolidaciÃƒÂ³n si error | No explÃƒÂ­cito | 10/10 Python tests integraciÃƒÂ³n incluyen validador |
| `error-handling` | PatrÃƒÂ³n estÃƒÂ¡ndar de manejo de errores | Error, contexto, evidencia | ClasificaciÃƒÂ³n de error, estado RECOVERED/BLOCKED/ESCALATED | N/A (procedimental) | Todos (referencia) | AGENTS principles | Preservar evidencia; no ocultar; max 2 reintentos | No explÃƒÂ­cito | No test dedicado |
| `exploratory-testing` | ExploraciÃƒÂ³n guiada por riesgo | Scope, riesgos | Findings observaciÃƒÂ³n/hipÃƒÂ³tesis/evidencia/conclusiÃƒÂ³n | N/A | exploratory-qa | AGENT-CONTRACTS | SeparaciÃƒÂ³n observaciÃƒÂ³nÃ¢â€°Â hipÃƒÂ³tesisÃ¢â€°Â conclusiÃƒÂ³n | No explÃƒÂ­cito | No test dedicado |
| `playwright-qa` | Adapter Web/PWA con evidencia | URL, casos, precondiciones | Screenshots/traces/video/logs, estado | Playwright CLI/MCP browser tools | test-executor | Runner M-03, M-05, M-07..M-09 | No PASS por navegaciÃƒÂ³n; verificaciÃƒÂ³n explÃƒÂ­cita | No explÃƒÂ­cito | Suite Playwright 238/238 cubre runner/adapters |
| `pre-flight` | Verifica condiciones previas | requirements.json | READY/BLOCKED + causas | `qa/tools/preflight.py` | qa-lead, test-executor | M-04, M-01 | No asumir capacidades; checks reales o declarativos explÃƒÂ­citos | No explÃƒÂ­cito | test_preflight.py (incluido en 10/10) |
| `regression` | Decide/ejecuta regresiÃƒÂ³n por riesgo | Bugs, cambios, memoria, riesgos | Alcance regresiÃƒÂ³n, resultados | Retest/test-executor/runner | qa-lead | retest, M-12/M-23 | No regresiÃƒÂ³n indiscriminada; evidencia actual | No explÃƒÂ­cito | Cubierta indirectamente por polÃƒÂ­ticas/tests |
| `retest` | ReejecuciÃƒÂ³n post-fix | Bug, test case, fix | FIXED/NOT_FIXED/INDETERMINATE | test-executor | qa-lead | bug-analysis, regression | No FIXED sin evidencia actual | No explÃƒÂ­cito | No test dedicado |
| `test-data` | GestiÃƒÂ³n/validaciÃƒÂ³n de datos de prueba | Test cases, precondiciones | Test Data Records, BLOCKED-by-data | N/A procedimental | test-data, test-executor | M-01, pre-flight | No inventar datos; AVAILABLE requiere evidencia | No explÃƒÂ­cito | No suite dedicada aislada |
| `test-design` | DiseÃƒÂ±o de casos | Objetivo, riesgos, requisitos | Test Cases con trazabilidad | N/A | test-designer | AGENT-CONTRACTS | Casos verificables, priorizados por riesgo | No explÃƒÂ­cito | No suite dedicada aislada |

## 3. Skills de runtime / capacidades tÃƒÂ©cnicas (no OpenCode SKILL.md)

| Componente | Tipo | UbicaciÃƒÂ³n | Estado | ObservaciÃƒÂ³n |
|---|---|---|---|---|
| `SkillBase` | Base runtime | `automation/runner/skill-base.ts` | Implementado | Base para skills runtime M-11 |
| `AdapterBase` / adapters | Base runtime | `automation/runner/adapter-base.ts`, `adapters/*` | Implementado/parcial | Figma/DB/CloudWatch/GitLab/Jira-Xray preparados; externos no verificados |
| `MCPBase` | Base runtime | `automation/runner/mcp-base.ts` | Implementado | MCP deshabilitado por defecto en polÃƒÂ­tica |
| `ChangeImpactAnalyzer` | Motor M-22 | `automation/selection/impact-analyzer.ts` | Implementado/probado | Puede exponerse como skill futura `impact-analysis` |
| `MetricsEngine` | Motor M-23 | `automation/metrics/metrics-engine.ts` | Implementado/probado | Candidato a skill `qa-metrics` |
| `FailureDiagnoser` | Motor M-24 | `automation/diagnosis/failure-diagnoser.ts` | Implementado/probado | Complementa, no reemplaza, bug-analyst |
| `IntegrationManager` | Motor M-25 | `automation/integrations/integration-manager.ts` | Implementado/probado | Candidato a skill `integration-admin` |
| `QAComposition` | OrquestaciÃƒÂ³n E2E | `automation/orchestration/compose.ts` | Implementado/probado | ComposiciÃƒÂ³n real, no UI |
| `AutonomousMissionOrchestrator` | Motor M-26 | `automation/orchestration/autonomous-orchestrator.ts` | Implementado/probado (READY LOCAL) | Capa de control sobre M-12/M-18/M-19/M-21/M-22..M-27; no es un segundo runner |
| `MissionPlanner` | PlanificaciÃƒÂ³n M-26 | `automation/orchestration/mission-planner.ts` | Implementado/probado | Grafo, ciclos, batches paralelos seguros y plan estÃƒÂ¡ndar |
| `MissionStateMachine` | Estados M-26 | `automation/orchestration/mission-state-machine.ts` | Implementado/probado | Transiciones con guardas e historial contiguo |
| `AgentSelector` | SelecciÃƒÂ³n M-26 | `automation/orchestration/agent-selector.ts` | Implementado/probado | Capacidades/permisos verificables desde `.opencode/agents/*`; no crea agentes |
| `EcosystemTaskExecutor` | Adaptador M-26 | `automation/orchestration/ecosystem-executor.ts` | Implementado/probado | Handlers por agente; EXECUTION usa `composeAndRun` real |
| `HumanApprovalGate` | Contrato M-26 | `automation/orchestration/mission-contracts.ts` | Implementado/probado | AprobaciÃƒÂ³n puntual por acciÃƒÂ³n; no autoriza otras acciones |

### 3.1 Orquestador autÃƒÂ³nomo M-26 (implementado)

M-26 es una **capa de control y coordinaciÃƒÂ³n** sobre los motores existentes, no una segunda arquitectura de ejecuciÃƒÂ³n ni un store paralelo:

- **Reutiliza** `PersistentMemoryStore` (proyecto), `EvalEngine`, `ProjectKnowledgeBase`, `TraceStore`, `QAComposition`/`composeAndRun` y el runner M-03.
- **Persistencia:** snapshot de misiÃƒÂ³n en memoria del proyecto (`type: CONTEXT`, tags `mission:<id>`/`m26-mission`); recuperaciÃƒÂ³n por `listProjects()` y validaciÃƒÂ³n de `project_id`.
- **Estados:** `PENDING Ã¢â€ â€™ PLANNING Ã¢â€ â€™ READY Ã¢â€ â€™ RUNNING Ã¢â€ â€™ REVIEWING Ã¢â€ â€™ COMPLETED` mÃƒÂ¡s `BLOCKED`, `FAILED`, `CANCELLED` y `REQUIRES_APPROVAL`, con guardas e historial.
- **PlanificaciÃƒÂ³n:** dependencias, detecciÃƒÂ³n de ciclos, orden topolÃƒÂ³gico, batches paralelos sÃƒÂ³lo con locks disjuntos y bloqueo de dependientes.
- **SelecciÃƒÂ³n:** agente por rol/capacidad/permisos verificables; si no hay agente autorizado la tarea queda `BLOCKED`; nunca se inventan agentes.
- **Presupuestos:** tareas, agentes, reintentos, profundidad de delegaciÃƒÂ³n, tiempo mÃƒÂ¡ximo y recursos; al agotarse se bloquea/detiene/aprueba, sin ciclos.
- **SupervisiÃƒÂ³n:** falta de progreso, errores, evidencia insuficiente, contradicciones y consumo excesivo; reintento acotado sÃƒÂ³lo para `TEST_INFRASTRUCTURE`/`INSUFFICIENT_EVIDENCE`; `APP_BUG`/`TEST_DATA` no se reintentan.
- **Aprobaciones:** acciones Jira/Xray, publicaciÃƒÂ³n, borrado, configuraciÃƒÂ³n sensible, credenciales, acciones irreversibles y commits/push/tags/releases requieren aprobaciÃƒÂ³n humana explÃƒÂ­cita, registrada por acciÃƒÂ³n/alcance/riesgo/aprobador.
- **Trazabilidad:** `REQUIREMENT Ã¢â€ â€™ STORY Ã¢â€ â€™ ACCEPTANCE_CRITERION Ã¢â€ â€™ TEST_CASE Ã¢â€ â€™ EXECUTION Ã¢â€ â€™ EVIDENCE Ã¢â€ â€™ RESULT` (tipos canÃƒÂ³nicos M-21); agente/skills/delegaciÃƒÂ³n se conservan en metadata.
- **GarantÃƒÂ­as:** `NO EVIDENCE = NO CONFIRMED RESULT`; `FAIL Ã¢â€°Â  APP_BUG`; resultado validado exige `TraceStore` + evidencia existente en disco.
- **E2E real:** `m26-autonomous-e2e.spec.ts` usa `QAComposition`/`composeAndRun` y `LocalDeterministicExecutor` reales; el conocimiento de prueba se siembra explÃƒÂ­citamente y no reemplaza motores.

## 4. Duplicaciones e inconsistencias detectadas

| Hallazgo | Tipo | Evidencia | Impacto | AcciÃƒÂ³n recomendada |
|---|---|---|---|---|
| OpenCode skills vs runtime skills/adapters | AmbigÃƒÂ¼edad terminolÃƒÂ³gica | `.opencode/skills/*` y `automation/runner/skill-base.ts` | ConfusiÃƒÂ³n en catÃƒÂ¡logo y ownership | Mantener separaciÃƒÂ³n: Ã¢â‚¬Å“OpenCode SkillsÃ¢â‚¬Â (procedimentales) y Ã¢â‚¬Å“Runtime Capabilities/SkillsÃ¢â‚¬Â (cÃƒÂ³digo). Mapear en catÃƒÂ¡logo ÃƒÂºnico |
| `bug-analysis` (skill/agente) vs `FailureDiagnoser` (M-24) | Solapamiento funcional | `bug-analyst.md`, `bug-analysis/SKILL.md`, `automation/diagnosis/failure-diagnoser.ts` | Riesgo de doble clasificaciÃƒÂ³n inconsistente | Definir regla: M-24 propone diagnÃƒÂ³stico; bug-analyst confirma con juicio QA; qa-reviewer challenge |
| `risk-analyst` sin skill OpenCode dedicada | Hueco de formalizaciÃƒÂ³n | existe agente, no `.opencode/skills/risk-analysis` | Menor reutilizaciÃƒÂ³n procedimental | Crear skill `risk-analysis` ligera, sin duplicar VALIDATION-POLICY |
| Informes histÃƒÂ³ricos en raÃƒÂ­z | Ruido documental | `MISION1_*`, `FINAL_REPORT.md`, etc. | Puede confundirse con estado actual | Mantenerlos como histÃƒÂ³ricos; fuente vigente = 3 docs maestros |
| CI remoto no verificado con working tree sucio | Brecha operativa | `git status` con M/??, sin run remoto | No se puede declarar verde en CI | Ejecutar CI en rama limpia/PR y registrar evidencia |
| M-26 vs `qa-orchestrator`/`QAComposition` | Riesgo de duplicaciÃƒÂ³n de orquestaciÃƒÂ³n | `automation/orchestration/autonomous-orchestrator.ts` + `compose.ts` + `qa-orchestrator.ts` | Dos capas podrÃƒÂ­an solaparse | M-26 es capa de control/coordinaciÃƒÂ³n por DI; M-27/`QAComposition` sigue siendo el motor de ejecuciÃƒÂ³n E2E. No agregar un segundo runner ni otro store |
| Integraciones externas Ã¢â‚¬Å“preparadasÃ¢â‚¬Â | Expectativa ambigua | M-13..M-17, M-25 | Riesgo de asumir operatividad | Usar estados NOT_CONFIGUREDÃ¢â€ â€™VERIFIED con evidencia |

## 5. Agentes faltantes propuestos (no implementados)

| Agente propuesto | JustificaciÃƒÂ³n | MÃƒÂ³dulos futuros | No duplicar con |
|---|---|---|---|
| `integration-admin` | Onboarding/credenciales/verificaciÃƒÂ³n de integraciones M-25/M-30/M-38 con trazabilidad | M-25, M-30, M-38 | test-executor, qa-lead |
| `metrics-observer` | Observabilidad continua, flakiness, tendencias, alertas | M-23, M-29, M-33 | bug-analyst, risk-analyst |
| `automation-author` | DiseÃƒÂ±a/genera/refactoriza automatizaciones aprobables M-20/M-28 | M-20, M-28, M-31 | test-designer, test-executor |
| `workspace-orchestrator` | Orquesta misiones UI/dashboard, sesiones y aprobaciones humanas | M-32..M-34, M-39 | qa-lead (qa-lead sigue siendo autoridad QA) |
| `security-guardian` | Revisa permisos, secretos, acciones sensibles, aislamiento | M-34, M-38, M-39 | qa-reviewer |


## 5.x M-28 — Generación inteligente de automatizaciones QA (READY LOCAL)

- **Objetivo**: descubrir oportunidades, diseñar, generar, validar, ejecutar/controlar, reutilizar y mantener automatizaciones sobre infraestructura existente (M-20/M-21/M-12/M-19/M-22/M-23/M-24/M-26/M-27), sin runner/orquestador paralelo.
- **Componentes**: utomation/automation/m28-contracts.ts, m28-store.ts, m28-discovery.ts, m28-design.ts, m28-generator.ts, m28-validator.ts, m28-executor.ts, m28-maintenance.ts, m28-service.ts.
- **Contratos/schemas**: utomation-artifact.schema.json, utomation-validation.schema.json registrados en qa/schema/index.json; contratos TS para oportunidad, diseño, artefacto, versión, validación, ejecución, mantenimiento y recomendación.
- **Trazabilidad**: TraceStore extendido con nodo AUTOMATION (compatibilidad backward con cadenas M-21 legacy). Cadena objetivo: REQUIREMENT → STORY → ACCEPTANCE_CRITERION → TEST_CASE → AUTOMATION → EXECUTION → EVIDENCE → RESULT.
- **Ejecución**: generación produce spec Playwright + manifest runner M-03; ejecución controlada vía createRunnerCliExecutor/runner CLI real. No se confirma PASS sin evidencia; FAIL no se promueve a APP_BUG.
- **Seguridad**: artefactos pasan por VALIDATING→VALIDATED/REJECTED; READY requiere aprobación humana (markReady); sin reemplazo silencioso de automations aprobadas/baselines; mantenimiento propone versiones candidatas.
- **Evidencia local**: m28-automation-generation.spec.ts 21/21 PASS; suite completa 259/259 PASS. CI remoto NOT VERIFIED.

## 6. Skills nuevas propuestas (no implementadas)

| Skill ID propuesta | Responsabilidad | Agentes | Dependencias | Criterio de calidad |
|---|---|---|---|---|
| `risk-analysis` | Procedimiento formal de matriz de riesgo | risk-analyst, qa-lead | VALIDATION-POLICY | Salida Risk Record vÃƒÂ¡lida M-01 |
| `impact-analysis` | SelecciÃƒÂ³n por cambios/impacto | qa-lead, automation-author | M-22, git-changes | JustificaciÃƒÂ³n por test incluido/excluido |
| `qa-metrics` | Reporte de mÃƒÂ©tricas/flakiness/tendencias | metrics-observer, qa-lead | M-23 | MÃƒÂ©tricas derivadas de ejecuciones reales |
| `integration-admin` | Alta/diagnÃƒÂ³stico/verificaciÃƒÂ³n de integraciones | integration-admin | M-25 | Nunca exponer secretos; estados honestos |
| `traceability-audit` | Auditar cadena REQÃ¢â€ â€™...Ã¢â€ â€™INCIDENT | qa-reviewer, qa-lead | M-21 | NO EVIDENCE = NO CONFIRMED RESULT |
| `automation-authoring` | DISCOVERÃ¢â€ â€™REUSE de automatizaciones | automation-author | M-20 | Solo APPROVED reutilizable; DRAFT no ejecutado como confiable |
| `human-approval-gate` | Control de acciones sensibles | qa-lead, workspace-orchestrator | M-17/M-34 | Toda acciÃƒÂ³n externa sensible requiere aprobaciÃƒÂ³n explÃƒÂ­cita |

## 7. Mapa de arquitectura

```mermaid
flowchart TD
  U[Usuario / OpenCode] --> QL[qa-lead]
  QL --> TD[test-designer]
  QL --> RA[risk-analyst]
  QL --> EQ[exploratory-qa]
  QL --> TDA[test-data]
  QL --> TE[test-executor]
  QL --> BA[bug-analyst]
  QL --> QR[qa-reviewer]

  subgraph Skills[OpenCode Skills]
    S1[playwright-qa]
    S2[api-testing]
    S3[pre-flight]
    S4[contract-validation]
    S5[bug-analysis]
    S6[test-design]
    S7[test-data]
    S8[exploratory-testing]
    S9[regression]
    S10[retest]
    S11[error-handling]
  end

  TE --> S1
  TE --> S2
  TE --> S3
  TE --> S4
  BA --> S5
  BA --> S4
  TD --> S6
  TDA --> S7
  EQ --> S8
  QL --> S9
  QL --> S10
  QL --> S4

  subgraph Core[QA Core]
    C1[qa/schema + validate_contracts.py]
    C2[preflight.py]
    C3[render_qa_report.py]
  end

  S3 --> C2
  S4 --> C1
  QL --> C3

  subgraph Runtime[Automation Runtime]
    R1[Runner M-03]
    R2[Healed M-05]
    R3[SQLite M-06]
    R4[Browsers M-07]
    R5[Visual M-08]
    R6[A11y M-09]
    R7[Project Context M-10]
    R8[Skill/Adapter/MCP Base M-11]
  end

  TE --> R1
  R1 --> R2
  R1 --> R3
  R1 --> R4
  R1 --> R5
  R1 --> R6
  R1 --> C1

  subgraph Intelligence[M-12..M-27]
    M12[Memory Store/History]
    M18[Evals]
    M19[Knowledge]
    M20[Automation Registry]
    M21[TraceStore]
    M22[Impact Analyzer]
    M23[Metrics Engine]
    M24[Failure Diagnoser]
    M25[Integration Manager]
    M26[Autonomous Mission Orchestrator]
    M27[QAComposition E2E]
  end

  M22 --> M19
  M22 --> M12
  M23 --> M12
  M24 --> M12
  M27 --> M22
  M27 --> M23
  M27 --> M24
  M27 --> M25
  M27 --> M12
  M27 --> M19
  M27 --> M20
  M27 --> M21
  M27 --> R1
  M26 --> M27
  M26 --> M12
  M26 --> M18
  M26 --> M19
  M26 --> M21
  M26 --> M22
  M26 --> M23
  M26 --> M24
  M26 --> M25
```

## 8. Flujos de colaboraciÃƒÂ³n

```mermaid
sequenceDiagram
  participant U as Usuario
  participant QL as qa-lead
  participant RA as risk-analyst
  participant TD as test-designer
  participant TDA as test-data
  participant TE as test-executor
  participant BA as bug-analyst
  participant QR as qa-reviewer

  U->>QL: Objetivo QA
  QL->>RA: Evaluar riesgo (si aplica)
  QL->>TD: DiseÃƒÂ±ar/ajustar casos
  QL->>TDA: Validar datos
  QL->>TE: Pre-flight + ejecuciÃƒÂ³n + evidencia
  TE-->>QL: Traces/evidencia/estado
  QL->>BA: Clasificar FAILs
  BA-->>QL: Failure/Bug con evidencia
  QL->>QR: RevisiÃƒÂ³n independiente (segÃƒÂºn riesgo)
  QR-->>QL: ACCEPT/CHALLENGE/INSUFFICIENT_EVIDENCE
  QL-->>U: Reporte FAST/DETAIL con evidencia y confianza
```

## 9. Arquitectura propuesta para Dashboard/Workspace (M-32..M-34, diseÃƒÂ±o)

> **No implementado en esta misiÃƒÂ³n.** DiseÃƒÂ±o para evitar segunda lÃƒÂ³gica QA paralela.

### Componentes

- **Frontend (futuro):** app web (React/Next o equivalente) con vistas: Dashboard, Proyectos, Suites/Casos, EjecuciÃƒÂ³n, Evidencias, Agentes/Misiones, Skills, Integraciones, Aprobaciones, Historial/Reportes.
- **Backend/API:** servicio Node/TS o Python FastAPI que expone contratos existentes; **no** reimplementa QA Core.
- **Orquestador de workspace:** invoca `QAComposition`, runner M-03, stores M-12/M-20/M-21, IntegrationManager M-25.
- **Event bus / realtime:** WebSocket/SSE para estados de ejecuciÃƒÂ³n, logs, diagnÃƒÂ³sticos y aprobaciones.
- **AuthZ/AuthN:** RBAC por proyecto (viewer, tester, lead, admin); acciones sensibles requieren aprobaciÃƒÂ³n humana.
- **Storage:** FS local en MVP; interfaz para migrar a DB/object storage.

### Contratos/API sugeridos

- `GET /projects`, `POST /projects`, `GET /projects/:id/context`
- `POST /projects/:id/selection` (M-22)
- `POST /projects/:id/runs` (compose/runner)
- `GET /runs/:id`, `GET /runs/:id/evidence`, `GET /runs/:id/trace`
- `GET /projects/:id/metrics`, `GET /projects/:id/flakiness`
- `GET /integrations`, `POST /integrations/:id/validate`, `POST /integrations/:id/verify`
- `POST /approvals/:id/approve|reject` (humano)
- `GET /skills`, `GET /agents`, `GET /reports/:id`

### Reglas

- UI consume artefactos/contratos existentes (M-01).
- Sin lÃƒÂ³gica QA paralela: decisiones PASS/FAIL/BLOCKED/diagnÃƒÂ³stico vienen de motores existentes.
- Toda acciÃƒÂ³n externa sensible (Jira write, publish, delete) pasa por `human-approval-gate`.
- Aislamiento por proyecto (M-10) obligatorio.
---

## 10. Actualizacion 2026-12-05 - M-29 Observabilidad y M-30 CI/CD

### M-29 Observabilidad (READY LOCAL)

- Capa sobre motores existentes en `automation/observability/`: contratos, store por proyecto, colector, correlador, agregador de metricas, monitor de salud, motor de alertas, tendencias y recomendaciones.
- No ejecuta tests ni decide PASS/FAIL. Metricas por proyecto, mision, agente y automatizacion; flakiness e inconclusos separados.
- Persistencia aislada por proyecto, retencion, paginacion, redaccion de secretos y recuperacion ante corrupcion.
- Contratos `observability-*` en `qa/schema` y registro M-01.
- Integracion real verificada con M-26/M-27 y evidencia persistente en test.

### M-30 Integracion CI/CD (READY LOCAL; CI remoto NOT VERIFIED)

- Capa de integracion en `automation/pipeline/`; **no** crea otro runner, orquestador, motor de metricas ni trazabilidad.
- Cadena: `PROJECT -> PIPELINE -> EVENT -> MISSION -> TASK -> EXECUTION -> EVIDENCE -> RESULT`.
- Reutiliza M-03 Runner, M-27 `composeAndRun`, M-26 mision, M-22 seleccion, M-25 adaptadores y M-29 observabilidad.
- Proveedores: GitHub (HMAC), GitLab (token), local explicito. `verified_remote` nunca se declara sin evidencia.
- Contratos: `PipelineProvider`, `PipelineEvent`, `PipelineExecution`, `PipelinePolicy`, `QualityGate`, `PipelineResult`, `PipelineArtifact`, `PipelineApproval`, `PipelineExecutionHistory`; 9 schemas en `qa/schema`.
- Quality gates con `PASS/FAIL/BLOCKED/ERROR/INCONCLUSIVE/REQUIRES_APPROVAL/CANCELLED` y exit codes 0/1/2/3/4/5/130.
- Reportes JSON/HTML/JUnit reutilizando M-02; artefactos con `exists`/`sha256`.
- Idempotencia, lock por proyecto, reintentos, recuperacion, cancelacion y aprobaciones humanas.
- Seguridad: sin secretos persistidos, comparacion timing-safe, actores/aprobadores autorizados, aislamiento por proyecto.
- Publicacion externa: solo solicitud/aprobacion; no hay adaptador remoto habilitado.

### Reglas de no duplicacion vigentes

- Un solo runner: `automation/runner`.
- Una sola composicion de ejecucion: `QAComposition`/`composeAndRun`.
- Un solo validador de contratos: `qa/schema` + `validate_contracts.py`.
- Un solo modelo de reporte: `qa-report-model`/`render_qa_report.py`.
- M-30 orquesta; no reimplementa.

### Estado remoto

- GitHub Actions: workflow local extendido; **sin run remoto verificado**.
- GitLab CI: proveedor preparado; **sin pipeline remoto**.
- Integraciones externas M-25: **PREPARADAS / NO VERIFICADAS** sin credenciales.
---

## 11. Actualizacion 2026-12-05 - M-31 API central de servicios QA

### M-31 API (READY LOCAL)

- Nueva capa `automation/api/` sobre motores existentes; **no** reimplementa runner, orquestador, metricas ni trazabilidad.
- Servidor HTTP Node stdlib con rutas `/api/v1` versionadas, validacion, errores normalizados, paginacion y filtros.
- Contratos TypeScript de recursos (`ProjectResource`, `MissionResource`, `ExecutionResource`, `AutomationResource`, `MetricsResource`, `EvidenceResource`, `IntegrationResource`, `ApprovalResource`, `PipelineResource`, `EventResource`) y schemas M-01 `api-response`, `api-error`, `api-audit-record`.
- Autenticacion local por API key Bearer (hash SHA-256, sin tokens en claro), roles `viewer/tester/lead/admin` y autorizacion por proyecto.
- Auditoria append-only sin secretos; rate limit; aislamiento horizontal por proyecto.
- Integra M-10, M-20, M-21, M-23, M-25, M-26, M-28, M-29 y M-30.
- SSE sobre el `EventStore` de M-29; no hay bus de eventos paralelo. WebSocket no se implemento por no existir necesidad demostrada.
- OpenAPI 3.1 servido por `GET /api/v1/openapi.json`.

### Limites

- La autenticacion es una base local, no un sistema de identidad empresarial (OIDC/SSO pendiente).
- Sin publicacion externa real (PR comment/commit status/upload remoto); solo solicitud/aprobacion.
- Integraciones M-25 siguen `PREPARADAS / NO VERIFICADAS` sin credenciales reales.
- CI remoto: **NOT VERIFIED**.
- M-32+ (Dashboard/Workspace) no implementados.
---

## 12. Consolidacion de aislamiento del runner (2026-12-05)

- El runner M-03 ahora acota Playwright al ancestro comun de los specs de la corrida (`QAA_TEST_DIR`) en lugar de recorrer todo el repositorio.
- Esto elimina la lectura de directorios runtime creados/borrados por otros tests y la desasociacion de resultados por rutas relativas.
- Los E2E de M-27/M-28/M-30/M-31 reservan puertos entre workers.
- Evidencia: suite completa **367/367 PASS** en serial y **367/367 PASS** en dos corridas paralelas consecutivas; M-31 **36/36**. Sin reduccion de workers ni pruebas desactivadas.
---

## 13. M-32 Dashboard central (2026-12-05)

- **READY LOCAL**: SPA en TypeScript con DOM nativo, CSS propio y servidor estatico Node; sin framework ni bundler.
- Arquitectura: `Dashboard -> QaApiClient v1 -> API M-31 -> servicios QA -> motores existentes`. No hay acceso directo a stores ni logica QA duplicada.
- 22 secciones: resumen, proyectos, misiones, ejecuciones, automatizaciones, agentes, skills/MCP, memoria/conocimiento, EVALS, metricas, observabilidad, trazabilidad, integraciones, CI/CD, presupuestos, aprobaciones, auditoria y configuracion.
- Autenticacion local por API key Bearer en memoria; roles/permisos desde `GET /api/v1/me`; proyecto activo autorizado. **No es SSO empresarial** (M-34).
- SSE reutiliza M-29 mediante `fetch` streaming con Authorization; WebSocket no se usa por falta de necesidad duplex.
- CORS explicito en M-31 para el origen del Dashboard; no se habilita `*`.
- Evidencias de ejecucion se sirven por endpoint acotado de M-31, validando que el artefacto pertenece a la ejecucion y que la ruta esta dentro de roots autorizados.
- Pruebas: **37/37 M-32**; M-31 **37/37**; suite completa **407/407 serial** y **407/407 paralela**.
- Limitaciones: sin OIDC/SSO, sin RBAC persistente, sin publicacion externa y sin M-33 Workspace. CI remoto **NOT VERIFIED**.
---

## 14. M-33 Workspace operativo (2026-12-06)

- **READY LOCAL**, integrado como `#/workspace` de M-32; no es otra aplicacion.
- Consume M-31: misiones/plan/tareas/agentes M-26, eventos SSE M-29, ejecuciones M-30 y trazabilidad M-21.
- Incluye panel de misiones, workbench, espacio de tarea, panel de agentes, actividad en vivo, archivos/evidencias, aprobaciones y resultados.
- Operaciones reales: crear/cancelar mision autorizada, consultar plan/tareas/dependencias/presupuesto, abrir tarea, aprobar/rechazar aprobaciones, reintentar ejecucion M-30.
- No disponible y declarado: pausa/reanudacion de mision, retry de mision M-26 por API, acciones por tarea, configuracion de agentes/skills/MCP y publicacion externa.
- Pruebas: **M-33 10/10**, M-32 38/38, M-31 38/38; suite completa **419/419 serial** y **419/419 paralela**.
- Limitaciones: API key local en memoria, sin SSO/RBAC persistente (M-34), disponibilidad de agentes derivada y CI remoto **NOT VERIFIED**.
---

## 15. M-34 Administracion, seguridad y aprobaciones (2026-12-07)

- **READY LOCAL** para seguridad local; identidad federada **NOT VERIFIED**.
- Capa `automation/security/`: `SecurityService` + `SecurityStore` persistente (JSON con lock y escritura atomica), integrada a M-31.
- Identidad: usuarios, estados ACTIVE/INACTIVE/BLOCKED, passwords scrypt+salt, sesiones Bearer opacas con hash/TTL/revocacion, API keys con hash/roles/proyectos/revocacion y secreto mostrado una sola vez.
- RBAC: roles viewer/tester/lead/admin modificables; permisos explicitos; validacion en servidor; denegacion por defecto; anti-escalamiento; alcance por proyecto.
- Politicas: limites, acciones prohibidas, operaciones con aprobacion, TTL, binding de contenido, self-approval, concurrencia, evidencias, integraciones y publicacion externa.
- Aprobaciones M-34 para operaciones administrativas: binding a operacion/proyecto/payload, vencimiento, consumo unico y revalidacion. Se suman a las de M-26/M-30 sin reemplazarlas.
- Auditoria: `AuditLog` de M-31, eventos persistentes M-34 y espejo en M-29 cuando hay proyecto; correlacion con mision/ejecucion/tarea.
- UI: `#/admin` (usuarios, roles, API keys, sesiones, politicas), `#/security` (resumen, politica, matriz de agentes, eventos) y panel de seguridad en Workspace.
- Seguridad web: Bearer (sin cookies, CSRF no aplica), CORS explicito, limites de entrada, errores sin stack, aislamiento horizontal verificado.
- Pruebas: **M-34 36/36**, M-31 38/38, M-32 38/38, M-33 10/10; suite completa **455/455 serial** y **455/455 paralela**.
- Limitaciones: sin OIDC/SSO/MFA, sin recuperacion de password externa, sin notificaciones de aprobaciones, sin publicacion externa; CI remoto **NOT VERIFIED**.
---

## 16. M-35 Alertas y calidad continua (2026-12-07)

- **READY LOCAL** para deteccion, persistencia, gestion y trazabilidad locales.
- Un solo motor: M-29 `AlertEngine` extendido; M-35 coordina datos de M-23/M-26/M-28/M-29/M-30/M-21 y no crea otro motor de metricas/eventos/alertas.
- Reglas persistentes y configurables (`alert-rules.json`), con umbral, severidad, alcance, canales/acciones declarados y activacion/desactivacion.
- Alertas con dedupe, agrupacion, severidades, owner, historial, correlacion mision/ejecucion/traza y estados OPEN/ACKNOWLEDGED/RESOLVED/DISMISSED.
- Acciones controladas: crear mision de investigacion, solicitar analisis, generar informe, recomendar ejecucion y notificar. Las sensibles pasan por politica M-34; no hay acciones destructivas automaticas.
- Notificaciones: IN_APP y SSE reales; EMAIL/WEBHOOK preparados pero NO CONFIGURADOS/NO VERIFICADOS.
- UI: `#/quality` (alertas, reglas, grupos, acciones, notificaciones, SSE) y panel de alertas por mision en Workspace.
- Pruebas: **M-35 29/29**; suite completa **484/484 serial** y **484/484 paralela**.
- Limitaciones: sin scheduler periodico, sin canales externos de notificacion ni integracion con incidentes externos; CI remoto **NOT VERIFIED**.
---

## 17. M-36 Evaluacion continua y expansion multiagente (2026-12-08)

- **READY LOCAL** para evaluacion determinista y catalogo expandido; calidad conductual LLM completa queda limitada por ausencia de runtime de modelo.
- `automation/evaluation/`: versiones por hash, datasets versionados, runs persistentes por proyecto, metricas con evidencia, evaluador independiente, comparacion, historial/tendencia, propuestas de mejora, candidata, recomendacion y apply/rollback bajo M-34.
- Catalogo: 16 agentes y 17 skills. Ocho especialidades nuevas: requirements-analyst, test-strategist, api-test-designer, root-cause-analyst, security-analyst, accessibility-specialist, performance-analyst, evidence-auditor. Seis skills nuevas.
- M-26 mantiene prioridad de agentes core cuando no se exige una skill nueva; las nuevas especialidades se seleccionan por skill verificable.
- API `#/agent-evaluation` en M-32; permisos `agent-eval:read|run|manage|approve`; apply/rollback pasan por politicas y aprobaciones M-34.
- K0lmenIA Pro no estaba disponible: 111 definiciones **NO VERIFICADAS**. Web/repo publico observado: 12/13 agentes MIT, discrepante con 28 mencionados; se documenta sin inventar.
- Pruebas: **M-36 22/22**; suite completa **506/506 serial** y **506/506 paralela**. Contratos 59/59, health check OK, demos/matriz PASS.
- Limitaciones: sin OIDC/SSO/MFA, sin canales externos M-35, sin runtime LLM libre y CI remoto **NOT VERIFIED**.
---

## 18. M-37 Auditoria, trazabilidad y cumplimiento (2026-12-08)

- Capa `automation/audit/` sobre M-21/M-29/M-30/M-31/M-34/M-36; sin motores duplicados.
- Inventario de evidencia con SHA-256/tamaño/integridad; detecta MISSING/MODIFIED/DUPLICATE/INCONSISTENT.
- Paquetes por proyecto/release/mision/ejecucion/periodo/requisito/evaluacion/incidencia con secciones, hallazgos, vacios, controles, manifiesto y cadena de hashes; export JSON/Markdown.
- Controles configurables ISO 29119, ISO 27001, SOC 2, PCI DSS, IEC 62304 y OWASP; estados de evidencia/brecha/responsable. Sin certificaciones.
- Retencion configurable sin borrado automatico; access log append-only; recuperacion de corrupcion con backup.
- Agente `evidence-auditor` ampliado, no duplicado.
- Pruebas: **M-37 21/21**; suite completa **527/527 serial** y **527/527 paralela**.
- Limitaciones: sin firma digital/custodia de claves, sin certificacion externa, sin publicacion externa, CI remoto **NOT VERIFIED**.