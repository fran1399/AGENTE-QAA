import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { HealthCheckResult, HealthStatus, MetricEvidenceRef, ObservabilitySeverity } from './observability-contracts.js';

const FILE = 'health.json';

export interface HealthProbe {
  component: string;
  check: () => Promise<Partial<HealthCheckResult> & { status: HealthStatus; observation: string; severity?: ObservabilitySeverity; evidence?: MetricEvidenceRef[]; recommendation?: string; details?: Record<string, unknown> }>;
}

export class HealthMonitor {
  private readonly rootDir: string;
  private readonly probes: HealthProbe[];
  constructor(rootDir: string, probes: HealthProbe[] = []) {
    this.rootDir = resolve(rootDir);
    this.probes = probes;
    mkdirSync(this.rootDir, { recursive: true });
  }

  register(probe: HealthProbe): void { this.probes.push(probe); }

  async run(projectId: string): Promise<HealthCheckResult[]> {
    const results: HealthCheckResult[] = [];
    for (const probe of this.probes) {
      const ts = new Date().toISOString();
      try {
        const r = await probe.check();
        results.push({
          check_id: r.check_id ?? `HLT-${randomUUID()}`,
          project_id: projectId,
          component: probe.component,
          status: r.status,
          severity: r.severity ?? severityFor(r.status),
          observation: r.observation,
          evidence: r.evidence ?? [],
          timestamp: r.timestamp ?? ts,
          recommendation: r.recommendation ?? recommendationFor(r.status),
          details: r.details,
        });
      } catch (err) {
        results.push({
          check_id: `HLT-${randomUUID()}`,
          project_id: projectId,
          component: probe.component,
          status: 'UNAVAILABLE',
          severity: 'HIGH',
          observation: `Health probe failed: ${err instanceof Error ? err.message : String(err)}`,
          evidence: [],
          timestamp: ts,
          recommendation: 'Investigate probe/component failure; do not declare HEALTHY.',
        });
      }
    }
    this.persist(projectId, results);
    return results;
  }

  latest(projectId: string): HealthCheckResult[] {
    const f = this.file(projectId);
    if (!existsSync(f)) return [];
    try { const p = JSON.parse(readFileSync(f, 'utf8')); return Array.isArray(p.results) ? p.results : []; } catch { return []; }
  }

  private file(projectId: string): string { const dir = join(this.rootDir, projectId.replace(/[^A-Za-z0-9_-]/g,'_')); mkdirSync(dir,{recursive:true}); return join(dir, FILE); }
  private persist(projectId: string, results: HealthCheckResult[]): void {
    const f = this.file(projectId); const tmp = f + '.tmp';
    writeFileSync(tmp, JSON.stringify({ schema_version:1, project_id: projectId, updated_at: new Date().toISOString(), results }, null, 2), 'utf8');
    renameSync(tmp, f);
  }
}

export function severityFor(status: HealthStatus): ObservabilitySeverity {
  switch (status) {
    case 'HEALTHY': return 'INFO';
    case 'DEGRADED': return 'MEDIUM';
    case 'BLOCKED': return 'MEDIUM';
    case 'UNAVAILABLE': return 'HIGH';
    case 'UNKNOWN': return 'LOW';
  }
}
export function recommendationFor(status: HealthStatus): string {
  switch (status) {
    case 'HEALTHY': return 'No action required.';
    case 'DEGRADED': return 'Investigate degradation and monitor trend.';
    case 'BLOCKED': return 'Resolve blocker or mark dependent results as BLOCKED/NOT VERIFIED.';
    case 'UNAVAILABLE': return 'Restore component before relying on its outputs.';
    case 'UNKNOWN': return 'Collect evidence to determine component state; do not assume HEALTHY.';
  }
}
