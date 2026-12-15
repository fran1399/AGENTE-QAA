// M-09 — Automated accessibility scanner.
//
// Evaluates WCAG-based accessibility conditions on a rendered page using
// Playwright's `page.evaluate()` to inspect DOM attributes directly.
// No external dependencies (no axe-core, no Playwright accessibility API).
//
// Design principles:
//   - Never modifies the page under test.
//   - Never auto-fixes accessibility issues.
//   - Accessibility findings are reported as findings, not confirmed defects.
//   - A11y findings do not change the functional PASS/FAIL status of a Test Case.
//   - Findings are attached per Test Case + browser for traceability.
//   - Distinguishes automatically-checkable rules from those requiring manual review.

import {
  type Locator,
  type Page,
} from '@playwright/test';

export type A11ySeverity = 'critical' | 'serious' | 'moderate' | 'minor';

export interface A11yFinding {
  /** Rule identifier (e.g. 'image-alt', 'color-contrast', 'heading-order'). */
  rule_id: string;
  /** Human-readable rule name. */
  rule_name: string;
  /** WCAG success criterion reference (e.g. 'WCAG 2.1 1.1.1'). */
  wcag_reference?: string;
  /** Severity of the finding. */
  severity: A11ySeverity;
  /** Element selector or description where the issue was found. */
  target: string;
  /** Description of the issue. */
  description: string;
  /** How to remediate the issue. */
  remediation?: string;
  /** Whether this rule can be fully checked automatically or needs manual review. */
  automated_check: boolean;
  /** Evidence: HTML snippet or attribute value. */
  evidence?: string;
}

export interface A11yScanResult {
  test_case_id: string;
  browser: string;
  url: string;
  timestamp: string;
  /** Total number of elements scanned. */
  elements_scanned: number;
  /** Total number of findings. */
  total_findings: number;
  /** Findings grouped by severity. */
  findings_by_severity: Record<A11ySeverity, number>;
  /** All findings. */
  findings: A11yFinding[];
  /** Rules that require manual review (not automatically checkable). */
  manual_review_required: string[];
  /** Overall accessibility status: 'PASS' (no auto-detected issues) or 'FAIL' (auto-detected issues found). */
  status: 'PASS' | 'FAIL';
  /** Whether the scan completed successfully. */
  scanCompleted: boolean;
  /** Error if the scan could not complete. */
  error?: string;
}

/** M-09: accessibility block attached to a ReportCase. */
export interface ReportCaseA11y {
  test_case_id: string;
  browser: string;
  scan: A11yScanResult | null;
}

// --------------------------------------------------------------------------- //
// Built-in accessibility rules (no external engine)
// --------------------------------------------------------------------------- //

/** Severity ordering for sorting. */
const SEVERITY_ORDER: Record<A11ySeverity, number> = {
  critical: 0,
  serious: 1,
  moderate: 2,
  minor: 3,
};

/**
 * Runs an automated accessibility scan on a Playwright page.
 *
 * Uses page.evaluate() to inspect DOM attributes directly, applying built-in
 * heuristic rules for common WCAG issues. Does not use axe-core or the
 * Playwright accessibility API (which may not be available in all versions).
 *
 * Rules checked automatically:
 *   - Images must have alternative text (WCAG 1.1.1)
 *   - Buttons must have accessible names (WCAG 4.1.2)
 *   - Links must have accessible names (WCAG 2.4.4, 4.1.2)
 *   - Form fields must have associated labels (WCAG 3.3.2)
 *   - Heading levels should not skip (WCAG 1.3.1)
 *   - Page should have a main landmark (WCAG 1.3.1)
 *   - Page must have a descriptive title (WCAG 2.4.2)
 *
 * Rules requiring manual review:
 *   - Color contrast, keyboard focus indicator, skip links,
 *   - ARIA attribute validity, focus order, complex images, captions/audio
 */
export async function scanAccessibility(
  page: Page,
  test_case_id: string,
  browser: string,
): Promise<A11yScanResult> {
  const url = page.url();
  const timestamp = new Date().toISOString();
  const findings: A11yFinding[] = [];

  let scanCompleted = true;
  let error: string | undefined;
  let elementsScanned = 0;

  try {
    const result = await page.evaluate(() => {
      // DOM types are not available in the runner's tsconfig; cast to any.
      const document: any = (globalThis as any).document;
      const findings: Array<{
        rule_id: string;
        rule_name: string;
        wcag_reference?: string;
        severity: 'critical' | 'serious' | 'moderate' | 'minor';
        target: string;
        description: string;
        remediation?: string;
        automated_check: boolean;
        evidence?: string;
      }> = [];

      let elementsScanned = 0;

      // Helper: get accessible name for an element
      const getAccessibleName = (el: any): string | null => {
        // aria-labelledby
        const labelledBy = el.getAttribute('aria-labelledby');
        if (labelledBy) {
          const labels = labelledBy.split(/\s+/).map((id: string) => {
            const labelEl = document.getElementById(id);
            return labelEl ? labelEl.textContent?.trim() : '';
          }).filter(Boolean);
          if (labels.length > 0) return labels.join(' ');
        }
        // aria-label
        const ariaLabel = el.getAttribute('aria-label');
        if (ariaLabel?.trim()) return ariaLabel.trim();
        // <label> association for form elements
        if (el.matches('input, select, textarea')) {
          const labelId = el.getAttribute('aria-labelledby') ?? el.getAttribute('id');
          if (labelId) {
            const label = document.querySelector(`label[for="${labelId}"]`);
            if (label?.textContent?.trim()) return label.textContent.trim();
          }
          // Wrapped in label
          const parentLabel = el.closest('label');
          if (parentLabel?.textContent?.trim()) return parentLabel.textContent.trim();
        }
        // Title attribute
        const title = el.getAttribute('title');
        if (title?.trim()) return title.trim();
        // Text content for buttons/links
        if (el.matches('button, a')) {
          const text = el.textContent?.trim();
          if (text) return text;
        }
        // Alt for images
        if (el.matches('img')) {
          const alt = el.getAttribute('alt');
          if (alt !== null) return alt;
        }
        return null;
      };

      // Rule: images must have alternative text (WCAG 1.1.1)
      document.querySelectorAll('img').forEach((img: any) => {
        elementsScanned += 1;
        const name = getAccessibleName(img);
        if (!name || name.trim() === '') {
          findings.push({
            rule_id: 'image-alt',
            rule_name: 'Images must have alternative text',
            wcag_reference: 'WCAG 2.1 1.1.1',
            severity: 'serious',
            target: `img${img.getAttribute('src') ? ` [src=${img.getAttribute('src')}]` : ''}`,
            description: 'Image element has no accessible name (missing alt text or aria-label).',
            remediation: 'Add alt text or aria-label to the image.',
            automated_check: true,
            evidence: JSON.stringify({ tag: 'img', src: img.getAttribute('src'), alt: img.getAttribute('alt') }),
          });
        }
      });

      // Rule: buttons must have accessible names (WCAG 4.1.2)
      document.querySelectorAll('button').forEach((btn: any) => {
        elementsScanned += 1;
        const name = getAccessibleName(btn);
        if (!name || name.trim() === '') {
          findings.push({
            rule_id: 'button-name',
            rule_name: 'Buttons must have accessible names',
            wcag_reference: 'WCAG 2.1 4.1.2',
            severity: 'serious',
            target: 'button',
            description: 'Button element has no accessible name.',
            remediation: 'Add visible text or aria-label to the button.',
            automated_check: true,
            evidence: JSON.stringify({ tag: 'button', text: btn.textContent?.trim(), ariaLabel: btn.getAttribute('aria-label') }),
          });
        }
      });

      // Rule: links must have accessible names (WCAG 2.4.4, 4.1.2)
      document.querySelectorAll('a[href]').forEach((link: any) => {
        elementsScanned += 1;
        const name = getAccessibleName(link);
        if (!name || name.trim() === '') {
          findings.push({
            rule_id: 'link-name',
            rule_name: 'Links must have accessible names',
            wcag_reference: 'WCAG 2.1 2.4.4, 4.1.2',
            severity: 'serious',
            target: `link${link.getAttribute('href') ? ` [href=${link.getAttribute('href')}]` : ''}`,
            description: 'Link element has no accessible name.',
            remediation: 'Add visible text or aria-label to the link.',
            automated_check: true,
            evidence: JSON.stringify({ tag: 'a', href: link.getAttribute('href'), text: link.textContent?.trim() }),
          });
        }
      });

      // Rule: form fields must have associated labels (WCAG 3.3.2)
      document.querySelectorAll('input, select, textarea').forEach((field: any) => {
        elementsScanned += 1;
        // Skip hidden inputs
        if (field.getAttribute('type') === 'hidden') return;
        const name = getAccessibleName(field);
        if (!name || name.trim() === '') {
          findings.push({
            rule_id: 'form-field-label',
            rule_name: 'Form fields must have associated labels',
            wcag_reference: 'WCAG 2.1 3.3.2',
            severity: 'serious',
            target: `${field.tagName.toLowerCase()}${field.getAttribute('id') ? `#${field.getAttribute('id')}` : ''}`,
            description: `${field.tagName} element has no accessible name (missing associated label).`,
            remediation: 'Associate a <label> with the field or add aria-label/aria-labelledby.',
            automated_check: true,
            evidence: JSON.stringify({ tag: field.tagName, type: field.getAttribute('type'), id: field.getAttribute('id'), ariaLabel: field.getAttribute('aria-label') }),
          });
        }
      });

      // Rule: headings should follow a logical order (WCAG 1.3.1)
      let prevLevel: number | null = null;
      document.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((heading: any) => {
        elementsScanned += 1;
        const level = parseInt(heading.tagName.charAt(1), 10);
        if (prevLevel !== null && level > prevLevel + 1) {
          findings.push({
            rule_id: 'heading-order',
            rule_name: 'Heading levels should not skip levels',
            wcag_reference: 'WCAG 2.1 1.3.1',
            severity: 'moderate',
            target: `${heading.tagName.toLowerCase()}`,
            description: `Heading jumps from level ${prevLevel} to level ${level} (skipped level).`,
            remediation: 'Use consecutive heading levels without skipping.',
            automated_check: true,
            evidence: JSON.stringify({ tag: heading.tagName, text: heading.textContent?.trim() }),
          });
        }
        prevLevel = level;
      });

      // Rule: document should have a main landmark (WCAG 1.3.1)
      const mainElements = document.querySelectorAll('main, [role="main"]');
      if (mainElements.length === 0) {
        elementsScanned += 1;
        findings.push({
          rule_id: 'main-landmark',
          rule_name: 'Page should have a main landmark',
          wcag_reference: 'WCAG 2.1 1.3.1',
          severity: 'moderate',
          target: 'document',
          description: 'No <main> or role="main" landmark found on the page.',
          remediation: 'Add a main landmark to wrap the primary content.',
          automated_check: true,
          evidence: JSON.stringify({ has_main: false }),
        });
      }

      return { findings, elements_scanned: elementsScanned };
    });

    elementsScanned = result.elements_scanned;

    for (const f of result.findings) {
      findings.push(f);
    }

    // Rule: page must have a descriptive title (WCAG 2.4.2)
    try {
      const pageTitle = await page.title();
      if (!pageTitle || pageTitle.trim() === '') {
        findings.push({
          rule_id: 'page-title',
          rule_name: 'Page must have a descriptive title',
          wcag_reference: 'WCAG 2.1 2.4.2',
          severity: 'serious',
          target: '<title>',
          description: 'The page has no title or an empty title.',
          remediation: 'Add a descriptive <title> element to the document.',
          automated_check: true,
          evidence: JSON.stringify({ title: pageTitle }),
        });
      }
    } catch {
      // title() may fail on some pages; not critical
    }
  } catch (e) {
    scanCompleted = false;
    error = e instanceof Error ? e.message : String(e);
  }

  const findingsBySeverity: Record<A11ySeverity, number> = {
    critical: 0,
    serious: 0,
    moderate: 0,
    minor: 0,
  };
  for (const f of findings) {
    findingsBySeverity[f.severity] += 1;
  }

  const autoDetectedIssues = findings.length > 0;
  const status = autoDetectedIssues ? 'FAIL' : 'PASS';

  return {
    test_case_id,
    browser,
    url,
    timestamp,
    elements_scanned: elementsScanned,
    total_findings: findings.length,
    findings_by_severity: findingsBySeverity,
    findings: findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]),
    manual_review_required: [
      'color-contrast',
      'keyboard-focus-indicator',
      'skip-links',
      'aria-attribute-validity',
      'focus-order',
      'complex-images',
      'captions-audio',
    ],
    status,
    scanCompleted,
    ...(error ? { error } : {}),
  };
}

// --------------------------------------------------------------------------- //
// Locator-level accessibility checks
// --------------------------------------------------------------------------- //

/** Runs accessibility checks on a specific locator (element). */
export async function checkLocatorAccessibility(
  locator: Locator,
  test_case_id: string,
  browser: string,
): Promise<A11yFinding[]> {
  const findings: A11yFinding[] = [];

  try {
    const name = await locator.getAttribute('aria-label') ??
      (await locator.textContent())?.trim() ??
      '';
    const role = await locator.getAttribute('role') ?? 'element';

    const interactiveRoles = ['button', 'link', 'textbox', 'checkbox', 'radio', 'combobox', 'searchbox', 'spinbutton'];
    if (interactiveRoles.includes(role)) {
      if (!name || name.trim() === '') {
        findings.push({
          rule_id: 'element-accessible-name',
          rule_name: 'Interactive element must have an accessible name',
          wcag_reference: 'WCAG 2.1 4.1.2',
          severity: 'serious',
          target: role,
          description: `${role} element has no accessible name.`,
          remediation: 'Add visible text, aria-label, or aria-labelledby.',
          automated_check: true,
          evidence: JSON.stringify({ role, name }),
        });
      }
    }
  } catch {
    // Locator not in accessibility tree or not visible: not an auto-detected issue
  }

  return findings;
}

// --------------------------------------------------------------------------- //
// Exported helper functions (for unit testing)
// --------------------------------------------------------------------------- //

/** Build a mock accessibility tree node (for testing). */
export function testNode(role: string, name?: string, level?: number, children: any[] = []): any {
  const n: any = { role, children };
  if (name !== undefined) n.name = name;
  if (level !== undefined) n.level = level;
  return n;
}

/** Count all nodes in an accessibility tree. */
export function countNodes(node: any): number {
  if (!node) return 0;
  let count = 1;
  if (node.children) {
    for (const child of node.children) {
      count += countNodes(child);
    }
  }
  return count;
}

/** Find all nodes with a given role in a tree. */
export function findNodesByRole(node: any, role: string, results: any[] = []): any[] {
  if (!node) return results;
  if (node.role === role) results.push(node);
  if (node.children) {
    for (const child of node.children) {
      findNodesByRole(child, role, results);
    }
  }
  return results;
}

/** Extract heading level from a node. */
export function extractHeadingLevel(node: any): number | null {
  const level = (node as any).level;
  if (typeof level === 'number' && level >= 1 && level <= 6) return level;
  if (typeof node.name === 'string') {
    const m = node.name.match(/level\s+([1-6])/i);
    if (m) return parseInt(m[1], 10);
  }
  return null;
}
