# M-45.7.2 — Validación de seguridad de claves

**Fecha:** 2026-12-15 · **Estado: PARTIAL** (local verificado; KMS/HSM externo `NOT VERIFIED`)

## Pruebas nuevas (`automation/tests/m4572-key-management.spec.ts`, 6/6 PASS)

| # | Prueba | Qué demuestra |
|---|---|---|
| 1 | Envelope v2 | DEK propia por secreto (mismo plaintext → ciphertext y blob distintos), versionado, rotación por **re-envoltura** (ciphertext del dato intacto), manipulación de ciphertext/DEK → `EnvelopeError`, entrada incompleta → `INVALID_ENTRY` |
| 2 | Compatibilidad v1 | Entrada legacy (cifrado directo) se lee, se migra a v2 al rotar y sigue legible antes de revocar |
| 3 | Vault enterprise | Escrituras v2 por proyecto; rotación migra y mantiene `resolve()`; revocación de v1 bloqueada (409) con referentes y permitida tras migrar; status sin valores |
| 4 | Aislamiento | Vaults/claves de dos proyectos separados: el secreto de A no aparece en B (`null`, count 0) |
| 5 | KMS CLI fail-closed | Binario inexistente → `health.available=false`, `external=true`, `encrypt` lanza `PROVIDER_UNAVAILABLE` (nada se cifra en claro ni se simula) |
| 6 | Claves inválidas / store corrupto | Env no-32B rechazada; store corrupto → `health.available=false` y decrypt con error tipado (sin plaintext) |

Comando: `npx playwright test automation/tests/m4572-key-management.spec.ts --workers=1` → **6 passed**.

Correcciones durante el desarrollo (producto, no tests): validación de `key_version`
entero ≥1 en `decrypt` (antes un `undefined` llegaba como versión a la KEK); el resto
fueron fallos de fixture en tests (orden `getAuthTag` tras `final()`).

## Regresión dirigida

| Suite | Resultado |
|---|---|
| `m38-enterprise` + `m39-enterprise-auth` + `m43-enterprise` + `m41.3-executor-integration` | **38/38 PASS** (rotación/revocación legacy compatibles: `reencryptAll` ahora re-envuelve) |

## Regresión completa

| Corrida | Resultado |
|---|---|
| Typecheck + build API | **PASS** |
| Serial completa (632 tests) | **632/632 PASS** (11.9m) |
| Paralela completa | **632/632 PASS** (4.9m) |

Sin fallos; sin tocar workers/timeouts/expectativas para conseguirlos.

## Exposición

- Ningún test ni log imprime valores de claves/secretos (solo conteos y nombres de campo).
- `keyManagementStatus` sigue sin material de clave; ahora incluye `envelope.health()`
  (backend, externo sí/no, versión activa) sin valores.
- Las DEKs en claro existen solo en memoria durante encrypt/decrypt/rewrap y se zerifican
  (`fill(0)`) en `finally`.
