/**
 * M-30 - Helpers de prueba.
 *
 * Aislan cada escenario en un directorio temporal. Los tests de infraestructura
 * usan LocalDeterministicExecutor; el E2E real usa el runner CLI M-03 sin
 * inyectar executor.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { LocalDeterministicExecutor, type ComposeConfig, type E2EResult, type TestExecutor } from '../orchestration/compose.js';
import {
  DEFAULT_QUALITY_GATE,
  createPipelineProviders,
  PipelineService,
  type PipelineHooks,
  type PipelinePolicy,
  type PipelineProjectConfig,
  type PipelineProvider,
  type PipelineProviderId,
  type PipelineProviderOptions,
  type QualityGate,
} from '../pipeline/index.js';

export const REPO_ROOT = resolve(process.cwd());

export function makeGate(overrides: Partial<QualityGate> = {}): QualityGate {
  return {
    ...DEFAULT_QUALITY_GATE,
    gate_id: 'QG-TEST',
    name: 'Quality gate de prueba',
    min_passed: 1,
    ...overrides,
  };
}

export function makePolicy(overrides: Partial<PipelinePolicy> = {}): PipelinePolicy {
  return {
    policy_id: 'POLICY-AUTO',
    name: 'Auto',
    enabled: true,
    strategy: 'SELECTIVE',
    trigger: { event_types: ['PUSH', 'PULL_REQUEST', 'REGRESSION_REQUEST'] },
    selection: { mode: 'AUTO', reason: 'Seleccion automatica de prueba' },
    quality_gate: makeGate(),
    timeouts: { pipeline_ms: 120000, mission_ms: 120000 },
    retry: { max_attempts: 2, retry_on: ['ERROR', 'BLOCKED', 'INCONCLUSIVE'], delay_ms: 0 },
    publication: { pr_comment: false, commit_status: false, artifact_upload: false, require_approval: true },
    ...overrides,
  };
}

export function defaultPolicies(): PipelinePolicy[] {
  return [
    makePolicy(),
    makePolicy({
      policy_id: 'POLICY-SMOKE',
      name: 'Smoke',
      strategy: 'SMOKE',
      trigger: { event_types: ['SMOKE_REQUEST'], requested_actions: ['RUN_SMOKE'] },
      selection: { mode: 'EXPLICIT', test_cases: ['TC-1'], max_cases: 1, reason: 'Smoke TC-1' },
      quality_gate: makeGate({ gate_id: 'QG-SMOKE', expected_tests: 1 }),
    }),
    makePolicy({
      policy_id: 'POLICY-FULL',
      name: 'Full',
      strategy: 'FULL_REGRESSION',
      trigger: { event_types: ['REGRESSION_REQUEST'], requested_actions: ['RUN_FULL'] },
      selection: { mode: 'FULL', reason: 'Regresion completa de prueba' },
      quality_gate: makeGate({ gate_id: 'QG-FULL', min_passed: 3, expected_tests: 3 }),
    }),
    makePolicy({
      policy_id: 'POLICY-EXPLICIT',
      name: 'Explicit',
      strategy: 'SELECTIVE',
      trigger: { event_types: ['REGRESSION_REQUEST'], requested_actions: ['RUN_REGRESSION'] },
      selection: { mode: 'EXPLICIT', test_cases: ['TC-1', 'TC-3'], max_cases: 2, reason: 'Seleccion explicita' },
      quality_gate: makeGate({ gate_id: 'QG-EXPLICIT', min_passed: 2, expected_tests: 2 }),
    }),
    makePolicy({
      policy_id: 'POLICY-APPROVAL',
      name: 'Approval',
      strategy: 'SMOKE',
      trigger: { event_types: ['REGRESSION_REQUEST'], requested_actions: ['RUN_REGRESSION'] },
      selection: { mode: 'EXPLICIT', test_cases: ['TC-1'], max_cases: 1, reason: 'Publicacion con aprobacion' },
      quality_gate: makeGate({ gate_id: 'QG-APPROVAL', expected_tests: 1 }),
      publication: { pr_comment: true, commit_status: true, artifact_upload: true, require_approval: true },
    }),
    makePolicy({
      policy_id: 'POLICY-MATRIX',
      name: 'Matrix',
      strategy: 'BROWSER_MATRIX',
      trigger: { event_types: ['REGRESSION_REQUEST'], requested_actions: ['RUN_MATRIX'] },
      selection: { mode: 'FULL', browsers: ['chromium', 'firefox'], reason: 'Matriz de navegadores' },
      quality_gate: makeGate({ gate_id: 'QG-MATRIX', min_passed: 1, expected_tests: 1 }),
    }),
  ];
}

export function makeProject(overrides: Partial<PipelineProjectConfig> = {}): PipelineProjectConfig {
  return {
    project_id: 'PROJ-M30',
    name: 'Proyecto M-30',
    repositories: ['local/m30', 'acme/m30'],
    allowed_providers: ['github', 'gitlab', 'local'],
    allowed_events: ['PUSH', 'PULL_REQUEST', 'REGRESSION_REQUEST', 'SMOKE_REQUEST', 'SCHEDULE'],
    default_policy_id: 'POLICY-AUTO',
    suite_manifest: 'automation/manifests/SUITE-demo-qaa-web.json',
    all_test_cases: ['TC-1', 'TC-2', 'TC-3'],
    authorized_actors: ['ci-bot', 'qa-lead'],
    authorized_approvers: ['qa-reviewer', 'qa-lead'],
    policies: defaultPolicies(),
    ...overrides,
  };
}

export interface HarnessOptions {
  project?: Partial<PipelineProjectConfig>;
  policies?: PipelinePolicy[];
  /** `null` deja el runner CLI real M-03 (E2E). */
  executor?: TestExecutor | null;
  providers?: Map<PipelineProviderId, PipelineProvider> | PipelineProviderOptions;
  compose?: (config: ComposeConfig) => Promise<E2EResult>;
  hooks?: PipelineHooks;
  now?: () => string;
}

export interface Harness {
  dir: string;
  project: PipelineProjectConfig;
  service: PipelineService;
  providers: Map<PipelineProviderId, PipelineProvider>;
  cleanup: () => void;
}

export function makeHarness(prefix: string, options: HarnessOptions = {}): Harness {
  const dir = mkdtempSync(join(tmpdir(), `agente-qaa-m30-${prefix}-`));
  const project = makeProject({
    ...options.project,
    ...(options.policies ? { policies: options.policies } : {}),
    ...(options.project?.compose_root === undefined ? { compose_root: join(dir, 'compose') } : {}),
  });
  const providers = options.providers instanceof Map
    ? options.providers
    : createPipelineProviders(options.providers ?? {
      github: { webhookSecret: 'github-test-secret' },
      gitlab: { webhookSecret: 'gitlab-test-token' },
      local: { allowUnsignedLocal: true },
    });
  const service = new PipelineService({
    root_dir: join(dir, '.pipeline'),
    repo_root: REPO_ROOT,
    projects: [project],
    providers,
    ...(options.executor === null ? {} : { test_executor: options.executor ?? new LocalDeterministicExecutor() }),
    ...(options.compose ? { compose: options.compose } : {}),
    ...(options.hooks ? { hooks: options.hooks } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  return {
    dir,
    project,
    service,
    providers,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

export function localEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    provider: 'local',
    payload: {
      project_id: 'PROJ-M30',
      event_type: 'SMOKE_REQUEST',
      repository: 'local/m30',
      delivery_id: 'local-delivery-1',
      actor: 'ci-bot',
      ref: 'refs/heads/main',
      head_sha: 'local-sha',
      requested_actions: ['RUN_SMOKE'],
      changed_files: [],
      metadata: { requested_policy: 'POLICY-SMOKE', source: 'test' },
      ...overrides,
    },
  };
}

export function localBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    project_id: 'PROJ-M30',
    event_type: 'SMOKE_REQUEST',
    repository: 'local/m30',
    delivery_id: 'local-delivery-1',
    actor: 'ci-bot',
    ref: 'refs/heads/main',
    head_sha: 'local-sha',
    requested_actions: ['RUN_SMOKE'],
    changed_files: [],
    metadata: { requested_policy: 'POLICY-SMOKE', source: 'test' },
    ...overrides,
  };
}
