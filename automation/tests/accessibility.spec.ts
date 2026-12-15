// M-09 — Unit tests for the accessibility scanner.
//
// Tests the pure helper functions of the accessibility engine without
// launching a browser. The actual page scanning requires a Playwright page
// and is covered by the integration test in accessibility.integration.spec.ts.

import { test, expect } from '@playwright/test';
import {
  countNodes,
  findNodesByRole,
  extractHeadingLevel,
} from '../runner/accessibility';

// Build a mock accessibility tree node.
function node(role: string, name?: string, level?: number, children: any[] = []): any {
  const n: any = { role, children };
  if (name !== undefined) n.name = name;
  if (level !== undefined) n.level = level;
  return n;
}

test.describe('M-09 unit: accessibility helpers', () => {
  test('countNodes counts all nodes in the tree', () => {
    const tree = node('Root', undefined, undefined, [
      node('Heading', 'Title', 1, [
        node('Text', 'text content'),
      ]),
      node('Image', undefined, undefined, []),
      node('Button', 'Submit', undefined, []),
    ]);
    expect(countNodes(tree)).toBe(5);
  });

  test('countNodes returns 0 for null', () => {
    expect(countNodes(null)).toBe(0);
    expect(countNodes(undefined)).toBe(0);
  });

  test('findNodesByRole finds nodes by role', () => {
    const tree = node('Root', undefined, undefined, [
      node('Heading', 'Title', 1),
      node('Image', undefined, undefined, []),
      node('Button', 'Submit', undefined, []),
      node('Button', 'Cancel', undefined, []),
    ]);
    const buttons = findNodesByRole(tree, 'Button');
    expect(buttons).toHaveLength(2);
    expect(buttons.map((b: any) => b.name)).toEqual(['Submit', 'Cancel']);

    const images = findNodesByRole(tree, 'Image');
    expect(images).toHaveLength(1);

    const links = findNodesByRole(tree, 'Link');
    expect(links).toHaveLength(0);
  });

  test('extractHeadingLevel extracts level from node', () => {
    expect(extractHeadingLevel(node('Heading', 'Title', 1))).toBe(1);
    expect(extractHeadingLevel(node('Heading', 'Title', 3))).toBe(3);
    expect(extractHeadingLevel(node('Heading', 'Title', 6))).toBe(6);
    expect(extractHeadingLevel(node('Heading', 'Heading level 2'))).toBe(2);
    expect(extractHeadingLevel(node('Button', 'Submit'))).toBeNull();
    expect(extractHeadingLevel(node('Heading', 'No level here'))).toBeNull();
  });

  test('findNodesByRole returns empty for missing role', () => {
    const tree = node('Root', undefined, undefined, [node('Button', 'Ok')]);
    expect(findNodesByRole(tree, 'Link')).toHaveLength(0);
  });
});
