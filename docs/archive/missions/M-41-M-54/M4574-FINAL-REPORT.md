# M-45.7.4 — Integraciones empresariales con autenticación real · Informe final

- **Estado final: `PARTIAL`**
  (autenticación real de probes implementada y verificada contra proveedores HTTP locales;
  autenticación contra los servicios reales de los 10 conectores: **`NOT VERIFIED`**)
- Fecha: 2026-12-15

## Resumen

Los probes HTTP dejaron de ser “solo alcanzabilidad”: ahora autentican de verdad con los
secretos del vault (Bearer Jira/GitHub, `PRIVATE-TOKEN` GitLab, `x-figma-token`,
`x-api-key` CloudWatch) y clasifican la respuesta del proveedor (2xx→`AUTHENTICATED`,
401/403→rechazado, 429→`BLOCKED`, 5xx→error). Se sumó un **guard SSRF** para destinos
HTTP y se verificó que ningún secreto aparece en respuestas/auditoría. Sin credenciales
de ningún proveedor en el entorno (verificado: ninguna variable de conector presente),
ningún conector puede declararse operativo contra su servicio real.

## Matriz de conectores (resumen; detalle en `M4574-CONNECTOR-SECURITY-MATRIX.md`)

| Conector | Operaciones/probe | Auth real (mecanismo) | Verificación externa |
|---|---|---|---|
| jira-xray | HTTP autenticado | Bearer desde vault | **NOT VERIFIED** (sin cuenta Jira) |
| gitlab | HTTP autenticado | `PRIVATE-TOKEN` desde vault | **NOT VERIFIED** |
| figma | HTTP autenticado | `x-figma-token` desde vault | **NOT VERIFIED** |
| cloudwatch | HTTP/TCP | `x-api-key` (falta SigV4 real) | **NOT VERIFIED** |
| database-* (5) | TCP | Sin auth de aplicación (probe de red) | **NOT VERIFIED** (ni TCP real en esta sesión) |
| github-actions | Local sin red | N/A (`verified:false` siempre) | **NOT VERIFIED** vía conector (el CI real es el de este repo) |

`IntegrationManager` sigue siendo el punto común (descriptores M-25); no se crearon
conectores duplicados ni se cambiaron contratos. Las clases adaptadoras planas siguen
siendo la librería de skills/tests (consolidadas en M-45.2).

## Pruebas

| Validación | Resultado |
|---|---|
| Nuevas `m4574-connectors` (matriz 10/10, auth ok/401/429, GitLab header, SSRF, aislamiento+revocación, DB honesta) | **6/6 PASS** |
| Dirigidas (m38×2, m25, m11, m4574) | **52/52 PASS** (2 expectativas históricas actualizadas al nuevo estado `AUTHENTICATED`, documentadas) |
| Typecheck + build API | **PASS** |
| Serial completa | **644/644 PASS** (11.2m) |
| Paralela completa | **644/644 PASS** (5.7m) |

## Archivos

Creados: `automation/tests/m4574-connectors.spec.ts`, `docs/archive/missions/M-41-M-54/M4574-CONNECTOR-SECURITY-MATRIX.md`,
`docs/archive/missions/M-41-M-54/M4574-INTEGRATION-VALIDATION.md`, este informe.
Modificados: `automation/integrations/enterprise/enterprise-service.ts` (probes autenticados,
guard SSRF, `resolveSecret` en contexto de probe),
`automation/tests/m38-enterprise.spec.ts` (2 expectativas al nuevo comportamiento autenticado),
`ESTADO-REAL-PROYECTO.md`, `ROADMAP-MAESTRO.md`.
**Sin commits/push en esta tarea** (working tree sobre `df6b65a`).

## Limitaciones y pendientes

1. Cuentas reales de mínimo privilegio por proveedor + `testConnection` con `verified`
   sobre una operación de solo lectura registrada como evidencia.
2. CloudWatch: implementar SigV4 si se requiere AWS real.
3. Bases de datos: probe con autenticación de aplicación real (driver) si se requiere
   más que alcanzabilidad TCP.
4. Paginación/rate-limits específicos por proveedor al ejecutar operaciones reales.

**M-45.7.5 no iniciado.** Sin commits, push, tags ni releases en esta tarea.
