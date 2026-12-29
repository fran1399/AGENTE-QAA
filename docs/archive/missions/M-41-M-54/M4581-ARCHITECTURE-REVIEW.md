# M-45.8.1 — Revisión arquitectónica

**Fecha:** 2026-12-16 · Solo lectura; sin refactors.

## Mapa real (verificado en código)

- **QA Core (Python, `qa/`):** contratos JSON Schema + validador + preflight. Sin estado.
- **API (M-31, `automation/api/`):** única puerta (219 patrones de ruta). Cablea servicios
  por proyecto; el CLI registra M-30 desde M-45.1. Transporte con perfil fail-closed (M-45.7.5).
- **Runtime de agentes (M-41):** único camino de ejecución de agentes. `AgentRuntimeService`
  + `SandboxProvider` (local explícito | docker fail-closed) desde M-45.7.1.
- **Orquestador (M-26):** misiones/plan/delegación; `qa-lead` coordina.
- **Runner (M-27) + Pipeline (M-30):** un solo runner CLI; M-30 envuelve eventos→políticas→compose→runner.
- **Persistencia (M-10):** stores JSON por proyecto (`data_root`), escritura atómica;
  fuente única de identidad de proyecto (contexto M-10 + binding dinámico M-42.2).
- **Integraciones:** `IntegrationManager` (descriptores M-25) + probes del servicio
  enterprise (M-38) como vía conectada; clases adaptadoras planas como librería.
- **Observabilidad (M-29/M-35):** eventos/métricas/alertas; las ejecuciones M-30 alimentan
  M-29 desde M-45.2 (`ingestExecutionHistory`).

## Verificaciones

| Control | Resultado |
|---|---|
| Un único runtime / runner / orquestador / API / registro de agentes / registro de skills / sistema de permisos (M-34) / sistema de evidencias | **PASS** — no se encontraron segundos motores en producción (los “segundos” son arneses de test: CLI falso, docker falso, IdP local — declarados como tales) |
| Separación núcleo/adaptadores | PASS — QA Core decide; Playwright/api-testing desacoplados |
| Contratos API versionados (`/api/v1`, OpenAPI generado desde la tabla de rutas) | PASS |
| Concurrencia | PASS con límite: stores de archivos sin locks inter-proceso → una instancia por root (documentado) |
| Manejo de errores / trazabilidad (M-21 + auditoría M-31/M-37) | PASS |
| Compatibilidad histórica | PASS — formatos aditivos (v1→v2 en vault, campos nuevos con defaults); suites históricas verdes |
| Código duplicado | Resuelto en lo estructural (adaptadores unificados M-45.2); subsiste superficie triple de Jira a nivel conceptual (skill + adaptador + conector) sin duplicación de ejecución |
| Código muerto | Adaptadores anidados M-13 reducidos a re-exports; `missionOperations.run` corregido (M-45.2) |
| Dependencias circulares | Sin hallazgos en la revisión por imports (capas: core ← servicios ← API ← CLI/Dashboard) |

## Deuda técnica observada (no bloqueante)

- 33 menciones TODO/FIXME sin clasificar (heredado).
- Dos escritores atómicos JSON propios (catálogo M-42.1 y test-management M-42.3) en vez de helper común.
- `github-actions` probe local con `verified:false` permanente (honesto, pero superficie redundante).
