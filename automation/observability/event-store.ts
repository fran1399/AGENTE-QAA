import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { EventQuery, ObservabilityEvent, ObservabilityRetentionPolicy, PagedResult } from './observability-contracts.js';
import { DEFAULT_RETENTION } from './observability-contracts.js';

const STORE_FILE = 'events.json';
const DEFAULT_ROOT = 'automation/.observability';

function repoRoot(): string { return resolve(dirname(dirname(dirname(fileURLToPath(import.meta.url))))); }
function now(): string { return new Date().toISOString(); }
function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)); }
function safeId(input: string): string {
  const base = input.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'project';
  const hash = createHash('sha256').update(input).digest('hex').slice(0, 8);
  return `${base}-${hash}`;
}
const SENSITIVE_KEY = /password|secret|token|api[_-]?key|credential|private[_-]?key|authorization/i;
function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED]';
  if (Array.isArray(value)) return value.map(v => sanitize(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) ? '[REDACTED]' : sanitize(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string' && value.length > 2000) return value.slice(0, 2000) + '…[TRUNCATED]';
  return value;
}

interface EventStoreFile { schema_version: 1; project_id: string; updated_at: string; events: ObservabilityEvent[]; }

export class EventStore {
  private readonly rootDir: string;
  private readonly retention: ObservabilityRetentionPolicy;
  constructor(rootDir = resolve(repoRoot(), DEFAULT_ROOT), retention: Partial<ObservabilityRetentionPolicy> = {}) {
    this.rootDir = resolve(rootDir);
    this.retention = { ...DEFAULT_RETENTION, ...retention };
    mkdirSync(this.rootDir, { recursive: true });
  }

  getProjectDir(projectId: string): string { return join(this.rootDir, safeId(projectId)); }
  private file(projectId: string): string { return join(this.getProjectDir(projectId), STORE_FILE); }

  private read(projectId: string): EventStoreFile {
    const f = this.file(projectId);
    if (!existsSync(f)) return { schema_version: 1, project_id: projectId, updated_at: now(), events: [] };
    try {
      const parsed = JSON.parse(readFileSync(f, 'utf8')) as EventStoreFile;
      if (!parsed || !Array.isArray(parsed.events)) throw new Error('invalid');
      return { schema_version: 1, project_id: projectId, updated_at: parsed.updated_at ?? now(), events: parsed.events };
    } catch {
      return { schema_version: 1, project_id: projectId, updated_at: now(), events: [] };
    }
  }

  private write(projectId: string, data: EventStoreFile): void {
    const dir = this.getProjectDir(projectId);
    mkdirSync(dir, { recursive: true });
    const f = this.file(projectId);
    const tmp = f + '.tmp';
    writeFileSync(tmp, JSON.stringify({ ...data, updated_at: now() }, null, 2), 'utf8');
    renameSync(tmp, f);
  }

  append(input: Omit<ObservabilityEvent, 'event_id' | 'timestamp'> & { event_id?: string; timestamp?: string }): ObservabilityEvent {
    const projectId = input.project_id;
    const store = this.read(projectId);
    const event: ObservabilityEvent = {
      ...input,
      event_id: input.event_id ?? `EVT-${randomUUID()}`,
      timestamp: input.timestamp ?? now(),
      metadata: sanitize(input.metadata ?? {}) as Record<string, unknown>,
    };
    // idempotency: if same event_id exists, return existing
    const existing = store.events.find(e => e.event_id === event.event_id);
    if (existing) return clone(existing);
    store.events.push(event);
    this.applyRetention(store);
    this.write(projectId, store);
    return clone(event);
  }

  appendMany(events: Array<Omit<ObservabilityEvent, 'event_id' | 'timestamp'> & { event_id?: string; timestamp?: string }>): ObservabilityEvent[] {
    const byProject = new Map<string, typeof events>();
    for (const e of events) {
      const arr = byProject.get(e.project_id) ?? [];
      arr.push(e);
      byProject.set(e.project_id, arr);
    }
    const out: ObservabilityEvent[] = [];
    for (const [projectId, arr] of byProject) {
      const store = this.read(projectId);
      for (const input of arr) {
        const event: ObservabilityEvent = {
          ...input,
          event_id: input.event_id ?? `EVT-${randomUUID()}`,
          timestamp: input.timestamp ?? now(),
          metadata: sanitize(input.metadata ?? {}) as Record<string, unknown>,
        };
        if (store.events.some(e => e.event_id === event.event_id)) { out.push(clone(event)); continue; }
        store.events.push(event);
        out.push(clone(event));
      }
      this.applyRetention(store);
      this.write(projectId, store);
    }
    return out;
  }

  query(q: EventQuery): PagedResult<ObservabilityEvent> {
    const store = this.read(q.project_id);
    let items = store.events.filter(e => this.matches(e, q));
    items.sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.event_id.localeCompare(b.event_id));
    const total = items.length;
    const offset = Math.max(0, q.offset ?? 0);
    const limit = Math.max(1, Math.min(500, q.limit ?? 100));
    items = items.slice(offset, offset + limit);
    return { items: clone(items), total, limit, offset, has_more: offset + items.length < total };
  }

  listAll(projectId: string): ObservabilityEvent[] { return clone(this.read(projectId).events); }

  count(projectId: string): number { return this.read(projectId).events.length; }

  listProjects(): string[] {
    if (!existsSync(this.rootDir)) return [];
    return readdirSync(this.rootDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
  }

  private matches(e: ObservabilityEvent, q: EventQuery): boolean {
    if (q.event_type) {
      const types = Array.isArray(q.event_type) ? q.event_type : [q.event_type];
      if (!types.includes(e.event_type)) return false;
    }
    if (q.mission_id && e.mission_id !== q.mission_id) return false;
    if (q.agent_id && e.agent_id !== q.agent_id) return false;
    if (q.automation_id && e.automation_id !== q.automation_id) return false;
    if (q.execution_id && e.execution_id !== q.execution_id) return false;
    if (q.correlation_id && e.correlation_id !== q.correlation_id) return false;
    if (q.trace_id && e.trace_id !== q.trace_id) return false;
    if (q.severity) {
      const sev = Array.isArray(q.severity) ? q.severity : [q.severity];
      if (!sev.includes(e.severity)) return false;
    }
    if (q.since && e.timestamp < q.since) return false;
    if (q.until && e.timestamp > q.until) return false;
    return true;
  }

  private applyRetention(store: EventStoreFile): void {
    const max = this.retention.max_events_per_project;
    if (store.events.length > max) {
      store.events.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
      store.events = store.events.slice(store.events.length - max);
    }
    if (this.retention.max_days) {
      const cutoff = Date.now() - this.retention.max_days * 86400000;
      store.events = store.events.filter(e => Date.parse(e.timestamp) >= cutoff);
    }
  }
}
