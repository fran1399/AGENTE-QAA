/**
 * M-50 - Contratos comerciales: planes, entitlements, suscripciones y facturacion.
 *
 * Extiende M-34 (identidad/RBAC), M-47 (multi-tenancy) y M-31 (API) sin
 * duplicar autenticacion, permisos ni persistencia. Toda la autorizacion
 * comercial se aplica en backend; el frontend solo muestra estado.
 *
 * Ningun cargo real, ningun dato de tarjeta, ningun proveedor de facturacion
 * real simulado como operativo. El proveedor de facturacion es un sandbox
 * local claramente identificado hasta que exista un proveedor autorizado.
 */

import type { ApiRole, ApiPermission } from '../api/api-contracts.js';
import type { OrganizationStatus } from '../security/multitenant-contracts.js';

// ---------------------------------------------------------------------------
// Planes comerciales
// ---------------------------------------------------------------------------

export type PlanId = 'free' | 'trial' | 'team' | 'business' | 'enterprise';

export type PlanStatus = 'ACTIVE' | 'RETIRED' | 'DRAFT';

export interface PlanFeature {
  /** Identificador unico de la capacidad (ej. 'autonomous_missions', 'private_integrations'). */
  feature_id: string;
  /** Nombre legible para la UI. */
  label: string;
  /** Descripcion de la capacidad. */
  description: string;
  /** Si el plan incluye esta capacidad. */
  enabled: boolean;
  /** Limite numerico si aplica (ej. cantidad maxima de misiones concurrentes). `null` = ilimitado o no aplicable. */
  limit: number | null;
  /** Unidad del limite (ej. 'mes', 'dia', 'organizacion', 'proyecto'). */
  unit: string | null;
}

export interface Plan {
  plan_id: PlanId;
  name: string;
  description: string;
  status: PlanStatus;
  /** Precio referencial solo para documentacion interna. Nunca es un cargo real. */
  price_monthly_usd_cents: number | null;
  /** Moneda de referencia (solo documento, sin cobro). */
  currency: string | null;
  /** Capacidades y limites del plan. */
  features: PlanFeature[];
  /** Limite de usuarios activos en la organizacion. `null` = sin limite por plan. */
  max_users: number | null;
  /** Limite de equipos en la organizacion. `null` = sin limite por plan. */
  max_teams: number | null;
  /** Limite de proyectos en la organizacion. `null` = sin limite por plan. */
  max_projects: number | null;
  /** Limite de ejecuciones por mes. `null` = sin limite por plan. */
  max_executions_per_month: number | null;
  /** Limite de misiones autonomas concurrentes. `null` = sin limite por plan. */
  max_autonomous_missions_concurrent: number | null;
  /** Limite de integraciones activas. `null` = sin limite por plan. */
  max_integrations: number | null;
  /** Retencion de evidencias en dias. `null` = retencion por defecto. */
  evidence_retention_days: number | null;
  /** Reportes avanzados disponibles. */
  advanced_reports: boolean;
  /** Auditoria de acceso avanzada. */
  advanced_audit: boolean;
  /** Soporte prioritario (documentado, no un SLA real). */
  priority_support: boolean;
  created_at: string;
  updated_at: string;
}

/** Resultado publico de un plan (sin metadatos internos de administracion). */
export interface PublicPlan {
  plan_id: PlanId;
  name: string;
  description: string;
  status: PlanStatus;
  features: PublicPlanFeature[];
  max_users: number | null;
  max_teams: number | null;
  max_projects: number | null;
  max_executions_per_month: number | null;
  max_autonomous_missions_concurrent: number | null;
  max_integrations: number | null;
  evidence_retention_days: number | null;
  advanced_reports: boolean;
  advanced_audit: boolean;
  priority_support: boolean;
}

export interface PublicPlanFeature {
  feature_id: string;
  label: string;
  description: string;
  enabled: boolean;
  limit: number | null;
  unit: string | null;
}

/** Asignacion de plan a una organizacion (extiende M-47 OrganizationRecord con plan_id). */
export interface OrganizationPlanAssignment {
  organization_id: string;
  plan_id: PlanId;
  /** Fecha en que se asigno el plan. */
  assigned_at: string;
  /** Fecha de renovacion/expiracion del plan (para planes temporales como trial). */
  expires_at: string | null;
  /** Usuario que asigno el plan. */
  assigned_by: string;
  /** Motivo del cambio. */
  reason: string | null;
}

// ---------------------------------------------------------------------------
// Entitlements (derechos y limites)
// ---------------------------------------------------------------------------

export type EntitlementCheckResult = 'ALLOWED' | 'DENIED_LIMIT' | 'DENIED_FEATURE' | 'DENIED_PLAN_EXPIRED';

export interface EntitlementCheck {
  organization_id: string;
  feature_id: string;
  result: EntitlementCheckResult;
  current_usage: number | null;
  limit: number | null;
  plan_id: PlanId;
  reason: string | null;
  checked_at: string;
}

/** Snapshot de consumo de una organizacion para mostrar en UI y admin. */
export interface OrganizationEntitlementSnapshot {
  organization_id: string;
  plan_id: PlanId;
  plan_name: string;
  plan_status: PlanStatus;
  expires_at: string | null;
  entitlements: Array<{
    feature_id: string;
    enabled: boolean;
    current_usage: number | null;
    limit: number | null;
    unit: string | null;
    percent_of_limit: number | null;
    status: 'OK' | 'WARNING' | 'EXCEEDED';
  }>;
  users: { current: number; limit: number | null; status: 'OK' | 'WARNING' | 'EXCEEDED' };
  teams: { current: number; limit: number | null; status: 'OK' | 'WARNING' | 'EXCEEDED' };
  projects: { current: number; limit: number | null; status: 'OK' | 'WARNING' | 'EXCEEDED' };
  executions_this_month: { current: number; limit: number | null; status: 'OK' | 'WARNING' | 'EXCEEDED' };
  autonomous_missions_concurrent: { current: number; limit: number | null; status: 'OK' | 'WARNING' | 'EXCEEDED' };
  integrations: { current: number; limit: number | null; status: 'OK' | 'WARNING' | 'EXCEEDED' };
  overall_status: 'OK' | 'WARNING' | 'EXCEEDED' | 'PLAN_EXPIRED';
}

// ---------------------------------------------------------------------------
// Suscripciones y facturacion (sandbox local)
// ---------------------------------------------------------------------------

export type SubscriptionStatus =
  | 'ACTIVE'
  | 'PAST_DUE'
  | 'CANCELED'
  | 'UNPAID'
  | 'TRIALING'
  | 'EXPIRED'
  | 'PAUSE';

export type BillingProvider = 'SANDBOX_LOCAL' | 'STRIPE' | 'OTHER';

export interface Subscription {
  subscription_id: string;
  organization_id: string;
  plan_id: PlanId;
  status: SubscriptionStatus;
  /** Proveedor de facturacion (siempre SANDBOX_LOCAL hasta proveedor real autorizado). */
  provider: BillingProvider;
  /** ID de suscripcion en el proveedor (sandbox genera uno local). */
  provider_subscription_id: string | null;
  started_at: string;
  /** Periodo actual de facturacion. */
  current_period_start: string;
  current_period_end: string;
  /** Fecha de cancelacion programada (si aplica). */
  cancel_at: string | null;
  /** Fecha en que se cancelo realmente. */
  canceled_at: string | null;
  /** Motivo de cancelacion. */
  cancel_reason: string | null;
  /** Monto referencial del periodo (sin cargo real). */
  amount_cents: number | null;
  currency: string | null;
  /** Ultimo intento de facturacion. */
  last_invoice_at: string | null;
  /** Proximo intento de facturacion. */
  next_invoice_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Invoice {
  invoice_id: string;
  organization_id: string;
  subscription_id: string;
  status: 'DRAFT' | 'ISSUED' | 'PAID' | 'VOID' | 'UNCOLLECTIBLE';
  amount_cents: number;
  currency: string;
  issued_at: string;
  due_at: string | null;
  paid_at: string | null;
  /** Descripcion de lineas (no datos de tarjeta). */
  line_items: Array<{ description: string; quantity: number; amount_cents: number }>;
  /** Referencia del proveedor (sandbox local). */
  provider_invoice_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface BillingEvent {
  event_id: string;
  organization_id: string;
  /** Tipo de evento de facturacion (ej. 'subscription.created', 'invoice.paid', 'payment.failed'). */
  event_type: string;
  provider: BillingProvider;
  /** ID del evento en el proveedor para idempotencia. */
  provider_event_id: string | null;
  /** Ya fue procesado este evento (idempotencia). */
  processed: boolean;
  processed_at: string | null;
  /** Datos del evento (sin secretos ni datos de tarjeta). */
  payload: Record<string, unknown>;
  received_at: string;
}

// ---------------------------------------------------------------------------
// Uso y medicion (metering)
// ---------------------------------------------------------------------------

export type MeterType =
  | 'users'
  | 'teams'
  | 'projects'
  | 'executions'
  | 'autonomous_missions'
  | 'integrations'
  | 'evidence_storage_mb';

export interface MeterRecord {
  organization_id: string;
  meter_type: MeterType;
  /** Periodo de medicion (ej. '2026-12'). */
  period: string;
  value: number;
  updated_at: string;
}

// ---------------------------------------------------------------------------
// Configuracion y overrides de organizacion
// ---------------------------------------------------------------------------

export interface OrganizationCommercialConfig {
  organization_id: string;
  /** Override de plan aprobado por administrador de plataforma (no autogestionable por la org). */
  plan_override: PlanId | null;
  /** Motivo del override. */
  override_reason: string | null;
  /** Usuario de plataforma que establecio el override. */
  override_set_by: string | null;
  override_set_at: string | null;
  /** Notificaciones de limite habilitadas para la organizacion. */
  limit_notifications_enabled: boolean;
  /** Email de contacto para facturacion. */
  billing_contact_email: string | null;
  updated_at: string;
}

// ---------------------------------------------------------------------------
// Errores comerciales
// ---------------------------------------------------------------------------

export class CommercialError extends Error {
  constructor(
    readonly code:
      | 'PLAN_NOT_FOUND'
      | 'PLAN_NOT_ACTIVE'
      | 'ORG_NOT_FOUND'
      | 'ORG_NOT_ACTIVE'
      | 'ENTITLEMENT_DENIED'
      | 'LIMIT_EXCEEDED'
      | 'PLAN_EXPIRED'
      | 'SUBSCRIPTION_NOT_FOUND'
      | 'BILLING_PROVIDER_NOT_CONFIGURED'
      | 'IDEMPOTENCY_CONFLICT'
      | 'CANNOT_CHANGE_OWN_ENTITLEMENTS'
      | 'VALIDATION_ERROR',
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'CommercialError';
  }
}

// ---------------------------------------------------------------------------
// Planes por defecto (catalogo inicial, sin precios comerciales definitivos)
// ---------------------------------------------------------------------------

export const DEFAULT_PLANS: Plan[] = [
  {
    plan_id: 'free',
    name: 'Free',
    description: 'Plan inicial para equipos pequenos y evaluacion local.',
    status: 'ACTIVE',
    price_monthly_usd_cents: 0,
    currency: 'USD',
    features: [
      { feature_id: 'manual_testing', label: 'Pruebas manuales', description: 'Ejecucion manual de casos desde el Dashboard.', enabled: true, limit: null, unit: null },
      { feature_id: 'visual_execution', label: 'Ejecucion visual', description: 'Ejecucion de suites con Playwright desde el navegador.', enabled: true, limit: null, unit: null },
      { feature_id: 'basic_reports', label: 'Reportes basicos', description: 'Reportes JSON/HTML por ejecucion.', enabled: true, limit: null, unit: null },
      { feature_id: 'autonomous_missions', label: 'Misiones autonomas', description: 'Operacion autopiloto con qa-lead.', enabled: false, limit: 0, unit: 'mes' },
      { feature_id: 'private_integrations', label: 'Integraciones privadas', description: 'Conectores enterprise autenticados.', enabled: false, limit: 0, unit: 'organizacion' },
      { feature_id: 'advanced_reports', label: 'Reportes avanzados', description: 'Insights de calidad y tendencias.', enabled: false, limit: null, unit: null },
      { feature_id: 'advanced_audit', label: 'Auditoria avanzada', description: 'Cadena de trazabilidad y exportacion de auditoria.', enabled: false, limit: null, unit: null },
      { feature_id: 'priority_support', label: 'Soporte prioritario', description: 'Atencion prioritaria (documentado, sin SLA real).', enabled: false, limit: null, unit: null },
    ],
    max_users: 5,
    max_teams: 2,
    max_projects: 3,
    max_executions_per_month: 100,
    max_autonomous_missions_concurrent: 0,
    max_integrations: 2,
    evidence_retention_days: 30,
    advanced_reports: false,
    advanced_audit: false,
    priority_support: false,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    plan_id: 'trial',
    name: 'Trial',
    description: 'Prueba temporal de capacidades Business con fecha de expiracion.',
    status: 'ACTIVE',
    price_monthly_usd_cents: 0,
    currency: 'USD',
    features: [
      { feature_id: 'manual_testing', label: 'Pruebas manuales', description: 'Ejecucion manual de casos desde el Dashboard.', enabled: true, limit: null, unit: null },
      { feature_id: 'visual_execution', label: 'Ejecucion visual', description: 'Ejecucion de suites con Playwright desde el navegador.', enabled: true, limit: null, unit: null },
      { feature_id: 'basic_reports', label: 'Reportes basicos', description: 'Reportes JSON/HTML por ejecucion.', enabled: true, limit: null, unit: null },
      { feature_id: 'autonomous_missions', label: 'Misiones autonomas', description: 'Operacion autopiloto con qa-lead.', enabled: true, limit: 5, unit: 'mes' },
      { feature_id: 'private_integrations', label: 'Integraciones privadas', description: 'Conectores enterprise autenticados.', enabled: true, limit: 5, unit: 'organizacion' },
      { feature_id: 'advanced_reports', label: 'Reportes avanzados', description: 'Insights de calidad y tendencias.', enabled: true, limit: null, unit: null },
      { feature_id: 'advanced_audit', label: 'Auditoria avanzada', description: 'Cadena de trazabilidad y exportacion de auditoria.', enabled: true, limit: null, unit: null },
      { feature_id: 'priority_support', label: 'Soporte prioritario', description: 'Atencion prioritaria (documentado, sin SLA real).', enabled: false, limit: null, unit: null },
    ],
    max_users: 10,
    max_teams: 5,
    max_projects: 10,
    max_executions_per_month: 500,
    max_autonomous_missions_concurrent: 2,
    max_integrations: 5,
    evidence_retention_days: 90,
    advanced_reports: true,
    advanced_audit: true,
    priority_support: false,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    plan_id: 'team',
    name: 'Team',
    description: 'Plan para equipos de trabajo en crecimiento.',
    status: 'ACTIVE',
    price_monthly_usd_cents: null,
    currency: 'USD',
    features: [
      { feature_id: 'manual_testing', label: 'Pruebas manuales', description: 'Ejecucion manual de casos desde el Dashboard.', enabled: true, limit: null, unit: null },
      { feature_id: 'visual_execution', label: 'Ejecucion visual', description: 'Ejecucion de suites con Playwright desde el navegador.', enabled: true, limit: null, unit: null },
      { feature_id: 'basic_reports', label: 'Reportes basicos', description: 'Reportes JSON/HTML por ejecucion.', enabled: true, limit: null, unit: null },
      { feature_id: 'autonomous_missions', label: 'Misiones autonomas', description: 'Operacion autopiloto con qa-lead.', enabled: true, limit: 20, unit: 'mes' },
      { feature_id: 'private_integrations', label: 'Integraciones privadas', description: 'Conectores enterprise autenticados.', enabled: true, limit: 10, unit: 'organizacion' },
      { feature_id: 'advanced_reports', label: 'Reportes avanzados', description: 'Insights de calidad y tendencias.', enabled: true, limit: null, unit: null },
      { feature_id: 'advanced_audit', label: 'Auditoria avanzada', description: 'Cadena de trazabilidad y exportacion de auditoria.', enabled: true, limit: null, unit: null },
      { feature_id: 'priority_support', label: 'Soporte prioritario', description: 'Atencion prioritaria (documentado, sin SLA real).', enabled: false, limit: null, unit: null },
    ],
    max_users: 25,
    max_teams: 10,
    max_projects: 25,
    max_executions_per_month: 2000,
    max_autonomous_missions_concurrent: 5,
    max_integrations: 10,
    evidence_retention_days: 180,
    advanced_reports: true,
    advanced_audit: true,
    priority_support: false,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    plan_id: 'business',
    name: 'Business',
    description: 'Plan para organizaciones con múltiples equipos y requerimientos de auditoria.',
    status: 'ACTIVE',
    price_monthly_usd_cents: null,
    currency: 'USD',
    features: [
      { feature_id: 'manual_testing', label: 'Pruebas manuales', description: 'Ejecucion manual de casos desde el Dashboard.', enabled: true, limit: null, unit: null },
      { feature_id: 'visual_execution', label: 'Ejecucion visual', description: 'Ejecucion de suites con Playwright desde el navegador.', enabled: true, limit: null, unit: null },
      { feature_id: 'basic_reports', label: 'Reportes basicos', description: 'Reportes JSON/HTML por ejecucion.', enabled: true, limit: null, unit: null },
      { feature_id: 'autonomous_missions', label: 'Misiones autonomas', description: 'Operacion autopiloto con qa-lead.', enabled: true, limit: 100, unit: 'mes' },
      { feature_id: 'private_integrations', label: 'Integraciones privadas', description: 'Conectores enterprise autenticados.', enabled: true, limit: 50, unit: 'organizacion' },
      { feature_id: 'advanced_reports', label: 'Reportes avanzados', description: 'Insights de calidad y tendencias.', enabled: true, limit: null, unit: null },
      { feature_id: 'advanced_audit', label: 'Auditoria avanzada', description: 'Cadena de trazabilidad y exportacion de auditoria.', enabled: true, limit: null, unit: null },
      { feature_id: 'priority_support', label: 'Soporte prioritario', description: 'Atencion prioritaria (documentado, sin SLA real).', enabled: true, limit: null, unit: null },
    ],
    max_users: 100,
    max_teams: 50,
    max_projects: 100,
    max_executions_per_month: 10000,
    max_autonomous_missions_concurrent: 20,
    max_integrations: 50,
    evidence_retention_days: 365,
    advanced_reports: true,
    advanced_audit: true,
    priority_support: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    plan_id: 'enterprise',
    name: 'Enterprise',
    description: 'Plan para organizaciones grandes con requerimientos personalizados.',
    status: 'ACTIVE',
    price_monthly_usd_cents: null,
    currency: 'USD',
    features: [
      { feature_id: 'manual_testing', label: 'Pruebas manuales', description: 'Ejecucion manual de casos desde el Dashboard.', enabled: true, limit: null, unit: null },
      { feature_id: 'visual_execution', label: 'Ejecucion visual', description: 'Ejecucion de suites con Playwright desde el navegador.', enabled: true, limit: null, unit: null },
      { feature_id: 'basic_reports', label: 'Reportes basicos', description: 'Reportes JSON/HTML por ejecucion.', enabled: true, limit: null, unit: null },
      { feature_id: 'autonomous_missions', label: 'Misiones autonomas', description: 'Operacion autopiloto con qa-lead.', enabled: true, limit: null, unit: 'mes' },
      { feature_id: 'private_integrations', label: 'Integraciones privadas', description: 'Conectores enterprise autenticados.', enabled: true, limit: null, unit: 'organizacion' },
      { feature_id: 'advanced_reports', label: 'Reportes avanzados', description: 'Insights de calidad y tendencias.', enabled: true, limit: null, unit: null },
      { feature_id: 'advanced_audit', label: 'Auditoria avanzada', description: 'Cadena de trazabilidad y exportacion de auditoria.', enabled: true, limit: null, unit: null },
      { feature_id: 'priority_support', label: 'Soporte prioritario', description: 'Atencion prioritaria (documentado, sin SLA real).', enabled: true, limit: null, unit: null },
    ],
    max_users: null,
    max_teams: null,
    max_projects: null,
    max_executions_per_month: null,
    max_autonomous_missions_concurrent: null,
    max_integrations: null,
    evidence_retention_days: null,
    advanced_reports: true,
    advanced_audit: true,
    priority_support: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
];

/** Plan por defecto para organizaciones nuevas. */
export const DEFAULT_ORG_PLAN_ID: PlanId = 'free';

/** Busca un plan por id en el catalogo. */
export function findPlan(planId: PlanId): Plan | undefined {
  return DEFAULT_PLANS.find((p) => p.plan_id === planId);
}

/** Devuelve una copia publica de un plan (sin metadatos internos). */
export function publicPlan(plan: Plan): PublicPlan {
  return {
    plan_id: plan.plan_id,
    name: plan.name,
    description: plan.description,
    status: plan.status,
    features: plan.features.map((f) => ({
      feature_id: f.feature_id,
      label: f.label,
      description: f.description,
      enabled: f.enabled,
      limit: f.limit,
      unit: f.unit,
    })),
    max_users: plan.max_users,
    max_teams: plan.max_teams,
    max_projects: plan.max_projects,
    max_executions_per_month: plan.max_executions_per_month,
    max_autonomous_missions_concurrent: plan.max_autonomous_missions_concurrent,
    max_integrations: plan.max_integrations,
    evidence_retention_days: plan.evidence_retention_days,
    advanced_reports: plan.advanced_reports,
    advanced_audit: plan.advanced_audit,
    priority_support: plan.priority_support,
  };
}

/** Lista todos los planes en formato publico. */
export function listPublicPlans(): PublicPlan[] {
  return DEFAULT_PLANS.map(publicPlan);
}

/** Obtiene el limite de una caracteristica para un plan. */
export function planFeatureLimit(plan: Plan, featureId: string): { enabled: boolean; limit: number | null; unit: string | null } {
  const f = plan.features.find((feat) => feat.feature_id === featureId);
  if (!f) return { enabled: false, limit: null, unit: null };
  return { enabled: f.enabled, limit: f.limit, unit: f.unit };
}
