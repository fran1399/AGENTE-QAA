# M-38A - Catalogo de Integraciones

Estado: **READY LOCAL** para catalogo y ciclo de vida local. Ninguna integracion externa se declara conectada sin credenciales y prueba real.

| Conector | Familia | Origen | Capacidades | Config requerida | Secretos requeridos |
|---|---|---|---|---|---|
| jira-xray | JIRA | M-25 | lectura/escritura segun descriptor M-25 | project_key, base_url | JIRA_API_TOKEN, JIRA_SERVER_URL |
| gitlab | GITLAB | M-25 | lectura de proyectos/pipelines/commits | project_id | GITLAB_API_TOKEN |
| figma | FIGMA | M-25 | lectura de disenos/componentes | file_key | FIGMA_API_TOKEN |
| cloudwatch | CLOUDWATCH | M-25 | lectura de logs y patrones | region, log_group | CLOUDWATCH_ACCESS_KEY, CLOUDWATCH_SECRET_KEY |
| database-postgresql | DATABASE | M-25 | consulta/schema de solo lectura | engine, host, port, database, username | DATABASE_URL |
| database-mysql | DATABASE | M-25 | idem | idem | DATABASE_URL |
| database-mariadb | DATABASE | M-25 | idem | idem | DATABASE_URL |
| database-sqlserver | DATABASE | M-25 | idem | idem | DATABASE_URL |
| database-mongodb | DATABASE | M-25 | idem | idem | DATABASE_URL |
| github-actions | GITHUB | M-30 | lectura de pipelines/estado local | repository | GITHUB_TOKEN |

## Estado real de conectividad

- **Verificadas en entorno real:** ninguna. No hay credenciales ni servicios externos autorizados en esta sesión.
- **Configurables localmente:** todas; el vault cifra secretos y valida requeridos.
- **Probe local:** HTTP/TCP alcanzable -> `NOT_VERIFIED`; inalcanzable -> `ERROR`; sin config/credenciales -> `BLOCKED`.
- **Connectores MCP:** no se declaran conectados; los servidores externos siguen fuera del alcance verificado.
- **GitHub Actions:** provider local M-30 disponible; ejecución remota no verificada.

Una configuracion completa produce `CONFIGURED`, no `CONNECTED`.
