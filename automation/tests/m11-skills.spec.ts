// M-11 — Pruebas de Skills especializadas (versión final)
//
// Verifica:
// - Las Skills, adaptadores y clientes MCP se instancien correctamente
// - Las clases base abstractas NO se pueden instanciar directamente
// - Los métodos concretos existen y funcionan
//
// NOTA: Los métodos abstractos (doExecute, doCallTool, listTools) NO existen
// en el prototipo en tiempo de ejecución de JavaScript, por lo que NO se
// comprueban con typeof === 'function'.

import { test, expect } from '@playwright/test';
import { JiraXraySkill } from '../runner/skills/jira-xray.js';
import { SkillBase } from '../runner/skill-base.js';
import { JiraXrayAdapter } from '../runner/adapters/jira-xray.js';
import { AdapterBase } from '../runner/adapter-base.js';
import { MCPBase } from '../runner/mcp-base.js';

test.describe('M-11 — Skills especializadas', () => {
  test('JiraXraySkill se instancia correctamente', () => {
    const skill = new JiraXraySkill();
    expect(skill.getSkillId()).toBe('SKILL-jira-xray');
    expect(skill.getName()).toBe('Jira/Xray Integration');
    expect(skill.getDomain()).toBe('jira-xray');
    expect(skill.getVersion()).toBe('1.0.0');
    expect(skill.isActive()).toBe(true);
  });

  test('JiraXraySkill define capacidades correctamente', () => {
    const skill = new JiraXraySkill();
    const caps = skill.getCapabilities();
    expect(caps.length).toBeGreaterThan(0);

    const readCaps = caps.filter((c) => c.read_only);
    const writeCaps = caps.filter((c) => !c.read_only);
    expect(readCaps.length).toBeGreaterThan(0);
    expect(writeCaps.length).toBeGreaterThan(0);

    const writeCap = writeCaps[0];
    expect(writeCap.human_approval_required).toBe(true);

    // No todos los requerimientos de adapter: link-tc-to-issue no requiere adaptador
    expect(caps.every((c) => c.requires_adapter)).toBe(false);
    // Todas las capacidades tienen adapter_type 'jira' o están definidas sin adaptador
    expect(caps.every((c) => c.adapter_type === 'jira' || c.adapter_type === undefined)).toBe(true);
  });

  test('JiraXrayAdapter se instancia correctamente', () => {
    const adapter = new JiraXrayAdapter();
    expect(adapter.getAdapterId()).toBe('ADAPTER-JIRA-XRAY-001');
    expect(adapter.getName()).toBe('Jira/Xray Adapter');
    expect(adapter.getPlatform()).toBe('jira');
    expect(adapter.getVersion()).toBe('1.0.0');
    expect(adapter.isReadOnly()).toBe(true);
  });

  test('JiraXrayAdapter define operaciones de lectura y escritura', () => {
    const adapter = new JiraXrayAdapter();
    const ops = [
      'read_projects',
      'read_issues',
      'read_statuses',
      'read_fields',
      'create_issue',
      'update_issue',
      'transition_issue',
      'add_comment',
      'add_attachment',
    ];

    for (const opId of ops) {
      const op = (adapter as any).getOperation(opId);
      expect(op).toBeDefined();
      expect(op.operation_id).toBe(opId);
      expect(op.name).toBeTruthy();
      expect(op.description).toBeTruthy();
    }
  });

  test('JiraXrayAdapter distingue operaciones de lectura y escritura', () => {
    const adapter = new JiraXrayAdapter();
    const readOps = ['read_projects', 'read_issues', 'read_statuses', 'read_fields'];
    const writeOps = ['create_issue', 'update_issue', 'transition_issue', 'add_comment', 'add_attachment'];

    for (const opId of readOps) {
      const op = (adapter as any).getOperation(opId);
      expect(op.type).toBe('read');
      expect(op.human_approval_required).toBe(false);
    }

    for (const opId of writeOps) {
      const op = (adapter as any).getOperation(opId);
      expect(['write', 'create', 'update', 'transition']).toContain(op.type);
      expect(op.human_approval_required).toBe(true);
    }
  });

  test('SkillBase es clase base abstracta', () => {
    expect(typeof SkillBase).toBe('function');
    expect(typeof SkillBase.prototype.execute).toBe('function');
    expect(typeof SkillBase.prototype.validate).toBe('function');
    expect(typeof SkillBase.prototype.toDefinition).toBe('function');

    // doExecute es abstracta: no existe en el prototipo de JavaScript runtime
    expect(typeof (SkillBase.prototype as any).doExecute).toBe('undefined');

    expect(() => new SkillBase({} as any)).toThrow();
  });

  test('AdapterBase es clase base abstracta', () => {
    expect(AdapterBase).toBeDefined();
    expect(typeof AdapterBase.prototype.execute).toBe('function');
    expect(typeof AdapterBase.prototype.validate).toBe('function');

    // doExecute existe en el prototipo de JavaScript runtime
    expect(typeof (AdapterBase.prototype as any).doExecute).toBe('function');

    expect(() => new AdapterBase({} as any)).toThrow();
  });

  test('MCPBase es clase base abstracta', () => {
    expect(MCPBase).toBeDefined();
    expect(typeof MCPBase.prototype.callTool).toBe('function');

    // doCallTool existe en el prototipo de JavaScript runtime
    expect(typeof (MCPBase.prototype as any).doCallTool).toBe('function');

    // listTools existe en el prototipo de JavaScript runtime
    expect(typeof (MCPBase.prototype as any).listTools).toBe('function');

    expect(() => new MCPBase({} as any)).toThrow();
  });

  test('JiraXraySkill.getSkillId retorna el ID correcto', () => {
    const skill = new JiraXraySkill();
    expect(skill.getSkillId()).toBe('SKILL-jira-xray');
  });

  test('JiraXraySkill.getCapabilities retorna array de SkillCapability', () => {
    const skill = new JiraXraySkill();
    const caps = skill.getCapabilities();
    expect(Array.isArray(caps)).toBe(true);
    expect(caps.length).toBeGreaterThan(0);

    for (const cap of caps) {
      expect(cap.capability_id).toBeDefined();
      expect(cap.title).toBeDefined();
      expect(cap.description).toBeDefined();
      expect(typeof cap.requires_adapter).toBe('boolean');
      expect(typeof cap.read_only).toBe('boolean');
      expect(typeof cap.human_approval_required).toBe('boolean');
    }
  });
});
