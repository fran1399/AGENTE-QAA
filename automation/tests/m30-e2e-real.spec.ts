/**
 * M-30 - E2E real: policy -> mision M-26 -> composicion M-27 -> runner M-03
 * -> Playwright con navegador real -> reporte/evidencia -> quality gate.
 *
 * No se inyecta executor ni se mockea el runner. Se usa un manifiesto temporal
 * con un puerto libre para evitar colisiones con otras suites del repositorio.
 */
import { test, expect } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  localEvent,
  makeGate,
  makeHarness,
  makePolicy,
  REPO_ROOT,
  type Harness,
} from './m30-helpers.js';
import { reservePort } from './port-lock.js';
import type { PipelineRawEvent } from '../pipeline/index.js';

const tempDirs: string[] = [];
const harnesses: Harness[] = [];
const releases: Array<() => void> = [];

test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

test.afterEach(() => {
  while (harnesses.length > 0) harnesses.pop()?.cleanup();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
  while (releases.length > 0) releases.pop()!();
});

async function makeIsolatedManifest(testCaseIds: string[]): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m30-manifest-'));
  tempDirs.push(dir);
  const sourcePath = join(REPO_ROOT, 'automation', 'manifests', 'SUITE-demo-qaa-web.json');
  const source = JSON.parse(readFileSync(sourcePath, 'utf8')) as Record<string, unknown> & {
    requirements: { need: { target: Record<string, unknown> } };
    test_cases: Array<{ test_case_id: string }>;
  };
  const reservation = await reservePort();
  releases.push(reservation.release);
  const port = reservation.port;
  const url = `http://127.0.0.1:${port}/`;
  const manifest = {
    ...source,
    suite_id: 'SUITE-m30-e2e-real',
    description: 'M-30 E2E real aislado; puerto libre; sin red externa',
    web_server: {
      command: `node automation/scripts/serve-demo.mjs ${port}`,
      url,
      timeout_ms: 15000,
    },
    requirements: {
      ...source.requirements,
      task: 'SUITE-m30-e2e-real',
      need: {
        ...source.requirements.need,
        target: {
          ...source.requirements.need.target,
          url,
        },
      },
    },
    test_cases: source.test_cases.filter((tc) => testCaseIds.includes(tc.test_case_id)),
  };
  const manifestPath = join(dir, 'suite.json');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  return manifestPath;
}

test('M30.12 E2E real: regresion completa con runner M-03 y navegador real', async () => {
  const manifest = await makeIsolatedManifest(['TC-DEMO-WEB-1', 'TC-DEMO-WEB-2']);
  const policy = makePolicy({
    policy_id: 'POLICY-E2E-FULL',
    name: 'E2E full real',
    strategy: 'FULL_REGRESSION',
    trigger: { event_types: ['REGRESSION_REQUEST'], requested_actions: ['RUN_FULL'] },
    selection: { mode: 'FULL', reason: 'E2E real con runner' },
    quality_gate: makeGate({ gate_id: 'QG-E2E-FULL', min_passed: 2, expected_tests: 2, require_runner_artifacts: true }),
  });
  const harness = makeHarness('e2e-full', {
    executor: null,
    policies: [policy],
    project: {
      project_id: 'PROJ-E2E',
      repositories: ['local/e2e'],
      default_policy_id: policy.policy_id,
      suite_manifest: manifest,
      all_test_cases: ['TC-DEMO-WEB-1', 'TC-DEMO-WEB-2'],
      allowed_events: ['REGRESSION_REQUEST'],
      compose_root: join(harnessDirPlaceholder(), 'compose'),
    },
  });
  harnesses.push(harness);
  const result = await harness.service.processEvent({
    provider: 'local',
    payload: {
      project_id: 'PROJ-E2E',
      event_type: 'REGRESSION_REQUEST',
      repository: 'local/e2e',
      delivery_id: 'e2e-delivery-full',
      actor: 'ci-bot',
      ref: 'refs/heads/main',
      head_sha: 'e2e-sha',
      requested_actions: ['RUN_FULL'],
      changed_files: [],
      metadata: { requested_policy: policy.policy_id },
    },
  } as unknown as PipelineRawEvent);

  expect(result.status).toBe('PASS');
  expect(result.exit_code).toBe(0);
  expect(result.summary.executed).toBe(2);
  expect(result.summary.passed).toBe(2);
  expect(result.mission_id).toBeTruthy();
  expect(result.trace_node_ids.length).toBeGreaterThan(0);
  expect(result.tests.every((t) => t.evidence.length > 0)).toBe(true);
  expect(result.tests.every((t) => t.runner_artifacts?.report_json && t.runner_artifacts?.execution_trace)).toBe(true);
  const report = result.artifacts.find((a) => a.type === 'runner_report_json');
  const trace = result.artifacts.find((a) => a.type === 'execution_trace');
  const junit = result.artifacts.find((a) => a.type === 'junit');
  expect(report?.exists).toBe(true);
  expect(trace?.exists).toBe(true);
  expect(junit?.exists).toBe(true);
  expect(existsSync(join(REPO_ROOT, report!.path))).toBe(true);
  const reportJson = JSON.parse(readFileSync(join(REPO_ROOT, report!.path), 'utf8')) as { summary?: { passed?: number } };
  expect(reportJson.summary?.passed).toBeGreaterThanOrEqual(1);
  expect(readFileSync(join(REPO_ROOT, junit!.path), 'utf8')).toContain('<testcase');
});

test('M30.12 E2E real: matriz chromium+firefox con runner y evidencia', async () => {
  const manifest = await makeIsolatedManifest(['TC-DEMO-WEB-1']);
  const policy = makePolicy({
    policy_id: 'POLICY-E2E-MATRIX',
    name: 'E2E matrix real',
    strategy: 'BROWSER_MATRIX',
    trigger: { event_types: ['REGRESSION_REQUEST'], requested_actions: ['RUN_MATRIX'] },
    selection: { mode: 'FULL', browsers: ['chromium', 'firefox'], reason: 'Matriz real aislada' },
    quality_gate: makeGate({ gate_id: 'QG-E2E-MATRIX', min_passed: 1, expected_tests: 1, require_runner_artifacts: true }),
  });
  const harness = makeHarness('e2e-matrix', {
    executor: null,
    policies: [policy],
    project: {
      project_id: 'PROJ-E2E-MATRIX',
      repositories: ['local/e2e-matrix'],
      default_policy_id: policy.policy_id,
      suite_manifest: manifest,
      all_test_cases: ['TC-DEMO-WEB-1'],
      allowed_events: ['REGRESSION_REQUEST'],
      compose_root: join(harnessDirPlaceholder(), 'compose'),
    },
  });
  harnesses.push(harness);
  const result = await harness.service.processEvent({
    provider: 'local',
    payload: {
      project_id: 'PROJ-E2E-MATRIX',
      event_type: 'REGRESSION_REQUEST',
      repository: 'local/e2e-matrix',
      delivery_id: 'e2e-delivery-matrix',
      actor: 'ci-bot',
      ref: 'refs/heads/main',
      head_sha: 'e2e-sha',
      requested_actions: ['RUN_MATRIX'],
      changed_files: [],
      metadata: { requested_policy: policy.policy_id },
    },
  } as unknown as PipelineRawEvent);

  expect(result.status).toBe('PASS');
  expect(result.summary.executed).toBe(1);
  expect(result.summary.passed).toBe(1);
  expect(result.tests[0].evidence.length).toBeGreaterThan(0);
  const report = result.artifacts.find((a) => a.type === 'runner_report_json');
  expect(report?.exists).toBe(true);
  const reportJson = readFileSync(join(REPO_ROOT, report!.path), 'utf8');
  expect(reportJson).toMatch(/chromium|firefox/i);
});

function harnessDirPlaceholder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m30-compose-'));
  tempDirs.push(dir);
  return dir;
}
