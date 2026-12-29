/**
 * M-50 - Servicio de entitlements y limites comerciales.
 *
 * Extiende M-34 (SecurityStore), M-47 (TenantStore/TenantService) y M-31 (API)
 * sin duplicar autenticacion, permisos ni persistencia. Toda la aplicacion de
 * limites ocurre en backend; el frontend solo lee y muestra estado.
 *
 * Persistencia:
 *  - Planes asignados a organizaciones: extendido sobre TenantStore (tenants.json)
 *  - Suscripciones, facturas, eventos de facturacion: archivo comercial separado
 *  - Metros de uso: archivo comercial separado
 * No se crea un segundo store de seguridad ni tenant.
 */

import { randomUUID, createHash } from 'node:crypto';
import {
  closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync,
  statSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ApiRole, ApiPermission } from '../api/api-contracts.js';
import type { TenantState } from '../security/multitenant-contracts.js';
import type { TenantStore } from '../security/tenant-store.js';
import type { SecurityStore } from '../security/security-store.js';
import {
  DEFAULT_ORG_PLAN_ID,
  DEFAULT_PLANS,
  findPlan,
  listPublicPlans,
  planFeatureLimit,
  publicPlan,
  CommercialError,
  type EntitlementCheck,
  type EntitlementCheckResult,
  type Invoice,
  type MeterRecord,
  type MeterType,
  type OrganizationCommercialConfig,
  type OrganizationEntitlementSnapshot,
  type OrganizationPlanAssignment,
  type Plan,
  type PlanId,
  type PlanStatus,
  type PublicPlan,
  type Subscription,
  type SubscriptionStatus,
  type BillingEvent,
  type BillingProvider,
} from './commercial-contracts.js';

function nowIso(): string { return new Date().toISOString(); }
function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

const COMMERCIAL_FILE = 'commercial.json';
const COMMERCIAL_LOCK = 'commercial.lock';

function emptyCommercialState(): CommercialState {
  return {
    schema_version: 1,
    organization_plans: [],
    subscriptions: [],
    invoices: [],
    billing_events: [],
    meters: [],
    org_commercial_config: [],
    updated_at: nowIso(),
  };
}

interface CommercialState {
  schema_version: 1;
  organization_plans: OrganizationPlanAssignment[];
  subscriptions: Subscription[];
  invoices: Invoice[];
  billing_events: BillingEvent[];
  meters: MeterRecord[];
  org_commercial_config: OrganizationCommercialConfig[];
  updated_at: string;
}

function repoRoot(): string {
  return resolve(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
}

function busyWait(ms: number): void {
  const until = Date.now() + ms;
  while (Date.now() < until) { /* lock corto: espera acotada */ }
}

/** Store persistente de datos comerciales (mismo patron que TenantStore/SecurityStore). */
class CommercialStore {
  readonly file: string;
  readonly lockFile: string;
  readonly rootDir: string;

  constructor(rootDir: string = resolve(repoRoot(), 'automation/.security')) {
    this.rootDir = resolve(rootDir);
    mkdirSync(this.rootDir, { recursive: true });
    this.file = join(this.rootDir, COMMERCIAL_FILE);
    this.lockFile = join(this.rootDir, COMMERCIAL_LOCK);
  }

  private readUnlocked(): CommercialState {
    if (!existsSync(this.file)) return emptyCommercialState();
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<CommercialState>;
      return {
        ...emptyCommercialState(),
        ...parsed,
        schema_version: 1,
        organization_plans: Array.isArray(parsed.organization_plans) ? parsed.organization_plans : [],
        subscriptions: Array.isArray(parsed.subscriptions) ? parsed.subscriptions : [],
        invoices: Array.isArray(parsed.invoices) ? parsed.invoices : [],
        billing_events: Array.isArray(parsed.billing_events) ? parsed.billing_events : [],
        meters: Array.isArray(parsed.meters) ? parsed.meters : [],
        org_commercial_config: Array.isArray(parsed.org_commercial_config) ? parsed.org_commercial_config : [],
      };
    } catch {
      const backup = `${this.file}.corrupt-${Date.now()}`;
      try { writeFileSync(backup, readFileSync(this.file)); } catch { /* best effort */ }
      return emptyCommercialState();
    }
  }

  read(): CommercialState {
    return this.readUnlocked();
  }

  private acquireLock(timeoutMs = 10_000): () => void {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const fd = openSync(this.lockFile, 'wx');
        writeSync(fd, JSON.stringify({ pid: process.pid, at: nowIso() }));
        return () => {
          try { closeSync(fd); } catch { /* ya cerrado */ }
          try { unlinkSync(this.lockFile); } catch { /* ya liberado */ }
        };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        try {
          const stat = statSync(this.lockFile);
          if (Date.now() - stat.mtimeMs > 30_000) unlinkSync(this.lockFile);
        } catch { /* lock desaparecio */ }
        busyWait(25);
      }
    }
    throw new Error('Timeout adquiriendo lock comercial');
  }

  private writeUnlocked(state: CommercialState): void {
    state.updated_at = nowIso();
    const temp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temp, JSON.stringify(state, null, 2), 'utf8');
    try {
      renameSync(temp, this.file);
    } catch {
      try { rmSync(this.file, { force: true }); } catch { /* noop */ }
      renameSync(temp, this.file);
    }
  }

  update<T>(mutator: (state: CommercialState) => T): T {
    const release = this.acquireLock();
    try {
      const state = this.readUnlocked();
      const result = mutator(state);
      this.writeUnlocked(state);
      return result;
    } finally {
      release();
    }
  }
}

/**
 * Servicio comercial central. Valida planes, entitlements y limites.
 * No permite que una organización modifique sus propios entitlements sin
 * autorización de plataforma (plan_override solo seteable por admin de plataforma).
 */
export class CommercialService {
  readonly store: CommercialStore;
  private readonly tenantStore: TenantStore;
  private readonly securityStore: SecurityStore;
  private now: () => string;

  constructor(options: {
    store: CommercialStore;
    tenantStore: TenantStore;
    securityStore: SecurityStore;
    now?: () => string;
  }) {
    this.store = options.store;
    this.tenantStore = options.tenantStore;
    this.securityStore = options.securityStore;
    this.now = options.now ?? nowIso;
    this.bootstrap();
  }

  // ---------------------------------------------------------------------------
  // Bootstrap: asignar plan Free a organizaciones existentes sin plan
  // ---------------------------------------------------------------------------

  private bootstrap(): void {
    this.store.update((state) => {
      const tenantState = this.tenantStore.read();
      const existingOrgIds = new Set(state.organization_plans.map((a) => a.organization_id));
      let changed = false;
      for (const org of tenantState.organizations) {
        if (!existingOrgIds.has(org.organization_id) && org.status === 'ACTIVE') {
          state.organization_plans.push({
            organization_id: org.organization_id,
            plan_id: DEFAULT_ORG_PLAN_ID,
            assigned_at: this.now(),
            expires_at: null,
            assigned_by: 'system-bootstrap',
            reason: 'Plan por defecto asignado en bootstrap M-50',
          });
          state.org_commercial_config.push({
            organization_id: org.organization_id,
            plan_override: null,
            override_reason: null,
            override_set_by: null,
            override_set_at: null,
            limit_notifications_enabled: true,
            billing_contact_email: null,
            updated_at: this.now(),
          });
          changed = true;
        }
      }
      return changed;
    });
  }

  // ---------------------------------------------------------------------------
  // Planes (catalogo)
  // ---------------------------------------------------------------------------

  listPlans(): PublicPlan[] {
    return listPublicPlans();
  }

  getPlan(planId: PlanId): PublicPlan | null {
    const plan = findPlan(planId);
    return plan ? publicPlan(plan) : null;
  }

  // ---------------------------------------------------------------------------
  // Asignacion de plan a organizaciones (solo administrador de plataforma)
  // ---------------------------------------------------------------------------

  assignPlanToOrganization(
    organizationId: string,
    planId: PlanId,
    assignedBy: string,
    opts?: { expiresAt?: string; reason?: string },
  ): OrganizationPlanAssignment {
    const plan = findPlan(planId);
    if (!plan) throw new CommercialError('PLAN_NOT_FOUND', `Plan no encontrado: ${planId}`, 404);
    if (plan.status !== 'ACTIVE') throw new CommercialError('PLAN_NOT_ACTIVE', `Plan no activo: ${planId}`, 400);

    const tenantState = this.tenantStore.read();
    const org = tenantState.organizations.find((o) => o.organization_id === organizationId);
    if (!org) throw new CommercialError('ORG_NOT_FOUND', 'Organización no encontrada', 404);
    if (org.status !== 'ACTIVE') throw new CommercialError('ORG_NOT_ACTIVE', 'Organización no activa', 403);

    const now = this.now();
    return this.store.update((state) => {
      // Remover asignacion previa si existe
      state.organization_plans = state.organization_plans.filter((a) => a.organization_id !== organizationId);

      const assignment: OrganizationPlanAssignment = {
        organization_id: organizationId,
        plan_id: planId,
        assigned_at: now,
        expires_at: opts?.expiresAt ?? null,
        assigned_by: assignedBy,
        reason: opts?.reason ?? null,
      };
      state.organization_plans.push(assignment);

      // Actualizar el tier de la organizacion en M-47 para coherencia
      const orgRecord = tenantState.organizations.find((o) => o.organization_id === organizationId);
      if (orgRecord) {
        orgRecord.tier = planId;
        orgRecord.updated_at = now;
        orgRecord.updated_by = assignedBy;
        this.tenantStore.update((s) => {
          const idx = s.organizations.findIndex((o) => o.organization_id === organizationId);
          if (idx >= 0) s.organizations[idx] = orgRecord!;
          return s;
        });
      }

      return assignment;
    });
  }

  getOrganizationPlan(organizationId: string): OrganizationPlanAssignment | null {
    return this.store.read().organization_plans.find((a) => a.organization_id === organizationId) ?? null;
  }

  // ---------------------------------------------------------------------------
  // Entitlements: verificar si una capacidad esta permitida
  // ---------------------------------------------------------------------------

  checkEntitlement(
    organizationId: string,
    featureId: string,
    currentUsage: number | null,
  ): EntitlementCheck {
    const plan = this.getOrganizationPlan(organizationId);
    const planDef = plan ? findPlan(plan.plan_id) : null;

    if (!planDef) {
      return {
        organization_id: organizationId,
        feature_id: featureId,
        result: 'DENIED_FEATURE',
        current_usage: currentUsage ?? null,
        limit: null,
        plan_id: plan?.plan_id ?? 'free',
        reason: 'Plan no encontrado o inactivo',
        checked_at: this.now(),
      };
    }

    // Verificar si el plan expiro
    if (plan!.expires_at && new Date(plan!.expires_at) < new Date()) {
      return {
        organization_id: organizationId,
        feature_id: featureId,
        result: 'DENIED_PLAN_EXPIRED',
        current_usage: currentUsage ?? null,
        limit: null,
        plan_id: plan!.plan_id,
        reason: 'Plan expirado',
        checked_at: this.now(),
      };
    }

    // Mapeo de feature IDs a límites de nivel de plan (no están en la lista de features)
    const planLevelLimits: Record<string, { limit: number | null; unit: string | null }> = {
      users: { limit: planDef.max_users, unit: 'usuarios' },
      teams: { limit: planDef.max_teams, unit: 'equipos' },
      projects: { limit: planDef.max_projects, unit: 'proyectos' },
      executions: { limit: planDef.max_executions_per_month, unit: 'ejecuciones/mes' },
      autonomous_missions: { limit: planDef.max_autonomous_missions_concurrent, unit: 'misiones concurrentes' },
      integrations: { limit: planDef.max_integrations, unit: 'integraciones' },
    };

    const planLevel = planLevelLimits[featureId];
    if (planLevel) {
      const limit = planLevel.limit;
      // Si el límite es null, es ilimitado (siempre permitido)
      if (limit === null) {
        return {
          organization_id: organizationId,
          feature_id: featureId,
          result: 'ALLOWED',
          current_usage: currentUsage ?? null,
          limit: null,
          plan_id: plan!.plan_id,
          reason: null,
          checked_at: this.now(),
        };
      }
      // Si el límite es 0, la característica no está incluida
      if (limit === 0) {
        return {
          organization_id: organizationId,
          feature_id: featureId,
          result: 'DENIED_FEATURE',
          current_usage: currentUsage ?? null,
          limit: 0,
          plan_id: plan!.plan_id,
          reason: `La característica "${featureId}" no está incluida en el plan ${planDef.name}`,
          checked_at: this.now(),
        };
      }
      // Verificar límite numérico
      if (currentUsage !== null && currentUsage >= limit) {
        return {
          organization_id: organizationId,
          feature_id: featureId,
          result: 'DENIED_LIMIT',
          current_usage: currentUsage,
          limit,
          plan_id: plan!.plan_id,
          reason: `Límite alcanzado: ${currentUsage}/${limit} ${planLevel.unit}`,
          checked_at: this.now(),
        };
      }
      return {
        organization_id: organizationId,
        feature_id: featureId,
        result: 'ALLOWED',
        current_usage: currentUsage ?? null,
        limit,
        plan_id: plan!.plan_id,
        reason: null,
        checked_at: this.now(),
      };
    }

    const { enabled, limit, unit } = planFeatureLimit(planDef, featureId);

    if (!enabled) {
      return {
        organization_id: organizationId,
        feature_id: featureId,
        result: 'DENIED_FEATURE',
        current_usage: currentUsage ?? null,
        limit,
        plan_id: plan!.plan_id,
        reason: `La característica "${featureId}" no está incluida en el plan ${planDef.name}`,
        checked_at: this.now(),
      };
    }

    // Verificar límite numérico si aplica
    if (limit !== null && currentUsage !== null && currentUsage >= limit) {
      return {
        organization_id: organizationId,
        feature_id: featureId,
        result: 'DENIED_LIMIT',
        current_usage: currentUsage,
        limit,
        plan_id: plan!.plan_id,
        reason: `Límite alcanzado: ${currentUsage}/${limit} ${unit ?? ''}`,
        checked_at: this.now(),
      };
    }

    return {
      organization_id: organizationId,
      feature_id: featureId,
      result: 'ALLOWED',
      current_usage: currentUsage ?? null,
      limit,
      plan_id: plan!.plan_id,
      reason: null,
      checked_at: this.now(),
    };
  }

  /** Verifica un entitlement y lanza CommercialError si está denegado. */
  requireEntitlement(
    organizationId: string,
    featureId: string,
    currentUsage: number | null,
  ): void {
    const check = this.checkEntitlement(organizationId, featureId, currentUsage);
    if (check.result !== 'ALLOWED') {
      throw new CommercialError(
        check.result === 'DENIED_PLAN_EXPIRED' ? 'PLAN_EXPIRED' : 'ENTITLEMENT_DENIED',
        check.reason ?? 'Entitlement denegado',
        check.result === 'DENIED_LIMIT' ? 403 : 403,
        { feature_id: featureId, result: check.result, limit: check.limit, current_usage: check.current_usage },
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Snapshot de entitlements para una organización
  // ---------------------------------------------------------------------------

  getOrganizationEntitlementSnapshot(
    organizationId: string,
    usage: { users?: number; teams?: number; projects?: number; executionsThisMonth?: number; autonomousMissionsConcurrent?: number; integrations?: number },
  ): OrganizationEntitlementSnapshot | null {
    const plan = this.getOrganizationPlan(organizationId);
    const planDef = plan ? findPlan(plan.plan_id) : null;
    const tenantState = this.tenantStore.read();
    const org = tenantState.organizations.find((o) => o.organization_id === organizationId);
    if (!org || !planDef) return null;

    const entitlements = [
      { featureId: 'manual_testing', label: 'manual_testing', usage: null, limit: null },
      { featureId: 'visual_execution', label: 'visual_execution', usage: null, limit: null },
      { featureId: 'basic_reports', label: 'basic_reports', usage: null, limit: null },
      { featureId: 'autonomous_missions', label: 'autonomous_missions', usage: usage.autonomousMissionsConcurrent ?? null, limit: planDef.max_autonomous_missions_concurrent },
      { featureId: 'private_integrations', label: 'private_integrations', usage: usage.integrations ?? null, limit: planDef.max_integrations },
      { featureId: 'advanced_reports', label: 'advanced_reports', usage: null, limit: null },
      { featureId: 'advanced_audit', label: 'advanced_audit', usage: null, limit: null },
      { featureId: 'priority_support', label: 'priority_support', usage: null, limit: null },
    ].map((e) => {
      const { enabled, limit, unit } = planFeatureLimit(planDef, e.featureId);
      const currentUsage = e.usage ?? null;
      const resolvedLimit = limit ?? e.limit;
      let status: 'OK' | 'WARNING' | 'EXCEEDED' = 'OK';
      if (!enabled) status = 'EXCEEDED';
      else if (resolvedLimit !== null && currentUsage !== null) {
        const pct = currentUsage / resolvedLimit;
        if (pct >= 1) status = 'EXCEEDED';
        else if (pct >= 0.8) status = 'WARNING';
      }
      return {
        feature_id: e.featureId,
        enabled,
        current_usage: currentUsage,
        limit: resolvedLimit,
        unit,
        percent_of_limit: resolvedLimit !== null && currentUsage !== null ? Math.round((currentUsage / resolvedLimit) * 100) : null,
        status,
      };
    });

    const userLimit = planDef.max_users;
    const teamLimit = planDef.max_teams;
    const projectLimit = planDef.max_projects;
    const execLimit = planDef.max_executions_per_month;

    const usersStatus = this._limitStatus(usage.users ?? 0, userLimit);
    const teamsStatus = this._limitStatus(usage.teams ?? 0, teamLimit);
    const projectsStatus = this._limitStatus(usage.projects ?? 0, projectLimit);
    const execStatus = this._limitStatus(usage.executionsThisMonth ?? 0, execLimit);
    const autoStatus = this._limitStatus(usage.autonomousMissionsConcurrent ?? 0, planDef.max_autonomous_missions_concurrent ?? 0);
    const intStatus = this._limitStatus(usage.integrations ?? 0, planDef.max_integrations ?? 0);

    const overall = this._overallStatus([
      usersStatus.status, teamsStatus.status, projectsStatus.status,
      execStatus.status, autoStatus.status, intStatus.status,
      ...entitlements.map((e) => e.status),
      plan!.expires_at && new Date(plan!.expires_at) < new Date() ? 'PLAN_EXPIRED' as const : 'OK',
    ]);

    return {
      organization_id: organizationId,
      plan_id: plan!.plan_id,
      plan_name: planDef.name,
      plan_status: planDef.status,
      expires_at: plan!.expires_at,
      entitlements,
      users: { current: usage.users ?? 0, limit: userLimit, status: usersStatus.status },
      teams: { current: usage.teams ?? 0, limit: teamLimit, status: teamsStatus.status },
      projects: { current: usage.projects ?? 0, limit: projectLimit, status: projectsStatus.status },
      executions_this_month: { current: usage.executionsThisMonth ?? 0, limit: execLimit, status: execStatus.status },
      autonomous_missions_concurrent: { current: usage.autonomousMissionsConcurrent ?? 0, limit: planDef.max_autonomous_missions_concurrent, status: autoStatus.status },
      integrations: { current: usage.integrations ?? 0, limit: planDef.max_integrations, status: intStatus.status },
      overall_status: overall,
    };
  }

  private _limitStatus(current: number, limit: number | null): { status: 'OK' | 'WARNING' | 'EXCEEDED'; percent: number | null } {
    if (limit === null) return { status: 'OK', percent: null };
    const pct = current / limit;
    if (pct >= 1) return { status: 'EXCEEDED', percent: Math.round(pct * 100) };
    if (pct >= 0.8) return { status: 'WARNING', percent: Math.round(pct * 100) };
    return { status: 'OK', percent: Math.round(pct * 100) };
  }

  private _overallStatus(statuses: Array<'OK' | 'WARNING' | 'EXCEEDED' | 'PLAN_EXPIRED'>): 'OK' | 'WARNING' | 'EXCEEDED' | 'PLAN_EXPIRED' {
    if (statuses.includes('PLAN_EXPIRED')) return 'PLAN_EXPIRED';
    if (statuses.includes('EXCEEDED')) return 'EXCEEDED';
    if (statuses.includes('WARNING')) return 'WARNING';
    return 'OK';
  }

  // ---------------------------------------------------------------------------
  // Overrides comerciales (solo administrador de plataforma)
  // ---------------------------------------------------------------------------

  getOrganizationCommercialConfig(organizationId: string): OrganizationCommercialConfig | null {
    return this.store.read().org_commercial_config.find((c) => c.organization_id === organizationId) ?? null;
  }

  setPlanOverride(
    organizationId: string,
    planId: PlanId | null,
    reason: string | null,
    setBy: string,
  ): OrganizationCommercialConfig {
    const tenantState = this.tenantStore.read();
    const org = tenantState.organizations.find((o) => o.organization_id === organizationId);
    if (!org) throw new CommercialError('ORG_NOT_FOUND', 'Organización no encontrada', 404);

    return this.store.update((state) => {
      const existing = state.org_commercial_config.find((c) => c.organization_id === organizationId);
      if (!existing) {
        const config: OrganizationCommercialConfig = {
          organization_id: organizationId,
          plan_override: planId,
          override_reason: reason,
          override_set_by: setBy,
          override_set_at: this.now(),
          limit_notifications_enabled: true,
          billing_contact_email: null,
          updated_at: this.now(),
        };
        state.org_commercial_config.push(config);
        return config;
      } else {
        existing.plan_override = planId;
        existing.override_reason = reason;
        existing.override_set_by = setBy;
        existing.override_set_at = this.now();
        existing.updated_at = this.now();
        return existing;
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Medición (metering) de uso
  // ---------------------------------------------------------------------------

  recordMeter(organizationId: string, meterType: MeterType, value: number, period: string): MeterRecord {
    return this.store.update((state) => {
      const existingIdx = state.meters.findIndex((m) => m.organization_id === organizationId && m.meter_type === meterType && m.period === period);
      const record: MeterRecord = {
        organization_id: organizationId,
        meter_type: meterType,
        period,
        value,
        updated_at: this.now(),
      };
      if (existingIdx >= 0) {
        state.meters[existingIdx] = record;
      } else {
        state.meters.push(record);
      }
      return record;
    });
  }

  getMeter(organizationId: string, meterType: MeterType, period: string): MeterRecord | null {
    return this.store.read().meters.find((m) => m.organization_id === organizationId && m.meter_type === meterType && m.period === period) ?? null;
  }

  // ---------------------------------------------------------------------------
  // Suscripciones (sandbox local - sin cargo real)
  // ---------------------------------------------------------------------------

  createSubscription(
    organizationId: string,
    planId: PlanId,
    opts?: { startedAt?: string; periodEnd?: string; amountCents?: number; currency?: string },
  ): Subscription {
    const plan = findPlan(planId);
    if (!plan) throw new CommercialError('PLAN_NOT_FOUND', `Plan no encontrado: ${planId}`, 404);
    const tenantState = this.tenantStore.read();
    const org = tenantState.organizations.find((o) => o.organization_id === organizationId);
    if (!org) throw new CommercialError('ORG_NOT_FOUND', 'Organización no encontrada', 404);

    const now = this.now();
    const startedAt = opts?.startedAt ?? now;
    const periodEnd = opts?.periodEnd ?? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    const subscription: Subscription = {
      subscription_id: `SUB-${randomUUID().slice(0, 12)}`,
      organization_id: organizationId,
      plan_id: planId,
      status: planId === 'trial' ? 'TRIALING' : 'ACTIVE',
      provider: 'SANDBOX_LOCAL',
      provider_subscription_id: `SANDBOX-${randomUUID().slice(0, 12)}`,
      started_at: startedAt,
      current_period_start: startedAt,
      current_period_end: periodEnd,
      cancel_at: null,
      canceled_at: null,
      cancel_reason: null,
      amount_cents: opts?.amountCents ?? null,
      currency: opts?.currency ?? null,
      last_invoice_at: null,
      next_invoice_at: periodEnd,
      created_at: now,
      updated_at: now,
    };

    return this.store.update((state) => {
      // Cancelar suscripciones previas activas de la misma organización
      for (const sub of state.subscriptions) {
        if (sub.organization_id === organizationId && sub.status === 'ACTIVE') {
          sub.status = 'CANCELED';
          sub.canceled_at = now;
          sub.cancel_reason = 'Reemplazada por nueva suscripción';
        }
      }
      state.subscriptions.push(subscription);
      return subscription;
    });
  }

  getSubscription(subscriptionId: string): Subscription | null {
    return this.store.read().subscriptions.find((s) => s.subscription_id === subscriptionId) ?? null;
  }

  getOrganizationSubscription(organizationId: string): Subscription | null {
    return this.store.read().subscriptions.find((s) => s.organization_id === organizationId) ?? null;
  }

  cancelSubscription(subscriptionId: string, reason: string | null, canceledBy: string): Subscription {
    return this.store.update((state) => {
      const sub = state.subscriptions.find((s) => s.subscription_id === subscriptionId);
      if (!sub) throw new CommercialError('SUBSCRIPTION_NOT_FOUND', 'Suscripción no encontrada', 404);
      if (sub.status === 'CANCELED') throw new CommercialError('VALIDATION_ERROR', 'Suscripción ya cancelada', 409);
      sub.status = 'CANCELED';
      sub.canceled_at = this.now();
      sub.cancel_reason = reason;
      sub.updated_at = this.now();
      return sub;
    });
  }

  // ---------------------------------------------------------------------------
  // Facturas (sandbox - sin cargo real, sin datos de tarjeta)
  // ---------------------------------------------------------------------------

  issueInvoice(
    organizationId: string,
    subscriptionId: string,
    lineItems: Array<{ description: string; quantity: number; amount_cents: number }>,
    opts?: { dueAt?: string; currency?: string },
  ): Invoice {
    const sub = this.getSubscription(subscriptionId);
    if (!sub || sub.organization_id !== organizationId) {
      throw new CommercialError('SUBSCRIPTION_NOT_FOUND', 'Suscripción no encontrada para esta organización', 404);
    }

    const totalCents = lineItems.reduce((sum, item) => sum + item.amount_cents, 0);
    const now = this.now();

    const invoice: Invoice = {
      invoice_id: `INV-${randomUUID().slice(0, 12)}`,
      organization_id: organizationId,
      subscription_id: subscriptionId,
      status: 'ISSUED',
      amount_cents: totalCents,
      currency: opts?.currency ?? 'USD',
      issued_at: now,
      due_at: opts?.dueAt ?? null,
      paid_at: null,
      line_items: lineItems,
      provider_invoice_id: `SANDBOX-INV-${randomUUID().slice(0, 12)}`,
      created_at: now,
      updated_at: now,
    };

    return this.store.update((state) => {
      state.invoices.push(invoice);
      return invoice;
    });
  }

  getInvoice(invoiceId: string): Invoice | null {
    return this.store.read().invoices.find((i) => i.invoice_id === invoiceId) ?? null;
  }

  listInvoices(organizationId: string): Invoice[] {
    return this.store.read().invoices.filter((i) => i.organization_id === organizationId);
  }

  // ---------------------------------------------------------------------------
  // Eventos de facturacion (idempotencia por provider_event_id)
  // ---------------------------------------------------------------------------

  recordBillingEvent(
    organizationId: string,
    eventType: string,
    provider: BillingProvider,
    payload: Record<string, unknown>,
    providerEventId: string | null,
  ): BillingEvent {
    // Idempotencia: si ya existe un evento con el mismo provider_event_id, no duplicar
    if (providerEventId) {
      const existing = this.store.read().billing_events.find(
        (e) => e.provider_event_id === providerEventId && e.provider === provider,
      );
      if (existing) return existing;
    }

    const event: BillingEvent = {
      event_id: `EVT-${randomUUID().slice(0, 12)}`,
      organization_id: organizationId,
      event_type: eventType,
      provider,
      provider_event_id: providerEventId ?? null,
      processed: false,
      processed_at: null,
      payload,
      received_at: this.now(),
    };

    return this.store.update((state) => {
      state.billing_events.push(event);
      return event;
    });
  }

  markBillingEventProcessed(eventId: string): BillingEvent {
    return this.store.update((state) => {
      const event = state.billing_events.find((e) => e.event_id === eventId);
      if (!event) throw new CommercialError('VALIDATION_ERROR', 'Evento de facturación no encontrado', 404);
      event.processed = true;
      event.processed_at = this.now();
      return event;
    });
  }

  listBillingEvents(organizationId: string, unprocessedOnly = false): BillingEvent[] {
    let events = this.store.read().billing_events.filter((e) => e.organization_id === organizationId);
    if (unprocessedOnly) events = events.filter((e) => !e.processed);
    return events;
  }

  // ---------------------------------------------------------------------------
  // Utilidades
  // ---------------------------------------------------------------------------

  getAllOrganizationPlans(): OrganizationPlanAssignment[] {
    return this.store.read().organization_plans;
  }

  isSandboxBilling(): boolean {
    // Siempre sandbox hasta que exista proveedor real autorizado
    return true;
  }
}

export { CommercialStore };
export type { CommercialState };
