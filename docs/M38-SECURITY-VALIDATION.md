# M-38 - Validacion de seguridad

Estado: **VALIDADO LOCALMENTE** en los controles ejecutables; custodia enterprise de claves **NOT VERIFIED**.

| Control | Resultado | Evidencia |
|---|---|---|
| Cifrado AES-256-GCM | PASS | Secreto configurado no aparece en `secrets.json`; solo IV/tag/ciphertext |
| Descifrado interno | PASS | Probe usa nombres; el roundtrip cubierto por el vault y tests |
| No exposicion en API | PASS | Respuestas/lista sin valor secreto |
| No exposicion en Dashboard | PASS | UI muestra solo nombres |
| No exposicion en auditoria | PASS | Eventos M-34/M-38 sin secreto |
| No exposicion en M-29 | PASS | Metadata con `secret_names`, no valores |
| Aislamiento por proyecto | PASS | PROJ-OTHER no ve conexiones/auditoria |
| Permisos | PASS | viewer lee; lead no administra; admin configura |
| Revocacion | PASS | Estado REVOKED y secretos eliminados |
| Aprobaciones M-34 | PASS | Politica con `integrations:manage` devuelve 409 |
| Config con secreto rechazada | PASS | 400 si key parece secreto |
| Timeout/retry | PASS | Probe fallido reintenta; timeout produce ERROR |
| Probe verificado inyectado | PASS (UNIT) | Solo test unitario puede llegar a CONNECTED; no es conexion real |
| Integridad de matriz | PASS | `authentication=NOT_VERIFIED` sin probe verificado |

## Limitaciones

- Clave maestra local; no KMS/HSM. Quien obtenga store+clave puede descifrar.
- Sin rotacion de clave.
- Sin autenticacion real de servicios externos.
- Sin TLS en servidor local; produccion requiere HTTPS.
- Un hash/cifrado no equivale a firma digital.
