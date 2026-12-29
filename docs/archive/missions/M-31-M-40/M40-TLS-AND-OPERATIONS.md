# M-40 - TLS y operacion

## Estado local

- Servidores HTTP locales (API/Dashboard), sin TLS.
- Bearer en memoria; sin cookies de sesion.
- Sin servicio systemd/contenedor ni reverse proxy configurado.
- Logs/auditoria en archivos locales; retencion declarada, no borrado automatico.
- Health checks disponibles; shutdown del servidor mediante cierre explicito.
- Sin backups automaticos ni despliegue multi-nodo.

## Requisitos para produccion

- Reverse proxy TLS (HTTPS) y HSTS.
- Gestión de secretos/KMS, no archivos locales.
- Sesiones de navegador endurecidas (si aplica), CSP ya presente.
- Backups, restauracion, retencion y monitoreo.
- Límites de recursos, rate limiting y logs sin datos sensibles.
- Permisos de archivos, usuario de servicio sin privilegios.
- Configuracion por entorno y actualizaciones controladas.
- Runbook de incidentes y recuperacion.

Nada de esto se declara operativo en esta sesion. `READY LOCAL` no es seguridad de produccion.
