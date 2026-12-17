# M-45.7.2 — Gestión empresarial de claves (arquitectura y operación)

**Fecha:** 2026-12-15 · **Estado:** envelope + rotación verificados en local; **KMS/HSM externo `NOT VERIFIED`**

## Inventario (Fase A)

| Material | Dónde vive | Cifrado | Notas |
|---|---|---|---|
| Clave maestra (KEK) | `keys.json` del proveedor local (ignorado por Git) o env `QAA_INTEGRATION_MASTER_KEY` (32B base64) | Generada aleatoria; versiones ACTIVE/RETIRED/REVOKED | Nunca versionada; sin env se genera local (desarrollo) |
| DEK por secreto | Solo en memoria durante encrypt/decrypt; persistida **envuelta** (`dek_wrapped`) | AES-256-GCM con la KEK | Nueva por escritura (M-45.7.2) |
| Credenciales de conectores | Vault `secrets.json` por proyecto (ignorado vía `.api/`) | AES-256-GCM con DEK (v2) o directo con KEK (v1 legacy) | Respuestas API nunca exponen valores |
| Tokens LLM (OpenCode) | Config/auth de OpenCode en el host; **no** en el env del agente (scrub M-43) | Fuera de QANTERA | El runtime no los persiste |
| Secretos de CI | Mecanismo del proveedor (`QAA_LLM_API_KEY` job manual); hashes de API keys en config | SHA-256 (unidireccional) para API keys de clientes | Sin valores en el repo |
| Sesiones M-34 | Store de seguridad (hashes) | Hash | Tokens efímeros; revocables |

Algoritmos: **AES-256-GCM** en todos los cifrados (datos y envoltura), IV 12B
aleatorio por operación, tag 16B. Formatos: v1 `{iv,tag,ciphertext,key_version}`
(legacy, solo lectura/migración) y v2 aditivo
`{…, envelope:2, dek_wrapped, dek_iv, dek_tag, key_version}`.

## Arquitectura (Fase B) — `automation/security/envelope-crypto.ts`

- `KekBackend` (interfaz): `wrap(dek, version)` / `unwrap(blob, iv, tag, version)` / `health()`.
  - `LocalKekBackend`: KEK del `KeyProvider` existente (LOCAL_FILE/ENV). Desarrollo.
  - `KmsCliBackend`: delega wrap/unwrap a un CLI de proveedor (`aws/gcloud/az/vault`)
    por stdin/stdout base64, sin SDK ni dependencias nuevas. **Sin CLI ni credenciales
    en este entorno → fail-closed (`PROVIDER_UNAVAILABLE`) y `NOT VERIFIED`.**
    El contrato por proveedor difiere entre sí; el adaptador genérico requiere
    adaptar subcomandos por proveedor antes de usarlo en serio (documentado, no fingido).
- `EnvelopeCipher`: `encrypt` (DEK efímera + datos GCM + wrap), `decrypt` (v1/v2,
  `INTEGRITY` ante manipulación, sin plaintext parcial), `rewrap` (v2: solo re-envuelve
  la DEK — el ciphertext no cambia; v1: migra re-cifrando el dato con DEK nueva).
- `KeyProvider` intacto (versiones, rotación, revocación M-43); identificación de claves
  por versión sin revelar material en ningún DTO (`listVersions` ya lo garantiza).

## Operación

- **Escrituras nuevas:** siempre v2 (DEK propia envuelta con la KEK activa).
- **Rotación** (`POST .../keys/rotate`, `integration:manage` + política `integrations:keys`):
  rota la KEK y re-envuelve todas las DEKs (migra v1→v2). Si algo falla, no escribe el vault.
- **Revocación** (`POST .../keys/revoke`): bloqueada (409) mientras la versión cifre
  secretos; tras rotar, revocar borra el material. Nunca se destruye una clave con datos vivos.
- **Recuperación:** backup del vault + `keys.json` (o la env master) — sin ambos, los
  secretos son irrecuperables por diseño. Procedimiento en `M43-DISASTER-RECOVERY.md`.
- **Auditoría:** eventos enterprise `keys.rotated`/`keys.revoked` con actor y conteos
  (nunca valores); `keyManagementStatus` expone `envelope.health()` sobre el backend activo.

## Costos operativos (referencia, no verificado)

Los KMS cloud cobran por clave/mes y por operación de wrap/unwrap; un HSM dedicado
implica appliance/licencias. Con envelope, los datos grandes no pagan operaciones KMS
(solo se envuelven DEKs de 32B al escribir/rotar), que es la topología estándar.

## Riesgos residuales

- Backend local: la KEK vive en el mismo host que los datos (conveniencia de desarrollo,
  no seguridad empresarial) — para eso está el modo KMS, aún sin verificar.
- `KmsCliBackend` es un adaptador de transporte genérico: sin probar contra ningún
  proveedor real, sus subcomandos exactos quedan como trabajo de integración por proveedor.
- Sin cifrado de DEKs en reposo más allá del blob envuelto (el blob es opaco sin la KEK).
