// M-21 — Trazabilidad Integral.
//
// Verifica la cadena REQUISITO → HISTORIA → CRITERIO DE ACEPTACIÓN →
// TEST CASE → EJECUCIÓN → EVIDENCIA → RESULTADO → INCIDENCIA consultable en
// ambos sentidos, con persistencia JSON aislada por proyecto (M-10).
//
// La persistencia de prueba vive bajo <TEMP>/opencode/ y se elimina en
// afterEach. No se invocan servicios externos ni se usan credenciales.

import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { TraceStore } from '../traceability/trace-store.js';
import type { TraceNode, TraceNodeType } from '../traceability/trace-base.js';

const PROJECT_A = 'PROJ-M21-A';
const PROJECT_B = 'PROJ-M21-B';

let testRoot: string;

function makeNode(
  nodeId: string,
  type: TraceNodeType,
  label: string,
  projectId: string = PROJECT_A
): TraceNode {
  return {
    node_id: nodeId,
    type,
    project_id: projectId,
    label,
    metadata: {},
    created_at: new Date().toISOString(),
  };
}

/** Cadena completa (sin INCIDENCIA, que es terminal opcional). */
function fullChain(): TraceStore {
  const store = new TraceStore(testRoot);
  for (const node of [
    makeNode('REQ-1', 'REQUIREMENT', 'Requisito de login'),
    makeNode('STORY-1', 'STORY', 'Historia de login'),
    makeNode('AC-1', 'ACCEPTANCE_CRITERION', 'AC: credenciales válidas'),
    makeNode('TC-1', 'TEST_CASE', 'TC: login correcto'),
    makeNode('EXEC-1', 'EXECUTION', 'Ejecución del TC-1'),
    makeNode('EV-1', 'EVIDENCE', 'Captura del resultado'),
    makeNode('RES-1', 'RESULT', 'Resultado PASS'),
  ]) {
    store.addNode(node);
  }
  store.link('REQ-1', 'STORY-1', 'defines');
  store.link('STORY-1', 'AC-1', 'derives');
  store.link('AC-1', 'TC-1', 'covered_by');
  store.link('TC-1', 'EXEC-1', 'executes');
  store.link('EXEC-1', 'EV-1', 'produces');
  store.link('EV-1', 'RES-1', 'supports');
  return store;
}

test.beforeEach(() => {
  testRoot = join(tmpdir(), 'opencode', `m21-traceability-${randomUUID()}`);
  mkdirSync(testRoot, { recursive: true });
});

test.afterEach(() => {
  rmSync(testRoot, { recursive: true, force: true });
});

test.describe('M-21 — Trazabilidad Integral', () => {
  test('1. construir cadena completa y consultarla forward y backward', () => {
    const store = fullChain();
    const expected = ['REQ-1', 'STORY-1', 'AC-1', 'TC-1', 'EXEC-1', 'EV-1', 'RES-1'];

    const forward = store.getChain('REQ-1', 'forward');
    expect(forward.nodes.map((node) => node.node_id)).toEqual(expected);
    expect(forward.edges).toHaveLength(6);
    expect(forward.complete).toBe(true);
    expect(forward.gaps).toEqual([]);

    const backward = store.getChain('RES-1', 'backward');
    expect(backward.nodes.map((node) => node.node_id)).toEqual([...expected].reverse());
    expect(backward.edges).toHaveLength(6);
    expect(backward.complete).toBe(true);
    expect(backward.gaps).toEqual([]);

    // Consulta desde el medio de la cadena (unión de ambos sentidos).
    expect(store.validateChain('TC-1')).toEqual({ complete: true, gaps: [] });

    // Persistencia real: una nueva instancia lee la misma cadena desde disco.
    const reloaded = new TraceStore(testRoot);
    expect(reloaded.getChain('REQ-1', 'forward').nodes.map((n) => n.node_id)).toEqual(expected);
    expect(reloaded.validateChain('RES-1').complete).toBe(true);
  });

  test('2. cadena incompleta reporta gaps y complete=false', () => {
    const store = new TraceStore(testRoot);
    for (const node of [
      makeNode('REQ-2', 'REQUIREMENT', 'Requisito incompleto'),
      makeNode('STORY-2', 'STORY', 'Historia incompleta'),
      makeNode('AC-2', 'ACCEPTANCE_CRITERION', 'AC incompleto'),
      makeNode('TC-2', 'TEST_CASE', 'TC sin ejecución'),
    ]) {
      store.addNode(node);
    }
    store.link('REQ-2', 'STORY-2', 'defines');
    store.link('STORY-2', 'AC-2', 'derives');
    store.link('AC-2', 'TC-2', 'covered_by');

    const chain = store.getChain('REQ-2', 'forward');
    expect(chain.nodes.map((node) => node.node_id)).toEqual(['REQ-2', 'STORY-2', 'AC-2', 'TC-2']);
    expect(chain.complete).toBe(false);
    expect(chain.gaps).toEqual(expect.arrayContaining(['EXECUTION', 'EVIDENCE', 'RESULT']));
    expect(store.validateChain('REQ-2')).toEqual({ complete: false, gaps: chain.gaps });
  });

  test('3. confirmResult sin evidencia → confirmed=false (NO EVIDENCE = NO CONFIRMED RESULT)', () => {
    const store = fullChain();

    const withoutIds = store.confirmResult('RES-1', []);
    expect(withoutIds.confirmed).toBe(false);
    expect(withoutIds.reason).toMatch(/NO EVIDENCE = NO CONFIRMED RESULT/);

    const withUnknownIds = store.confirmResult('RES-1', ['EV-NO-EXISTE']);
    expect(withUnknownIds.confirmed).toBe(false);
    expect(withUnknownIds.reason).toMatch(/NO EVIDENCE = NO CONFIRMED RESULT/);

    // La negativa también queda persistida y es verificable.
    const reloaded = new TraceStore(testRoot);
    const resultNode = reloaded.getNode('RES-1');
    expect(resultNode).not.toBeNull();
    expect(resultNode?.metadata['confirmed']).toBe(false);
    expect(String(resultNode?.metadata['confirmation_reason'])).toMatch(/NO EVIDENCE/);
  });

  test('4. confirmResult con evidencia vinculada → confirmed=true', () => {
    const store = fullChain();
    store.addNode(makeNode('EV-UNLINKED', 'EVIDENCE', 'Evidencia no vinculada'));

    const unlinked = store.confirmResult('RES-1', ['EV-UNLINKED']);
    expect(unlinked.confirmed).toBe(false);
    expect(unlinked.reason).toMatch(/NO VINCULADA/);

    const confirmed = store.confirmResult('RES-1', ['EV-1']);
    expect(confirmed.confirmed).toBe(true);
    expect(confirmed.reason).toMatch(/CONFIRMED/);

    const reloaded = new TraceStore(testRoot);
    const resultNode = reloaded.getNode('RES-1');
    expect(resultNode?.metadata['confirmed']).toBe(true);
    expect(resultNode?.metadata['confirmation_evidence_ids']).toEqual(['EV-1']);
    expect(typeof resultNode?.metadata['confirmed_at']).toBe('string');
    expect(resultNode?.metadata['confirmation_reason']).toBeUndefined();
  });

  test('5. aislamiento entre proyectos (archivos, consultas y enlaces)', () => {
    const store = new TraceStore(testRoot);
    store.addNode(makeNode('REQ-A', 'REQUIREMENT', 'Req A'));
    store.addNode(makeNode('TC-A', 'TEST_CASE', 'TC A'));
    store.link('REQ-A', 'TC-A', 'covered_by');

    store.addNode(makeNode('REQ-B', 'REQUIREMENT', 'Req B', PROJECT_B));
    store.addNode(makeNode('TC-B', 'TEST_CASE', 'TC B', PROJECT_B));
    store.link('REQ-B', 'TC-B', 'covered_by');

    const dirA = store.getProjectDirectory(PROJECT_A);
    const dirB = store.getProjectDirectory(PROJECT_B);
    expect(dirA).not.toBe(dirB);
    expect(existsSync(join(dirA, 'traceability.json'))).toBe(true);
    expect(existsSync(join(dirB, 'traceability.json'))).toBe(true);

    const chainA = store.getChain('REQ-A', 'forward');
    expect(chainA.nodes.map((node) => node.node_id)).toEqual(['REQ-A', 'TC-A']);
    expect(chainA.nodes.some((node) => node.project_id === PROJECT_B)).toBe(false);

    expect(() => store.link('REQ-A', 'TC-B', 'cross-project')).toThrow(/proyectos distintos/i);
    expect(() =>
      store.addNode(makeNode('REQ-A', 'REQUIREMENT', 'Req A duplicado', PROJECT_B))
    ).toThrow(/ya está registrado/i);

    const reloadedB = new TraceStore(testRoot);
    expect(reloadedB.getChain('REQ-B', 'forward').nodes.map((n) => n.node_id)).toEqual([
      'REQ-B',
      'TC-B',
    ]);
  });

  test('6. getTestsForRequirement y getRequirementsForIncident', () => {
    const store = fullChain();
    store.addNode(makeNode('TC-1B', 'TEST_CASE', 'TC alternativo'));
    store.link('AC-1', 'TC-1B', 'covered_by');
    store.addNode(makeNode('INC-1', 'INCIDENT', 'Incidente de login'));
    store.link('RES-1', 'INC-1', 'raises');

    expect(store.getTestsForRequirement('REQ-1').map((n) => n.node_id).sort()).toEqual([
      'TC-1',
      'TC-1B',
    ]);
    expect(store.getRequirementsForIncident('INC-1').map((n) => n.node_id)).toEqual(['REQ-1']);

    // Un proyecto distinto no contamina las consultas.
    store.addNode(makeNode('REQ-OTHER', 'REQUIREMENT', 'Req otro', PROJECT_B));
    store.addNode(makeNode('TC-OTHER', 'TEST_CASE', 'TC otro', PROJECT_B));
    store.link('REQ-OTHER', 'TC-OTHER', 'covered_by');

    expect(store.getTestsForRequirement('REQ-1').map((n) => n.node_id).sort()).toEqual([
      'TC-1',
      'TC-1B',
    ]);
    expect(store.getTestsForRequirement('REQ-OTHER').map((n) => n.node_id)).toEqual(['TC-OTHER']);
    expect(store.getRequirementsForIncident('INC-1').map((n) => n.node_id)).toEqual(['REQ-1']);
  });
});
