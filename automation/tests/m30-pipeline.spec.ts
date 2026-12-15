/**
 * M-30 - Pruebas de integracion CI/CD.
 *
 * 25+ pruebas obligatorias. Los escenarios de infraestructura usan un executor
 * deterministico local; el archivo `m30-e2e-real.spec.ts` cubre el runner real.
 * Ningun test presenta mocks como integraciones remotas: GitHub/GitLab se
 * verifican solo a nivel de recepcion/normalizacion local.
 */
import { test, expect } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { LocalDeterministicExecutor, type TestExecutionOutcome, type TestExecutor } from '../orchestration/compose.js';
import {
  evaluateQualityGate,
  pipelineStatusToExitCode,
  PIPELINE_EVENT_TYPES,
  PipelineService,
  PipelineStore,
  type PipelineRawEvent,
  type PipelineResult,
  type PipelineTestResult,
} from '../pipeline/index.js';
import {
  defaultPolicies,
  localBody,
  localEvent,
  makeGate,
  makeHarness,
  makePolicy,
  makeProject,
  type Harness,
} from './m30-helpers.js';

const GITHUB_SECRET = 'github-test-secret';
const GITLAB_TOKEN = 'gitlab-test-token';
const harnesses: Harness[] = [];

test.describe.configure({ mode: 'serial' });

test.afterEach(() => {
  while (harnesses.length > 0) harnesses.pop()?.cleanup();
});

function track(harness: Harness): Harness {
  harnesses.push(harness);
  return harness;
}

function asRaw(value: Record<string, unknown>): PipelineRawEvent {
  return value as unknown as PipelineRawEvent;
}

function runLocal(harness: Harness, payloadOverrides: Record<string, unknown> = {}) {
  return harness.service.processEvent(asRaw(localEvent(payloadOverrides)));
}

function githubBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    repository: { full_name: 'acme/m30' },
    ref: 'refs/heads/main',
    after: 'abc123',
    sender: { login: 'ci-bot' },
    client_payload: { project_id: 'PROJ-M30', policy_id: 'POLICY-AUTO', qa_action: 'RUN_AUTO' },
    commits: [{ modified: ['src/app/unknown-feature.ts'] }],
    ...overrides,
  };
}

function githubRaw(body: unknown, event = 'push', signature?: string): PipelineRawEvent {
  const bodyText = JSON.stringify(body);
  const signed = signature ?? `sha256=${createHmac('sha256', GITHUB_SECRET).update(bodyText).digest('hex')}`;
  return {
    provider: 'github',
    body: bodyText,
    payload: body,
    headers: {
      'x-github-event': event,
      'x-github-delivery': 'gh-delivery-1',
      'x-hub-signature-256': signed,
    },
    received_at: new Date().toISOString(),
  };
}

function gitlabRaw(token = GITLAB_TOKEN): PipelineRawEvent {
  return {
    provider: 'gitlab',
    payload: {
      object_kind: 'push',
      project: { path_with_namespace: 'local/m30' },
      ref: 'refs/heads/main',
      after: 'gitlab-sha',
      user_username: 'ci-bot',
      policy_id: 'POLICY-AUTO',
      commits: [{ modified: ['src/app/unknown-feature.ts'] }],
    },
    headers: { 'x-gitlab-token': token, 'x-gitlab-event': 'Push Hook' },
    received_at: new Date().toISOString(),
  };
}

function slowExecutor(started: () => void, delayMs = 150): TestExecutor {
  const base = new LocalDeterministicExecutor();
  return {
    async execute(testCaseId, context): Promise<TestExecutionOutcome> {
      started();
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      return base.execute(testCaseId, context);
    },
  };
}

function noEvidenceExecutor(): TestExecutor {
  return {
    execute(testCaseId) {
      return {
        test_case_id: testCaseId,
        status: 'PASS',
        duration_ms: 1,
        expected: 'Resultado esperado',
        observed: 'Resultado observado',
        evidence: [],
        evidence_paths: [],
        inconclusive: false,
      };
    },
  };
}

test('M30.1 contratos y exit codes son coherentes', () => {
  expect(PIPELINE_EVENT_TYPES).toEqual([
    'PUSH', 'PULL_REQUEST', 'BRANCH_UPDATE', 'FILES_CHANGED', 'PIPELINE_STARTED', 'PIPELINE_COMPLETED',
    'REGRESSION_REQUEST', 'SMOKE_REQUEST', 'SCHEDULE',
  ]);
  expect(pipelineStatusToExitCode('PASS')).toBe(0);
  expect(pipelineStatusToExitCode('FAIL')).toBe(1);
  expect(pipelineStatusToExitCode('ERROR')).toBe(2);
  expect(pipelineStatusToExitCode('BLOCKED')).toBe(3);
  expect(pipelineStatusToExitCode('INCONCLUSIVE')).toBe(4);
  expect(pipelineStatusToExitCode('REQUIRES_APPROVAL')).toBe(5);
  expect(pipelineStatusToExitCode('CANCELLED')).toBe(130);
});

test('M30.1 quality gate calcula PASS/FAIL/ERROR/BLOCKED/INCONCLUSIVE sin ocultar evidencia', () => {
  const gate = makeGate({ expected_tests: 2, min_passed: 2, require_evidence: true, require_runner_artifacts: false });
  const base = (overrides: Partial<PipelineTestResult> = {}): PipelineTestResult => ({ test_case_id: 'TC-1', status: 'PASS', duration_ms: 1, expected: 'x', observed: 'x', evidence: ['e.json'], evidence_count: 1, inconclusive: false, ...overrides });
  const pass = evaluateQualityGate(gate, { selected: 2, executed: 2, passed: 2, failed: 0, errors: 0, blocked: 0, inconclusive: 0, skipped: 0 }, [base(), base({ test_case_id: 'TC-2' })]);
  expect(pass.status).toBe('PASS');
  const fail = evaluateQualityGate(gate, { selected: 2, executed: 2, passed: 1, failed: 1, errors: 0, blocked: 0, inconclusive: 0, skipped: 0 }, [base(), base({ test_case_id: 'TC-2', status: 'FAIL' })]);
  expect(fail.status).toBe('FAIL');
  const error = evaluateQualityGate(gate, { selected: 1, executed: 1, passed: 0, failed: 0, errors: 1, blocked: 0, inconclusive: 0, skipped: 0 }, [base({ status: 'ERROR' })]);
  expect(error.status).toBe('ERROR');
  const blocked = evaluateQualityGate(gate, { selected: 1, executed: 1, passed: 0, failed: 0, errors: 0, blocked: 1, inconclusive: 0, skipped: 0 }, [base({ status: 'BLOCKED' })]);
  expect(blocked.status).toBe('BLOCKED');
  const inconclusive = evaluateQualityGate(gate, { selected: 1, executed: 1, passed: 0, failed: 0, errors: 0, blocked: 0, inconclusive: 1, skipped: 0 }, [base({ status: 'BLOCKED', inconclusive: true })]);
  expect(inconclusive.status).toBe('INCONCLUSIVE');
});

test('M30.2 descriptors de proveedores no exponen secretos y no se declaran remotos', () => {
  const harness = track(makeHarness('providers'));
  const descriptors = harness.service.providersStatus();
  const github = descriptors.find((d) => d.provider_id === 'github');
  const gitlab = descriptors.find((d) => d.provider_id === 'gitlab');
  const local = descriptors.find((d) => d.provider_id === 'local');
  expect(github?.readiness).toBe('CONFIGURED');
  expect(gitlab?.readiness).toBe('CONFIGURED');
  expect(local?.readiness).toBe('READY_LOCAL');
  expect(descriptors.every((d) => d.verified_remote === false)).toBe(true);
  const serialized = JSON.stringify(descriptors);
  expect(serialized).not.toContain(GITHUB_SECRET);
  expect(serialized).not.toContain(GITLAB_TOKEN);
});

test('M30.3 webhook GitHub valido verifica HMAC y ejecuta', async () => {
  const harness = track(makeHarness('github-valid'));
  const result = await harness.service.processEvent(githubRaw(githubBody()));
  expect(result.status).toBe('PASS');
  expect(result.provider).toBe('github');
  expect(result.event_type).toBe('PUSH');
  expect(result.exit_code).toBe(0);
  expect(result.summary.executed).toBeGreaterThan(0);
  expect(result.evidence_paths.length).toBeGreaterThan(0);
  expect(result.quality_gate.status).toBe('PASS');
});

test('M30.3 webhook GitHub con firma invalida no ejecuta tests', async () => {
  const harness = track(makeHarness('github-invalid'));
  const body = githubBody();
  const result = await harness.service.processEvent(githubRaw(body, 'push', 'sha256=00'));
  expect(result.status).toBe('BLOCKED');
  expect(result.error?.kind).toBe('ORIGIN');
  expect(result.summary.executed).toBe(0);
  expect(harness.service.history('PROJ-M30').total).toBe(0);
});

test('M30.3 webhook GitLab valido verifica token y normaliza push', async () => {
  const harness = track(makeHarness('gitlab-valid'));
  const result = await harness.service.processEvent(gitlabRaw());
  expect(result.status).toBe('PASS');
  expect(result.provider).toBe('gitlab');
  expect(result.event_type).toBe('PUSH');
  expect(result.summary.executed).toBeGreaterThan(0);
});

test('M30.3 webhook GitLab con token invalido no ejecuta tests', async () => {
  const harness = track(makeHarness('gitlab-invalid'));
  const result = await harness.service.processEvent(gitlabRaw('token-invalido'));
  expect(result.status).toBe('BLOCKED');
  expect(result.error?.kind).toBe('ORIGIN');
  expect(result.summary.executed).toBe(0);
});

test('M30.3 evento local requiere habilitacion explicita', async () => {
  const harness = track(makeHarness('local-disabled', {
    providers: { local: { allowUnsignedLocal: false } },
  }));
  const result = await harness.service.processEvent(asRaw(localEvent()));
  expect(result.status).toBe('BLOCKED');
  expect(result.error?.kind).toBe('ORIGIN');
  expect(harness.service.history('PROJ-M30').total).toBe(0);
});

test('M30.4 evento local valido ejecuta la politica y persiste resultado', async () => {
  const harness = track(makeHarness('local-valid'));
  const result = await runLocal(harness);
  expect(result.status).toBe('PASS');
  expect(result.policy_id).toBe('POLICY-SMOKE');
  expect(result.summary.executed).toBe(1);
  expect(result.mission_id).toBeTruthy();
  expect(result.trace_node_ids.length).toBeGreaterThan(0);
  expect(existsSync(join(harness.dir, '.pipeline', 'projects', 'PROJ-M30', 'state.json'))).toBe(true);
});

test('M30.4 evento sin actor autorizado queda BLOCKED', async () => {
  const harness = track(makeHarness('actor'));
  const result = await runLocal(harness, { actor: 'intruso' });
  expect(result.status).toBe('BLOCKED');
  expect(result.error?.message).toContain('no autorizado');
  expect(result.summary.executed).toBe(0);
});

test('M30.4 evento con repositorio desconocido no inventa proyecto', async () => {
  const harness = track(makeHarness('repo'));
  const result = await runLocal(harness, { project_id: undefined, repository: 'otro/repo' });
  expect(result.status).toBe('BLOCKED');
  expect(result.error?.kind).toBe('VALIDATION');
  expect(result.summary.executed).toBe(0);
});

test('M30.4 evento que no coincide con la politica no ejecuta', async () => {
  const harness = track(makeHarness('policy-event'));
  const result = await runLocal(harness, { event_type: 'PUSH', requested_actions: [] });
  expect(result.status).toBe('BLOCKED');
  expect(result.error?.message).toContain('no aplica');
  expect(result.summary.executed).toBe(0);
});

test('M30.4 politica inexistente o deshabilitada queda BLOCKED', async () => {
  const disabled = makePolicy({ policy_id: 'POLICY-DISABLED', enabled: false });
  const harness = track(makeHarness('policy-disabled', { policies: [disabled], project: { default_policy_id: 'POLICY-DISABLED' } }));
  const result = await runLocal(harness, { metadata: { requested_policy: 'POLICY-DISABLED' } });
  expect(result.status).toBe('BLOCKED');
  expect(result.error?.message).toContain('deshabilitada');
});

test('M30.4 politica explicita con Test Case inexistente queda BLOCKED', async () => {
  const invalid = makePolicy({ policy_id: 'POLICY-BAD', selection: { mode: 'EXPLICIT', test_cases: ['NO-EXISTE'], reason: 'invalida' } });
  const harness = track(makeHarness('policy-invalid-case', { policies: [invalid], project: { default_policy_id: 'POLICY-BAD' } }));
  const result = await runLocal(harness, { event_type: 'PUSH', requested_actions: [], metadata: { requested_policy: 'POLICY-BAD' } });
  expect(result.status).toBe('BLOCKED');
  expect(result.error?.message).toContain('inexistentes');
});

test('M30.5 evento duplicado es idempotente y reutiliza el resultado', async () => {
  const harness = track(makeHarness('dedupe'));
  const first = await runLocal(harness);
  const second = await runLocal(harness);
  expect(first.status).toBe('PASS');
  expect(second.duplicate).toBe(true);
  expect(second.duplicate_of).toBe(first.execution_id);
  expect(second.execution_id).toBe(first.execution_id);
  expect(harness.service.history('PROJ-M30').total).toBe(1);
});

test('M30.5 concurrencia: segunda ejecucion del mismo proyecto queda BLOCKED', async () => {
  let started!: () => void;
  const startedPromise = new Promise<void>((resolve) => { started = resolve; });
  const harness = track(makeHarness('concurrency', { executor: slowExecutor(started, 200) }));
  const firstPromise = runLocal(harness);
  await startedPromise;
  const second = await runLocal(harness, { delivery_id: 'local-delivery-2' });
  expect(second.status).toBe('BLOCKED');
  expect(second.error?.kind).toBe('CONCURRENCY');
  const first = await firstPromise;
  expect(first.status).toBe('PASS');
});

test('M30.5 cambios desconocidos recomiendan regresion completa (M-22)', async () => {
  const harness = track(makeHarness('auto-fallback'));
  const result = await runLocal(harness, {
    event_type: 'PUSH',
    requested_actions: [],
    metadata: { requested_policy: 'POLICY-AUTO' },
    changed_files: [{ path: 'src/desconocido.ts', change_type: 'modified' }],
  });
  expect(result.status).toBe('PASS');
  expect(result.change_analysis?.full_regression_recommended).toBe(true);
  expect(result.change_analysis?.selected_tests.length).toBeGreaterThan(0);
  expect(result.summary.selected).toBeGreaterThanOrEqual(1);
});

test('M30.5 politica FULL ejecuta todos los Test Cases', async () => {
  const harness = track(makeHarness('full'));
  const result = await runLocal(harness, {
    event_type: 'REGRESSION_REQUEST',
    requested_actions: ['RUN_FULL'],
    metadata: { requested_policy: 'POLICY-FULL' },
  });
  expect(result.status).toBe('PASS');
  expect(result.summary.selected).toBe(3);
  expect(result.summary.executed).toBe(3);
});

test('M30.5 politica EXPLICIT ejecuta solo los casos declarados', async () => {
  const harness = track(makeHarness('explicit'));
  const result = await runLocal(harness, {
    event_type: 'REGRESSION_REQUEST',
    requested_actions: ['RUN_REGRESSION'],
    metadata: { requested_policy: 'POLICY-EXPLICIT' },
  });
  expect(result.status).toBe('PASS');
  expect(result.summary.selected).toBe(2);
  expect(result.summary.executed).toBe(2);
  expect(new Set(result.tests.map((t) => t.test_case_id))).toEqual(new Set(['TC-1', 'TC-3']));
});

test('M30.6 resultado PASS genera reporte, HTML y JUnit verificables', async () => {
  const harness = track(makeHarness('artifacts'));
  const result = await runLocal(harness);
  expect(result.status).toBe('PASS');
  const types = result.artifacts.map((a) => a.type);
  expect(types).toContain('pipeline_report_json');
  expect(types).toContain('pipeline_report_html');
  expect(types).toContain('junit');
  expect(types).toContain('pipeline_result');
  expect(types).toContain('pipeline_execution');
  for (const artifact of result.artifacts) {
    expect(artifact.exists).toBe(true);
    expect(artifact.sha256).toMatch(/^[a-f0-9]{64}$/);
  }
  const junit = result.artifacts.find((a) => a.type === 'junit');
  expect(junit).toBeTruthy();
  expect(readFileSync(join(process.cwd(), junit!.path), 'utf8')).toContain('<testsuite');
  const report = result.artifacts.find((a) => a.type === 'pipeline_report_json');
  const parsed = JSON.parse(readFileSync(join(process.cwd(), report!.path), 'utf8')) as { run_id?: string };
  expect(parsed.run_id).toBe(result.execution_id);
});

test('M30.6 FAIL produce exit 1 y no confirma APP_BUG automaticamente', async () => {
  const harness = track(makeHarness('fail', {
    policies: [makePolicy({ policy_id: 'POLICY-SMOKE', trigger: { event_types: ['SMOKE_REQUEST'], requested_actions: ['RUN_SMOKE'] }, selection: { mode: 'EXPLICIT', test_cases: ['TC-1'], reason: 'fallo controlado' }, quality_gate: makeGate({ expected_tests: 1 }) })],
    project: { default_policy_id: 'POLICY-SMOKE' },
    executor: new LocalDeterministicExecutor({ 'TC-1': { status: 'FAIL', expected: 'ok', observed: 'fallo observado' } }),
  }));
  const result = await runLocal(harness);
  expect(result.status).toBe('FAIL');
  expect(result.exit_code).toBe(1);
  expect(result.summary.failed).toBe(1);
  expect(result.tests[0].failure_classification).toBe('INSUFFICIENT_EVIDENCE');
  expect(result.recommendation).toContain('FAIL no se confirma como APP_BUG');
});

test('M30.6 ERROR de infraestructura produce exit 2', async () => {
  const harness = track(makeHarness('error', {
    policies: [makePolicy({ policy_id: 'POLICY-SMOKE', trigger: { event_types: ['SMOKE_REQUEST'], requested_actions: ['RUN_SMOKE'] }, selection: { mode: 'EXPLICIT', test_cases: ['TC-1'], reason: 'error controlado' }, quality_gate: makeGate({ expected_tests: 1 }) })],
    project: { default_policy_id: 'POLICY-SMOKE' },
    executor: new LocalDeterministicExecutor({ 'TC-1': { status: 'ERROR', error_message: 'runner no disponible' } }),
  }));
  const result = await runLocal(harness);
  expect(result.status).toBe('ERROR');
  expect(result.exit_code).toBe(2);
  expect(result.summary.errors).toBe(1);
});

test('M30.6 BLOCKED produce exit 3 y conserva la razon', async () => {
  const harness = track(makeHarness('blocked', {
    policies: [makePolicy({ policy_id: 'POLICY-SMOKE', trigger: { event_types: ['SMOKE_REQUEST'], requested_actions: ['RUN_SMOKE'] }, selection: { mode: 'EXPLICIT', test_cases: ['TC-1'], reason: 'bloqueo controlado' }, quality_gate: makeGate({ expected_tests: 1 }) })],
    project: { default_policy_id: 'POLICY-SMOKE' },
    executor: new LocalDeterministicExecutor({ 'TC-1': { status: 'BLOCKED', error_message: 'precondicion ausente' } }),
  }));
  const result = await runLocal(harness);
  expect(result.status).toBe('BLOCKED');
  expect(result.exit_code).toBe(3);
  expect(result.summary.blocked).toBe(1);
  expect(result.quality_gate.reason).toContain('BLOCKED');
});

test('M30.6 INCONCLUSIVE sin evidencia produce exit 4', async () => {
  const harness = track(makeHarness('inconclusive', { executor: noEvidenceExecutor() }));
  const result = await runLocal(harness);
  expect(result.status).toBe('INCONCLUSIVE');
  expect(result.exit_code).toBe(4);
  expect(result.summary.inconclusive).toBe(1);
  expect(result.tests[0].inconclusive).toBe(true);
  expect(result.quality_gate.checks.find((c) => c.name === 'evidence')?.passed).toBe(false);
});

test('M30.7 trazabilidad completa expone pipeline -> mision -> ejecucion -> evidencia', async () => {
  const harness = track(makeHarness('trace'));
  const result = await runLocal(harness);
  expect(result.mission_id).toBeTruthy();
  expect(result.trace_id).toBeTruthy();
  expect(result.trace_node_ids.length).toBeGreaterThan(0);
  const execution = harness.service.getExecution('PROJ-M30', result.execution_id);
  expect(execution?.status).toBe('COMPLETED');
  expect(execution?.mission_id).toBe(result.mission_id);
  expect(execution?.trace_node_ids).toEqual(result.trace_node_ids);
  expect(execution?.event_id).toBe(result.event_id);
});

test('M30.8 reintento explicito crea una nueva ejecucion y conserva retry_of', async () => {
  const harness = track(makeHarness('retry', {
    policies: [makePolicy({ policy_id: 'POLICY-SMOKE', trigger: { event_types: ['SMOKE_REQUEST'], requested_actions: ['RUN_SMOKE'] }, selection: { mode: 'EXPLICIT', test_cases: ['TC-1'], reason: 'retry' }, quality_gate: makeGate({ expected_tests: 1 }), retry: { max_attempts: 2, retry_on: ['ERROR'], delay_ms: 0 } })],
    project: { default_policy_id: 'POLICY-SMOKE' },
    executor: new LocalDeterministicExecutor({ 'TC-1': { status: 'ERROR', error_message: 'fallo transitorio' } }),
  }));
  const first = await runLocal(harness);
  expect(first.status).toBe('ERROR');
  const second = await harness.service.retry('PROJ-M30', first.execution_id, 'qa-lead');
  expect(second.execution_id).not.toBe(first.execution_id);
  expect(second.attempt).toBe(2);
  const execution = harness.service.getExecution('PROJ-M30', second.execution_id);
  expect(execution?.retry_of).toBe(first.execution_id);
  expect(harness.service.history('PROJ-M30').total).toBe(2);
});

test('M30.8 reintento no permitido no crea ejecucion', async () => {
  const harness = track(makeHarness('retry-blocked', {
    policies: [makePolicy({ policy_id: 'POLICY-SMOKE', trigger: { event_types: ['SMOKE_REQUEST'], requested_actions: ['RUN_SMOKE'] }, selection: { mode: 'EXPLICIT', test_cases: ['TC-1'], reason: 'retry' }, quality_gate: makeGate({ expected_tests: 1 }), retry: { max_attempts: 1, retry_on: ['PASS'], delay_ms: 0 } })],
    project: { default_policy_id: 'POLICY-SMOKE' },
    executor: new LocalDeterministicExecutor({ 'TC-1': { status: 'ERROR' } }),
  }));
  const first = await runLocal(harness);
  const retried = await harness.service.retry('PROJ-M30', first.execution_id, 'qa-lead');
  expect(retried.execution_id).toBe(first.execution_id);
  expect(retried.recommendation).toContain('Reintento no permitido');
  expect(harness.service.history('PROJ-M30').total).toBe(1);
});

test('M30.8 recuperacion de ejecucion interrumpida no inventa PASS', async () => {
  const harness = track(makeHarness('recovery'));
  const first = await runLocal(harness);
  const execution = harness.service.getExecution('PROJ-M30', first.execution_id)!;
  execution.status = 'RUNNING';
  execution.heartbeat_at = new Date(Date.now() - 60_000).toISOString();
  execution.ended_at = undefined;
  execution.result_status = undefined;
  execution.exit_code = undefined;
  harness.service.store.saveExecution(execution);
  const recovered = harness.service.recoverInterrupted('PROJ-M30', 1_000);
  expect(recovered).toHaveLength(1);
  expect(recovered[0].status).toBe('INTERRUPTED');
  const result = harness.service.store.getResult('PROJ-M30', first.execution_id);
  expect(result?.status).toBe('INCONCLUSIVE');
  expect(result?.exit_code).toBe(4);
  expect(result?.error?.kind).toBe('RECOVERY');
});

test('M30.8 cancelacion solicitada no convierte tests pendientes en PASS', async () => {
  let created!: string;
  let started!: () => void;
  const startedPromise = new Promise<void>((resolve) => { started = resolve; });
  const harness = track(makeHarness('cancel', {
    policies: [makePolicy({ policy_id: 'POLICY-FULL', trigger: { event_types: ['REGRESSION_REQUEST'], requested_actions: ['RUN_FULL'] }, selection: { mode: 'FULL', reason: 'cancelacion' }, quality_gate: makeGate({ expected_tests: 3, min_passed: 3 }) })],
    project: { default_policy_id: 'POLICY-FULL' },
    executor: slowExecutor(started, 300),
    hooks: { onExecutionCreated: (execution) => { created = execution.execution_id; } },
  }));
  const pending = runLocal(harness, {
    event_type: 'REGRESSION_REQUEST',
    requested_actions: ['RUN_FULL'],
    metadata: { requested_policy: 'POLICY-FULL' },
  });
  await startedPromise;
  expect(harness.service.cancel('PROJ-M30', created, 'qa-lead', 'cancelacion de prueba')).toBe(true);
  const result = await pending;
  expect(result.status).toBe('CANCELLED');
  expect(result.exit_code).toBe(130);
  expect(result.recommendation).toContain('cancelada');
});

test('M30.9 aprobacion pendiente para publicacion externa y aprobador autorizado', async () => {
  const harness = track(makeHarness('approval', {
    policies: [makePolicy({ policy_id: 'POLICY-APPROVAL', trigger: { event_types: ['REGRESSION_REQUEST'], requested_actions: ['RUN_REGRESSION'] }, selection: { mode: 'EXPLICIT', test_cases: ['TC-1'], reason: 'aprobacion' }, quality_gate: makeGate({ expected_tests: 1 }), publication: { pr_comment: true, commit_status: true, artifact_upload: true, require_approval: true } })],
    project: { default_policy_id: 'POLICY-APPROVAL' },
  }));
  const result = await runLocal(harness, {
    event_type: 'REGRESSION_REQUEST',
    requested_actions: ['RUN_REGRESSION'],
    metadata: { requested_policy: 'POLICY-APPROVAL' },
  });
  expect(result.status).toBe('PASS');
  expect(result.requires_approval).toBe(true);
  expect(result.publication?.status).toBe('PENDING_APPROVAL');
  expect(result.publication?.published).toBe(false);
  expect(result.approval_ids).toHaveLength(3);
  const approval = harness.service.listApprovals('PROJ-M30', result.execution_id)[0];
  expect(approval.status).toBe('PENDING');
  const resolved = harness.service.resolveApproval({ projectId: 'PROJ-M30', approvalId: approval.approval_id, approved: true, approver: 'qa-reviewer', reason: 'evidencia revisada' });
  expect(resolved.status).toBe('APPROVED');
  expect(resolved.approver).toBe('qa-reviewer');
});

test('M30.9 aprobador no autorizado es rechazado sin resolver la aprobacion', async () => {
  const harness = track(makeHarness('approval-denied', {
    policies: [makePolicy({ policy_id: 'POLICY-APPROVAL', trigger: { event_types: ['REGRESSION_REQUEST'], requested_actions: ['RUN_REGRESSION'] }, selection: { mode: 'EXPLICIT', test_cases: ['TC-1'], reason: 'aprobacion' }, quality_gate: makeGate({ expected_tests: 1 }), publication: { pr_comment: true, commit_status: false, artifact_upload: false, require_approval: true } })],
    project: { default_policy_id: 'POLICY-APPROVAL' },
  }));
  const result = await runLocal(harness, {
    event_type: 'REGRESSION_REQUEST',
    requested_actions: ['RUN_REGRESSION'],
    metadata: { requested_policy: 'POLICY-APPROVAL' },
  });
  const approval = harness.service.listApprovals('PROJ-M30', result.execution_id)[0];
  expect(() => harness.service.resolveApproval({ projectId: 'PROJ-M30', approvalId: approval.approval_id, approved: true, approver: 'intruso', reason: 'sin permiso' })).toThrow('no autorizado');
  expect(harness.service.listApprovals('PROJ-M30', result.execution_id)[0].status).toBe('PENDING');
});

test('M30.9 publicacion nunca se envia automaticamente', async () => {
  const harness = track(makeHarness('publication', {
    policies: [makePolicy({ policy_id: 'POLICY-APPROVAL', trigger: { event_types: ['REGRESSION_REQUEST'], requested_actions: ['RUN_REGRESSION'] }, selection: { mode: 'EXPLICIT', test_cases: ['TC-1'], reason: 'publicacion' }, quality_gate: makeGate({ expected_tests: 1 }), publication: { pr_comment: true, commit_status: false, artifact_upload: false, require_approval: false } })],
    project: { default_policy_id: 'POLICY-APPROVAL' },
  }));
  const result = await runLocal(harness, {
    event_type: 'REGRESSION_REQUEST',
    requested_actions: ['RUN_REGRESSION'],
    metadata: { requested_policy: 'POLICY-APPROVAL' },
  });
  expect(result.publication?.status).toBe('NOT_PUBLISHED');
  expect(result.publication?.published).toBe(false);
  expect(result.publication?.note).toContain('no hay adaptador externo');
});

test('M30.10 estado persistido no contiene secretos de proveedores', async () => {
  const harness = track(makeHarness('secrets'));
  const result = await runLocal(harness);
  const statePath = join(harness.dir, '.pipeline', 'projects', 'PROJ-M30', 'state.json');
  const state = readFileSync(statePath, 'utf8');
  expect(state).not.toContain(GITHUB_SECRET);
  expect(state).not.toContain(GITLAB_TOKEN);
  expect(state).not.toContain('x-hub-signature-256');
  expect(JSON.stringify(result)).not.toContain(GITHUB_SECRET);
  expect(JSON.stringify(result)).not.toContain(GITLAB_TOKEN);
});

test('M30.10 store aisla project_id con segmentos seguros', () => {
  const harness = track(makeHarness('path'));
  const store = new PipelineStore(harness.dir);
  const path = store.projectDir('../../escape/../proyecto');
  expect(path.startsWith(join(harness.dir, 'projects'))).toBe(true);
  expect(path).not.toContain('..\\..\\');
});

test('M30.10 historial y artefactos de ejecucion quedan registrados', async () => {
  const harness = track(makeHarness('history'));
  const result = await runLocal(harness);
  const history = harness.service.history('PROJ-M30');
  expect(history.total).toBe(1);
  expect(history.entries[0].execution_id).toBe(result.execution_id);
  expect(history.entries[0].status).toBe('COMPLETED');
  expect(history.entries[0].result_status).toBe('PASS');
  expect(history.entries[0].mission_id).toBe(result.mission_id);
  const executionArtifact = result.artifacts.find((a) => a.type === 'pipeline_execution');
  expect(executionArtifact).toBeTruthy();
  expect(statSync(join(process.cwd(), executionArtifact!.path)).isFile()).toBe(true);
});

test('M30.10 resultado persistido contiene resumen y quality gate consistentes', async () => {
  const harness = track(makeHarness('consistent'));
  const result = await runLocal(harness);
  expect(result.summary.passed + result.summary.failed + result.summary.errors + result.summary.blocked + result.summary.inconclusive + result.summary.skipped).toBe(result.summary.executed);
  expect(result.quality_gate.status).toBe(result.status);
  expect(result.exit_code).toBe(pipelineStatusToExitCode(result.status));
  expect(result.tests.every((t) => t.evidence_count === t.evidence.length)).toBe(true);
});

test('M30.4 politica por defecto se usa sin pedido explicito y queda auditada', async () => {
  const harness = track(makeHarness('default-policy'));
  const result = await runLocal(harness, {
    metadata: {},
    event_type: 'PUSH',
    requested_actions: [],
    changed_files: [{ path: 'src/otro.ts', change_type: 'modified' }],
  });
  expect(result.status).toBe('PASS');
  expect(result.policy_id).toBe('POLICY-AUTO');
  expect(result.event_type).toBe('PUSH');
});

test('M30.9 aprobacion resuelta actualiza publicacion sin publicar', async () => {
  const harness = track(makeHarness('approval-ok', {
    policies: [makePolicy({ policy_id: 'POLICY-APPROVAL', trigger: { event_types: ['REGRESSION_REQUEST'], requested_actions: ['RUN_REGRESSION'] }, selection: { mode: 'EXPLICIT', test_cases: ['TC-1'], reason: 'aprobacion' }, quality_gate: makeGate({ expected_tests: 1 }), publication: { pr_comment: true, commit_status: false, artifact_upload: false, require_approval: true } })],
    project: { default_policy_id: 'POLICY-APPROVAL' },
  }));
  const result = await runLocal(harness, {
    event_type: 'REGRESSION_REQUEST',
    requested_actions: ['RUN_REGRESSION'],
    metadata: { requested_policy: 'POLICY-APPROVAL' },
  });
  const approval = harness.service.listApprovals('PROJ-M30', result.execution_id)[0];
  harness.service.resolveApproval({ projectId: 'PROJ-M30', approvalId: approval.approval_id, approved: true, approver: 'qa-lead', reason: 'ok' });
  const stored = harness.service.store.getResult('PROJ-M30', result.execution_id);
  expect(stored?.publication?.status).toBe('AUTHORIZED');
  expect(stored?.publication?.published).toBe(false);
});

test('M30.5 dos proyectos distintos no comparten estado', async () => {
  const harness = track(makeHarness('isolation'));
  const project2 = makeProject({ project_id: 'PROJ-OTRO', repositories: ['local/otro'], compose_root: join(harness.dir, 'compose2') });
  const service2 = new PipelineService({
    root_dir: join(harness.dir, '.pipeline'),
    repo_root: process.cwd(),
    projects: [harness.project, project2],
    providers: harness.providers,
    test_executor: new LocalDeterministicExecutor(),
  });
  const first = await runLocal(harness);
  const second = await service2.processEvent(asRaw({
    provider: 'local',
    payload: localBody({ project_id: 'PROJ-OTRO', repository: 'local/otro', delivery_id: 'otro-1', requested_actions: ['RUN_AUTO'], event_type: 'PUSH', metadata: {} }),
  }));
  expect(first.execution_id).not.toBe(second.execution_id);
  expect(service2.history('PROJ-M30').total).toBe(1);
  expect(service2.history('PROJ-OTRO').total).toBe(1);
});

test('M30.6 errores de contrato no se presentan como fallo de aplicacion', async () => {
  const harness = track(makeHarness('contract-error'));
  const result: PipelineResult = await runLocal(harness, { event_type: 'PUSH', metadata: { requested_policy: 'POLICY-SMOKE' } });
  expect(result.status).toBe('BLOCKED');
  expect(result.error?.classification).toBe('BLOCKED');
  expect(result.tests).toHaveLength(0);
  expect(result.recommendation).toContain('No se ejecutaron tests');
});

test('M30.10 eliminacion de duplicados en artefactos mantiene rutas unicas', async () => {
  const harness = track(makeHarness('artifact-unique'));
  const result = await runLocal(harness);
  const paths = result.artifacts.map((a) => a.path);
  expect(new Set(paths).size).toBe(paths.length);
  expect(result.evidence_paths.every((path) => typeof path === 'string' && path.length > 0)).toBe(true);
});

test('M30.9 aprobacion pendiente no se marca como publicada', async () => {
  const harness = track(makeHarness('approval-pending'));
  const policy = defaultPolicies().find((p) => p.policy_id === 'POLICY-APPROVAL')!;
  const service = new PipelineService({
    root_dir: join(harness.dir, '.pipeline'),
    repo_root: process.cwd(),
    projects: [makeProject({ policies: [policy], default_policy_id: policy.policy_id, compose_root: join(harness.dir, 'compose') })],
    providers: harness.providers,
    test_executor: new LocalDeterministicExecutor(),
  });
  const result = await service.processEvent(asRaw(localEvent({
    event_type: 'REGRESSION_REQUEST',
    requested_actions: ['RUN_REGRESSION'],
    metadata: { requested_policy: 'POLICY-APPROVAL' },
  })));
  const approval = service.listApprovals('PROJ-M30', result.execution_id)[0];
  expect(approval.status).toBe('PENDING');
  expect(result.publication?.published).toBe(false);
});
