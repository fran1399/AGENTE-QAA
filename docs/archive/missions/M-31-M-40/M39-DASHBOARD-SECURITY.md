# M-39 - Seguridad Dashboard/API

## Implementado

- CSP restrictiva en el servidor estatico del Dashboard: `default-src 'self'`, `script-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`, `form-action 'self'`; `connect-src` limitado a self y loopback.
- `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, no-store.
- CORS de la API por origenes explicitos.
- Autorizacion siempre en backend M-31/M-34; la UI no es la barrera.
- Tests de permisos negativos en API y Dashboard.

## Pendiente / limitado

- El token Bearer sigue en memoria del navegador: CSP reduce XSS pero no elimina el riesgo.
- No se adopto cookie HttpOnly porque el modelo actual es Bearer directo Dashboard -> API; cambiarlo requiere un backend de sesion y CSRF.
- HTTPS no esta configurado en el servidor local.
- Sin prueba de penetracion externa ni SAST de dependencias en esta mision.

`READY LOCAL` no significa seguridad de produccion certificada.
