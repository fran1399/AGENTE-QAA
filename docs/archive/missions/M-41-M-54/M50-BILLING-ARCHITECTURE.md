# M-50 — Arquitectura de Facturación (Sandbox Local)

> **Estado:** implementado localmente como SANDBOX, sin commits/push/tags/releases.  
> **NOT VERIFIED** para uso productivo.  
> **Archivos:** `automation/commercial/commercial-billing.ts`, `automation/commercial/commercial-service.ts`.  
> **Rutas API:** `POST /api/v1/commercial/organizations/:orgId/subscription`, `POST /api/v1/commercial/subscriptions/:subscriptionId/cancel`, `POST /api/v1/commercial/organizations/:orgId/invoices`, `POST /api/v1/commercial/billing/events`.

## 1. Principio fundamental

Ningún cargo real. Ningún dato de tarjeta. El proveedor de facturación es un **sandbox local claramente identificado** hasta que exista un proveedor autorizado.

## 2. Proveedor de facturación sandbox

`SandboxBillingProvider` implementa:

| Operación | Qué hace | Cargo real |
|-----------|----------|------------|
| `createSubscription` | Crea suscripción en store comercial, registra evento idempotente | No |
| `cancelSubscription` | Cancela suscripción, registra evento | No |
| `issueInvoice` | Emite factura con línea de items, sin datos de tarjeta | No |
| `markInvoicePaid` | Marca factura como pagada (simulado) | No |
| `processIncomingEvent` | Procesa evento entrante con idempotencia por `provider_event_id` | No |
| `listInvoices` | Lista facturas de una organización | No |
| `reconcile` | No hay proveedor externo con quien reconciliar | N/A |

## 3. Suscripciones

- Estado: `ACTIVE`, `TRIALING`, `CANCELED`, `PAST_DUE`, `UNPAID`, `EXPIRED`, `PAUSE`
- Proveedor: siempre `SANDBOX_LOCAL`
- `provider_subscription_id`: generado localmente (`SANDBOX-<uuid>`)
- Periodo de facturación: 30 días por defecto
- Una organización puede tener múltiples suscripciones en el historial, pero solo una activa a la vez

## 4. Facturas

- Estado: `DRAFT`, `ISSUED`, `PAID`, `VOID`, `UNCOLLECTIBLE`
- Líneas de factura: descripción, cantidad, monto en centavos
- `provider_invoice_id`: generado localmente (`SANDBOX-INV-<uuid>`)
- **No se almacenan datos de tarjeta** en ningún campo
- Monto puede ser 0 (gratis) si `allowZeroAmount` está habilitado (sandbox por defecto lo permite)

## 5. Eventos de facturación (idempotencia)

- Cada evento tiene `provider_event_id` para idempotencia
- Si un evento con el mismo `provider_event_id` y proveedor ya fue procesado, no se duplica
- Campo `processed` / `processed_at` para rastreo
- Payload sin secretos ni datos de tarjeta

## 6. Integración con la API

El proveedor sandbox se inyecta en `QaApiServer` vía `QaApiServerOptions.sandboxBillingProvider`. El CLI de API (`automation/api/cli.ts`) lo construye automáticamente junto al `CommercialService`.

## 7. Advertencia de sandbox

`sandboxNotice()` devuelve un mensaje claro:

> "Este proveedor de facturación es un SANDBOX local. No realiza cargos reales, no almacena datos de tarjeta y no se conecta a proveedores externos. NOT VERIFIED para uso productivo hasta que se integre un proveedor autorizado."

## 8. Pruebas (automation/tests/m50-commercial.spec.ts)

| Test | Qué verifica |
|------|-------------|
| 10 | Crear suscripción sandbox (sin cargo real) |
| 11 | Cancelar suscripción sandbox |
| 12 | Emitir factura sandbox (sin datos de tarjeta) |
| 13 | Eventos de facturación idempotentes por provider_event_id |
| 14 | Aviso claro de sandbox (SANDBOX, cargos reales, NOT VERIFIED) |

## 9. Limitaciones y estados

| Estado | Significado |
|--------|-------------|
| `READY LOCAL` | Código implementado y probado localmente |
| `NOT VERIFIED` | Proveedor de facturación real no integrado |
| `BLOCKED` | No hay proveedor de facturación autorizado disponible |

## 10. Preparación para proveedor real

Cuando se autorice un proveedor real (Stripe u otro), se debe:
1. Implementar una nueva clase que implemente la misma interfaz de `SandboxBillingProvider`
2. Configurar credenciales de mínimo privilegio (nunca en el repositorio)
3. Verificar `testConnection` con `verified:true`
4. Registrar una operación real como evidencia
5. Cambiar `isSandboxBilling()` a `false` y marcar como verificado

Hasta entonces, el sandbox permanece `NOT VERIFIED` y no debe considerarse facturación operativa.
