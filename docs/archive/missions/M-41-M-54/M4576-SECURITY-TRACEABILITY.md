# M-45.7.6 — Matriz de trazabilidad de controles M-45.7.1 → M-45.7.5

**Fecha:** 2026-12-15 · Método: cada requisito contra su implementación en código y su prueba.
Estados: `PASS` (verificado local) · `FAIL` · `BLOCKED` · `NOT VERIFIED` (externo) · `NOT APPLICABLE`.

| # | Requisito | Implementación | Prueba | Evidencia | Resultado | Riesgo residual |
|---|---|---|---|---|---|---|
| 1 | Sandbox proveedor desacoplado (local + docker) | `agents/sandbox-provider.ts` | m4571 (6) | Serial/paralela; eventos `sandbox_prepared/blocked` | PASS (local) | Docker real **NOT VERIFIED** (sin daemon) |
| 2 | Fail-closed si exige sandbox sin aislamiento | `DockerSandboxProvider.prepare` lanza `SandboxUnavailableError`; runtime no ejecuta | m4571.2 (marcador ausente) | `docs/archive/missions/M-41-M-54/M4571-VALIDATION.md` | PASS | — |
| 3 | Límites CPU/memoria/PIDs/red en Docker | `buildDockerRunArgs` (pure, testeado) | m4571.1 | Args sin `--privileged` ni docker.sock | PASS (construcción) | Efecto real **NOT VERIFIED** |
| 4 | Cancelación y limpieza (local y docker) | `kill` + `onCancel` (`docker rm -f`) + `cleanup` tmp/work | m4571.4–6 | tests cancel/limpieza/recuperación | PASS | — |
| 5 | Envelope encryption (DEK por secreto) | `security/envelope-crypto.ts` + vault v2 | m4572.1–3 | Serial/paralela 632 | PASS | KEK local en el host (desarrollo) |
| 6 | Rotación/revocación sin destruir datos vivos | `KeyProvider.rotate/revoke` + rewrap; guarda 409 en vault | m4572.3, m43-enterprise.1–3 | tests | PASS | — |
| 7 | Migración legacy v1→v2 | `EnvelopeCipher.rewrap` (v1 re-cifra, v2 re-envuelve) | m4572.2 | tests | PASS | — |
| 8 | KMS/HSM externo | `KmsCliBackend` (interfaz + CLI genérico) | m4572.5 (fail-closed) | Sin CLIs aws/az/gcloud/vault en el entorno | **NOT VERIFIED** | **Alto** hasta verificar con proveedor real |
| 9 | OIDC Auth Code + PKCE + discovery/JWKS | `security/identity-service.ts` + rutas `/auth/oidc/*` | m4573.1–6 | IdP local firmado (arnés) | PASS (local) | IdP real **NOT VERIFIED** |
| 10 | MFA delegado (evidencia amr/acr) | `assertMfaEvidence` con `require_mfa` | m4573.4 (403 sin evidencia, 200 con amr) | tests | PASS (política) | Métodos reales del IdP **NOT VERIFIED** |
| 11 | RBAC sin escalamiento (intersección/JIT acotado) | `createOidcSession` (M-34) | m4573.1/6 | admin nunca por JIT/claims | PASS | — |
| 12 | Auth de conectores HTTP (headers desde vault) | `authHeadersForConnector` + probe autenticado | m4574.2–3 | Servidor local token-exacto | PASS (mecanismo) | Cuentas reales **NOT VERIFIED** (10/10) |
| 13 | SSRF guard en destinos HTTP | `assertSafeConnectorUrl` | m4574.4 | privados/internal/creds bloqueados | PASS | Egress por despliegue sigue siendo del operador |
| 14 | TLS: válido/expirado/CA desconocida/hostname | `https` propio + validación cliente real | m4575.2 | Cadena CA→hoja local (openssl) | PASS (local) | CA real/proxy **NOT VERIFIED** |
| 15 | Perfil production fail-closed | `assertTransportConfig` (sin TLS/proxy no arranca; CORS wildcard/http rechazados) | m4575.1/3 | tests | PASS | — |
| 16 | Headers seguros + HSTS solo en TLS | `securityHeaders` centralizado (API y Dashboard) | m4575.2–3, m43.5 | headers reales por socket | PASS | — |
| 17 | Despliegue endurecido (Dockerfile/compose) | `Dockerfile` (multi-stage, no-root, healthcheck, tini) + `docker-compose.example.yml` | m4575.5 (aserciones de contenido) | **Sin build real** (sin daemon) | **NOT VERIFIED** (build) | Imagen `qantera/agent-runtime` inexistente hasta construirla |
| 18 | CI remoto determinista | `.github/workflows/ci.yml` job `test` | Runs 49468288889 / 49469599676 / 49470957976 SUCCESS | GitHub Actions (push) | PASS | Job autónomo remoto **NOT VERIFIED** (sin secreto) |
| 19 | Backup/restore verificado | `scripts/backup-restore.mjs` (SHA-256) | m43-enterprise.6 | restore byte-idéntico + manipulación detectada | PASS | — |
| 20 | Sin secretos en el repo/logs | Escaneos + scrub/redacción | m45.6.1 (0 hallazgos), m4574 (sin valor en respuestas) | tests | PASS | Tokens fixture de tests (falsos por diseño) |

## Notas de trazabilidad

- Ningún control se declara PASS sobre la base de UI o de un mock: cada fila PASS apunta a
  una prueba ejecutada en las suites de esta fase (ver `M4576-VALIDATION.md`).
- Los `NOT VERIFIED` son **externos genuinos** (daemon Docker, KMS/HSM, IdP, cuentas de
  conectores, CA/proxy reales), no huecos de código: en todos los casos la implementación
  existe y falla cerrado o declara el estado honesto.
- El trabajo M-45.7.1→M-45.7.5 está **sin versionar** todavía (working tree sobre
  `df6b65a`): la trazabilidad código↔prueba es local hasta el próximo commit autorizado.
