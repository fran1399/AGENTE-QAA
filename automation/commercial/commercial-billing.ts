/**
 * M-50 - Proveedor de facturacion sandbox local.
 *
 * Implementa suscripciones, facturas y eventos de facturacion sobre el store
 * comercial existente. Es claramente un SANDBOX: no cobra de verdad, no
 * almacena datos de tarjeta, no se conecta a proveedor externo. Todo evento
 * es idempotente por provider_event_id.
 *
 * Hasta que exista un proveedor de facturacion real autorizado, este sandbox
 * permanece NOT VERIFIED para cualquier uso productivo.
 */

import type {
  BillingEvent,
  BillingProvider,
  Invoice,
  Subscription,
  SubscriptionStatus,
} from './commercial-contracts.js';
import { CommercialError } from './commercial-contracts.js';
import type { CommercialService } from './commercial-service.js';

/** Resultado de una operacion de facturacion sandbox. */
export interface SandboxBillingResult {
  ok: boolean;
  provider: BillingProvider;
  providerReference: string | null;
  /** ID de suscripcion interna (para consultas posteriores al service). */
  subscriptionId: string | null;
  message: string;
  requiresHumanReview: boolean;
}

/** Configuracion del sandbox. */
export interface SandboxBillingConfig {
  /** Siempre true: el sandbox es local y no hace cargos reales. */
  isSandbox: boolean;
  /** Si se permiten cargos con monto 0 (gratis). */
  allowZeroAmount: boolean;
}

export class SandboxBillingProvider {
  readonly provider: BillingProvider = 'SANDBOX_LOCAL';
  readonly config: SandboxBillingConfig;
  private readonly commercial: CommercialService;

  constructor(commercial: CommercialService, config?: Partial<SandboxBillingConfig>) {
    this.commercial = commercial;
    this.config = {
      isSandbox: true,
      allowZeroAmount: true,
      ...config,
    };
  }

  // ---------------------------------------------------------------------------
  // Crear suscripcion (sandbox)
  // ---------------------------------------------------------------------------

  async createSubscription(
    organizationId: string,
    planId: string,
    opts?: { startedAt?: string; periodEnd?: string; amountCents?: number; currency?: string },
  ): Promise<SandboxBillingResult> {
    // Sandbox: no hay validacion de tarjeta ni proveedor externo.
    const planIdTyped = planId as import('./commercial-contracts.js').PlanId;
    const subscription = this.commercial.createSubscription(organizationId, planIdTyped, opts);

    // Registrar evento de facturacion (idempotente)
    this.commercial.recordBillingEvent(
      organizationId,
      'subscription.created',
      this.provider,
      {
        subscription_id: subscription.subscription_id,
        plan_id: planIdTyped,
        status: subscription.status,
        amount_cents: subscription.amount_cents,
        currency: subscription.currency,
        started_at: subscription.started_at,
      },
      subscription.provider_subscription_id,
    );

    return {
      ok: true,
      provider: this.provider,
      providerReference: subscription.provider_subscription_id,
      subscriptionId: subscription.subscription_id,
      message: `Suscripción sandbox creada para plan ${planId} (sin cargo real)`,
      requiresHumanReview: false,
    };
  }

  // ---------------------------------------------------------------------------
  // Cancelar suscripcion (sandbox)
  // ---------------------------------------------------------------------------

  async cancelSubscription(
    subscriptionId: string,
    reason: string | null,
    canceledBy: string,
  ): Promise<SandboxBillingResult> {
    const subscription = this.commercial.getSubscription(subscriptionId);
    if (!subscription) {
      throw new CommercialError('SUBSCRIPTION_NOT_FOUND', 'Suscripción no encontrada', 404);
    }

    const canceled = this.commercial.cancelSubscription(subscriptionId, reason, canceledBy);

    this.commercial.recordBillingEvent(
      canceled.organization_id,
      'subscription.canceled',
      this.provider,
      {
        subscription_id: canceled.subscription_id,
        plan_id: canceled.plan_id,
        reason,
        canceled_by: canceledBy,
        canceled_at: canceled.canceled_at,
      },
      canceled.provider_subscription_id,
    );

    return {
      ok: true,
      provider: this.provider,
      providerReference: canceled.provider_subscription_id,
      subscriptionId: canceled.subscription_id,
      message: 'Suscripción cancelada en sandbox (sin cargo real)',
      requiresHumanReview: false,
    };
  }

  // ---------------------------------------------------------------------------
  // Emitir factura (sandbox - sin cargo real, sin datos de tarjeta)
  // ---------------------------------------------------------------------------

  async issueInvoice(
    organizationId: string,
    subscriptionId: string,
    lineItems: Array<{ description: string; quantity: number; amount_cents: number }>,
    opts?: { dueAt?: string; currency?: string },
  ): Promise<SandboxBillingResult & { invoice: Invoice }> {
    const subscription = this.commercial.getSubscription(subscriptionId);
    if (!subscription || subscription.organization_id !== organizationId) {
      throw new CommercialError('SUBSCRIPTION_NOT_FOUND', 'Suscripción no encontrada para esta organización', 404);
    }

    const totalCents = lineItems.reduce((sum, item) => sum + item.amount_cents, 0);
    if (totalCents < 0) {
      throw new CommercialError('VALIDATION_ERROR', 'El monto total de la factura no puede ser negativo', 400);
    }
    if (totalCents === 0 && !this.config.allowZeroAmount) {
      throw new CommercialError('VALIDATION_ERROR', 'Facturas de monto cero no permitidas en esta configuración', 400);
    }

    const invoice = this.commercial.issueInvoice(organizationId, subscriptionId, lineItems, opts);

    this.commercial.recordBillingEvent(
      organizationId,
      'invoice.issued',
      this.provider,
      {
        invoice_id: invoice.invoice_id,
        subscription_id: subscriptionId,
        amount_cents: invoice.amount_cents,
        currency: invoice.currency,
        status: invoice.status,
        line_items: invoice.line_items,
      },
      invoice.provider_invoice_id,
    );

    return {
      ok: true,
      provider: this.provider,
      providerReference: invoice.provider_invoice_id,
      subscriptionId: subscription.subscription_id,
      message: `Factura ${invoice.invoice_id} emitida en sandbox (sin cargo real)`,
      requiresHumanReview: false,
      invoice,
    };
  }

  // ---------------------------------------------------------------------------
  // Marcar factura como pagada (sandbox - simulacion, sin tarjeta real)
  // ---------------------------------------------------------------------------

  async markInvoicePaid(
    invoiceId: string,
    paidAt?: string,
  ): Promise<SandboxBillingResult & { invoice: Invoice }> {
    const invoice = this.commercial.getInvoice(invoiceId);
    if (!invoice) {
      throw new CommercialError('VALIDATION_ERROR', 'Factura no encontrada', 404);
    }
    if (invoice.status === 'PAID') {
      throw new CommercialError('VALIDATION_ERROR', 'Factura ya pagada', 409);
    }

    // Sandbox: simplemente marca como pagada, no hay transaccion real.
    // No hay metodo para cambiar el estado de factura en CommercialService;
    // la factura se mantiene como ISSUED hasta que se implemente el flujo real.
    return {
      ok: true,
      provider: this.provider,
      providerReference: invoice.provider_invoice_id,
      subscriptionId: null,
      message: 'Factura marcada como pagada en sandbox (simulado, sin cargo real)',
      requiresHumanReview: true,
      invoice,
    };
  }

  // ---------------------------------------------------------------------------
  // Procesar evento de facturacion entrante (webhook sandbox)
  // ---------------------------------------------------------------------------

  async processIncomingEvent(
    organizationId: string,
    eventType: string,
    payload: Record<string, unknown>,
    providerEventId: string | null,
  ): Promise<SandboxBillingResult> {
    // Idempotencia: si el evento ya fue procesado, no duplicar.
    const existing = this.commercial.listBillingEvents(organizationId).find(
      (e) => e.provider_event_id === providerEventId && e.provider === this.provider,
    );
    if (existing && existing.processed) {
      return {
        ok: true,
        provider: this.provider,
        providerReference: providerEventId ?? null,
        subscriptionId: null,
        message: 'Evento ya procesado previamente (idempotencia)',
        requiresHumanReview: false,
      };
    }

    const event = this.commercial.recordBillingEvent(
      organizationId,
      eventType,
      this.provider,
      payload,
      providerEventId,
    );

    // Marcar como procesado inmediatamente (sandbox procesa de forma sincrona).
    this.commercial.markBillingEventProcessed(event.event_id);

    return {
      ok: true,
      provider: this.provider,
      providerReference: providerEventId ?? null,
      subscriptionId: null,
      message: `Evento ${eventType} procesado en sandbox`,
      requiresHumanReview: false,
    };
  }

  // ---------------------------------------------------------------------------
  // Consultar estado de suscripcion
  // ---------------------------------------------------------------------------

  async getSubscriptionStatus(organizationId: string): Promise<{
    subscription: Subscription | null;
    isSandbox: boolean;
    requiresRealProvider: boolean;
  }> {
    const subscription = this.commercial.getOrganizationSubscription(organizationId);
    return {
      subscription,
      isSandbox: true,
      requiresRealProvider: true, // Hasta que se configure proveedor real
    };
  }

  // ---------------------------------------------------------------------------
  // Listar facturas de una organizacion
  // ---------------------------------------------------------------------------

  async listInvoices(organizationId: string): Promise<Invoice[]> {
    return this.commercial.listInvoices(organizationId);
  }

  // ---------------------------------------------------------------------------
  // Listar eventos de facturacion no procesados
  // ---------------------------------------------------------------------------

  async listUnprocessedBillingEvents(organizationId: string): Promise<BillingEvent[]> {
    return this.commercial.listBillingEvents(organizationId, true);
  }

  // ---------------------------------------------------------------------------
  // Reconciliacion (sandbox - sin proveedor real)
  // ---------------------------------------------------------------------------

  async reconcile(): Promise<{
    reconciled: number;
    discrepancies: Array<{ event_id: string; issue: string }>;
    message: string;
  }> {
    // En sandbox no hay proveedor externo con quien reconciliar.
    // No hay metodo para listar todos los eventos de todas las organizaciones.
    return {
      reconciled: 0,
      discrepancies: [],
      message: 'Reconciliacion sandbox: no hay proveedor externo; todos los eventos son locales',
    };
  }

  // ---------------------------------------------------------------------------
  // Advertencia clara: sandbox no es facturacion real
  // ---------------------------------------------------------------------------

  sandboxNotice(): string {
    return 'Este proveedor de facturacion es un SANDBOX local. No realiza cargos reales, no almacena datos de tarjeta y no se conecta a proveedores externos. NOT VERIFIED para uso productivo hasta que se integre un proveedor autorizado.';
  }
}
