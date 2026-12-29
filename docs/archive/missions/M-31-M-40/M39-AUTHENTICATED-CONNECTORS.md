# M-39 - Conectores autenticados

## Estado

Los 10 conectores M-38 conservan sus contratos y estados honestos. En M-39 no habia credenciales ni servicios externos autorizados para ejecutar autenticacion real.

| Conector | Autenticacion soportada (contrato) | Verificacion real |
|---|---|---|
| jira-xray | Token/API Jira-Xray | NOT_VERIFIED |
| gitlab | API token | NOT_VERIFIED |
| github-actions | Token GitHub; provider local M-30 | NOT_VERIFIED remoto |
| database-postgresql | DATABASE_URL TCP | NOT_VERIFIED |
| database-mysql | DATABASE_URL TCP | NOT_VERIFIED |
| database-mariadb | DATABASE_URL TCP | NOT_VERIFIED |
| database-sqlserver | DATABASE_URL TCP | NOT_VERIFIED |
| database-mongodb | DATABASE_URL TCP | NOT_VERIFIED |
| figma | API token | NOT_VERIFIED |
| cloudwatch | AWS credentials | NOT_VERIFIED |

## Comportamiento verificado

Configuracion cifrada, estados `NOT_CONFIGURED/CONFIGURED/NOT_VERIFIED/ERROR/REVOKED`, probe TCP/HTTP con retry/timeout, health, revocacion, auditoria, permisos y aislamiento. Un probe exitoso sin auth produce `NOT_VERIFIED`; solo un probe autenticado produce `AUTHENTICATED`, y uno verificado `CONNECTED`.

## Bloqueo

Faltan credenciales y servicios de prueba autorizados. No se inventaron conexiones. Las pruebas autenticadas deben ejecutarse en un entorno autorizado y registrarse con evidencia.
