# M-43 — Validation

**QANTERA** · 2026-12-10 · Estado: **READY LOCAL** + **EXTERNAL VALIDATION PENDING**

## Pruebas nuevas (11/11 PASS, 4.2s)

`automation/tests/m43-runtime-isolation.spec.ts` (4):
1. `buildAgentEnvironment`: elimina `*_TOKEN/*_SECRET/*_API_KEY/*_PASSWORD/QAA_INTEGRATION_MASTER_KEY`
   y conserva PATH/USERPROFILE/APPDATA/OPENCODE_BIN.
2. Runtime real con CLI falso (script Node como binario): la tarea completa y su salida
   dice `ENVCHECK:ABSENT`; el valor secreto no aparece; evento `env_scrubbed` registrado.
3. Cancelacion de tarea en ejecucion (sleep): pasa a `CANCELLED` y el proceso muere.
4. Timeout (1500ms): tarea `FAILED` con error `Timeout 1500ms` (sin resultado inventado).

`automation/tests/m43-enterprise.spec.ts` (7):
1. Claves: rotacion conserva descifrado de datos viejos; revocar la unica activa falla;
   revocar borra material (`KEY_NOT_FOUND` al leer); env key invalida (`INVALID_KEY`);
   store corrupto → `health().available=false`.
2. Enterprise: revocar version que aun cifra secretos → 409; rotar re-cifra y el secreto
   se resuelve igual; tras rotar, revocar v1 OK. Conector jira-xray contra
   `https://127.0.0.1:9` → probe `success=false`, estado distinto de `CONNECTED`.
3. API claves: `version` invalida 400, inexistente 404, viewer rotar 403, admin rota y
   revoca, status sin material de clave.
4. OIDC local: IdP de prueba local (RS256, JWKS/token endpoints HTTP propios) —
   Authorization Code + PKCE completo (challenge S256 en la URL, state de un solo uso,
   intercambio y claims validadas, roles mapeados `qa-team→tester`); verifier incorrecto
   → `TOKEN_HTTP`; firma manipulada y token expirado rechazados.
5. TLS: certificado autocertificado local (openssl presente en el entorno) — API y
   Dashboard responden por HTTPS con HSTS; por HTTP plano no se envia HSTS y si
   `permissions-policy`.
6. Backup: backup de 2 origenes → verify OK → restore byte-identico; restore sin
   `--force` sobre destino no vacio rechazado (exit 2); manipulacion byte en lo
   almacenado → verify exit 1.
7. Dashboard: traversal `/%2e%2e/%2e%2e/package.json` → 404 sin filtrar contenido.

## Regresion-dirigida previa a suites

- `m41.2-autonomous-real`: **PASS** (2.7m) — el scrubbing no rompe el runtime real.
- `m38-enterprise` + `m39-enterprise-auth` + `m41.3-executor-integration`: **31/31 PASS**.

## Suites completas

| Corrida | Resultado |
|---|---|
| Serial | **609/609 PASS** (detalle en informe final) |
| Paralela | **609/609 PASS** (detalle en informe final) |

## Dependencias y vulnerabilidades

- `npm audit` (2026-12-10, registry accesible): **0 vulnerabilidades**.
- Dependencias directas (package.json): `@playwright/test`, `@types/node`, `typescript` (dev).
  Runtime: solo stdlib de Node (sin dependencias productivas de terceros).
- OpenSSL local: presente via Git para Windows (`C:\Program Files\Git\usr\bin\openssl.exe`)
  y en CI Linux; Docker: **ausente** en este entorno (sandbox OS pendiente).

## Hallazgos durante el desarrollo (corregidos, solo tests)

- El CLI falso emitia el marcador fuera del JSON que parsea el runtime: corregido en el test.
- Referencias `harness.api.*` sobre harness M-31 directo en el test de claves API: corregido.
- `OidcFlowStore.issue()` debia aceptar un verifier externo para poder construir el
  challenge PKCE antes de emitir el state: agregado parametro opcional.

## No verificado (honesto)

Pentest externo de terceros: no realizado. IdP/KMS/conectores externos reales: sin
credenciales. CI remoto: sin run. Escaneo SAST/DAST dedicado más allá de `npm audit`,
tests negativos propios y headers: no ejecutado (sin herramientas instaladas).
