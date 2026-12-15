# M-40 - Validacion de seguridad

## Verificado localmente

- RBAC en servidor, denegacion por defecto y alcance por proyecto.
- API keys y sesiones revocables; passwords scrypt; tokens hasheados.
- Aprobaciones M-34 con binding, expiracion y no reutilizacion.
- Secretos Enterprise cifrados AES-256-GCM; sin exposicion en API/UI/logs/auditoria.
- CSP restrictiva del Dashboard, CORS explicito, headers de aislamiento.
- Tests negativos de permisos y aislamiento en M-34/M-38.

## Hallazgos abiertos

| ID | Riesgo | Prioridad | Estado |
|---|---|---|---|
| SEC-M40-01 | KMS/HSM externo no verificado | Alta | PENDING |
| SEC-M40-02 | IdP OIDC real, SSO y MFA no verificados | Alta | PENDING |
| SEC-M40-03 | Bearer en memoria del navegador (XSS) | Media | ACCEPTED RISK mitigado por CSP |
| SEC-M40-04 | MCP no verificado | Media | BLOCKED EXTERNAL |
| SEC-M40-05 | Conectores externos sin auth real | Alta | PENDING |
| SEC-M40-06 | CI remoto no verificado | Alta | PENDING |
| SEC-M40-07 | TLS no configurado en servidor local | Alta | PENDING operacional |

## No verificado

KMS/HSM, IdP, MFA, pentest externo, dependencias externas, conectores autenticados y CI remoto. No se afirma seguridad de produccion por pasar pruebas locales.
