/**
 * M-31 - Auditoria append-only de solicitudes y aprobaciones.
 *
 * Registra operacion, motivo, alcance, riesgo, solicitante, aprobador,
 * decision y resultado. Nunca guarda tokens, cuerpos completos ni secretos.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ApiAuditRecord } from './api-contracts.js';

export interface AuditQuery {
  project_id?: string;
  subject?: string;
  decision?: 'ALLOW' | 'DENY';
  limit?: number;
  offset?: number;
}

export interface AuditPage {
  items: ApiAuditRecord[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
}

const SENSITIVE = /token|secret|password|authorization|credential|api[_-]?key/i;

function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE.test(key)) out[key] = '[REDACTED]';
      else out[key] = redact(val, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string' && value.length > 2000) return `${value.slice(0, 2000)}...[truncated]`;
  return value;
}

export class AuditLog {
  readonly path: string;

  constructor(private readonly rootDir: string) {
    mkdirSync(rootDir, { recursive: true });
    this.path = join(rootDir, 'audit.jsonl');
  }

  append(record: ApiAuditRecord): ApiAuditRecord {
    const safe = redact(record) as ApiAuditRecord;
    // La raiz puede haber sido limpiada por un shutdown concurrente; la
    // auditoria se recrea en lugar de perderse silenciosamente.
    mkdirSync(this.rootDir, { recursive: true });
    appendFileSync(this.path, `${JSON.stringify(safe)}\n`, 'utf8');
    return safe;
  }

  list(query: AuditQuery = {}): AuditPage {
    const limit = Math.max(1, Math.min(500, query.limit ?? 50));
    const offset = Math.max(0, query.offset ?? 0);
    if (!existsSync(this.path)) {
      return { items: [], total: 0, limit, offset, has_more: false };
    }
    const records: ApiAuditRecord[] = [];
    for (const line of readFileSync(this.path, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line) as ApiAuditRecord;
        if (query.project_id && parsed.project_id !== query.project_id) continue;
        if (query.subject && parsed.subject !== query.subject) continue;
        if (query.decision && parsed.decision !== query.decision) continue;
        records.push(parsed);
      } catch {
        // Una linea corrupta no invalida el resto del historial ni se inventa.
      }
    }
    records.sort((a, b) => b.timestamp.localeCompare(a.timestamp) || b.audit_id.localeCompare(a.audit_id));
    const items = records.slice(offset, offset + limit);
    return { items, total: records.length, limit, offset, has_more: offset + items.length < records.length };
  }
}
