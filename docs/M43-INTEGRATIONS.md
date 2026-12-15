# M-43 — Integrations (Enterprise connectors matrix)

**QANTERA** · 2026-12-10 · Estado por conector: **EXTERNAL VALIDATION PENDING** (los 10)

## Base comun (M-38/M-25/M-30/M-34, sin duplicar)

- Catalogo, ciclo de vida y estados honestos en `EnterpriseIntegrationService`:
  `NOT_CONFIGURED → CONFIGURED → AUTHENTICATION_PENDING/AUTHENTICATED → CONNECTED`
  solo con probe verificado; si no, `NOT_VERIFIED`/`DEGRADED`/`ERROR` segun corresponda.
- Secretos **solo en vault cifrado** (AES-256-GCM, version de clave por secreto);
  las respuestas de API nunca exponen valores (solo nombres).
- Probes reales con **timeout** (def. 3000ms, configurable) y **reintentos** (def. 2,
  backoff 50ms×intento): TCP para bases de datos, HTTP(S) para el resto
  (`redirect: manual`, verificación TLS por defecto de `fetch`).
- Auditoria enterprise por operacion (configure/test/health/revoke/keys) y revocacion
  de conexiones (borra secretos del vault).
- Permisos API: lectura `integration:read`; escritura `integration:manage` +
  politica M-34 `integrations:keys/manage`. Aislamiento por proyecto (config y vault por proyecto).

## Matriz individual

Escala: **I**=implementado en codigo · **C**=configurado contra el servicio real en este entorno ·
**A**=autenticado real · **X**=conectado · **O**=operacion real ejecutada · **V**=resultado validado.
En este entorno **ningun conector tiene credenciales/servicio autorizado**, por lo que
C/A/X/O/V = **NO** en los 10. Superar tests locales (mocks/probes a endpoints inalcanzables)
**no** certifica ninguno.

| Conector | Familia / probe | Config. requerida | Secretos (vault) | I | C | A | X | O | V |
|---|---|---|---|---|---|---|---|---|---|
| jira-xray | JIRA / HTTP GET base_url | `project_key` (+ `base_url`/`url`/`server_url` para el probe) | `JIRA_API_TOKEN`, `JIRA_SERVER_URL` | Si | No | No | No | No | No |
| gitlab | GITLAB / HTTP | `project_id` (+ base_url) | `GITLAB_API_TOKEN` | Si | No | No | No | No | No |
| figma | FIGMA / HTTP | `file_key` (+ base_url) | `FIGMA_API_TOKEN` | Si | No | No | No | No | No |
| cloudwatch | CLOUDWATCH / HTTP-TCP segun config | `region`, `log_group` | `CLOUDWATCH_ACCESS_KEY`, `CLOUDWATCH_SECRET_KEY` | Si | No | No | No | No | No |
| database-postgresql | DATABASE / TCP host:port | `engine`, `host`, `port`, `database`, `username` | `DATABASE_URL` | Si | No | No | No | No | No |
| database-mysql | DATABASE / TCP | idem | `DATABASE_URL` | Si | No | No | No | No | No |
| database-mariadb | DATABASE / TCP | idem | `DATABASE_URL` | Si | No | No | No | No | No |
| database-sqlserver | DATABASE / TCP | idem | `DATABASE_URL` | Si | No | No | No | No | No |
| database-mongodb | DATABASE / TCP | idem | `DATABASE_URL` | Si | No | No | No | No | No |
| github-actions | GITHUB / **probe local** (sin red) | `repository` | `GITHUB_TOKEN` | Si | No | No | No | No | No |

Notas por familia:

- **Bases de datos**: el probe es solo TCP (alcanzabilidad), no ejecuta SQL ni valida
  credenciales de aplicacion; una conexion `CONNECTED` por TCP **no** debe leerse como
  "usuario/clave validos". Discriminar esto en la operacion.
- **github-actions**: el probe devuelve `success:true, verified:false` declarando que es
  el provider local y que la ejecucion remota no esta verificada (el workflow existe en
  `.github/workflows/ci.yml` pero **nunca corrio en remoto** sin push autorizado).
- **jira-xray** es el unico con capacidades de escritura (`supports_write=true`): toda
  operacion mutante exige aprobacion humana segun la politica del conector/M-34.

## Verificacion local honesta realizada (M-43)

- Probe contra endpoint inalcanzable (`https://127.0.0.1:9`): `testConnection` devuelve
  `success=false` y estado **no** `CONNECTED` (nunca un falso positivo).
- Rotacion de claves re-cifra secretos y el valor se resuelve igual; revocacion de la
  version vieja posterior OK; revocar version con referentes → 409.
- Catalogo real leido del servicio compilado (10 conectores, familias y requisitos arriba).

## Para validar externamente (por conector)

1. Servicio real autorizado (tenant/proyecto de prueba) y credenciales de minimo privilegio.
2. Cargar config + secretos por la API enterprise (nunca por archivos).
3. `testConnection` → debe llegar a `AUTHENTICATED`/`CONNECTED` con `verified:true`
   segun la operacion; ejecutar una capacidad de solo lectura y guardar la evidencia.
4. Health check periodico y prueba de revocacion (rotar credencial afuera → debe degradar).
5. Recien entonces marcar A/X/O/V = Si con fecha, cuenta/tenant (sin secretos) y evidencia.
