# M-40 - Validacion de los 10 conectores

No hay credenciales ni servicios externos autorizados. Ninguna integracion externa se autentico.

| Conector | Config local | Auth externa | Operacion real | Estado |
|---|---|---|---|---|
| jira-xray | SI | NO | NO | NOT_VERIFIED |
| gitlab | SI | NO | NO | NOT_VERIFIED |
| github-actions | SI (M-30 local) | NO remota | Local M-30 | NOT_VERIFIED |
| database-postgresql | SI | NO | NO | NOT_VERIFIED |
| database-mysql | SI | NO | NO | NOT_VERIFIED |
| database-mariadb | SI | NO | NO | NOT_VERIFIED |
| database-sqlserver | SI | NO | NO | NOT_VERIFIED |
| database-mongodb | SI | NO | NO | NOT_VERIFIED |
| figma | SI | NO | NO | NOT_VERIFIED |
| cloudwatch | SI | NO | NO | NOT_VERIFIED |

Verificado localmente: catalogo, configuracion cifrada, estados honestos, probe TCP/HTTP con retry/timeout, health, revocacion, aislamiento, permisos y auditoria. Alcanzar un endpoint no es autenticarse.

Para cerrar: credenciales de prueba, permisos minimos, entorno autorizado, operaciones read-only, evidencia sin secretos y revocacion comprobada.
