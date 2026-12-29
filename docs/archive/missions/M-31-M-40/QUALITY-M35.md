# M-35 - Alertas y calidad continua

Estado: **READY LOCAL**. CI remoto: **NOT VERIFIED**. M-36 no iniciado.

## 1. Arquitectura

```
M-23 MetricsEngine ─┐
M-26 misiones ──────┤
M-28 automatizaciones├─> M-35 ContinuousQualityService
M-29 eventos/métricas┤      └─> M-29 AlertEngine (unico motor)
M-30 pipelines ──────┤            ├─ reglas persistentes
M-21 trazabilidad ───┘            ├─ dedupe/agrupacion
M-31 API / M-32 UI                ├─ ciclo de vida
M-34 seguridad                   └─ alertas.json por proyecto
```

No se crea otro motor de métricas, eventos, alertas ni una segunda aplicación. M-35 coordina datos reales y extiende el `AlertEngine` de M-29.

## 2. Archivos

- `automation/quality/continuous-quality-service.ts` - coordinador de snapshot, evaluación, reglas, acciones y notificaciones.
- `automation/observability/alert-engine.ts` - motor único extendido: reglas persistentes, dedupe, grupos, owner, historial, estados.
- `automation/observability/observability-contracts.ts` - contrato de alerta/regla extendido.
- `automation/api/api-services.ts` - wiring del coordinador con M-26/M-29/M-30/M-12/M-20/M-25/M-21.
- `automation/api/api-server.ts` - endpoints protegidos.
- `automation/dashboard/views/quality.ts` - interfaz.
- `automation/tests/m35-quality.spec.ts` - 18 pruebas API.
- `automation/tests/m35-dashboard.spec.ts` - 11 pruebas UI.

## 3. Endpoints

Base `/api/v1/projects/{projectId}`:

- `GET /quality` - snapshot de indicadores y fuentes.
- `POST /quality/evaluate` - evalúa reglas y persiste alertas.
- `GET /quality/alerts` y `/quality/alerts/{alertId}`.
- `POST /quality/alerts/{alertId}/acknowledge|resolve|dismiss|assign`.
- `GET /quality/groups`.
- `GET /quality/rules`, `POST /quality/rules`, `POST /quality/rules/{ruleId}/toggle`.
- `POST /quality/alerts/{alertId}/action`.
- `GET /quality/notifications`.

Permisos: `quality:read`, `quality:manage`, `alerts:manage`. Las mutaciones auditadas pasan por M-31 y por la política M-34 (`quality:evaluate`, `quality:manage`, `alerts:manage`, `alerts:action`).

## 4. Reglas

`AlertRule` persistente admite: `rule_id`, `type`, `enabled`, `severity`, descripción, umbral, ventana, proyecto, canales, destinatarios, acciones y condición.

Tipos implementados: fallos repetidos, errores de infraestructura, misión estancada, componente no saludable, evidencia faltante, contrato inválido, anomalía de duración, aumento de flakiness, regresión, deterioro de calidad, ejecuciones bloqueadas, presupuesto excedido, agente no disponible, integración desconectada, fallo CI/CD, riesgo de seguridad y error de persistencia.

Se persisten en `alert-rules.json`; se pueden activar/desactivar sin reiniciar.

## 5. Alertas

Cada alerta conserva: `alert_id`, `dedup_key`, `group_key`, tipo, severidad, proyecto, origen, descripción, evidencia, fechas, estado, responsable, recomendación, historial, ocurrencias y correlación (`mission_id`, `execution_id`, `trace_id`, `event_ids`).

Ciclo de vida: `OPEN`, `ACKNOWLEDGED`, `RESOLVED`, `DISMISSED` (se conserva `SUPPRESSED` por compatibilidad).

Dedupe por regla/tipo/fuente/correlación; agrupación por tipo/fuente. Eventos de ciclo de vida y acciones se emiten a M-29 para SSE.

## 6. Calidad continua

El snapshot declara sus fuentes y expone salidas reales: métricas M-23/M-29, flakiness, regresiones de tendencia, pipeline M-30, misiones/agentes M-26, automatizaciones M-28, integraciones M-25, seguridad M-34 (vía eventos M-29), persistencia (health) y presupuestos. `INSUFFICIENT`/datos vacíos se conservan; no se inventan valores.

Un FAIL no se convierte en APP_BUG: las alertas recomiendan investigar y exigen evidencia.

## 7. Acciones controladas

Acciones implementadas sobre una alerta:

- `CREATE_MISSION` - crea una misión real M-26 de investigación.
- `REQUEST_ANALYSIS` - crea una misión real de análisis.
- `GENERATE_REPORT` - persiste un informe JSON en el root de observabilidad.
- `RECOMMEND_EXECUTION` - solo recomienda; no ejecuta.
- `NOTIFY` - notifica localmente.

Las acciones sensibles se validan con la política M-34 y sus aprobaciones. No se ejecutan acciones destructivas automáticamente.

## 8. Notificaciones

- `IN_APP`: outbox local `quality-notifications.jsonl`.
- `SSE`: evento M-29.
- `EMAIL` y `WEBHOOK`: contrato preparado, **NO CONFIGURADOS / NO VERIFICADOS**; se registran como no entregados y nunca se declaran conectados.

## 9. Interfaz

`#/quality` en M-32: indicadores, alertas con filtros y detalle, ciclo de vida, acciones, reglas editables, agrupación, notificaciones y SSE. El Workspace M-33 muestra las alertas correlacionadas con la misión activa dentro del panel de seguridad.

## 10. Persistencia y recuperación

- Alertas: `alerts.json` por proyecto, escritura atómica.
- Reglas: `alert-rules.json`.
- Notificaciones: JSONL local.
- Archivo corrupto: se conserva copia `.corrupt-<timestamp>` y se devuelve vacío; no se inventan alertas.

## 11. Pruebas

| Suite | Resultado |
|---|---|
| M-35 API | **18/18 PASS** |
| M-35 UI | **11/11 PASS** |
| M-35 total | **29/29 PASS** |
| M-29 regresión | **30/30 PASS** |
| Suite completa serial | **484/484 PASS** |
| Suite completa paralela | **484/484 PASS** |

Las 18 pruebas API cubren detección, umbral, falso positivo, dedupe, agrupación, persistencia, recuperación, severidades, aislamiento, permisos, ciclo de vida, notificaciones, acciones, SSE, reglas, validación, snapshot y política M-34.

## 12. Limitaciones

- Canales EMAIL/WEBHOOK no implementados ni verificados.
- La detección depende de eventos y datos existentes; M-35 no inventa telemetría.
- No hay notificaciones push ni integración con sistemas externos de incidentes.
- Frecuencia de evaluación: on-demand por API; no hay scheduler periódico implementado.
- CI remoto no verificado.
