# M-39 - Plan de implementacion

Inspeccion realizada sobre M-38.5: 16 agentes, 17 Skills, API/Dashboard/Workspace, seguridad M-34, auditoria M-37 e integraciones M-38.

| Capacidad | Estado encontrado | Evidencia | Trabajo necesario |
|---|---|---|---|
| Key management | PARTIALLY_IMPLEMENTED | Clave AES unica local | Abstraccion + versionado + rotacion |
| OIDC/SSO/MFA | NOT_IMPLEMENTED externamente | `sso:false` | Validador OIDC local; IdP real bloqueado |
| Dashboard security | PARTIALLY_IMPLEMENTED | Token en memoria; sin CSP | CSP/headers y tests |
| Conectores externos | NOT_VERIFIED | Matriz M-38 | Credenciales/entorno autorizado |
| CI remoto | NOT_VERIFIED | Workflow local | Remote, permisos y run real |
| Concurrencia | PARTIALLY_IMPLEMENTED | testDir/port locks; flakes residuales | Instrumentacion continua |
| MCP | BLOCKED_EXTERNAL | context7 deshabilitado | Decision documentada |
| Persistencia | PARTIALLY_IMPLEMENTED | Stores JSON por dominio | No migrar sin evidencia |

`IMPLEMENTED` no se confunde con `VERIFIED`. Se implementaron las mejoras locales; la autenticacion externa, CI remoto y conectores reales siguen bloqueados.
