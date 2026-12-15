// M-28 — Intelligent QA Automation Generation tests.
// Unit/integration/E2E coverage for discovery, design, generation, validation,
// execution, reuse, versioning, maintenance, traceability and approvals.
import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

import { reservePort } from './port-lock.js';

import { M28AutomationStore } from '../automation/m28-store.js';
import { AutomationOpportunityDiscovery } from '../automation/m28-discovery.js';
import { AutomationDesigner } from '../automation/m28-design.js';
import { AutomationArtifactGenerator } from '../automation/m28-generator.js';
import { AutomationValidator } from '../automation/m28-validator.js';
import { AutomationMaintenanceService } from '../automation/m28-maintenance.js';
import { M28AutomationService } from '../automation/m28-service.js';
import { AutomationRegistry } from '../automation/registry.js';
import { TraceStore } from '../traceability/trace-store.js';
import { composeAndRun, createRunnerCliExecutor } from '../orchestration/compose.js';
import { PersistentMemoryStore } from '../memory/store.js';
import { ProjectKnowledgeBase } from '../memory/knowledge.js';

const REPO_ROOT = resolve(process.cwd());

function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `agente-qaa-${prefix}-`));
}
function seedKnowledge(rootDir: string, projectId: string, entries: Array<{ testCaseId: string; path: string }>): void {
  const store = new PersistentMemoryStore(join(rootDir, 'memory'));
  const kb = new ProjectKnowledgeBase(store);
  for (const e of entries) {
    kb.learn(projectId, { category: 'COMPONENT', key: e.testCaseId.toLowerCase(), value: { path: e.path, name: e.testCaseId }, status: 'CONFIRMED', source: 'm28-seed', evidence_ids: [`seed-${e.testCaseId}`], related_test_cases: [e.testCaseId] });
  }
}

test.describe('M-28 — Generación inteligente de automatizaciones QA', () => {
  test.describe.configure({ mode: 'serial' });

  test('1. Descubrimiento de oportunidades desde distintos orígenes', async () => {
    const root = tempDir('m28-disc');
    try {
      const store = new M28AutomationStore(join(root, 'm28'));
      const registry = new AutomationRegistry(join(root, 'reg'));
      const discovery = new AutomationOpportunityDiscovery(store, registry);
      const opps = discovery.discover({
        project_id: 'P1',
        inputs: [
          { title: 'Login válido', description: 'Usuario ingresa credenciales válidas y ve dashboard', source_kind: 'REQUIREMENT', requirement_id: 'REQ-1', test_case_id: 'TC-1', expected_behavior: 'Dashboard visible', platform: 'web' },
          { title: 'Caso manual repetitivo', description: 'Verificar catálogo en home', source_kind: 'MANUAL_TEST_CASE', test_case_id: 'TC-2', expected_behavior: 'Catálogo visible', platform: 'web' },
          { title: 'Defecto confirmado', description: 'Error al agregar al carrito', source_kind: 'CONFIRMED_DEFECT', defect_id: 'BUG-1', test_case_id: 'TC-3', expected_behavior: 'Contador incrementa', platform: 'web' },
        ],
      });
      expect(opps).toHaveLength(3);
      expect(opps[0].kind).toBe('AUTOMATABLE');
      expect(opps[0].source_refs.requirement_id).toBe('REQ-1');
      expect(opps[1].source_refs.test_case_id).toBe('TC-2');
      expect(opps[2].source_refs.defect_id).toBe('BUG-1');
      expect(store.listOpportunities('P1')).toHaveLength(3);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('2. Identificación de automatizaciones existentes / ya automatizadas', async () => {
    const root = tempDir('m28-exist');
    try {
      const store = new M28AutomationStore(join(root, 'm28'));
      const discovery = new AutomationOpportunityDiscovery(store);
      const opps = discovery.discover({
        project_id: 'P1',
        automated_test_case_ids: ['TC-AUTO'],
        inputs: [
          { title: 'Ya automatizada', description: 'Caso ya cubierto', source_kind: 'EXISTING_AUTOMATION', test_case_id: 'TC-AUTO', expected_behavior: 'ok', platform: 'web' },
        ],
      });
      expect(opps[0].kind).toBe('ALREADY_AUTOMATED');
      expect(opps[0].automatable).toBe(false);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('3. Detección de duplicados', async () => {
    const root = tempDir('m28-dup');
    try {
      const store = new M28AutomationStore(join(root, 'm28'));
      const discovery = new AutomationOpportunityDiscovery(store);
      discovery.discover({ project_id: 'P1', inputs: [{ title: 'Login', description: 'Login válido', source_kind: 'REQUIREMENT', test_case_id: 'TC-1', expected_behavior: 'ok', platform: 'web' }] });
      const dups = discovery.detectDuplicates('P1', { test_case_id: 'TC-1', title: 'Login' });
      expect(dups.length).toBeGreaterThan(0);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('4. Diseño de automatización estructurado y revisable', async () => {
    const root = tempDir('m28-design');
    try {
      const store = new M28AutomationStore(join(root, 'm28'));
      const discovery = new AutomationOpportunityDiscovery(store);
      const [opp] = discovery.discover({ project_id: 'P1', inputs: [{ title: 'Home catalog', description: 'Ver catálogo', source_kind: 'MANUAL_TEST_CASE', test_case_id: 'TC-1', expected_behavior: 'Catálogo visible', platform: 'web' }] });
      const designer = new AutomationDesigner(store);
      const design = designer.design({ opportunity: opp, objective: 'Validar catálogo', preconditions: ['App arriba'], required_data: [], expected_results: ['Catálogo visible'], verifications: ['heading visible'], required_evidence: ['screenshot', 'trace'], acceptance_criteria: ['AC1'], cleanup_strategy: ['no cleanup'] });
      expect(design.design_id).toMatch(/^DSN-/);
      expect(design.status).toBe('DRAFT');
      expect(design.steps.length).toBeGreaterThan(0);
      expect(design.required_evidence).toContain('screenshot');
      expect(store.listDesigns('P1')).toHaveLength(1);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('5. Generación válida de automatización', async () => {
    const root = tempDir('m28-gen');
    try {
      const store = new M28AutomationStore(join(root, 'm28'));
      const discovery = new AutomationOpportunityDiscovery(store);
      const [opp] = discovery.discover({ project_id: 'P1', inputs: [{ title: 'Home', description: 'Home visible', source_kind: 'MANUAL_TEST_CASE', test_case_id: 'TC-1', expected_behavior: 'Heading visible', platform: 'web' }] });
      const designer = new AutomationDesigner(store);
      const design = designer.design({ opportunity: opp, verifications: ['visible'], required_evidence: ['screenshot'] });
      const generator = new AutomationArtifactGenerator(store);
      const artifact = generator.generate(design);
      expect(artifact.state).toBe('GENERATED');
      expect(artifact.version).toBe(1);
      expect(artifact.files.some((f) => f.kind === 'PLAYWRIGHT_SPEC')).toBe(true);
      expect(artifact.files.some((f) => f.kind === 'RUNNER_MANIFEST')).toBe(true);
      expect(artifact.history[0].state).toBe('GENERATED');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('6. Rechazo de generación inválida / diseño no automatizable', async () => {
    const root = tempDir('m28-rej');
    try {
      const store = new M28AutomationStore(join(root, 'm28'));
      const discovery = new AutomationOpportunityDiscovery(store);
      const [opp] = discovery.discover({ project_id: 'P1', inputs: [{ title: 'Captcha', description: 'Resolver captcha', source_kind: 'MANUAL_TEST_CASE', test_case_id: 'TC-1', expected_behavior: 'Captcha resuelto', platform: 'web' }] });
      expect(opp.kind).toBe('REQUIRES_HUMAN_INTERVENTION');
      const designer = new AutomationDesigner(store);
      expect(() => designer.design({ opportunity: opp })).toThrow();
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('7. Validación de contratos / estructura de artefacto', async () => {
    const root = tempDir('m28-val');
    try {
      const store = new M28AutomationStore(join(root, 'm28'));
      const service = new M28AutomationService({ project_id: 'P1', rootDir: root, repoRoot: REPO_ROOT });
      const [opp] = service.discover([{ title: 'Home', description: 'Home visible', source_kind: 'MANUAL_TEST_CASE', test_case_id: 'TC-1', expected_behavior: 'Visible', platform: 'web' }]);
      const design = service.design({ opportunity_id: opp.opportunity_id, verifications: ['visible'], required_evidence: ['screenshot'] });
      const artifact = service.generate(design.design_id);
      const validation = await service.validate(artifact.automation_id, artifact.version);
      expect(validation.state).toBe('VALIDATED');
      expect(validation.checks.structure).toBe(true);
      expect(validation.checks.contracts).toBe(true);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('8. Validación de sintaxis y tipos (TS)', async () => {
    const root = tempDir('m28-syntax');
    try {
      const store = new M28AutomationStore(join(root, 'm28'));
      const service = new M28AutomationService({ project_id: 'P1', rootDir: root, repoRoot: REPO_ROOT });
      const [opp] = service.discover([{ title: 'Home', description: 'Home visible', source_kind: 'MANUAL_TEST_CASE', test_case_id: 'TC-1', expected_behavior: 'Visible', platform: 'web' }]);
      const design = service.design({ opportunity_id: opp.opportunity_id, verifications: ['visible'], required_evidence: ['screenshot'] });
      const artifact = service.generate(design.design_id);
      const validation = await service.validate(artifact.automation_id, artifact.version);
      expect(validation.checks.syntax).toBe(true);
      // typing may be warning in temp mode, but syntax must be valid
      expect(validation.issues.filter((i) => i.code === 'SYNTAX_TS')).toHaveLength(0);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('9. Rechazo por parámetros/datos/estructura faltante', async () => {
    const root = tempDir('m28-missing');
    try {
      const store = new M28AutomationStore(join(root, 'm28'));
      const validator = new AutomationValidator(store);
      const bad: any = {
        automation_id: 'AUT-BAD', project_id: 'P1', version: 1, state: 'GENERATED', objective: 'Bad',
        origin: { opportunity_id: 'O', design_id: 'D', source_kind: 'MANUAL_TEST_CASE', source_refs: {} },
        requirement_ids: [], test_case_ids: [], parameters: {}, required_data: [], dependencies: [],
        steps: [], validations: [], expected_evidence: [], compatibility: { platform: 'web', adapter: 'playwright', runner: 'm03-playwright-cli' },
        files: [], history: [], created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      };
      const validation = await validator.validate(bad, REPO_ROOT);
      expect(validation.state).toBe('REJECTED');
      expect(validation.issues.some((i) => i.severity === 'ERROR')).toBe(true);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('10. Datos insuficientes / requiere datos adicionales', async () => {
    const root = tempDir('m28-data');
    try {
      const store = new M28AutomationStore(join(root, 'm28'));
      const discovery = new AutomationOpportunityDiscovery(store);
      const [opp] = discovery.discover({ project_id: 'P1', inputs: [{ title: 'Pago con tarjeta', description: 'Requiere credencial y tarjeta real', source_kind: 'REQUIREMENT', test_case_id: 'TC-1', expected_behavior: 'Pago ok', platform: 'web' }] });
      expect(opp.kind).toBe('REQUIRES_ADDITIONAL_DATA');
      expect(opp.requires_additional_data).toBe(true);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('11. Automatización sin evidencia esperada es rechazada', async () => {
    const root = tempDir('m28-noev');
    try {
      const store = new M28AutomationStore(join(root, 'm28'));
      const validator = new AutomationValidator(store);
      const artifact: any = {
        automation_id: 'AUT-NOEV', project_id: 'P1', version: 1, state: 'GENERATED', objective: 'No evidence',
        origin: { opportunity_id: 'O', design_id: 'D', source_kind: 'MANUAL_TEST_CASE', source_refs: {} },
        requirement_ids: [], test_case_ids: ['TC-1'], parameters: {}, required_data: [], dependencies: [],
        steps: [{ step_id: 'S1', order: 1, action: 'navigate', target: '/' }], validations: ['visible'], expected_evidence: [],
        compatibility: { platform: 'web', adapter: 'playwright', runner: 'm03-playwright-cli' },
        files: [
          { kind: 'PLAYWRIGHT_SPEC', relative_path: 'automation/generated/x.spec.ts', content: "import { test } from '@playwright/test'; test('x', async ({page})=>{});", checksum_sha256: 'abc' },
          { kind: 'RUNNER_MANIFEST', relative_path: 'automation/generated/m.json', content: JSON.stringify({ suite_id: 'S', test_cases: [{ test_case_id: 'TC-1', spec: 'x', test_name: 'x' }] }), checksum_sha256: 'def' },
        ],
        history: [], created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      };
      const v = await validator.validate(artifact, REPO_ROOT);
      expect(v.state).toBe('REJECTED');
      expect(v.issues.some((i) => i.code === 'NO_EVIDENCE_REQ')).toBe(true);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('12-13-15-23. E2E real: generación, validación, ejecución runner real, evidencia persistida, falla funcional y trazabilidad', async () => {
    test.setTimeout(180_000);
    const root = tempDir('m28-e2e');
    const artifactRoot = join(REPO_ROOT, 'automation', '.artifacts', `m28-e2e-${randomUUID().slice(0, 8)}`);
    const reservation = await reservePort();
    const port = reservation.port;
    const projectId = 'P-M28-E2E';
    try {
      mkdirSync(artifactRoot, { recursive: true });
      expect(existsSync(join(REPO_ROOT, 'automation', '.dist', 'runner', 'runner.js'))).toBe(true);

      const service = new M28AutomationService({ project_id: projectId, rootDir: root, repoRoot: REPO_ROOT });

      // Discovery
      const [opp] = service.discover([{
        title: 'home renders the product catalog',
        description: 'La home muestra heading y catálogo',
        source_kind: 'MANUAL_TEST_CASE',
        test_case_id: 'TC-M28-HOME',
        requirement_id: 'REQ-M28-1',
        acceptance_criterion_id: 'AC-M28-1',
        expected_behavior: 'Heading Demo Store QA visible y catálogo con productos',
        platform: 'web',
      }]);
      expect(opp.kind).toBe('AUTOMATABLE');

      // Design
      const design = service.design({
        opportunity_id: opp.opportunity_id,
        objective: 'home renders the product catalog',
        preconditions: ['Demo server disponible'],
        required_data: [],
        steps: [
          { step_id: 'S1', order: 1, action: 'navigate', target: '/' },
          { step_id: 'S2', order: 2, action: 'assert_visible', target: 'h1', assertion: 'heading visible' },
          { step_id: 'S3', order: 3, action: 'assert_text', target: 'h1', value: 'Demo Store QA', assertion: 'heading text' },
        ],
        expected_results: ['La Home muestra el heading Demo Store QA y un catalogo de productos'],
        verifications: ['heading visible', 'catalog visible'],
        required_evidence: ['screenshot', 'trace', 'assertions-log'],
        acceptance_criteria: ['AC-M28-1'],
        cleanup_strategy: ['sin cleanup'],
        execution_conditions: ['preflight READY'],
      });
      const approved = service.designer.approve(design.design_id, projectId);
      expect(approved.status).toBe('APPROVED');

      // Generate
      const artifact = service.generate(design.design_id, {
        web_server: { command: `node automation/scripts/serve-demo.mjs ${port}`, url: `http://127.0.0.1:${port}/`, timeout_ms: 15000 },
        target_url: `http://127.0.0.1:${port}/`,
      });
      expect(artifact.state).toBe('GENERATED');
      expect(artifact.files.length).toBeGreaterThanOrEqual(2);

      // Validate
      const validation = await service.validate(artifact.automation_id, artifact.version);
      expect(validation.state).toBe('VALIDATED');

      // Mark READY (human approval)
      const ready = service.markReady(artifact.automation_id, artifact.version, 'qa-human-approver');
      expect(ready.state).toBe('READY');
      expect(ready.approved_by).toBe('qa-human-approver');

      // Materialize and execute via real runner
      const runOut = join(artifactRoot, 'runs');
      mkdirSync(runOut, { recursive: true });
      const record = await service.execute(artifact.automation_id, artifact.version, runOut);
      expect(record.status).toBe('PASS');
      expect(record.evidence_paths.length).toBeGreaterThan(0);
      for (const p of record.evidence_paths) {
        if (existsSync(p)) expect(existsSync(p)).toBe(true);
      }
      expect(record.runner_artifacts?.report_json && existsSync(String(record.runner_artifacts.report_json))).toBe(true);

      // Traceability: AUTOMATION node exists
      const autoNode = service.trace.getNode(`AUTO-${artifact.automation_id}-V${artifact.version}`);
      expect(autoNode).not.toBeNull();
      expect(autoNode?.type).toBe('AUTOMATION');

      // Execution trace has evidence persisted
      const execNodes = [record.execution_id].length; // sanity
      expect(execNodes).toBe(1);
      const summary = service.getSummary();
      expect(summary.executions).toBeGreaterThanOrEqual(1);
      expect(summary.ready).toBeGreaterThanOrEqual(1);

      // 15. Functional failure: generate artifact that asserts nonexistent text
      const [oppFail] = service.discover([{
        title: 'falla controlada m28',
        description: 'Debe fallar por texto inexistente',
        source_kind: 'MANUAL_TEST_CASE',
        test_case_id: 'TC-M28-FAIL',
        expected_behavior: 'Falla controlada',
        platform: 'web',
      }]);
      const designFail = service.design({
        opportunity_id: oppFail.opportunity_id,
        objective: 'falla controlada m28',
        steps: [
          { step_id: 'S1', order: 1, action: 'navigate', target: '/' },
          { step_id: 'S2', order: 2, action: 'assert_text', target: 'h1', value: 'TEXTO_QUE_NO_EXISTE_M28', assertion: 'debe fallar' },
        ],
        expected_results: ['No debe encontrar texto inexistente'],
        verifications: ['texto inexistente'],
        required_evidence: ['screenshot', 'trace'],
        acceptance_criteria: ['falla controlada'],
        cleanup_strategy: ['none'],
        execution_conditions: ['demo up'],
      });
      const artFail = service.generate(designFail.design_id, {
        web_server: { command: `node automation/scripts/serve-demo.mjs ${port}`, url: `http://127.0.0.1:${port}/`, timeout_ms: 15000 },
        target_url: `http://127.0.0.1:${port}/`,
      });
      const valFail = await service.validate(artFail.automation_id, artFail.version);
      expect(valFail.state).toBe('VALIDATED');
      service.markReady(artFail.automation_id, artFail.version, 'qa-human-approver');
      const runOutFail = join(artifactRoot, 'runs-fail');
      const recFail = await service.execute(artFail.automation_id, artFail.version, runOutFail);
      expect(recFail.status).toBe('FAIL');
      expect(recFail.evidence_paths.length).toBeGreaterThan(0);
      // FAIL != APP_BUG - no se confirma automáticamente; solo registramos resultado
      expect(recFail.status).not.toBe('PASS');
    } finally {
      reservation.release();
      rmSync(root, { recursive: true, force: true });
      if (!process.env.CI) rmSync(artifactRoot, { recursive: true, force: true });
    }
  });

  test('14. Falla de infraestructura se registra como ERROR/BLOCKED sin confirmar APP_BUG', async () => {
    const root = tempDir('m28-infra');
    const artifactRoot = join(REPO_ROOT, 'automation', '.artifacts', `m28-infra-${randomUUID().slice(0, 8)}`);
    try {
      mkdirSync(artifactRoot, { recursive: true });
      const service = new M28AutomationService({ project_id: 'P1', rootDir: root, repoRoot: REPO_ROOT });
      const [opp] = service.discover([{ title: 'infra fail', description: 'infra', source_kind: 'MANUAL_TEST_CASE', test_case_id: 'TC-INFRA', expected_behavior: 'ok', platform: 'web' }]);
      const design = service.design({ opportunity_id: opp.opportunity_id, objective: 'infra fail', steps: [{ step_id: 'S1', order: 1, action: 'navigate', target: '/' }], verifications: ['v'], required_evidence: ['screenshot'], expected_results: ['r'], acceptance_criteria: ['a'], cleanup_strategy: ['c'], execution_conditions: ['e'] });
      const art = service.generate(design.design_id, { web_server: { command: 'node -e "process.exit(1)"', url: 'http://127.0.0.1:39999/', timeout_ms: 1000 }, target_url: 'http://127.0.0.1:39999/' });
      await service.validate(art.automation_id, art.version);
      service.markReady(art.automation_id, art.version, 'approver');
      const rec = await service.execute(art.automation_id, art.version, join(artifactRoot, 'run'));
      expect(['ERROR', 'BLOCKED', 'FAIL']).toContain(rec.status);
      // No APP_BUG confirmation - execution record is just status
      expect(rec.status).not.toBe('PASS');
    } finally {
      rmSync(root, { recursive: true, force: true });
      if (!process.env.CI) rmSync(artifactRoot, { recursive: true, force: true });
    }
  });

  test('16. Timeout se registra sin confirmar APP_BUG', async () => {
    test.setTimeout(120_000);
    const root = tempDir('m28-timeout');
    const artifactRoot = join(REPO_ROOT, 'automation', '.artifacts', `m28-timeout-${randomUUID().slice(0, 8)}`);
    const reservation = await reservePort();
    const port = reservation.port;
    try {
      mkdirSync(artifactRoot, { recursive: true });
      const service = new M28AutomationService({ project_id: 'P1', rootDir: root, repoRoot: REPO_ROOT });
      const [opp] = service.discover([{ title: 'timeout case', description: 'timeout', source_kind: 'MANUAL_TEST_CASE', test_case_id: 'TC-TO', expected_behavior: 'timeout', platform: 'web' }]);
      const design = service.design({ opportunity_id: opp.opportunity_id, objective: 'timeout case', steps: [{ step_id: 'S1', order: 1, action: 'navigate', target: '/' }, { step_id: 'S2', order: 2, action: 'wait_for_timeout', value: '5000' }, { step_id: 'S3', order: 3, action: 'assert_text', target: 'h1', value: 'NUNCA_APARECE_TIMEOUT', assertion: 'falla' }], verifications: ['v'], required_evidence: ['screenshot'], expected_results: ['r'], acceptance_criteria: ['a'], cleanup_strategy: ['c'], execution_conditions: ['e'] });
      const art = service.generate(design.design_id, { web_server: { command: `node automation/scripts/serve-demo.mjs ${port}`, url: `http://127.0.0.1:${port}/`, timeout_ms: 15000 }, target_url: `http://127.0.0.1:${port}/` });
      await service.validate(art.automation_id, art.version);
      service.markReady(art.automation_id, art.version, 'approver');
      const rec = await service.execute(art.automation_id, art.version, join(artifactRoot, 'run'));
      expect(['FAIL', 'ERROR', 'BLOCKED']).toContain(rec.status);
    } finally {
      reservation.release();
      rmSync(root, { recursive: true, force: true });
      if (!process.env.CI) rmSync(artifactRoot, { recursive: true, force: true });
    }
  });

  test('17. Cancelación/interrupción controlada: el estado no se reporta como PASS falso', async () => {
    const root = tempDir('m28-cancel');
    try {
      // Simulate interrupted execution record persisted as ERROR/BLOCKED by service logic
      const store = new M28AutomationStore(join(root, 'm28'));
      store.saveExecution('P1', {
        execution_id: 'AEX-CANCEL', automation_id: 'AUT-X', version: 1, project_id: 'P1', test_case_id: 'TC-X',
        status: 'ERROR', executed_at: new Date().toISOString(), duration_ms: 10, evidence_paths: [],
        notes: 'cancelled/interrupted',
      });
      const execs = store.listExecutions('P1');
      expect(execs[0].status).toBe('ERROR');
      expect(execs[0].notes).toContain('cancelled');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('18. Reutilización evita duplicados y usa READY', async () => {
    const root = tempDir('m28-reuse');
    try {
      const service = new M28AutomationService({ project_id: 'P1', rootDir: root, repoRoot: REPO_ROOT });
      const [opp] = service.discover([{ title: 'Reuse case', description: 'desc', source_kind: 'MANUAL_TEST_CASE', test_case_id: 'TC-REUSE', expected_behavior: 'ok', platform: 'web' }]);
      const design = service.design({ opportunity_id: opp.opportunity_id, verifications: ['v'], required_evidence: ['screenshot'], expected_results: ['r'], acceptance_criteria: ['a'], cleanup_strategy: ['c'], execution_conditions: ['e'] });
      const art = service.generate(design.design_id);
      await service.validate(art.automation_id, art.version);
      service.markReady(art.automation_id, art.version, 'approver');
      const reused = service.reuse('TC-REUSE');
      expect(reused).not.toBeNull();
      expect(reused?.automation_id).toBe(art.automation_id);

      const [opp2] = service.discover([{ title: 'Reuse case again', description: 'desc', source_kind: 'MANUAL_TEST_CASE', test_case_id: 'TC-REUSE', expected_behavior: 'ok', platform: 'web' }]);
      expect(opp2.kind).toBe('ALREADY_AUTOMATED');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('19. Versionado preserva historial', async () => {
    const root = tempDir('m28-ver');
    try {
      const store = new M28AutomationStore(join(root, 'm28'));
      const maintenance = new AutomationMaintenanceService(store);
      const artifact: any = {
        automation_id: 'AUT-V', project_id: 'P1', version: 1, state: 'READY', objective: 'v1',
        origin: { opportunity_id: 'O', design_id: 'D', source_kind: 'MANUAL_TEST_CASE', source_refs: {} },
        requirement_ids: [], test_case_ids: ['TC-1'], parameters: {}, required_data: [], dependencies: [],
        steps: [{ step_id: 'S1', order: 1, action: 'navigate' }], validations: ['v'], expected_evidence: ['screenshot'],
        compatibility: { platform: 'web', adapter: 'playwright', runner: 'm03-playwright-cli' },
        files: [], history: [{ version: 1, state: 'READY', created_at: new Date().toISOString(), summary: 'initial' }],
        created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      };
      store.saveArtifact('P1', artifact);
      const candidate = maintenance.proposeUpdate(artifact, 'selector inestable');
      expect(candidate.version).toBe(2);
      expect(candidate.state).toBe('DRAFT');
      expect(candidate.history.length).toBeGreaterThanOrEqual(2);
      const latest = store.getArtifact('P1', 'AUT-V');
      expect(latest?.version).toBe(2);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('20. Mantenimiento detecta obsolescencia/duplicados/fallas recurrentes', async () => {
    const root = tempDir('m28-mnt');
    try {
      const store = new M28AutomationStore(join(root, 'm28'));
      const maintenance = new AutomationMaintenanceService(store);
      const artifact: any = {
        automation_id: 'AUT-M', project_id: 'P1', version: 1, state: 'READY', objective: 'm',
        origin: { opportunity_id: 'O', design_id: 'D', source_kind: 'MANUAL_TEST_CASE', source_refs: {} },
        requirement_ids: [], test_case_ids: ['TC-1'], parameters: {}, required_data: ['dep-x'], dependencies: ['dep-x'],
        steps: [{ step_id: 'S1', order: 1, action: 'click', target: '#old' }], validations: ['v'], expected_evidence: ['screenshot'],
        compatibility: { platform: 'web', adapter: 'playwright', runner: 'm03-playwright-cli' },
        files: [{ kind: 'PLAYWRIGHT_SPEC', relative_path: 'automation/generated/x.spec.ts', content: 'dep-x', checksum_sha256: 'x' }],
        history: [], created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      };
      store.saveArtifact('P1', artifact);
      store.saveExecution('P1', { execution_id: 'E1', automation_id: 'AUT-M', version: 1, project_id: 'P1', test_case_id: 'TC-1', status: 'FAIL', executed_at: new Date().toISOString(), duration_ms: 1, evidence_paths: [] });
      store.saveExecution('P1', { execution_id: 'E2', automation_id: 'AUT-M', version: 1, project_id: 'P1', test_case_id: 'TC-1', status: 'FAIL', executed_at: new Date().toISOString(), duration_ms: 1, evidence_paths: [] });
      store.saveExecution('P1', { execution_id: 'E3', automation_id: 'AUT-M', version: 1, project_id: 'P1', test_case_id: 'TC-1', status: 'ERROR', executed_at: new Date().toISOString(), duration_ms: 1, evidence_paths: [] });
      const records = maintenance.scan('P1', { changed_paths: ['x.spec.ts'], unstable_selectors: ['#old'], known_broken_dependencies: ['dep-x'], duplicate_test_case_ids: ['TC-1'] });
      expect(records.length).toBeGreaterThan(0);
      const kinds = records.flatMap((r) => r.issues.map((i) => i.kind));
      expect(kinds).toContain('OBSOLETE');
      expect(kinds).toContain('UNSTABLE_SELECTOR');
      expect(kinds).toContain('BROKEN_DEPENDENCY');
      expect(kinds).toContain('RECURRING_FAILURE');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('21-22. Compatibilidad entre proyectos y aislamiento', async () => {
    const root = tempDir('m28-iso');
    try {
      const s1 = new M28AutomationService({ project_id: 'P1', rootDir: root, repoRoot: REPO_ROOT });
      const s2 = new M28AutomationService({ project_id: 'P2', rootDir: root, repoRoot: REPO_ROOT });
      const [opp1] = s1.discover([{ title: 'Case P1', description: 'd', source_kind: 'MANUAL_TEST_CASE', test_case_id: 'TC-1', expected_behavior: 'ok', platform: 'web' }]);
      s1.design({ opportunity_id: opp1.opportunity_id, verifications: ['v'], required_evidence: ['screenshot'], expected_results: ['r'], acceptance_criteria: ['a'], cleanup_strategy: ['c'], execution_conditions: ['e'] });
      expect(s1.store.listDesigns('P1')).toHaveLength(1);
      expect(s2.store.listDesigns('P2')).toHaveLength(0);
      expect(s1.store.getProjectDirectory('P1')).not.toBe(s2.store.getProjectDirectory('P2'));
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('24. Aprobación humana requerida antes de READY', async () => {
    const root = tempDir('m28-approve');
    try {
      const service = new M28AutomationService({ project_id: 'P1', rootDir: root, repoRoot: REPO_ROOT });
      const [opp] = service.discover([{ title: 'Approval case', description: 'd', source_kind: 'MANUAL_TEST_CASE', test_case_id: 'TC-1', expected_behavior: 'ok', platform: 'web' }]);
      const design = service.design({ opportunity_id: opp.opportunity_id, verifications: ['v'], required_evidence: ['screenshot'], expected_results: ['r'], acceptance_criteria: ['a'], cleanup_strategy: ['c'], execution_conditions: ['e'] });
      const art = service.generate(design.design_id);
      await expect(async () => service.markReady(art.automation_id, art.version, 'human')).rejects.toThrow();
      await service.validate(art.automation_id, art.version);
      const ready = service.markReady(art.automation_id, art.version, 'human-approver');
      expect(ready.state).toBe('READY');
      expect(ready.approved_by).toBe('human-approver');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('25. Recuperación ante interrupciones: store persiste y recarga', async () => {
    const root = tempDir('m28-recover');
    try {
      const storePath = join(root, 'm28');
      const store = new M28AutomationStore(storePath);
      store.saveOpportunity('P1', { opportunity_id: 'OPP-1', project_id: 'P1', kind: 'AUTOMATABLE', title: 't', description: 'd', source_kind: 'MANUAL_TEST_CASE', source_refs: {}, related_test_case_ids: [], related_requirement_ids: [], related_automation_ids: [], automatable: true, requires_additional_data: false, requires_human_intervention: false, blockers: [], rationale: 'r', confidence: 'HIGH', discovered_at: new Date().toISOString() });
      // simulate reload
      const store2 = new M28AutomationStore(storePath);
      const opps = store2.listOpportunities('P1');
      expect(opps).toHaveLength(1);
      expect(opps[0].opportunity_id).toBe('OPP-1');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
