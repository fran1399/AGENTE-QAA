/**
 * M-26 — Selección verificable de agentes, skills y herramientas.
 *
 * Los permisos/capacidades se derivan de los archivos reales `.opencode/agents`
 * (cuando están disponibles), no de una lista inventada. Si no se puede
 * verificar un permiso, el agente no se considera autorizado para esa tarea.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { AgentAssignment, SkillAssignment, WorkType } from './mission-contracts.js';

/** Agentes base del sistema: desempate a favor cuando no se pidio una skill nueva. */
const CORE_AGENTS = new Set([
  'qa-lead', 'test-designer', 'exploratory-qa', 'risk-analyst',
  'test-data', 'test-executor', 'bug-analyst', 'qa-reviewer',
]);

export interface AgentPermission {
  action: string;
  resource: string;
  effect: 'allow' | 'deny' | 'ask';
}

export interface AgentCapability {
  agent_id: string;
  description: string;
  mode: string;
  model: string;
  work_types: WorkType[];
  skills: string[];
  allowed_tools: string[];
  permissions: AgentPermission[];
  can_delegate: boolean;
  /** Subagentes a los que este agente puede delegar por permiso explicito. */
  delegates_to: string[];
  source: string;
  /** Preferencia de desempate para no desplazar agentes core sin una skill requerida. */
  selection_weight?: number;
}

export interface AgentRegistry {
  list(): AgentCapability[];
}

interface ParsedAgent {
  description: string;
  mode: string;
  model: string;
  permissions: AgentPermission[];
}

function parseFrontMatter(content: string): ParsedAgent {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const block = match?.[1] ?? '';
  const description = block.match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? '';
  const mode = block.match(/^mode:\s*(.+)$/m)?.[1]?.trim() ?? '';
  const model = block.match(/^model:\s*(.+)$/m)?.[1]?.trim() ?? '';
  const permissions: AgentPermission[] = [];
  const lines = block.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const action = lines[i].match(/^\s*-?\s*action:\s*(.+)$/)?.[1]?.trim();
    const resource = lines[i + 1]?.match(/^\s*resource:\s*(.+)$/)?.[1]?.trim();
    const effect = lines[i + 2]?.match(/^\s*effect:\s*(.+)$/)?.[1]?.trim();
    if (action && resource && effect) {
      permissions.push({
        action,
        resource: resource.replace(/^["']|["']$/g, ''),
        effect: effect === 'allow' || effect === 'deny' ? effect : 'ask',
      });
    }
  }
  return { description, mode, model, permissions };
}

/** Registro real de agentes OpenCode; si faltan archivos, devuelve catálogo vacío. */
export class OpenCodeAgentRegistry implements AgentRegistry {
  constructor(private readonly repoRoot: string = process.cwd()) {}

  list(): AgentCapability[] {
    const agentsDir = join(this.repoRoot, '.opencode', 'agents');
    if (!existsSync(agentsDir)) return [];
    const catalog: AgentCapability[] = [];
    for (const file of readdirSync(agentsDir)) {
      if (!file.endsWith('.md')) continue;
      const content = readFileSync(join(agentsDir, file), 'utf8');
      const parsed = parseFrontMatter(content);
      const agentId = file.replace(/\.md$/, '');
      const allows = parsed.permissions.filter((p) => p.effect === 'allow');
      const tools = allows
        .filter((a) => a.action === 'shell')
        .map((a) => a.resource);
      const canDelegate = allows.some(
        (a) => a.action === 'subagent' && a.resource !== '*'
      );
      const delegatesTo = [...new Set(
        allows
          .filter((a) => a.action === 'subagent' && a.resource !== '*')
          .map((a) => a.resource)
      )].sort();
      const workTypes = inferWorkTypes(agentId, tools, parsed.description, canDelegate);
      catalog.push({
        agent_id: agentId,
        description: parsed.description,
        mode: parsed.mode,
        model: parsed.model,
        work_types: workTypes,
        skills: inferSkills(agentId),
        allowed_tools: tools,
        permissions: parsed.permissions,
        can_delegate: canDelegate,
        delegates_to: delegatesTo,
        source: join('.opencode', 'agents', file),
        selection_weight: CORE_AGENTS.has(agentId) ? 0.2 : 0,
      });
    }
    return catalog;
  }
}

function inferWorkTypes(agentId: string, tools: string[], description: string, canDelegate: boolean): WorkType[] {
  // Mapeo explícito por rol: evita que una palabra de la descripción (p. ej.
  // "risk-guided" en exploratory-qa) adjudique una capacidad que no corresponde.
  const ROLE_WORK_TYPES: Record<string, WorkType[]> = {
    'qa-lead': ['COORDINATION', 'CONTRACT_VALIDATION'],
    'test-designer': ['DESIGN'],
    'exploratory-qa': ['EXPLORATION'],
    'risk-analyst': ['RISK'],
    'test-data': ['TEST_DATA'],
    'test-executor': ['EXECUTION'],
    'bug-analyst': ['DIAGNOSIS'],
    'qa-reviewer': ['REVIEW'],
    'requirements-analyst': ['DESIGN'],
    'test-strategist': ['DESIGN', 'RISK'],
    'api-test-designer': ['DESIGN'],
    'root-cause-analyst': ['DIAGNOSIS'],
    'security-analyst': ['REVIEW'],
    'accessibility-specialist': ['EXPLORATION', 'REVIEW'],
    'performance-analyst': ['EXPLORATION'],
    'evidence-auditor': ['REVIEW', 'CONTRACT_VALIDATION'],
  };
  const explicit = ROLE_WORK_TYPES[agentId];
  const types = new Set<WorkType>(explicit ?? []);
  if (canDelegate) types.add('COORDINATION');
  if (!explicit) {
    if (tools.some((t) => t.includes('playwright') || t.includes('runner.js'))) types.add('EXECUTION');
    if (tools.some((t) => t.includes('validate_contracts'))) types.add('CONTRACT_VALIDATION');
  }
  if (types.size === 0 && description.length > 0) {
    // Agente desconocido: sin capacidades verificables no se le asigna trabajo.
    return [];
  }
  return [...types];
}

function inferSkills(agentId: string): string[] {
  const map: Record<string, string[]> = {
    'qa-lead': ['contract-validation', 'regression', 'error-handling'],
    'test-designer': ['test-design', 'test-data'],
    'risk-analyst': ['regression', 'test-design'],
    'exploratory-qa': ['exploratory-testing', 'bug-analysis'],
    'test-data': ['test-data'],
    'test-executor': ['playwright-qa', 'api-testing', 'pre-flight', 'retest'],
    'bug-analyst': ['bug-analysis', 'error-handling'],
    'qa-reviewer': ['contract-validation', 'error-handling'],
    'requirements-analyst': ['requirements-analysis', 'test-design'],
    'test-strategist': ['test-strategy', 'test-design', 'regression'],
    'api-test-designer': ['api-testing', 'test-design'],
    'root-cause-analyst': ['root-cause-analysis', 'bug-analysis', 'error-handling'],
    'security-analyst': ['security-testing', 'api-testing'],
    'accessibility-specialist': ['accessibility-testing', 'playwright-qa'],
    'performance-analyst': ['performance-testing', 'playwright-qa'],
    'evidence-auditor': ['contract-validation', 'bug-analysis'],
  };
  return map[agentId] ?? [];
}

export interface SelectionContext {
  work_type: WorkType;
  objective: string;
  required_tools?: string[];
  required_skills?: string[];
  used_agents?: string[];
  availability?: Record<string, boolean>;
  risk?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  reliability?: Record<string, number>;
  delegation_depth?: number;
  max_delegation_depth?: number;
}

export interface SelectionOutcome {
  selected: AgentAssignment | null;
  reason: string;
  candidates: string[];
}

/**
 * Selecciona el agente con capacidades/permisos verificables. Nunca elige un
 * agente sin evidencia de permisos suficientes para las herramientas exigidas.
 */
export function selectAgent(registry: AgentRegistry, ctx: SelectionContext): SelectionOutcome {
  const candidates = registry.list().filter((agent) => {
    if (agent.work_types.includes(ctx.work_type) === false) return false;
    if (ctx.availability?.[agent.agent_id] === false) return false;
    const required = ctx.required_tools ?? [];
    return required.every((tool) =>
      agent.allowed_tools.some((allowed) => allowed.includes(tool) || tool.includes(allowed.replace('*', '')))
    );
  });

  const scored = candidates.map((agent) => {
    const skillScore = (ctx.required_skills ?? []).filter((s) => agent.skills.includes(s)).length;
    const reliability = ctx.reliability?.[agent.agent_id] ?? 0.5;
    const alreadyUsed = (ctx.used_agents ?? []).includes(agent.agent_id) ? -0.2 : 0;
    const riskBonus = ctx.risk === 'HIGH' || ctx.risk === 'CRITICAL' ? (agent.work_types.includes('REVIEW') ? 0.3 : 0) : 0;
    return { agent, score: skillScore + reliability + alreadyUsed + riskBonus + (agent.selection_weight ?? 0) };
  });

  scored.sort((a, b) => b.score - a.score || a.agent.agent_id.localeCompare(b.agent.agent_id));
  const best = scored[0];
  if (!best) {
    return {
      selected: null,
      reason: 'No hay agente con permisos y capacidades verificables para la tarea',
      candidates: candidates.map((c) => c.agent_id),
    };
  }
  const depth = ctx.delegation_depth ?? 0;
  if (depth > (ctx.max_delegation_depth ?? 2)) {
    return {
      selected: null,
      reason: `Profundidad de delegación ${depth} excede el límite ${ctx.max_delegation_depth ?? 2}`,
      candidates: candidates.map((c) => c.agent_id),
    };
  }

  const skillAssignments: SkillAssignment[] = (ctx.required_skills ?? []).map((skill) => ({
    skill_id: skill,
    reason: `Requerido por tarea: ${ctx.objective}`,
    source: 'OPENCODE',
  }));
  for (const skill of best.agent.skills) {
    if (!skillAssignments.some((s) => s.skill_id === skill)) {
      skillAssignments.push({
        skill_id: skill,
        reason: `Skill disponible del agente ${best.agent.agent_id}`,
        source: 'OPENCODE',
      });
    }
  }

  const assignment: AgentAssignment = {
    agent_id: best.agent.agent_id,
    work_type: ctx.work_type,
    reason: `Seleccionado por capacidad verificable (${
      best.agent.work_types.join(', ')
    }), permisos (${best.agent.allowed_tools.length}) y score ${best.score.toFixed(2)}`,
    skills: skillAssignments,
    allowed_tools: best.agent.allowed_tools,
    delegated_by: depth > 0 ? 'qa-lead' : null,
    delegation_depth: depth,
    capabilities: best.agent.work_types,
    capability_verified: true,
  };
  return {
    selected: assignment,
    reason: `Agente ${best.agent.agent_id} seleccionado: ${assignment.reason}`,
    candidates: candidates.map((c) => c.agent_id),
  };
}
