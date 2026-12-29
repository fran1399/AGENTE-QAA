# M-40 - Validacion KMS/HSM

## Local (verificado)

`LocalKeyProvider`:

- Versiones ACTIVE/RETIRED con material local.
- Rotacion v1 -> v2.
- Acceso a claves retiradas para descifrar datos antiguos.
- Re-cifrado Enterprise atomico y descifrado posterior.
- Estado/health sin exponer material.
- Tests M-39: PASS.

## Externo (NO verificado)

- AWS KMS, Azure Key Vault, GCP KMS, Vault o HSM: sin servicio autorizado ni credenciales.
- No hay integracion real ni firma digital.
- La clave local no sustituye custodia empresarial.

## Requisitos para cerrar

Proveedor KMS autorizado, identidad de workload, politicas de acceso, rotacion, backup, recuperacion ante perdida, auditoria y prueba de descifrado end-to-end. Mientras tanto: **NOT_VERIFIED EXTERNAL**.
