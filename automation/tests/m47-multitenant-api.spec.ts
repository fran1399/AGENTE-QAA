/**
 * M-47 - Pruebas de integracion de multi-tenancy via API M-31.
 *
 * Verifica que el aislamiento de organizacion se aplique en el backend a traves
 * de la API real: un usuario autenticado de la organizacion A no puede acceder
 * a proyectos de la organizacion B (403), aunque conozca el project_id valido.
 * Una respuesta visualmente oculta no demuestra aislamiento; aqui se verifica
 * el codigo de estado HTTP.
 */
import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hashApiToken } from '../api/api-auth.js';

import { SecurityStore } from '../security/security-store.js';
import { TenantStore } from '../security/tenant-store.js';
import { TenantService } from '../security/multitenant-service.js';
import { SecurityService } from '../security/security-service.js';
import { QaApiServer } from '../api/api-server.js';
import { QaApiServices } from '../api/api-services.js';
import type { ApiProjectConfig } from '../api/api-contracts.js';

function makeApiHarness(dir: string) {
  const securityStore = new SecurityStore(dir);
  const tenantStore = new TenantStore(dir);
  const svc = new TenantService({ tenantStore, securityStore });

  const security = new SecurityService({
    rootDir: dir,
    repoRoot: join(dir, 'repo'),
    bootstrapKeys: [],
    knownProjects: [],
  });

  // Usuario de Org A con API key valida.
  securityStore.update((state) => {
    state.users.push({
      user_id: 'USR-ALICE-A', username: 'alice-a', display_name: 'Alice A', status: 'ACTIVE',
      roles: ['tester'], project_scopes: [], created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(), failed_login_count: 0,
    });
    state.api_keys.push({
      key_id: 'KEY-ALICE-A', user_id: 'USR-ALICE-A', name: 'alice-a-key',
      token_sha256: hashApiToken('token-alice-a'),
      roles: ['tester'], projects: ['PROJ-A'], created_at: new Date().toISOString(),
      created_by: 'USR-ALICE-A',
    });
  });
  // Usuario de Org B con API key valida.
  securityStore.update((state) => {
    state.users.push({
      user_id: 'USR-BOB-B', username: 'bob-b', display_name: 'Bob B', status: 'ACTIVE',
      roles: ['tester'], project_scopes: [], created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(), failed_login_count: 0,
    });
    state.api_keys.push({
      key_id: 'KEY-BOB-B', user_id: 'USR-BOB-B', name: 'bob-b-key',
      token_sha256: hashApiToken('token-bob-b'),
      roles: ['tester'], projects: ['PROJ-B'], created_at: new Date().toISOString(),
      created_by: 'USR-BOB-B',
    });
  });

  // Organizaciones y membresias en TenantService.
  const orgA = svc.createOrganization({ name: 'Org A' }, 'USR-ADMIN');
  const orgB = svc.createOrganization({ name: 'Org B' }, 'USR-ADMIN');
  svc.createMembership({ organization_id: orgA.organization_id, user_id: 'USR-ALICE-A', role: 'tester' }, 'USR-ADMIN');
  svc.createMembership({ organization_id: orgB.organization_id, user_id: 'USR-BOB-B', role: 'tester' }, 'USR-ADMIN');

  // Proyectos con organization_id (M-47). PROJ-A pertenece a Org A, PROJ-B a Org B.
  const projects: ApiProjectConfig[] = [
    {
      project_id: 'PROJ-A', name: 'Proyecto A', repository: 'local/a',
      data_root: join(dir, 'data', 'PROJ-A'), pipeline_project_id: 'PROJ-A',
      suite_ids: [], organization_id: orgA.organization_id,
      authorized_approvers: ['USR-ALICE-A'],
    },
    {
      project_id: 'PROJ-B', name: 'Proyecto B', repository: 'local/b',
      data_root: join(dir, 'data', 'PROJ-B'), pipeline_project_id: 'PROJ-B',
      suite_ids: [], organization_id: orgB.organization_id,
      authorized_approvers: ['USR-BOB-B'],
    },
  ];

  const services = new QaApiServices({
    repoRoot: dir, rootDir: join(dir, 'api'), projects,
  });

  return { securityStore, tenantStore, svc, security, services, projects, orgA, orgB };
}

test.describe('M-47 API - aislamiento de organizacion via HTTP', () => {
  test('1. usuario de Org A no puede acceder a proyecto de Org B (403)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'm47-api-'));
    try {
      const { svc, security, services, orgA, orgB } = makeApiHarness(dir);

      const server = new QaApiServer({
        config: {
          host: '127.0.0.1', port: 0, api_version: 'v1', repo_root: dir,
          root_dir: join(dir, 'api'), projects: services['configs'] ? [] : [],
          auth: { keys: [] },
          rate_limit: { window_ms: 60000, max_requests: 1000 },
          max_body_bytes: 1048576,
        },
        services,
        security,
        tenantService: svc,
      });
      const address = await server.start();
      try {
        // Alice (Org A) intenta acceder a PROJ-B (Org B) -> debe ser 403.
        const res = await fetch(`${address.base_url}/api/v1/projects/PROJ-B`, {
          headers: { authorization: 'Bearer token-alice-a' },
        });
        expect(res.status).toBe(403);

        // Alice (Org A) puede acceder a PROJ-A (Org A) -> 200.
        const res2 = await fetch(`${address.base_url}/api/v1/projects/PROJ-A`, {
          headers: { authorization: 'Bearer token-alice-a' },
        });
        expect(res2.status).toBe(200);
      } finally {
        await server.stop();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
