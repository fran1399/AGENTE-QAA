# M-37 - Auditoria, trazabilidad y cumplimiento

Estado: **READY LOCAL** para auditoria local verificable. Certificaciones externas y CI remoto: **NOT VERIFIED**.

## Arquitectura

`AuditService` (`automation/audit/audit-service.ts`) reutiliza:

- M-21 TraceStore: nodos/aristas y cadenas.
- M-30 PipelineStore: ejecuciones y artefactos con hash declarado.
- M-36 EvaluationService: versiones/runs/evidencia de agentes y Skills.
- M-34 SecurityService: eventos de seguridad y aprobaciones administrativas.
- M-31 AuditLog: solicitudes HTTP auditadas.
- M-29: eventos de calidad y alertas.
- M-31 API y M-32 Dashboard como acceso.

No se crea otro motor de trazabilidad, seguridad, eventos ni métricas.

## Persistencia

`<project data root>/audit-center/state.json`:

- Paquetes de auditoria (JSON + Markdown en `packages/<id>/`).
- Overrides de controles.
- Politica de retencion.
- Access log append-only.
- Cadena de hashes de eventos.

Lectura tolerante a corrupcion: conserva `.corrupt-<timestamp>` y devuelve estado vacio. Escritura atomica por rename.

## Integridad

Cada evidencia registra id, origen, proyecto, ejecucion, fecha, actor, tipo, SHA-256, tamaño, ubicacion, integridad y relaciones de trazabilidad.

Estados: `VERIFIED`, `MISSING`, `MODIFIED`, `DUPLICATE`, `INCONSISTENT`, `UNKNOWN`.

- `MODIFIED`: hash declarado por el artefacto != hash real.
- `MISSING`: ubicacion inexistente.
- `INCONSISTENT`: fuera de roots autorizados o no es archivo regular.
- `DUPLICATE`: misma ruta o mismo contenido que otra evidencia.

**Un hash demuestra integridad del contenido; no es una firma digital ni prueba autenticidad.** Las firmas requieren claves y custodia no implementadas.

## Paquetes de auditoria

Se generan por alcance: proyecto, release, mision, ejecucion, periodo, requisito, evaluacion o incidencia. Incluyen resumen, alcance, requisitos/historias/criterios/casos/ejecuciones/resultados, evidencias, aprobaciones, historial, incidencias, hallazgos, vacios, resumen de controles y auditoria de agentes M-36.

Cada paquete tiene manifiesto SHA-256, cadena prev/hash y export JSON/Markdown. La exportacion queda registrada en access log. Si el alcance no tiene datos, el paquete lo declara como vacio; no inventa evidencia.

## Controles

Catalogo configurable para ISO 29119, ISO 27001, SOC 2, PCI DSS, IEC 62304 y OWASP. Cada control declara requisito, evidencia requerida, evidencia disponible, brecha, responsable, estado y recomendacion.

Estados: `NOT_ASSESSED`, `GAP`, `EVIDENCE_AVAILABLE`, `ALIGNED_DOCUMENTED`, `AUDITED`.

**Alineacion documental no es certificacion.** Ningun estado implica certificacion o conformidad legal automatica.

## API

`/api/v1/projects/{id}/audit-center`:

- `GET /inventory`
- `POST /verify`
- `GET/POST /packages`
- `GET /packages/{packageId}`
- `GET /packages/{packageId}/export?format=json|markdown`
- `GET /controls?framework=`
- `POST /controls/{controlId}`
- `GET/POST /retention`
- `GET /access-log`
- `GET /chain`

Permisos: `audit:read`, `audit:package`, `audit:export`, `audit:controls`, `audit:retention`, con aislamiento de proyecto y politicas M-34.

## Retencion

La politica declara dias de paquetes y evidencia y calcula candidatos. **No borra automaticamente**: eliminar evidencia requiere aprobacion explicita. El access log es append-only.

## Agente de auditoria

Se amplio el `evidence-auditor` existente (no se creo otro agente) para preparar paquetes, verificar integridad, detectar faltantes, relacionar requisitos/evidencias, identificar brechas, informar y recomendar correcciones. Nunca inventa aprobaciones, responsables ni evidencias.

## Interfaz

`#/audit-center` en M-32: inventario, verificacion, paquetes, export, controles, retencion y access log. M-33 muestra evidencia de mision por M-21/M-31.

## Pruebas

- M-37 API: 15/15 PASS.
- M-37 UI: 6/6 PASS.
- M-37 total: 21/21 PASS.
- Suite completa: **527/527 serial** y **527/527 paralela** (un M30 E2E BLOCKED transitorio en una corrida paralela previa, PASS al reintentar; TEST_INFRASTRUCTURE/INSUFFICIENT_EVIDENCE, no M37).

## Limitaciones

- Sin certificaciones externas ni dictamen legal.
- Sin firma criptografica ni custodia de claves.
- Sin publicacion externa de paquetes.
- Retencion no borra evidencia automaticamente.
- EMAIL/webhook externos no configurados.
