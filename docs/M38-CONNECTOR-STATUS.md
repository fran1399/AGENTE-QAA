# M-38 - Estado por conector

Estado global: **READY LOCAL (administracion local)**. Ninguna conexion externa autenticada fue verificada. `CONNECTED` solo puede provenir de un probe autenticado y verificado.

| Conector | Implementacion | Configuracion | Autenticacion | Conectividad | Operaciones probadas | Evidencia | Estado real | Limitaciones |
|---|---|---|---|---|---|---|---|---|
| jira-xray | FUNCTIONAL_LOCAL (M-25) | Probada (config + secretos) | NOT_VERIFIED | Probe HTTP local probado | configure, test, revoke, audit | last_probe/audit | NOT_VERIFIED | Sin credenciales Jira reales |
| gitlab | FUNCTIONAL_LOCAL (M-25) | Contrato de catalogo | NOT_VERIFIED | NOT_TESTED | catalogo | descriptor M-25 | NOT_CONFIGURED | Sin token GitLab |
| github-actions | FUNCTIONAL_LOCAL (M-30) | Contrato de catalogo | NOT_VERIFIED | Provider local | catalogo | M-30 provider | NOT_VERIFIED | Ejecucion remota no verificada |
| database-postgresql | FUNCTIONAL_LOCAL (M-25) | Probada | NOT_VERIFIED | Probe TCP a puerto cerrado -> UNREACHABLE | configure, test, audit | last_probe | ERROR | Sin DB real; no valida schema |
| database-mysql | FUNCTIONAL_LOCAL (M-25) | Contrato de catalogo | NOT_VERIFIED | NOT_TESTED | catalogo | descriptor M-25 | NOT_CONFIGURED | Sin credenciales/DB |
| database-mariadb | FUNCTIONAL_LOCAL (M-25) | Contrato de catalogo | NOT_VERIFIED | NOT_TESTED | catalogo | descriptor M-25 | NOT_CONFIGURED | Sin credenciales/DB |
| database-sqlserver | FUNCTIONAL_LOCAL (M-25) | Contrato de catalogo | NOT_VERIFIED | NOT_TESTED | catalogo | descriptor M-25 | NOT_CONFIGURED | Sin credenciales/DB |
| database-mongodb | FUNCTIONAL_LOCAL (M-25) | Contrato de catalogo | NOT_VERIFIED | NOT_TESTED | catalogo | descriptor M-25 | NOT_CONFIGURED | Sin credenciales/DB |
| figma | FUNCTIONAL_LOCAL (M-25) | Contrato de catalogo | NOT_VERIFIED | NOT_TESTED | catalogo | descriptor M-25 | NOT_CONFIGURED | Sin token Figma |
| cloudwatch | FUNCTIONAL_LOCAL (M-25) | Contrato de catalogo | NOT_VERIFIED | NOT_TESTED | catalogo | descriptor M-25 | NOT_CONFIGURED | Sin credenciales AWS |

## Regla de estado

- Un archivo/clase/mock/config no eleva estado.
- `CONFIGURED`: requeridos completos, sin probe.
- `NOT_VERIFIED`: alcanzable, auth/capacidad no demostrada.
- `ERROR`: probe fallo tras retries/timeout.
- `REVOKED`: conexion revocada y secretos eliminados.
- `CONNECTED`: requiere probe autenticado verificado; no ocurrio en M-38B.
