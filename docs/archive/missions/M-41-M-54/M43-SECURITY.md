# M-43 — Security

**QANTERA** · 2026-12-10 · Estado: **READY LOCAL** + **EXTERNAL VALIDATION PENDING**

## Auditoria tecnica (resumen por vector)

| Vector | Estado tras M-43 | Evidencia |
|---|---|---|
| RBAC / multiusuario | Permisos por ruta (M-31) + politicas M-34; viewer/tester/lead/admin verificados en M-42.x y claves API M-43 (viewer rotar = 403) | Tests M-31/M-34/M-42/M-43 |
| Aislamiento entre proyectos | Scope por principal en servidor; stores bajo `data_root` por proyecto; evidencias solo de roots autorizados | Tests de aislamiento M-31/M-42.2/M-42.4 |
| Sesiones | M-34: TTL, revocacion, rotacion admin; token Dashboard solo en memoria (sin persistencia en storage) | `security-service.ts`, `dashboard/session.ts` |
| XSS | Dashboard sin framework: texto via `textContent`/`el()`; CSP `default-src 'self'`, `script-src 'self'`, sin inline scripts; token en memoria | `dashboard/server.ts` (headers verificados en test TLS M-43) |
| CSRF | API Bearer (sin cookies de sesion propia en la API key; sesion M-34 via Authorization), CORS allow-list explicita, preflight controlado | `api-server.ts` |
| SSRF | URLs de aplicacion/conectores validadas http(s) sin credenciales embebidas (M-42.1); probes con timeout y redirect manual; la ejecucion visual exige app/env activos y coherentes | M-42.1/M-42.3/M-38 |
| Path traversal | Dashboard estatico: 404 fuera de public/dist (test M-43 con `%2e%2e`); evidencias: roots autorizados + tests M-31; `spec` de suites: relativo sin `..` y dentro del repo (M-42.3) | Tests M-43/M-31 |
| Inyeccion | Spawn de agentes/runner con `shell:false` y argumentos como array; validaciones allow-list en el dispatcher (nunca mass-assignment); SQL solo via adaptador con SELECT/WITH (M-06) | `agent-runtime.ts`, `api-server.ts`, tests M-06 |
| Acceso a evidencias | Por proyecto y ejecucion; contenido acotado (1MB) y solo de artefactos registrados | Tests M-31/M-32/M-42.4 |
| Filtracion de secretos | Claves API solo hash SHA-256; vault cifrado AES-256-GCM; redaccion en logs/prompts/salidas; **agentes ya no heredan secretos del entorno** (M-43); respuestas sin material de clave | Tests M-38/M-39/M-43 |
| Seguridad de procesos | Timeout+kill encadenado, tope de salida, recuperacion de interrumpidas al reiniciar; **sin sandbox de SO** (pendiente) | Tests M-43 runtime |
| Seguridad de conectores | Vault cifrado, permisos minimos por operacion, probes con timeout/reintentos, HTTPS con verificacion por defecto de fetch, auditoria por operacion, revocacion de conexiones | `enterprise-service.ts`, matriz en M43-INTEGRATIONS |
| Dependencias | `npm audit` = 0 vulnerabilidades (2026-12-10); paso de auditoria en CI (nivel high) | `docs/archive/missions/M-41-M-54/M43-VALIDATION.md` |
| TLS / CORS / CSP | TLS opcional en API+Dashboard (autocertificado local demostrado); HSTS solo sobre TLS; CORS allow-list; CSP Dashboard | Test M-43 TLS |
| Rate limiting | Limitador por ventana en la API con headers `x-ratelimit-*` y 429 | Tests M-31 |
| Auditoria | Registro por request (actor, decision, riesgo, duracion, request_id) + cadena M-37 + eventos enterprise/security | Tests M-31/M-34/M-37 |

## Pruebas negativas M-43 (operaciones no autorizadas rechazadas)

- Viewer intentando rotar claves enterprise → **403**.
- Key sin proyectos / cross-project en insights y recursos → **403/404** (heredado, reverificado).
- Revocar version de clave que aun cifra secretos → **409**; revocar la unica activa → **409** (provider).
- Agente intentando leer secreto del entorno anfitrion → el proceso hijo no lo recibe (**ABSENT** verificado).
- Token OIDC con firma manipulada / expirado / verifier PKCE incorrecto / state reutilizado → rechazados.
- Traversal en servidor estatico → **404** sin contenido.
- Restore de backup sobre destino no vacio sin `--force` → **exit 2**; backup manipulado → verify **exit 1**.

## Riesgos aceptados / pendientes (no resueltos)

1. **Sin sandbox de sistema operativo**: el agente corre como el usuario del servidor;
   su confinamiento depende del allowlist de herramientas/herramientas de OpenCode y del
   scrubbing de entorno. Docker/contenedores/VMs: pendiente de entorno autorizado.
2. **KMS/HSM externo no verificado**: proveedor local/ENV unico verificado; sin cifrado
   envolvente (DEK por secreto) — la rotacion re-cifra todo el vault.
3. **IdP/SSO/MFA externos no verificados**: flujo cliente implementado y probado contra
   un IdP local de prueba; faltan registro de app, endpoints de login/callback y MFA del IdP.
4. **Conectores externos no autenticados**: los 10 siguen sin autenticacion real verificada.
5. **CI remoto no verificado** y certificado TLS de CA real no instalado (hay soporte, no un cert).
6. Multiinstancia no soportada: stores de archivos por proceso/instancia.
7. Pentest externo de terceros: no realizado ni afirmado.
8. Token del Dashboard en memoria (mitigado por CSP, no eliminado).
