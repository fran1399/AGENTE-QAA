// M-10 — Contexto global de AGENTE-QAA.
//
// El contexto global contiene la arquitectura, agentes, contratos, reglas y
// funcionamiento general del sistema. Es independiente de cualquier proyecto
// en particular y se comparte entre todos los proyectos.
//
// Diseño:
//   - Nunca contiene información específica de un proyecto (baselines, stores,
//     reglas de negocio, historias de usuario, etc.).
//   - Es de solo lectura para las operaciones de proyecto; los proyectos no
//     pueden modificar el contexto global.
//   - Proporciona los contratos y capacidades base que los proyectos heredan.

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';

export interface AgentDefinition {
  agent_id: string;
  name: string;
  role: 'qa-lead' | 'test-designer' | 'exploratory-qa' | 'risk-analyst' | 'test-data' | 'test-executor' | 'bug-analyst' | 'qa-reviewer';
  capabilities: string[];
  model: string;
  active: boolean;
}

export interface SkillReference {
  skill_id: string;
  domain: string;
  version: string;
  active: boolean;
}

export interface GlobalContext {
  version: string;
  agents: AgentDefinition[];
  skills: SkillReference[];
  contracts: string[]; // IDs de contratos M-01 disponibles
  supported_platforms: string[];
  supported_browsers: string[];
  default_screenshot_policy: 'on' | 'only-on-failure';
  m07_enabled: boolean;
  m08_enabled: boolean;
  m09_enabled: boolean;
  m10_enabled: boolean;
  m11_enabled: boolean;
  created_at: string;
  updated_at: string;
}

const GLOBAL_CONTEXT_PATH = 'automation/.global-context.json';

export function getGlobalContextPath(): string {
  return resolve(process.cwd(), GLOBAL_CONTEXT_PATH);
}

/**
 * Lee el contexto global. Si no existe, crea uno por defecto basado en la
 * instalación actual de AGENTE-QAA.
 */
export function loadGlobalContext(): GlobalContext {
  const path = getGlobalContextPath();
  if (!existsSync(path)) {
    return createDefaultGlobalContext();
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as GlobalContext;
  } catch {
    return createDefaultGlobalContext();
  }
}

/**
 * Crea el contexto global por defecto basado en M-01 a M-09 implementados.
 */
export function createDefaultGlobalContext(): GlobalContext {
  const now = new Date().toISOString();
  return {
    version: '1.17.0-core',
    agents: [
      { agent_id: 'AGENT-qa-lead', name: 'QA Lead', role: 'qa-lead', capabilities: ['orchestration', 'coordination', 'final_decision'], model: 'opencode/nemotron-3.5-super-vl-free', active: true },
      { agent_id: 'AGENT-test-designer', name: 'Test Designer', role: 'test-designer', capabilities: ['test_design', 'coverage', 'traceability'], model: 'opencode/nemotron-3.5-super-vl-free', active: true },
      { agent_id: 'AGENT-exploratory-qa', name: 'Exploratory QA', role: 'exploratory-qa', capabilities: ['exploratory_testing', 'risk_guided_hypotheses'], model: 'opencode/mimo-v2.6-flash-free', active: true },
      { agent_id: 'AGENT-risk-analyst', name: 'Risk Analyst', role: 'risk-analyst', capabilities: ['risk_identification', 'assessment', 'prioritization'], model: 'opencode/nemotron-3.5-super-vl-free', active: true },
      { agent_id: 'AGENT-test-executor', name: 'Test Executor', role: 'test-executor', capabilities: ['controlled_execution', 'evidence_capture', 'pre_flight'], model: 'opencode/nemotron-3.5-super-vl-free', active: true },
      { agent_id: 'AGENT-test-data', name: 'Test Data', role: 'test-data', capabilities: ['test_data_identification', 'validation', 'traceability'], model: 'opencode/nemotron-3.5-super-vl-free', active: true },
      { agent_id: 'AGENT-bug-analyst', name: 'Bug Analyst', role: 'bug-analyst', capabilities: ['failure_analysis', 'classification', 'reproducibility'], model: 'opencode/nemotron-3.5-super-vl-free', active: true },
      { agent_id: 'AGENT-qa-reviewer', name: 'QA Reviewer', role: 'qa-reviewer', capabilities: ['independent_review', 'challenge_conclusions'], model: 'opencode/nemotron-3.5-super-vl-free', active: true }
    ],
    skills: [
      { skill_id: 'SKILL-playwright-qa', domain: 'playwright', version: '1.0.0', active: true },
      { skill_id: 'SKILL-api-testing', domain: 'api', version: '1.0.0', active: true },
      { skill_id: 'SKILL-contract-validation', domain: 'contracts', version: '1.0.0', active: true },
      { skill_id: 'SKILL-pre-flight', domain: 'preflight', version: '1.0.0', active: true },
      { skill_id: 'SKILL-error-handling', domain: 'errors', version: '1.0.0', active: true },
      { skill_id: 'SKILL-exploratory-testing', domain: 'exploratory', version: '1.0.0', active: true },
      { skill_id: 'SKILL-regression', domain: 'regression', version: '1.0.0', active: true },
      { skill_id: 'SKILL-retest', domain: 'retest', version: '1.0.0', active: true },
      { skill_id: 'SKILL-test-data', domain: 'test_data', version: '1.0.0', active: true },
      { skill_id: 'SKILL-test-design', domain: 'test_design', version: '1.0.0', active: true },
      { skill_id: 'SKILL-bug-analysis', domain: 'bug_analysis', version: '1.0.0', active: true },
      { skill_id: 'SKILL-report', domain: 'reporting', version: '1.0.0', active: true }
    ],
    contracts: ['execution-report', 'execution-trace', 'pre-flight-record', 'data-verification', 'auto-heal-record', 'bug-record', 'failure-classification', 'test-case', 'test-data-record', 'test-result', 'qa-report-model', 'lead-consolidation-report', 'reviewer-verdict', 'memory-record', 'exploratory-finding', 'project-context', 'project-registry', 'skill-definition', 'platform-adapter', 'jira-integration'],
    supported_platforms: ['web', 'pwa', 'api', 'hybrid', 'native', 'static'],
    supported_browsers: ['chromium', 'firefox', 'webkit'],
    default_screenshot_policy: 'only-on-failure',
    m07_enabled: true,
    m08_enabled: true,
    m09_enabled: true,
    m10_enabled: true,
    m11_enabled: true,
    created_at: now,
    updated_at: now
  };
}

export function saveGlobalContext(context: GlobalContext): void {
  const path = getGlobalContextPath();
  mkdirSync(dirname(path), { recursive: true });
  context.updated_at = new Date().toISOString();
  writeFileSync(path, JSON.stringify(context, null, 2), 'utf8');
}

/**
 * Verifica si una capacidad M-X está habilitada globalmente.
 */
export function isModuleEnabled(context: GlobalContext, module: 'm07' | 'm08' | 'm09' | 'm10' | 'm11'): boolean {
  const key = `${module}_enabled` as keyof GlobalContext;
  return context[key] === true;
}
