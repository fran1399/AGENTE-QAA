# M-51 — Arquitectura Final de QANTERA

> **Estado:** consolidada y verificada localmente.  
> **Fecha:** 2026-12-19  
> **Alcance:** M-01 a M-51 (cierre del roadmap actual).

## 1. Visión general

QANTERA es una plataforma de AI Quality Engineering multiagente con arquitectura monolítica lógica (un único camino de ejecución por capa) desplegada sobre Node.js + Python QA Core. No hay motores paralelos ni duplicación de infraestructura.

## 2. Capas de arquitectura

| Capa | Componente | Responsabilidad | Estado |
|------|-----------|-----------------|--------|
| QA Core | `qa/` (Python) | Contratos JSON Schema, pre-flight ejecutable, validador de contratos | READY LOCAL |
| Agentes | `.opencode/agents/` | 16 agentes (1 coordinador + 15 especialistas) con capacidades declaradas | READY LOCAL |
| Skills | `.opencode/skills/` | 17 skills reutilizables (procedimientos, no código ejecutable) | READY LOCAL |
| AgentRuntime | `automation/agents/agent-runtime.ts` | Único camino de ejecución de agentes (spawn sin shell, env scrubbing, TMP por tarea) | READY LOCAL |
| Orquestador | `automation/orchestration/` (M-26) | Misiones, planificación, delegación, supervisión, presupuestos, aprobaciones | READY LOCAL |
| Runner | `automation/runner/` (M-03/M-27) | Playwright CLI real, manifiestos, reportes JSON/HTML/JUnit, evidencia | READY LOCAL |
| Pipeline | `automation/pipeline/` (M-30) | Políticas, quality gates, composición con runner | READY LOCAL |
| API central | `automation/api/` (M-31) | Única puerta de acceso: autentica, autoriza, valida, audita, delega | READY LOCAL |
| Dashboard | `automation/dashboard/` (M-32/M-33) | SPA sin framework que solo consume la API M-31 | READY LOCAL |
| Persistencia | Stores JSON por proyecto (M-10) | Un store por proyecto, aislamiento FS, una instancia por root | READY LOCAL |
| Multi-tenancy | `automation/security/` (M-34/M-47) | Usuarios, roles, permisos, sesiones, organizaciones, equipos, membresías | READY LOCAL + ISOLATION VERIFIED |
| Secretos | `automation/security/envelope-crypto.ts`, `key-provider.ts` | Envelope encryption AES-256-GCM, DEK por secreto, KEK versionada, rotación/revocación | READY LOCAL (KMS externo NOT VERIFIED) |
| Observabilidad | `automation/observability/` (M-29/M-35) | Eventos, métricas, tendencias, flakiness, alertas | READY LOCAL |
| Integraciones | `automation/integrations/` (M-25/M-38/M-48) | Conectores enterprise con vault cifrado, SSRF guard, estados honestos | READY LOCAL + INTEGRATIONS VERIFIED |
| Comercial | `automation/commercial/` (M-50) | Planes, entitlements, suscripciones sandbox, facturación sandbox | READY LOCAL (sandbox NOT VERIFIED) |
| Inteligencia QA | `automation/qai-intelligence/` (M-49) | Motor de flujo de 14 etapas, reutiliza módulos existentes | Typecheck limpio, pruebas pendientes |

## 3. Principios de diseño

- **Un núcleo QA:** QA Core (Python) decide y valida; adaptadores ejecutan.
- **Un runtime:** AgentRuntime es el único camino de ejecución de agentes.
- **Un runner:** M-03/M-27 es el único runner de pruebas.
- **Un orquestador:** M-26 coordina por DI, no crea segundo runner ni store.
- **Una API:** M-31 es la única puerta de acceso; UI consume solo la API.
- **Una persistencia:** Stores JSON por proyecto, sin base de datos central duplicada.
- **Contratos unificados:** JSON Schemas en `qa/schema/` validados por `validate_contracts.py`.
- **Modelo de permisos:** M-34 RBAC con roles (viewer/tester/lead/admin) y permisos granulares.
- **Gestión de secretos:** Vault con envelope encryption, rotación y revocación guardada.
- **Modelo multi-tenant:** M-47 organizaciones/equipos/membresías con aislamiento en backend.

## 4. Detección de duplicaciones y código muerto

**No se detectaron duplicaciones de infraestructura crítica:**
- Un solo runner (M-03/M-27)
- Un solo orquestador (M-26)
- Una sola API (M-31)
- Un solo store de seguridad (M-34 SecurityStore + M-47 TenantStore + M-50 CommercialStore en el mismo directorio `.security`)
- Un solo modelo de reporte (M-02)

**No se detectaron contratos divergentes:** los contratos de API (`api-contracts.ts`), multi-tenancy (`multitenant-contracts.ts`) y comercial (`commercial-contracts.ts`) son consistentes entre sí.

**No se detectaron dependencias circulares:** las importaciones fluyen de capas superiores a inferiores (Dashboard → API → servicios de dominio → stores).

## 5. Módulos desconectados o endpoints obsoletos

**Todos los módulos están conectados:**
- M-47 (multi-tenancy) conectado a M-34 (security) y M-31 (API)
- M-48 (integraciones) conectado a M-25, M-38, M-31, M-47
- M-49 (inteligencia QA) conectado a M-12, M-18, M-19, M-22, M-24, M-26, M-28, M-29
- M-50 (comercial) conectado a M-34, M-47, M-31

**No se detectaron endpoints declarados pero no implementados:** todas las rutas en `routes.ts` tienen handler correspondiente en `api-server.ts`.

## 6. Consistencia API/UI/documentación

- **API ↔ UI:** Dashboard consume solo la API M-31 a través de `QaApiClient`. Todas las vistas tienen rutas y permisos definidos en `routes.ts`.
- **API ↔ Documentación:** Los contratos de API están en `api-contracts.ts` y documentados en `docs/reference/API-M31.md`.
- **UI ↔ Documentación:** Las vistas del dashboard están documentadas en `docs/reference/DASHBOARD-M32.md` y `docs/reference/WORKSPACE-M33.md`.

## 7. Decisión de arquitectura

**PASS:** La arquitectura es coherente, sin duplicaciones de infraestructura crítica, con contratos unificados y aislamiento multi-tenant aplicado en backend.

## 8. Limitaciones arquitectónicas

- Persistencia basada en archivos JSON (una instancia por root, sin base de datos centralizada)
- Multi-tenant a nivel de organización/equipo, no a nivel de base de datos
- Proveedores externos (KMS, IdP, conectores) implementados pero NOT VERIFIED contra servicios reales
- Sandbox de agentes implementado (fail-closed) pero aislamiento real en contenedor NOT VERIFIED (sin Docker daemon en el entorno)
