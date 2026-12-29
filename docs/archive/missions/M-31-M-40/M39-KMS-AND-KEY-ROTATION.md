# M-39 - KMS y rotacion de claves

## Implementado

`automation/security/key-provider.ts`:

- Interfaz `KeyProvider` desacoplada del proveedor.
- `LocalKeyProvider` con versiones `ACTIVE/RETIRED/REVOKED`.
- Rotacion controlada y acceso a versiones anteriores.
- Estado/health sin material de clave.
- Compatibilidad con `QAA_INTEGRATION_MASTER_KEY`.

`EnterpriseIntegrationService` usa el provider, guarda `key_version` por secreto y ofrece:

- `GET .../enterprise-integrations/keys`.
- `POST .../keys/rotate` con `integration:manage` y politica M-34.
- Re-cifrado atomico de secretos; si falla, no escribe a medias.

## Verificado localmente

Rotacion v1 -> v2, claves anteriores recuperables y secretos descifrables despues de re-cifrar (test M-39).

## No verificado

KMS administrado, HSM, custodia externa y rotacion automatica. El proveedor local es de referencia; no reemplaza un KMS empresarial. No se afirma integracion real con AWS KMS, Azure Key Vault, GCP KMS ni HSM.
