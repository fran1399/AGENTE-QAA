# M-45.7.4 — Matriz de seguridad de conectores

**Fecha:** 2026-12-15 · **Estado global: PARTIAL** (autenticacion real de probes implementada
y probada contra proveedores HTTP locales; **autenticacion contra servicios reales: `NOT VERIFIED`**
en los 10 — sin credenciales autorizadas en el entorno).

## Matriz por conector

| Conector | Familia / probe | Autenticacion (header desde vault envelope) | Config requerida | Secretos (vault) | Timeout / retries | Estado |
|---|---|---|---|---|---|---|
| jira-xray | JIRA / HTTP GET base_url autenticado | `Authorization: Bearer <JIRA_API_TOKEN>` | `project_key` (+URL) | `JIRA_API_TOKEN`, `JIRA_SERVER_URL` | Probe 3s + reintentos M-38 (2, backoff) | Implementado; **no verificado externamente** |
| gitlab | GITLAB / HTTP autenticado | `PRIVATE-TOKEN: <GITLAB_API_TOKEN>` | `project_id` (+URL) | `GITLAB_API_TOKEN` | idem | Implementado; **no verificado** |
| figma | FIGMA / HTTP autenticado | `x-figma-token: <FIGMA_API_TOKEN>` | `file_key` (+URL) | `FIGMA_API_TOKEN` | idem | Implementado; **no verificado** |
| cloudwatch | CLOUDWATCH / HTTP-TCP segun config | `x-api-key: <CLOUDWATCH_ACCESS_KEY>` (header simple; AWS real exige SigV4 — pendiente) | `region`, `log_group` | `CLOUDWATCH_ACCESS_KEY`, `CLOUDWATCH_SECRET_KEY` | idem | Implementado parcial; **no verificado** |
| database-postgresql | DATABASE / TCP | N/A (probe TCP sin credenciales de aplicacion) | engine/host/port/database/username | `DATABASE_URL` | TCP 3s + reintentos | Alcanzabilidad honesta; **sin autenticar** |
| database-mysql | idem | idem | idem | `DATABASE_URL` | idem | idem |
| database-mariadb | idem | idem | idem | `DATABASE_URL` | idem | idem |
| database-sqlserver | idem | idem | idem | `DATABASE_URL` | idem | idem |
| database-mongodb | idem | idem | idem | `DATABASE_URL` | idem | idem |
| github-actions | GITHUB / probe local sin red | N/A en probe local (`verified:false` siempre) | `repository` | `GITHUB_TOKEN` | N/A | Provider local M-30; remoto vía CI de este repo, no vía conector |

## Controles comunes (Fase B) implementados/verificados

- **Credenciales por proyecto**: vault por `data_root` de proyecto (envelope M-45.7.2);
  aislamiento verificado (secreto de A no resuelve en B).
- **Autenticacion real de probes HTTP**: headers desde el vault (solo en memoria del
  proceso), clasificacion honesta: 2xx→`AUTHENTICATED` (nunca `CONNECTED` sin operacion
  verificada), 401/403→rechazado, 429→`BLOCKED` (rate limit), 5xx→error de proveedor.
- **SSRF guard**: esquema http(s) únicamente, sin credenciales embebidas en URL,
  hosts privados/internos bloqueados (loopback explícito permitido para desarrollo/tests).
  El guard corre sobre destinos HTTP; los destinos TCP de bases son host:puerto del
  operador (documentado como riesgo residual si se acepta config no confiable).
- **Timeouts/retries**: probe con `AbortSignal.timeout` (3s def.) y reintentos M-38
  existentes (2 reintentos, backoff 50ms×intento). Sin paginacion nueva (los probes son
  single-shot deliberadamente; las operaciones de las clases adaptadoras conservan su contrato).
- **Redaccion**: ninguna respuesta/auditoria/evento incluye valores de secretos
  (los tests 2/3/6 de la suite M-45.7.4 lo asertan sobre las respuestas completas).
- **Rotacion/revocacion**: heredadas de M-38/M-43/M-45.7.2 (vault envelope, `revoke` borra
  secretos del vault, `keys/rotate|revoke` con permiso `integration:manage` + politica M-34).
- **TLS**: fetch valida certificados por defecto; `http://` solo loopback en práctica
  (el guard no lo prohibe fuera: exigir https en despliegue queda como politica del operador).

## Limitaciones declaradas

1. **CloudWatch**: falta firma SigV4 real; el header actual no autentica contra AWS.
2. **Bases de datos**: el probe TCP nunca valida usuario/clave ni ejecuta consultas.
3. **GitHub Actions**: el probe es local por diseño (`verified:false`); la verificacion
   real es el CI de este repositorio, no el conector.
4. Sin credenciales reales en el entorno (verificado: ninguna variable de conector presente).
