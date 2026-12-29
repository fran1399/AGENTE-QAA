# QAANTERA Consolidation Audit (M-45.0)

**Auditoria de solo lectura** · 2026-12-14 · Alcance: M-01 → M-44.1
**Metodo:** inspeccion de codigo, rutas, tests y documentacion del repositorio; resultados
de suites ya ejecutados en M-42.4/M-43/M-44/M-44.1 (sin re-ejecutar suites en esta auditoria;
en particular **no** se re-ejecuto la paralela autonoma por la degradacion del proveedor).

## 1. Estado ejecutivo

QANTERA es funcionalmente **completo en local** en sus tres modos (manual, visual y
autonomo), con una suite serial limpia de **614/614 PASS** (2026-12-14, M-44.1) y una
paralela que solo falla por latencia del proveedor LLM gratuito bajo carga.
El bloqueo para declararlo candidato **no es de funcionalidad**: es de
**trazabilidad de version** (292 entradas sin commitear; ultimo commit `5a61b01`,
anterior a M-04), **validacion externa** (KMS/IdP/conectores/CI/TLS real: todo
`NOT VERIFIED`) y una **desconexion de despliegue** (el CLI de la API no cablea M-30).
Hay duplicacion muerta acotada (adaptadores M-11 vs M-13) y una contradiccion viva
(`missionOperations.run=false` frente al endpoint real de M-41.1).

**Recomendacion final: `PARTIAL`** — solido en local, aun no candidato hasta cerrar
las acciones P0 de la seccion 11.

## 2. Matriz M-01 → M-44 (estado y evidencia)

Leyenda: RL = READY LOCAL (historico, dentro de la suite actual) · PC = comprobado en esta auditoria por codigo/tests · EVP = external validation pending.

| Modulo | Estado real | Evidencia |
|---|---|---|
| M-01 Contratos QA Core (Python) | RL | `qa/schema/`, `qa/tools/validate_contracts.py`, tests Python en CI |
| M-02 Reportes runner | RL | `automation/runner/report.ts`, `runner.infra.spec` |
| M-03 Runner Playwright | RL | `runner/runner.ts`, demos `suite:demo-*` PASS en suite |
| M-04/M-05 Auto-healing | RL | `runner/healed.ts`, specs heal-demo |
| M-06 SQLite adapter (data verification) | RL | `sqlite-adapter.ts`, 25+ tests |
| M-07 Matriz de navegadores | RL (flaky en paralela) | `browsers.spec.ts`; teardown Firefox >30s bajo carga |
| M-08 Visual comparison/baselines | RL | `visual-comparison.spec`, `baseline-manager` |
| M-09 Accesibilidad | RL | `accessibility.ts`, tests unit+integration |
| M-10 Contexto de proyectos | RL | `runner/project-context.ts`; aislamiento verificado en suites |
| M-11 Skills/adaptadores base | RL con duplicacion (ver §6) | `runner/skill-base.ts`, `adapters/` |
| M-12 Memoria persistente | RL | `memory/store.ts` (unico store; 24 instanciaciones por proyecto) |
| M-13 Adaptadores — **muertos** | Implementado pero **no conectado** | `adapters/<n>/<n>.ts` sin importadores (ver §6) |
| M-17 Skill Jira/Xray | RL (definicion) | `runner/skills/jira-xray.ts` usa adaptador plano |
| M-18/M-19 Knowledge | RL | `memory/knowledge.ts`; aprendizaje API no expuesto por diseno (operaciones `available:false`) |
| M-20 Registro de automatizaciones | RL | `automation/registry.ts` (3 importadores, vivo via M-28) |
| M-21 Trazabilidad | RL | `traceability/trace-store.ts`, vista Traceability |
| M-22 Seleccion por impacto | RL | `selection/` |
| M-23 Metricas | RL | `metrics/metrics-engine` via `metricsProject()` |
| M-24 Diagnostico de fallos | RL | `diagnosis/` |
| M-25 Integraciones (manager) | RL (sin red) | `integration-manager.ts` **no instancia adaptadores**; descriptores inline |
| M-26 Orquestador autonomo | RL | `orchestration/`; misiones reales en suite |
| M-27 Runner E2E (CLI) | RL | `createRunnerCliExecutor`; E2E real `m27-e2e-real-runner` |
| M-28 Generacion de automatizaciones | RL | `automation/m28-*`; discover/design/approve/generate/validate/execute |
| M-29 Observabilidad | RL con desconexion parcial | `observability/`; **tendencias M-29 en cero** en Insights (las ejecuciones pipeline no emiten eventos M-29 de caso) |
| M-30 Pipeline CI/CD local | RL local; **remoto NOT VERIFIED** | `pipeline/`; workflow GH Actions nunca ejecutado (sin push) |
| M-31 API central | RL | ~216 patrones de ruta en `api-server.ts`; OpenAPI generado desde rutas |
| M-32 Dashboard | RL | 28 rutas (incl. Studio/Insights); CSP/headers verificados |
| M-33 Workspace | RL con botones deshabilitados honestos | pause/resume/retry deshabilitados por `missionOperations` |
| M-34 Seguridad/admin | RL | `security/`; sesiones, RBAC, politicas, aprobaciones |
| M-35 Alertas/calidad continua | RL | `quality/continuous-quality-service.ts` (motor unico) |
| M-36 Evaluacion de agentes | RL | `evaluation/` + vista Agent evaluation |
| M-37 Auditoria/trazabilidad extendida | RL | `audit/`; paquetes, cadena, retencion |
| M-38 Enterprise (10 conectores) | RL local; **externo NOT VERIFIED** | `enterprise-service.ts`; probes TCP/HTTP con timeout/reintentos; vault AES-256-GCM |
| M-39 Hardening (claves/OIDC/CSP) | RL local; externo pendiente | `key-provider.ts`, `oidc-validator.ts` (base) |
| M-40/40.5 Validacion operativa/visual | RL | docs M40-*; 24 rutas auditadas en su momento |
| M-41 Centro de control + runtime | RL | `agent-runtime.ts`; manual/visual/autonomo reales |
| M-41.1 Integracion executor | RL | `AgentRuntimeTaskExecutor`; test PASS |
| M-41.2 Autonomia real | RL (flaky por latencia LLM) | PASS aislado y en serial M-44.1 |
| M-41.3.1 Cierre autonomia | RL | `docs/archive/missions/M-41-M-54/M41.3.1-FINAL-REPORT.md` |
| M-42 Identidad QANTERA | RL | login/header/titulo; tagline |
| M-42.1 Aplicaciones/entornos | RL | `catalog/visual-catalog.ts` + vista; 6/6 |
| M-42.2 Proyectos dinamicos | RL | binding en `registry.json` + M-10; 6/6 |
| M-42.3 Suites/casos/ejecucion visual | RL | `catalog/test-management.ts`; 5/5 + ejecucion real |
| M-42.4 Insights & operaciones | RL | `GET /insights` + vista; 4/4 |
| M-43 Enterprise Readiness | **READY LOCAL + EVP** | revocacion de claves, OIDC PKCE cliente, TLS opcional, backup/restore; KMS/IdP/conectores/CI externos pendientes |
| M-44 Productization (Studio/inteligencia) | **PARTIAL** | Implementado y 5/5; cierre bloqueado por latencia del proveedor en paralela autonoma (ver §8) |
| M-44.1 Recuperacion proveedor | **PARTIAL** → cuota recuperada, autonomos aislados PASS, serial 614/614 PASS; paralela pendiente por degradacion (330s/llamada) | Este informe + `M44-VALIDATION.md` |

## 3. Arquitectura real y dependencias

```
Browser ──► Dashboard estatico (CSP) ──► API M-31 (Bearer/sesion, RBAC, auditoria)
                                              │
        ┌──────────────┬───────────────┬──────┴──────────────┬────────────────┐
     M-26 misiones   M-30 pipeline   M-34 seguridad      M-35/36/37      M-42.x gestion
     (AgentRuntime   (policies→     (sesiones/keys/     (calidad/eval/  (catalogo, proyectos
      OpenCode CLI)   compose→M-27)  politicas)          auditoria)     dinamicos, suites,
        │                │                                               insights M-44)
        └────── OpenCode CLI (modelos free/proveedor) ──────┘
Stores (archivos por proyecto): memory (M-12/19), trace (M-21), observability (M-29),
  automation (M-20/28), missions (M-26), pipeline store (M-30), catalog/test-management (M-42),
  security (M-34), enterprise vault+keys (M-38/39), agent-runtime (M-41)
Python (QA Core): contratos JSON-schema + preflight + generadores de reporte (`qa/tools`), tests separados en CI.
```

- **Dependencia critica externa unica**: OpenCode CLI + proveedor de modelos para todo el
  modo autonomo/manual-agent. Sin proveedor valido y con cuota, esos flujos degradan a
  `FAILED/BLOCKED` honestos (no PASS simulados).
- **Desconexion de despliegue (alta)**: `automation/api/cli.ts` construye `QaApiServer`
  **sin** `PipelineService`; en ese modo standalone `POST /executions` responde 503.
  Las ejecuciones reales existen solo cuando un host compone API+pipeline (harnesses de test).
- **Python/TS dual**: por diseno (gobernanza vs runtime), pero duplica superficie de CI.
- Multiinstancia: stores de archivos sin locks inter-proceso → una instancia por root.

## 4. Inventario de agentes y Skills

**Agentes (16)** en `.opencode/agents/`: `qa-lead` (primary) + 15 subagents
(accessibility-specialist, api-test-designer, bug-analyst, evidence-auditor, exploratory-qa,
performance-analyst, qa-reviewer, requirements-analyst, risk-analyst, root-cause-analyst,
security-analyst, test-data, test-designer, test-executor, test-strategist).
Modelos: 12× `nemotron-3.5-super-vl-free`, 3× `mimo-v2.6-flash-free`, 1× `longcat-2.5-preview-free` (qa-reviewer).
Sin duplicados de nombre; `qa-lead` centraliza coordinacion en planner/selector.

- **Capacidades declaradas no ejercidas por la UI**: configure/activate/deactivate de
  agentes y skills estan honestamente `available:false` (catalogo estatico).
- **Responsabilidades solapadas menores**: bug-analyst vs root-cause-analyst (clasificar
  vs causa raiz) y test-designer vs test-strategist (disenar casos vs estrategia) se
  distinguen en prompt, pero ambos pares pueden solaparse en misiones genericas;
  el selector M-26 desempata por work_type/skill, no por prohibicion.

**Skills (17)** en `.opencode/skills/` (17 `SKILL.md`): accessibility-testing, api-testing,
bug-analysis, contract-validation, error-handling, exploratory-testing, performance-testing,
playwright-qa, pre-flight, regression, requirements-analysis, retest, root-cause-analysis,
security-testing, test-data, test-design, test-strategy.

- **Referencias explicitas en prompts de agentes**: 9/17 referenciadas por nombre en
  `.opencode/agents/*.md`. Con **0 referencias**: `accessibility-testing`, `error-handling`,
  `exploratory-testing`, `performance-testing`, `requirements-analysis`,
  `root-cause-analysis`, `security-testing`, `test-strategy`.
  Matiz: OpenCode descubre skills por directorio (tool `skill`), asi que no estan
  "desconectadas" del runtime; lo que falta es guia de uso en los prompts (p. ej.
  `accessibility-specialist.md` ni menciona la palabra "skill"). Clasificacion:
  **implementadas, descubribles, pero huerfanas de instruccion** (deuda media).
- Sin duplicados de nombre de skill; `test-data` existe como agente **y** como skill
  (conceptos distintos, mismo slug: friccion menor de navegacion).

## 5. Funcionalidades operativas y desconectadas

| Funcion | Estado | Nota |
|---|---|---|
| Manual (prompt→agente real→historial) | **Validado localmente** | Centro de control; PASS aislado y serial |
| Visual (proyecto→app→entorno→suite→caso→ejecucion→evidencia) | **Validado localmente** | M-42.x; ejecucion Chromium real |
| Autonomo (objetivo→plan→delegacion→resultado) | **Validado localmente** salvo latencia | PASS aislado/serial; timeouts 120s en paralela bajo carga |
| Studio (planes/requisitos/plantillas/datasets/defectos) | **Validado localmente** | M-44 tests 1–3,5 |
| Insights (metricas/tendencias/flakiness) | **Conectado pero datos M-29 en cero** | Totales salen de M-30 (OK); puntos de tendencia M-29 sin eventos de ejecucion |
| Agentes (catalogo/disponibilidad/sesiones) | **Validado localmente** | Runtime con sesion/salida/cancelar (M-42.4) |
| Skills (registro/uso) | **Implementado, uso guiado parcial** | 8/17 sin referencia en agentes |
| Workspace pause/resume/retry/run | **Desconectado (honesto)** | Botones deshabilitados; `run:false` ademas **contradice** el endpoint real `missions/run` (M-41.1) — deuda de informacion |
| MCP | **Implementado pero no conectado** | Solo lectura de `opencode.json`; sin servidores concretos (decision M-39) |
| Ejecucion via CLI standalone de API | **Desconectado** | Sin pipeline cableado → 503 (documentado en M43-DEPLOYMENT) |
| Conectores Enterprise (10) | **Implementado, no validado externamente** | Probes reales locales; github-actions con probe solo-local |
| SSO/OIDC/MFA interactivo | **No implementado (solo libreria)** | Flujo cliente PKCE probado localmente; sin endpoints de login |
| KMS/HSM externo | **No implementado** | Interfaz lista; unico proveedor local/ENV |
| TLS en proceso | **Implementado, no configurado por defecto** | Requiere cert real disponible |

## 6. Duplicaciones y deuda tecnica

1. **Adaptadores duplicados (media)**: coexisten `adapters/<n>.ts` (M-11, ~5–7KB, contrato)
   y `adapters/<n>/<n>.ts` (M-13, ~1.4KB) para cloudwatch/database/figma/gitlab, mas
   `index.ts` re-export. Verificado: `IntegrationManager` **no instancia ninguna clase
   adaptadora** (descriptores inline + probes propios en enterprise-service); el unico
   importador de clases adaptadoras es `m11-skills.spec.ts` y la skill jira-xray (plano).
   Los M-13 anidados no tienen importadores → codigo muerto probable.
2. **Skill Jira/Xray (M-17) vs adaptador plano**: `runner/skills/jira-xray.ts` importa el
   adaptador plano; el catalogo enterprise jira-xray es otra capa (probe HTTP). Tres
   superficies para un conector (skill, adaptador, conector enterprise) sin consolidar.
3. **`missionOperations` desactualizado (media)**: `run.available=false` con razon
   "se realiza por el pipeline M-30" es falso desde M-41.1 (`POST .../missions/:id/run`
   existe y se usa desde Centro de control). La UI de Workspace cree este mapa.
4. **Doble stack Python/TS (baja, por diseno)**: contratos/preflight Python + runtime TS;
   CI debe correr ambos mundos (ya lo hace el workflow).
5. **Stores de archivos por proyecto (baja)**: `PersistentMemoryStore` se instancia 24
   veces (por proyecto/servicio) — correcto por aislamiento, pero sin locks multi-proceso.
6. **TODO/FIXME**: 33 menciones en `automation/**/*.ts` (inventario no clasificado).
7. **Doble almacen visual**: `catalog.json` (M-42.1) y `test-management.json` (M-42.3)
   separados por dominio — justificable, pero dos escritores atomicos propios en vez de
   un helper comun.

## 7. Seguridad y riesgos

**Controles reales verificados por tests:** RBAC por ruta + politicas M-34 (deny/approval),
aislamiento por proyecto (403/404 cross-project), sesiones M-34 con TTL/revocacion,
claves API solo hash, vault AES-256-GCM con rotacion y revocacion guardada (M-43),
headers nosniff/frame/CSP/permissions-policy + HSTS solo en TLS, CORS allow-list,
rate limiting, auditoria por request + cadena M-37, spawn sin shell, scrubbing de
entorno del runtime (M-43), traversal contenido (evidencias roots, dashboard 404,
specs relativas sin `..`), `npm audit` = **0 vulnerabilidades** (2026-12-10).

**Riesgos abiertos:**
- **Sin sandbox de SO** para agentes (corren como el usuario del proceso; solo allowlist
  de herramientas OpenCode + scrub). Docker ausente en el entorno auditado.
- **Token del Dashboard solo en memoria** (CSP mitiga XSS, no lo elimina).
- **Proveedor LLM = punto unico de fallo** de autonomia/manual (cuota/latencia free-tier;
  hoy degradado a ~330s/llamada tras uso intensivo).
- **Secretos del host**: fuera del env del agente (M-43) siguen accesibles via archivos
  para cualquier agente con tool de lectura/shell permitido por su prompt.
- **Sin CI remoto** no hay verificacion limpia fuera de esta maquina.
- `github-actions` probe `success:true` local: riesgo de lectura optimista si alguien
  interpreta el estado sin la nota de verificacion (el estado queda `NOT_VERIFIED`, correcto).

## 8. Estado de pruebas y CI

- Inventario: **54 archivos spec**, ~631 declaraciones `test(` (614 tests ejecutables
  reportados por Playwright; la diferencia son parametrizados/condicionales).
- **Ultima serial limpia: 614/614 PASS** (M-44.1, 2026-12-14, 12.4m) — incluye autonomo real.
- **Ultima paralela: 611 PASS, 2 FAIL, 1 DID NOT RUN** (M-44.1, 2 intentos identicos):
  fallos solo en `m41.2` y `m42.4` t3 por timeout de tarea LLM de 120s bajo carga
  (`TEST_INFRASTRUCTURE`, evidencia en artefactos). No re-ejecutada en esta auditoria
  por degradacion del proveedor (Fase 5 de la auditoria lo prohibia expresamente).
- **Flakiness conocida**: matrices Firefox/WebKit en paralela (teardown >30s, M-07/M30.12,
  historico desde M-37), latencia LLM en autonomos bajo contencion, ejecuciones reales
  lentas en serial extensa ocasionales (M-42.3/42.4, reproducidas PASS aisladas).
- **Dependientes de proveedor externo**: `m41.2`, `m41-control-center` (parcial),
  `m42.4` t3/t4 — unico bloqueador de "paralela limpia" hoy.
- **CI remoto: NOT VERIFIED.** Workflow local presente y mejorado en M-43
  (builds + audit), pero ningun run remoto (sin push autorizado). El arbol completo
  M-04→M-44 esta **sin commitear** (292 entradas `git status`; HEAD = `5a61b01`).

## 9. Integraciones externas pendientes

| Integracion | Estado |
|---|---|
| KMS/HSM externo | Interfaz lista; sin proveedor real (local/ENV unico verificado) |
| IdP OIDC + MFA interactivo | Libreria cliente PKCE probada en local; sin IdP, sin endpoints de login |
| 10 conectores Enterprise | Codigo+probes reales; ninguno autenticado contra servicio real |
| Certificado TLS de CA + proxy | Soporte TLS en proceso; sin cert ni proxy desplegados |
| CI remoto (GitHub Actions) | Workflow listo; nunca ejecutado en remoto |
| Proveedor LLM de pago | Free-tier degradado; DeepSeek guardado invalido (401, 2026-12-10) |
| MCP servidores concretos | Inexistentes por decision (solo lectura de config) |

## 10. Problemas por severidad

**Criticos**
1. Sin baseline versionada: 292 cambios sin commitear desde M-04; no hay artefacto
   candidato reproducible ni rollback posible mas alla del working tree.
2. Sin validacion externa alguna (CI/KMS/IdP/conectores/TLS real): "candidato" seria
   una afirmacion sin evidencia fuera de esta maquina.

**Altos**
3. Desconexion de despliegue: el CLI de API no cablea M-30 (ejecuciones 503 standalone).
4. Paralela no limpia por latencia LLM (dependencia externa; timeouts 120s de tarea).
5. Sin sandbox de SO para agentes con shell/herramientas.

**Medios**
6. Adaptadores duplicados M-11 vs M-13 y superficies triples de Jira (skill/adaptador/conector).
7. `missionOperations.run=false` falso desde M-41.1 (Workspace no puede lanzar desde ahi).
8. Tendencias M-29 en cero en Insights (M-30 no emite eventos de caso a M-29).
9. 8/17 skills sin referencia en prompts de agentes (huerfanas de guia).
10. Documentacion dispersa: informes finales en raiz (`docs/archive/missions/M-21-M-30/M29_FINAL_REPORT.md`…) y en
    `docs/`; **sin informes dedicados M-42/M-42.1/M-42.2** en `docs/` (solo ESTADO/ROADMAP).

**Bajos**
11. 33 TODO/FIXME sin clasificar; CSP Dashboard con `connect-src` loopback (ajustar detras de proxy).
12. `test-data` como nombre de agente y de skill a la vez.
13. `github-actions` probe siempre `success` local (estado final correcto `NOT_VERIFIED`).

## 11. Acciones priorizadas hacia version candidata

1. **P0 — Versionar**: commit(s) por hitos M-04→M-44.1 con el arbol actual verde en serial;
   tag candidato tras CI remoto. Sin esto no hay candidato auditable.
2. **P0 — CI remoto**: push autorizado → run verde del workflow (builds/audit/tests/demos)
   con artefactos; solo entonces "CI verificado".
3. **P0 — Cablear pipeline en el CLI de API** (componer `PipelineService` desde config)
   o documentar/embpaquetar el host compuesto como entrypoint unico de despliegue.
4. **P1 — Paralela limpia**: proveedor LLM con cuota/latencia estables (o mix de modelos
   con limites de tarea revisados por diseño, no por timeout de test) y repetir paralela.
5. **P1 — Sandbox de runtime**: contenedor/VM por ejecucion de agente (Docker hoy ausente)
   con limites CPU/memoria/red y jail de filesystem; scrubbing se mantiene como capa extra.
6. **P1 — Externos minimos**: un KMS real, un IdP OIDC real (con endpoints de login) y
   2–3 conectores autenticados con evidencia (empezar por github-actions contra el repo
   real y jira-xray en tenant de prueba).
7. **P2 — Higiene**: eliminar adaptadores M-13 muertos o consolidar con los planos;
   corregir `missionOperations.run`; emitir eventos M-29 desde M-30 para tendencias reales;
   referenciar las 8 skills huerfanas en los agentes dueños o retirarlas; unificar informes
   finales en `docs/`.
8. **P2 — TLS real**: cert de CA + proxy del ejemplo M-43 y CSP acorde al origen desplegado.

## 12. Recomendacion final

**`PARTIAL`** — QANTERA esta funcionalmente completo y verificado en local
(serial limpia 614/614, autonomos reales PASS aislados), pero **no** es candidato aun:
falta la baseline versionada + CI remoto (P0), el cableado de pipeline en despliegue
standalone, una paralela limpia sin timeouts LLM y cualquier validacion externa
(KMS/IdP/conectores/TLS real). Cerradas las acciones P0–P1 de la seccion 11, la
clasificacion razonable siguiente seria **READY FOR CANDIDATE** (nunca `PRODUCTION READY`
sin validacion independiente y despliegue real autorizado).

---
*Auditoria de solo lectura: no se modifico codigo ni configuracion, no se re-ejecutaron
suites, no se consumio cuota LLM (solo lectura de artefactos e informes previos) y no se
iniciaron funcionalidades M-45.*
