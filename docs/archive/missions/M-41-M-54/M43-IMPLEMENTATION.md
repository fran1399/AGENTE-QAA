# M-43 — Implementation

**QANTERA** · 2026-12-10 · Estado: **READY LOCAL** + **EXTERNAL VALIDATION PENDING**

## Fase B — Runtime: scrubbing de entorno (sin sandbox de SO)

`automation/agents/agent-runtime.ts`:
- Nueva `buildAgentEnvironment(source = process.env)` exportada: elimina variables con
  patron de secreto (`TOKEN|SECRET|PASSWORD|API_KEY|PRIVATE_KEY|CREDENTIAL|MASTER_KEY|
  ACCESS_KEY|*_AUTH`) salvo allowlist operativa (PATH, perfil/AppData de OpenCode,
  TEMP, SystemRoot, OPENCODE_BIN, lang/tz...). Ej.: `QAA_INTEGRATION_MASTER_KEY`,
  `GITHUB_TOKEN`, `AWS_SECRET_ACCESS_KEY` nunca llegan al hijo.
- El `spawn` del agente recibe `env: childEnv`; la tarea registra evento
  `env_scrubbed` (solo nombres, nunca valores) y se emite `AGENT_RUNTIME_ENV_SCRUBBED` a observabilidad.
- Tradeoff documentado: las API keys de proveedores de modelo deben vivir en la
  config/auth de OpenCode, no en el entorno del servidor API.
- **Pendiente explicito**: sandbox de SO (Docker/AppContainer/VM), limites de CPU/memoria
  del SO y jail de filesystem/red. En este entorno no hay Docker (`docker` ausente) ni
  permisos para sandboxes de Windows; no se afirma sandbox alguno.

## Fase C — Claves: revocacion

- `KeyProvider.revoke(version, actor)` (`automation/security/key-provider.ts`): marca
  `REVOKED`, borra el material, registra `revoked_at/revoked_by`; rechaza revocar la
  unica clave activa o una version ya revocada. Interfaz extendida (todo proveedor
  externo futuro debe implementarla).
- `EnterpriseIntegrationService.revokeKeyVersion(version, actor)`: cuenta secretos por
  version (`CredentialVault.countByVersion`) y **bloquea (409) si aun cifran secretos**
  (hay que rotar antes, lo que re-cifra todo). Audita `keys.revoked` en el log enterprise.
- Ruta nueva: `POST /projects/:id/enterprise-integrations/keys/revoke`
  (`integration:manage` + politica `integrations:keys`, riesgo HIGH, validador allow-list).
- KMS/HSM externo: sigue sin credenciales → **NOT VERIFIED**. El proveedor local/ENV
  (M-39) es el unico verificable localmente. Sin cifrado envolvente (DEK): el vault cifra
  directo con la clave activa versionada y la rotacion re-cifra — limitacion documentada.

## Fase D — OIDC: flujo Authorization Code + PKCE (cliente)

`automation/security/oidc-validator.ts` (extension del validador M-39):
- `createPkcePair()` (verifier 64 chars, challenge S256).
- `OidcFlowStore`: `state`+`nonce`+verifier con TTL y **consumo unico** (anti-replay).
- `buildAuthorizationUrl()` con `response_type=code`, `code_challenge_method=S256`, state y nonce.
- `exchangeCodeForToken()`: POST al token_endpoint (form-urlencoded, Basic si hay secret),
  timeout con AbortSignal, errores tipados (`TOKEN_HTTP`/`TOKEN_RESPONSE`/`NETWORK`),
  validacion del `id_token` (firma/iss/aud/exp/nonce) y mapeo de grupos→roles.
- `fetchJwks()` para descubrimiento de claves.
- **No** hay endpoints HTTP de login/callback cableados ni MFA propio: eso exige registrar
  la app en un IdP real (redirect_uri, credenciales) → **EXTERNAL VALIDATION PENDING**.
  MFA solo via el IdP (reclamo `amr`/`acr` no se interpreta aun).

## Fase F — Infraestructura de produccion (local verificable)

- **TLS opcional** en los dos servidores (mismo proceso, sin dependencias):
  - API: `tls: { cert_path, key_path, ca_path? }` en `ApiServerConfig` (rutas relativas a `repo_root`).
  - Dashboard: opciones `tls: { certPath, keyPath, caPath? }` y flags CLI `--tls-cert/--tls-key`.
  - La URL reportada pasa a `https://...` cuando TLS esta activo.
- **Headers**: `permissions-policy` en la API; `strict-transport-security` (HSTS) **solo**
  cuando el socket es TLS (en HTTP plano no se envia). Dashboard ya tenia CSP/nosniff/frame.
- **Backup/restore**: `automation/scripts/backup-restore.mjs` (backup atómico a
  `<dest>.tmp-<pid>` + rename, manifiesto SHA-256 por archivo, `verify`, `restore`
  con `--force` explicito y verificacion previa de hashes; symlinks omitidos y contados).
- **Config ejemplo productiva**: `automation/api/api.config.production.example.json`
  (bind loopback detras de proxy, placeholders sin secretos: generar hashes con
  `node automation/.dist/api/cli.js --hash-token <token>`).
- **Proxy inverso**: ejemplo nginx en `docs/M43-REVERSE-PROXY.example.conf` (TLS, headers, proxy a API/Dashboard).
- Graceful shutdown, logs JSON de auditoria, rate limiting y retencion M-37 ya existian; sin cambios.

## Fase G — CI (workflow local, no remoto)

`.github/workflows/ci.yml`: pasos explicitos de build (runner/API/Dashboard) tras typecheck
y paso `npm audit --audit-level=high`. El resto (M-30, tests, demos, artefactos) ya existia.
**Sin push autorizado el workflow nunca corrio en remoto: CI remoto NOT VERIFIED.**

## Archivos

Creados: `automation/scripts/backup-restore.mjs`, `automation/tests/m43-runtime-isolation.spec.ts`,
`automation/tests/m43-enterprise.spec.ts`, `automation/api/api.config.production.example.json`,
`docs/M43-REVERSE-PROXY.example.conf`, `docs/M43-*.md` (8).
Modificados: `automation/security/key-provider.ts`, `automation/security/oidc-validator.ts`,
`automation/integrations/enterprise/enterprise-service.ts`, `automation/agents/agent-runtime.ts`,
`automation/api/api-contracts.ts`, `automation/api/api-server.ts`, `automation/dashboard/server.ts`,
`.github/workflows/ci.yml`, `ESTADO-REAL-PROYECTO.md`, `ROADMAP-MAESTRO.md`.
