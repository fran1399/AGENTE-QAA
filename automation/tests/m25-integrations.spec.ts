// M-25 — Onboarding y Administración de Integraciones.
//
// Verifica descubrimiento, validación de configuración, estados, guía de
// setup, capacidades, aislamiento por proyecto (M-10) y confidencialidad de
// credenciales. No se instancian adaptadores ni se realizan llamadas de red.

import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IntegrationManager } from '../integrations/integration-manager.js';

const ADAPTER_IDS = ['figma', 'database', 'cloudwatch', 'gitlab', 'jira-xray'];

const CONFIGS: Record<string, Record<string, unknown>> = {
  figma: { file_key: 'FIGMA-FILE-1' },
  database: {
    engine: 'postgresql',
    host: 'localhost',
    port: 5432,
    database: 'qaa',
    username: 'qa_user',
  },
  cloudwatch: { region: 'us-east-1', log_group: '/aws/qaa' },
  gitlab: { project_id: 'qaa/project' },
  'jira-xray': { project_key: 'QAA' },
};

const ENV_VARS: Record<string, string[]> = {
  figma: ['FIGMA_API_TOKEN'],
  database: ['DATABASE_URL'],
  cloudwatch: ['CLOUDWATCH_ACCESS_KEY', 'CLOUDWATCH_SECRET_KEY'],
  gitlab: ['GITLAB_API_TOKEN'],
  'jira-xray': ['JIRA_API_TOKEN', 'JIRA_SERVER_URL'],
};

function saveEnv(vars: Record<string, string>): Map<string, string | undefined> {
  const previous = new Map<string, string | undefined>();
  for (const [name, value] of Object.entries(vars)) {
    previous.set(name, process.env[name]);
    process.env[name] = value;
  }
  return previous;
}

function restoreEnv(previous: Map<string, string | undefined>): void {
  for (const [name, value] of previous) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
}

function withEnv<T>(vars: Record<string, string>, fn: () => T): T {
  const previous = saveEnv(vars);
  try {
    return fn();
  } finally {
    restoreEnv(previous);
  }
}

async function withEnvAsync<T>(vars: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const previous = saveEnv(vars);
  try {
    return await fn();
  } finally {
    restoreEnv(previous);
  }
}

function withoutEnv(names: string[], fn: () => void): void {
  const previous = new Map<string, string | undefined>();
  for (const name of names) {
    previous.set(name, process.env[name]);
    delete process.env[name];
  }
  try {
    fn();
  } finally {
    restoreEnv(previous);
  }
}

function credentials(names: string[], value: string): Record<string, string> {
  return Object.fromEntries(names.map((name) => [name, value]));
}

let testRoot: string;

test.beforeEach(() => {
  testRoot = join(tmpdir(), 'opencode', `m25-integrations-${randomUUID()}`);
  mkdirSync(testRoot, { recursive: true });
});

test.afterEach(() => {
  rmSync(testRoot, { recursive: true, force: true });
});

test.describe('M-25 — Onboarding y Administración de Integraciones', () => {
  test('1. listAvailable devuelve 5 descriptores con capabilities', () => {
    const manager = new IntegrationManager();
    const list = manager.listAvailable();

    expect(list).toHaveLength(5);
    expect(list.map((descriptor) => descriptor.adapter_id).sort()).toEqual([...ADAPTER_IDS].sort());

    for (const descriptor of list) {
      expect(descriptor.name.length).toBeGreaterThan(0);
      expect(descriptor.platform.length).toBeGreaterThan(0);
      expect(descriptor.required_config.length).toBeGreaterThan(0);
      expect(descriptor.credential_env_vars.length).toBeGreaterThan(0);
      expect(descriptor.capabilities.length).toBeGreaterThan(0);
      for (const capability of descriptor.capabilities) {
        expect(capability.id.length).toBeGreaterThan(0);
        expect(capability.description.length).toBeGreaterThan(0);
        expect(typeof capability.read_only).toBe('boolean');
        expect(typeof capability.human_approval_required).toBe('boolean');
      }
    }

    // Copias defensivas: mutar la lista no altera el registro interno.
    list[0].capabilities.length = 0;
    expect(manager.listAvailable()[0].capabilities.length).toBeGreaterThan(0);
  });

  test('2. getStatus sin configuración → NOT_CONFIGURED con missing_config', () => {
    const manager = new IntegrationManager();
    withoutEnv(ENV_VARS.figma, () => {
      const status = manager.getStatus('figma', 'PROJ-M25-SIN-CONFIG', {});

      expect(status.state).toBe('NOT_CONFIGURED');
      expect(status.missing_config).toEqual(['file_key']);
      expect(status.missing_credentials).toEqual(['FIGMA_API_TOKEN']);
      expect(status.adapter_id).toBe('figma');
      expect(status.project_id).toBe('PROJ-M25-SIN-CONFIG');
      expect(typeof status.last_checked).toBe('string');
      expect(status.diagnostics.join(' ')).toMatch(/NOT_CONFIGURED/);
    });
  });

  test('3. getStatus con config pero sin env vars → CONFIGURED (nunca AUTHENTICATED)', () => {
    const manager = new IntegrationManager();

    withoutEnv(ENV_VARS.figma, () => {
      const configured = manager.getStatus('figma', 'PROJ-M25-CONFIG', CONFIGS.figma);
      expect(configured.state).toBe('CONFIGURED');
      expect(configured.missing_config).toEqual([]);
      expect(configured.missing_credentials).toEqual(['FIGMA_API_TOKEN']);
      expect(configured.diagnostics.join(' ')).toMatch(/CONFIGURED/);
    });

    // La comprobación es real: al estar la variable presente, sí autentica,
    // pero sin prueba real NO puede pasar de AUTHENTICATED.
    const authenticated = withEnv(
      credentials(ENV_VARS.figma, 'figma-token-presente'),
      () => manager.getStatus('figma', 'PROJ-M25-CONFIG', CONFIGS.figma)
    );
    expect(authenticated.state).toBe('AUTHENTICATED');
    expect(authenticated.missing_credentials).toEqual([]);
    expect(authenticated.diagnostics.join(' ')).toMatch(/no se ejecutó ninguna prueba real/i);
  });

  test('4. validateConfig rechaza configuración incompleta con errores', () => {
    const manager = new IntegrationManager();

    const incomplete = manager.validateConfig('database', { engine: 'postgresql' });
    expect(incomplete.valid).toBe(false);
    expect(incomplete.errors.length).toBeGreaterThan(0);
    const errors = incomplete.errors.join(' ');
    for (const key of ['host', 'port', 'database', 'username']) {
      expect(errors).toContain(key);
    }

    expect(manager.validateConfig('database', CONFIGS.database)).toEqual({
      valid: true,
      errors: [],
    });

    const invalid = manager.validateConfig('database', {
      ...CONFIGS.database,
      engine: 'oracle',
      port: -1,
    });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.join(' ')).toMatch(/engine|port/);

    expect(manager.validateConfig('adaptador-inexistente', {}).valid).toBe(false);
  });

  test('5. guideSetup devuelve pasos guiados no vacíos', () => {
    const manager = new IntegrationManager();

    for (const adapterId of ADAPTER_IDS) {
      const steps = manager.guideSetup(adapterId);
      expect(steps.length).toBeGreaterThan(0);
      expect(steps.every((step) => typeof step === 'string' && step.trim().length > 0)).toBe(true);
      const guide = steps.join(' ');
      expect(guide).toContain('validateConfig');
      expect(guide).toContain('verifyConnection');
      for (const envVar of ENV_VARS[adapterId]) {
        expect(guide).toContain(envVar);
      }
    }

    expect(() => manager.guideSetup('adaptador-inexistente')).toThrow(/desconocido/i);
  });

  test('6. getCapabilities de jira-xray incluye write con human_approval_required', () => {
    const manager = new IntegrationManager();
    const capabilities = manager.getCapabilities('jira-xray');

    const writes = capabilities.filter((capability) => !capability.read_only);
    expect(writes.length).toBeGreaterThan(0);
    expect(writes.every((capability) => capability.human_approval_required === true)).toBe(true);
    expect(capabilities.some((capability) => capability.read_only && !capability.human_approval_required)).toBe(true);

    const descriptor = manager
      .listAvailable()
      .find((item) => item.adapter_id === 'jira-xray');
    expect(descriptor?.credential_env_vars).toEqual(['JIRA_API_TOKEN', 'JIRA_SERVER_URL']);

    for (const adapterId of ['figma', 'database', 'cloudwatch', 'gitlab']) {
      expect(manager.getCapabilities(adapterId).every((capability) => capability.read_only)).toBe(true);
    }
  });

  test('7. aislamiento por proyecto (estados separados y persistencia JSON)', async () => {
    const manager = new IntegrationManager({ rootDir: testRoot });
    const creds = credentials(ENV_VARS['jira-xray'], 'jira-secret-m25-aislamiento');

    await withEnvAsync(creds, async () => {
      const authenticatedA = manager.getStatus('jira-xray', 'PROJ-M25-A', CONFIGS['jira-xray']);
      expect(authenticatedA.state).toBe('AUTHENTICATED');

      const verifiedA = await manager.verifyConnection(
        'jira-xray',
        'PROJ-M25-A',
        CONFIGS['jira-xray'],
        async () => ({ success: true, evidence: ['probe://jira-a'] }),
        'VERIFIED'
      );
      expect(verifiedA.state).toBe('VERIFIED');

      const notConfiguredB = manager.getStatus('jira-xray', 'PROJ-M25-B', {});
      expect(notConfiguredB.state).toBe('NOT_CONFIGURED');
    });

    const dirA = manager.getProjectDirectory('PROJ-M25-A');
    const dirB = manager.getProjectDirectory('PROJ-M25-B');
    expect(dirA).not.toBe(dirB);
    expect(existsSync(join(dirA, 'integrations.json'))).toBe(true);
    expect(existsSync(join(dirB, 'integrations.json'))).toBe(true);

    const rawA = readFileSync(join(dirA, 'integrations.json'), 'utf8');
    const rawB = readFileSync(join(dirB, 'integrations.json'), 'utf8');
    expect(JSON.parse(rawA).project_id).toBe('PROJ-M25-A');
    expect(JSON.parse(rawB).project_id).toBe('PROJ-M25-B');
    expect(rawA).not.toContain('jira-secret-m25-aislamiento');
    expect(rawB).not.toContain('jira-secret-m25-aislamiento');

    // Un nuevo manager (simulando reinicio) respeta el estado de cada proyecto.
    const reloaded = new IntegrationManager({ rootDir: testRoot });
    await withEnvAsync(creds, async () => {
      const reloadedA = reloaded.getStatus('jira-xray', 'PROJ-M25-A', CONFIGS['jira-xray']);
      expect(reloadedA.state).toBe('VERIFIED');
      const reloadedB = reloaded.getStatus('jira-xray', 'PROJ-M25-B', {});
      expect(reloadedB.state).toBe('NOT_CONFIGURED');
    });
  });

  test('8. NUNCA expone valores de credenciales', () => {
    const manager = new IntegrationManager();
    const secret = 'SUPER-SECRET-TOKEN-m25-no-exponer-12345';

    const status = withEnv(credentials(ENV_VARS.figma, secret), () =>
      manager.getStatus('figma', 'PROJ-M25-SECRETO', {
        ...CONFIGS.figma,
        token: secret,
        password: secret,
      })
    );

    expect(status.state).toBe('AUTHENTICATED');
    expect(status.missing_credentials).toEqual([]);
    expect(JSON.stringify(status)).not.toContain(secret);
    expect(JSON.stringify(manager.listAvailable())).not.toContain(secret);
    expect(JSON.stringify(manager.getCapabilities('figma'))).not.toContain(secret);
  });

  test('9. CONNECTED/OPERATIONAL/VERIFIED requieren prueba real con evidencia', async () => {
    const manager = new IntegrationManager();
    const secret = 'figma-secret-m25-prueba-real';

    await withEnvAsync(credentials(ENV_VARS.figma, secret), async () => {
      const base = manager.getStatus('figma', 'PROJ-M25-PRUEBA', CONFIGS.figma);
      expect(base.state).toBe('AUTHENTICATED');

      const withoutProbe = await manager.verifyConnection(
        'figma',
        'PROJ-M25-PRUEBA',
        CONFIGS.figma,
        undefined
      );
      expect(withoutProbe.state).toBe('AUTHENTICATED');
      expect(withoutProbe.diagnostics.join(' ')).toMatch(/No se ejecutó prueba real/);

      const failed = await manager.verifyConnection(
        'figma',
        'PROJ-M25-PRUEBA',
        CONFIGS.figma,
        async () => ({ success: false, evidence: [] })
      );
      expect(failed.state).toBe('AUTHENTICATED');
      expect(failed.diagnostics.join(' ')).toMatch(/NO EVIDENCE = NO CONFIRMED RESULT/);

      const verified = await manager.verifyConnection(
        'figma',
        'PROJ-M25-PRUEBA',
        CONFIGS.figma,
        async () => ({ success: true, evidence: ['probe://figma-ok'] }),
        'OPERATIONAL'
      );
      expect(verified.state).toBe('OPERATIONAL');
      expect(verified.diagnostics.join(' ')).toMatch(/Verificación real ejecutada/);
      expect(JSON.stringify(verified)).not.toContain(secret);
    });
  });
});
