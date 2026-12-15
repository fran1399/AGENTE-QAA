# M-38A - Guia de conexion

## 1. Registrar configuracion

En Dashboard `#/integrations` o `POST /api/v1/projects/{id}/enterprise-integrations/connections/{connectorId}/configure`:

```json
{
  "config": { "project_key": "QA", "base_url": "https://empresa.atlassian.net" },
  "secrets": { "JIRA_API_TOKEN": "<token>", "JIRA_SERVER_URL": "https://empresa.atlassian.net" }
}
```

No enviar secretos dentro de `config`. Se cifran al recibirlos.

## 2. Estados esperados

- `NOT_CONFIGURED`: falta config o secretos.
- `CONFIGURED`: requeridos completos; **no** probado.
- `BLOCKED`: probe imposible por faltantes.
- `CONNECTING`: probe en curso.
- `NOT_VERIFIED`: endpoint alcanzable pero autenticacion/capacidad no verificada.
- `CONNECTED`: solo con probe verificado (no ocurre con el probe default).
- `ERROR`: probe fallo tras reintentos/timeout.
- `DEGRADED`: health de una conexion previamente operativa empeoro.
- `DISCONNECTED`: deshabilitada.
- `REVOKED`: revocada y secretos eliminados.

## 3. Probar

`POST .../connections/{connectorId}/test` o boton **Probar**. Timeout y reintentos acotados; evidencia en `last_probe`.

## 4. Health

`POST .../health`. Conserva historial y estado honesto.

## 5. Revocar

`POST .../revoke` con `{ "reason": "..." }`. Elimina secretos. Requiere `integration:manage` y puede requerir aprobacion M-34.

## 6. Conexion real

Requiere credenciales validas y un probe autenticado especifico del adaptador. El probe default solo verifica alcanzabilidad y devuelve `NOT_VERIFIED`. No se declara una integracion operativa sin esa prueba.
