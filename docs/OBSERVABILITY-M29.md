# M-29 - Observabilidad QA

Estado: **READY LOCAL**. Dashboard/Workspace no implementados (fuera de alcance).

## Arquitectura

`automation/observability/` es una capa de observacion sobre datos ya producidos por M-12/M-18/M-19/M-21/M-23/M-26/M-27/M-28. No ejecuta tests, no decide PASS/FAIL y no crea un segundo motor de metricas: registra eventos, correlaciona, agrega y alerta.

| Componente | Archivo | Responsabilidad |
|---|---|---|
| Contratos | `observability-contracts.ts` | Evento, metricas por proyecto/mision/agente/automatizacion, salud, alertas, tendencias, recomendaciones |
| Store | `event-store.ts` | Persistencia por proyecto, idempotencia, retencion, paginacion, recuperacion |
| Colector | `event-collector.ts` | Registro estructurado y redaccion de secretos |
| Correlador | `event-correlator.ts` | Cadena `correlation_id` / `trace_id` / `mission_id` / `execution_id` |
| Agregador | `metrics-aggregator.ts` | Tasas, duraciones, percentiles, flakiness, estados inconclusos |
| Salud | `health-monitor.ts` | Salud de componentes; integraciones bloqueadas no se reportan HEALTHY |
| Alertas | `alert-engine.ts` | Reglas, deduplicacion, resolucion |
| Tendencias | `trend-analyzer.ts` | Series temporales |
| Recomendaciones | `recommendation-engine.ts` | Recomendacion con evidencia y confianza |
| Servicio | `observability-service.ts` | Fachada `record` / `snapshot` / consultas |

## Contratos y schemas

- `automation/observability/observability-contracts.ts` (tipos canonicos de M-29).
- `qa/schema/observability-event.schema.json`
- `qa/schema/observability-metric.schema.json`
- `qa/schema/observability-alert.schema.json`
- `qa/schema/observability-health.schema.json`
- Registro en `qa/schema/index.json` (`observability-*`).

## Eventos y metricas

- Evento con `event_id`, `event_type`, `timestamp`, `project_id`, `source`, `severity`, `status`, correlacion, metadata.
- Idempotencia por `event_id`; un duplicado no duplica metricas.
- Metricas por proyecto, mision, agente y automatizacion.
- Flakiness: confirmado, sospecha, error de infraestructura, fallo funcional, datos insuficientes.
- Resultados `INCONCLUSIVE`/no validados se conservan separados de PASS/FAIL.
- Tendencias por periodo.
- Alertas con `dedup_key`, evidencia y estado (`OPEN`/`ACKNOWLEDGED`/`RESOLVED`).

## Persistencia y aislamiento

- Store por proyecto; no hay store global compartido.
- Retencion configurable; recuperacion ante archivo corrupto conservando el original.
- Redaccion de secretos antes de persistir.
- Paginacion y filtros por proyecto/periodo/tipo.

## Integraciones

- M-26/M-27: eventos de mision/ejecucion y evidencia real.
- M-28: eventos de automatizacion.
- M-23: metricas y flakiness existentes.
- M-25: integraciones externas se reportan `BLOCKED`/`DEGRADED` si no estan configuradas.

## Pruebas

Comando: `npx playwright test automation/tests/m29-observability.spec.ts --workers=1`

Resultado: **30/30 PASS**. Cubre registro, contratos, duplicados, correlacion, trazabilidad, aislamiento, metricas por proyecto/mision/agente/automatizacion, tasas, percentiles, datos insuficientes, flakiness, salud, integraciones bloqueadas, alertas/deduplicacion/resolucion, tendencias, recomendaciones, persistencia, recuperacion, retencion, paginacion, errores de storage, rendimiento, privacidad y una integracion real M-26/M-27 con evidencia persistente.

## Limitaciones

- Dashboard/Workspace no implementados (M-32..M-34).
- Sin backend/API remoto: la observabilidad es local al repositorio.
- Alertas no crean incidentes externos automaticamente.
- Integraciones externas siguen sujetas a credenciales/conectividad (M-25).
