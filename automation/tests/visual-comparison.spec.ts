// M-08 — Unit tests for the visual comparison engine.
//
// Tests the pure Node.js PNG comparison logic without launching a browser.
// Uses synthetic PNG files written with the same writer used by the engine,
// so results are deterministic.

import { test, expect } from '@playwright/test';
import { writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  compareAgainstBaseline,
  readPng,
  type VisualComparisonResult,
} from '../runner/image-comparison';
import { writeSolidPng } from './m08-test-helper';

test.describe('M-08 unit: image comparison engine', () => {
  test('identical images produce MATCH with 0% difference', async ({}) => {
    const dir = test.info().outputPath();
    const a = join(dir, 'a.png');
    const b = join(dir, 'b.png');
    const diff = join(dir, 'diff.png');
    writeSolidPng(a, 100, 100, 100, 150, 200);
    writeSolidPng(b, 100, 100, 100, 150, 200);

    const result = await compareAgainstBaseline(a, b, diff, {
      test_case_id: 'TC-UNIT-1',
      browser: 'chromium',
      viewport: { width: 100, height: 100 },
      device_scale_factor: 1,
      threshold: 5,
      generateDiff: true,
    });

    expect(result.status).toBe('MATCH');
    expect(result.metrics).not.toBeNull();
    expect(result.metrics!.diffPercentage).toBe(0);
    expect(result.metrics!.differentPixels).toBe(0);
    expect(result.diffPath).toBeNull(); // no diff generated when MATCH
    expect(result.error).toBeUndefined();
  });

  test('different colors produce DIFF above threshold', async ({}) => {
    const dir = test.info().outputPath();
    const a = join(dir, 'red.png');
    const b = join(dir, 'blue.png');
    const diff = join(dir, 'diff.png');
    writeSolidPng(a, 100, 100, 255, 0, 0);
    writeSolidPng(b, 100, 100, 0, 0, 255);

    const result = await compareAgainstBaseline(a, b, diff, {
      test_case_id: 'TC-UNIT-2',
      browser: 'firefox',
      viewport: { width: 100, height: 100 },
      device_scale_factor: 1,
      threshold: 5,
      generateDiff: true,
    });

    expect(result.status).toBe('DIFF');
    expect(result.metrics!.diffPercentage).toBe(100);
    expect(result.metrics!.differentPixels).toBe(100 * 100);
    expect(result.diffPath).toBe(diff);
    expect(existsSync(diff)).toBe(true);
  });

  test('small difference below threshold produces MATCH', async ({}) => {
    const dir = test.info().outputPath();
    const a = join(dir, 'base.png');
    const b = join(dir, 'slight.png');
    writeSolidPng(a, 50, 50, 100, 100, 100);
    writeSolidPng(b, 50, 50, 105, 105, 105); // 5 units off per channel

    const result = await compareAgainstBaseline(a, b, join(dir, 'diff.png'), {
      test_case_id: 'TC-UNIT-3',
      browser: 'webkit',
      viewport: { width: 50, height: 50 },
      device_scale_factor: 1,
      threshold: 5,
      generateDiff: true,
    });

    // With channelTolerance mapped from 5% threshold, 5-unit diff should be MATCH
    expect(result.status).toBe('MATCH');
  });

  test('missing baseline returns NO_BASELINE', async ({}) => {
    const dir = test.info().outputPath();
    const current = join(dir, 'current.png');
    writeSolidPng(current, 50, 50, 100, 100, 100);

    const result = await compareAgainstBaseline(
      join(dir, 'nonexistent.png'),
      current,
      join(dir, 'diff.png'),
      {
        test_case_id: 'TC-UNIT-4',
        browser: 'chromium',
        viewport: { width: 50, height: 50 },
        device_scale_factor: 1,
        threshold: 5,
        generateDiff: true,
      },
    );

    expect(result.status).toBe('NO_BASELINE');
    expect(result.metrics).toBeNull();
    expect(result.diffPath).toBeNull();
  });

  test('dimension mismatch returns DIMENSION_MISMATCH', async ({}) => {
    const dir = test.info().outputPath();
    const a = join(dir, 'small.png');
    const b = join(dir, 'big.png');
    writeSolidPng(a, 50, 50, 100, 100, 100);
    writeSolidPng(b, 100, 100, 100, 100, 100);

    const result = await compareAgainstBaseline(a, b, join(dir, 'diff.png'), {
      test_case_id: 'TC-UNIT-5',
      browser: 'chromium',
      viewport: { width: 50, height: 50 },
      device_scale_factor: 1,
      threshold: 5,
      generateDiff: false,
    });

    expect(result.status).toBe('DIMENSION_MISMATCH');
    expect(result.metrics!.totalPixels).toBe(0);
    expect(result.diffPath).toBeNull();
  });

  test('invalid image file returns INVALID_IMAGE', async ({}) => {
    const dir = test.info().outputPath();
    const invalid = join(dir, 'not-a-png.png');
    writeFileSync(invalid, 'this is not a png file');
    const valid = join(dir, 'valid.png');
    writeSolidPng(valid, 50, 50, 100, 100, 100);

    // Invalid baseline
    const r1 = await compareAgainstBaseline(invalid, valid, join(dir, 'diff.png'), {
      test_case_id: 'TC-UNIT-6',
      browser: 'chromium',
      viewport: { width: 50, height: 50 },
      device_scale_factor: 1,
      threshold: 5,
      generateDiff: false,
    });
    expect(r1.status).toBe('INVALID_IMAGE');
    expect(r1.error).toContain('baseline');

    // Invalid current
    const r2 = await compareAgainstBaseline(valid, invalid, join(dir, 'diff2.png'), {
      test_case_id: 'TC-UNIT-7',
      browser: 'chromium',
      viewport: { width: 50, height: 50 },
      device_scale_factor: 1,
      threshold: 5,
      generateDiff: false,
    });
    expect(r2.status).toBe('INVALID_IMAGE');
    expect(r2.error).toContain('captura actual');
  });

  test('readPng reads real dimensions from PNG header', async ({}) => {
    const dir = test.info().outputPath();
    const file = join(dir, 'size-test.png');
    writeSolidPng(file, 1280, 720, 10, 20, 30);

    const img = readPng(file);
    expect(img).not.toBeNull();
    expect(img!.width).toBe(1280);
    expect(img!.height).toBe(720);
    expect(img!.data.length).toBe(1280 * 720 * 4);
  });

  test('diff image is generated for DIFF status', async ({}) => {
    const dir = test.info().outputPath();
    const a = join(dir, 'diff-a.png');
    const b = join(dir, 'diff-b.png');
    const diff = join(dir, 'diff-out.png');
    writeSolidPng(a, 30, 30, 0, 0, 0);
    writeSolidPng(b, 30, 30, 255, 255, 255);

    const result = await compareAgainstBaseline(a, b, diff, {
      test_case_id: 'TC-UNIT-8',
      browser: 'chromium',
      viewport: { width: 30, height: 30 },
      device_scale_factor: 1,
      threshold: 0,
      generateDiff: true,
    });

    expect(result.status).toBe('DIFF');
    expect(result.diffPath).toBe(diff);
    expect(existsSync(diff)).toBe(true);

    // The diff image should be a valid PNG with same dimensions
    const diffImg = readPng(diff);
    expect(diffImg).not.toBeNull();
    expect(diffImg!.width).toBe(30);
    expect(diffImg!.height).toBe(30);
  });

  test('baseline metadata is preserved in result', async ({}) => {
    const dir = test.info().outputPath();
    const a = join(dir, 'meta-a.png');
    const b = join(dir, 'meta-b.png');
    writeSolidPng(a, 20, 20, 100, 100, 100);
    writeSolidPng(b, 20, 20, 100, 100, 100);

    const result = await compareAgainstBaseline(a, b, join(dir, 'diff.png'), {
      test_case_id: 'TC-META-1',
      browser: 'firefox',
      viewport: { width: 20, height: 20 },
      device_scale_factor: 1,
      threshold: 10,
      generateDiff: false,
      baselineMeta: {
        approved: true,
        approved_at: '2026-10-22T10:00:00Z',
        approved_by: 'QA Reviewer',
      },
    });

    expect(result.status).toBe('MATCH');
    expect(result.baseline).not.toBeNull();
    expect(result.baseline!.approved).toBe(true);
    expect(result.baseline!.approved_by).toBe('QA Reviewer');
    expect(result.baseline!.test_case_id).toBe('TC-META-1');
    expect(result.baseline!.browser).toBe('firefox');
  });
});
