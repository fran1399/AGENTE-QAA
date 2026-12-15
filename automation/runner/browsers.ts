// M-07 — Browser matrix helpers.
//
// Pure, dependency-free helpers shared by the runner, the Playwright config and
// the tests. Keeping the browser vocabulary and the CLI parsing here avoids
// duplicating it (and avoids importing Playwright from modules that only need
// the identifiers).
//
// The three browser ids are the Playwright project names; the engine is the
// rendering engine they run on. The device is the Playwright desktop profile
// used for every browser so the capture conditions are equivalent.

export const SUPPORTED_BROWSERS = ['chromium', 'firefox', 'webkit'] as const;

export type BrowserId = (typeof SUPPORTED_BROWSERS)[number];

export interface BrowserInfo {
  id: BrowserId;
  /** Rendering engine. */
  engine: 'Blink' | 'Gecko' | 'WebKit';
  /** Playwright device profile (same logical viewport across the matrix). */
  device: string;
  /** Logical viewport, applied explicitly so every engine captures the same layout box. */
  viewport: { width: number; height: number };
  /**
   * Device scale factor applied explicitly to the matrix context.
   *
   * Playwright's Desktop Safari profile defaults to 2, which would produce
   * 2560x1440 screenshots for the same 1280x720 logical viewport. The matrix
   * overrides it to 1 so all engines capture the same pixel dimensions. The
   * report still records the effective value and can distinguish a scale
   * difference from a real layout difference if a future profile changes.
   */
  deviceScaleFactor: number;
}

export const BROWSER_INFO: Record<BrowserId, BrowserInfo> = {
  chromium: {
    id: 'chromium', engine: 'Blink', device: 'Desktop Chrome',
    viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1,
  },
  firefox: {
    id: 'firefox', engine: 'Gecko', device: 'Desktop Firefox',
    viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1,
  },
  webkit: {
    id: 'webkit', engine: 'WebKit', device: 'Desktop Safari',
    // Desktop Safari defaults to DPR 2; override it to 1 so the real PNGs
    // match the other engines at the same logical viewport.
    viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1,
  },
};

export function isBrowserId(value: string): value is BrowserId {
  return (SUPPORTED_BROWSERS as readonly string[]).includes(value);
}

export interface BrowserSelection {
  browsers: BrowserId[];
  errors: string[];
}

/**
 * Parses the value of `--browsers chromium,firefox`.
 *
 * It never normalizes or invents browsers: unknown ids, empty entries and
 * duplicates are reported as errors so the CLI can exit with code 2. The order
 * authored by the operator is preserved (it is the comparison column order).
 */
export function parseBrowserSelection(raw: string): BrowserSelection {
  const errors: string[] = [];
  const values = String(raw ?? '').split(',').map((v) => v.trim());
  if (values.length === 1 && values[0] === '') {
    return { browsers: [], errors: ['empty browser list'] };
  }
  const browsers: BrowserId[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (value === '') {
      errors.push('empty browser entry');
      continue;
    }
    if (!isBrowserId(value)) {
      errors.push(`unsupported browser '${value}' (allowed: ${SUPPORTED_BROWSERS.join(', ')})`);
      continue;
    }
    if (seen.has(value)) {
      errors.push(`duplicate browser '${value}'`);
      continue;
    }
    seen.add(value);
    browsers.push(value);
  }
  if (browsers.length === 0 && errors.length === 0) errors.push('empty browser list');
  return { browsers, errors };
}

/**
 * Returns the declared supported browsers of a manifest (`need.browsers`).
 * Unknown values are reported separately so the manifest validation can fail
 * with a precise cause.
 */
export function declaredBrowsers(value: unknown): { browsers: BrowserId[]; errors: string[] } {
  if (value === undefined) return { browsers: [], errors: [] };
  if (!Array.isArray(value)) return { browsers: [], errors: ['requirements.need.browsers must be an array of strings'] };
  const browsers: BrowserId[] = [];
  const errors: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !isBrowserId(item)) {
      errors.push(`unsupported declared browser '${String(item)}' (allowed: ${SUPPORTED_BROWSERS.join(', ')})`);
      continue;
    }
    browsers.push(item);
  }
  return { browsers, errors };
}

/**
 * Per-browser auto-healing store.
 *
 * A shared store must never mix selectors verified in one engine with another:
 * a recovery that works in Chromium is not evidence for Firefox/WebKit. The
 * explicit base path is namespaced (`store.json` -> `store.<browser>.json`);
 * per-run default stores already live inside each browser output directory and
 * are not namespaced again.
 */
export function browserStorePath(base: string, browser: BrowserId): string {
  const match = /^(.*)(\.[^./\\]+)$/.exec(base);
  if (match) return `${match[1]}.${browser}${match[2]}`;
  return `${base}.${browser}`;
}
