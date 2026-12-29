# Informe final M-35 - Alertas y calidad continua

**Estado: READY LOCAL.** CI remoto: **NOT VERIFIED**. M-36 no iniciado.

## 1. Arquitectura

M-35 es un coordinador de calidad continua sobre motores existentes:

`M-23/M-26/M-28/M-29/M-30/M-21 -> ContinuousQualityService -> M-29 AlertEngine -> alertas persistentes -> M-31 API -> M-32 Dashboard/M-33 Workspace`

No hay un segundo motor de metricas, eventos, alertas ni una segunda aplicacion. La deteccion, dedupe y persistencia siguen en M-29; M-35 aporta datos reales del ecosistema, reglas configurables, acciones controladas y notificaciones locales.

## 2. Archivos

- `automation/quality/continuous-quality-service.ts`
- `automation/observability/alert-engine.ts` (extension M-35)
- `automation/observability/observability-contracts.ts`
- `automation/api/api-services.ts`, `api-server.ts`, `api-contracts.ts`
- `automation/dashboard/views/quality.ts`, `routes.ts`, `app.ts`, `api-client.ts`
- `automation/dashboard/views/workspace.ts` (panel de alertas de mision)
- `automation/tests/m35-quality.spec.ts`, `m35-dashboard.spec.ts`
- `docs/archive/missions/M-31-M-40/QUALITY-M35.md`, `docs/archive/missions/M-31-M-40/M35_FINAL_REPORT.md`

## 3. Endpoints

`GET /quality`, `POST /quality/evaluate`, `GET /quality/alerts`, `GET /quality/alerts/{id}`, `POST .../acknowledge|resolve|dismiss|assign`, `GET /quality/groups`, `GET/POST /quality/rules`, `POST /quality/rules/{id}/toggle`, `POST /quality/alerts/{id}/action`, `GET /quality/notifications`.

Permisos: `quality:read`, `quality:manage`, `alerts:manage`. Las mutaciones pasan por autorizacion M-31/M-34 y auditoria.

## 4. Reglas

Persistentes en `alert-rules.json`; activables/desactivables. Tipos: fallos repetidos, infraestructura, mision estancada, componente no saludable, evidencia faltante, contrato invalido, duracion anomala, flakiness, regresion, deterioro de calidad, ejecuciones bloqueadas, presupuesto excedido, agente no disponible, integracion desconectada, fallo CI/CD, riesgo de seguridad y persistencia.

## 5. Alertas

Campos: id, dedupe/group key, severidad, proyecto, origen, descripcion, evidencia, estado, owner, historial, ocurrencias y correlacion con mision/ejecucion/traza/eventos. Estados `OPEN`, `ACKNOWLEDGED`, `RESOLVED`, `DISMISSED` (y `SUPPRESSED` por compatibilidad). Dedupe por regla/tipo/fuente/correlacion y agrupacion por tipo/fuente.

## 6. Persistencia

- Alertas: `alerts.json` por proyecto, escritura atomica.
- Reglas: `alert-rules.json`.
- Notificaciones: `quality-notifications.jsonl`.
- Recuperacion: archivo corrupto se copia como `.corrupt-<timestamp>` y se devuelve vacio; no se inventan alertas.

## 7. Interfaz

`#/quality` en M-32: indicadores, alertas filtrables, detalle con evidencia/historial, acknowledge/resolve/dismiss/assign, acciones controladas, reglas editables, agrupacion, notificaciones y SSE.

M-33 Workspace muestra `alertas_mision` correlacionadas en el panel de seguridad de la mision.

## 8. Acciones y aprobaciones

Acciones reales: crear mision de investigacion, solicitar analisis, generar informe, recomendar ejecucion y notificar. Las acciones sensibles se validan con la politica M-34 (`alerts:action`); si requiere aprobacion, la API responde 409 con detalle y no ejecuta. No hay acciones destructivas automaticas.

## 9. Notificaciones

- `IN_APP`: outbox local.
- `SSE`: evento M-29.
- `EMAIL`/`WEBHOOK`: contrato preparado, **NO CONFIGURADOS / NO VERIFICADOS**; se registran como no entregados.

## 10. Pruebas

- M-35 API: **18/18 PASS**.
- M-35 UI: **11/11 PASS**.
- M-35 total: **29/29 PASS**.
- M-29 regresion: **30/30 PASS**.
- Suite completa serial: **484/484 PASS**.
- Suite completa paralela: **484/484 PASS**.

Cobertura M-35: deteccion, umbral, falso positivo, dedupe, agrupacion, persistencia, recuperacion, severidades, aislamiento, permisos, ciclo de vida, notificaciones, acciones, SSE, reglas, validacion, snapshot y politica M-34.

## 11. Limitaciones

- Sin canales EMAIL/WEBHOOK implementados ni verificados.
- Sin scheduler periodico: evaluacion on-demand por API.
- Sin integracion con sistemas externos de incidentes.
- La deteccion depende de telemetria existente; no se inventan datos.
- CI remoto **NOT VERIFIED**.

## 12. Integraciones externas y CI remoto

Integraciones externas M-25 siguen sujetas a credenciales. No se declaro ninguna conexion remota. CI remoto: **NOT VERIFIED**; no hay run ID, URL ni artefactos remotos.
