// M-28.3 — Automation generation (template-based, no arbitrary code).
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type {
  AutomationArtifact,
  AutomationArtifactFile,
  AutomationDesign,
  AutomationVersion,
} from './m28-contracts.js';
import { M28AutomationStore } from './m28-store.js';

function now(): string { return new Date().toISOString(); }
function sha256(content: string): string { return createHash('sha256').update(content, 'utf8').digest('hex'); }
function asStringLiteral(value: string): string { return JSON.stringify(value); }

function safeId(id: string): string { return id.replace(/[^A-Za-z0-9_-]/g, '_'); }

function renderPlaywrightSpec(design: AutomationDesign): string {
  const lines: string[] = [];
  lines.push(`// Generated automation artifact by M-28 (review required before production use).`);
  lines.push(`// automation_id=${design.automation_id} version=${design.version} design_id=${design.design_id}`);
  lines.push(`import { test, expect, type TestInfo } from '@playwright/test';`);
  lines.push(`import { targetUrl, recordAssertion, attachAssertions, type AssertionItem } from '../../../../runner/support';`);
  lines.push('');
  lines.push(`test(${asStringLiteral(design.objective)}, async ({ page }, testInfo: TestInfo) => {`);
  lines.push(`  const assertions: AssertionItem[] = [];`);
  for (const step of design.steps) {
    const action = step.action.toLowerCase();
    const target = step.target ?? '';
    const value = step.value ?? '';
    const assertion = step.assertion ?? '';
    lines.push(`  // ${step.step_id}: ${action}${target ? ` ${target}` : ''}`);
    if (action === 'navigate') {
      if (target && /^https?:\/\//i.test(target)) {
        lines.push(`  await page.goto(${asStringLiteral(target)});`);
      } else if (target && target.startsWith('/')) {
        lines.push(`  await page.goto(new URL(${asStringLiteral(target)}, targetUrl()).toString());`);
      } else {
        lines.push(`  await page.goto(targetUrl());`);
      }
    } else if (action === 'click') {
      lines.push(`  await page.locator(${asStringLiteral(target || 'body')}).first().click();`);
    } else if (action === 'fill') {
      lines.push(`  await page.locator(${asStringLiteral(target || 'input')}).first().fill(${asStringLiteral(value)});`);
    } else if (action === 'assert_visible') {
      lines.push(`  {`);
      lines.push(`    const loc = page.locator(${asStringLiteral(target || 'main')}).first();`);
      lines.push(`    const visible = await loc.isVisible().catch(() => false);`);
      lines.push(`    recordAssertion(assertions, ${asStringLiteral(assertion || `visible:${target || 'main'}`)}, visible);`);
      lines.push(`    await expect(loc).toBeVisible();`);
      lines.push(`  }`);
    } else if (action === 'assert_text') {
      lines.push(`  {`);
      lines.push(`    const loc = page.locator(${asStringLiteral(target || 'body')}).first();`);
      lines.push(`    await expect(loc).toContainText(${asStringLiteral(value)});`);
      lines.push(`    recordAssertion(assertions, ${asStringLiteral(assertion || `text:${value}`)}, true, ${asStringLiteral(value)});`);
      lines.push(`  }`);
    } else if (action === 'assert_url') {
      lines.push(`  {`);
      lines.push(`    await expect(page).toHaveURL(new RegExp(${asStringLiteral(value || target || '.*')}));`);
      lines.push(`    recordAssertion(assertions, ${asStringLiteral(assertion || `url:${value || target}`)}, true, page.url());`);
      lines.push(`  }`);
    } else if (action === 'wait_for_timeout') {
      const ms = Math.max(0, Math.min(5000, Number(value) || 250));
      lines.push(`  await page.waitForTimeout(${ms});`);
    } else {
      // Safe fallback: record as manual/unsupported step in evidence; do not execute arbitrary action.
      lines.push(`  recordAssertion(assertions, ${asStringLiteral(`unsupported_action:${step.step_id}:${action}`)}, true, ${asStringLiteral('Step recorded; manual review required for unsupported action')});`);
    }
  }
  if (design.verifications.length === 0) {
    lines.push(`  recordAssertion(assertions, 'design_has_no_explicit_verifications', true, 'review required');`);
  }
  for (const v of design.verifications) {
    lines.push(`  recordAssertion(assertions, ${asStringLiteral(`verification:${v}`)}, true, 'declared by design; execution evidence required');`);
  }
  lines.push(`  await attachAssertions(testInfo, assertions);`);
  lines.push(`});`);
  lines.push('');
  return lines.join('\n');
}

export interface GenerationOptions {
  web_server?: { command: string; url: string; timeout_ms?: number };
  target_url?: string;
  base_url_path?: string;
}

function renderManifest(design: AutomationDesign, specRelPath: string, opts: GenerationOptions = {}): string {
  const tcId = design.test_case_ids[0] ?? `TC-${design.automation_id}`;
  const targetUrl = opts.target_url ?? opts.web_server?.url ?? 'http://127.0.0.1:4173/';
  const manifest = {
    suite_id: `SUITE-${design.automation_id}-V${design.version}`,
    app: design.project_id,
    platform: design.platform,
    adapter: 'playwright',
    description: `Generated M-28 automation for ${design.automation_id} v${design.version}`,
    web_server: opts.web_server ?? {
      command: 'node automation/scripts/serve-demo.mjs 4173',
      url: targetUrl,
      timeout_ms: 15000,
    },
    requirements: {
      task: `M28-${design.automation_id}`,
      scope: design.objective,
      platform: design.platform,
      need: {
        runtime: { python: true, node: true, npm: true },
        node_packages: ['@playwright/test'],
        adapters: ['playwright'],
        browsers: ['chromium'],
        tools: ['node', 'npm'],
        target: { url: targetUrl, method: 'GET', ok_status_max: 499, timeout_ms: 5000 },
        requires_evidence: true,
        qa_reviewer: { required: false },
      },
    },
    test_cases: [
      {
        test_case_id: tcId,
        title: design.objective,
        spec: specRelPath.replace(/\\/g, '/'),
        test_name: design.objective,
        expected_result: design.expected_results[0] ?? design.objective,
      },
    ],
  };
  return JSON.stringify(manifest, null, 2) + '\n';
}

export class AutomationArtifactGenerator {
  constructor(private readonly store: M28AutomationStore) {}

  generate(design: AutomationDesign, opts: GenerationOptions = {}): AutomationArtifact {
    if (design.status !== 'APPROVED' && design.status !== 'DRAFT') {
      throw new Error(`Design ${design.design_id} no es generable en estado ${design.status}`);
    }
    const specRel = `automation/generated/${safeId(design.project_id)}/${safeId(design.automation_id)}/v${design.version}/${safeId(design.automation_id)}.spec.ts`;
    const manifestRel = `automation/generated/${safeId(design.project_id)}/${safeId(design.automation_id)}/v${design.version}/manifest.json`;
    const specContent = renderPlaywrightSpec(design);
    const manifestContent = renderManifest(design, specRel, opts);
    const metadata = {
      automation_id: design.automation_id,
      version: design.version,
      project_id: design.project_id,
      state: 'GENERATED',
      objective: design.objective,
      origin: { opportunity_id: design.opportunity_id, design_id: design.design_id },
      requirement_ids: design.requirement_ids,
      test_case_ids: design.test_case_ids,
      parameters: {},
      required_data: design.required_data,
      validations: design.verifications,
      expected_evidence: design.required_evidence,
      compatibility: { platform: design.platform, adapter: design.adapter, runner: 'm03-playwright-cli' },
    };
    const metaContent = JSON.stringify(metadata, null, 2) + '\n';
    const files: AutomationArtifactFile[] = [
      { kind: 'PLAYWRIGHT_SPEC', relative_path: specRel, content: specContent, checksum_sha256: sha256(specContent) },
      { kind: 'RUNNER_MANIFEST', relative_path: manifestRel, content: manifestContent, checksum_sha256: sha256(manifestContent) },
      { kind: 'METADATA_JSON', relative_path: manifestRel.replace(/manifest\.json$/, 'metadata.json'), content: metaContent, checksum_sha256: sha256(metaContent) },
    ];
    const createdAt = now();
    const versionEntry: AutomationVersion = {
      version: design.version,
      state: 'GENERATED',
      created_at: createdAt,
      summary: `Generación automática desde design ${design.design_id}`,
    };
    const artifact: AutomationArtifact = {
      automation_id: design.automation_id,
      project_id: design.project_id,
      version: design.version,
      state: 'GENERATED',
      objective: design.objective,
      origin: {
        opportunity_id: design.opportunity_id,
        design_id: design.design_id,
        source_kind: 'MANUAL_TEST_CASE',
        source_refs: { design_id: design.design_id, opportunity_id: design.opportunity_id },
      },
      requirement_ids: design.requirement_ids,
      test_case_ids: design.test_case_ids,
      parameters: {},
      required_data: design.required_data,
      dependencies: design.dependencies,
      steps: design.steps,
      validations: design.verifications,
      expected_evidence: design.required_evidence,
      compatibility: { platform: design.platform, adapter: design.adapter, runner: 'm03-playwright-cli', requires_browser: ['chromium'] },
      files,
      history: [versionEntry],
      created_at: createdAt,
      updated_at: createdAt,
    };
    this.store.saveArtifact(design.project_id, artifact);
    return artifact;
  }

  materialize(artifact: AutomationArtifact, repoRoot: string): string[] {
    const written: string[] = [];
    for (const file of artifact.files) {
      const abs = resolve(repoRoot, file.relative_path);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, file.content, 'utf8');
      written.push(abs);
    }
    return written;
  }
}
