/**
 * M-30 - Store persistente de pipeline.
 *
 * Persistencia por proyecto (aislamiento), idempotencia por `dedup_key`,
 * historial de ejecuciones, resultados, artefactos y aprobaciones. El store
 * nunca guarda el payload crudo ni credenciales: solo eventos normalizados,
 * hashes y resultados verificables.
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import type {
  PipelineApproval,
  PipelineEvent,
  PipelineExecution,
  PipelineExecutionHistory,
  PipelineExecutionHistoryEntry,
  PipelineResult,
  PipelineStoredEvent,
} from './pipeline-contracts.js';

interface PipelineLock {
  execution_id: string;
  acquired_at: string;
}

interface PipelineStateFile {
  version: 1;
  project_id: string;
  updated_at: string;
  events: PipelineStoredEvent[];
  executions: PipelineExecution[];
  results: Record<string, PipelineResult>;
  approvals: PipelineApproval[];
  locks: Record<string, PipelineLock>;
}

export interface RecordEventResult {
  event: PipelineStoredEvent;
  duplicate: boolean;
  existing?: PipelineStoredEvent;
}

const TERMINAL_EXECUTION_STATUSES = new Set([
  'BLOCKED',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
  'ERROR',
  'INTERRUPTED',
]);

function safeSegment(value: string): string {
  const normalized = value.replace(/[^a-zA-Z0-9._-]/g, '_');
  return normalized.length > 0 ? normalized : 'unknown';
}

function emptyState(projectId: string): PipelineStateFile {
  return {
    version: 1,
    project_id: projectId,
    updated_at: new Date().toISOString(),
    events: [],
    executions: [],
    results: {},
    approvals: [],
    locks: {},
  };
}

export function pipelineStateHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export class PipelineStore {
  readonly root_dir: string;

  constructor(rootDir: string) {
    this.root_dir = rootDir;
    mkdirSync(rootDir, { recursive: true });
  }

  projectDir(projectId: string): string {
    return join(this.root_dir, 'projects', safeSegment(projectId));
  }

  statePath(projectId: string): string {
    return join(this.projectDir(projectId), 'state.json');
  }

  private load(projectId: string): PipelineStateFile {
    const file = this.statePath(projectId);
    if (!existsSync(file)) return emptyState(projectId);
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<PipelineStateFile>;
      return {
        ...emptyState(projectId),
        ...parsed,
        version: 1,
        project_id: projectId,
        events: Array.isArray(parsed.events) ? parsed.events : [],
        executions: Array.isArray(parsed.executions) ? parsed.executions : [],
        results: parsed.results && typeof parsed.results === 'object' ? parsed.results : {},
        approvals: Array.isArray(parsed.approvals) ? parsed.approvals : [],
        locks: parsed.locks && typeof parsed.locks === 'object' ? parsed.locks : {},
      };
    } catch {
      // Un state corrupto no se reescribe silenciosamente: se conserva el
      // archivo y se arranca vacio para no inventar resultados historicos.
      const corrupt = `${file}.corrupt-${Date.now()}`;
      try { writeFileSync(corrupt, readFileSync(file)); } catch { /* read-only best effort */ }
      return emptyState(projectId);
    }
  }

  private save(projectId: string, state: PipelineStateFile): void {
    const dir = this.projectDir(projectId);
    mkdirSync(dir, { recursive: true });
    state.updated_at = new Date().toISOString();
    writeFileSync(this.statePath(projectId), JSON.stringify(state, null, 2), 'utf8');
  }

  listProjectIds(): string[] {
    const projectsDir = join(this.root_dir, 'projects');
    if (!existsSync(projectsDir)) return [];
    return readdirSync(projectsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  }

  recordEvent(event: PipelineEvent): RecordEventResult {
    const state = this.load(event.project_id);
    const existing = state.events.find((e) => e.dedup_key === event.dedup_key)
      ?? state.events.find((e) => e.event_id === event.event_id);
    if (existing) {
      return { event: existing, duplicate: true, existing };
    }
    const stored: PipelineStoredEvent = {
      event_id: event.event_id,
      delivery_id: event.delivery_id,
      project_id: event.project_id,
      provider: event.provider,
      event_type: event.event_type,
      received_at: event.received_at,
      dedup_key: event.dedup_key,
      origin_verified: event.origin_verified,
      repository: event.repository,
      ref: event.ref,
      head_sha: event.head_sha,
      actor: event.actor,
      snapshot: { ...event },
    };
    state.events.push(stored);
    this.save(event.project_id, state);
    return { event: stored, duplicate: false };
  }

  recordRejectedEvent(event: Partial<PipelineEvent> & {
    project_id: string;
    provider: PipelineEvent['provider'];
    event_type: PipelineEvent['event_type'];
    delivery_id: string;
    dedup_key: string;
    repository: string;
    reason: string;
  }): PipelineStoredEvent {
    const state = this.load(event.project_id);
    const existing = state.events.find((e) => e.dedup_key === event.dedup_key);
    if (existing) return existing;
    const stored: PipelineStoredEvent = {
      event_id: event.event_id ?? `REJECTED-${pipelineStateHash(event.dedup_key).slice(0, 16)}`,
      delivery_id: event.delivery_id,
      project_id: event.project_id,
      provider: event.provider,
      event_type: event.event_type,
      received_at: event.received_at ?? new Date().toISOString(),
      dedup_key: event.dedup_key,
      origin_verified: false,
      repository: event.repository,
      ref: event.ref ?? null,
      head_sha: event.head_sha ?? null,
      actor: event.actor ?? 'unknown',
      rejected_reason: event.reason,
    };
    state.events.push(stored);
    this.save(event.project_id, state);
    return stored;
  }

  getEvent(projectId: string, eventId: string): PipelineStoredEvent | undefined {
    return this.load(projectId).events.find((e) => e.event_id === eventId);
  }

  findEventByDedupKey(projectId: string, dedupKey: string): PipelineStoredEvent | undefined {
    return this.load(projectId).events.find((e) => e.dedup_key === dedupKey);
  }

  listEvents(projectId: string): PipelineStoredEvent[] {
    return this.load(projectId).events.slice().sort((a, b) => b.received_at.localeCompare(a.received_at));
  }

  findEventByDeliveryId(projectId: string, deliveryId: string): PipelineStoredEvent | undefined {
    return this.load(projectId).events.find((e) => e.delivery_id === deliveryId);
  }

  saveEventExecution(projectId: string, eventId: string, executionId: string): void {
    const state = this.load(projectId);
    const event = state.events.find((e) => e.event_id === eventId);
    if (event) event.execution_id = executionId;
    this.save(projectId, state);
  }

  saveExecution(execution: PipelineExecution): void {
    const state = this.load(execution.project_id);
    const index = state.executions.findIndex((e) => e.execution_id === execution.execution_id);
    if (index >= 0) state.executions[index] = { ...execution };
    else state.executions.push({ ...execution });
    this.save(execution.project_id, state);
  }

  touchExecution(projectId: string, executionId: string, at = new Date().toISOString()): void {
    const state = this.load(projectId);
    const execution = state.executions.find((e) => e.execution_id === executionId);
    if (!execution) return;
    execution.heartbeat_at = at;
    execution.updated_at = at;
    this.save(projectId, state);
  }

  getExecution(projectId: string, executionId: string): PipelineExecution | undefined {
    return this.load(projectId).executions.find((e) => e.execution_id === executionId);
  }

  findExecutionByEvent(projectId: string, eventId: string): PipelineExecution | undefined {
    return this.load(projectId).executions
      .filter((e) => e.event_id === eventId)
      .sort((a, b) => b.attempt - a.attempt)[0];
  }

  listExecutions(projectId: string): PipelineExecution[] {
    return this.load(projectId).executions
      .slice()
      .sort((a, b) => b.started_at.localeCompare(a.started_at));
  }

  activeExecutionForLock(projectId: string, lockKey: string): PipelineExecution | undefined {
    const state = this.load(projectId);
    const lock = state.locks[lockKey];
    if (!lock) return undefined;
    const execution = state.executions.find((e) => e.execution_id === lock.execution_id);
    if (!execution) return undefined;
    return TERMINAL_EXECUTION_STATUSES.has(execution.status) ? undefined : execution;
  }

  acquireLock(projectId: string, lockKey: string, executionId: string): boolean {
    const state = this.load(projectId);
    const lock = state.locks[lockKey];
    if (lock) {
      const execution = state.executions.find((e) => e.execution_id === lock.execution_id);
      if (execution && !TERMINAL_EXECUTION_STATUSES.has(execution.status)) return false;
    }
    state.locks[lockKey] = { execution_id: executionId, acquired_at: new Date().toISOString() };
    this.save(projectId, state);
    return true;
  }

  releaseLock(projectId: string, lockKey: string, executionId: string): void {
    const state = this.load(projectId);
    const lock = state.locks[lockKey];
    if (lock?.execution_id === executionId) {
      delete state.locks[lockKey];
      this.save(projectId, state);
    }
  }

  saveResult(result: PipelineResult): void {
    const state = this.load(result.project_id);
    state.results[result.execution_id] = result;
    this.save(result.project_id, state);
  }

  getResult(projectId: string, executionId: string): PipelineResult | undefined {
    return this.load(projectId).results[executionId];
  }

  listResults(projectId: string): PipelineResult[] {
    return Object.values(this.load(projectId).results);
  }

  saveApproval(approval: PipelineApproval): void {
    const state = this.load(approval.project_id);
    const index = state.approvals.findIndex((a) => a.approval_id === approval.approval_id);
    if (index >= 0) state.approvals[index] = { ...approval };
    else state.approvals.push({ ...approval });
    this.save(approval.project_id, state);
  }

  getApproval(projectId: string, approvalId: string): PipelineApproval | undefined {
    return this.load(projectId).approvals.find((a) => a.approval_id === approvalId);
  }

  listApprovals(projectId: string, executionId?: string): PipelineApproval[] {
    return this.load(projectId).approvals
      .filter((a) => executionId === undefined || a.execution_id === executionId);
  }

  history(projectId: string): PipelineExecutionHistory {
    const executions = this.listExecutions(projectId);
    const entries: PipelineExecutionHistoryEntry[] = executions.map((e) => ({
      execution_id: e.execution_id,
      event_id: e.event_id,
      project_id: e.project_id,
      policy_id: e.policy_id,
      attempt: e.attempt,
      status: e.status,
      result_status: e.result_status,
      exit_code: e.exit_code,
      started_at: e.started_at,
      ended_at: e.ended_at,
      mission_id: e.mission_id,
      retry_of: e.retry_of,
      duplicate_of: e.duplicate_of,
      summary: e.summary,
    }));
    return {
      history_id: `PLH-${pipelineStateHash({ projectId, ids: entries.map((e) => e.execution_id) }).slice(0, 16)}`,
      project_id: projectId,
      generated_at: new Date().toISOString(),
      total: entries.length,
      entries,
    };
  }

  /**
   * Recuperacion tras un proceso interrumpido: solo marca ejecuciones no
   * terminales cuyo heartbeat sea anterior al umbral. No ejecuta tests ni
   * inventa resultados; deja la ejecucion INTERRUPTED para retry manual.
   */
  recoverInterrupted(projectId: string, staleAfterMs: number, nowMs = Date.now()): PipelineExecution[] {
    const state = this.load(projectId);
    const recovered: PipelineExecution[] = [];
    for (const execution of state.executions) {
      if (TERMINAL_EXECUTION_STATUSES.has(execution.status)) continue;
      const heartbeat = new Date(execution.heartbeat_at).getTime();
      const age = Number.isFinite(heartbeat) ? nowMs - heartbeat : Number.POSITIVE_INFINITY;
      if (staleAfterMs > 0 && age < staleAfterMs) continue;
      execution.status = 'INTERRUPTED';
      execution.ended_at = new Date(nowMs).toISOString();
      execution.updated_at = execution.ended_at;
      execution.error = `Ejecucion interrumpida: sin heartbeat valido dentro de ${staleAfterMs}ms`;
      execution.result_status = 'INCONCLUSIVE';
      execution.exit_code = 4;
      recovered.push({ ...execution });
      for (const [key, lock] of Object.entries(state.locks)) {
        if (lock.execution_id === execution.execution_id) delete state.locks[key];
      }
    }
    if (recovered.length > 0) this.save(projectId, state);
    return recovered;
  }

  /** Solo para pruebas/administracion local: elimina el estado de un proyecto. */
  clearProject(projectId: string): void {
    const file = this.statePath(projectId);
    if (existsSync(file)) writeFileSync(file, JSON.stringify(emptyState(projectId), null, 2), 'utf8');
  }
}
