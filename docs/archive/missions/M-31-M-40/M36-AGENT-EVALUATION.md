# M-36 - Evaluacion continua de agentes y Skills

Estado: **READY LOCAL** para evaluacion determinista y gestionada. La generacion LLM conductual sin artefacto queda **INCONCLUSIVE** (no se simula).

## Arquitectura

```
API M-31 -> EvaluationService (M-36)
  -> EvaluationStore persistente
  -> definiciones reales .opencode/agents + .opencode/skills
  -> reglas deterministas de evidencia
  -> M-26 catalogo de capacidades
  -> M-34 para aplicar mejoras/rollback
Dashboard M-32 -> #/agent-evaluation
```

## Contratos

`AgentVersionRecord`, `EvalDataset`, `EvalCase`, `EvalRun`, `EvalMetrics`, `EvalCaseResult`, `ImprovementProposal`, `EvaluationState` en `automation/evaluation/evaluation-contracts.ts`.

## Datasets y metricas

- Dataset versionado con casos `POSITIVE`, `NEGATIVE`, `BOUNDARY`, `ADVERSARIAL`, `REGRESSION`.
- Cada caso declara entrada, expectativas, criterios de aceptacion, peso y tags.
- Metricas calculadas sobre resultados reales: accuracy, instruction compliance, result quality, tool usage, evidence quality, traceability, error detection, falsos positivos/negativos, security, consistency, duracion, budget units y success rate.
- Sin casos decisivos: `INCONCLUSIVE`; nunca PASS por finalizar sin error.

## Evaluador independiente

Las reglas deterministas las ejecuta M-36, no el agente evaluado. Cada run declara `independent: true`, `agent_self_evaluation: false`, metodo, cantidad de reglas, confianza y justificacion. Un bajo numero de casos decisivos baja la confianza. Una salida conductual sin artefacto no se inventa.

## Versionado, comparacion e historial

- Version por hash SHA-256 de instrucciones; conserva skills, tools, work types y permisos.
- `compare` devuelve deltas y veredicto `IMPROVEMENT`, `REGRESSION`, `STABLE` o `INCONCLUSIVE`.
- `history` clasifica tendencia solo con suficientes runs.

## Mejora controlada

1. Un run fallido genera una propuesta con criterios de aceptacion.
2. Se crea una version candidata; nunca se aplica sola.
3. Se evalua la candidata contra el mismo dataset.
4. La recomendacion es ACCEPT/REJECT/INCONCLUSIVE.
5. Aplicar o rollback exige M-34 (`agents:improve`) y conserva backup.
6. Sin aprobacion M-34, la API responde 202 con aprobacion pendiente.

## Endpoints

`/projects/{id}/agent-evaluation/catalog|versions|datasets|runs|compare|history|proposals`, con permisos `agent-eval:read|run|manage|approve`. Aplicar/rollback usa M-34.

## Interfaz

`#/agent-evaluation` en M-32: catalogo, versiones, datasets, runs, detalle, comparacion, historial y propuestas con evaluacion. Solo muestra acciones permitidas.

## Pruebas

- API M-36: **16/16 PASS**.
- UI M-36: **6/6 PASS**.
- Total M-36: **22/22 PASS**.
- M-26 regresion: incluida en suite completa.
- Suite completa: ver `docs/archive/missions/M-31-M-40/M36_FINAL_REPORT.md`.

## Limitaciones

- No hay runtime de modelo LLM en este repositorio: la evaluacion conductual requiere un artefacto producido externamente.
- K0lmenIA Pro ZIP no disponible; no se evaluaron sus 111 definiciones.
- La evaluacion no certifica calidad general del agente.
- CI remoto **NOT VERIFIED**.
