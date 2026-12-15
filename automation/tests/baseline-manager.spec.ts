// M-08 — Unit tests for baseline management.
//
// Tests the baseline storage/retrieval/approval workflow without launching a
// browser. Baselines are created under qa/baselines/ during tests and cleaned
// up afterwards.

import { test, expect } from '@playwright/test';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  baselineExists,
  createBaseline,
  updateBaseline,
  approveBaseline,
  deleteBaseline,
  listBaselines,
  getBaselinesRoot,
  type BaselineMeta,
} from '../runner/baseline-manager';
import { writeSolidPng } from './m08-test-helper';

test.describe('M-08 unit: baseline manager', () => {
  test('getBaselinesRoot returns automation/.baselines under repo root', () => {
    const root = getBaselinesRoot();
    expect(root.replace(/\\/g, '/')).toContain('automation/.baselines');
  });

  test('baselineExists returns false when no baseline exists', () => {
    const listing = baselineExists('SUITE-M08-NX', 'TC-NX-1', 'chromium', { width: 1280, height: 720 }, 1);
    expect(listing.exists).toBe(false);
    expect(listing.approved).toBe(false);
    expect(listing.baselinePath).toBeUndefined();
  });

  test('createBaseline creates baseline.png and meta.json', async ({}) => {
    const dir = test.info().outputPath();
    const png = join(dir, 'capture.png');
    writeSolidPng(png, 1280, 720, 100, 150, 200);

    const result = createBaseline(
      'SUITE-M08-CB', 'TC-CB-1', 'chromium',
      { width: 1280, height: 720 }, 1,
      png, 'tester',
    );

    expect(existsSync(result.path)).toBe(true);
    expect(existsSync(result.metaPath)).toBe(true);
    expect(result.meta.test_case_id).toBe('TC-CB-1');
    expect(result.meta.browser).toBe('chromium');
    expect(result.meta.approved).toBe(true);
    expect(result.meta.approved_by).toBe('tester');
    expect(result.meta.image_size).toEqual({ width: 1280, height: 720 });

    const listing = baselineExists('SUITE-M08-CB', 'TC-CB-1', 'chromium', { width: 1280, height: 720 }, 1);
    expect(listing.exists).toBe(true);
    expect(listing.approved).toBe(true);
    expect(listing.meta).toBeDefined();

    deleteBaseline('SUITE-M08-CB', 'TC-CB-1', 'chromium', { width: 1280, height: 720 }, 1);
  });

  test('createBaseline throws when baseline already exists', async ({}) => {
    const dir = test.info().outputPath();
    const png = join(dir, 'capture.png');
    writeSolidPng(png, 1280, 720, 100, 150, 200);

    createBaseline('SUITE-M08-CBD', 'TC-CBD-1', 'chromium', { width: 1280, height: 720 }, 1, png, 'tester');

    expect(() => createBaseline('SUITE-M08-CBD', 'TC-CBD-1', 'chromium', { width: 1280, height: 720 }, 1, png, 'tester'))
      .toThrow(/ya existe/);

    deleteBaseline('SUITE-M08-CBD', 'TC-CBD-1', 'chromium', { width: 1280, height: 720 }, 1);
  });

  test('updateBaseline replaces existing baseline', async ({}) => {
    const dir = test.info().outputPath();
    const png1 = join(dir, 'cap1.png');
    const png2 = join(dir, 'cap2.png');
    writeSolidPng(png1, 1280, 720, 100, 150, 200);
    writeSolidPng(png2, 1280, 720, 200, 100, 50);

    createBaseline('SUITE-M08-UB', 'TC-UB-1', 'chromium', { width: 1280, height: 720 }, 1, png1, 'tester');
    const result = updateBaseline('SUITE-M08-UB', 'TC-UB-1', 'chromium', { width: 1280, height: 720 }, 1, png2, 'reviewer');

    expect(existsSync(result.path)).toBe(true);
    expect(result.meta.updated_at).toBeDefined();
    expect(result.meta.updated_by).toBe('reviewer');
    expect(result.meta.approved).toBe(true);

    deleteBaseline('SUITE-M08-UB', 'TC-UB-1', 'chromium', { width: 1280, height: 720 }, 1);
  });

  test('updateBaseline throws when no baseline exists', () => {
    expect(() => updateBaseline('SUITE-M08-UBX', 'TC-UBX-1', 'chromium', { width: 1280, height: 720 }, 1, '/tmp/fake.png', 'tester'))
      .toThrow(/No existe baseline/);
  });

  test('approveBaseline marks baseline as approved', async ({}) => {
    const dir = test.info().outputPath();
    const png = join(dir, 'cap.png');
    writeSolidPng(png, 1280, 720, 100, 150, 200);

    const result = createBaseline('SUITE-M08-AB', 'TC-AB-1', 'chromium', { width: 1280, height: 720 }, 1, png, 'tester');
    expect(result.meta.approved).toBe(true);

    const reApproved = approveBaseline('SUITE-M08-AB', 'TC-AB-1', 'chromium', { width: 1280, height: 720 }, 1, 'reviewer2');
    expect(reApproved.approved).toBe(true);
    expect(reApproved.approved_by).toBe('reviewer2');

    deleteBaseline('SUITE-M08-AB', 'TC-AB-1', 'chromium', { width: 1280, height: 720 }, 1);
  });

  test('deleteBaseline removes baseline directory', async ({}) => {
    const dir = test.info().outputPath();
    const png = join(dir, 'cap.png');
    writeSolidPng(png, 1280, 720, 100, 150, 200);

    createBaseline('SUITE-M08-DB', 'TC-DB-1', 'chromium', { width: 1280, height: 720 }, 1, png, 'tester');
    expect(baselineExists('SUITE-M08-DB', 'TC-DB-1', 'chromium', { width: 1280, height: 720 }, 1).exists).toBe(true);

    deleteBaseline('SUITE-M08-DB', 'TC-DB-1', 'chromium', { width: 1280, height: 720 }, 1);
    expect(baselineExists('SUITE-M08-DB', 'TC-DB-1', 'chromium', { width: 1280, height: 720 }, 1).exists).toBe(false);
  });

  test('listBaselines returns all baselines', async ({}) => {
    const dir = test.info().outputPath();
    const png = join(dir, 'cap.png');
    writeSolidPng(png, 1280, 720, 100, 150, 200);

    createBaseline('SUITE-M08-LB', 'TC-LB-1', 'chromium', { width: 1280, height: 720 }, 1, png, 'tester');
    createBaseline('SUITE-M08-LB', 'TC-LB-2', 'firefox', { width: 1280, height: 720 }, 1, png, 'tester');

    const all = listBaselines('SUITE-M08-LB');
    expect(all.length).toBe(2);

    const chromiumOnly = listBaselines('SUITE-M08-LB', undefined, 'chromium');
    expect(chromiumOnly.length).toBe(1);
    expect(chromiumOnly[0].browser).toBe('chromium');

    const firefoxOnly = listBaselines('SUITE-M08-LB', undefined, 'firefox');
    expect(firefoxOnly.length).toBe(1);
    expect(firefoxOnly[0].browser).toBe('firefox');

    deleteBaseline('SUITE-M08-LB', 'TC-LB-1', 'chromium', { width: 1280, height: 720 }, 1);
    deleteBaseline('SUITE-M08-LB', 'TC-LB-2', 'firefox', { width: 1280, height: 720 }, 1);
  });

  test('baselineExists distinguishes viewport and DPR', async ({}) => {
    const dir = test.info().outputPath();
    const png = join(dir, 'cap.png');
    writeSolidPng(png, 1280, 720, 100, 150, 200);

    createBaseline('SUITE-M08-VP', 'TC-VP-1', 'chromium', { width: 1280, height: 720 }, 1, png, 'tester');

    expect(baselineExists('SUITE-M08-VP', 'TC-VP-1', 'chromium', { width: 1280, height: 720 }, 1).exists).toBe(true);
    expect(baselineExists('SUITE-M08-VP', 'TC-VP-1', 'chromium', { width: 1280, height: 720 }, 2).exists).toBe(false);
    expect(baselineExists('SUITE-M08-VP', 'TC-VP-1', 'chromium', { width: 1920, height: 1080 }, 1).exists).toBe(false);

    deleteBaseline('SUITE-M08-VP', 'TC-VP-1', 'chromium', { width: 1280, height: 720 }, 1);
  });
});
