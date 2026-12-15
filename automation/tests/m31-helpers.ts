/**
 * M-31 - Helpers de prueba: servidor real, servicios reales y stores aislados.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import http from 'node:http';

import {
  hashApiToken,
  QaApiServer,
  QaApiServices,
  type ApiKeyConfig,
  type ApiProjectConfig,
  type ApiRateLimitConfig,
  type ApiServerConfig,
} from '../api/index.js';
import { LocalDeterministicExecutor, type TestExecutor } from '../orchestration/compose.js';
import { createPipelineProviders, PipelineService } from '../pipeline/index.js';
import { SecurityService } from '../security/security-service.js';
import { makeGate, makePolicy, makeProject } from './m30-helpers.js';

export const REPO_ROOT = resolve(process.cwd());

export interface M31Harness {
  dir: string;
  config: ApiServerConfig;
  server: QaApiServer;
  services: QaApiServices;
  pipeline: PipelineService;
  baseUrl: string;
  tokens: {
    admin: string;
    lead: string;
    reviewer: string;
    tester: string;
    viewer: string;
    other: string;
    noProjects: string;
  };
  project: ApiProjectConfig;
  otherProject: ApiProjectConfig;
  security?: SecurityService;
  cleanup: () => Promise<void>;
}

export interface M31HarnessOptions {
  rateLimit?: ApiRateLimitConfig;
  maxBodyBytes?: number;
  pipelineExecutor?: TestExecutor | null;
  pipelineProject?: Record<string, unknown>;
  corsAllowedOrigins?: string[];
  /** Habilita M-34: auth administrada, sesiones, politicas y admin routes. */
  enableSecurity?: boolean;
  security?: SecurityService;
  sessionTtlMs?: number;
  agentsDir?: string;
  skillsDir?: string;
}

export function buildPipelineProject(overrides: Record<string, unknown> = {}) {
  return makeProject({
    project_id: 'PROJ-API',
    repositories: ['local/api'],
    allowed_providers: ['local', 'github', 'gitlab'],
    allowed_events: ['PUSH', 'PULL_REQUEST', 'REGRESSION_REQUEST', 'SMOKE_REQUEST', 'SCHEDULE'],
    suite_manifest: 'automation/manifests/SUITE-demo-qaa-web.json',
    all_test_cases: ['TC-1', 'TC-2', 'TC-3'],
    authorized_actors: ['api-tester', 'qa-lead', 'qa-reviewer', 'ci-bot'],
    authorized_approvers: ['qa-reviewer', 'qa-lead'],
    policies: [
      makePolicy({
        policy_id: 'POLICY-AUTO',
        trigger: { event_types: ['PUSH', 'PULL_REQUEST'] },
      }),
      makePolicy({
        policy_id: 'POLICY-FULL',
        strategy: 'FULL_REGRESSION',
        trigger: { event_types: ['REGRESSION_REQUEST'], requested_actions: ['RUN_FULL'] },
        selection: { mode: 'FULL', reason: 'Full de prueba M-31' },
        quality_gate: makeGate({ gate_id: 'QG-FULL-M31', min_passed: 3, expected_tests: 3 }),
      }),
      makePolicy({
        policy_id: 'POLICY-SMOKE',
        strategy: 'SMOKE',
        trigger: { event_types: ['SMOKE_REQUEST'], requested_actions: ['RUN_SMOKE'] },
        selection: { mode: 'EXPLICIT', test_cases: ['TC-1'], max_cases: 1, reason: 'Smoke M-31' },
        quality_gate: makeGate({ gate_id: 'QG-SMOKE-M31', expected_tests: 1 }),
      }),
      makePolicy({
        policy_id: 'POLICY-APPROVAL',
        strategy: 'SMOKE',
        trigger: { event_types: ['REGRESSION_REQUEST'], requested_actions: ['RUN_REGRESSION'] },
        selection: { mode: 'EXPLICIT', test_cases: ['TC-1'], max_cases: 1, reason: 'Aprobacion M-31' },
        quality_gate: makeGate({ gate_id: 'QG-APPROVAL-M31', expected_tests: 1 }),
        publication: { pr_comment: true, commit_status: true, artifact_upload: true, require_approval: true },
      }),
    ],
    ...overrides,
  }) as ReturnType<typeof makeProject>;
}

export async function createM31Harness(prefix: string, options: M31HarnessOptions = {}): Promise<M31Harness> {
  const dir = mkdtempSync(join(tmpdir(), `agente-qaa-m31-${prefix}-`));
  const projectRoot = join(dir, 'project-api');
  const otherRoot = join(dir, 'project-other');

  const pipelineProject = buildPipelineProject({
    compose_root: join(dir, 'compose'),
    ...(options.pipelineProject ?? {}),
  });
  const pipeline = new PipelineService({
    root_dir: join(dir, 'pipeline'),
    repo_root: REPO_ROOT,
    projects: [pipelineProject],
    providers: createPipelineProviders({
      local: { allowUnsignedLocal: true },
      github: { webhookSecret: 'm31-github-secret' },
      gitlab: { webhookSecret: 'm31-gitlab-token' },
    }),
    ...(options.pipelineExecutor === null
      ? {}
      : { test_executor: options.pipelineExecutor ?? new LocalDeterministicExecutor() }),
  });

  const project: ApiProjectConfig = {
    project_id: 'PROJ-API',
    name: 'Proyecto API M-31',
    description: 'Proyecto de prueba de la API central',
    repository: 'local/api',
    data_root: projectRoot,
    pipeline_project_id: 'PROJ-API',
    suite_ids: ['SUITE-demo-qaa-web'],
    authorized_approvers: ['qa-reviewer', 'qa-lead'],
    integrations: [
      { adapter_id: 'jira-xray', config: { base_url: 'https://jira.example.invalid', project_key: 'QA' } },
    ],
    tags: ['m31', 'test'],
  };
  const otherProject: ApiProjectConfig = {
    project_id: 'PROJ-OTHER',
    name: 'Proyecto aislado',
    data_root: otherRoot,
    suite_ids: ['SUITE-OTHER'],
    authorized_approvers: ['qa-lead'],
    tags: ['isolation'],
  };

  const tokens = {
    admin: 'm31-admin-token',
    lead: 'm31-lead-token',
    reviewer: 'm31-reviewer-token',
    tester: 'm31-tester-token',
    viewer: 'm31-viewer-token',
    other: 'm31-other-token',
    noProjects: 'm31-no-projects-token',
  };
  const key = (keyId: string, token: string, subject: string, roles: ApiKeyConfig['roles'], projects: ApiKeyConfig['projects']): ApiKeyConfig => ({
    key_id: keyId,
    token_sha256: hashApiToken(token),
    subject,
    roles,
    projects,
  });
  const keys: ApiKeyConfig[] = [
    key('KEY-ADMIN', tokens.admin, 'api-admin', ['admin'], '*'),
    key('KEY-LEAD', tokens.lead, 'qa-lead', ['lead'], ['PROJ-API']),
    key('KEY-REVIEWER', tokens.reviewer, 'qa-reviewer', ['lead'], ['PROJ-API']),
    key('KEY-TESTER', tokens.tester, 'api-tester', ['tester'], ['PROJ-API']),
    key('KEY-VIEWER', tokens.viewer, 'api-viewer', ['viewer'], ['PROJ-API']),
    key('KEY-OTHER', tokens.other, 'other-admin', ['admin'], ['PROJ-OTHER']),
    key('KEY-LIMITED', tokens.noProjects, 'limited-admin', ['admin'], []),
  ];

  const config: ApiServerConfig = {
    host: '127.0.0.1',
    port: 0,
    api_version: 'v1',
    repo_root: REPO_ROOT,
    root_dir: join(dir, 'api'),
    projects: [project, otherProject],
    auth: { keys },
    rate_limit: options.rateLimit ?? { window_ms: 60_000, max_requests: 1000 },
    max_body_bytes: options.maxBodyBytes ?? 1_000_000,
    ...(options.corsAllowedOrigins ? { cors_allowed_origins: options.corsAllowedOrigins } : {}),
    sse_poll_ms: 100,
    sse_heartbeat_ms: 1000,
  };
  const services = new QaApiServices({
    repoRoot: REPO_ROOT,
    rootDir: config.root_dir,
    projects: config.projects,
    pipeline,
    ...(options.agentsDir ? { agentsDir: options.agentsDir } : {}),
    ...(options.skillsDir ? { skillsDir: options.skillsDir } : {}),
  });
  const security = options.security ?? (options.enableSecurity
    ? new SecurityService({
      rootDir: join(dir, 'security'),
      repoRoot: REPO_ROOT,
      bootstrapKeys: keys,
      knownProjects: config.projects.map((p) => p.project_id),
      ...(options.sessionTtlMs ? { sessionTtlMs: options.sessionTtlMs } : {}),
    })
    : undefined);
  const server = new QaApiServer({ config, services, pipeline, ...(security ? { security } : {}) });
  const address = await server.start();
  return {
    dir,
    config,
    server,
    services,
    pipeline,
    baseUrl: address.base_url,
    tokens,
    project,
    otherProject,
    ...(security ? { security } : {}),
    cleanup: async () => {
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export interface HttpResponse {
  status: number;
  headers: Headers;
  json: any;
  text: string;
}

export async function api(
  harness: M31Harness,
  method: 'GET' | 'POST',
  path: string,
  options: { token?: string; body?: unknown; rawBody?: string; headers?: Record<string, string> } = {},
): Promise<HttpResponse> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined || options.rawBody !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${harness.baseUrl}${path}`, {
    method,
    headers,
    ...(options.rawBody !== undefined
      ? { body: options.rawBody }
      : options.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, headers: res.headers, json, text };
}

export async function readSse(
  harness: M31Harness,
  path: string,
  token: string,
  timeoutMs = 5000,
): Promise<string> {
  return await new Promise<string>((resolvePromise, reject) => {
    const url = new URL(`${harness.baseUrl}${path}`);
    const req = http.get(url, { headers: { authorization: `Bearer ${token}` } }, (res) => {
      let data = '';
      res.on('data', (chunk: Buffer) => {
        data += chunk.toString('utf8');
        if (data.includes('event: qa-event') && data.includes('data:')) {
          req.destroy();
          resolvePromise(data);
        }
      });
      res.on('error', () => { /* destroy esperado */ });
    });
    req.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ECONNRESET') return;
      reject(error);
    });
    const timer = setTimeout(() => {
      req.destroy();
      reject(new Error(`SSE sin evento en ${timeoutMs}ms`));
    }, timeoutMs);
    req.on('close', () => clearTimeout(timer));
  });
}

export async function waitFor<T>(fn: () => T | undefined, timeoutMs = 5000, intervalMs = 50): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = fn();
    if (value !== undefined) return value;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`waitFor: condicion no alcanzada en ${timeoutMs}ms`);
}
