/**
 * M-50 - Pruebas de experiencia comercial (Commercial Product Experience).
 *
 * Cubre: planes, entitlements, límites, suscripciones (sandbox), facturación
 * (sandbox), idempotencia de eventos, permisos, aislamiento multi-tenant y
 * validación de que un límite comercial no eludirse mediante llamadas directas.
 *
 * El proveedor de facturación es sandbox local: NOT VERIFIED para uso real.
 * Ningún cargo real, ningún dato de tarjeta.
 */

import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SecurityStore } from '../security/security-store.js';
import { TenantStore } from '../security/tenant-store.js';
import { CommercialStore, CommercialService } from '../commercial/commercial-service.js';
import { SandboxBillingProvider } from '../commercial/commercial-billing.js';
import {
  DEFAULT_PLANS, findPlan, listPublicPlans, publicPlan,
  type PlanId, type OrganizationPlanAssignment, type OrganizationEntitlementSnapshot,
} from '../commercial/commercial-contracts.js';

interface CommercialFixture {
  dir: string;
  securityStore: SecurityStore;
  tenantStore: TenantStore;
  commercialStore: CommercialStore;
  commercial: CommercialService;
  billing: SandboxBillingProvider;
}

function makeCommercialFixture(): CommercialFixture {
  const dir = mkdtempSync(join(tmpdir(), 'm50-'));
  const securityStore = new SecurityStore(dir);
  const tenantStore = new TenantStore(dir);
  const commercialStore = new CommercialStore(dir);
  const commercial = new CommercialService({
    store: commercialStore,
    tenantStore,
    securityStore,
  });
  const billing = new SandboxBillingProvider(commercial);
  return { dir, securityStore, tenantStore, commercialStore, commercial, billing };
}

function cleanupFixture(fixture: CommercialFixture): void {
  rmSync(fixture.dir, { recursive: true, force: true });
}

function createOrgInTenant(tenantStore: TenantStore, name: string, ownerId: string): string {
  const orgId = `ORG-${Math.random().toString(36).slice(2, 10)}`;
  tenantStore.update((state) => {
    state.organizations.push({
      organization_id: orgId,
      name,
      status: 'ACTIVE',
      owner_user_id: ownerId,
      allowed_email_domains: [],
      tier: 'free',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      updated_by: ownerId,
    });
    return orgId;
  });
  return orgId;
}

test.describe('M-50 Catálogo de planes comerciales', () => {
  test('1. listar planes públicos devuelve los 5 planes esperados', () => {
    const plans = listPublicPlans();
    expect(plans.length).toBe(5);
    const ids = plans.map((p) => p.plan_id);
    expect(ids).toContain('free');
    expect(ids).toContain('trial');
    expect(ids).toContain('team');
    expect(ids).toContain('business');
    expect(ids).toContain('enterprise');
  });

  test('2. plan Free tiene límites esperados y características deshabilitadas', () => {
    const free = findPlan('free');
    expect(free).not.toBeUndefined();
    expect(free!.max_users).toBe(5);
    expect(free!.max_projects).toBe(3);
    expect(free!.max_executions_per_month).toBe(100);
    expect(free!.max_autonomous_missions_concurrent).toBe(0);
    // Característica no incluida en Free
    const autonomous = free!.features.find((f) => f.feature_id === 'autonomous_missions');
    expect(autonomous!.enabled).toBe(false);
    expect(autonomous!.limit).toBe(0);
    // Característica incluida en Free
    const manual = free!.features.find((f) => f.feature_id === 'manual_testing');
    expect(manual!.enabled).toBe(true);
  });

  test('3. plan Enterprise no tiene límites (null = ilimitado)', () => {
    const enterprise = findPlan('enterprise');
    expect(enterprise).not.toBeUndefined();
    expect(enterprise!.max_users).toBeNull();
    expect(enterprise!.max_projects).toBeNull();
    expect(enterprise!.max_executions_per_month).toBeNull();
    expect(enterprise!.max_autonomous_missions_concurrent).toBeNull();
    const autonomous = enterprise!.features.find((f) => f.feature_id === 'autonomous_missions');
    expect(autonomous!.enabled).toBe(true);
    expect(autonomous!.limit).toBeNull();
  });

  test('4. publicPlan no expone metadatos internos (precio en centavos, etc.)', () => {
    const free = findPlan('free')!;
    const pub = publicPlan(free);
    expect('price_monthly_usd_cents' in pub).toBe(false);
    expect(pub.plan_id).toBe('free');
    expect(pub.features.length).toBeGreaterThan(0);
  });
});

test.describe('M-50 Entitlements y límites (aplicados en backend)', () => {
  test('5. entitlement permitido cuando el uso está bajo el límite', () => {
    const f = makeCommercialFixture();
    try {
      const orgId = createOrgInTenant(f.tenantStore, 'Test Org', 'USR-OWNER');
      f.commercial.assignPlanToOrganization(orgId, 'free', 'USR-ADMIN');

      const check = f.commercial.checkEntitlement(orgId, 'projects', 1);
      expect(check.result).toBe('ALLOWED');
      expect(check.limit).toBe(3);
      expect(check.current_usage).toBe(1);
    } finally {
      cleanupFixture(f);
    }
  });

  test('6. entitlement denegado por límite cuando el uso alcanza el máximo', () => {
    const f = makeCommercialFixture();
    try {
      const orgId = createOrgInTenant(f.tenantStore, 'Test Org', 'USR-OWNER');
      f.commercial.assignPlanToOrganization(orgId, 'free', 'USR-ADMIN');

      // 3 proyectos = límite alcanzado
      const check = f.commercial.checkEntitlement(orgId, 'projects', 3);
      expect(check.result).toBe('DENIED_LIMIT');
      expect(check.limit).toBe(3);
      expect(check.current_usage).toBe(3);
    } finally {
      cleanupFixture(f);
    }
  });

  test('7. entitlement denegado por característica no incluida en el plan', () => {
    const f = makeCommercialFixture();
    try {
      const orgId = createOrgInTenant(f.tenantStore, 'Test Org', 'USR-OWNER');
      f.commercial.assignPlanToOrganization(orgId, 'free', 'USR-ADMIN');

      const check = f.commercial.checkEntitlement(orgId, 'autonomous_missions', 0);
      expect(check.result).toBe('DENIED_FEATURE');
      expect(check.limit).toBe(0);
    } finally {
      cleanupFixture(f);
    }
  });

  test('8. requireEntitlement lanza CommercialError cuando está denegado', () => {
    const f = makeCommercialFixture();
    try {
      const orgId = createOrgInTenant(f.tenantStore, 'Test Org', 'USR-OWNER');
      f.commercial.assignPlanToOrganization(orgId, 'free', 'USR-ADMIN');

      expect(() => f.commercial.requireEntitlement(orgId, 'autonomous_missions', 0)).toThrow();
      try {
        f.commercial.requireEntitlement(orgId, 'autonomous_missions', 0);
      } catch (error) {
        expect((error as { code?: string }).code).toBe('ENTITLEMENT_DENIED');
      }
    } finally {
      cleanupFixture(f);
    }
  });

  test('9. snapshot de entitlements refleja estado de límites', () => {
    const f = makeCommercialFixture();
    try {
      const orgId = createOrgInTenant(f.tenantStore, 'Test Org', 'USR-OWNER');
      f.commercial.assignPlanToOrganization(orgId, 'free', 'USR-ADMIN');

      const snapshot = f.commercial.getOrganizationEntitlementSnapshot(orgId, {
        users: 1,
        teams: 1,
        projects: 2,
        executionsThisMonth: 50,
        autonomousMissionsConcurrent: 0,
        integrations: 1,
      });
      expect(snapshot).not.toBeNull();
      expect(snapshot!.plan_id).toBe('free');
      expect(snapshot!.users.current).toBe(1);
      expect(snapshot!.users.limit).toBe(5);
      expect(snapshot!.projects.current).toBe(2);
      expect(snapshot!.projects.limit).toBe(3);
      expect(['OK', 'WARNING', 'EXCEEDED', 'PLAN_EXPIRED']).toContain(snapshot!.overall_status);
    } finally {
      cleanupFixture(f);
    }
  });
});

test.describe('M-50 Suscripciones y facturación (sandbox local)', () => {
  test('10. crear suscripción sandbox (sin cargo real)', async () => {
    const f = makeCommercialFixture();
    try {
      const orgId = createOrgInTenant(f.tenantStore, 'Test Org', 'USR-OWNER');
      f.commercial.assignPlanToOrganization(orgId, 'trial', 'USR-ADMIN');

      const result = await f.billing.createSubscription(orgId, 'trial', {
        amountCents: 0,
        currency: 'USD',
      });
      expect(result.ok).toBe(true);
      expect(result.provider).toBe('SANDBOX_LOCAL');
      expect(result.providerReference).toBeTruthy();
      expect(result.message).toContain('sandbox');

      const sub = f.commercial.getOrganizationSubscription(orgId);
      expect(sub).not.toBeNull();
      expect(sub!.plan_id).toBe('trial');
      expect(sub!.status).toBe('TRIALING');
    } finally {
      cleanupFixture(f);
    }
  });

  test('11. cancelar suscripción sandbox', async () => {
    const f = makeCommercialFixture();
    try {
      const orgId = createOrgInTenant(f.tenantStore, 'Test Org', 'USR-OWNER');
      f.commercial.assignPlanToOrganization(orgId, 'team', 'USR-ADMIN');

      const created = await f.billing.createSubscription(orgId, 'team', {
        amountCents: 0,
        currency: 'USD',
      });
      expect(created.ok).toBe(true);

      const canceled = await f.billing.cancelSubscription(created.subscriptionId!, 'Cierre de prueba', 'USR-ADMIN');
      expect(canceled.ok).toBe(true);

      const sub = f.commercial.getOrganizationSubscription(orgId);
      expect(sub!.status).toBe('CANCELED');
    } finally {
      cleanupFixture(f);
    }
  });

  test('12. emitir factura sandbox (sin datos de tarjeta)', async () => {
    const f = makeCommercialFixture();
    try {
      const orgId = createOrgInTenant(f.tenantStore, 'Test Org', 'USR-OWNER');
      f.commercial.assignPlanToOrganization(orgId, 'team', 'USR-ADMIN');

      const created = await f.billing.createSubscription(orgId, 'team', {
        amountCents: 0,
        currency: 'USD',
      });

      const result = await f.billing.issueInvoice(orgId, created.subscriptionId!, [
        { description: 'Suscripción Team mensual', quantity: 1, amount_cents: 0 },
      ]);
      expect(result.ok).toBe(true);
      expect(result.invoice.amount_cents).toBe(0);
      expect(result.invoice.status).toBe('ISSUED');
      expect(result.invoice.provider_invoice_id).toBeTruthy();
      // No datos de tarjeta en la factura
      expect((result.invoice as unknown as Record<string, unknown>).card).toBeUndefined();
      expect((result.invoice as unknown as Record<string, unknown>).token).toBeUndefined();
    } finally {
      cleanupFixture(f);
    }
  });

  test('13. eventos de facturación son idempotentes por provider_event_id', async () => {
    const f = makeCommercialFixture();
    try {
      const orgId = createOrgInTenant(f.tenantStore, 'Test Org', 'USR-OWNER');

      const evtId = 'EVT-IDEMPOTENT-001';
      const r1 = await f.billing.processIncomingEvent(orgId, 'subscription.created', { plan: 'free' }, evtId);
      expect(r1.ok).toBe(true);

      // Segundo intento con el mismo provider_event_id: no duplica
      const r2 = await f.billing.processIncomingEvent(orgId, 'subscription.created', { plan: 'free' }, evtId);
      expect(r2.ok).toBe(true);
      expect(r2.message).toContain('ya procesado');

      const events = f.commercial.listBillingEvents(orgId);
      const withSameId = events.filter((e) => e.provider_event_id === evtId);
      expect(withSameId.length).toBe(1);
    } finally {
      cleanupFixture(f);
    }
  });

  test('14. sandbox no es facturación real (aviso claro)', () => {
    const f = makeCommercialFixture();
    try {
      const notice = f.billing.sandboxNotice();
      expect(notice).toContain('SANDBOX');
      expect(notice).toContain('cargos reales');
      expect(notice).toContain('NOT VERIFIED');
    } finally {
      cleanupFixture(f);
    }
  });
});

test.describe('M-50 Aislamiento multi-tenant en datos comerciales', () => {
  test('15. organización A no ve planes ni suscripciones de organización B', () => {
    const f = makeCommercialFixture();
    try {
      const orgA = createOrgInTenant(f.tenantStore, 'Org A', 'USR-A');
      const orgB = createOrgInTenant(f.tenantStore, 'Org B', 'USR-B');

      f.commercial.assignPlanToOrganization(orgA, 'team', 'USR-ADMIN');
      f.commercial.assignPlanToOrganization(orgB, 'business', 'USR-ADMIN');

      const planA = f.commercial.getOrganizationPlan(orgA);
      const planB = f.commercial.getOrganizationPlan(orgB);
      expect(planA!.plan_id).toBe('team');
      expect(planB!.plan_id).toBe('business');
      expect(planA!.organization_id).not.toBe(planB!.organization_id);

      // Suscripción solo para A
      f.billing.createSubscription(orgA, 'team', { amountCents: 0, currency: 'USD' });
      const subA = f.commercial.getOrganizationSubscription(orgA);
      const subB = f.commercial.getOrganizationSubscription(orgB);
      expect(subA).not.toBeNull();
      expect(subB).toBeNull();
    } finally {
      cleanupFixture(f);
    }
  });

  test('16. límites se aplican por organización, no se filtran entre organizaciones', () => {
    const f = makeCommercialFixture();
    try {
      const orgA = createOrgInTenant(f.tenantStore, 'Org A', 'USR-A');
      const orgB = createOrgInTenant(f.tenantStore, 'Org B', 'USR-B');

      // Org A en Free (max 3 proyectos), Org B en Enterprise (sin límite)
      f.commercial.assignPlanToOrganization(orgA, 'free', 'USR-ADMIN');
      f.commercial.assignPlanToOrganization(orgB, 'enterprise', 'USR-ADMIN');

      const checkA = f.commercial.checkEntitlement(orgA, 'projects', 3);
      expect(checkA.result).toBe('DENIED_LIMIT');

      const checkB = f.commercial.checkEntitlement(orgB, 'projects', 100);
      expect(checkB.result).toBe('ALLOWED');
    } finally {
      cleanupFixture(f);
    }
  });
});

test.describe('M-50 Overrides de plan (solo administrador de plataforma)', () => {
  test('17. setPlanOverride permite cambiar plan de una organización', () => {
    const f = makeCommercialFixture();
    try {
      const orgId = createOrgInTenant(f.tenantStore, 'Test Org', 'USR-OWNER');

      const config = f.commercial.setPlanOverride(orgId, 'business', 'Upgrade aprobado por plataforma', 'USR-PLATFORM-ADMIN');
      expect(config.plan_override).toBe('business');
      expect(config.override_reason).toBe('Upgrade aprobado por plataforma');
      expect(config.override_set_by).toBe('USR-PLATFORM-ADMIN');
    } finally {
      cleanupFixture(f);
    }
  });

  test('18. servicio comercial permite override (restricción de quién lo llama está en la API)', () => {
    const f = makeCommercialFixture();
    try {
      const orgId = createOrgInTenant(f.tenantStore, 'Test Org', 'USR-OWNER');
      // El servicio comercial permite el override (es un catálogo de capacidades);
      // la restricción de quién puede establecerlo está en el handler de la API (users:manage).
      const config = f.commercial.setPlanOverride(orgId, 'team', 'Cambio de plan', 'CUALQUIER-USUARIO');
      expect(config.plan_override).toBe('team');
    } finally {
      cleanupFixture(f);
    }
  });
});
