# M-50 — Analítica de Producto

> **Estado:** arquitectura definida, reutiliza M-29 (observabilidad) y M-35 (alertas/calidad continua).  
> **Implementación pendiente:** eventos específicos de producto (onboarding, activación, adopción).

## 1. Objetivo

Medir la experiencia del producto con privacidad por diseño:
- Activación (onboarding completado)
- Uso de funcionalidades
- Ejecuciones
- Adopción de agentes
- Integraciones
- Retención de actividad
- Errores
- Rendimiento
- Consumo (entitlements)

## 2. Fuente de datos

Reutilizar M-29 `ObservabilityService` (eventos, métricas, tendencias) y M-35 `AlertEngine` (alertas, reglas). Las ejecuciones M-30 alimentan M-29 desde M-45.2.

No crear un segundo motor de analítica ni un segundo store de eventos.

## 3. Eventos de producto propuestos

| Evento | Origen | Datos (sin secretos) |
|--------|--------|---------------------|
| `onboarding.step_completed` | Dashboard onboarding | paso_id, paso_nombre, timestamp |
| `onboarding.completed` | Dashboard onboarding | organization_id, pasos_totales, duracion_ms |
| `organization.created` | API M-47 | organization_id, plan_id, owner_user_id |
| `plan.assigned` | API M-50 | organization_id, plan_id, assigned_by |
| `subscription.created` | API M-50 (sandbox) | organization_id, plan_id, provider |
| `execution.started` | API M-31 / M-27 | project_id, suite_id, execution_id |
| `execution.completed` | API M-31 / M-27 | project_id, suite_id, execution_id, resultado, duracion_ms |
| `agent.used` | API M-26 | mission_id, agent_id, task_id |
| `integration.configured` | API M-48 | project_id, adapter_id |
| `limit.warning` | API M-50 | organization_id, feature_id, porcentaje |
| `limit.exceeded` | API M-50 | organization_id, feature_id, porcentaje |
| `error.failed_execution` | API M-24 | project_id, execution_id, failure_classification |

## 4. Privacidad por diseño

- No registrar secretos, prompts sensibles ni datos personales innecesarios.
- Los eventos no contienen credenciales ni tokens.
- `user_id` se registra como identificador opaco, nunca como email o nombre real.
- Retención de eventos según el plan de la organización (`evidence_retention_days`).

## 5. Métricas de producto derivadas

| Métrica | Definición | Fuente |
|---------|-----------|--------|
| Tasa de activación | % de organizaciones que completan onboarding | Eventos onboarding |
| Uso de funcionalidades | % de organizaciones que usan cada feature | Eventos de uso |
| Ejecuciones por mes | Total de ejecuciones por organización | Eventos execution |
| Adopción de agentes | % de misiones que usan agentes autónomos | Eventos agent.used |
| Integraciones activas | Número de integraciones configuradas por organización | Eventos integration.configured |
| Retención de actividad | Organizaciones con actividad en los últimos 30 días | Eventos de uso |
| Errores | Fallos por tipo de clasificación | Eventos error.failed_execution |
| Consumo de límites | Uso actual vs límite por entitlement | API M-50 entitlements |

## 6. Implementación pendiente

Los eventos de producto específicos (onboarding, activación, plan asignado) no están aún instrumentados en el código. Se deben emitir desde:
- Dashboard onboarding (`automation/dashboard/views/onboarding.ts`) al completar cada paso
- API M-50 al asignar plan, crear suscripción, emitir factura
- API M-47 al crear organización

Hasta entonces, la analítica de producto queda como arquitectura definida sin instrumentación de eventos de producto.

## 7. Pruebas

No hay pruebas específicas de analítica de producto aún. Las pruebas M-29 (30/30) y M-35 (29/29) cubren la infraestructura subyacente.
