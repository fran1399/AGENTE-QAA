// M-27 — E2E REAL con runner CLI (Playwright real, navegador real, artefactos reales)
//
// Esta prueba NO usa LocalDeterministicExecutor. Usa createRunnerCliExecutor +
// QAComposition para ejecutar el runner CLI M-03, que lanza Playwright con navegador
// real, genera reportes/evidencias reales y los persiste en un proyecto aislado.
//
// Principios: NO EVIDENCE = NO CONFIRMED RESULT. FAIL != APP_BUG.
import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

import { composeAndRun, createRunnerCliExecutor } from '../orchestration/compose.js';
import { PersistentMemoryStore } from '../memory/store.js';
import { ProjectKnowledgeBase } from '../memory/knowledge.js';
import { reservePort } from './port-lock.js';

const REPO_ROOT = resolve(process.cwd());

function makeTemp(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `agente-qaa-${prefix}-`));
}

function seedKnowledge(rootDir: string, projectId: string, entries: Array<{ testCaseId: string; path: string }>): void {
  const store = new PersistentMemoryStore(join(rootDir, 'memory'));
  const kb = new ProjectKnowledgeBase(store);
  for (const e of entries) {
    kb.learn(projectId, {
      category: 'COMPONENT',
      key: e.testCaseId.toLowerCase(),
      value: { path: e.path, name: e.testCaseId },
      status: 'CONFIRMED',
      source: 'm27-real-seed',
      evidence_ids: [`seed-${e.testCaseId}`],
      related_test_cases: [e.testCaseId],
    });
  }
}

function writeManifest(filePath: string, manifest: Record<string, unknown>): void {
  mkdirSync(join(filePath, '..'), { recursive: true });
  writeFileSync(filePath, JSON.stringify(manifest, null, 2), 'utf8');
}

function writeFailSpec(filePath: string): void {
  mkdirSync(join(filePath, '..'), { recursive: true });
  writeFileSync(
    filePath,
    [
      "import { test, expect } from '@playwright/test';",
      "test('falla controlada m27', async ({ page }) => {",
      "  const url = process.env.QAA_TARGET_URL ?? 'http://127.0.0.1:4173/';",
      '  await page.goto(url);',
      "  await expect(page.getByRole('heading', { name: 'TEXTO_QUE_NO_EXISTE_M27' })).toBeVisible({ timeout: 2000 });",
      '});',
      '',
    ].join('\n'),
    'utf8'
  );
}

test.describe('M-27 — E2E real con runner CLI', () => {
  test.describe.configure({ mode: 'serial' });
  test.setTimeout(180_000);

  test('ejecuta PASS y FAIL controlado con navegador real, artefactos y trazabilidad', async () => {
    const root = makeTemp('m27-real');
    const artifactRoot = join(REPO_ROOT, 'automation', '.artifacts', 'm27-real-runner');
    const failSpecPath = join(artifactRoot, 'specs', 'm27-controlled-fail.spec.ts');
    const manifestPath = join(artifactRoot, 'SUITE-m27-real.json');
    const reservation = await reservePort();
    const port = reservation.port;
    const projectId = 'proj-m27-real';
    const passTc = 'TC-DEMO-WEB-1';
    const failTc = 'TC-M27-FAIL-1';

    try {
      rmSync(artifactRoot, { recursive: true, force: true });
      mkdirSync(artifactRoot, { recursive: true });
      // Precondición: runner compilado
      expect(existsSync(join(REPO_ROOT, 'automation', '.dist', 'runner', 'runner.js'))).toBe(true);

      // Spec FAIL controlado (repo-local para que el runner lo resuelva)
      writeFailSpec(failSpecPath);

      // Manifest real: usa demo server en puerto aleatorio + spec existente PASS + spec FAIL controlado
      writeManifest(manifestPath, {
        suite_id: 'SUITE-m27-real',
        app: 'demo-qaa',
        platform: 'web',
        adapter: 'playwright',
        description: 'E2E real M-27: PASS + FAIL controlado con runner CLI y navegador real',
        web_server: {
          command: `node automation/scripts/serve-demo.mjs ${port}`,
          url: `http://127.0.0.1:${port}/`,
          timeout_ms: 15000,
        },
        requirements: {
          task: 'SUITE-m27-real',
          scope: 'Smoke E2E real M-27 sobre demo local aislada',
          platform: 'web',
          need: {
            runtime: { python: true, node: true, npm: true },
            node_packages: ['@playwright/test'],
            adapters: ['playwright'],
            browsers: ['chromium'],
            tools: ['node', 'npm'],
            target: { url: `http://127.0.0.1:${port}/`, method: 'GET', ok_status_max: 499, timeout_ms: 5000 },
            requires_evidence: true,
            qa_reviewer: { required: false },
          },
        },
        test_cases: [
          {
            test_case_id: passTc,
            title: 'Home renders the product catalog',
            spec: 'automation/specs/demo-web/site.spec.ts',
            test_name: 'home renders the product catalog',
            expected_result: 'La Home muestra el heading Demo Store QA y un catalogo de productos',
          },
          {
            test_case_id: failTc,
            title: 'Falla controlada M-27',
            spec: 'automation/.artifacts/m27-real-runner/specs/m27-controlled-fail.spec.ts',
            test_name: 'falla controlada m27',
            expected_result: 'El heading inexistente debe ser visible (falla controlada esperada)',
          },
        ],
      });

      seedKnowledge(root, projectId, [
        { testCaseId: passTc, path: 'automation/specs/demo-web/site.spec.ts' },
        { testCaseId: failTc, path: 'automation/.artifacts/m27-real-runner/specs/m27-controlled-fail.spec.ts' },
      ]);

      const runOutBase = join(artifactRoot, 'runs');
      mkdirSync(runOutBase, { recursive: true });
      const executor = createRunnerCliExecutor({
        cwd: REPO_ROOT,
        manifest: manifestPath,
        outDir: runOutBase,
      });

      const result = await composeAndRun({
        project_id: projectId,
        root_dir: root,
        all_test_cases: [passTc, failTc],
        changed_files: [
          { path: 'automation/specs/demo-web/site.spec.ts', change_type: 'modified' },
          { path: 'automation/.artifacts/m27-real-runner/specs/m27-controlled-fail.spec.ts', change_type: 'added' },
        ],
        recent_changes: ['m27 real runner smoke'],
        executor,
      });

      // 1) Composición ejecutó etapas trazables
      const stepNames = result.steps.map((s) => s.step);
      for (const required of [
        'DETECT_CHANGES', 'IDENTIFY_AFFECTED', 'CONSULT_KNOWLEDGE_HISTORY', 'EVALUATE_RISK',
        'SELECT_TESTS', 'EXECUTE_AUTOMATIONS', 'RECORD_RESULTS_EVIDENCE', 'DIAGNOSE_FAILURES',
        'UPDATE_METRICS_HISTORY', 'RECOMMEND_ACTIONS',
      ]) {
        expect(stepNames).toContain(required);
      }

      // 2) Resultados reales del runner
      expect(result.executions).toHaveLength(2);
      const passExec = result.executions.find((e) => e.test_case_id === passTc);
      const failExec = result.executions.find((e) => e.test_case_id === failTc);
      expect(passExec, 'falta ejecución PASS').toBeDefined();
      expect(failExec, 'falta ejecución FAIL controlada').toBeDefined();

      expect(passExec!.status).toBe('PASS');
      expect(failExec!.status).toBe('FAIL');

      // No confundir FAIL con APP_BUG confirmado automáticamente
      const failDiag = result.diagnoses.find((d) => d.test_case_id === failTc);
      expect(failDiag).toBeDefined();
      expect(failDiag!.confidence).toBeGreaterThanOrEqual(0);
      expect(failDiag!.confidence).toBeLessThanOrEqual(1);
      expect(failDiag!.explanation.length).toBeGreaterThan(0);

      // 3) Artefactos reales del runner existen y corresponden a la ejecución
      for (const exec of [passExec!, failExec!]) {
        const artifacts = exec.runner_artifacts;
        expect(artifacts, `sin runner_artifacts en ${exec.test_case_id}`).toBeDefined();
        expect(existsSync(artifacts!.out_dir)).toBe(true);
        expect(artifacts!.execution_trace && existsSync(artifacts!.execution_trace)).toBe(true);
        expect(artifacts!.report_json && existsSync(artifacts!.report_json)).toBe(true);
        expect(artifacts!.report_html && existsSync(artifacts!.report_html)).toBe(true);
        expect(artifacts!.summary_json && existsSync(artifacts!.summary_json)).toBe(true);
        expect(artifacts!.run_id?.length ?? 0).toBeGreaterThan(0);

        const traceWrapper = JSON.parse(readFileSync(artifacts!.execution_trace!, 'utf8')) as {
          run_id?: string;
          traces?: Array<Record<string, unknown>>;
        };
        expect(traceWrapper.run_id).toBe(artifacts!.run_id);
        const trace = (traceWrapper.traces ?? []).find((t) => String(t.test_case_id) === exec.test_case_id);
        expect(trace, `trace no contiene ${exec.test_case_id}`).toBeDefined();
        expect(trace!.status).toBe(exec.status);

        // Evidencia real: archivos en disco referenciados o presentes
        expect(artifacts!.evidence_paths.length).toBeGreaterThan(0);
        for (const ep of artifacts!.evidence_paths) {
          expect(existsSync(ep), `evidencia no existe: ${ep}`).toBe(true);
        }
      }

      // FAIL controlado debe tener evidencia de fallo (screenshot/trace/video/assertions según config)
      expect(failExec!.runner_artifacts!.evidence_paths.length).toBeGreaterThan(0);
      expect(failExec!.inconclusive).toBe(false);

      // 4) Persistencia por proyecto / memoria / trazabilidad
      const memoryStore = new PersistentMemoryStore(join(root, 'memory'));
      const recalled = memoryStore.recall(projectId, { type: 'RESULT' });
      expect(recalled.length).toBeGreaterThanOrEqual(2);
      expect(recalled.every((r) => r.project_id === projectId)).toBe(true);

      const tracePath = result.persistence.trace_root;
      expect(existsSync(tracePath)).toBe(true);
      expect(result.trace_node_ids.length).toBeGreaterThan(0);

      // 5) Aislamiento: no escribir resultados fuera del proyecto en este store
      const otherProject = memoryStore.recall('otro-proyecto', { type: 'RESULT' });
      expect(otherProject).toHaveLength(0);
    } finally {
      reservation.release();
      rmSync(root, { recursive: true, force: true });
      if (!process.env.CI) {
        rmSync(artifactRoot, { recursive: true, force: true });
      }
    }
  });
});