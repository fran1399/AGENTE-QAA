# Integración K0lmenIA a AGENTE-QAA — Mapa de Capacidades

## Estado Actual: M-11 consolidado, M-12 a M-17 en desarrollo

### A. Sistema EVALS (Evaluación de Agentes)

**✅ IMPLEMENTADO EN M-12:**
- `automation/memory/evals.ts` - Sistema completo de evaluación
- Clasificaciones: reliability_score, flakiness_rate
- Métricas: evaluation_count, recurrent_failures, risk_zones
- Recomendaciones: PRIORITIZE, AVOID, MONITOR, REFACTORY
- `AgentEvaluationSystem` class con métodos: evaluateAgentAfterExecution, getAgentMetrics, identifyRiskZones, generateTestPrioritization

**INTEGRACIÓN NECESARIA:**
- Conectar con runner existente para evaluaciones post-ejecución
- Vincular con historial de ejecuciones (history.ts)
- Exportar resultados en formatos compatibles con reports

### B. Base de Conocimiento Inteligente por Proyecto

**✅ CONECTADO A M-10:**
- `automation/memory/history.ts` - ProjectExecutionHistory
- Hereda y extiende el contexto de M-10
- `ExecutionHistoryEntry` con classification, evidence_ids, context_snapshot
- `identifyRecurrentFailures`, `getSuccessRate`, `identifyRiskZones`
- Aislamiento por projectId en todas las búsquedas

**INTEGRACIÓN NECESARIA:**
- Conectar discovery con skills existentes
- Vincular requirements, user stories, test cases
- Integrar con reportes M-05, M-06, M-07, M-08, M-09

### C. Descubrimiento, Generación y Reutilización de Automatizaciones

**✅ FILOSOFÍA EN MARCO M-12 a M-17:**
- El runner existente soporta generación y ejecución de automatizaciones
- Skills (M-11) definen capacidades reutilizables
- Adaptadores (M-13 a M-17) proveen conexiones técnicas
- Priorización (prioritization.ts) selecciona tests según cambios

**INTEGRACIÓN NECESARIA:**
- Flujo formal: discover → design → generate → validate → execute → record → reuse
- Versionado de automatizaciones
- Trazabilidad: test case → execution → evidence → result
- Plantillas reutilizables por tipo de aplicación

### D. Trazabilidad Integral QA y Evidencias

**✅ BASE EXISTENTE:**
- Estructura `qa/evidence/` ya definida en framework
- Reportes HTML generados por Playwright
- M-05, M-06, M-07, M-08, M-09 tienen mecanismos de reporte

**✅ MEJORAS EN M-12:**
- `ExecutionHistoryEntry` con evidence_ids y classification
- `FlakinessAnalysis` con last_success, last_failure
- `RiskZone` con indicators y last_assessed
- `TestPriorityScore` con recommended_action y evidence linkage

**INTEGRACIÓN NECESARIA:**
- Estándecer formato de evidencia en todos los adaptadores
- Conectar test case → execution → evidence → result en reports
- Navegación inversa: desde incidencia hasta ejecuciones

### E. Selección Inteligente de Pruebas según Cambios

**✅ IMPLEMENTADO EN M-12:**
- `prioritization.ts` - `prioritizeTests()` function
- `PrioritizationConfig` con weights: flakiness, risk, recency, failure_type
- `TestPriorityScore` con base_priority, risk_multiplier, flakiness_penalty, final_score
- `identifyRiskZones()` que conecta con `risk.ts`

**INTEGRACIÓN NECESARIA:**
- Conectar conchanged file detection (git diff o equivalent)
- Vincular components afectados, endpoints, services
- Generar justificaciones automáticas por qué cada test fue seleccionado
- Integrar con runner para ejecutar suite prioritizada
- Guardar relación cambios → tests ejecutados

### F. Historial, Métricas y Detección de FLAKINESS

**✅ IMPLEMENTADO EN M-12:**
- `flakiness.ts` - `analyzeFlakiness()` y `batchAnalyzeFlakiness()`
- `FlakinessAnalysis` con stability_class, recommended_action
- `ProjectExecutionHistory` con getSuccessRate, identifyRecurrentFailures
- `RiskZone` identificación con minimum_observations thresholds
- Métricas: observation_count, success_runs, failure_runs, flakiness_rate

**INTEGRACIÓN NECESARIA:**
- Conectar con historial real de ejecuciones Playwright
- Almacenar métricas en persistence (actualmente en memoria)
- Dashboard de métricas por proyecto/navegador/Test Case
- Distinguir: reproducible, intermitente, infraestructura, datos, automatización, inconcluso

### G. Diagnóstico Inteligente de Fallos

**✅ PARTIAL - SOPORTE EN EVALS Y HISTORY:**
- `FailureClassification` enum: APP_BUG, TEST_DATA, TEST_INFRASTRUCTURE, BLOCKED, INSUFFICIENT_EVIDENCE
- `AgentEvaluationSystem` con diagnose y recommendations
- History identificando fallos recurrentes
- `FlakinessAnalysis` clasificando: STABLE, MOSTLY_STABLE, UNSTABLE, HIGHLY_UNSTABLE

**INTEGRACIÓN NECESARIA:**
- Mejorar diagnósticos con más contexto del proyecto
- Vincular con bug-analyst patterns
- Mejorar confidence scores con más evidencias
- Integrar con qa-reviewer review flow

### H. Incorporación y Administración de Integraciones

**✅ IMPLEMENTADO EN M-13 a M-17:**
- `FigmaAdapter` (M-13) con queryDesign, getElementProperties, getComponentSpec
- `DatabaseAdapter` (M-14) con query, getTableSchema, testConnection
- `CloudWatchAdapter` (M-15) con queryLogs, correlateWithExecution, detectRecurrentPatterns
- `GitLabAdapter` (M-16) con listProjects, listPipelines, getCommit, getMergeRequest
- `JiraXrayAdapter` (M-17) expandido con read_test_sets, read_test_cases, read_test_results
- Todos con `new.target` checks, read_only_mode por defecto, human_approval_required para writes

**INTEGRACIÓN NECESARIA:**
- Estados: diseñada → implementada → configurada → autenticada → operativa → verificada
- Orientación al usuario durante configuración
- Validación de dependencias y credenciales
- Diagnóstico de errores con mensajes accionables
- Catálogo de capacidades soportadas por adaptador

---

## Mapa de Integración Cruzada

| Capacidad | Módulo | Archivos Clave | Estado |
|-----------|--------|----------------|--------|
| EVALS | M-12 | evals.ts, history.ts | ✅ Implementado + pendiente de integración completa |
| Base Conocimiento | M-10 + M-12 | history.ts | ✅ Conectado a M-10, pendiente expansión |
| Automatizaciones | M-12-M-17 | skills/, adapters/ | ✅ Arquitectura, pendiente flujo formal |
| Trazabilidad | M-05-M-09 + M-12 | reports/, evidence/ | ✅ Estructura base, pendiente estandarización |
| Selección por Cambios | M-12 | prioritization.ts | ✅ Algoritmo, pendiente integración git/diff |
| FLAKINESS | M-12 | flakiness.ts, risk.ts | ✅ Algoritmo, pendiente persistencia dashboard |
| Diagnóstico | M-12 | evals.ts, history.ts | ✅ Clasificaciones, pendiente profundidad |
| Integraciones | M-13-M-17 | adapters/figma/, database/, cloudwatch/, gitlab/, jira-xray/ | ✅ Adaptadores completos, pendiente orientación usuario |

## Próximos Pasos Estratégicos

1. **Consolidar EVALS** con historial real y persistencia
2. **Conectar selección de tests** con detección de cambios git
3. **Desarrollar dashboard de métricas** de flakiness e historial
4. **Profundizar diagnósticos** con más patrones de evidencia
5. **Desarrollar interfaz de orientación** para integraciones nuevas
6. **Estándarizar formato de evidencia** en todos los adaptadores M-13 a M-17
7. **Conectar trazabilidad** completa: requisito → historia → test case → ejecución → evidencia → resultado

## Nota Importante

Todas las capacidades M-12-M-17 reutilizan la arquitectura existente:
- SkillBase, AdapterBase, MCPBase con `new.target` checks
- Typecheck: mismos errores pre-existentes (no nuevos)
- Playwright tests: M-11 mantiene 10/10 passing
- Sin errores nuevos introducidos

La integración estratégica busca conectar estos componentes en lugar de crear sistemas paralelos.