# M-45.7.2 — Gestión empresarial de secretos, KMS/HSM y rotación criptográfica · Informe final

- **Estado final: `PARTIAL`**
  (arquitectura envelope + rotación/migración verificadas en local; **KMS/HSM externo `NOT VERIFIED`**)
- Fecha: 2026-12-15

## Resumen

Se integró **envelope encryption** sobre el `KeyProvider` existente (sin duplicar cripto):
cada secreto nuevo usa una DEK efímera de 32 bytes envuelta con la KEK versionada
(AES-256-GCM en ambos niveles). La rotación re-envuelve DEKs sin tocar el ciphertext
del dato, las entradas legacy v1 se leen y migran a v2, y la revocación sigue guardada.
Un backend KMS por CLI quedó implementado como adaptador **fail-closed**; sin CLIs ni
credenciales de KMS en el entorno (aws/az/gcloud/vault ausentes), ese modo es
`NOT VERIFIED` por diseño y nunca se presentó como real.

## Proveedores y algoritmos

| Proveedor | Estado |
|---|---|
| Local (`LOCAL_FILE` / ENV `QAA_INTEGRATION_MASTER_KEY`) vía `LocalKekBackend` | **Implementado y probado** (desarrollo; la KEK vive en el host) |
| KMS por CLI (`KmsCliBackend`: aws/gcloud/az/vault vía wrap/unwrap stdin-stdout) | **Implementado, NO verificado** (fail-closed sin binario/credenciales) |
| HSM (PKCS#11/dispositivo) | Solo interfaz (`KekBackend`); sin hardware → `NOT VERIFIED` |

Algoritmos: AES-256-GCM (datos y envoltura), IV 12B por operación, DEK 32B por secreto,
KEK 32B versionada por el `KeyProvider` de M-39/M-43 (sin cambios de contrato).

## Migraciones

- Formato v2 aditivo (`envelope:2`, `dek_wrapped/dek_iv/dek_tag`); lectura v1+v2.
- `rewrap`: v2 re-envuelve la misma DEK (ciphertext intacto); v1 descifra y re-cifra con DEK nueva.
- `CredentialVault.reencryptAll` (llamado por la rotación existente) ahora re-envuelve/migra;
  si algo falla no escribe el vault. Datos históricos legibles en todo momento hasta revocar.

## Integración

- M-34: rutas existentes de claves (`integration:manage` + política `integrations:keys`) sin cambios.
- M-43: `KeyProvider`/revocación intactos; `keyManagementStatus` expone salud del backend envelope.
- M-45 sandbox/runtime: sin cambios (el scrubbing sigue evitando que secretos del host
  lleguen al agente; las DEKs en claro solo viven en el proceso API).
- Enterprise: `CredentialVault` delega en `EnvelopeCipher + LocalKekBackend` por defecto
  (inyectable para un KMS real en el futuro).

## Pruebas y regresión

| Validación | Resultado |
|---|---|
| Nuevas M-45.7.2 (`m4572-key-management`, 6 tests) | **6/6 PASS** |
| Dirigidas (m38, m39, m43-enterprise, m41.3) | **38/38 PASS** |
| Typecheck + build API | **PASS** |
| Serial completa (632) | **632/632 PASS** (11.9m) |
| Paralela completa | **632/632 PASS** (4.9m) |

Detalle en `docs/archive/missions/M-41-M-54/M4572-SECURITY-VALIDATION.md`.

## Archivos

Creados: `automation/security/envelope-crypto.ts`,
`automation/tests/m4572-key-management.spec.ts`, `docs/archive/missions/M-41-M-54/M4572-KEY-MANAGEMENT.md`,
`docs/archive/missions/M-41-M-54/M4572-SECURITY-VALIDATION.md`, este informe.
Modificados: `automation/integrations/enterprise/enterprise-service.ts` (vault a envelope +
status), `ESTADO-REAL-PROYECTO.md`, `ROADMAP-MAESTRO.md`.
**Sin commits/push en esta tarea** (working tree sobre `df6b65a`).

## Limitaciones y pendientes (para M-45.7.3+)

1. **KMS/HSM real:** adaptar subcomandos exactos por proveedor (aws/gcloud/az/vault difieren),
   aprovisionar credenciales de mínimo privilegio y verificar wrap/unwrap + auditoría del proveedor.
2. **Imagen del sandbox Docker** y su verificación quedan para M-45.7.2-bis/3 según roadmap
   (la política `docker` sigue fail-closed sin daemon).
3. Backend local: conveniente para desarrollo; en despliegues serios exigir KEK por env
   gestionada externamente o KMS verificado (la clave local en disco no es seguridad empresarial).

**M-45.7.3 no iniciado.** Sin commits, push, tags ni releases en esta tarea.
