/**
 * M-31 - Servicios de la API.
 *
 * Cada proyecto obtiene sus propios stores (M-10) y la API solo consulta o
 * invoca motores existentes: M-20/M-28, M-21, M-23, M-25, M-26, M-29 y M-30.
 * No hay una segunda persistencia de misiones, ejecuciones, automatizaciones,
 * metricas ni trazabilidad.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

import { AutonomousMissionOrchestrator } from '../orchestration/autonomous-orchestrator.js';
import type { ApprovalRequest, Mission, MissionInput } from '../orchestration/mission-contracts.js';
import { M28AutomationService } from '../automation/m28-service.js';
import type { AutomationArtifact } from '../automation/m28-contracts.js';
import { IntegrationManager } from '../integrations/integration-manager.js';
import { ObservabilityService } from '../observability/observability-service.js';
import type { EventQuery, QualityMetricsSnapshot } from '../observability/observability-contracts.js';
import { MetricsEngine } from '../metrics/metrics-engine.js';
import { ProjectExecutionHistory } from '../memory/history.js';
import { PersistentMemoryStore } from '../memory/store.js';
import { TraceStore } from '../traceability/trace-store.js';
import { FailureClassification, type ExecutionHistoryEntry } from '../memory/memory-base.js';
import { createProject, getProjectContext, projectExists, updateProjectContext } from '../runner/project-context.js';
import { PipelineService } from '../pipeline/pipeline-service.js';
import { ContinuousQualityService } from '../quality/continuous-quality-service.js';
import { EvaluationService } from '../evaluation/evaluation-service.js';
import { AuditService } from '../audit/audit-service.js';
import { AgentRuntimeService } from '../agents/agent-runtime.js';
import { AssistantConversationStore } from '../assistant/assistant-conversations.js';
import { resolveSandboxPolicy } from '../agents/sandbox-provider.js';
import { AgentRuntimeTaskExecutor } from '../agents/agent-runtime-executor.js';
import { EnterpriseIntegrationService } from '../integrations/enterprise/enterprise-service.js';
import { VisualCatalogService } from '../catalog/visual-catalog.js';
import { TestManagementService } from '../catalog/test-management.js';
import { OpenCodeAgentRegistry } from '../orchestration/agent-selector.js';
import { DEFAULT_QUALITY_GATE } from '../pipeline/pipeline-contracts.js';
import type {
  PipelineEvent,
  PipelineExecution,
  PipelinePolicy,
  PipelineProjectConfig,
  PipelineRawEvent,
  PipelineResult,
} from '../pipeline/pipeline-contracts.js';
import { ApiError } from './api-errors.js';
import type {
  ApiPagination,
  ApiProjectConfig,
  ApprovalResource,
  AutomationResource,
  AutomationVersionResource,
  EventResource,
  EvidenceContentResource,
  EvidenceResource,
  ExecutionResource,
  IntegrationResource,
  MetricsResource,
  MissionResource,
  MissionTaskResource,
  PipelineResource,
  ProjectResource,
} from './api-contracts.js';

export interface QaApiServicesOptions {
  repoRoot: string;
  rootDir: string;
  projects: ApiProjectConfig[];
  /** Servicio M-30 ya construido con sus politicas/proveedores reales. */
  pipeline?: PipelineService;
  now?: () => string;
  /** M-36: directorios de agentes/skills (por defecto los del repositorio). */
  agentsDir?: string;
  skillsDir?: string;
  evaluationRootDir?: string;
}

interface DynamicProjectBinding {
  project_id: string;
  status: 'ACTIVE' | 'ARCHIVED';
  created_at: string;
  updated_at: string;
  created_by: string;
  pipeline_project_id?: string;
}

function safeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '_') || 'project';
}

function paginate<T>(items: T[], limitRaw?: number, offsetRaw?: number): { items: T[]; pagination: ApiPagination } {
  const limit = Math.max(1, Math.min(500, Number(limitRaw) || 50));
  const offset = Math.max(0, Number(offsetRaw) || 0);
  const slice = items.slice(offset, offset + limit);
  return {
    items: slice,
    pagination: { limit, offset, total: items.length, has_more: offset + slice.length < items.length },
  };
}

function pathWithin(child: string, parent: string): boolean {
  const rel = relative(resolve(parent), resolve(child));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

const TEXT_EXTENSIONS = new Set(['.json', '.txt', '.log', '.xml', '.html', '.htm', '.md', '.csv', '.tsv', '.yaml', '.yml', '.js', '.ts', '.css', '.svg']);
const MIME_BY_EXTENSION: Record<string, string> = {
  '.json': 'application/json', '.xml': 'application/xml', '.html': 'text/html', '.htm': 'text/html',
  '.txt': 'text/plain', '.log': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.zip': 'application/zip', '.webm': 'video/webm',
};

const MEMORY_SENSITIVE_KEY = /token|secret|password|credential|api[_-]?key|authorization|private[_-]?key/i;

function redactForApi(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 200).map((item) => redactForApi(item, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = MEMORY_SENSITIVE_KEY.test(key) ? '[REDACTED]' : redactForApi(item, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string' && value.length > 4000) return `${value.slice(0, 4000)}...[truncated]`;
  return value;
}

function sanitizeUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  try {
    const url = new URL(raw);
    url.username = '';
    url.password = '';
    url.search = '';
    return `${url.origin}${url.pathname}`;
  } catch {
    return '[invalid-url]';
  }
}

function frontMatter(content: string): { fields: Record<string, string>; body: string } {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { fields: {}, body: content };
  const fields: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.+)$/);
    if (kv) fields[kv[1]] = kv[2].trim();
  }
  return { fields, body: match[2] };
}

function missionProgress(mission: Mission): MissionResource['progress'] {
  const total = mission.plan.tasks.length;
  const completed = mission.plan.tasks.filter((t) => t.status === 'COMPLETED').length;
  return { completed, total, percent: total === 0 ? 0 : Math.round((completed / total) * 100) };
}

function missionTask(task: Mission['plan']['tasks'][number]): MissionTaskResource {
  return {
    task_id: task.task_id,
    objective: task.objective,
    work_type: task.work_type,
    status: task.status,
    assigned_agent: task.assigned_agent?.agent_id ?? null,
    depends_on: [...task.depends_on],
    attempts: task.attempts,
    max_attempts: task.max_attempts,
  };
}

export class ProjectApiServices {
  readonly config: ApiProjectConfig;
  readonly dataRoot: string;
  readonly missionsRoot: string;
  readonly memory: PersistentMemoryStore;
  readonly trace: TraceStore;
  readonly observability: ObservabilityService;
  readonly automations: M28AutomationService;
  readonly integrations: IntegrationManager;
  readonly missions: AutonomousMissionOrchestrator;
  readonly assistantConversations: AssistantConversationStore;
  readonly pipeline?: PipelineService;
  private qualityInstance?: ContinuousQualityService;
  private enterpriseInstance?: EnterpriseIntegrationService;
  private agentRuntimeInstance?: AgentRuntimeService;
  private visualCatalogInstance?: VisualCatalogService;
  private testManagementInstance?: TestManagementService;

  constructor(
    config: ApiProjectConfig,
    private readonly options: {
      repoRoot: string;
      pipeline?: PipelineService;
      now?: () => string;
      /** M-42.3: persiste el binding pipeline cuando se registra uno para un proyecto dinamico. */
      onPipelineLinked?: (projectId: string, pipelineProjectId: string) => void;
    },
  ) {
    this.config = config;
    this.dataRoot = resolve(options.repoRoot, config.data_root);
    this.missionsRoot = join(this.dataRoot, 'missions');
    mkdirSync(this.dataRoot, { recursive: true });
    this.memory = new PersistentMemoryStore(join(this.dataRoot, 'memory'));
    this.trace = new TraceStore(join(this.dataRoot, 'traceability'));
    this.observability = new ObservabilityService({ rootDir: join(this.dataRoot, 'observability') });
    this.automations = new M28AutomationService({
      project_id: config.project_id,
      rootDir: join(this.dataRoot, 'automation'),
      repoRoot: options.repoRoot,
    });
    this.integrations = new IntegrationManager({ rootDir: join(this.dataRoot, 'integrations') });
    this.missions = new AutonomousMissionOrchestrator({
      repoRoot: options.repoRoot,
      rootDir: this.missionsRoot,
      memory: this.memory,
      trace: this.trace,
      ...(options.now ? { now: options.now } : {}),
    });
    this.assistantConversations = new AssistantConversationStore({
      rootDir: join(this.dataRoot, 'assistant'),
      ...(options.now ? { now: options.now } : {}),
    });
    this.pipeline = options.pipeline;
  }

  get projectId(): string {
    return this.config.project_id;
  }

  private get pipelineProjectId(): string | undefined {
    return this.config.pipeline_project_id;
  }

  private requirePipeline(): { pipeline: PipelineService; projectId: string } {
    if (!this.pipeline || !this.pipelineProjectId) {
      throw new ApiError(
        'DEPENDENCY_NOT_CONFIGURED',
        'M-30 no esta configurado para este proyecto; no se inventa una ejecucion.',
        503,
      );
    }
    if (!this.pipeline.getProject(this.pipelineProjectId)) {
      throw new ApiError(
        'DEPENDENCY_NOT_CONFIGURED',
        `El proyecto M-30 ${this.pipelineProjectId} no existe en el servicio de pipeline.`,
        503,
      );
    }
    return { pipeline: this.pipeline, projectId: this.pipelineProjectId };
  }

  // -------------------------------------------------------------------------
  // M31.1 Proyectos
  // -------------------------------------------------------------------------

  projectResource(): ProjectResource {
    let contextAvailable = false;
    try {
      getProjectContext(this.projectId);
      contextAvailable = true;
    } catch {
      contextAvailable = false;
    }
    return {
      project_id: this.projectId,
      name: this.config.name,
      description: this.config.description,
      repository: this.config.repository,
      status: this.config.status ?? 'ACTIVE',
      context_available: contextAvailable,
      pipeline_project_id: this.pipelineProjectId,
      suites: [...(this.config.suite_ids ?? [])],
      tags: [...(this.config.tags ?? [])],
    };
  }

  projectDetails(): Record<string, unknown> {
    let context: unknown = null;
    try { context = getProjectContext(this.projectId); } catch { context = null; }
    return {
      project: this.projectResource(),
      context,
      stores: {
        data_root: this.dataRoot,
        memory: this.memory.listProjects().includes(this.projectId),
        pipeline: this.pipeline !== undefined,
      },
      configuration: {
        suite_ids: this.config.suite_ids ?? [],
        integrations: (this.config.integrations ?? []).map((i) => i.adapter_id),
        authorized_approvers: this.config.authorized_approvers ?? [],
      },
    };
  }

  projectStatus(): Record<string, unknown> {
    const missions = this.listMissions({ limit: 500, offset: 0 }).items;
    const executions = this.listExecutions({ limit: 500, offset: 0 }).items;
    return {
      project_id: this.projectId,
      status: 'ACTIVE',
      missions: {
        total: missions.length,
        active: missions.filter((m) => !['COMPLETED', 'FAILED', 'CANCELLED'].includes(m.status)).length,
        requires_approval: missions.filter((m) => m.status === 'REQUIRES_APPROVAL').length,
      },
      executions: {
        total: executions.length,
        by_status: executions.reduce<Record<string, number>>((acc, e) => {
          acc[e.result_status ?? e.status] = (acc[e.result_status ?? e.status] ?? 0) + 1;
          return acc;
        }, {}),
      },
      automations: this.listAutomations({ limit: 500, offset: 0 }).items.length,
      pipeline_configured: this.pipeline !== undefined,
      generated_at: new Date().toISOString(),
    };
  }

  private suiteIdForManifest(manifestPath?: string): string | undefined {
    const candidate = manifestPath ?? this.config.suite_ids?.[0];
    if (!candidate) return undefined;
    if (!candidate.includes('/') && !candidate.includes('\\') && !candidate.endsWith('.json')) return candidate;
    const absolute = isAbsolute(candidate) ? candidate : resolve(this.options.repoRoot, candidate);
    if (!existsSync(absolute)) return undefined;
    try {
      const parsed = JSON.parse(readFileSync(absolute, 'utf8')) as { suite_id?: unknown };
      return typeof parsed.suite_id === 'string' ? parsed.suite_id : undefined;
    } catch {
      return undefined;
    }
  }

  async projectHealth(): Promise<unknown> {
    const checks = await this.observability.health.run(this.projectId);
    return {
      project_id: this.projectId,
      checks,
      overall: checks.some((c) => c.status === 'UNAVAILABLE')
        ? 'UNAVAILABLE'
        : checks.some((c) => c.status === 'DEGRADED')
          ? 'DEGRADED'
          : 'HEALTHY',
      source: 'M-29 HealthMonitor',
    };
  }

  // -------------------------------------------------------------------------
  // M-32 ampliacion: agentes, skills, MCP, memoria, conocimiento, EVALS,
  // presupuestos y configuracion (solo lectura; sin mutaciones inventadas).
  // -------------------------------------------------------------------------

  private agentAvailability(agentId: string, missions: Mission[]): Record<string, unknown> {
    const activeStatuses = new Set(['PENDING', 'PLANNING', 'READY', 'RUNNING', 'REVIEWING', 'REQUIRES_APPROVAL', 'BLOCKED']);
    const activeMissions = missions.filter((mission) =>
      activeStatuses.has(mission.status)
      && mission.plan.tasks.some((task) =>
        task.assigned_agent?.agent_id === agentId
        && ['READY', 'RUNNING', 'REQUIRES_APPROVAL'].includes(task.status)),
    );
    return activeMissions.length > 0
      ? { state: 'BUSY', active_missions: activeMissions.map((m) => m.mission_id), reason: 'Tiene tareas activas en misiones M-26' }
      : { state: 'AVAILABLE', active_missions: [], reason: 'Registrado en el catalogo; no hay probe de salud runtime' };
  }

  listAgents(): Array<Record<string, unknown>> {
    const missions = this.allMissions();
    const catalog = this.missions.registry.list();
    return catalog.map((agent) => ({
      ...agent,
      availability: this.agentAvailability(agent.agent_id, missions),
      missions_count: missions.filter((m) => m.assigned_agents.some((a) => a.agent_id === agent.agent_id)).length,
      active_tasks: missions.flatMap((m) => m.plan.tasks)
        .filter((t) => t.assigned_agent?.agent_id === agent.agent_id && !['COMPLETED', 'CANCELLED', 'SKIPPED'].includes(t.status)).length,
      delegated_by: catalog.filter((a) => a.delegates_to.includes(agent.agent_id)).map((a) => a.agent_id),
    }));
  }

  getAgent(agentId: string): Record<string, unknown> {
    const agent = this.missions.registry.list().find((a) => a.agent_id === agentId);
    if (!agent) throw new ApiError('NOT_FOUND', `Agente no encontrado en el catalogo: ${agentId}`, 404);
    const missions = this.allMissions();
    const assignedMissions = missions.filter((m) => m.assigned_agents.some((a) => a.agent_id === agentId));
    const tasks = assignedMissions.flatMap((mission) =>
      mission.plan.tasks
        .filter((task) => task.assigned_agent?.agent_id === agentId)
        .map((task) => ({
          mission_id: mission.mission_id,
          mission_status: mission.status,
          task_id: task.task_id,
          objective: task.objective,
          work_type: task.work_type,
          status: task.status,
          attempts: task.attempts,
          max_attempts: task.max_attempts,
          result: mission.results[task.task_id] ?? null,
        })),
    );
    const history = this.memory.recall(this.projectId, { tags: [`agent:${agentId}`], limit: 200 })
      .map((record) => ({
        record_id: record.id,
        created_at: record.created_at,
        type: record.type,
        source: record.source,
        content: redactForApi(record.content),
        evidence_ids: record.evidence_ids,
      }));
    const errors = [
      ...history.filter((h) => (h.content as Record<string, unknown>).success === false),
      ...tasks.filter((t) => t.status === 'FAILED' || t.status === 'BLOCKED').map((t) => ({
        mission_id: t.mission_id,
        task_id: t.task_id,
        status: t.status,
      })),
    ];
    return {
      agent_id: agent.agent_id,
      description: agent.description,
      mode: agent.mode,
      model: agent.model,
      specialties: agent.work_types,
      skills: agent.skills,
      skills_source: 'M-26 inferSkills (catalogo por rol; no es una asignacion runtime)',
      tools: agent.allowed_tools,
      permissions: agent.permissions,
      can_delegate: agent.can_delegate,
      delegates_to: agent.delegates_to,
      delegated_by: this.missions.registry.list().filter((a) => a.delegates_to.includes(agentId)).map((a) => a.agent_id),
      source: agent.source,
      availability: this.agentAvailability(agentId, missions),
      missions: assignedMissions.map((m) => ({
        mission_id: m.mission_id, objective: m.objective, status: m.status, priority: m.priority, updated_at: m.updated_at,
      })),
      tasks,
      history,
      results: tasks.filter((t) => t.result !== null),
      errors,
      operations: {
        configure: { available: false, reason: 'No existe un servicio M-31/M-26 que mute archivos de agentes; se requieren M-34 y aprobacion humana.' },
        activate: { available: false, reason: 'El catalogo OpenCode es estatico; no hay registro runtime mutable.' },
        deactivate: { available: false, reason: 'El catalogo OpenCode es estatico; no hay registro runtime mutable.' },
      },
    };
  }

  listSkills(): Array<Record<string, unknown>> {
    const skillsDir = join(this.options.repoRoot, '.opencode', 'skills');
    if (!existsSync(skillsDir)) return [];
    const agents = this.missions.registry.list();
    const mcpIds = this.mcpServers().map((m) => String(m.server_id));
    const adapters = ['jira-xray', 'figma', 'database', 'cloudwatch', 'gitlab'];
    const result: Array<Record<string, unknown>> = [];
    for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = join(skillsDir, entry.name, 'SKILL.md');
      if (!existsSync(file)) continue;
      const content = readFileSync(file, 'utf8');
      const parsed = frontMatter(content);
      const haystack = `${content}`.toLowerCase();
      result.push({
        skill_id: entry.name,
        name: parsed.fields.name ?? entry.name,
        description: parsed.fields.description ?? '',
        compatibility: parsed.fields.compatibility ?? null,
        path: relative(this.options.repoRoot, file).split('\\').join('/'),
        status: 'AVAILABLE',
        agents_using: agents.filter((a) => a.skills.includes(entry.name)).map((a) => a.agent_id),
        agents_using_source: 'M-26 inferSkills (inferencia por rol)',
        related_adapters: adapters.filter((adapter) => haystack.includes(adapter)),
        related_mcp_servers: mcpIds.filter((id) => haystack.includes(id.toLowerCase())),
        dependencies: [],
        dependencies_note: 'SKILL.md no declara dependencias estructuradas; no se inventan.',
        operations: {
          configure: { available: false, reason: 'Las skills son archivos de instrucciones; no hay API de escritura autorizada.' },
          enable: { available: false, reason: 'Estado determinado por OpenCode, no por M-31.' },
          disable: { available: false, reason: 'Estado determinado por OpenCode, no por M-31.' },
        },
      });
    }
    return result.sort((a, b) => String(a.skill_id).localeCompare(String(b.skill_id)));
  }

  private mcpServers(): Array<Record<string, unknown>> {
    const configPath = join(this.options.repoRoot, 'opencode.json');
    if (!existsSync(configPath)) return [];
    try {
      const parsed = JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>;
      const servers = ((parsed.mcp as Record<string, unknown> | undefined)?.servers ?? {}) as Record<string, unknown>;
      return Object.entries(servers).map(([serverId, raw]) => {
        const config = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
        const disabled = config.disabled === true;
        return {
          server_id: serverId,
          name: serverId,
          type: typeof config.type === 'string' ? config.type : (config.url ? 'remote' : 'local'),
          url: sanitizeUrl(config.url),
          disabled,
          status: disabled ? 'DISABLED' : 'CONFIGURED_NOT_VERIFIED',
          tools_available: [],
          capabilities_verified: [],
          connection_verified: false,
          errors: [],
          credential_env_vars: config.environment && typeof config.environment === 'object'
            ? Object.keys(config.environment as Record<string, unknown>)
            : [],
          note: disabled
            ? 'Servidor declarado pero deshabilitado en opencode.json; no se conecta.'
            : 'Servidor declarado; sin prueba de conexion ni listado de tools en este backend.',
        };
      });
    } catch {
      return [];
    }
  }

  listMcp(): Record<string, unknown> {
    return {
      servers: this.mcpServers(),
      runtime_note: 'MCPBase es una clase base abstracta; este repositorio no tiene servidores MCP concretos conectados por M-31.',
      operations: {
        configure: { available: false, reason: 'No hay API de escritura de opencode.json; MCP permanece deshabilitado por defecto.' },
        connect: { available: false, reason: 'No hay probe/proveedor MCP verificado en este backend.' },
      },
    };
  }

  memoryRecords(query: { type?: string; tags?: string[]; since?: string; q?: string; limit?: number; offset?: number }): Record<string, unknown> {
    const all = this.memory.recall(this.projectId, {
      ...(query.type ? { type: query.type as never } : {}),
      ...(query.tags ? { tags: query.tags } : {}),
      ...(query.since ? { since: query.since } : {}),
      limit: 5000,
    });
    const filtered = query.q
      ? all.filter((record) => JSON.stringify(record).toLowerCase().includes(query.q!.toLowerCase()))
      : all;
    const page = paginate(filtered, query.limit, query.offset);
    const summary = all.reduce<Record<string, number>>((acc, record) => {
      acc[record.type] = (acc[record.type] ?? 0) + 1;
      return acc;
    }, {});
    return {
      items: page.items.map((record) => redactForApi(record)),
      pagination: page.pagination,
      summary: { total: all.length, by_type: summary, filtered: filtered.length },
      project_id: this.projectId,
      source: 'M-12 PersistentMemoryStore',
      operations: {
        delete: { available: false, reason: 'La API no expone borrado de memoria; requiere politica de retencion y aprobacion.' },
        export: { available: true, reason: 'Consulta paginada por esta API.' },
      },
    };
  }

  knowledge(category?: string): Record<string, unknown> {
    const categories = category ? [category as never] : undefined;
    const result = this.missions.knowledge.recall(this.projectId, categories);
    return {
      ...result,
      confirmed: this.missions.knowledge.getConfirmed(this.projectId),
      pending_validation: this.missions.knowledge.getPendingValidation(this.projectId),
      conflicts: this.missions.knowledge.detectConflicts(this.projectId),
      source: 'M-18/M-19 ProjectKnowledgeBase',
      operations: {
        learn: { available: false, reason: 'La API no expone aprendizaje directo; lo producen los motores con evidencia.' },
        delete: { available: false, reason: 'Sin endpoint de borrado autorizado.' },
      },
    };
  }

  evals(): Record<string, unknown> {
    const system = this.missions.evals;
    return {
      reports: system.getReports(),
      agents: [...system.getAllAgentMetrics().entries()].map(([agent_id, metrics]) => ({ ...metrics, agent_id })),
      risk_zones: system.identifyRiskZones(),
      prioritization: system.generateTestPrioritization(),
      source: 'M-18/M-19 AgentEvaluationSystem via M-26',
      launch: {
        available: false,
        reason: 'No existe un endpoint/servicio de escenarios EVALS con dataset autorizado; solo se expone lo ya evaluado.',
      },
      notes: [
        'Metricas no instrumentadas no se muestran.',
        'Un score bajo no confirma APP_BUG; requiere evidencia y revision.',
      ],
    };
  }

  budgets(): Record<string, unknown> {
    const missions = this.allMissions();
    const pipelinePolicies = this.pipeline && this.pipelineProjectId
      ? (this.pipeline.getProject(this.pipelineProjectId)?.policies ?? [])
      : [];
    return {
      missions: missions.map((mission) => ({
        mission_id: mission.mission_id,
        project_id: mission.project_id,
        status: mission.status,
        budget: mission.budget,
        resource_units_used: mission.resource_units_used,
        tasks: mission.plan.tasks.length,
        retries: mission.plan.tasks.reduce((sum, task) => sum + Math.max(0, task.attempts - 1), 0),
        replanifications: mission.decisions.filter((d) => d.kind === 'REPLAN').map((d) => ({
          decision_id: d.decision_id, reason: d.reason, created_at: d.created_at, context: d.context,
        })),
        restrictions: mission.decisions.filter((d) => d.kind === 'BLOCK' || d.kind === 'SUPERVISE').map((d) => ({
          decision_id: d.decision_id, kind: d.kind, reason: d.reason, created_at: d.created_at,
        })),
        alerts: mission.status === 'BLOCKED' || mission.status === 'FAILED'
          ? [{ severity: 'HIGH', message: `Mision ${mission.status}` }]
          : [],
      })),
      pipeline_policies: pipelinePolicies.map((policy) => ({
        policy_id: policy.policy_id,
        timeouts: policy.timeouts,
        retry: policy.retry,
        quality_gate: policy.quality_gate,
      })),
      measurement_notes: [
        'resource_units_used lo mide el runtime M-26; max_resource_units=0 significa no limitado.',
        'No se miden costos monetarios ni consumo de CPU/RAM por tarea.',
        'Los timeouts de pipeline provienen de la politica M-30.',
      ],
      source: 'M-26 misiones + politicas M-30',
    };
  }

  flakiness(testCaseId?: string): Array<Record<string, unknown>> {
    const events = this.observability.events.listAll(this.projectId);
    const ids = testCaseId
      ? [testCaseId]
      : [...new Set(events.flatMap((event) => {
        const value = event.metadata?.test_case_id;
        return typeof value === 'string' ? [value] : [];
      }))].slice(0, 100);
    return ids.map((id) => ({
      ...this.observability.flakiness(this.projectId, id),
      test_case_id: id,
    }));
  }

  configuration(): Record<string, unknown> {
    const agents = this.missions.registry.list();
    const skills = this.listSkills();
    const mcp = this.listMcp();
    const pipelineProject = this.pipeline && this.pipelineProjectId
      ? this.pipeline.getProject(this.pipelineProjectId)
      : undefined;
    return {
      project: this.projectResource(),
      api: {
        version: 'v1',
        authentication: 'API key Bearer local (SHA-256 hash en configuracion)',
        sso: false,
        identity_note: 'No es SSO empresarial; RBAC persistente corresponde a M-34.',
      },
      pipeline: {
        configured: this.pipeline !== undefined,
        project_id: this.pipelineProjectId ?? null,
        providers: this.pipelineProviders(),
        policies: pipelineProject?.policies ?? [],
      },
      integrations: this.listIntegrations(),
      agents: {
        count: agents.length,
        source: '.opencode/agents (catalogo M-26)',
        writable: false,
      },
      skills: {
        count: skills.length,
        source: '.opencode/skills (SKILL.md)',
        writable: false,
      },
      mcp,
      writes: {
        project_config: { available: false, reason: 'Configuracion del servidor M-31 es estatica en esta entrega.' },
        agent_config: { available: false, reason: 'Requiere M-34 y aprobacion humana.' },
        skills: { available: false, reason: 'Sin API de escritura de skills.' },
        mcp: { available: false, reason: 'MCP deshabilitado por defecto; sin API de escritura.' },
        integrations: { available: false, reason: 'M-25 solo expone estado; credenciales fuera del repo.' },
        approvals: { available: true, reason: 'Resolver aprobaciones existentes con permiso approval:resolve.' },
      },
    };
  }

  /** M-35: coordinador de calidad continua sobre M-29 AlertEngine. */
  quality(): ContinuousQualityService {
    if (this.qualityInstance) return this.qualityInstance;
    this.qualityInstance = new ContinuousQualityService({
      projectId: this.projectId,
      observability: this.observability,
      pipeline: this.pipeline,
      pipelineProjectId: this.pipelineProjectId,
      missions: () => this.allMissions(),
      agents: () => this.listAgents(),
      integrations: () => this.listIntegrations() as unknown as Array<Record<string, unknown>>,
      m23Metrics: () => {
        const entries = this.loadHistoryEntries();
        const history = new ProjectExecutionHistory();
        for (const entry of entries) history.recordExecution(entry);
        return new MetricsEngine(history).computeMetrics(this.projectId) as unknown as Record<string, unknown>;
      },
      traceCounts: () => this.trace.listNodes(this.projectId).reduce<Record<string, number>>((acc, node) => {
        acc[node.type] = (acc[node.type] ?? 0) + 1;
        return acc;
      }, {}),
      createMission: (input) => this.createMission({
        objective: input.objective,
        context: input.context,
        priority: input.priority,
      }) as unknown as Record<string, unknown>,
    });
    return this.qualityInstance;
  }

  /** M-38A: integraciones Enterprise sobre M-25/M-30/M-29. */
  enterpriseIntegrations(): EnterpriseIntegrationService {
    if (this.enterpriseInstance) return this.enterpriseInstance;
    this.enterpriseInstance = new EnterpriseIntegrationService({
      rootDir: join(this.dataRoot, 'enterprise-integrations'),
      projectId: this.projectId,
      repoRoot: this.options.repoRoot,
      integrations: this.integrations,
      onEvent: (event) => this.observability.emit({
        project_id: event.project_id,
        event_type: event.event_type,
        source: 'm38-enterprise-integrations',
        severity: event.severity,
        status: event.status,
        metadata: event.metadata,
      }),
    });
    return this.enterpriseInstance;
  }

  /** M-41: ejecucion real de agentes via OpenCode CLI, persistida por proyecto. */
  agentRuntime(): AgentRuntimeService {
    if (this.agentRuntimeInstance) return this.agentRuntimeInstance;
    this.agentRuntimeInstance = new AgentRuntimeService({
      rootDir: join(this.dataRoot, 'agent-runtime'),
      projectId: this.projectId,
      repoRoot: this.options.repoRoot,
      agents: this.missions.registry,
      ...(process.env.OPENCODE_BIN ? { opencodeBin: process.env.OPENCODE_BIN } : {}),
      sandboxPolicy: resolveSandboxPolicy(),
      onEvent: (event) => this.observability.emit({
        project_id: event.project_id,
        event_type: event.event_type,
        source: 'm41-agent-runtime',
        severity: event.severity,
        status: event.status,
        metadata: event.metadata,
      }),
    });
    return this.agentRuntimeInstance;
  }

  /** M-42.1: aplicaciones objetivo y entornos por proyecto. */
  visualCatalog(): VisualCatalogService {
    if (this.visualCatalogInstance) return this.visualCatalogInstance;
    this.visualCatalogInstance = new VisualCatalogService({
      rootDir: join(this.dataRoot, 'visual-catalog'),
      projectId: this.projectId,
      now: this.options.now,
    });
    return this.visualCatalogInstance;
  }

  /** M-42.3: suites y casos visuales persistidos en el data root del proyecto. */
  testManagement(): TestManagementService {
    if (this.testManagementInstance) return this.testManagementInstance;
    this.testManagementInstance = new TestManagementService({
      rootDir: join(this.dataRoot, 'test-management'),
      projectId: this.projectId,
      now: this.options.now,
      repoRoot: this.options.repoRoot,
      catalog: this.visualCatalog(),
    });
    return this.testManagementInstance;
  }

  /** M-42.3: suites enriquecidas con conteos y ultima ejecucion real (M-30), si existe. */
  listTestSuites(): Record<string, unknown> {
    const service = this.testManagement();
    const { suites, cases } = service.list();
    const executions = this.pipeline && this.pipelineProjectId
      ? this.listExecutions({ limit: 500, offset: 0 }).items
      : [];
    const enriched = suites.map((suite) => {
      const own = cases.filter((c) => c.suite_id === suite.suite_id);
      const last = executions.find((e) => e.suite_id === suite.suite_id);
      return {
        ...suite,
        case_count: own.length,
        active_case_count: own.filter((c) => c.status === 'ACTIVE').length,
        executable_case_count: own.filter((c) => service.isExecutable(c)).length,
        last_execution_id: last?.execution_id ?? null,
        last_execution_status: last?.result_status ?? last?.status ?? null,
        last_execution_at: last?.started_at ?? null,
      };
    });
    return { project_id: this.projectId, suites: enriched, cases };
  }

  /** M-42.3: historial real de ejecuciones de una suite (M-30/M-27). */
  listSuiteExecutions(suiteId: string): ExecutionResource[] {
    this.testManagement().getSuite(suiteId);
    return this.listExecutions({ limit: 500, offset: 0 }).items.filter((e) => e.suite_id === suiteId);
  }


  // -------------------------------------------------------------------------
  // M-44: requisitos M-10, cobertura, recomendaciones, consistencia, generacion
  // -------------------------------------------------------------------------

  private projectContextOr404(): ReturnType<typeof getProjectContext> {
    try {
      return getProjectContext(this.projectId);
    } catch {
      throw new ApiError('NOT_FOUND', `Contexto M-10 no encontrado para el proyecto: ${this.projectId}`, 404);
    }
  }

  createRequirement(input: { story_id?: string; title: string; description?: string; acceptance_criteria?: string[]; status?: string }, actor: string): Record<string, unknown> {
    void actor;
    const context = this.projectContextOr404();
    const stories = [...context.user_stories];
    const storyId = input.story_id?.trim() || `US-M44-${randomUUID().slice(0, 10).toUpperCase()}`;
    if (stories.some((s) => s.story_id === storyId)) {
      throw new ApiError('CONFLICT', `Ya existe una historia con id ${storyId}`, 409);
    }
    const story = {
      story_id: storyId,
      title: input.title.trim(),
      description: input.description ?? '',
      acceptance_criteria: (input.acceptance_criteria ?? []).map((c) => String(c).trim()).filter(Boolean),
      status: input.status?.trim() || 'PENDING',
      linked_test_cases: [] as string[],
    };
    stories.push(story);
    updateProjectContext(this.projectId, { user_stories: stories });
    return story as unknown as Record<string, unknown>;
  }

  linkCaseToRequirement(storyId: string, testCaseId: string, link: boolean): Record<string, unknown> {
    this.testManagement().getCase(testCaseId);
    const context = this.projectContextOr404();
    const stories = context.user_stories.map((s) => ({ ...s, linked_test_cases: [...s.linked_test_cases] }));
    const story = stories.find((s) => s.story_id === storyId);
    if (!story) throw new ApiError('NOT_FOUND', `Historia no encontrada: ${storyId}`, 404);
    story.linked_test_cases = link
      ? [...new Set([...story.linked_test_cases, testCaseId])]
      : story.linked_test_cases.filter((id) => id !== testCaseId);
    updateProjectContext(this.projectId, { user_stories: stories });
    return story as unknown as Record<string, unknown>;
  }

  requirementsCoverage(): Record<string, unknown> {
    let stories: ReturnType<typeof getProjectContext>['user_stories'] = [];
    try { stories = getProjectContext(this.projectId).user_stories; } catch { stories = []; }
    const cases = this.testManagement().list().cases;
    const caseIds = new Set(cases.map((c) => c.test_case_id));
    const executed = new Set(this.listExecutions({ limit: 500, offset: 0 }).items.flatMap((e) => e.tests.map((t) => t.test_case_id)));
    const rows = stories.map((story) => {
      const linkedExisting = story.linked_test_cases.filter((id) => caseIds.has(id));
      const missingLinked = story.linked_test_cases.filter((id) => !caseIds.has(id));
      const executedLinked = linkedExisting.filter((id) => executed.has(id));
      const gaps = linkedExisting.length === 0 && story.acceptance_criteria.length > 0
        ? ['sin_casos_vinculados']
        : [];
      return {
        story_id: story.story_id,
        title: story.title,
        description: story.description,
        status: story.status,
        acceptance_criteria: story.acceptance_criteria,
        linked_test_cases: story.linked_test_cases,
        linked_existing: linkedExisting,
        missing_linked: missingLinked,
        executed_linked: executedLinked,
        coverage_gaps: gaps,
      };
    });
    return {
      project_id: this.projectId,
      stories: rows,
      totals: {
        stories: rows.length,
        with_coverage: rows.filter((r) => r.coverage_gaps.length === 0).length,
        with_gaps: rows.filter((r) => r.coverage_gaps.length > 0).length,
        acceptance_criteria: rows.reduce((sum, r) => sum + r.acceptance_criteria.length, 0),
      },
      source: 'contexto M-10 (historias/criterios) + casos M-42.3 + ejecuciones M-30',
    };
  }

  /**
   * M-44 (Fase B): recomendacion determinista de especialistas desde el registro
   * real de agentes (.opencode/agents). Solo se sugieren capacidades declaradas;
   * qa-lead se incluye como coordinador cuando el objetivo implica delegacion.
   */
  agentRecommendations(objective: string): Record<string, unknown> {
    const normalize = (value: string): string => value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const text = normalize(objective);
    const workTypeTerms: Record<string, string[]> = {
      COORDINATION: ['coordina', 'coordinar', 'plan', 'organiza', 'resumen', 'objetivo', 'priorida'],
      RISK: ['riesgo', 'impacto', 'criticidad', 'prioriza'],
      DESIGN: ['disena', 'disenar', 'casos', 'estrategia', 'escenarios', 'cobertura'],
      TEST_DATA: ['datos de prueba', 'test data', 'fixtures', 'credenciales de prueba'],
      EXECUTION: ['ejecuta', 'ejecutar', 'corre', 'runner', 'automatiza'],
      DIAGNOSIS: ['diagnostica', 'diagnostico', 'falla', 'fallo', 'clasifica', 'causa raiz'],
      REVIEW: ['revisa', 'revision', 'audita', 'verifica de forma independiente', 'contrasta'],
      EXPLORATION: ['explora', 'exploracion', 'exploratorio'],
      INTEGRATION: ['integra', 'integracion', 'api', 'contrato', 'endpoint'],
      CONTRACT_VALIDATION: ['contrato', 'openapi', 'schema', 'validacion de contrato'],
    };
    const scored = this.missions.registry.list().map((agent) => {
      const matchedWorkTypes = agent.work_types.filter((wt) => (workTypeTerms[wt] ?? []).some((term) => text.includes(term)));
      const matchedSkills = agent.skills.filter((skill) => {
        const parts = normalize(skill).split(/[^a-z0-9]+/).filter((p) => p.length > 3);
        return parts.some((part) => text.includes(part));
      });
      const idMentioned = text.includes(normalize(agent.agent_id));
      const score = matchedWorkTypes.length * 3 + matchedSkills.length * 2 + (idMentioned ? 2 : 0);
      const reasons: string[] = [];
      if (matchedWorkTypes.length) reasons.push(`capacidades declaradas: ${matchedWorkTypes.join(', ')}`);
      if (matchedSkills.length) reasons.push(`skills declaradas: ${matchedSkills.join(', ')}`);
      if (idMentioned) reasons.push('mencionado en el objetivo');
      return { agent_id: agent.agent_id, score, matched_work_types: matchedWorkTypes, matched_skills: matchedSkills, reasons };
    }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score).slice(0, 8);
    const mentionsCoordination = ['coordina', 'equipo', 'varios agentes', 'especialistas', 'delega'].some((t) => text.includes(t));
    const areas = new Set(scored.flatMap((r) => r.matched_work_types));
    const coordinator = mentionsCoordination || areas.size >= 2 ? 'qa-lead' : null;
    const recommendations = [...scored];
    if (coordinator && !recommendations.some((r) => r.agent_id === 'qa-lead')) {
      recommendations.unshift({
        agent_id: 'qa-lead', score: 0, matched_work_types: ['COORDINATION'], matched_skills: [],
        reasons: ['coordinador principal (derivacion M-44)'],
      });
    }
    return {
      project_id: this.projectId,
      objective,
      coordinator: coordinator ?? 'qa-lead (siempre disponible como coordinador; no requerido por el objetivo)',
      recommendations,
      source: 'registro real de agentes .opencode/agents (capacidades declaradas); sin autoasignacion de capacidades no declaradas',
      generated_at: new Date().toISOString(),
    };
  }

  /**
   * M-44 (Fase B): consistencia de una mision por reglas explicitas sobre
   * resultados persistidos (nunca resuelve contradicciones por si solo).
   */
  missionConsistency(missionId: string): Record<string, unknown> {
    const mission = this.getMission(missionId);
    const runtimeTasks = this.agentRuntime().list().filter((t) => t.parent_mission_id === missionId);
    const evidenceDir = join(this.dataRoot, 'missions', missionId, 'runtime-evidence');
    let evidenceFiles = 0;
    const countFiles = (dir: string): void => {
      if (!existsSync(dir)) return;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) countFiles(join(dir, entry.name));
        else if (entry.isFile()) evidenceFiles += 1;
      }
    };
    countFiles(evidenceDir);
    const flags: Array<Record<string, unknown>> = [];
    const blockedOf = (output: string): boolean | null => {
      const match = output.match(/\{\s*"blocked"\s*:\s*(true|false)/i);
      return match ? match[1].toLowerCase() === 'true' : null;
    };
    const blockedTrue = runtimeTasks.filter((t) => blockedOf(t.output_text) === true);
    const blockedFalse = runtimeTasks.filter((t) => blockedOf(t.output_text) === false);
    for (const task of runtimeTasks) {
      if (task.state === 'COMPLETED' && task.output_text.trim().length < 20) {
        flags.push({
          rule: 'NO_EVIDENCE', severity: 'HIGH', task_id: task.task_id, agent_id: task.agent_id,
          detail: 'Tarea COMPLETED sin salida suficiente para sustentar una conclusion.',
        });
      }
    }
    if (blockedTrue.length > 0 && blockedFalse.length > 0) {
      flags.push({
        rule: 'CONTRADICTORY_BLOCK', severity: 'HIGH',
        task_ids: [...blockedTrue, ...blockedFalse].map((t) => t.task_id),
        agent_ids: [...new Set([...blockedTrue, ...blockedFalse].map((t) => t.agent_id))],
        detail: 'Hay tareas runtime con blocked=true y otras con blocked=false en la misma mision: qa-lead debe resolver la contradiccion antes de aceptar conclusiones.',
      });
    }
    const terminal = ['COMPLETED', 'FAILED', 'CANCELLED'].includes(mission.status);
    if (terminal && runtimeTasks.length > 0 && evidenceFiles === 0) {
      flags.push({
        rule: 'MISSING_EVIDENCE_FILES', severity: 'MEDIUM',
        detail: 'La mision uso runtime de agentes pero no hay archivos en runtime-evidence.',
      });
    }
    if (runtimeTasks.length > 0 && runtimeTasks.length < mission.plan.tasks.length) {
      flags.push({
        rule: 'PLAN_RUNTIME_MISMATCH', severity: 'MEDIUM',
        detail: `El plan tiene ${mission.plan.tasks.length} tarea(s) y solo ${runtimeTasks.length} tarea(s) runtime asociada(s).`,
      });
    }
    return {
      project_id: this.projectId,
      mission_id: missionId,
      mission_status: mission.status,
      plan_tasks: mission.plan.tasks.length,
      runtime_tasks: runtimeTasks.length,
      evidence_files: evidenceFiles,
      flags,
      recommendation: flags.length > 0
        ? 'Revisar con qa-lead/qa-reviewer antes de aceptar conclusiones; no se resuelve automaticamente.'
        : 'Sin contradicciones ni faltas de evidencia detectadas por las reglas M-44.',
      source: 'M-26 mision + AgentRuntime (salidas persistidas) + runtime-evidence',
    };
  }

  /** M-44 (Fase F): crea un defecto en triage verificando que la ejecucion existe en M-30. */
  createDefect(input: { execution_id: string; test_case_id?: string; title: string; description?: string; severity?: string }, actor: string): Record<string, unknown> {
    this.getExecution(input.execution_id);
    return this.testManagement().createDefect(input, actor) as unknown as Record<string, unknown>;
  }

  /** M-44: comentario; si apunta a una ejecucion, esta se verifica en M-30. */
  addComment(input: { target_type: string; target_id: string; body: string }, actor: string): Record<string, unknown> {
    if (input.target_type.toUpperCase() === 'EXECUTION') this.getExecution(input.target_id);
    return this.testManagement().addComment(input, actor) as unknown as Record<string, unknown>;
  }

  /**
   * M-44 (Fase C): genera casos borrador (INACTIVE) desde un contrato OpenAPI.
   * No los incorpora como ejecutables: quedan para revision/activacion humana.
   */
  generateCasesFromOpenApi(suiteId: string, openapi: unknown, actor: string): Record<string, unknown> {
    const service = this.testManagement();
    service.getSuite(suiteId);
    if (!openapi || typeof openapi !== 'object' || Array.isArray(openapi)) {
      throw new ApiError('VALIDATION_ERROR', 'openapi debe ser un objeto JSON', 400);
    }
    const paths = (openapi as { paths?: unknown }).paths;
    if (!paths || typeof paths !== 'object' || Array.isArray(paths)) {
      throw new ApiError('VALIDATION_ERROR', 'openapi.paths es obligatorio', 400);
    }
    const methodOrder = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
    const created: Array<Record<string, unknown>> = [];
    let truncated = false;
    for (const path of Object.keys(paths as Record<string, unknown>).sort()) {
      const item = (paths as Record<string, unknown>)[path] as Record<string, unknown>;
      for (const method of methodOrder) {
        const operation = item?.[method] as Record<string, unknown> | undefined;
        if (!operation || typeof operation !== 'object') continue;
        if (created.length >= 50) { truncated = true; break; }
        const responses = (operation.responses && typeof operation.responses === 'object')
          ? Object.keys(operation.responses as Record<string, unknown>).sort()
          : [];
        const successStatus = responses.find((s) => /^2\d\d$/.test(s)) ?? responses[0] ?? '2xx';
        const summary = typeof operation.summary === 'string' && operation.summary.trim()
          ? operation.summary.trim()
          : typeof operation.description === 'string' && operation.description.trim()
            ? operation.description.trim().slice(0, 120)
            : `${method.toUpperCase()} ${path}`;
        const testCase = service.upsertCase({
          suite_id: suiteId,
          name: `${method.toUpperCase()} ${path}`.slice(0, 200),
          description: summary,
          objective: summary,
          preconditions: 'API objetivo disponible en el entorno seleccionado',
          steps: [`Request ${method.toUpperCase()} ${path}`, `Assert status ${successStatus}`],
          expected_result: `Respuesta ${successStatus} para ${method.toUpperCase()} ${path}`,
          priority: 'MEDIUM',
          type: 'API',
          tags: ['openapi', 'm44'],
          status: 'INACTIVE',
        }, actor);
        created.push({ test_case_id: testCase.test_case_id, name: testCase.name, method: method.toUpperCase(), path, status: testCase.status });
      }
      if (truncated) break;
    }
    return { suite_id: suiteId, created, total_operations: created.length, truncated };
  }

  /**
   * M-44 (Fase C): genera automatizaciones M-28 desde historias/criterios de
   * aceptacion M-10 (descubrir -> disenar -> aprobar -> generar, sin ejecutar).
   */
  generateFromStories(storyId: string | undefined, actor: string): Record<string, unknown> {
    void actor;
    const context = this.projectContextOr404();
    const stories = storyId ? context.user_stories.filter((s) => s.story_id === storyId) : context.user_stories;
    if (storyId && stories.length === 0) throw new ApiError('NOT_FOUND', `Historia no encontrada: ${storyId}`, 404);
    const generated: Array<Record<string, unknown>> = [];
    const skipped: Array<Record<string, unknown>> = [];
    for (const story of stories) {
      story.acceptance_criteria.forEach((criterion, index) => {
        const opportunities = this.automations.discover([{
          title: `${story.story_id} AC${index + 1}: ${criterion}`.slice(0, 200),
          description: story.description || story.title,
          expected_behavior: criterion,
          source_kind: 'ACCEPTANCE_CRITERION',
          story_id: story.story_id,
          acceptance_criterion_id: `${story.story_id}-AC-${index + 1}`,
          platform: 'web',
          tags: ['m44', 'from-stories'],
        }]);
        const opportunity = opportunities[0];
        if (!opportunity || !opportunity.automatable) {
          skipped.push({
            story_id: story.story_id,
            acceptance_criterion: criterion,
            blockers: opportunity?.blockers ?? ['sin oportunidad'],
          });
          return;
        }
        const design = this.automations.design({
          opportunity_id: opportunity.opportunity_id,
          objective: criterion.slice(0, 500),
          steps: [
            { step_id: 'S1', order: 1, action: 'navigate', target: '/' },
            { step_id: 'S2', order: 2, action: 'assert_text', target: 'main', value: criterion.slice(0, 200), assertion: 'Criterio de aceptacion visible en la pagina' },
          ],
          expected_results: [criterion],
          verifications: [criterion],
          required_evidence: ['screenshot', 'trace'],
          acceptance_criteria: [criterion],
          cleanup_strategy: ['none'],
          execution_conditions: ['aplicacion objetivo disponible'],
        });
        this.automations.designer.approve(design.design_id, this.projectId);
        const artifact = this.automations.generate(design.design_id, {});
        generated.push({
          story_id: story.story_id,
          acceptance_criterion: criterion,
          opportunity_id: opportunity.opportunity_id,
          design_id: design.design_id,
          automation_id: artifact.automation_id,
          version: artifact.version,
          state: artifact.state,
        });
      });
    }
    return {
      project_id: this.projectId,
      stories: stories.length,
      generated,
      skipped,
      note: 'Propuestas generadas y validadas por contrato; no se incorporan a suites ni se ejecutan automaticamente.',
    };
  }
  /**
   * M-42.3: ejecuta una suite/caso visual reutilizando M-30 -> M-26 -> M-27.
   * Materializa el manifest del runner, asegura proyecto/politica en M-30
   * (registrando uno para proyectos dinamicos sin pipeline estatico) y delega
   * en startExecution existente. Sin pipeline configurado devuelve 503: nunca
   * simula un PASS.
   */
  async startVisualExecution(
    actor: string,
    suiteId: string,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (!this.pipeline) {
      throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'M-30 no esta configurado en este servidor API; la ejecucion visual requiere el pipeline M-30/M-27 real.', 503);
    }
    const service = this.testManagement();
    const suite = service.getSuite(suiteId);
    if (suite.status !== 'ACTIVE') {
      throw new ApiError('CONFLICT', `Suite ${suite.status}: no ejecutable`, 409);
    }
    const catalog = this.visualCatalog();
    const applicationId = typeof body.application_id === 'string' && body.application_id.trim()
      ? body.application_id.trim()
      : suite.application_id;
    if (!applicationId) {
      throw new ApiError('VALIDATION_ERROR', 'application_id es obligatorio para ejecutar (en la suite o en la solicitud)', 400, { details: { field: 'application_id' } });
    }
    if (suite.application_id && suite.application_id !== applicationId) {
      throw new ApiError('VALIDATION_ERROR', 'La aplicacion indicada no coincide con la asociada a la suite', 400, { details: { field: 'application_id' } });
    }
    const application = catalog.getApplication(applicationId);
    if (application.status !== 'ACTIVE') {
      throw new ApiError('CONFLICT', `Aplicacion ${application.status}: no ejecutable`, 409);
    }
    const environmentId = typeof body.environment_id === 'string' && body.environment_id.trim()
      ? body.environment_id.trim()
      : suite.environment_id;
    if (suite.environment_id && environmentId && suite.environment_id !== environmentId) {
      throw new ApiError('VALIDATION_ERROR', 'El entorno indicado no coincide con el asociado a la suite', 400, { details: { field: 'environment_id' } });
    }
    let environment: ReturnType<typeof catalog.getEnvironment> | undefined;
    if (environmentId) {
      environment = catalog.getEnvironment(environmentId);
      if (environment.application_id !== applicationId) {
        throw new ApiError('VALIDATION_ERROR', 'El entorno no pertenece a la aplicacion indicada', 400, { details: { field: 'environment_id' } });
      }
      if (environment.status !== 'ACTIVE') {
        throw new ApiError('CONFLICT', `Entorno ${environment.status}: no ejecutable`, 409);
      }
    }
    const targetUrl = environment?.base_url || application.base_url;
    if (!targetUrl) {
      throw new ApiError('VALIDATION_ERROR', 'Sin URL destino: la aplicacion y el entorno no tienen base_url', 400, { details: { field: 'base_url' } });
    }
    const requested = Array.isArray(body.test_case_ids)
      ? body.test_case_ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).map((id) => id.trim())
      : undefined;
    const cases = service.orderByDependencies(service.selectExecutableCases(suiteId, requested));
    for (const testCase of cases) {
      const absolute = resolve(this.options.repoRoot, testCase.spec);
      if (!pathWithin(absolute, this.options.repoRoot) || !existsSync(absolute)) {
        throw new ApiError('VALIDATION_ERROR', `spec inexistente o fuera del repositorio para ${testCase.test_case_id}: ${testCase.spec}`, 400, { details: { field: 'spec', test_case_id: testCase.test_case_id } });
      }
    }
    const manifest = service.buildManifest(suite, cases, { applicationLabel: application.name, targetUrl });
    const manifestPath = service.writeManifest(suite, manifest);
    const pipelineProjectId = this.config.pipeline_project_id ?? this.projectId;
    const policyId = `POLICY-VISUAL-${suiteId}`;
    const universe = service.listCases(suiteId).filter((c) => c.status !== 'ARCHIVED').map((c) => c.test_case_id);
    const policy: PipelinePolicy = {
      policy_id: policyId,
      name: `Visual ${suite.name}`,
      enabled: true,
      strategy: 'SELECTIVE',
      trigger: { event_types: ['REGRESSION_REQUEST'], requested_actions: ['RUN_FULL'] },
      selection: {
        mode: 'EXPLICIT',
        test_cases: cases.map((c) => c.test_case_id),
        reason: `M-42.3 ejecucion visual suite ${suiteId} (${cases.length} caso(s))`,
      },
      quality_gate: {
        ...DEFAULT_QUALITY_GATE,
        gate_id: `QG-VISUAL-${suiteId}`,
        name: `Quality gate visual ${suite.suite_id}`,
        expected_tests: cases.length,
        min_passed: cases.length,
      },
      timeouts: { pipeline_ms: 900_000, mission_ms: 900_000 },
      retry: { max_attempts: 1, retry_on: ['ERROR', 'BLOCKED', 'INCONCLUSIVE'], delay_ms: 0 },
      publication: { pr_comment: false, commit_status: false, artifact_upload: false, require_approval: true },
      suite_manifest: manifestPath,
      test_cases: universe,
    };
    const existing = this.pipeline.getProject(pipelineProjectId);
    if (!existing) {
      const project: PipelineProjectConfig = {
        project_id: pipelineProjectId,
        name: this.config.name,
        repositories: [this.config.repository ?? 'local/visual'],
        allowed_providers: ['local'],
        allowed_events: ['REGRESSION_REQUEST', 'SMOKE_REQUEST'],
        default_policy_id: policyId,
        policies: [policy],
        suite_manifest: manifestPath,
        all_test_cases: universe,
        authorized_actors: [actor],
        authorized_approvers: this.config.authorized_approvers ?? [],
        compose_root: join(this.dataRoot, 'compose'),
        runner: { timeout_ms: 900_000 },
      };
      this.pipeline.registerProject(project);
    } else {
      const index = existing.policies.findIndex((p) => p.policy_id === policyId);
      if (index >= 0) existing.policies[index] = policy;
      else existing.policies.push(policy);
      existing.authorized_actors = [...new Set([...(existing.authorized_actors ?? []), actor])];
    }
    if (this.config.pipeline_project_id !== pipelineProjectId) {
      this.config.pipeline_project_id = pipelineProjectId;
      this.options.onPipelineLinked?.(this.projectId, pipelineProjectId);
    }
    const execution = await this.startExecution(actor, {
      policy_id: policyId,
      event_type: 'REGRESSION_REQUEST',
      requested_actions: ['RUN_FULL'],
      idempotency_key: typeof body.idempotency_key === 'string' && body.idempotency_key.trim()
        ? body.idempotency_key.trim()
        : `visual-${suiteId}-${randomUUID().slice(0, 12)}`,
    });
    // M-44 (Fase D): aprendizaje de conocimiento desde la ejecucion verificada.
    // Nunca rompe la respuesta: si el aprendizaje falla, la ejecucion ya termino.
    try {
      const knowledge = this.missions.knowledge;
      for (const t of execution.tests) {
        const evidence = ((t.runner_artifacts?.evidence_paths as string[] | undefined) ?? execution.evidence_paths ?? []).slice(0, 5);
        if (t.status === 'PASS') {
          knowledge.learn(this.projectId, {
            category: 'TEST_CASE',
            key: `${t.test_case_id}:pass`,
            value: { status: 'PASS', execution_id: execution.execution_id, suite_id: suiteId },
            status: 'CONFIRMED',
            source: 'm44-visual-execution',
            evidence_ids: evidence,
            related_test_cases: [t.test_case_id],
          });
        } else if (t.status === 'FAIL' || t.status === 'ERROR') {
          knowledge.learn(this.projectId, {
            category: 'DEFECT',
            key: `${t.test_case_id}:failure`,
            value: {
              status: t.status,
              execution_id: execution.execution_id,
              suite_id: suiteId,
              failure_classification: t.failure_classification ?? null,
              note: 'Fallo observado con evidencia; FAIL != APP_BUG confirmado.',
            },
            status: 'CONFIRMED',
            source: 'm44-visual-execution',
            evidence_ids: evidence,
            related_test_cases: [t.test_case_id],
          });
        }
      }
    } catch { /* aprendizaje best-effort */ }

    return {
      ...execution,
      suite_id: suiteId,
      application_id: applicationId,
      ...(environmentId ? { environment_id: environmentId } : {}),
      test_case_ids: cases.map((c) => c.test_case_id),
    };
  }

  // -------------------------------------------------------------------------
  // M31.2 Misiones (M-26)
  // -------------------------------------------------------------------------

  private allMissions(): Mission[] {
    const records = this.memory.recall(this.projectId, { type: 'CONTEXT', tags: ['m26-mission'], limit: 2000 });
    const byId = new Map<string, Mission>();
    // recall devuelve el registro mas nuevo primero: conservar el primero
    // evita que un snapshot viejo sobreescriba el estado actual.
    for (const record of records) {
      const mission = record.content.mission as Mission | undefined;
      if (mission?.mission_id && mission.project_id === this.projectId && !byId.has(mission.mission_id)) {
        byId.set(mission.mission_id, mission);
      }
    }
    return [...byId.values()].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }

  listMissions(query: { status?: string; limit?: number; offset?: number }): { items: MissionResource[]; pagination: ApiPagination } {
    let missions = this.allMissions();
    if (query.status) missions = missions.filter((m) => m.status === query.status);
    const page = paginate(missions, query.limit, query.offset);
    return { items: page.items.map((m) => this.mapMission(m)), pagination: page.pagination };
  }

  getMission(missionId: string): Mission {
    const mission = this.missions.recoverMission(missionId);
    if (!mission || mission.project_id !== this.projectId) {
      throw new ApiError('NOT_FOUND', `Mision no encontrada en ${this.projectId}: ${missionId}`, 404);
    }
    return mission;
  }

  mapMission(mission: Mission): MissionResource {
    return {
      mission_id: mission.mission_id,
      project_id: mission.project_id,
      objective: mission.objective,
      status: mission.status,
      priority: mission.priority,
      progress: missionProgress(mission),
      assigned_agents: mission.assigned_agents.map((a) => a.agent_id),
      tasks: mission.plan.tasks.map(missionTask),
      approvals_pending: mission.approvals.filter((a) => a.status === 'PENDING').length,
      trace_node_ids: [...mission.trace_node_ids],
      context: { ...mission.context },
      created_at: mission.created_at,
      updated_at: mission.updated_at,
    };
  }

  createMission(body: Record<string, unknown>): MissionResource {
    const objective = typeof body.objective === 'string' ? body.objective.trim() : '';
    if (objective.length < 3) {
      throw new ApiError('VALIDATION_ERROR', 'objective es obligatorio (minimo 3 caracteres)', 400);
    }
    const input: MissionInput = {
      project_id: this.projectId,
      objective,
      ...(body.context && typeof body.context === 'object' ? { context: body.context as Record<string, unknown> } : {}),
      ...(typeof body.priority === 'string' ? { priority: body.priority as MissionInput['priority'] } : {}),
      ...(body.budget && typeof body.budget === 'object' ? { budget: body.budget as MissionInput['budget'] } : {}),
      ...(Array.isArray(body.tasks) ? { tasks: body.tasks as MissionInput['tasks'] } : {}),
    };
    const mission = this.missions.createMission(input);
    this.observability.recordMissionState(this.projectId, {
      mission_id: mission.mission_id,
      status: mission.status,
      trace_id: mission.context.trace_id as string | undefined,
      source: 'm31-api',
      metadata: { objective: mission.objective },
    });
    return this.mapMission(mission);
  }

  missionTasks(missionId: string): MissionTaskResource[] {
    return this.getMission(missionId).plan.tasks.map(missionTask);
  }

  missionAgents(missionId: string): unknown[] {
    return this.getMission(missionId).assigned_agents;
  }

  missionResult(missionId: string): Record<string, unknown> {
    const mission = this.getMission(missionId);
    return {
      mission_id: mission.mission_id,
      project_id: mission.project_id,
      status: mission.status,
      results: mission.results,
      evidence: mission.evidence,
      decisions: mission.decisions,
      approvals: mission.approvals,
      trace_node_ids: mission.trace_node_ids,
      state_history: mission.state_history,
      note: 'Vista de resultados persistidos de M-26. No se infiere APP_BUG ni se confirma PASS sin evidencia.',
    };
  }

  private missionOperations(mission: Mission): Record<string, { available: boolean; reason: string }> {
    const terminal = ['COMPLETED', 'FAILED', 'CANCELLED'].includes(mission.status);
    const pendingApprovals = mission.approvals.filter((a) => a.status === 'PENDING').length;
    return {
      cancel: terminal
        ? { available: false, reason: `La mision esta en estado terminal ${mission.status}` }
        : { available: true, reason: 'M-26 permite cancelacion controlada' },
      pause: { available: false, reason: 'M-26 no define estado PAUSED ni operacion de pausa' },
      resume: { available: false, reason: 'No hay pausa soportada; reanudar no aplica' },
      retry: { available: false, reason: 'M-26 no expone reintento de mision como operacion separada; cree una nueva mision o reintente la ejecucion M-30 si aplica' },
      run: terminal
        ? { available: false, reason: `La mision esta en estado terminal ${mission.status}` }
        : { available: true, reason: 'POST /missions/:missionId/run ejecuta la mision con AgentRuntimeTaskExecutor (M-41.1); requiere mission:create + agent:execute' },
      resolve_approval: pendingApprovals > 0
        ? { available: true, reason: `${pendingApprovals} aprobacion(es) pendiente(s); requiere permiso approval:resolve` }
        : { available: false, reason: 'No hay aprobaciones pendientes' },
    };
  }

  missionPlan(missionId: string): Record<string, unknown> {
    const mission = this.getMission(missionId);
    return {
      mission_id: mission.mission_id,
      project_id: mission.project_id,
      objective: mission.objective,
      status: mission.status,
      priority: mission.priority,
      progress: missionProgress(mission),
      budget: mission.budget,
      resource_units_used: mission.resource_units_used,
      plan: mission.plan,
      assigned_agents: mission.assigned_agents,
      skills: mission.skills,
      operations: this.missionOperations(mission),
      source: 'M-26 mission snapshot',
    };
  }

  missionTask(missionId: string, taskId: string): Record<string, unknown> {
    const mission = this.getMission(missionId);
    const task = mission.plan.tasks.find((t) => t.task_id === taskId);
    if (!task) throw new ApiError('NOT_FOUND', `Tarea no encontrada en ${missionId}: ${taskId}`, 404);
    const edges = mission.plan.dependencies.filter((d) => d.from_task_id === taskId || d.to_task_id === taskId);
    const decisions = mission.decisions.filter((d) => d.task_id === taskId);
    const result = task.result ?? mission.results[taskId] ?? null;
    return {
      mission_id: missionId,
      task,
      dependencies: { depends_on: task.depends_on, edges },
      budget: {
        mission_budget: mission.budget,
        task_execution_limit_ms: task.execution_limit_ms,
        max_attempts: task.max_attempts,
        attempts: task.attempts,
        resource_units: result?.resource_units ?? 0,
        duration_ms: result?.duration_ms ?? 0,
      },
      evidence: result?.evidence ?? [],
      result,
      history: decisions,
      errors: [
        ...(task.status === 'FAILED' || task.status === 'BLOCKED'
          ? [{ kind: 'TASK_STATUS', status: task.status, message: result?.observed ?? task.status }]
          : []),
        ...decisions.filter((d) => d.kind === 'BLOCK').map((d) => ({ kind: 'DECISION', message: d.reason, decision_id: d.decision_id })),
      ],
      operations: {
        retry: { available: false, reason: 'M-26 no expone reintento de tarea por API' },
        approve: task.status === 'REQUIRES_APPROVAL'
          ? { available: true, reason: 'Existe aprobacion pendiente; resolver por la seccion Aprobaciones' }
          : { available: false, reason: 'La tarea no requiere aprobacion' },
        cancel: { available: false, reason: 'La cancelacion es a nivel mision' },
      },
      source: 'M-26 task snapshot',
    };
  }

  missionActivity(missionId: string): Record<string, unknown> {
    const mission = this.getMission(missionId);
    const events = this.observability.events.query({ project_id: this.projectId, mission_id: missionId, limit: 500 });
    return {
      mission_id: missionId,
      state_history: mission.state_history,
      decisions: mission.decisions,
      approvals: mission.approvals,
      events: events.items,
      pagination: { limit: events.limit, offset: events.offset, total: events.total, has_more: events.has_more },
      source: 'M-26 snapshot + M-29 EventStore (no se crean eventos nuevos)',
    };
  }

  private missionFileEntries(mission: Mission): Array<{
    file_id: string;
    type: string;
    path: string;
    absolute: string;
    summary: string;
    exists: boolean;
    size_bytes?: number;
    task_id?: string;
    confirmed?: boolean;
  }> {
    const entries: Array<{
      file_id: string; type: string; path: string; absolute: string; summary: string;
      exists: boolean; size_bytes?: number; task_id?: string; confirmed?: boolean;
    }> = [];
    const seen = new Set<string>();
    const push = (input: {
      file_id: string; type: string; path: string; summary: string; task_id?: string; confirmed?: boolean;
    }): void => {
      if (!input.path || seen.has(input.file_id)) return;
      seen.add(input.file_id);
      const absolute = isAbsolute(input.path) ? input.path : resolve(this.options.repoRoot, input.path);
      const exists = existsSync(absolute) && statSync(absolute).isFile();
      entries.push({
        ...input,
        absolute,
        exists,
        ...(exists ? { size_bytes: statSync(absolute).size } : {}),
      });
    };
    for (const evidence of mission.evidence) {
      push({
        file_id: `MEV-${evidence.evidence_id}`,
        type: evidence.type,
        path: evidence.path_or_reference,
        summary: evidence.summary,
        confirmed: evidence.confirmed,
      });
    }
    for (const [taskId, result] of Object.entries(mission.results)) {
      for (const evidence of result.evidence) {
        push({
          file_id: `TEV-${taskId}-${evidence.evidence_id}`,
          type: evidence.type,
          path: evidence.path_or_reference,
          summary: evidence.summary,
          task_id: taskId,
        });
      }
    }
    return entries;
  }

  missionFiles(missionId: string): Record<string, unknown> {
    const mission = this.getMission(missionId);
    const entries = this.missionFileEntries(mission);
    return {
      mission_id: missionId,
      files: entries.map(({ absolute: _absolute, ...file }) => file),
      total: entries.length,
      existing: entries.filter((e) => e.exists).length,
      missing: entries.filter((e) => !e.exists).length,
      source: 'M-26 mission evidence + task results',
      operations: {
        read: { available: true, reason: 'Solo archivos listados y dentro de roots autorizados.' },
        write: { available: false, reason: 'El Workspace es de solo lectura sobre evidencias.' },
        browse_arbitrary: { available: false, reason: 'No hay acceso arbitrario al filesystem.' },
      },
    };
  }

  missionFileContent(missionId: string, fileId: string): EvidenceContentResource {
    const mission = this.getMission(missionId);
    const entry = this.missionFileEntries(mission).find((f) => f.file_id === fileId);
    if (!entry) throw new ApiError('NOT_FOUND', `Archivo no encontrado en la mision: ${fileId}`, 404);
    return this.readAuthorizedEvidence(
      entry.absolute,
      entry.file_id,
      entry.type,
      entry.path,
      [this.options.repoRoot, this.dataRoot],
    );
  }

  async retryExecution(executionId: string, actor: string): Promise<Record<string, unknown>> {
    const { pipeline, projectId } = this.requirePipeline();
    const execution = pipeline.store.getExecution(projectId, executionId);
    if (!execution) throw new ApiError('NOT_FOUND', `Ejecucion no encontrada: ${executionId}`, 404);
    const result = pipeline.store.getResult(projectId, executionId);
    if (!result) throw new ApiError('CONFLICT', `La ejecucion ${executionId} no tiene resultado reintentable`, 409);
    const retried = await pipeline.retry(projectId, executionId, actor);
    if (retried.execution_id !== executionId) this.emitExecutionHistory(retried);
    const executed = retried.execution_id !== executionId;
    const newExecution = executed ? pipeline.store.getExecution(projectId, retried.execution_id) : undefined;
    return {
      executed,
      execution_id: retried.execution_id,
      status: retried.status,
      attempt: retried.attempt,
      recommendation: retried.recommendation,
      ...(newExecution ? { execution: this.mapPipelineExecution(newExecution) } : {}),
    };
  }

  cancelMission(missionId: string, reason: string): Record<string, unknown> {
    this.getMission(missionId);
    const result = this.missions.cancelMission(missionId, reason);
    if (!result) throw new ApiError('CONFLICT', `No se pudo cancelar la mision ${missionId}`, 409);
    const after = this.missions.recoverMission(missionId);
    const missionStatus = after?.status ?? result.status;
    const cancelled = missionStatus === 'CANCELLED';
    this.observability.recordMissionState(this.projectId, {
      mission_id: missionId,
      status: missionStatus,
      source: 'm31-api',
      metadata: { reason, cancellation_requested: true, cancelled },
    });
    return { ...result, cancelled, mission_status: missionStatus };
  }

  /**
   * M-41.1: ejecuta una mision M-26 con su TaskExecutor conectado al runtime
   * real de agentes. Devuelve 202; el estado se consulta en M-26.
   */
  startAutonomousMissionRun(missionId: string, actor: string): Record<string, unknown> {
    const mission = this.getMission(missionId);
    if (['RUNNING', 'REVIEWING'].includes(mission.status)) {
      throw new ApiError('CONFLICT', `La mision ya esta en ejecucion: ${mission.status}`, 409);
    }
    const runtime = this.agentRuntime();
    if (runtime.list().some((t) => t.parent_mission_id === missionId && ['QUEUED', 'RUNNING'].includes(t.state))) {
      throw new ApiError('CONFLICT', 'Ya existe una tarea de runtime activa para esta mision', 409);
    }
    const executor = new AgentRuntimeTaskExecutor(runtime, {
      evidenceDir: join(this.dataRoot, 'missions', missionId, 'runtime-evidence'),
      actor,
    });
    const orchestrator = new AutonomousMissionOrchestrator({
      repoRoot: this.options.repoRoot,
      rootDir: this.missionsRoot,
      memory: this.memory,
      trace: this.trace,
      executor,
      now: this.options.now,
    });
    void orchestrator.runMission(mission).catch((error: unknown) => {
      this.observability.emit({
        project_id: this.projectId,
        event_type: 'MISSION_RUNTIME_FAILED',
        source: 'm41.1-autonomous-runtime',
        severity: 'HIGH',
        status: 'FAILED',
        mission_id: missionId,
        metadata: { error: error instanceof Error ? error.message : String(error) },
      });
    });
    return { mission_id: missionId, accepted: true, executor: 'agent-runtime', status: 'RUNNING_REQUESTED' };
  }

  // -------------------------------------------------------------------------
  // M31.3 Ejecuciones (M-27/M-03 via M-30)
  // -------------------------------------------------------------------------

  private mapPipelineExecution(execution: PipelineExecution): ExecutionResource {
    const result = this.pipeline && this.pipelineProjectId
      ? this.pipeline.store.getResult(this.pipelineProjectId, execution.execution_id)
      : undefined;
    const policy = this.pipeline?.getProject(execution.project_id)?.policies.find((p) => p.policy_id === execution.policy_id);
    const suiteId = this.suiteIdForManifest(policy?.suite_manifest);
    return {
      execution_id: execution.execution_id,
      project_id: execution.project_id,
      event_id: execution.event_id,
      policy_id: execution.policy_id,
      ...(suiteId && suiteId !== 'UNKNOWN-SUITE' ? { suite_id: suiteId } : {}),
      ...(policy?.selection.browsers ? { browsers: [...policy.selection.browsers] } : {}),
      status: execution.status,
      result_status: execution.result_status,
      exit_code: execution.exit_code,
      attempt: execution.attempt,
      summary: result ? { ...result.summary } : null,
      tests: (result?.tests ?? []).map((t) => ({
        test_case_id: t.test_case_id,
        status: t.status,
        duration_ms: t.duration_ms,
        evidence_count: t.evidence.length,
        failure_classification: t.failure_classification,
        ...(t.runner_artifacts ? { runner_artifacts: t.runner_artifacts as unknown as Record<string, unknown> } : {}),
      })),
      evidence_paths: result?.evidence_paths ?? [],
      report_paths: (result?.artifacts ?? []).filter((a) => a.type.includes('report') || a.type === 'junit').map((a) => a.path),
      trace_id: execution.trace_id,
      mission_id: execution.mission_id,
      started_at: execution.started_at,
      ended_at: execution.ended_at,
      ...((result?.error?.message ?? execution.error)
        ? { error: result?.error?.message ?? execution.error }
        : {}),
    };
  }

  listExecutions(query: { limit?: number; offset?: number; status?: string }): { items: ExecutionResource[]; pagination: ApiPagination } {
    if (!this.pipeline || !this.pipelineProjectId) {
      return { items: [], pagination: { limit: 50, offset: 0, total: 0, has_more: false } };
    }
    let executions = this.pipeline.store.listExecutions(this.pipelineProjectId);
    if (query.status) executions = executions.filter((e) => (e.result_status ?? e.status) === query.status);
    const page = paginate(executions, query.limit, query.offset);
    return { items: page.items.map((e) => this.mapPipelineExecution(e)), pagination: page.pagination };
  }

  getExecution(executionId: string): ExecutionResource {
    const { pipeline, projectId } = this.requirePipeline();
    const execution = pipeline.store.getExecution(projectId, executionId);
    if (!execution) throw new ApiError('NOT_FOUND', `Ejecucion no encontrada: ${executionId}`, 404);
    return this.mapPipelineExecution(execution);
  }

  executionCases(executionId: string): ExecutionResource['tests'] {
    return this.getExecution(executionId).tests;
  }

  executionEvidence(executionId: string): EvidenceResource[] {
    const { pipeline, projectId } = this.requirePipeline();
    const result = pipeline.store.getResult(projectId, executionId);
    if (!result) throw new ApiError('NOT_FOUND', `Resultado no encontrado: ${executionId}`, 404);
    return this.evidenceFromResult(result);
  }

  private readAuthorizedEvidence(
    absolute: string,
    artifactId: string,
    type: string,
    displayPath: string,
    allowedRoots: string[],
  ): EvidenceContentResource {
    if (!existsSync(absolute)) throw new ApiError('NOT_FOUND', `Archivo de evidencia no existe: ${displayPath}`, 404);
    if (!allowedRoots.some((root) => pathWithin(absolute, root))) {
      throw new ApiError('FORBIDDEN', 'La evidencia esta fuera de los roots autorizados', 403);
    }
    const stat = statSync(absolute);
    if (!stat.isFile()) throw new ApiError('NOT_FOUND', 'La evidencia no es un archivo regular', 404);
    const maxBytes = 1_000_000;
    const buffer = readFileSync(absolute).subarray(0, maxBytes);
    const extension = extname(absolute).toLowerCase();
    const mime = MIME_BY_EXTENSION[extension] ?? 'application/octet-stream';
    const isText = TEXT_EXTENSIONS.has(extension) || mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml';
    return {
      artifact_id: artifactId,
      type,
      path: displayPath,
      exists: true,
      size_bytes: stat.size,
      mime,
      encoding: isText ? 'utf8' : 'base64',
      content: isText ? buffer.toString('utf8') : buffer.toString('base64'),
      truncated: stat.size > maxBytes,
    };
  }

  executionEvidenceContent(executionId: string, artifactId: string): EvidenceContentResource {
    const { pipeline, projectId } = this.requirePipeline();
    const result = pipeline.store.getResult(projectId, executionId);
    if (!result) throw new ApiError('NOT_FOUND', `Resultado no encontrado: ${executionId}`, 404);
    const artifact = result.artifacts.find((a) => a.artifact_id === artifactId);
    if (!artifact) throw new ApiError('NOT_FOUND', `Evidencia no encontrada en la ejecucion: ${artifactId}`, 404);
    const absolute = isAbsolute(artifact.path) ? artifact.path : resolve(this.options.repoRoot, artifact.path);
    return this.readAuthorizedEvidence(
      absolute,
      artifact.artifact_id,
      artifact.type,
      artifact.path,
      [this.options.repoRoot, this.dataRoot, pipeline.root_dir],
    );
  }

  executionReports(executionId: string): Record<string, unknown> {
    const { pipeline, projectId } = this.requirePipeline();
    const result = pipeline.store.getResult(projectId, executionId);
    if (!result) throw new ApiError('NOT_FOUND', `Resultado no encontrado: ${executionId}`, 404);
    return {
      execution_id: executionId,
      status: result.status,
      quality_gate: result.quality_gate,
      reports: result.artifacts.filter((a) => a.type.includes('report') || a.type === 'junit'),
      recommendation: result.recommendation,
    };
  }

  cancelExecution(executionId: string, actor: string, reason: string): Record<string, unknown> {
    const { pipeline, projectId } = this.requirePipeline();
    const cancelled = pipeline.cancel(projectId, executionId, actor, reason);
    if (!cancelled) {
      throw new ApiError('CONFLICT', `La ejecucion ${executionId} no existe o ya finalizo`, 409);
    }
    return { execution_id: executionId, cancellation_requested: true, reason };
  }

  /**
   * M-45.2C: alimenta M-29 desde resultados M-30 reales (una sola vez por
   * ejecucion nueva). Sin esto, tendencias/flakiness de Insights quedan en
   * cero aunque existan ejecuciones. No duplica: los reintentos/idempotentes
   * (duplicate=true o mismo execution_id) no re-emiten.
   */
  private emitExecutionHistory(result: PipelineResult): void {
    if (result.duplicate) return;
    try {
      this.observability.ingestExecutionHistory(this.projectId, result.tests.map((t) => ({
        test_case_id: t.test_case_id,
        status: t.status,
        duration_ms: t.duration_ms,
        executed_at: result.created_at,
        execution_id: result.execution_id,
        failure_classification: t.failure_classification,
        evidence_ids: t.evidence ?? [],
      })), 'm30-pipeline-execution');
    } catch { /* observabilidad best-effort: nunca rompe la ejecucion */ }
  }
  async startExecution(
    principalSubject: string,
    body: Record<string, unknown>,
  ): Promise<ExecutionResource> {
    const { pipeline, projectId } = this.requirePipeline();
    const pipelineProject = pipeline.getProject(projectId);
    if (!pipelineProject) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', `Proyecto M-30 no encontrado: ${projectId}`, 503);
    const deliveryKey = typeof body.idempotency_key === 'string' && body.idempotency_key.trim()
      ? body.idempotency_key.trim()
      : randomUUID();
    const eventType = typeof body.event_type === 'string' ? body.event_type : 'REGRESSION_REQUEST';
    const policyId = typeof body.policy_id === 'string' ? body.policy_id : pipelineProject.default_policy_id;
    const requestedActions = Array.isArray(body.requested_actions)
      ? body.requested_actions.filter((a): a is string => typeof a === 'string')
      : [];
    const changedFiles = Array.isArray(body.changed_files)
      ? body.changed_files.filter((f): f is { path: string; change_type: 'added' | 'modified' | 'deleted' | 'renamed' } =>
        !!f && typeof f === 'object' && typeof (f as { path?: unknown }).path === 'string'
        && ['added', 'modified', 'deleted', 'renamed'].includes(String((f as { change_type?: unknown }).change_type)))
      : [];
    const payload = {
      project_id: projectId,
      event_id: `API-${deliveryKey}`,
      event_type: eventType,
      repository: pipelineProject.repositories[0] ?? this.config.repository ?? 'local/api',
      delivery_id: `api-${deliveryKey}`,
      actor: principalSubject,
      ref: typeof body.ref === 'string' ? body.ref : 'refs/heads/main',
      head_sha: typeof body.head_sha === 'string' ? body.head_sha : `api-${deliveryKey}`,
      base_ref: typeof body.base_ref === 'string' ? body.base_ref : undefined,
      requested_actions: requestedActions,
      changed_files: changedFiles,
      metadata: { requested_policy: policyId, source: 'm31-api' },
    };
    const raw: PipelineRawEvent = {
      provider: 'local',
      payload,
      body: JSON.stringify(payload),
      project_id: projectId,
      delivery_id: payload.delivery_id,
      received_at: new Date().toISOString(),
    };
    const result = await pipeline.processEvent(raw);
    this.emitExecutionHistory(result);
    const execution = pipeline.store.getExecution(projectId, result.execution_id);
    if (!execution) {
      throw new ApiError(
        'CONFLICT',
        `M-30 no creo una ejecucion: ${result.status}${result.error ? ` - ${result.error.message}` : ''}`,
        409,
        {
          details: {
            pipeline_status: result.status,
            exit_code: result.exit_code,
            error: result.error ?? null,
            quality_gate: result.quality_gate,
          },
        },
      );
    }
    return this.mapPipelineExecution(execution);
  }

  // -------------------------------------------------------------------------
  // M31.4 Automatizaciones (M-20/M-28)
  // -------------------------------------------------------------------------

  listAutomations(query: { limit?: number; offset?: number; state?: string }): { items: AutomationResource[]; pagination: ApiPagination } {
    const artifacts = this.automations.store.listArtifacts(this.projectId);
    const byId = new Map<string, AutomationArtifact[]>();
    for (const artifact of artifacts) {
      const list = byId.get(artifact.automation_id) ?? [];
      list.push(artifact);
      byId.set(artifact.automation_id, list);
    }
    let resources = [...byId.entries()].map(([id, versions]) => this.mapAutomation(id, versions));
    if (query.state) resources = resources.filter((r) => r.state === query.state);
    resources.sort((a, b) => a.automation_id.localeCompare(b.automation_id));
    const page = paginate(resources, query.limit, query.offset);
    return { items: page.items, pagination: page.pagination };
  }

  private mapAutomation(automationId: string, artifacts: AutomationArtifact[]): AutomationResource {
    const sorted = artifacts.slice().sort((a, b) => b.version - a.version);
    const latest = sorted[0];
    const versions: AutomationVersionResource[] = sorted.map((a) => ({
      version: a.version,
      state: a.state,
      approved_by: a.approved_by ?? null,
      created_at: a.created_at,
    }));
    const validations = this.automations.store.listValidations(this.projectId)
      .filter((v) => v.automation_id === automationId)
      .sort((a, b) => b.validated_at.localeCompare(a.validated_at));
    const executions = this.automations.store.listExecutions(this.projectId)
      .filter((e) => e.automation_id === automationId)
      .sort((a, b) => b.executed_at.localeCompare(a.executed_at));
    return {
      automation_id: automationId,
      project_id: this.projectId,
      title: latest?.objective ?? automationId,
      current_version: latest?.version,
      state: latest?.state ?? 'UNKNOWN',
      versions,
      latest_validation: validations[0]?.state,
      last_execution: executions[0]?.status,
    };
  }

  getAutomation(automationId: string): AutomationResource {
    const artifacts = this.automations.store.listArtifacts(this.projectId).filter((a) => a.automation_id === automationId);
    if (artifacts.length === 0) throw new ApiError('NOT_FOUND', `Automatizacion no encontrada: ${automationId}`, 404);
    return this.mapAutomation(automationId, artifacts);
  }

  automationVersions(automationId: string): AutomationVersionResource[] {
    return this.getAutomation(automationId).versions;
  }

  automationValidations(automationId: string): unknown[] {
    this.getAutomation(automationId);
    return this.automations.store.listValidations(this.projectId)
      .filter((v) => v.automation_id === automationId)
      .sort((a, b) => b.validated_at.localeCompare(a.validated_at));
  }

  generateAutomation(designId: string, options: { web_server?: { command: string; url: string; timeout_ms?: number }; target_url?: string }): Record<string, unknown> {
    if (!designId) throw new ApiError('VALIDATION_ERROR', 'design_id es obligatorio', 400);
    const artifact = this.automations.generate(designId, options);
    return {
      automation_id: artifact.automation_id,
      version: artifact.version,
      state: artifact.state,
      files: artifact.files.map((f) => ({ kind: f.kind, relative_path: f.relative_path, checksum_sha256: f.checksum_sha256 })),
      created_at: artifact.created_at,
    };
  }

  async validateAutomation(automationId: string, version?: number): Promise<unknown> {
    this.getAutomation(automationId);
    return this.automations.validate(automationId, version);
  }

  async executeAutomation(automationId: string, version?: number, outDir?: string): Promise<unknown> {
    this.getAutomation(automationId);
    return this.automations.execute(automationId, version, outDir);
  }

  maintenanceAutomation(): unknown {
    return this.automations.scanMaintenance({});
  }

  approveAutomationReady(automationId: string, version: number | undefined, approver: string): AutomationResource {
    const before = this.getAutomation(automationId);
    const artifact = this.automations.markReady(automationId, version ?? before.current_version, approver);
    return this.mapAutomation(artifact.automation_id, this.automations.store.listArtifacts(this.projectId).filter((a) => a.automation_id === artifact.automation_id));
  }

  // -------------------------------------------------------------------------
  // M31.5 Metricas y observabilidad (M-23/M-29)
  // -------------------------------------------------------------------------

  private loadHistoryEntries(): ExecutionHistoryEntry[] {
    return this.memory.recall(this.projectId, { type: 'RESULT', limit: 2000 }).map((record) => {
      const content = record.content;
      const status = typeof content.status === 'string' ? content.status : 'UNKNOWN';
      const inconclusive = content.inconclusive === true;
      const classification = typeof content.failure_classification === 'string'
        ? content.failure_classification as FailureClassification
        : status === 'ERROR'
          ? FailureClassification.TEST_INFRASTRUCTURE
          : status === 'BLOCKED'
            ? FailureClassification.BLOCKED
            : inconclusive
              ? FailureClassification.INSUFFICIENT_EVIDENCE
              : undefined;
      return {
        test_case_id: typeof content.test_case_id === 'string' ? content.test_case_id : record.session_id,
        executed_at: record.created_at,
        success: status === 'PASS' && !inconclusive,
        duration_ms: typeof content.duration_ms === 'number' ? content.duration_ms : 0,
        ...(classification ? { failure_classification: classification } : {}),
        evidence_ids: [...record.evidence_ids],
        context_snapshot: {
          project_id: this.projectId,
          status,
          suite_id: typeof content.suite_id === 'string' ? content.suite_id : undefined,
          automation_id: typeof content.automation_id === 'string' ? content.automation_id : undefined,
          source: record.source,
        },
      } satisfies ExecutionHistoryEntry;
    });
  }

  metricsProject(): MetricsResource {
    const entries = this.loadHistoryEntries();
    const history = new ProjectExecutionHistory();
    for (const entry of entries) history.recordExecution(entry);
    const m23 = new MetricsEngine(history).computeMetrics(this.projectId);
    const m29 = this.observability.metrics.quality(this.projectId);
    return {
      project_id: this.projectId,
      scope: 'PROJECT',
      generated_at: new Date().toISOString(),
      metrics: { execution: m23, observability: m29 },
      source: 'M-23 MetricsEngine + M-29 MetricsAggregator',
      data_sufficiency: entries.length > 0 || m29.executions > 0 ? 'SUFFICIENT' : 'INSUFFICIENT',
    };
  }

  metricsMission(missionId: string): MetricsResource {
    this.getMission(missionId);
    const quality = this.observability.metrics.quality(this.projectId, { mission_id: missionId });
    return this.metricsFromQuality('MISSION', missionId, quality, 'M-29 MetricsAggregator (mission_id)');
  }

  metricsAgent(agentId: string): MetricsResource {
    if (!agentId) throw new ApiError('VALIDATION_ERROR', 'agent_id es obligatorio', 400);
    const snapshot = this.observability.agentMetrics(this.projectId, agentId);
    return {
      project_id: this.projectId,
      scope: 'AGENT',
      subject_id: agentId,
      generated_at: new Date().toISOString(),
      metrics: snapshot as unknown as Record<string, unknown>,
      source: 'M-29 MetricsAggregator (agent)',
      data_sufficiency: snapshot.tasks_assigned > 0 ? 'SUFFICIENT' : 'INSUFFICIENT',
    };
  }

  metricsAutomation(automationId: string): MetricsResource {
    const snapshot = this.observability.automationMetrics(this.projectId, automationId);
    return {
      project_id: this.projectId,
      scope: 'AUTOMATION',
      subject_id: automationId,
      generated_at: new Date().toISOString(),
      metrics: snapshot as unknown as Record<string, unknown>,
      source: 'M-29 MetricsAggregator (automation)',
      data_sufficiency: snapshot.executions > 0 ? 'SUFFICIENT' : 'INSUFFICIENT',
    };
  }

  metricsSuite(suiteId: string): MetricsResource {
    if (!suiteId) throw new ApiError('VALIDATION_ERROR', 'suite_id es obligatorio', 400);
    const all = this.loadHistoryEntries();
    const filtered = all.filter((e) => {
      const snapshot = e.context_snapshot as Record<string, unknown>;
      return snapshot.suite_id === suiteId
        || (Array.isArray(snapshot.suite_ids) && (snapshot.suite_ids as unknown[]).includes(suiteId));
    });
    if (filtered.length === 0) {
      return {
        project_id: this.projectId,
        scope: 'SUITE',
        subject_id: suiteId,
        generated_at: new Date().toISOString(),
        metrics: { reason: 'Sin historial de ejecucion asociado a la suite', entries: 0 },
        source: 'M-23 MetricsEngine (historial filtrado por suite_id)',
        data_sufficiency: 'INSUFFICIENT',
      };
    }
    const history = new ProjectExecutionHistory();
    for (const entry of filtered) history.recordExecution(entry);
    const metrics = new MetricsEngine(history).computeMetrics(this.projectId);
    return {
      project_id: this.projectId,
      scope: 'SUITE',
      subject_id: suiteId,
      generated_at: new Date().toISOString(),
      metrics: metrics as unknown as Record<string, unknown>,
      source: 'M-23 MetricsEngine (historial filtrado por suite_id)',
      data_sufficiency: 'SUFFICIENT',
    };
  }

  private metricsFromQuality(scope: MetricsResource['scope'], subjectId: string, quality: QualityMetricsSnapshot, source: string): MetricsResource {
    return {
      project_id: this.projectId,
      scope,
      subject_id: subjectId,
      generated_at: new Date().toISOString(),
      metrics: quality as unknown as Record<string, unknown>,
      source,
      data_sufficiency: quality.executions > 0 ? 'SUFFICIENT' : 'INSUFFICIENT',
    };
  }

  async alerts(): Promise<unknown> {
    const snapshot = await this.observability.snapshot(this.projectId);
    return {
      project_id: this.projectId,
      alerts: snapshot.alerts,
      recommendations: snapshot.recommendations,
      health: snapshot.health,
      source: 'M-29 ObservabilityService.snapshot',
    };
  }

  trends(query: { since?: string; until?: string; granularity?: 'day' | 'week' }): unknown {
    const until = query.until ?? new Date().toISOString();
    const since = query.since ?? new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    return this.observability.trend(this.projectId, since, until, query.granularity ?? 'day');
  }

  /**
   * M-42.4: insights de calidad compuestos en lectura desde fuentes existentes
   * (ejecuciones M-30, metricas M-23/M-29, tendencias/flakiness M-29, suites/casos
   * M-42.3 y catalogo M-42.1). No persiste nada ni recalcula metricas de motor:
   * solo agrega conteos de resultados/duraciones sobre ejecuciones reales y
   * enriquece cada ejecucion con la asociacion suite->aplicacion/entorno vigente.
   */
  insights(): Record<string, unknown> {
    const executionsRaw = this.listExecutions({ limit: 500, offset: 0 }).items;
    const { suites, cases } = this.testManagement().list();
    const catalog = this.visualCatalog().list();
    const suiteById = new Map(suites.map((s) => [s.suite_id, s]));
    const durationOf = (e: ExecutionResource): number | null => {
      const started = Date.parse(e.started_at);
      const ended = e.ended_at ? Date.parse(e.ended_at) : Number.NaN;
      return Number.isFinite(started) && Number.isFinite(ended) && ended >= started ? ended - started : null;
    };
    const enriched = executionsRaw.map((e) => {
      const suite = e.suite_id ? suiteById.get(e.suite_id) : undefined;
      return {
        ...e,
        application_id: suite?.application_id ?? '',
        environment_id: suite?.environment_id ?? '',
        duration_ms: durationOf(e),
      };
    });
    type Enriched = (typeof enriched)[number];
    const byResultStatus: Record<string, number> = {};
    const byCaseStatus: Record<string, number> = {};
    for (const e of enriched) {
      const key = e.result_status ?? e.status;
      byResultStatus[key] = (byResultStatus[key] ?? 0) + 1;
      for (const t of e.tests) byCaseStatus[t.status] = (byCaseStatus[t.status] ?? 0) + 1;
    }
    const durations = enriched.map((e) => e.duration_ms).filter((d): d is number => d !== null);
    interface Rollup {
      executions: number;
      by_result: Record<string, number>;
      cases: { total: number; PASS: number; FAIL: number; BLOCKED: number; SKIPPED: number; ERROR: number };
      duration_total_ms: number;
      duration_count: number;
      last_execution_id: string | null;
      last_execution_at: string | null;
      last_execution_status: string | null;
    }
    const newRollup = (): Rollup => ({
      executions: 0,
      by_result: {},
      cases: { total: 0, PASS: 0, FAIL: 0, BLOCKED: 0, SKIPPED: 0, ERROR: 0 },
      duration_total_ms: 0,
      duration_count: 0,
      last_execution_id: null,
      last_execution_at: null,
      last_execution_status: null,
    });
    const addExecution = (row: Rollup, e: Enriched): void => {
      row.executions += 1;
      const key = e.result_status ?? e.status;
      row.by_result[key] = (row.by_result[key] ?? 0) + 1;
      for (const t of e.tests) {
        row.cases.total += 1;
        if (t.status in row.cases) row.cases[t.status as keyof Rollup['cases']] += 1;
      }
      if (e.duration_ms !== null) {
        row.duration_total_ms += e.duration_ms;
        row.duration_count += 1;
      }
      if (!row.last_execution_at || e.started_at > row.last_execution_at) {
        row.last_execution_id = e.execution_id;
        row.last_execution_at = e.started_at;
        row.last_execution_status = e.result_status ?? e.status;
      }
    };
    const finalize = <T extends Rollup>(row: T): T & { avg_duration_ms: number | null } => ({
      ...row,
      avg_duration_ms: row.duration_count > 0 ? Math.round(row.duration_total_ms / row.duration_count) : null,
    });

    const bySuiteRows = new Map<string, Rollup & { suite_id: string; suite_name: string; application_id: string; environment_id: string }>();
    for (const suite of suites) {
      bySuiteRows.set(suite.suite_id, {
        ...newRollup(), suite_id: suite.suite_id, suite_name: suite.name,
        application_id: suite.application_id, environment_id: suite.environment_id,
      });
    }
    const byApplicationRows = new Map<string, Rollup & { application_id: string; application_name: string }>();
    for (const app of catalog.applications) {
      byApplicationRows.set(app.application_id, { ...newRollup(), application_id: app.application_id, application_name: app.name });
    }
    const byEnvironmentRows = new Map<string, Rollup & { environment_id: string; environment_name: string; application_id: string }>();
    for (const env of catalog.environments) {
      byEnvironmentRows.set(env.environment_id, {
        ...newRollup(), environment_id: env.environment_id, environment_name: env.name, application_id: env.application_id,
      });
    }
    for (const e of enriched) {
      if (e.suite_id) {
        let row = bySuiteRows.get(e.suite_id);
        if (!row) {
          row = { ...newRollup(), suite_id: e.suite_id, suite_name: e.suite_id, application_id: e.application_id, environment_id: e.environment_id };
          bySuiteRows.set(e.suite_id, row);
        }
        addExecution(row, e);
      }
      const appKey = e.application_id;
      let appRow = byApplicationRows.get(appKey);
      if (!appRow) {
        appRow = { ...newRollup(), application_id: appKey, application_name: appKey ? appKey : 'Sin asociar' };
        byApplicationRows.set(appKey, appRow);
      }
      addExecution(appRow, e);
      const envKey = e.environment_id;
      let envRow = byEnvironmentRows.get(envKey);
      if (!envRow) {
        envRow = { ...newRollup(), environment_id: envKey, environment_name: envKey ? envKey : 'Sin asociar', application_id: e.application_id };
        byEnvironmentRows.set(envKey, envRow);
      }
      addExecution(envRow, e);
    }
    const recent = enriched.slice().sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, 20);
    const registeredCases = cases.filter((c) => c.status !== 'ARCHIVED');
    const registeredIds = new Set(registeredCases.map((c) => c.test_case_id));
    const executedIds = new Set(enriched.flatMap((e) => e.tests.map((t) => t.test_case_id)));
    const executedRegistered = [...executedIds].filter((id) => registeredIds.has(id)).length;
    return {
      project_id: this.projectId,
      generated_at: new Date().toISOString(),
      sources: [
        'ejecuciones M-30 (listExecutions)',
        'asociacion suite->aplicacion/entorno M-42.3 vigente',
        'metricas M-23/M-29 (metricsProject)',
        'tendencias y flakiness M-29',
        'catalogo M-42.1 y casos registrados M-42.3',
      ],
      totals: {
        executions: enriched.length,
        by_result_status: byResultStatus,
        by_case_status: byCaseStatus,
        durations: {
          count: durations.length,
          total_ms: durations.reduce((a, b) => a + b, 0),
          avg_ms: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
          max_ms: durations.length ? Math.max(...durations) : null,
        },
        last_execution_at: recent[0]?.started_at ?? null,
      },
      coverage: {
        registered_cases: registeredCases.length,
        executed_cases: executedIds.size,
        executed_registered_cases: executedRegistered,
        percent: registeredCases.length > 0 ? Math.round((executedRegistered / registeredCases.length) * 1000) / 10 : null,
        source: 'casos registrados (M-42.3) con al menos una ejecucion M-30',
      },
      by_suite: [...bySuiteRows.values()].map(finalize),
      by_application: [...byApplicationRows.values()].map(finalize),
      by_environment: [...byEnvironmentRows.values()].map(finalize),
      suites,
      cases,
      applications: catalog.applications,
      environments: catalog.environments,
      recent_executions: recent,
      metrics: this.metricsProject(),
      trends: this.trends({ granularity: 'day' }),
      flakiness: this.flakiness(),
    };
  }

  events(query: { event_type?: string; severity?: string; mission_id?: string; execution_id?: string; since?: string; until?: string; limit?: number; offset?: number }): unknown {
    const q: EventQuery = {
      project_id: this.projectId,
      ...(query.event_type ? { event_type: query.event_type } : {}),
      ...(query.severity ? { severity: query.severity as never } : {}),
      ...(query.mission_id ? { mission_id: query.mission_id } : {}),
      ...(query.execution_id ? { execution_id: query.execution_id } : {}),
      ...(query.since ? { since: query.since } : {}),
      ...(query.until ? { until: query.until } : {}),
      limit: query.limit,
      offset: query.offset,
    };
    return this.observability.events.query(q);
  }

  // -------------------------------------------------------------------------
  // M31.6 Trazabilidad y evidencias (M-21)
  // -------------------------------------------------------------------------

  traceNodes(type?: string): unknown[] {
    return this.trace.listNodes(this.projectId).filter((n) => !type || n.type === type);
  }

  traceChain(nodeId: string): Record<string, unknown> {
    const node = this.trace.getNode(nodeId);
    if (!node || node.project_id !== this.projectId) {
      throw new ApiError('NOT_FOUND', `Nodo de trazabilidad no encontrado en ${this.projectId}: ${nodeId}`, 404);
    }
    const forward = this.trace.getChain(nodeId, 'forward');
    const backward = this.trace.getChain(nodeId, 'backward');
    const kept = new Set([nodeId, ...forward.nodes.filter((n) => n.project_id === this.projectId).map((n) => n.node_id)]);
    return {
      project_id: this.projectId,
      node,
      forward: {
        ...forward,
        nodes: forward.nodes.filter((n) => n.project_id === this.projectId),
        edges: forward.edges.filter((e) => kept.has(e.from) && kept.has(e.to)),
      },
      backward: {
        ...backward,
        nodes: backward.nodes.filter((n) => n.project_id === this.projectId),
      },
    };
  }

  testsForRequirement(requirementId: string): unknown[] {
    return this.trace.getTestsForRequirement(requirementId).filter((n) => n.project_id === this.projectId);
  }

  requirementsForIncident(incidentId: string): unknown[] {
    return this.trace.getRequirementsForIncident(incidentId).filter((n) => n.project_id === this.projectId);
  }

  evidences(query: { limit?: number; offset?: number }): { items: EvidenceResource[]; pagination: ApiPagination } {
    const items: EvidenceResource[] = [];
    for (const node of this.trace.listNodes(this.projectId).filter((n) => n.type === 'EVIDENCE')) {
      const path = typeof node.metadata.path === 'string' ? node.metadata.path : node.label;
      items.push({
        evidence_id: node.node_id,
        project_id: this.projectId,
        path,
        exists: typeof node.metadata.exists === 'boolean' ? node.metadata.exists : false,
        type: 'TRACE_EVIDENCE',
        test_case_id: typeof node.metadata.test_case_id === 'string' ? node.metadata.test_case_id : undefined,
      });
    }
    if (this.pipeline && this.pipelineProjectId) {
      for (const result of this.pipeline.store.listResults(this.pipelineProjectId)) {
        items.push(...this.evidenceFromResult(result));
      }
    }
    const page = paginate(items, query.limit, query.offset);
    return { items: page.items, pagination: page.pagination };
  }

  private evidenceFromResult(result: PipelineResult): EvidenceResource[] {
    const out: EvidenceResource[] = [];
    for (const path of result.evidence_paths) {
      out.push({
        evidence_id: `${result.execution_id}-${out.length + 1}`,
        project_id: result.project_id,
        path,
        exists: true,
        type: 'EVIDENCE_PATH',
        execution_id: result.execution_id,
      });
    }
    for (const artifact of result.artifacts) {
      out.push({
        evidence_id: artifact.artifact_id,
        project_id: result.project_id,
        path: artifact.path,
        exists: artifact.exists,
        type: artifact.type,
        execution_id: result.execution_id,
        sha256: artifact.sha256,
      });
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // M31.7 Integraciones (M-25)
  // -------------------------------------------------------------------------

  listIntegrations(): IntegrationResource[] {
    const configured = new Map((this.config.integrations ?? []).map((i) => [i.adapter_id, i.config]));
    return this.integrations.listAvailable().map((descriptor) => {
      const config = configured.get(descriptor.adapter_id) ?? {};
      const status = this.integrations.getStatus(descriptor.adapter_id, this.projectId, config);
      return {
        adapter_id: descriptor.adapter_id,
        name: descriptor.name,
        platform: descriptor.platform,
        state: status.state,
        available: true,
        capabilities: descriptor.capabilities.map((c) => c.id),
        missing_config: status.missing_config,
        missing_credentials: status.missing_credentials,
        last_checked: status.last_checked,
        note: 'Estado declarado por M-25. CONFIGURED/AUTHENTICATED no equivale a integracion remota verificada.',
      };
    });
  }

  getIntegration(adapterId: string): IntegrationResource {
    const integration = this.listIntegrations().find((i) => i.adapter_id === adapterId);
    if (!integration) throw new ApiError('NOT_FOUND', `Integracion no disponible: ${adapterId}`, 404);
    return integration;
  }

  // -------------------------------------------------------------------------
  // M31.8 CI/CD (M-30)
  // -------------------------------------------------------------------------

  listPipelines(query: { limit?: number; offset?: number; status?: string }): { items: PipelineResource[]; pagination: ApiPagination } {
    if (!this.pipeline || !this.pipelineProjectId) {
      return { items: [], pagination: { limit: 50, offset: 0, total: 0, has_more: false } };
    }
    let executions = this.pipeline.store.listExecutions(this.pipelineProjectId);
    if (query.status) executions = executions.filter((e) => (e.result_status ?? e.status) === query.status);
    const page = paginate(executions, query.limit, query.offset);
    return { items: page.items.map((e) => this.mapPipeline(e)), pagination: page.pagination };
  }

  private mapPipeline(execution: PipelineExecution): PipelineResource {
    return {
      execution_id: execution.execution_id,
      project_id: execution.project_id,
      event_id: execution.event_id,
      event_type: execution.event_type,
      provider: execution.provider,
      policy_id: execution.policy_id,
      status: execution.status,
      result_status: execution.result_status,
      exit_code: execution.exit_code,
      attempt: execution.attempt,
      mission_id: execution.mission_id,
      started_at: execution.started_at,
      ended_at: execution.ended_at,
      summary: execution.summary as unknown as Record<string, number> | undefined,
    };
  }

  getPipeline(executionId: string): PipelineResource {
    const { pipeline, projectId } = this.requirePipeline();
    const execution = pipeline.store.getExecution(projectId, executionId);
    if (!execution) throw new ApiError('NOT_FOUND', `Pipeline no encontrado: ${executionId}`, 404);
    return this.mapPipeline(execution);
  }

  getPipelineResult(executionId: string): PipelineResult {
    const { pipeline, projectId } = this.requirePipeline();
    const result = pipeline.store.getResult(projectId, executionId);
    if (!result) throw new ApiError('NOT_FOUND', `Resultado de pipeline no encontrado: ${executionId}`, 404);
    return result;
  }

  pipelineArtifacts(executionId: string): unknown[] {
    return this.getPipelineResult(executionId).artifacts;
  }

  pipelinePolicies(): unknown[] {
    if (!this.pipeline || !this.pipelineProjectId) return [];
    return this.pipeline.getProject(this.pipelineProjectId)?.policies ?? [];
  }

  pipelineProviders(): unknown[] {
    return this.pipeline?.providersStatus() ?? [];
  }

  pipelineEvents(query: { limit?: number; offset?: number }): { items: EventResource[]; pagination: ApiPagination } {
    if (!this.pipeline || !this.pipelineProjectId) {
      return { items: [], pagination: { limit: 50, offset: 0, total: 0, has_more: false } };
    }
    const events = this.pipeline.store.listEvents(this.pipelineProjectId);
    const page = paginate(events, query.limit, query.offset);
    return {
      items: page.items.map((e) => ({
        event_id: e.event_id,
        project_id: e.project_id,
        event_type: e.event_type,
        timestamp: e.received_at,
        source: e.provider,
        severity: 'INFO',
        mission_id: undefined,
        execution_id: e.execution_id,
      })),
      pagination: page.pagination,
    };
  }

  // -------------------------------------------------------------------------
  // M31.9 Aprobaciones
  // -------------------------------------------------------------------------

  listApprovals(query: { status?: string; limit?: number; offset?: number }): { items: ApprovalResource[]; pagination: ApiPagination } {
    const items: ApprovalResource[] = [];
    for (const mission of this.allMissions()) {
      for (const approval of mission.approvals) {
        items.push(this.mapMissionApproval(approval));
      }
    }
    if (this.pipeline && this.pipelineProjectId) {
      for (const approval of this.pipeline.store.listApprovals(this.pipelineProjectId)) {
        items.push({
          approval_id: approval.approval_id,
          source: 'PIPELINE',
          project_id: approval.project_id,
          action: approval.action,
          scope: approval.scope,
          status: approval.status,
          requested_by: approval.requested_by,
          approver: approval.approver,
          reason: approval.reason,
          created_at: approval.created_at,
          resolved_at: approval.resolved_at,
          execution_id: approval.execution_id,
        });
      }
    }
    const filtered = query.status ? items.filter((i) => i.status === query.status) : items;
    filtered.sort((a, b) => b.created_at.localeCompare(a.created_at));
    const page = paginate(filtered, query.limit, query.offset);
    return { items: page.items, pagination: page.pagination };
  }

  private mapMissionApproval(approval: ApprovalRequest): ApprovalResource {
    return {
      approval_id: approval.approval_id,
      source: 'MISSION',
      project_id: approval.project_id,
      action: approval.action,
      scope: approval.scope,
      status: approval.status,
      requested_by: approval.requested_by,
      approver: approval.approver,
      reason: approval.reason,
      risk: approval.risk,
      created_at: approval.created_at,
      resolved_at: approval.resolved_at,
      mission_id: approval.mission_id,
    };
  }

  resolveMissionApproval(input: {
    missionId: string;
    approvalId: string;
    approved: boolean;
    approver: string;
    reason: string;
  }): ApprovalResource {
    this.assertApproverAuthorized(input.approver);
    const mission = this.getMission(input.missionId);
    const approval = mission.approvals.find((a) => a.approval_id === input.approvalId);
    if (!approval) throw new ApiError('NOT_FOUND', `Aprobacion no encontrada: ${input.approvalId}`, 404);
    if (approval.status !== 'PENDING') throw new ApiError('CONFLICT', `Aprobacion ya resuelta: ${approval.status}`, 409);
    const resolved = this.missions.approveAction(input.missionId, input.approvalId, input.approver, input.approved, input.reason);
    if (!resolved) throw new ApiError('CONFLICT', `No se pudo resolver la aprobacion ${input.approvalId}`, 409);
    this.emitApprovalEvent(approval.project_id, resolved, input.approver);
    return this.mapMissionApproval(resolved);
  }

  resolvePipelineApproval(input: {
    approvalId: string;
    approved: boolean;
    approver: string;
    reason: string;
  }): ApprovalResource {
    const { pipeline, projectId } = this.requirePipeline();
    this.assertApproverAuthorized(input.approver);
    const approval = pipeline.store.getApproval(projectId, input.approvalId);
    if (!approval) throw new ApiError('NOT_FOUND', `Aprobacion de pipeline no encontrada: ${input.approvalId}`, 404);
    if (approval.status !== 'PENDING') throw new ApiError('CONFLICT', `Aprobacion ya resuelta: ${approval.status}`, 409);
    let resolved;
    try {
      resolved = pipeline.resolveApproval({
        projectId,
        approvalId: input.approvalId,
        approved: input.approved,
        approver: input.approver,
        reason: input.reason,
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes('no autorizado')) {
        throw new ApiError('FORBIDDEN', error.message, 403);
      }
      throw error;
    }
    this.observability.emit({
      project_id: this.projectId,
      event_type: 'APPROVAL_RESOLVED',
      source: 'm31-api',
      severity: 'INFO',
      status: resolved.status,
      execution_id: resolved.execution_id,
      metadata: { approval_id: resolved.approval_id, action: resolved.action, decision: resolved.status },
    });
    return {
      approval_id: resolved.approval_id,
      source: 'PIPELINE',
      project_id: resolved.project_id,
      action: resolved.action,
      scope: resolved.scope,
      status: resolved.status,
      requested_by: resolved.requested_by,
      approver: resolved.approver,
      reason: resolved.reason,
      created_at: resolved.created_at,
      resolved_at: resolved.resolved_at,
      execution_id: resolved.execution_id,
    };
  }

  private assertApproverAuthorized(subject: string): void {
    const allowed = this.config.authorized_approvers ?? [];
    if (!allowed.includes(subject)) {
      throw new ApiError('FORBIDDEN', `Aprobador no autorizado para ${this.projectId}: ${subject}`, 403);
    }
  }

  private emitApprovalEvent(projectId: string, approval: ApprovalRequest, approver: string): void {
    this.observability.emit({
      project_id: projectId,
      event_type: 'APPROVAL_RESOLVED',
      source: 'm31-api',
      severity: 'INFO',
      status: approval.status,
      mission_id: approval.mission_id,
      metadata: { approval_id: approval.approval_id, action: approval.action, approver, decision: approval.status },
    });
  }
}

export class QaApiServices {
  readonly repoRoot: string;
  readonly rootDir: string;
  readonly pipeline?: PipelineService;
  readonly evaluation: EvaluationService;
  private readonly auditCenters = new Map<string, AuditService>();
  private readonly configs = new Map<string, ApiProjectConfig>();
  private readonly dynamicRegistryFile: string;
  private dynamicBindings: DynamicProjectBinding[] = [];
  private readonly instances = new Map<string, ProjectApiServices>();
  private readonly now?: () => string;

  constructor(options: QaApiServicesOptions) {
    this.repoRoot = resolve(options.repoRoot);
    this.rootDir = resolve(options.rootDir);
    this.pipeline = options.pipeline;
    this.now = options.now;
    for (const project of options.projects) this.configs.set(project.project_id, project);
    this.dynamicRegistryFile = join(this.rootDir, 'projects', 'registry.json');
    this.loadDynamicProjects();
    const registry = new OpenCodeAgentRegistry(this.repoRoot);
    this.evaluation = new EvaluationService({
      rootDir: resolve(options.evaluationRootDir ?? join(this.rootDir, 'evaluation')),
      repoRoot: this.repoRoot,
      ...(options.agentsDir ? { agentsDir: options.agentsDir } : {}),
      ...(options.skillsDir ? { skillsDir: options.skillsDir } : {}),
      capabilities: () => registry.list(),
    });
  }

  projectIds(): string[] {
    return [...this.configs.keys()];
  }

  projectConfig(projectId: string): ApiProjectConfig | undefined {
    return this.configs.get(projectId);
  }

  project(projectId: string): ProjectApiServices {
    const config = this.configs.get(projectId);
    if (!config) throw new ApiError('NOT_FOUND', `Proyecto no configurado: ${projectId}`, 404);
    const existing = this.instances.get(projectId);
    if (existing) return existing;
    const created = new ProjectApiServices(config, {
      repoRoot: this.repoRoot,
      pipeline: this.pipeline,
      now: this.now,
      onPipelineLinked: (projectId, pipelineProjectId) => this.bindPipelineProject(projectId, pipelineProjectId),
    });
    this.instances.set(projectId, created);
    return created;
  }

  auditCenter(projectId: string): AuditService {
    const existing = this.auditCenters.get(projectId);
    if (existing) return existing;
    const project = this.project(projectId);
    const service = new AuditService({
      projectId,
      repoRoot: this.repoRoot,
      dataRoot: project.dataRoot,
      trace: project.trace,
      pipeline: project.pipeline,
      pipelineProjectId: project.config.pipeline_project_id,
      evaluation: this.evaluation,
      approvals: () => project.listApprovals({ limit: 1000 }).items as unknown as Array<Record<string, unknown>>,
      observabilityAlertsAvailable: () => true,
      now: this.now,
    });
    this.auditCenters.set(projectId, service);
    return service;
  }

  private loadDynamicProjects(): void {
    if (!existsSync(this.dynamicRegistryFile)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.dynamicRegistryFile, 'utf8')) as { projects?: DynamicProjectBinding[] };
      this.dynamicBindings = Array.isArray(parsed.projects) ? parsed.projects : [];
    } catch {
      try { writeFileSync(`${this.dynamicRegistryFile}.corrupt-${Date.now()}`, readFileSync(this.dynamicRegistryFile)); } catch { /* best effort */ }
      this.dynamicBindings = [];
    }
    for (const binding of this.dynamicBindings) {
      if (this.configs.has(binding.project_id)) continue;
      let context: ReturnType<typeof getProjectContext> | undefined;
      try { context = getProjectContext(binding.project_id); } catch { context = undefined; }
      this.configs.set(binding.project_id, {
        project_id: binding.project_id,
        name: context?.name ?? binding.project_id,
        description: context?.description,
        status: binding.status,
        data_root: join(this.rootDir, 'projects', safeSegment(binding.project_id)),
        ...(binding.pipeline_project_id ? { pipeline_project_id: binding.pipeline_project_id } : {}),
      });
    }
  }

  /** M-42.3: persiste pipeline_project_id en el binding de un proyecto dinamico. */
  private bindPipelineProject(projectId: string, pipelineProjectId: string): void {
    const binding = this.dynamicBindings.find((b) => b.project_id === projectId);
    if (!binding) return;
    binding.pipeline_project_id = pipelineProjectId;
    binding.updated_at = this.now?.() ?? new Date().toISOString();
    this.saveDynamicProjects();
  }

  private saveDynamicProjects(): void {
    const dir = join(this.rootDir, 'projects');
    mkdirSync(dir, { recursive: true });
    const temp = `${this.dynamicRegistryFile}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temp, JSON.stringify({ schema_version: 1, projects: this.dynamicBindings }, null, 2), 'utf8');
    try { renameSync(temp, this.dynamicRegistryFile); } catch { writeFileSync(this.dynamicRegistryFile, readFileSync(temp)); }
  }

  createDynamicProject(input: { project_id: string; name: string; description?: string }, actor: string): ProjectResource {
    const projectId = input.project_id.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/.test(projectId)) {
      throw new ApiError('VALIDATION_ERROR', 'project_id invalido (3..80, alfanumerico . _ -)', 400);
    }
    if (this.configs.has(projectId) || projectExists(projectId)) {
      throw new ApiError('CONFLICT', `Proyecto ya existe: ${projectId}`, 409);
    }
    if (input.name.trim().length < 2) throw new ApiError('VALIDATION_ERROR', 'name es obligatorio', 400);
    createProject(projectId, input.name.trim(), input.description ?? '', actor);
    const at = this.now?.() ?? new Date().toISOString();
    const binding: DynamicProjectBinding = {
      project_id: projectId, status: 'ACTIVE', created_at: at, updated_at: at, created_by: actor,
    };
    this.dynamicBindings.push(binding);
    this.saveDynamicProjects();
    this.configs.set(projectId, {
      project_id: projectId,
      name: input.name.trim(),
      description: input.description,
      status: 'ACTIVE',
      data_root: join(this.rootDir, 'projects', safeSegment(projectId)),
    });
    return this.project(projectId).projectResource();
  }

  updateDynamicProject(projectId: string, input: { name?: string; description?: string }, actor: string): ProjectResource {
    const binding = this.dynamicBindings.find((b) => b.project_id === projectId);
    if (!binding) throw new ApiError('CONFLICT', 'Solo se pueden editar proyectos dinamicos; los estaticos se configuran en el servidor', 409);
    if (input.name !== undefined && input.name.trim().length < 2) throw new ApiError('VALIDATION_ERROR', 'name invalido', 400);
    if (input.name !== undefined || input.description !== undefined) {
      updateProjectContext(projectId, {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
      });
    }
    binding.updated_at = this.now?.() ?? new Date().toISOString();
    this.saveDynamicProjects();
    const config = this.configs.get(projectId)!;
    if (input.name !== undefined) config.name = input.name.trim();
    if (input.description !== undefined) config.description = input.description;
    return this.project(projectId).projectResource();
  }

  archiveDynamicProject(projectId: string, actor: string): ProjectResource {
    const binding = this.dynamicBindings.find((b) => b.project_id === projectId);
    if (!binding) throw new ApiError('CONFLICT', 'Solo se pueden archivar proyectos dinamicos', 409);
    binding.status = 'ARCHIVED';
    binding.updated_at = this.now?.() ?? new Date().toISOString();
    this.saveDynamicProjects();
    this.configs.get(projectId)!.status = 'ARCHIVED';
    return this.project(projectId).projectResource();
  }

  listProjects(visibleProjectIds: string[] | '*', query: { limit?: number; offset?: number }): { items: ProjectResource[]; pagination: ApiPagination } {
    const ids = visibleProjectIds === '*' ? this.projectIds() : this.projectIds().filter((id) => visibleProjectIds.includes(id));
    const resources = ids.map((id) => this.project(id).projectResource());
    const page = paginate(resources, query.limit, query.offset);
    return { items: page.items, pagination: page.pagination };
  }
}
