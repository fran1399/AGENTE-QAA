/**
 * M-32 - Cliente de la API M-31.
 *
 * Unica via de acceso del Dashboard a los datos. No importa stores internos ni
 * accede al filesystem del motor QA. Los tipos de recursos provienen de M-31.
 */
import type {
  ApiPagination,
  ApiPrincipal,
  ProjectResource,
} from '../api/api-contracts.js';

export interface ApiEnvelope<T> {
  api_version: string;
  request_id: string;
  data: T;
  meta?: { pagination?: ApiPagination; [key: string]: unknown };
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(
    message: string,
    options: { status: number; code: string; details?: unknown; requestId?: string },
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = options.status;
    this.code = options.code;
    this.details = options.details;
    this.requestId = options.requestId;
  }
}

type QueryValue = string | number | boolean | undefined | null;

function withQuery(path: string, query?: Record<string, QueryValue>): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

export class QaApiClient {
  readonly baseUrl: string;
  private readonly token: string;

  constructor(baseUrl: string, token: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.token = token;
  }

  /** Login usuario/password contra M-34. Devuelve el token de sesion. */
  static async login(baseUrl: string, username: string, password: string): Promise<string> {
    const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const text = await response.text();
    let parsed: any = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
    if (!response.ok || parsed?.error) {
      throw new ApiClientError(parsed?.error?.message ?? `Login fallo (HTTP ${response.status})`, {
        status: response.status,
        code: parsed?.error?.code ?? 'LOGIN_ERROR',
        details: parsed?.error?.details,
        requestId: parsed?.request_id,
      });
    }
    const token = parsed?.data?.token;
    if (typeof token !== 'string' || token.length === 0) {
      throw new ApiClientError('Login sin token de sesion', { status: response.status, code: 'INVALID_RESPONSE' });
    }
    return token;
  }

  private async requestEnvelope<T>(
    method: 'GET' | 'POST',
    path: string,
    options: { body?: unknown; signal?: AbortSignal } = {},
  ): Promise<ApiEnvelope<T>> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch (error) {
      if ((error as Error).name === 'AbortError') throw error;
      throw new ApiClientError('No se pudo conectar con el servidor de QANTERA', {
        status: 0,
        code: 'NETWORK_ERROR',
        details: error instanceof Error ? error.message : String(error),
      });
    }
    const text = await response.text();
    let parsed: unknown = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
    const envelope = parsed as Partial<ApiEnvelope<T>> & {
      error?: { code?: string; message?: string; details?: unknown };
    } | null;
    if (!response.ok || envelope?.error) {
      throw new ApiClientError(
        envelope?.error?.message ?? `API M-31 respondio HTTP ${response.status}`,
        {
          status: response.status,
          code: envelope?.error?.code ?? 'HTTP_ERROR',
          details: envelope?.error?.details,
          requestId: envelope?.request_id,
        },
      );
    }
    if (!envelope || !('data' in envelope)) {
      throw new ApiClientError('Respuesta de API sin envoltura M-31 valida', {
        status: response.status,
        code: 'INVALID_RESPONSE',
      });
    }
    return envelope as ApiEnvelope<T>;
  }

  async get<T>(path: string, query?: Record<string, QueryValue>): Promise<T> {
    return (await this.requestEnvelope<T>('GET', withQuery(path, query))).data;
  }

  async getEnvelope<T>(path: string, query?: Record<string, QueryValue>): Promise<ApiEnvelope<T>> {
    return await this.requestEnvelope<T>('GET', withQuery(path, query));
  }

  async post<T>(path: string, body: unknown = {}): Promise<T> {
    return (await this.requestEnvelope<T>('POST', path, { body })).data;
  }

  me(): Promise<ApiPrincipal> { return this.get('/api/v1/me'); }

  projects(): Promise<ProjectResource[]> { return this.get('/api/v1/projects'); }

  project(id: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}`); }

  createProject(body: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post('/api/v1/projects', body); }

  updateProject(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/update`, body);
  }

  archiveProject(id: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/archive`, {});
  }

  projectStatus(id: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/status`); }

  projectHealth(id: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/health`); }

  missions(id: string, query?: Record<string, QueryValue>): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/missions`, query);
  }

  createMission(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/missions`, body);
  }

  mission(id: string, missionId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/missions/${encodeURIComponent(missionId)}`);
  }

  missionTasks(id: string, missionId: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/missions/${encodeURIComponent(missionId)}/tasks`);
  }

  missionAgents(id: string, missionId: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/missions/${encodeURIComponent(missionId)}/agents`);
  }

  missionResult(id: string, missionId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/missions/${encodeURIComponent(missionId)}/result`);
  }

  missionPlan(id: string, missionId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/missions/${encodeURIComponent(missionId)}/plan`);
  }

  missionTask(id: string, missionId: string, taskId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/missions/${encodeURIComponent(missionId)}/tasks/${encodeURIComponent(taskId)}`);
  }

  missionActivity(id: string, missionId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/missions/${encodeURIComponent(missionId)}/activity`);
  }

  missionFiles(id: string, missionId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/missions/${encodeURIComponent(missionId)}/files`);
  }

  missionFileContent(id: string, missionId: string, fileId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/missions/${encodeURIComponent(missionId)}/files/${encodeURIComponent(fileId)}/content`);
  }

  cancelMission(id: string, missionId: string, reason: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/missions/${encodeURIComponent(missionId)}/cancel`, { reason });
  }

  runMission(id: string, missionId: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/missions/${encodeURIComponent(missionId)}/run`, {});
  }

  executions(id: string, query?: Record<string, QueryValue>): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/executions`, query);
  }

  startExecution(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/executions`, body);
  }

  execution(id: string, executionId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/executions/${encodeURIComponent(executionId)}`);
  }

  executionCases(id: string, executionId: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/executions/${encodeURIComponent(executionId)}/cases`);
  }

  executionEvidence(id: string, executionId: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/executions/${encodeURIComponent(executionId)}/evidence`);
  }

  executionEvidenceContent(id: string, executionId: string, artifactId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/executions/${encodeURIComponent(executionId)}/evidence/${encodeURIComponent(artifactId)}/content`);
  }

  executionReports(id: string, executionId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/executions/${encodeURIComponent(executionId)}/reports`);
  }

  cancelExecution(id: string, executionId: string, reason: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/executions/${encodeURIComponent(executionId)}/cancel`, { reason });
  }

  retryExecution(id: string, executionId: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/executions/${encodeURIComponent(executionId)}/retry`, {});
  }

  automations(id: string, query?: Record<string, QueryValue>): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/automations`, query);
  }

  automation(id: string, automationId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/automations/${encodeURIComponent(automationId)}`);
  }

  automationVersions(id: string, automationId: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/automations/${encodeURIComponent(automationId)}/versions`);
  }

  automationValidations(id: string, automationId: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/automations/${encodeURIComponent(automationId)}/validations`);
  }

  generateAutomation(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/automations/generate`, body);
  }

  validateAutomation(id: string, automationId: string, body: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/automations/${encodeURIComponent(automationId)}/validate`, body);
  }

  executeAutomation(id: string, automationId: string, body: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/automations/${encodeURIComponent(automationId)}/execute`, body);
  }

  maintenance(id: string): Promise<unknown> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/automations/maintenance`, {});
  }

  readyAutomation(id: string, automationId: string, body: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/automations/${encodeURIComponent(automationId)}/ready`, body);
  }

  metrics(id: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/metrics`);
  }

  insights(id: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/insights`);
  }

  // M-44 Studio / inteligencia
  testPlans(id: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/test-plans`); }
  upsertTestPlan(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-plans`, body); }
  archiveTestPlan(id: string, planId: string): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-plans/${encodeURIComponent(planId)}/archive`, {}); }
  toggleTestPlan(id: string, planId: string, active: boolean): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-plans/${encodeURIComponent(planId)}/toggle`, { active }); }
  testTemplates(id: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/test-templates`); }
  upsertTestTemplate(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-templates`, body); }
  applyTestTemplate(id: string, templateId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-templates/${encodeURIComponent(templateId)}/apply`, body); }
  archiveTestTemplate(id: string, templateId: string): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-templates/${encodeURIComponent(templateId)}/archive`, {}); }
  testDataSets(id: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/test-data-sets`); }
  upsertTestDataSet(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-data-sets`, body); }
  archiveTestDataSet(id: string, datasetId: string): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-data-sets/${encodeURIComponent(datasetId)}/archive`, {}); }
  previewTestDataSet(id: string, datasetId: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/test-data-sets/${encodeURIComponent(datasetId)}/preview`); }
  defects(id: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/defects`); }
  createDefectM44(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/defects`, body); }
  setDefectStatus(id: string, defectId: string, status: string): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/defects/${encodeURIComponent(defectId)}/status`, { status }); }
  comments(id: string, targetType: string, targetId: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/comments`, { target_type: targetType, target_id: targetId }); }
  addComment(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/comments`, body); }
  requirementsCoverage(id: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/requirements/coverage`); }
  createRequirement(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/requirements`, body); }
  linkRequirementCase(id: string, storyId: string, testCaseId: string, link: boolean): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/requirements/${encodeURIComponent(storyId)}/${link ? 'link-case' : 'unlink-case'}`, { test_case_id: testCaseId }); }
  duplicateCandidates(id: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/test-cases/duplicates`); }
  negativeSuggestions(id: string, testCaseId: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/test-cases/${encodeURIComponent(testCaseId)}/negative-suggestions`); }
  generateFromOpenApi(id: string, suiteId: string, openapi: unknown): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-suites/${encodeURIComponent(suiteId)}/generate-from-openapi`, { openapi }); }
  generateFromStories(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/automations/from-stories`, body); }
  agentRecommendations(id: string, objective: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/agent-recommendations`, { objective }); }
  missionConsistency(id: string, missionId: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/missions/${encodeURIComponent(missionId)}/consistency`); }

  agentMetrics(id: string, agentId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/metrics/agents/${encodeURIComponent(agentId)}`);
  }

  automationMetrics(id: string, automationId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/metrics/automations/${encodeURIComponent(automationId)}`);
  }

  suiteMetrics(id: string, suiteId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/metrics/suites/${encodeURIComponent(suiteId)}`);
  }

  trends(id: string, query?: Record<string, QueryValue>): Promise<unknown> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/metrics/trends`, query);
  }

  alerts(id: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/alerts`);
  }

  events(id: string, query?: Record<string, QueryValue>): Promise<ApiEnvelope<unknown[]>> {
    return this.getEnvelope(`/api/v1/projects/${encodeURIComponent(id)}/events`, query);
  }

  traceNodes(id: string, type?: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/traceability`, { type });
  }

  traceChain(id: string, nodeId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/traceability/${encodeURIComponent(nodeId)}`);
  }

  requirementTests(id: string, requirementId: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/traceability/requirements/${encodeURIComponent(requirementId)}/tests`);
  }

  incidentRequirements(id: string, incidentId: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/traceability/incidents/${encodeURIComponent(incidentId)}/requirements`);
  }

  evidences(id: string, query?: Record<string, QueryValue>): Promise<ApiEnvelope<unknown[]>> {
    return this.getEnvelope(`/api/v1/projects/${encodeURIComponent(id)}/evidences`, query);
  }

  integrations(id: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/integrations`);
  }

  integration(id: string, adapterId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/integrations/${encodeURIComponent(adapterId)}`);
  }

  pipelines(id: string, query?: Record<string, QueryValue>): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/pipelines`, query);
  }

  pipeline(id: string, executionId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/pipelines/${encodeURIComponent(executionId)}`);
  }

  pipelineResult(id: string, executionId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/pipelines/${encodeURIComponent(executionId)}/result`);
  }

  pipelineArtifacts(id: string, executionId: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/pipelines/${encodeURIComponent(executionId)}/artifacts`);
  }

  pipelinePolicies(id: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/pipelines/policies`);
  }

  pipelineProviders(id: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/pipelines/providers`);
  }

  pipelineEvents(id: string, query?: Record<string, QueryValue>): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/pipelines/events`, query);
  }

  resolvePipelineApproval(id: string, approvalId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/pipelines/approvals/${encodeURIComponent(approvalId)}/resolve`, body);
  }

  resolveMissionApproval(id: string, missionId: string, approvalId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/missions/${encodeURIComponent(missionId)}/approvals/${encodeURIComponent(approvalId)}/resolve`, body);
  }

  approvals(id: string, query?: Record<string, QueryValue>): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/approvals`, query);
  }

  audit(id: string, query?: Record<string, QueryValue>): Promise<ApiEnvelope<unknown[]>> {
    return this.getEnvelope(`/api/v1/projects/${encodeURIComponent(id)}/audit`, query);
  }

  agents(id: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/agents`);
  }

  agent(id: string, agentId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/agents/${encodeURIComponent(agentId)}`);
  }

  skills(id: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/skills`);
  }

  mcp(id: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/mcp`);
  }

  memory(id: string, query?: Record<string, QueryValue>): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/memory`, query);
  }

  knowledge(id: string, category?: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/knowledge`, { category });
  }

  evals(id: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/evals`);
  }

  budgets(id: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/budgets`);
  }

  flakiness(id: string, testCaseId?: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/flakiness`, { test_case_id: testCaseId });
  }

  configuration(id: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/configuration`);
  }

  adminUsers(): Promise<unknown[]> { return this.get('/api/v1/admin/users'); }

  createUser(body: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post('/api/v1/admin/users', body); }

  adminUser(userId: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/admin/users/${encodeURIComponent(userId)}`); }

  updateUserRoles(userId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/admin/users/${encodeURIComponent(userId)}/roles`, body);
  }

  updateUserStatus(userId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/admin/users/${encodeURIComponent(userId)}/status`, body);
  }

  resetUserPassword(userId: string, password: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/admin/users/${encodeURIComponent(userId)}/password`, { password });
  }

  adminRoles(): Promise<unknown[]> { return this.get('/api/v1/admin/roles'); }

  adminPermissions(): Promise<string[]> { return this.get('/api/v1/admin/permissions'); }

  updateRolePermissions(role: string, permissions: string[]): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/admin/roles/${encodeURIComponent(role)}/permissions`, { permissions });
  }

  adminApiKeys(query?: Record<string, QueryValue>): Promise<unknown[]> { return this.get('/api/v1/admin/api-keys', query); }

  createApiKey(body: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post('/api/v1/admin/api-keys', body); }

  revokeApiKey(keyId: string, reason: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/admin/api-keys/${encodeURIComponent(keyId)}/revoke`, { reason });
  }

  adminSessions(query?: Record<string, QueryValue>): Promise<unknown[]> { return this.get('/api/v1/admin/sessions', query); }

  revokeAdminSession(sessionId: string, reason: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/admin/sessions/${encodeURIComponent(sessionId)}/revoke`, { reason });
  }

  adminPolicies(projectId?: string): Promise<unknown[]> { return this.get('/api/v1/admin/policies', { project_id: projectId }); }

  upsertPolicy(body: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post('/api/v1/admin/policies', body); }

  adminApprovals(query?: Record<string, QueryValue>): Promise<unknown[]> { return this.get('/api/v1/admin/approvals', query); }

  resolveAdminApproval(approvalId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/admin/approvals/${encodeURIComponent(approvalId)}/resolve`, body);
  }

  securitySummary(projectId: string): Promise<Record<string, unknown>> { return this.get('/api/v1/admin/security', { project_id: projectId }); }

  securityEvents(query?: Record<string, QueryValue>): Promise<Record<string, unknown>> { return this.get('/api/v1/admin/security/events', query); }

  securityAgents(projectId: string): Promise<unknown[]> { return this.get('/api/v1/admin/security/agents', { project_id: projectId }); }

  qualitySnapshot(id: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/quality`); }

  evaluateQuality(id: string): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/quality/evaluate`, {}); }

  qualityAlerts(id: string, query?: Record<string, QueryValue>): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/quality/alerts`, query);
  }

  qualityAlert(id: string, alertId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/quality/alerts/${encodeURIComponent(alertId)}`);
  }

  qualityAck(id: string, alertId: string, note = 'acknowledged'): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/quality/alerts/${encodeURIComponent(alertId)}/acknowledge`, { note });
  }

  qualityResolve(id: string, alertId: string, note = 'resolved'): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/quality/alerts/${encodeURIComponent(alertId)}/resolve`, { note });
  }

  qualityDismiss(id: string, alertId: string, note = 'dismissed'): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/quality/alerts/${encodeURIComponent(alertId)}/dismiss`, { note });
  }

  qualityAssign(id: string, alertId: string, owner: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/quality/alerts/${encodeURIComponent(alertId)}/assign`, { owner });
  }

  qualityGroups(id: string): Promise<unknown[]> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/quality/groups`); }

  qualityRules(id: string): Promise<unknown[]> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/quality/rules`); }

  saveQualityRule(id: string, rule: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/quality/rules`, { rule });
  }

  toggleQualityRule(id: string, ruleId: string, enabled: boolean): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/quality/rules/${encodeURIComponent(ruleId)}/toggle`, { enabled });
  }

  qualityAction(id: string, alertId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/quality/alerts/${encodeURIComponent(alertId)}/action`, body);
  }

  qualityNotifications(id: string, limit = 100): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/quality/notifications`, { limit });
  }

  agentEvalCatalog(id: string): Promise<unknown[]> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/agent-evaluation/catalog`); }

  agentEvalVersions(id: string, agentId?: string): Promise<unknown[]> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/agent-evaluation/versions`, { agent_id: agentId }); }

  registerAgentVersion(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/agent-evaluation/versions`, body); }

  agentEvalDatasets(id: string, agentId?: string): Promise<unknown[]> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/agent-evaluation/datasets`, { agent_id: agentId }); }

  saveAgentEvalDataset(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/agent-evaluation/datasets`, body); }

  agentEvalDataset(id: string, datasetId: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/agent-evaluation/datasets/${encodeURIComponent(datasetId)}`); }

  agentEvalRuns(id: string, agentId?: string): Promise<unknown[]> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/agent-evaluation/runs`, { agent_id: agentId }); }

  createAgentEvalRun(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/agent-evaluation/runs`, body); }

  agentEvalRun(id: string, runId: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/agent-evaluation/runs/${encodeURIComponent(runId)}`); }

  compareAgentEval(id: string, query: Record<string, QueryValue>): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/agent-evaluation/compare`, query); }

  agentEvalHistory(id: string, agentId: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/agent-evaluation/history`, { agent_id: agentId }); }

  agentEvalProposals(id: string, agentId?: string): Promise<unknown[]> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/agent-evaluation/proposals`, { agent_id: agentId }); }

  createAgentEvalProposal(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/agent-evaluation/proposals`, body); }

  evaluateAgentEvalProposal(id: string, proposalId: string): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/agent-evaluation/proposals/${encodeURIComponent(proposalId)}/evaluate`, {}); }

  applyAgentEvalProposal(id: string, proposalId: string, approvalId?: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/agent-evaluation/proposals/${encodeURIComponent(proposalId)}/apply`, approvalId ? { approval_id: approvalId } : {});
  }

  rollbackAgentEvalProposal(id: string, proposalId: string, approvalId?: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/agent-evaluation/proposals/${encodeURIComponent(proposalId)}/rollback`, approvalId ? { approval_id: approvalId } : {});
  }

  auditInventory(id: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/audit-center/inventory`); }

  auditVerify(id: string): Promise<Record<string, unknown>> { return this.post(`/api/v1/projects/${encodeURIComponent(id)}/audit-center/verify`, {}); }

  auditPackages(id: string): Promise<unknown[]> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/audit-center/packages`); }

  createAuditPackage(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/audit-center/packages`, body);
  }

  auditPackage(id: string, packageId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/audit-center/packages/${encodeURIComponent(packageId)}`);
  }

  exportAuditPackage(id: string, packageId: string, format: 'json' | 'markdown'): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/audit-center/packages/${encodeURIComponent(packageId)}/export`, { format });
  }

  auditControls(id: string, framework?: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/audit-center/controls`, { framework });
  }

  updateAuditControl(id: string, controlId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/audit-center/controls/${encodeURIComponent(controlId)}`, body);
  }

  auditRetention(id: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/audit-center/retention`);
  }

  updateAuditRetention(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/audit-center/retention`, body);
  }

  auditAccessLog(id: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/audit-center/access-log`);
  }

  auditChain(id: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/audit-center/chain`);
  }

  enterpriseKeyStatus(id: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/enterprise-integrations/keys`); }

  rotateEnterpriseKeys(id: string, reason: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/enterprise-integrations/keys/rotate`, { reason });
  }

  enterpriseCatalog(id: string): Promise<unknown[]> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/enterprise-integrations/catalog`); }

  enterpriseConnections(id: string): Promise<unknown[]> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/enterprise-integrations/connections`); }

  enterpriseStatusMatrix(id: string): Promise<unknown[]> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/enterprise-integrations/connections/status-matrix`); }

  enterpriseConnection(id: string, connectorId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/enterprise-integrations/connections/${encodeURIComponent(connectorId)}`);
  }

  configureEnterprise(id: string, connectorId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/enterprise-integrations/connections/${encodeURIComponent(connectorId)}/configure`, body);
  }

  testEnterprise(id: string, connectorId: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/enterprise-integrations/connections/${encodeURIComponent(connectorId)}/test`, {});
  }

  healthEnterprise(id: string, connectorId: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/enterprise-integrations/connections/${encodeURIComponent(connectorId)}/health`, {});
  }

  disableEnterprise(id: string, connectorId: string, reason: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/enterprise-integrations/connections/${encodeURIComponent(connectorId)}/disable`, { reason });
  }

  revokeEnterprise(id: string, connectorId: string, reason: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/enterprise-integrations/connections/${encodeURIComponent(connectorId)}/revoke`, { reason });
  }

  enterpriseAudit(id: string, connectorId?: string): Promise<unknown[]> {
    return this.get(connectorId
      ? `/api/v1/projects/${encodeURIComponent(id)}/enterprise-integrations/connections/${encodeURIComponent(connectorId)}/audit`
      : `/api/v1/projects/${encodeURIComponent(id)}/enterprise-integrations/audit`);
  }

  // ---------------------------------------------------------------------------
  // M-47 - Multi-tenancy: organizaciones, equipos, membresias e invitaciones.
  // ---------------------------------------------------------------------------
  async organizations(): Promise<unknown[]> {
    const response = await this.get<{ organizations?: unknown[] } | unknown[]>('/api/v1/organizations');
    return Array.isArray(response) ? response : Array.isArray(response?.organizations) ? response.organizations : [];
  }

  createOrganization(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post('/api/v1/organizations', body);
  }

  organization(orgId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/organizations/${encodeURIComponent(orgId)}`);
  }

  organizationMemberships(orgId: string): Promise<unknown[]> {
    return this.get(`/api/v1/organizations/${encodeURIComponent(orgId)}/memberships`);
  }

  createOrganizationMembership(orgId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/organizations/${encodeURIComponent(orgId)}/memberships`, body);
  }

  organizationTeams(orgId: string): Promise<unknown[]> {
    return this.get(`/api/v1/organizations/${encodeURIComponent(orgId)}/teams`);
  }

  createOrganizationTeam(orgId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/organizations/${encodeURIComponent(orgId)}/teams`, body);
  }

  async organizationInvitations(orgId: string): Promise<unknown[]> {
    const response = await this.get<{ invitations?: unknown[] } | unknown[]>(`/api/v1/organizations/${encodeURIComponent(orgId)}/invitations`);
    return Array.isArray(response) ? response : Array.isArray(response?.invitations) ? response.invitations : [];
  }

  createOrganizationInvitation(orgId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/organizations/${encodeURIComponent(orgId)}/invitations`, body);
  }

  revokeInvitation(invId: string, body: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/invitations/${encodeURIComponent(invId)}/revoke`, body);
  }

  acceptInvitation(invId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/invitations/${encodeURIComponent(invId)}/accept`, body);
  }

  // ---------------------------------------------------------------------------
  // M-50 - Comercial: planes, entitlements, suscripciones, facturacion (sandbox).
  // ---------------------------------------------------------------------------
  commercialPlans(): Promise<unknown[]> {
    return this.get('/api/v1/commercial/plans');
  }

  commercialPlan(planId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/commercial/plans/${encodeURIComponent(planId)}`);
  }

  commercialOrganizationPlan(orgId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/commercial/organizations/${encodeURIComponent(orgId)}/plan`);
  }

  commercialOrganizationEntitlements(orgId: string, query?: Record<string, QueryValue>): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/commercial/organizations/${encodeURIComponent(orgId)}/entitlements`, query);
  }

  commercialOrganizationSubscription(orgId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/commercial/organizations/${encodeURIComponent(orgId)}/subscription`);
  }

  commercialCreateSubscription(orgId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/commercial/organizations/${encodeURIComponent(orgId)}/subscription`, body);
  }

  commercialCancelSubscription(subscriptionId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/commercial/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, body);
  }

  commercialOrganizationInvoices(orgId: string): Promise<unknown[]> {
    return this.get(`/api/v1/commercial/organizations/${encodeURIComponent(orgId)}/invoices`);
  }

  commercialCreateInvoice(orgId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/commercial/organizations/${encodeURIComponent(orgId)}/invoices`, body);
  }

  commercialProcessBillingEvent(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post('/api/v1/commercial/billing/events', body);
  }

  commercialSetPlanOverride(orgId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/commercial/organizations/${encodeURIComponent(orgId)}/plan-override`, body);
  }

  agentTasks(id: string): Promise<unknown[]> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/agent-tasks`); }

  startAgentTask(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/agent-tasks`, body);
  }

  // ---------------------------------------------------------------------------
  // SSE con Authorization Bearer via fetch streaming (EventSource no permite
  // cabeceras). Devuelve la funcion de cancelacion.
  // ---------------------------------------------------------------------------

  agentTask(id: string, taskId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/agent-tasks/${encodeURIComponent(taskId)}`);
  }

  cancelAgentTask(id: string, taskId: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/agent-tasks/${encodeURIComponent(taskId)}/cancel`, {});
  }

  // ---------------------------------------------------------------------------
  // M-58 - Asistente IA: conversaciones persistentes por usuario/tenant.
  // ---------------------------------------------------------------------------
  async assistantConversations(projectId: string): Promise<Array<Record<string, unknown>>> {
    const response = await this.get<{ conversations?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/assistant/conversations`,
    );
    const list = Array.isArray(response) ? response : Array.isArray(response?.conversations) ? response.conversations : [];
    return list.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object');
  }

  createAssistantConversation(projectId: string, body: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(projectId)}/assistant/conversations`, body);
  }

  assistantConversation(projectId: string, conversationId: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(projectId)}/assistant/conversations/${encodeURIComponent(conversationId)}`);
  }

  addAssistantMessage(
    projectId: string,
    conversationId: string,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.post(
      `/api/v1/projects/${encodeURIComponent(projectId)}/assistant/conversations/${encodeURIComponent(conversationId)}/messages`,
      body,
    );
  }

  updateAssistantMessage(
    projectId: string,
    conversationId: string,
    messageId: string,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.post(
      `/api/v1/projects/${encodeURIComponent(projectId)}/assistant/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`,
      body,
    );
  }

  visualCatalog(id: string): Promise<Record<string, unknown>> { return this.get(`/api/v1/projects/${encodeURIComponent(id)}/visual-catalog`); }

  upsertApplication(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/visual-catalog/applications`, body);
  }

  archiveApplication(id: string, applicationId: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/visual-catalog/applications/${encodeURIComponent(applicationId)}/archive`, {});
  }

  upsertEnvironment(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/visual-catalog/environments`, body);
  }

  toggleEnvironment(id: string, environmentId: string, active: boolean): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/visual-catalog/environments/${encodeURIComponent(environmentId)}/toggle`, { active });
  }

  testSuites(id: string): Promise<Record<string, unknown>> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/test-suites`);
  }

  upsertTestSuite(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-suites`, body);
  }

  archiveTestSuite(id: string, suiteId: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-suites/${encodeURIComponent(suiteId)}/archive`, {});
  }

  toggleTestSuite(id: string, suiteId: string, active: boolean): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-suites/${encodeURIComponent(suiteId)}/toggle`, { active });
  }

  reorderTestCases(id: string, suiteId: string, testCaseIds: string[]): Promise<unknown> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-suites/${encodeURIComponent(suiteId)}/reorder-cases`, { test_case_ids: testCaseIds });
  }

  testSuiteExecutions(id: string, suiteId: string): Promise<unknown[]> {
    return this.get(`/api/v1/projects/${encodeURIComponent(id)}/test-suites/${encodeURIComponent(suiteId)}/executions`);
  }

  executeTestSuite(id: string, suiteId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-suites/${encodeURIComponent(suiteId)}/execute`, body);
  }

  upsertTestCase(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-cases`, body);
  }

  duplicateTestCase(id: string, testCaseId: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-cases/${encodeURIComponent(testCaseId)}/duplicate`, {});
  }

  archiveTestCase(id: string, testCaseId: string): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-cases/${encodeURIComponent(testCaseId)}/archive`, {});
  }

  toggleTestCase(id: string, testCaseId: string, active: boolean): Promise<Record<string, unknown>> {
    return this.post(`/api/v1/projects/${encodeURIComponent(id)}/test-cases/${encodeURIComponent(testCaseId)}/toggle`, { active });
  }

  /**
   * SSE con Authorization Bearer via fetch streaming (EventSource no permite
   * cabeceras). Devuelve la funcion de cancelacion.
   */
  openEventStream(
    path: string,
    handlers: { onEvent: (event: unknown) => void; onError?: (error: unknown) => void; onOpen?: () => void },
  ): () => void {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`${this.baseUrl}${path}`, {
          headers: { authorization: `Bearer ${this.token}`, accept: 'text/event-stream' },
          signal: controller.signal,
        });
        if (!response.ok || !response.body) {
          throw new ApiClientError(`No se pudo abrir SSE (HTTP ${response.status})`, {
            status: response.status,
            code: 'SSE_ERROR',
          });
        }
        handlers.onOpen?.();
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
          let index = buffer.indexOf('\n\n');
          while (index >= 0) {
            const block = buffer.slice(0, index);
            buffer = buffer.slice(index + 2);
            const data = block.split('\n')
              .filter((line) => line.startsWith('data:'))
              .map((line) => line.slice(5).trimStart())
              .join('\n');
            if (data) {
              try { handlers.onEvent(JSON.parse(data)); } catch { /* evento no JSON: se ignora */ }
            }
            index = buffer.indexOf('\n\n');
          }
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        handlers.onError?.(error);
      }
    })();
    return () => controller.abort();
  }
}
