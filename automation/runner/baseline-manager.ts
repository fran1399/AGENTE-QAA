// M-08 — Baseline management for visual regression.
//
// Stores, retrieves and approves reference images (baselines) used by the
// visual comparison engine. Baselines are organized by:
//   qa/baselines/<suite_id>/<test_case_id>/<browser>/<viewport>x<viewport>@<dpr>/
//
// Each baseline directory contains:
//   - baseline.png   (the approved reference image, never auto-overwritten)
//   - meta.json      (approval metadata: test_case_id, browser, viewport,
//                     device_scale_factor, approved, approved_at, approved_by,
//                     created_at, source_capture_path)
//
// Design principles:
//   - Baselines are explicit: created by a command, never auto-created by a
//     normal test run.
//   - Baselines are versionable: they live under `qa/` alongside other QA
//     artifacts and can be committed to Git.
//   - A normal CI run never updates baselines (prevents hiding regressions).
//   - Missing baseline = "reference pending", not PASS.

import {
  existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync,
  rmSync, copyFileSync, statSync,
} from 'node:fs';
import { join, resolve, dirname, basename, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface BaselineMeta {
  test_case_id: string;
  browser: string;
  viewport: { width: number; height: number };
  device_scale_factor: number;
  approved: boolean;
  approved_at?: string;
  approved_by?: string;
  created_at: string;
  updated_at?: string;
  updated_by?: string;
  source_capture_path?: string;
  image_size?: { width: number; height: number };
  image_format: string;
}

export interface BaselineRecord {
  path: string;           // absolute path to baseline.png
  metaPath: string;       // absolute path to meta.json
  meta?: BaselineMeta;    // undefined when meta.json is missing or invalid
  suiteId: string;
  testCaseId: string;
  browser: string;
  viewportKey: string;    // e.g. "1280x720@1"
}

export interface BaselineListing {
  suiteId: string;
  testCaseId: string;
  browser: string;
  viewportKey: string;
  exists: boolean;
  baselinePath?: string;
  meta?: BaselineMeta;
  approved: boolean;
}

const BASELINES_ROOT = 'automation/.baselines';

function viewportKey(viewport: { width: number; height: number }, dpr: number): string {
  return `${viewport.width}x${viewport.height}@${dpr}`;
}

function baselineDir(
  root: string,
  suiteId: string,
  testCaseId: string,
  browser: string,
  vkey: string,
): string {
  return join(root, suiteId, testCaseId, browser, vkey);
}

/** Resolve the repo root from this file's location. */
function repoRoot(): string {
  return resolve(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
}

/** Ensure the baseline root exists under the repo. */
function ensureBaselinesRoot(root: string): string {
  const dir = join(root, BASELINES_ROOT);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Resolve baseline directory for a given Test Case + browser + conditions. */
function baselineDirectory(
  root: string,
  suiteId: string,
  testCaseId: string,
  browser: string,
  viewport: { width: number; height: number },
  dpr: number,
): string {
  return baselineDir(root, suiteId, testCaseId, browser, viewportKey(viewport, dpr));
}

/** List all baselines (optionally filtered by suite/test-case/browser). */
export function listBaselines(
  suiteId?: string,
  testCaseId?: string,
  browser?: string,
): BaselineRecord[] {
  const root = ensureBaselinesRoot(repoRoot());
  const records: BaselineRecord[] = [];

  if (!existsSync(root)) return records;

  const suites = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  for (const s of suites) {
    if (suiteId && s !== suiteId) continue;
    const suiteDir = join(root, s);
    const testCases = readdirSync(suiteDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);

    for (const tc of testCases) {
      if (testCaseId && tc !== testCaseId) continue;
      const tcDir = join(suiteDir, tc);
      const browsers = readdirSync(tcDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name);

      for (const br of browsers) {
        if (browser && br !== browser) continue;
        const brDir = join(tcDir, br);
        const viewports = readdirSync(brDir, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => d.name);

        for (const vk of viewports) {
          const vDir = join(brDir, vk);
          const baselinePath = join(vDir, 'baseline.png');
          const metaPath = join(vDir, 'meta.json');

          if (!existsSync(baselinePath)) continue;

          let meta: BaselineMeta | null = null;
          try {
            meta = JSON.parse(readFileSync(metaPath, 'utf8')) as BaselineMeta;
          } catch {
            // meta.json missing or invalid: still list the baseline but flag it.
            meta = null;
          }

          records.push({
            path: baselinePath,
            metaPath,
            ...(meta ? { meta } : {}),
            suiteId: s,
            testCaseId: tc,
            browser: br,
            viewportKey: vk,
          });
        }
      }
    }
  }

  return records;
}

/** Check whether a baseline exists for the given conditions. */
export function baselineExists(
  suiteId: string,
  testCaseId: string,
  browser: string,
  viewport: { width: number; height: number },
  dpr: number,
): BaselineListing {
  const root = ensureBaselinesRoot(repoRoot());
  const dir = baselineDirectory(root, suiteId, testCaseId, browser, viewport, dpr);
  const baselinePath = join(dir, 'baseline.png');
  const metaPath = join(dir, 'meta.json');

  if (!existsSync(baselinePath)) {
    return {
      suiteId, testCaseId, browser,
      viewportKey: viewportKey(viewport, dpr),
      exists: false,
      approved: false,
    };
  }

  let meta: BaselineMeta | null = null;
  let approved = false;
  try {
    meta = JSON.parse(readFileSync(metaPath, 'utf8')) as BaselineMeta;
    approved = !!meta?.approved;
  } catch {
    // meta.json missing/invalid: baseline exists but is not approved.
    approved = false;
  }

  return {
    suiteId, testCaseId, browser,
    viewportKey: viewportKey(viewport, dpr),
    exists: true,
    baselinePath,
    ...(meta ? { meta } : {}),
    approved,
  };
}

/**
 * Create (approve) a baseline from a captured screenshot.
 *
 * Source: the current capture (PNG) from a test run.
 * Target: qa/baselines/<suite>/<tc>/<browser>/<vkey>/baseline.png + meta.json
 *
 * Throws if a baseline already exists (call updateBaseline to replace).
 */
export function createBaseline(
  suiteId: string,
  testCaseId: string,
  browser: string,
  viewport: { width: number; height: number },
  dpr: number,
  sourceCapturePath: string,
  approvedBy?: string,
): { path: string; metaPath: string; meta: BaselineMeta } {
  const root = ensureBaselinesRoot(repoRoot());
  const dir = baselineDirectory(root, suiteId, testCaseId, browser, viewport, dpr);

  if (existsSync(join(dir, 'baseline.png'))) {
    throw new Error(
      `Baseline ya existe para ${suiteId}/${testCaseId} (${browser}, ${viewportKey(viewport, dpr)}). ` +
      'Usa updateBaseline para reemplazarla explícitamente.',
    );
  }

  mkdirSync(dir, { recursive: true });

  // Copy the source capture to baseline.png (never modify the source).
  const baselinePath = join(dir, 'baseline.png');
  copyFileSync(sourceCapturePath, baselinePath);

  const now = new Date().toISOString();
  const meta: BaselineMeta = {
    test_case_id: testCaseId,
    browser,
    viewport,
    device_scale_factor: dpr,
    approved: true,
    approved_at: now,
    approved_by: approvedBy ?? 'sistema',
    created_at: now,
    source_capture_path: sourceCapturePath,
    image_size: { width: viewport.width, height: viewport.height },
    image_format: 'png',
  };

  const metaPath = join(dir, 'meta.json');
  writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');

  return { path: baselinePath, metaPath, meta };
}

/**
 * Replace an existing baseline with a new capture (explicit approval required).
 *
 * Throws if no baseline exists (call createBaseline instead).
 */
export function updateBaseline(
  suiteId: string,
  testCaseId: string,
  browser: string,
  viewport: { width: number; height: number },
  dpr: number,
  sourceCapturePath: string,
  approvedBy?: string,
): { path: string; metaPath: string; meta: BaselineMeta } {
  const root = ensureBaselinesRoot(repoRoot());
  const dir = baselineDirectory(root, suiteId, testCaseId, browser, viewport, dpr);
  const baselinePath = join(dir, 'baseline.png');
  const metaPath = join(dir, 'meta.json');

  if (!existsSync(baselinePath)) {
    throw new Error(
      `No existe baseline para ${suiteId}/${testCaseId} (${browser}, ${viewportKey(viewport, dpr)}). ` +
      'Usa createBaseline para crear una nueva.',
    );
  }

  // Preserve prior approval metadata if present.
  let priorMeta: Partial<BaselineMeta> = {};
  try {
    priorMeta = JSON.parse(readFileSync(metaPath, 'utf8')) as Partial<BaselineMeta>;
  } catch {
    // ignore
  }

  // Copy the new capture over the baseline.
  copyFileSync(sourceCapturePath, baselinePath);

  const now = new Date().toISOString();
  const meta: BaselineMeta = {
    test_case_id: testCaseId,
    browser,
    viewport,
    device_scale_factor: dpr,
    approved: priorMeta.approved ?? false,
    approved_at: priorMeta.approved_at,
    approved_by: priorMeta.approved_by,
    created_at: priorMeta.created_at ?? now,
    source_capture_path: sourceCapturePath,
    image_size: { width: viewport.width, height: viewport.height },
    image_format: 'png',
    ...(priorMeta.approved ? { updated_at: now, updated_by: approvedBy ?? 'sistema' } : {}),
  };

  writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');

  return { path: baselinePath, metaPath, meta };
}

/**
 * Approve an existing baseline (sets approved=true).
 */
export function approveBaseline(
  suiteId: string,
  testCaseId: string,
  browser: string,
  viewport: { width: number; height: number },
  dpr: number,
  approvedBy?: string,
): BaselineMeta {
  const root = ensureBaselinesRoot(repoRoot());
  const dir = baselineDirectory(root, suiteId, testCaseId, browser, viewport, dpr);
  const baselinePath = join(dir, 'baseline.png');
  const metaPath = join(dir, 'meta.json');

  if (!existsSync(baselinePath)) {
    throw new Error(`No existe baseline para ${suiteId}/${testCaseId} (${browser}, ${viewportKey(viewport, dpr)}).`);
  }

  let meta: BaselineMeta;
  try {
    meta = JSON.parse(readFileSync(metaPath, 'utf8')) as BaselineMeta;
  } catch {
    meta = {
      test_case_id: testCaseId,
      browser,
      viewport,
      device_scale_factor: dpr,
      approved: false,
      created_at: new Date().toISOString(),
      image_format: 'png',
    };
  }

  meta.approved = true;
  meta.approved_at = new Date().toISOString();
  meta.approved_by = approvedBy ?? 'sistema';

  writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
  return meta;
}

/** Remove a baseline (explicit, destructive). */
export function deleteBaseline(
  suiteId: string,
  testCaseId: string,
  browser: string,
  viewport: { width: number; height: number },
  dpr: number,
): void {
  const root = ensureBaselinesRoot(repoRoot());
  const dir = baselineDirectory(root, suiteId, testCaseId, browser, viewport, dpr);

  if (!existsSync(dir)) return;

  rmSync(dir, { recursive: true, force: true });
}

/** Get the baseline root directory (absolute path). */
export function getBaselinesRoot(): string {
  return join(repoRoot(), BASELINES_ROOT);
}
