# M-38A - API Enterprise

Base: `/api/v1/projects/{projectId}/enterprise-integrations`. Auth Bearer M-31/M-34. Errores normalizados.

| Metodo | Ruta | Permiso | Descripcion |
|---|---|---|---|
| GET | `/catalog` | integration:read | Conectores, capacidades, config/secretos requeridos |
| GET | `/connections` | integration:read | Conexiones sin secretos |
| GET | `/connections/{connectorId}` | integration:read | Detalle + estado M-25 |
| POST | `/connections/{connectorId}/configure` | integration:manage | Config + secretos cifrados |
| POST | `/connections/{connectorId}/test` | integration:manage | Probe con retry/timeout |
| POST | `/connections/{connectorId}/health` | integration:manage | Health check |
| POST | `/connections/{connectorId}/disable` | integration:manage | Deshabilitar |
| POST | `/connections/{connectorId}/revoke` | integration:manage | Revocar y eliminar secretos |
| GET | `/connections/{connectorId}/audit` | integration:read | Auditoria del conector |
| GET | `/audit` | integration:read | Auditoria Enterprise del proyecto |

## Respuestas

- Envoltura M-31 `{api_version, request_id, data}`.
- Nunca incluye valores de secretos.
- `test` devuelve `state`, `last_probe`, `health_history`.
- 403 sin permiso/proyecto; 409 si M-34 exige aprobacion o la conexion esta revocada; 400 config/secreto invalido; 404 conexion desconocida.

## OpenAPI

Generado en `GET /api/v1/openapi.json` a partir de la tabla real de rutas.
