# M-38A - Seguridad de Integraciones

Estado: **READY LOCAL** para cifrado local, permisos y no exposicion. Custodia enterprise de claves: **NOT VERIFIED**.

## Credenciales

- Secretos cifrados con AES-256-GCM (IV 12 bytes, auth tag, ciphertext base64).
- Clave de 32 bytes desde `QAA_INTEGRATION_MASTER_KEY` o archivo runtime `integration.key` (0600 best effort).
- `secrets.json` nunca contiene valores en claro.
- La API, Dashboard, auditoria y eventos M-29 muestran solo **nombres** de secretos.
- Revocar una conexion elimina sus secretos cifrados.
- Config rechaza claves con aspecto de secreto (`token`, `secret`, `password`, `credential`, `api_key`, etc.).

## Permisos

- `integration:read`: catalogo, conexiones, health y auditoria.
- `integration:manage`: configurar, probar, health, deshabilitar y revocar.
- Solo ADMIN tiene `integration:manage` por defecto.
- M-34 aplica politicas y aprobaciones (`integrations:manage`).
- Aislamiento por proyecto en todas las rutas.

## No exposicion

Nunca se devuelven: valores de secretos, ciphertext, clave de cifrado, env vars con valor. Los errores muestran nombres de faltantes, no valores.

## Limitaciones

- Clave local, no KMS/HSM; si un atacante obtiene store+clave puede descifrar.
- No hay rotacion automatica de clave.
- Los probes default no autentican contra servicios externos.
- TLS del servidor local no esta configurado; en despliegue real debe usarse HTTPS.
- MCP y credenciales externas reales no verificadas.
