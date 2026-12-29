# M-43 — Architecture (Enterprise Readiness & Production Hardening)

**QANTERA** · 2026-12-10 · Estado: **READY LOCAL** con **EXTERNAL VALIDATION PENDING**
(no `PRODUCTION CANDIDATE`: faltan validaciones externas reales — KMS/HSM, IdP, conectores
autenticados, certificado TLS real y CI remoto).

## Fase A — Matriz de riesgos (auditoria)

| Area | Estado real | Evidencia | Riesgo | Accion M-43 |
|---|---|---|---|---|
| Autenticacion y sesiones | M-34: usuarios/password con hash, sesiones con TTL/revocacion, API keys con hash SHA-256, rotacion de sesiones admin | `security-service.ts`, tests M-34 | Medio: sin IdP empresarial | Flujo OIDC cliente (Fase D) + sesion M-34 intacta; IdP externo pendiente |
| RBAC y politicas | M-31 permisos por ruta + `enforceSecurityPolicy` M-34 (deny/approval) en operaciones sensibles; auditoria por request | `api-server.ts`, tests M-31/M-34/M-42.x | Bajo | Sin cambios; nuevos endpoints con el mismo patron (`integration:manage` + `integrations:keys`) |
| Gestion de secretos | Vault AES-256-GCM por conector (M-38), nunca secretos en claro en respuestas; master key local o por env `QAA_INTEGRATION_MASTER_KEY` | `enterprise-service.ts`, `key-provider.ts` | Alto sin KMS externo | Revocacion controlada de versiones (Fase C); KMS externo pendiente |
| Cifrado / claves | `KeyProvider` desacoplado (LOCAL_FILE/ENV), rotacion con re-cifrado total del vault, versiones ACTIVE/RETIRED/REVOKED | `key-provider.ts`, `POST .../keys/rotate` | Medio | **`revoke()` nuevo** + guarda en vault (no revocar versiones que aun cifran secretos) + endpoint `POST .../keys/revoke` |
| Runtime / aislamiento agentes | Spawn `shell:false`, timeout+kill, tope de salida, redaccion de prompts/salidas; **sin sandbox de SO** y heredando todo el entorno | `agent-runtime.ts` | **Alto** | **Env scrubbing** del proceso hijo (`buildAgentEnvironment`) + evento `env_scrubbed`; sandbox OS (Docker ausente en el entorno) queda pendiente explicito |
| Conectores externos (10) | Catalogo M-38 con probes TCP/HTTP reales con timeout y reintentos; estados honestos (`AUTHENTICATED`/`CONNECTED` solo con probe verificado) | `enterprise-service.ts`, `docs/archive/missions/M-41-M-54/M43-INTEGRATIONS.md` | Alto sin credenciales | Sin conectores nuevos; matriz individual honesta; probe a endpoint inalcanzable verificado en test |
| TLS / HTTP | Servidores HTTP locales (loopback); headers: nosniff, frame DENY, referrer, cache-control, CSP Dashboard, CORS allow-list, rate limit | `api-server.ts`, `dashboard/server.ts` | Alto en red | **TLS opcional en ambos servidores** (cert/key por config/flags), `permissions-policy`, **HSTS solo sobre TLS**; proxy inverso documentado |
| CORS/CSP | API: origenes explicitos (vacio = same-origin), preflight controlado. Dashboard: CSP `default-src 'self'` sin scripts inline | Tests M-31/M-32 | Bajo | CSP de Dashboard con TLS: `connect-src` sigue limitado a loopback — en produccion detras de proxy debe ajustarse el origen de la API |
| Logs y auditoria | AuditLog JSON por request (decision, riesgo, duracion), eventos M-29, auditoria enterprise por operacion, retencion M-37 | `api-audit.ts`, M-37 | Bajo | Sin cambios |
| Backups / recuperacion | **No existia** herramienta de backup verificable | — | Alto | **`automation/scripts/backup-restore.mjs`** (backup+manifiesto SHA-256, verify, restore con --force explicito) + test de manipulacion |
| CI/CD | Workflow GitHub Actions local (M-30): typecheck, builds parciales, tests, demos, artefactos. **Nunca ejecutado remoto** (sin push autorizado) | `.github/workflows/ci.yml` | Alto (no verificado) | Builds explicitos runner/API/Dashboard + `npm audit --audit-level=high`; remota sigue NOT VERIFIED |
| Configuracion produccion | `api.config.example.json` de desarrollo; sin ejemplo productivo | `automation/api/` | Medio | `api.config.production.example.json` (placeholders, sin secretos) + tabla de variables de entorno |
| Dependencias | `npm audit`: **0 vulnerabilidades** (2026-12-10, registry accesible) | `docs/archive/missions/M-41-M-54/M43-VALIDATION.md` | Bajo en esta foto | Paso `npm audit` en CI |
| Multiusuario / aislamiento | Scope de proyectos por principal en servidor; datos bajo `data_root` por proyecto; keys de sesion/API key | Tests M-31/M-34/M-42.x | Bajo | Sin cambios; tests negativos heredados + nuevos de traversal/headers |

## Principios aplicados

- No se duplicaron servicios: se extendieron `KeyProvider`, `OidcValidator`, servidores HTTP y runtime existentes.
- Nada externo se declara verificado sin servicio real: KMS/HSM, IdP/SSO/MFA, los 10 conectores
  autenticados, certificado de una CA real y CI remoto quedan **EXTERNAL VALIDATION PENDING**.
- El IdP de las pruebas OIDC es un **servidor local de prueba firmado con clave propia**
  (no un IdP empresarial): demuestra el protocolo, no la integracion real.
- El certificado TLS de las pruebas es **autocertificado local** (openssl); produccion exige
  certificado de CA via proxy o `tls.*` en config.
- Multiinstancia: los stores son de archivos en disco por proyecto; **una sola instancia por
  root/API** (sin locks entre procesos para la mayoria). No se introdujo infra distribuida.
