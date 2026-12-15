// M-28.5 — Controlled execution of generated automations via existing runner/compose.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRunnerCliExecutor } from '../orchestration/compose.js';
import type { AutomationArtifact, AutomationExecutionRecord } from './m28-contracts.js';
import { M28AutomationStore } from './m28-store.js';
import { AutomationArtifactGenerator } from './m28-generator.js';

function now(): string { return new Date().toISOString(); }

export interface ExecutionOptions {
  repoRoot: string;
  outDir: string;
  extraArgs?: string[];
  python?: string;
}

export class AutomationExecutionController {
  private readonly generator: AutomationArtifactGenerator;
  constructor(private readonly store: M28AutomationStore) {
    this.generator = new AutomationArtifactGenerator(store);
  }

  async execute(artifact: AutomationArtifact, options: ExecutionOptions): Promise<AutomationExecutionRecord> {
    if (!['VALIDATED', 'READY'].includes(artifact.state)) {
      throw new Error(`Automatización ${artifact.automation_id} v${artifact.version} no está lista para ejecución (estado=${artifact.state})`);
    }
    // Materialize files to repo so runner can resolve spec paths
    this.generator.materialize(artifact, options.repoRoot);
    const manifestFile = artifact.files.find((f) => f.kind === 'RUNNER_MANIFEST');
    const specFile = artifact.files.find((f) => f.kind === 'PLAYWRIGHT_SPEC');
    if (!manifestFile || !specFile) throw new Error('Artefacto sin manifest/spec');
    const manifestPath = resolve(options.repoRoot, manifestFile.relative_path);
    if (!existsSync(manifestPath)) throw new Error(`Manifest no materializado: ${manifestPath}`);

    const tcId = artifact.test_case_ids[0] ?? `TC-${artifact.automation_id}`;
    mkdirSync(options.outDir, { recursive: true });
    const executor = createRunnerCliExecutor({
      cwd: options.repoRoot,
      manifest: manifestPath,
      outDir: options.outDir,
      extraArgs: options.extraArgs,
      python: options.python,
    });

    const started = Date.now();
    const outcome = await executor.execute(tcId, {
      project_id: artifact.project_id,
      evidence_dir: join(options.outDir, 'evidence'),
      automation: { automation_id: artifact.automation_id },
    });
    const record: AutomationExecutionRecord = {
      execution_id: `AEX-${randomUUID().slice(0, 12)}`,
      automation_id: artifact.automation_id,
      version: artifact.version,
      project_id: artifact.project_id,
      test_case_id: tcId,
      status: outcome.status,
      executed_at: now(),
      duration_ms: outcome.duration_ms || (Date.now() - started),
      evidence_paths: (outcome.runner_artifacts?.evidence_paths ?? outcome.evidence.map((e) => e.summary)).map(String),
      runner_artifacts: outcome.runner_artifacts ? {
        out_dir: outcome.runner_artifacts.out_dir,
        run_id: outcome.runner_artifacts.run_id,
        report_json: outcome.runner_artifacts.report_json,
        report_html: outcome.runner_artifacts.report_html,
        execution_trace: outcome.runner_artifacts.execution_trace,
        summary_json: outcome.runner_artifacts.summary_json,
        evidence_paths: outcome.runner_artifacts.evidence_paths,
      } : undefined,
      notes: outcome.error_message,
    };
    this.store.saveExecution(artifact.project_id, record);
    return record;
  }
}
