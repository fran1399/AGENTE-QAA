// M-10 — Pruebas de aislamiento de contexto de proyecto.
//
// Verifica que cada proyecto tenga su propio contexto operativo, aislando
// baselines, evidencias, reportes y stores entre proyectos.

import { test, expect } from '@playwright/test';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createProject,
  getProjectContext,
  updateProjectContext,
  deleteProject,
  projectExists,
  projectContextPath,
  listProjects,
  getProjectBaselinesDir,
  getProjectStoresDir,
  getProjectEvidenceDir,
  getProjectReportsDir,
} from '../runner/project-context.js';
import {
  loadRegistry,
  saveRegistry,
  registerProject,
  unregisterProject,
  getActiveProjectId,
  setActiveProject,
  hasActiveProject,
  listRegisteredProjects,
} from '../runner/project-registry.js';
import { loadGlobalContext, isModuleEnabled } from '../runner/global-context.js';
import { rmSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';

const TEST_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.projects', 'test-isolation');

function cleanAllProjects() {
  if (existsSync(TEST_DIR)) {
    rmSync(TEST_DIR, { recursive: true, force: true });
  }
  mkdirSync(TEST_DIR, { recursive: true });
}

let testCounter = 0;
function uniqueProjectId(prefix = 'PROJ-TEST') {
  testCounter++;
  return `${prefix}-${testCounter}-${Date.now().toString().slice(-6)}`;
}

test.describe.serial('M-10 — Aislamiento de contexto por proyecto', () => {
  test.beforeEach(() => {
    cleanAllProjects();
  });

  test.afterEach(() => {
    cleanAllProjects();
  });

  test('createProject crea contexto aislado con todos los directorios', () => {
    const pid = uniqueProjectId();
    const ctx = createProject(
      pid,
      'Proyecto de Prueba 001',
      'Proyecto para pruebas de aislamiento',
      'tester',
      {
        architecture: { platform: 'web', technologies: ['React'], adapters: ['playwright'] },
        m08_settings: { enabled: true, threshold: 3, baselines_path: '', generate_diff: true },
        m09_settings: { enabled: true, rules: ['image-alt'], manual_review_required: ['color-contrast'] },
      }
    );

    expect(ctx.project_id).toBe(pid);
    expect(ctx.name).toBe('Proyecto de Prueba 001');
    expect(ctx.description).toBe('Proyecto para pruebas de aislamiento');
    expect(ctx.active).toBe(true);
    expect(ctx.m08_settings.enabled).toBe(true);
    expect(ctx.m09_settings.enabled).toBe(true);
    expect(ctx.m08_settings.threshold).toBe(3);
    expect(ctx.m09_settings.rules).toContain('image-alt');

    // Verificar directorios creados
    expect(existsSync(getProjectBaselinesDir(pid))).toBe(true);
    expect(existsSync(getProjectStoresDir(pid))).toBe(true);
    expect(existsSync(getProjectEvidenceDir(pid))).toBe(true);
    expect(existsSync(getProjectReportsDir(pid))).toBe(true);

    // Verificar archivo de contexto
    const ctxFile = projectContextPath(pid);
    expect(existsSync(ctxFile)).toBe(true);
    const saved = JSON.parse(readFileSync(ctxFile, 'utf8'));
    expect(saved.project_id).toBe(pid);
    expect(saved.name).toBe('Proyecto de Prueba 001');
  });

  test('getProjectContext recupera contexto existente', () => {
    const pid = uniqueProjectId();
    createProject(pid, 'Proyecto 002', 'Desc', 'tester');

    const loaded = getProjectContext(pid);
    expect(loaded.project_id).toBe(pid);
    expect(loaded.name).toBe('Proyecto 002');
    expect(loaded.description).toBe('Desc');
    expect(loaded.active).toBe(true);
  });

  test('getProjectContext lanza error si proyecto no existe', () => {
    expect(() => getProjectContext('PROJ-NOEXIST')).toThrow(/no encontrado/i);
  });

  test('projectExists detecta proyectos existentes y no existentes', () => {
    const pid = uniqueProjectId();
    createProject(pid, 'Proyecto 003', 'Desc', 'tester');

    expect(projectExists(pid)).toBe(true);
    expect(projectExists('PROJ-NOEXIST')).toBe(false);
  });

  test('updateProjectContext actualiza campos existentes', () => {
    const pid = uniqueProjectId();
    createProject(pid, 'Proyecto 004', 'Desc original', 'tester');

    const updated = updateProjectContext(pid, {
      name: 'Proyecto 004 Actualizado',
      description: 'Desc actualizada',
    });

    expect(updated.name).toBe('Proyecto 004 Actualizado');
    expect(updated.description).toBe('Desc actualizada');
    expect(updated.project_id).toBe(pid);
    expect(updated.updated_at).not.toBe(updated.created_at);

    // Verificar persistencia
    const reloaded = getProjectContext(pid);
    expect(reloaded.name).toBe('Proyecto 004 Actualizado');
    expect(reloaded.description).toBe('Desc actualizada');
  });

  test('updateProjectContext lanza error si proyecto no existe', () => {
    expect(() => updateProjectContext('PROJ-NOEXIST', { name: 'Nuevo' })).toThrow(
      /no existe/i
    );
  });

  test('deleteProject elimina proyecto y sus directorios', () => {
    const pid = uniqueProjectId();
    createProject(pid, 'Proyecto 005', 'Desc', 'tester');

    // Verificar que existen los directorios
    expect(existsSync(getProjectBaselinesDir(pid))).toBe(true);
    expect(existsSync(getProjectStoresDir(pid))).toBe(true);
    expect(existsSync(getProjectEvidenceDir(pid))).toBe(true);
    expect(existsSync(getProjectReportsDir(pid))).toBe(true);

    deleteProject(pid);

    // Verificar que todo fue eliminado
    expect(projectExists(pid)).toBe(false);
    expect(existsSync(getProjectBaselinesDir(pid))).toBe(false);
    expect(existsSync(getProjectStoresDir(pid))).toBe(false);
    expect(existsSync(getProjectEvidenceDir(pid))).toBe(false);
    expect(existsSync(getProjectReportsDir(pid))).toBe(false);
  });

  test('listProjects lista todos los proyectos creados', () => {
    const pid1 = uniqueProjectId();
    const pid2 = uniqueProjectId();
    createProject(pid1, 'Proyecto 006', 'Desc 1', 'tester');
    createProject(pid2, 'Proyecto 007', 'Desc 2', 'tester');

    const projects = listProjects();
    const ids = projects.map((p) => p.project_id);
    expect(ids).toContain(pid1);
    expect(ids).toContain(pid2);
    expect(projects.length).toBeGreaterThanOrEqual(2);
  });

  test('registro de proyectos: registrar y listar', () => {
    const registry = loadRegistry();
    registry.projects = [];
    registry.active_project_id = null;
    saveRegistry(registry);

    const pid1 = uniqueProjectId();
    const pid2 = uniqueProjectId();
    registerProject(pid1, 'Proyecto Reg 001', 'automation/.projects/PROJ-REG-001/context.json');
    registerProject(pid2, 'Proyecto Reg 002', 'automation/.projects/PROJ-REG-002/context.json');

    const reg = loadRegistry();
    expect(reg.projects.length).toBe(2);
    expect(reg.projects.map((p) => p.project_id)).toContain(pid1);
    expect(reg.projects.map((p) => p.project_id)).toContain(pid2);

    // Verificar que setActiveProject funciona
    setActiveProject(pid1);
    expect(getActiveProjectId()).toBe(pid1);
    expect(hasActiveProject()).toBe(true);

    setActiveProject(pid2);
    expect(getActiveProjectId()).toBe(pid2);

    // Unregister
    unregisterProject(pid1);
    const reg2 = loadRegistry();
    expect(reg2.projects.length).toBe(1);
    expect(reg2.projects.map((p) => p.project_id)).not.toContain(pid1);
    expect(getActiveProjectId()).toBe(pid2); // El activo sigue siendo el otro
  });

  test('listRegisteredProjects lista proyectos registrados', () => {
    const registry = loadRegistry();
    registry.projects = [];
    registry.active_project_id = null;
    saveRegistry(registry);

    const pid1 = uniqueProjectId();
    const pid2 = uniqueProjectId();
    registerProject(pid1, 'Proyecto List 001', 'automation/.projects/PROJ-LIST-001/context.json');
    registerProject(pid2, 'Proyecto List 002', 'automation/.projects/PROJ-LIST-002/context.json');

    const list = listRegisteredProjects();
    expect(list.length).toBe(2);
    expect(list.map((p) => p.project_id)).toContain(pid1);
    expect(list.map((p) => p.project_id)).toContain(pid2);
  });

  test('contexto global es independiente de proyectos', () => {
    const globalCtx = loadGlobalContext();
    expect(globalCtx.version).toBe('1.17.0-core');
    expect(globalCtx.agents.length).toBeGreaterThan(0);
    expect(globalCtx.supported_browsers).toContain('chromium');
    expect(globalCtx.supported_browsers).toContain('firefox');
    expect(globalCtx.supported_browsers).toContain('webkit');
    expect(isModuleEnabled(globalCtx, 'm07')).toBe(true);
    expect(isModuleEnabled(globalCtx, 'm08')).toBe(true);
    expect(isModuleEnabled(globalCtx, 'm09')).toBe(true);
    expect(isModuleEnabled(globalCtx, 'm10')).toBe(true);
    expect(isModuleEnabled(globalCtx, 'm11')).toBe(true);
  });

  test('aislamiento: dos proyectos tienen directorios independientes', () => {
    const pid1 = uniqueProjectId();
    const pid2 = uniqueProjectId();
    createProject(pid1, 'Proyecto Iso 001', 'Desc 1', 'tester');
    createProject(pid2, 'Proyecto Iso 002', 'Desc 2', 'tester');

    const dir1 = getProjectBaselinesDir(pid1);
    const dir2 = getProjectBaselinesDir(pid2);

    expect(dir1).not.toBe(dir2);
    expect(dir1).toContain(pid1);
    expect(dir2).toContain(pid2);

    // Verificar que crear un archivo en uno no afecta al otro
    const testFile1 = join(dir1, 'baseline-test.png');
    writeFileSync(testFile1, 'fake-png-data');

    expect(existsSync(testFile1)).toBe(true);
    expect(existsSync(join(dir2, 'baseline-test.png'))).toBe(false);

    // Limpiar
    rmSync(testFile1, { force: true });
  });

  test('recuperación de contexto después de "reinicio" (nueva lectura desde disco)', () => {
    const pid = uniqueProjectId();
    createProject(pid, 'Proyecto Recuperar', 'Desc', 'tester', {
      knowledge: {
        accumulated_findings: [
          {
            finding_id: 'FIND-001',
            title: 'Hallazgo de prueba',
            description: 'Desc del hallazgo',
            severity: 'serious',
            discovered_at: '2026-12-01T10:00:00Z',
            related_test_cases: ['TC-001'],
          },
        ],
        lessons_learned: ['Lección 1'],
        known_issues: [
          {
            issue_id: 'ISSUE-001',
            title: 'Issue conocido',
            description: 'Desc del issue',
            workaround: 'Workaround',
            status: 'open',
          },
        ],
      },
    });

    // Simular "reinicio" leyendo desde disco nuevamente
    const recovered = getProjectContext(pid);
    expect(recovered.knowledge.accumulated_findings.length).toBe(1);
    expect(recovered.knowledge.accumulated_findings[0].finding_id).toBe('FIND-001');
    expect(recovered.knowledge.lessons_learned).toContain('Lección 1');
    expect(recovered.knowledge.known_issues.length).toBe(1);
    expect(recovered.knowledge.known_issues[0].issue_id).toBe('ISSUE-001');
  });

  test('evidence y reports dirs están aislados por proyecto', () => {
    const pid1 = uniqueProjectId();
    const pid2 = uniqueProjectId();
    createProject(pid1, 'Proyecto Evid 001', 'Desc', 'tester');
    createProject(pid2, 'Proyecto Evid 002', 'Desc', 'tester');

    const evidence1 = getProjectEvidenceDir(pid1);
    const evidence2 = getProjectEvidenceDir(pid2);
    const reports1 = getProjectReportsDir(pid1);
    const reports2 = getProjectReportsDir(pid2);

    expect(evidence1).not.toBe(evidence2);
    expect(reports1).not.toBe(reports2);
    expect(evidence1).toContain(pid1);
    expect(evidence2).toContain(pid2);
    expect(reports1).toContain(pid1);
    expect(reports2).toContain(pid2);

    // Crear archivo de evidencia en uno y verificar que no aparece en el otro
    writeFileSync(join(evidence1, 'tc-001.png'), 'fake-evidence');
    expect(existsSync(join(evidence1, 'tc-001.png'))).toBe(true);
    expect(existsSync(join(evidence2, 'tc-001.png'))).toBe(false);

    // Crear reporte en uno y verificar que no aparece en el otro
    writeFileSync(join(reports1, 'report.json'), '{}');
    expect(existsSync(join(reports1, 'report.json'))).toBe(true);
    expect(existsSync(join(reports2, 'report.json'))).toBe(false);

    // Limpiar
    rmSync(join(evidence1, 'tc-001.png'), { force: true });
    rmSync(join(reports1, 'report.json'), { force: true });
  });
});
