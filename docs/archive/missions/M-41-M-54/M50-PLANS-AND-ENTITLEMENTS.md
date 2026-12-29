# M-50 — Planes y Entitlements

> **Estado:** implementado localmente, sin commits/push/tags/releases.  
> **Archivos:** `automation/commercial/commercial-contracts.ts`, `automation/commercial/commercial-service.ts`.  
> **Rutas API:** `GET /api/v1/commercial/plans`, `GET /api/v1/commercial/plans/:planId`, `GET /api/v1/commercial/organizations/:orgId/plan`, `GET /api/v1/commercial/organizations/:orgId/entitlements`.

## 1. Catálogo de planes

Cinco planes iniciales (propuestas, no requisitos rígidos):

| Plan | Usuarios | Equipos | Proyectos | Ejecuciones/mes | Misiones autónomas concurrentes | Integraciones | Retención evidencia | Reportes avanzados | Auditoría avanzada | Soporte prioritario |
|------|----------|---------|-----------|-----------------|---------------------------------|---------------|---------------------|--------------------|--------------------|---------------------|
| Free | 5 | 2 | 3 | 100 | 0 | 2 | 30 días | No | No | No |
| Trial | 10 | 5 | 10 | 500 | 2 | 5 | 90 días | Sí | Sí | No |
| Team | 25 | 10 | 25 | 2000 | 5 | 10 | 180 días | Sí | Sí | No |
| Business | 100 | 50 | 100 | 10000 | 20 | 50 | 365 días | Sí | Sí | Sí |
| Enterprise | ilimitado | ilimitado | ilimitado | ilimitado | ilimitado | ilimitado | ilimitada | Sí | Sí | Sí |

Los nombres y límites son propuestas iniciales, no requisitos rígidos. El sistema permite modificar planes sin reescribir la lógica central.

## 2. Capacidades (features) configurables

Cada plan define un conjunto de features con estado habilitado/deshabilitado y límite numérico opcional:

- `manual_testing` — Pruebas manuales desde el Dashboard
- `visual_execution` — Ejecución visual con Playwright
- `basic_reports` — Reportes JSON/HTML por ejecución
- `autonomous_missions` — Operación autopiloto con qa-lead
- `private_integrations` — Conectores enterprise autenticados
- `advanced_reports` — Insights de calidad y tendencias
- `advanced_audit` — Cadena de trazabilidad y exportación de auditoría
- `priority_support` — Soporte prioritario (documentado, sin SLA real)

## 3. Entitlements (derechos y límites)

### 3.1 Aplicación en backend

Los límites se aplican en la API M-31 a través de `CommercialService`:

- `checkEntitlement(organizationId, featureId, currentUsage)` → `{ result, limit, current_usage, reason }`
- `requireEntitlement(organizationId, featureId, currentUsage)` → lanza `CommercialError` si denegado

### 3.2 Resultados de verificación

| Resultado | Significado |
|-----------|-------------|
| `ALLOWED` | La operación está permitida |
| `DENIED_LIMIT` | Límite numérico alcanzado |
| `DENIED_FEATURE` | Característica no incluida en el plan |
| `DENIED_PLAN_EXPIRED` | Plan expirado |

### 3.3 Snapshot de entitlements

`GET /api/v1/commercial/organizations/:orgId/entitlements` devuelve el estado completo de límites: plan, usos actuales, porcentajes, estados (OK/WARNING/EXCEEDED) y estado general.

## 4. Overrides por organización

- `plan_override`: solo un administrador de plataforma (permiso `users:manage`) puede establecerlo.
- Una organización **no puede** modificar sus propios entitlements sin autorización de plataforma.
- Ruta: `POST /api/v1/commercial/organizations/:orgId/plan-override`

## 5. Aislamiento multi-tenant

- Los entitlements y límites son por organización.
- Una organización no puede ver ni modificar los límites de otra.
- Los datos de plan se almacenan junto al TenantStore de M-47 (`automation/.security/`), sin duplicar persistencia.

## 6. Contratos

- `commercial-contracts.ts`: `Plan`, `PlanFeature`, `PublicPlan`, `OrganizationPlanAssignment`, `EntitlementCheck`, `OrganizationEntitlementSnapshot`, `CommercialError`, `DEFAULT_PLANS`, `findPlan`, `publicPlan`, `listPublicPlans`, `planFeatureLimit`.
- `commercial-service.ts`: `CommercialService` con métodos `listPlans`, `getPlan`, `assignPlanToOrganization`, `getOrganizationPlan`, `checkEntitlement`, `requireEntitlement`, `getOrganizationEntitlementSnapshot`, `setPlanOverride`, `getOrganizationCommercialConfig`.

## 7. Pruebas (automation/tests/m50-commercial.spec.ts)

| Test | Qué verifica |
|------|-------------|
| 1 | Catálogo público: 5 planes esperados |
| 2 | Plan Free: límites y características deshabilitadas |
| 3 | Plan Enterprise: límites ilimitados (null) |
| 4 | `publicPlan` no expone metadatos internos |
| 5 | Entitlement permitido bajo el límite |
| 6 | Entitlement denegado por límite alcanzado |
| 7 | Entitlement denegado por característica no incluida |
| 8 | `requireEntitlement` lanza `CommercialError` |
| 9 | Snapshot de entitlements refleja estado de límites |
| 15-16 | Aislamiento multi-tenant: límites por organización |
| 17-18 | Overrides de plan (solo administrador de plataforma) |

## 8. Limitaciones

- Los precios en `price_monthly_usd_cents` son referenciales para documentación interna, nunca se cargan.
- No hay sincronización con proveedor de facturación real (sandbox).
- Los límites de "ejecuciones por mes" se miden manualmente vía query parameter; no hay medición automática por período (pendiente de scheduler M-29/M-30).
