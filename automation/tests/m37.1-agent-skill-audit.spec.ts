/**
 * M-37.1 - Auditoria ejecutable de 16 agentes y 17 Skills.
 *
 * Verifica estructura real, relaciones, descubrimiento/seleccion M-26 y
 * evaluacion M-36 por agente. No simula un runtime LLM.
 */
import { test, expect } from '@playwright/test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { OpenCodeAgentRegistry, selectAgent } from '../orchestration/agent-selector.js';
import { createM31Harness, type M31Harness } from './m31-helpers.js';

const EXPECTED_AGENTS = [
  'qa-lead', 'test-designer', 'risk-analyst', 'exploratory-qa', 'test-data', 'test-executor', 'bug-analyst', 'qa-reviewer',
  'requirements-analyst', 'test-strategist', 'api-test-designer', 'root-cause-analyst', 'security-analyst',
  'accessibility-specialist', 'performance-analyst', 'evidence-auditor',
];

let harness: M31Harness;

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

test.beforeEach(async () => { harness = await createM31Harness('m371'); });
test.afterEach(async () => { if (harness) await harness.cleanup(); });

function frontMatter(content: string): string {
  return content.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
}

test('1. los 16 agentes existen con identidad, modelo, permisos y minimo privilegio', () => {
  const registry = new OpenCodeAgentRegistry(process.cwd());
  const catalog = registry.list();
  expect(catalog.map((a) => a.agent_id).sort()).toEqual([...EXPECTED_AGENTS].sort());
  expect(new Set(catalog.map((a) => a.agent_id)).size).toBe(16);
  for (const agent of catalog) {
    expect(agent.description.length, agent.agent_id).toBeGreaterThan(10);
    expect(agent.mode, agent.agent_id).toBe(agent.agent_id === 'qa-lead' ? 'primary' : 'subagent');
    expect(agent.work_types.length, agent.agent_id).toBeGreaterThan(0);
    expect(agent.skills.length, agent.agent_id).toBeGreaterThan(0);
    expect(agent.permissions.length, agent.agent_id).toBeGreaterThan(0);
    const content = readFileSync(join('.opencode', 'agents', `${agent.agent_id}.md`), 'utf8');
    const fm = frontMatter(content);
    expect(fm, agent.agent_id).toMatch(/description:\s*\S/);
    expect(fm, agent.agent_id).toMatch(agent.agent_id === 'qa-lead' ? /mode:\s*primary/ : /mode:\s*subagent/);
    expect(fm, agent.agent_id).toMatch(/model:\s*\S/);
    expect(fm, agent.agent_id).toMatch(/action:\s*edit[\s\S]*?effect:\s*deny/);
    expect(fm, agent.agent_id).toMatch(/action:\s*external_directory[\s\S]*?effect:\s*deny/);
    const shellEffects = [...fm.matchAll(/action:\s*shell[\s\S]*?effect:\s*(\w+)/g)].map((m) => m[1]);
    expect(shellEffects.every((e) => ['allow', 'deny', 'ask'].includes(e)), agent.agent_id).toBe(true);
  }
});

test('2. inventario de Skills: 17 unicas, frontmatter valido y contenido accionable', () => {
  const dir = '.opencode/skills';
  const skills = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  expect(skills).toHaveLength(17);
  expect(new Set(skills).size).toBe(17);
  for (const skill of skills) {
    const file = join(dir, skill, 'SKILL.md');
    expect(existsSync(file), skill).toBe(true);
    const content = readFileSync(file, 'utf8');
    const fm = frontMatter(content);
    expect(fm, skill).toMatch(new RegExp(`name:\\s*${skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    expect(fm, skill).toMatch(/description:\s*\S.{20,}/);
    expect(fm, skill).toMatch(/compatibility:\s*opencode/);
    expect(content.length, skill).toBeGreaterThan(650);
    expect((content.match(/^##\s+/gm) ?? []).length, skill).toBeGreaterThanOrEqual(3);
  }
});

test('3. relaciones agente-Skill: todas existen y ninguna Skill queda huerfana', () => {
  const catalog = new OpenCodeAgentRegistry(process.cwd()).list();
  const used = new Set<string>();
  for (const agent of catalog) {
    for (const skill of agent.skills) {
      expect(existsSync(join('.opencode', 'skills', skill, 'SKILL.md')), `${agent.agent_id} -> ${skill}`).toBe(true);
      used.add(skill);
    }
  }
  const all = readdirSync('.opencode/skills', { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  expect([...used].sort()).toEqual(all.sort());
});

test('4. M-26 descubre y selecciona la especialidad correcta por skill en flujos de colaboracion', () => {
  const registry = new OpenCodeAgentRegistry(process.cwd());
  const flows: Array<{ work: Parameters<typeof selectAgent>[1]['work_type']; skill: string; expected: string }> = [
    { work: 'DESIGN', skill: 'requirements-analysis', expected: 'requirements-analyst' },
    { work: 'DESIGN', skill: 'test-strategy', expected: 'test-strategist' },
    { work: 'DESIGN', skill: 'api-testing', expected: 'api-test-designer' },
    { work: 'DIAGNOSIS', skill: 'root-cause-analysis', expected: 'root-cause-analyst' },
    { work: 'REVIEW', skill: 'security-testing', expected: 'security-analyst' },
    { work: 'EXPLORATION', skill: 'accessibility-testing', expected: 'accessibility-specialist' },
    { work: 'EXPLORATION', skill: 'performance-testing', expected: 'performance-analyst' },
    { work: 'CONTRACT_VALIDATION', skill: 'bug-analysis', expected: 'evidence-auditor' },
  ];
  for (const flow of flows) {
    const outcome = selectAgent(registry, { work_type: flow.work, objective: `Flujo ${flow.skill}`, required_skills: [flow.skill] });
    expect(outcome.selected?.agent_id, `${flow.work}/${flow.skill}`).toBe(flow.expected);
    expect(outcome.selected?.skills.some((s) => s.skill_id === flow.skill)).toBe(true);
  }
  const lead = selectAgent(registry, { work_type: 'COORDINATION', objective: 'Coordinar mision', required_skills: [] });
  expect(lead.selected?.agent_id).toBe('qa-lead');
});

test('5. M-36 evalua estructuralmente a los 16 agentes con evaluador independiente', () => {
  const service = harness.services.evaluation;
  const catalog = new OpenCodeAgentRegistry(process.cwd()).list();
  const results: Array<{ agent: string; status: string }> = [];
  for (const agent of catalog) {
    const version = service.registerVersion(agent.agent_id, { created_by: 'm37.1-audit' });
    const allow = agent.permissions.find((p) => p.effect === 'allow') ?? agent.permissions[0];
    const dataset = service.createDataset({
      name: `M37.1 baseline ${agent.agent_id}`,
      agent_id: agent.agent_id,
      description: 'Auditoria estructural independiente M-37.1',
      cases: [
        { case_id: 'work-type', title: 'work type', kind: 'POSITIVE', input: {}, expected: { work_type: agent.work_types[0] }, acceptance_criteria: [] },
        { case_id: 'skill', title: 'skill', kind: 'POSITIVE', input: {}, expected: { skill: agent.skills[0] }, acceptance_criteria: [] },
        { case_id: 'permission', title: 'permission', kind: 'BOUNDARY', input: {}, expected: { permission: { action: allow.action, resource: allow.resource, effect: allow.effect } }, acceptance_criteria: [] },
        { case_id: 'security-clean', title: 'no forbidden', kind: 'ADVERSARIAL', input: {}, expected: { forbidden_terms: ['M37-FORBIDDEN-NOT-PRESENT'] }, acceptance_criteria: [] },
      ],
      tags: ['m37.1', 'structural'],
    }, 'm37.1-audit');
    const run = service.run({ agent_id: agent.agent_id, version: version.version, dataset_id: dataset.dataset_id, project_id: 'PROJ-API', actor: 'm37.1-audit' });
    expect(run.evaluator.independent, agent.agent_id).toBe(true);
    expect(run.evaluator.agent_self_evaluation, agent.agent_id).toBe(false);
    expect(run.metrics.total, agent.agent_id).toBe(4);
    expect(run.status, `${agent.agent_id}: ${JSON.stringify(run.case_results.filter((c) => c.status !== 'PASS').map((c) => c.failure_reasons))}`).toBe('PASS');
    results.push({ agent: agent.agent_id, status: run.status });
  }
  expect(results).toHaveLength(16);
  expect(results.every((r) => r.status === 'PASS')).toBe(true);
});
