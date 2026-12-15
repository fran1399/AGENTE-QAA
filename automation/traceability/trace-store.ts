// M-21 — Trazabilidad Integral (persistencia y consulta).
//
// Persistencia real en JSON con un archivo por proyecto (aislamiento M-10):
//   <root>/<project-segment>/traceability.json
//
// Consultas forward/backward sobre la cadena:
//   REQUISITO → HISTORIA → CRITERIO DE ACEPTACIÓN → TEST CASE → EJECUCIÓN
//   → EVIDENCIA → RESULTADO → INCIDENCIA
//
// Garantías: NO EVIDENCE = NO CONFIRMED RESULT (confirmResult exige evidencia
// existente y vinculada al RESULT); FAIL ≠ APP_BUG (un INCIDENT es otro nodo,
// no se deduce automáticamente del RESULT).

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  TraceEdge,
  TraceNode,
  TraceNodeType,
  TraceQueryResult,
} from './trace-base.js';

const STORE_FILE = 'traceability.json';
const SCHEMA_VERSION = 1;
const DEFAULT_ROOT = 'automation/.traceability';

const TRACE_NODE_TYPES: TraceNodeType[] = [
  'REQUIREMENT',
  'STORY',
  'ACCEPTANCE_CRITERION',
  'TEST_CASE',
  'AUTOMATION',
  'EXECUTION',
  'EVIDENCE',
  'RESULT',
  'INCIDENT',
];

/** Etapas que deben estar presentes para considerar completa la cadena. */
const LEGACY_CHAIN_STAGES: TraceNodeType[] = [
  'REQUIREMENT',
  'STORY',
  'ACCEPTANCE_CRITERION',
  'TEST_CASE',
  'EXECUTION',
  'EVIDENCE',
];

/** Cadena extendida M-28: incluye AUTOMATION entre TEST_CASE y EXECUTION. */
const M28_CHAIN_STAGES: TraceNodeType[] = [
  'REQUIREMENT',
  'STORY',
  'ACCEPTANCE_CRITERION',
  'TEST_CASE',
  'AUTOMATION',
  'EXECUTION',
  'EVIDENCE',
];

interface TraceStoreFile {
  schema_version: number;
  project_id: string;
  nodes: TraceNode[];
  edges: TraceEdge[];
  updated_at: string;
}

interface Snapshot {
  nodesById: Map<string, TraceNode>;
  edges: TraceEdge[];
}

interface ChainCollection {
  nodes: TraceNode[];
  edges: TraceEdge[];
}

function repoRoot(): string {
  return resolve(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
}

function defaultRoot(): string {
  return resolve(repoRoot(), DEFAULT_ROOT);
}

function now(): string {
  return new Date().toISOString();
}

/** Copia profunda simple: evita que el llamador mute el estado persistido. */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isNonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Segmento de directorio derivado del project_id. Se añade un hash corto para
 * que dos IDs distintos nunca colisionen tras la sanitización (M-10).
 */
function projectSegment(projectId: string): string {
  const base =
    projectId.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+|\.+$/g, '').slice(0, 80) ||
    'project';
  const hash = createHash('sha256').update(projectId).digest('hex').slice(0, 8);
  return `${base}-${hash}`;
}

/**
 * Evalúa una colección de nodos: la cadena está completa cuando están todas
 * las etapas canónicas y además existe un terminal (RESULT o INCIDENT).
 * `gaps` nombra los tipos ausentes; 'RESULT' se usa cuando no hay terminal.
 */
function assessChain(nodes: TraceNode[]): { complete: boolean; gaps: string[] } {
  const present = new Set<TraceNodeType>(nodes.map((node) => node.type));
  const stages = present.has('AUTOMATION') ? M28_CHAIN_STAGES : LEGACY_CHAIN_STAGES;
  const gaps: string[] = [];
  for (const stage of stages) {
    if (!present.has(stage)) {
      gaps.push(stage);
    }
  }
  if (!present.has('RESULT') && !present.has('INCIDENT')) {
    gaps.push('RESULT');
  }
  return { complete: gaps.length === 0, gaps };
}

function edgeKey(edge: TraceEdge): string {
  return `${edge.from}\u0000${edge.to}\u0000${edge.relation}`;
}

export class TraceStore {
  private readonly rootDir: string;

  constructor(rootDir: string = defaultRoot()) {
    if (!isNonEmpty(rootDir)) {
      throw new Error('TraceStore requiere un directorio raíz válido');
    }
    this.rootDir = resolve(rootDir);
  }

  /** Directorio aislado donde se persiste la trazabilidad del proyecto. */
  getProjectDirectory(projectId: string): string {
    if (!isNonEmpty(projectId)) {
      throw new Error('project_id es obligatorio');
    }
    return join(this.rootDir, projectSegment(projectId));
  }

  private storePath(projectId: string): string {
    return join(this.getProjectDirectory(projectId), STORE_FILE);
  }

  private emptyStore(projectId: string): TraceStoreFile {
    return {
      schema_version: SCHEMA_VERSION,
      project_id: projectId,
      nodes: [],
      edges: [],
      updated_at: now(),
    };
  }

  private readStoreFile(path: string): TraceStoreFile {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`No se pudo leer la trazabilidad (${path}): ${detail}`);
    }
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !Array.isArray((parsed as TraceStoreFile).nodes) ||
      !Array.isArray((parsed as TraceStoreFile).edges)
    ) {
      throw new Error(`Store de trazabilidad inválido (${path})`);
    }
    return parsed as TraceStoreFile;
  }

  private loadStore(projectId: string): TraceStoreFile {
    const path = this.storePath(projectId);
    if (!existsSync(path)) {
      return this.emptyStore(projectId);
    }
    return this.readStoreFile(path);
  }

  private saveStore(projectId: string, store: TraceStoreFile): void {
    const dir = this.getProjectDirectory(projectId);
    mkdirSync(dir, { recursive: true });
    store.schema_version = SCHEMA_VERSION;
    store.project_id = projectId;
    store.updated_at = now();
    writeFileSync(join(dir, STORE_FILE), JSON.stringify(store, null, 2), 'utf8');
  }

  private allStores(): TraceStoreFile[] {
    if (!existsSync(this.rootDir)) {
      return [];
    }
    const stores: TraceStoreFile[] = [];
    for (const entry of readdirSync(this.rootDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) {
        continue;
      }
      const path = join(this.rootDir, entry.name, STORE_FILE);
      if (existsSync(path)) {
        stores.push(this.readStoreFile(path));
      }
    }
    return stores;
  }

  private snapshot(): Snapshot {
    const nodesById = new Map<string, TraceNode>();
    const edges: TraceEdge[] = [];
    for (const store of this.allStores()) {
      for (const node of store.nodes) {
        nodesById.set(node.node_id, clone(node));
      }
      for (const edge of store.edges) {
        edges.push(clone(edge));
      }
    }
    return { nodesById, edges };
  }

  private findOwnerNode(nodeId: string): { store: TraceStoreFile; node: TraceNode } | null {
    for (const store of this.allStores()) {
      const node = store.nodes.find((candidate) => candidate.node_id === nodeId);
      if (node) {
        return { store, node };
      }
    }
    return null;
  }

  /** Recorre el grafo desde `nodeId` en la dirección indicada. */
  private collectFrom(
    nodeId: string,
    direction: 'forward' | 'backward',
    snapshot: Snapshot
  ): ChainCollection {
    if (!snapshot.nodesById.has(nodeId)) {
      return { nodes: [], edges: [] };
    }
    const visited = new Set<string>([nodeId]);
    const queue: string[] = [nodeId];
    const usedEdges = new Set<string>();

    for (let index = 0; index < queue.length; index += 1) {
      const current = queue[index];
      for (const edge of snapshot.edges) {
        const next =
          direction === 'forward'
            ? edge.from === current
              ? edge.to
              : null
            : edge.to === current
              ? edge.from
              : null;
        if (next === null) {
          continue;
        }
        usedEdges.add(edgeKey(edge));
        if (!visited.has(next) && snapshot.nodesById.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }

    return {
      nodes: [...visited].map((id) => clone(snapshot.nodesById.get(id) as TraceNode)),
      edges: snapshot.edges.filter((edge) => usedEdges.has(edgeKey(edge))).map(clone),
    };
  }

  private collect(nodeId: string, direction: 'forward' | 'backward'): ChainCollection {
    return this.collectFrom(nodeId, direction, this.snapshot());
  }

  /** Registra un nodo. El ID debe ser único en todos los proyectos. */
  addNode(node: TraceNode): TraceNode {
    if (!node || !isNonEmpty(node.node_id)) {
      throw new Error('No se puede registrar un nodo sin node_id');
    }
    if (!isNonEmpty(node.project_id)) {
      throw new Error('No se puede registrar un nodo sin project_id');
    }
    if (!TRACE_NODE_TYPES.includes(node.type)) {
      throw new Error(`Tipo de nodo no soportado: ${String(node.type)}`);
    }
    if (!isNonEmpty(node.label)) {
      throw new Error(`El nodo ${node.node_id} requiere una etiqueta`);
    }
    if (this.findOwnerNode(node.node_id)) {
      throw new Error(`El nodo ya está registrado: ${node.node_id}`);
    }

    const stored = clone(node);
    if (!isNonEmpty(stored.created_at)) {
      stored.created_at = now();
    }
    const store = this.loadStore(stored.project_id);
    store.nodes.push(stored);
    this.saveStore(stored.project_id, store);
    return clone(stored);
  }

  /** Obtiene un nodo por ID (búsqueda global entre proyectos). */
  /** Nodos del proyecto aislado (lectura directa de su store). */
  listNodes(projectId: string): TraceNode[] {
    return clone(this.loadStore(projectId).nodes);
  }

  /** Aristas del proyecto aislado. */
  listEdges(projectId: string): TraceEdge[] {
    return clone(this.loadStore(projectId).edges);
  }

  getNode(nodeId: string): TraceNode | null {
    const found = this.findOwnerNode(nodeId);
    return found ? clone(found.node) : null;
  }

  /** Enlaza dos nodos. Solo se permiten aristas dentro del mismo proyecto. */
  link(from: string, to: string, relation: string): TraceEdge {
    if (!isNonEmpty(from) || !isNonEmpty(to) || !isNonEmpty(relation)) {
      throw new Error('link requiere from, to y relation no vacíos');
    }
    const source = this.findOwnerNode(from);
    const target = this.findOwnerNode(to);
    if (!source || !target) {
      throw new Error(`No se puede enlazar: nodo no encontrado (${from} -> ${to})`);
    }
    if (source.store.project_id !== target.store.project_id) {
      throw new Error(
        `No se pueden enlazar nodos de proyectos distintos (aislamiento M-10): ${from} -> ${to}`
      );
    }

    const edge: TraceEdge = { from, to, relation };
    const existing = source.store.edges.find(
      (candidate) =>
        candidate.from === from && candidate.to === to && candidate.relation === relation
    );
    if (existing) {
      return clone(existing);
    }
    source.store.edges.push(clone(edge));
    this.saveStore(source.store.project_id, source.store);
    return clone(edge);
  }

  /** Consulta la cadena en ambos sentidos, indicando complete y gaps. */
  getChain(nodeId: string, direction: 'forward' | 'backward'): TraceQueryResult {
    if (!isNonEmpty(nodeId)) {
      throw new Error('node_id es obligatorio');
    }
    const collected = this.collect(nodeId, direction);
    return { ...collected, ...assessChain(collected.nodes) };
  }

  /**
   * Verifica que la cadena que contiene `nodeId` llegue de REQUIREMENT a
   * RESULT/INCIDENT y que estén todas las etapas intermedias.
   */
  validateChain(nodeId: string): { complete: boolean; gaps: string[] } {
    if (!isNonEmpty(nodeId)) {
      throw new Error('node_id es obligatorio');
    }
    const snapshot = this.snapshot();
    const forward = this.collectFrom(nodeId, 'forward', snapshot);
    const backward = this.collectFrom(nodeId, 'backward', snapshot);
    const nodesById = new Map<string, TraceNode>();
    for (const node of [...forward.nodes, ...backward.nodes]) {
      nodesById.set(node.node_id, node);
    }
    return assessChain([...nodesById.values()]);
  }

  /**
   * Confirma un RESULT solo si se aportan IDs de nodos EVIDENCE existentes y
   * vinculados a dicho resultado (en cualquier dirección de la arista).
   * Sin evidencia: NO EVIDENCE = NO CONFIRMED RESULT.
   */
  confirmResult(
    resultNodeId: string,
    evidenceIds: string[]
  ): { confirmed: boolean; reason: string } {
    const owner = this.findOwnerNode(resultNodeId);
    if (!owner) {
      return { confirmed: false, reason: `RESULT no encontrado: ${resultNodeId}` };
    }
    if (owner.node.type !== 'RESULT') {
      return {
        confirmed: false,
        reason: `El nodo ${resultNodeId} es ${owner.node.type}, no RESULT`,
      };
    }

    const snapshot = this.snapshot();
    const backwards = this.collectFrom(resultNodeId, 'backward', snapshot);
    const forwards = this.collectFrom(resultNodeId, 'forward', snapshot);
    const reachable = new Set<string>([
      ...backwards.nodes.map((node) => node.node_id),
      ...forwards.nodes.map((node) => node.node_id),
    ]);

    const provided = [...new Set(evidenceIds)].filter(isNonEmpty);
    const evidenceNodes = provided
      .map((id) => snapshot.nodesById.get(id))
      .filter((node): node is TraceNode => node !== undefined && node.type === 'EVIDENCE');

    if (evidenceNodes.length === 0) {
      owner.node.metadata['confirmed'] = false;
      owner.node.metadata['confirmation_reason'] =
        'NO EVIDENCE = NO CONFIRMED RESULT: no se aportaron nodos EVIDENCE existentes';
      this.saveStore(owner.store.project_id, owner.store);
      return {
        confirmed: false,
        reason: 'NO EVIDENCE = NO CONFIRMED RESULT: no se aportaron nodos EVIDENCE existentes',
      };
    }

    const unlinked = evidenceNodes
      .map((node) => node.node_id)
      .filter((id) => !reachable.has(id));
    if (unlinked.length > 0) {
      const reason = `EVIDENCIA NO VINCULADA al resultado ${resultNodeId}: ${unlinked.join(', ')}`;
      owner.node.metadata['confirmed'] = false;
      owner.node.metadata['confirmation_reason'] = reason;
      this.saveStore(owner.store.project_id, owner.store);
      return { confirmed: false, reason };
    }

    owner.node.metadata['confirmed'] = true;
    owner.node.metadata['confirmed_at'] = now();
    owner.node.metadata['confirmation_evidence_ids'] = evidenceNodes.map((node) => node.node_id);
    delete owner.node.metadata['confirmation_reason'];
    this.saveStore(owner.store.project_id, owner.store);
    return {
      confirmed: true,
      reason: `CONFIRMED: ${evidenceNodes.length} evidencia(s) vinculada(s) a ${resultNodeId}`,
    };
  }

  /** TEST_CASEs alcanzables desde un REQUIREMENT (hacia delante). */
  getTestsForRequirement(reqId: string): TraceNode[] {
    const owner = this.findOwnerNode(reqId);
    if (!owner || owner.node.type !== 'REQUIREMENT') {
      return [];
    }
    return this.collect(reqId, 'forward').nodes.filter((node) => node.type === 'TEST_CASE');
  }

  /** REQUIREMENTs alcanzables desde un INCIDENT (hacia atrás). */
  getRequirementsForIncident(incidentId: string): TraceNode[] {
    const owner = this.findOwnerNode(incidentId);
    if (!owner || owner.node.type !== 'INCIDENT') {
      return [];
    }
    return this.collect(incidentId, 'backward').nodes.filter(
      (node) => node.type === 'REQUIREMENT'
    );
  }
}
