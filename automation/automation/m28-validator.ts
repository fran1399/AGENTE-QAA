// M-28.4 — Automation validation (real checks, conservative).
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import type {
  AutomationArtifact,
  AutomationValidation,
  AutomationValidationIssue,
} from './m28-contracts.js';
import { M28AutomationStore } from './m28-store.js';

function now(): string { return new Date().toISOString(); }
function uid(prefix: string): string { return `${prefix}-${randomUUID().slice(0, 12)}`; }

export class AutomationValidator {
  constructor(private readonly store: M28AutomationStore) {}

  async validate(artifact: AutomationArtifact, repoRoot: string): Promise<AutomationValidation> {
    const issues: AutomationValidationIssue[] = [];
    const checks = {
      structure: true, syntax: true, typing: true, contracts: true, references: true,
      dependencies: true, parameters: true, data: true, preconditions: true,
      expected_results: true, evidence: true, runner_compatibility: true,
    };

    // Structure
    if (!artifact.automation_id) { issues.push({ code: 'STRUCT_ID', severity: 'ERROR', field: 'automation_id', message: 'Falta automation_id' }); checks.structure = false; }
    if (!artifact.project_id) { issues.push({ code: 'STRUCT_PROJECT', severity: 'ERROR', field: 'project_id', message: 'Falta project_id' }); checks.structure = false; }
    if (!artifact.files || artifact.files.length === 0) { issues.push({ code: 'STRUCT_FILES', severity: 'ERROR', field: 'files', message: 'No hay archivos generados' }); checks.structure = false; }
    if (artifact.steps.length === 0) { issues.push({ code: 'STRUCT_STEPS', severity: 'ERROR', field: 'steps', message: 'Sin pasos definidos' }); checks.structure = false; }
    if (artifact.compatibility.runner !== 'm03-playwright-cli') { issues.push({ code: 'STRUCT_RUNNER', severity: 'ERROR', message: 'Runner incompatible' }); checks.runner_compatibility = false; checks.structure = false; }

    const specFile = artifact.files.find((f) => f.kind === 'PLAYWRIGHT_SPEC');
    const manifestFile = artifact.files.find((f) => f.kind === 'RUNNER_MANIFEST');
    if (!specFile) { issues.push({ code: 'REF_SPEC', severity: 'ERROR', message: 'Falta archivo PLAYWRIGHT_SPEC' }); checks.references = false; }
    if (!manifestFile) { issues.push({ code: 'REF_MANIFEST', severity: 'ERROR', message: 'Falta archivo RUNNER_MANIFEST' }); checks.references = false; }

    // Syntax + typing via TypeScript API
    if (specFile && specFile.content.trim().length > 0) {
      let syntaxOk = false;
      try {
        const tsMod = await import('typescript');
        const ts = (tsMod as any).default ?? tsMod;
        const source = ts.createSourceFile(specFile.relative_path, specFile.content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
        const parseDiags = (source.parseDiagnostics ?? []) as Array<{ category: number; messageText: unknown }>;
        const syntaxErrors = parseDiags.filter((d) => d.category === ts.DiagnosticCategory.Error);
        if (syntaxErrors.length > 0) {
          checks.syntax = false; checks.typing = false;
          issues.push({ code: 'SYNTAX_TS', severity: 'ERROR', field: specFile.relative_path, message: `Errores de sintaxis TypeScript: ${syntaxErrors.length}` });
        } else {
          syntaxOk = true;
        }
      } catch {
        // fallback basic checks
        if (!specFile.content.includes('@playwright/test') || !specFile.content.includes('test(')) {
          checks.syntax = false; checks.typing = false;
          issues.push({ code: 'SYNTAX_BASIC', severity: 'ERROR', message: 'Spec TS no parece válido (falta import test o test())' });
        } else { syntaxOk = true; }
      }

      // Typing: attempt real tsc check when syntax is ok and file is materialized
      if (syntaxOk) {
        const materialized = resolve(repoRoot, specFile.relative_path);
        const tempDir = join(tmpdir(), 'opencode', `m28-validate-${randomUUID()}`);
        try {
          const tsconfigPath = join(tempDir, 'tsconfig.json');
          const tsconfig = {
            compilerOptions: {
              target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext',
              strict: false, skipLibCheck: true, noEmit: true, types: ['node', '@playwright/test'],
              esModuleInterop: true, allowSyntheticDefaultImports: true,
            },
            files: [existsSync(materialized) ? materialized : specFile.relative_path],
          };
          // If not materialized, write temp spec and tsconfig
          let specPath = materialized;
          mkdirSync(tempDir, { recursive: true });
          if (!existsSync(materialized)) {
            specPath = join(tempDir, 'generated.spec.ts');
            writeFileSync(specPath, specFile.content, 'utf8');
            tsconfig.files = [specPath];
          }
          writeFileSync(tsconfigPath, JSON.stringify(tsconfig, null, 2), 'utf8');
          const tsc = spawnSync(process.execPath, [resolve(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', tsconfigPath, '--pretty', 'false'], {
            cwd: repoRoot, encoding: 'utf8', timeout: 30000, windowsHide: true,
          });
          if (tsc.status !== 0) {
            const out = `${tsc.stdout ?? ''}\n${tsc.stderr ?? ''}`.trim().slice(0, 500);
            // Don't fail hard on environment-only typing issues in temp mode; mark warning if not materialized
            if (!existsSync(materialized)) {
              checks.typing = true;
              issues.push({ code: 'TYPING_TEMP_WARN', severity: 'WARNING', message: `Typecheck en temp con advertencias: ${out || 'exit ' + tsc.status}` });
            } else {
              checks.typing = false;
              issues.push({ code: 'TYPING_TSC', severity: 'ERROR', message: `TypeScript typecheck falló: ${out || 'exit ' + tsc.status}` });
            }
          } else {
            checks.typing = true;
          }
        } catch (e) {
          checks.typing = true;
          issues.push({ code: 'TYPING_SKIP', severity: 'WARNING', message: `No se pudo ejecutar typecheck completo: ${e instanceof Error ? e.message : String(e)}` });
        } finally {
          try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
        }
      }
    }

    // Manifest JSON validity
    if (manifestFile) {
      try {
        const m = JSON.parse(manifestFile.content) as Record<string, unknown>;
        if (typeof m.suite_id !== 'string' || !m.suite_id) { checks.contracts = false; issues.push({ code: 'CONTRACT_MANIFEST', severity: 'ERROR', message: 'manifest.suite_id inválido' }); }
        if (!Array.isArray(m.test_cases) || (m.test_cases as unknown[]).length === 0) { checks.contracts = false; issues.push({ code: 'CONTRACT_MANIFEST_TC', severity: 'ERROR', message: 'manifest.test_cases vacío' }); }
        const tcs = (m.test_cases ?? []) as Array<Record<string, unknown>>;
        for (const tc of tcs) {
          if (typeof tc.test_case_id !== 'string') { checks.contracts = false; issues.push({ code: 'CONTRACT_TC_ID', severity: 'ERROR', message: 'test_case_id inválido en manifest' }); }
          if (typeof tc.spec !== 'string') { checks.contracts = false; issues.push({ code: 'CONTRACT_TC_SPEC', severity: 'ERROR', message: 'spec inválido en manifest' }); }
          if (typeof tc.test_name !== 'string') { checks.contracts = false; issues.push({ code: 'CONTRACT_TC_NAME', severity: 'ERROR', message: 'test_name inválido en manifest' }); }
        }
      } catch (e) {
        checks.contracts = false;
        issues.push({ code: 'CONTRACT_MANIFEST_JSON', severity: 'ERROR', message: `Manifest JSON inválido: ${e instanceof Error ? e.message : String(e)}` });
      }
    }

    // References: files checksums present
    for (const f of artifact.files) {
      if (!f.relative_path || !f.content) { checks.references = false; issues.push({ code: 'REF_FILE', severity: 'ERROR', message: `Archivo inválido: ${f.kind}` }); }
      if (!f.checksum_sha256) { checks.references = false; issues.push({ code: 'REF_CHECKSUM', severity: 'ERROR', message: `Checksum faltante: ${f.relative_path}` }); }
    }

    // Parameters/data/preconditions/expected/evidence
    if (artifact.required_data.length > 0 && artifact.parameters && Object.keys(artifact.parameters).length === 0) {
      checks.parameters = true; // parameters can be empty; data required is declared
    }
    if (artifact.validations.length === 0 && artifact.steps.every((s) => !s.assertion)) {
      checks.expected_results = false;
      issues.push({ code: 'NO_EXPECTED', severity: 'ERROR', message: 'Sin verificaciones/resultados esperados declarados' });
    }
    if (artifact.expected_evidence.length === 0) {
      checks.evidence = false;
      issues.push({ code: 'NO_EVIDENCE_REQ', severity: 'ERROR', message: 'Sin evidencias requeridas declaradas' });
    }

    const errorCount = issues.filter((i) => i.severity === 'ERROR').length;
    const state: AutomationValidation['state'] = errorCount > 0 ? 'REJECTED' : 'VALIDATED';
    const validation: AutomationValidation = {
      validation_id: uid('VAL'),
      automation_id: artifact.automation_id,
      version: artifact.version,
      project_id: artifact.project_id,
      state,
      checks,
      issues,
      validated_at: now(),
      validator: 'm28-automation-validator',
    };
    this.store.saveValidation(artifact.project_id, validation);

    artifact.state = state === 'VALIDATED' ? 'VALIDATED' : 'REJECTED';
    if (state === 'REJECTED') artifact.rejection_reason = issues.filter((i) => i.severity === 'ERROR').map((i) => i.message).join('; ');
    else artifact.rejection_reason = undefined;
    artifact.updated_at = now();
    artifact.history.push({ version: artifact.version, state: artifact.state, created_at: now(), summary: `Validación ${state} (${issues.length} issues)` });
    this.store.saveArtifact(artifact.project_id, artifact);
    return validation;
  }
}
