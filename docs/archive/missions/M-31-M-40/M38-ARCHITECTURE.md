# M-38A - Arquitectura de Integraciones Enterprise

Estado: **READY LOCAL (arquitectura y conectores locales)**. Conexiones externas reales: **NOT VERIFIED**. CI remoto: **NOT VERIFIED**.

## Capas

```
Dashboard M-32
  -> API M-31 (Bearer, permisos, aislamiento, auditoria)
    -> EnterpriseIntegrationService (M-38A)
      -> Connector Registry (M-25 + M-30)
      -> Connection Lifecycle + Health + Retry/Timeout
      -> Credential Vault (AES-256-GCM)
      -> Audit + M-29 events
```

No se duplican adaptadores M-25 existentes: el catalogo Enterprise los referencia por `adapter_id` y agrega una capa uniforme de conexion, estado y credenciales.

## Componentes

- `EnterpriseIntegrationService` (`automation/integrations/enterprise/enterprise-service.ts`): catalogo, configuracion, probes, health, revocacion, auditoria.
- `CredentialVault`: cifra secretos en reposo; la API solo devuelve nombres.
- `IntegrationManager` M-25: descriptores, capacidades, configuracion requerida y estado por adaptador.
- M-30: provider local para GitHub Actions.
- M-29: eventos de integracion sin secretos.
- M-34: permisos y aprobaciones para administrar conexiones.
- M-37: auditoria de solicitudes y paquetes.

## Contrato uniforme

`EnterpriseConnector`: id, nombre, familia, modulo origen, adapter M-25, version de contrato, capacidades, config requerida, secretos requeridos, health/write support.

`ConnectionRecord`: id, proyecto, conector, nombre, estado, config no sensible, nombres de secretos, version, fechas/actor, ultimo probe (resultado, evidencia, intentos, duracion), historial de salud, error y adapter M-25.

## Estados

`NOT_CONFIGURED`, `CONFIGURED`, `BLOCKED`, `CONNECTING`, `CONNECTED`, `DEGRADED`, `DISCONNECTED`, `ERROR`, `REVOKED`, `NOT_VERIFIED`.

`CONNECTED` requiere probe exitoso **y verificado**. Alcanzar un endpoint sin autenticar produce `NOT_VERIFIED`. Un archivo, clase, mock o configuracion nunca produce `CONNECTED`.

## Persistencia

Por proyecto: `enterprise-integrations/connections.json`, `secrets.json` cifrado y `integration.key` (runtime, ignorado por Git). La corrupcion del store se conserva como `.corrupt-<timestamp>`.

## Limitaciones

La clave de cifrado es local (archivo 0600 o env); no hay KMS/HSM ni rotacion automatica. En produccion se requiere custodia de claves externa. Los probes default solo demuestran alcanzabilidad TCP/HTTP, no autenticacion ni operaciones reales.
