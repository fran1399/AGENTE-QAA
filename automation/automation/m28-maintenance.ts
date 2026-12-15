// M-28.7 — Maintenance and evolution (no silent replacement of approved artifacts).
import { randomUUID } from 'node:crypto';
import type {
  AutomationArtifact,
  AutomationMaintenance,
  AutomationMaintenanceIssue,
  AutomationRecommendation,
} from './m28-contracts.js';
import { M28AutomationStore } from './m28-store.js';

function now(): string { return new Date().toISOString(); }
function uid(prefix: string): string { return `${prefix}-${randomUUID().slice(0, 12)}`; }

export interface MaintenanceContext {
  changed_paths?: string[];
  unstable_selectors?: string[];
  known_broken_dependencies?: string[];
  duplicate_test_case_ids?: string[];
  covered_test_case_ids?: string[];
  required_test_case_ids?: string[];
}

export class AutomationMaintenanceService {
  constructor(private readonly store: M28AutomationStore) {}

  scan(projectId: string, ctx: MaintenanceContext = {}): AutomationMaintenance[] {
    const artifacts = this.store.listArtifacts(projectId);
    const results: AutomationMaintenance[] = [];
    const changed = new Set((ctx.changed_paths ?? []).map((p) => p.replace(/\\/g, '/').toLowerCase()));
    const covered = new Set(ctx.covered_test_case_ids ?? []);
    const required = new Set(ctx.required_test_case_ids ?? []);

    for (const artifact of artifacts) {
      const issues: AutomationMaintenanceIssue[] = [];
      // Obsolete: changed paths touch spec/manifest or related known paths
      for (const f of artifact.files) {
        const p = f.relative_path.replace(/\\/g, '/').toLowerCase();
        if ([...changed].some((c) => p.includes(c) || c.includes(p))) {
          issues.push(this.issue(artifact, 'OBSOLETE', 'MEDIUM', `Cambio detectado en ruta relacionada: ${f.relative_path}`, 'Revisar y regenerar/validar una nueva versión; no reemplazar silenciosamente.'));
        }
      }
      // Unstable selectors
      for (const sel of ctx.unstable_selectors ?? []) {
        if (artifact.steps.some((s) => (s.target ?? '').includes(sel))) {
          issues.push(this.issue(artifact, 'UNSTABLE_SELECTOR', 'HIGH', `Selector potencialmente inestable: ${sel}`, 'Reemplazar por locator estable (role/testid/data-testid) y crear nueva versión candidata.'));
        }
      }
      // Broken deps
      for (const dep of ctx.known_broken_dependencies ?? []) {
        if (artifact.dependencies?.includes?.(dep) || artifact.required_data.includes(dep) || artifact.files.some((f) => f.content.includes(dep))) {
          issues.push(this.issue(artifact, 'BROKEN_DEPENDENCY', 'HIGH', `Dependencia rota: ${dep}`, 'Actualizar dependencia y revalidar antes de ejecutar.'));
        }
      }
      // Duplicate
      for (const tc of ctx.duplicate_test_case_ids ?? []) {
        if (artifact.test_case_ids.includes(tc)) {
          issues.push(this.issue(artifact, 'DUPLICATE', 'MEDIUM', `Posible duplicado para test case ${tc}`, 'Consolidar o deprecar duplicados conservando historial.'));
        }
      }
      // Recurring failures
      const execs = this.store.listExecutions(projectId).filter((e) => e.automation_id === artifact.automation_id);
      const recentFails = execs.filter((e) => e.status === 'FAIL' || e.status === 'ERROR').slice(-3);
      if (recentFails.length >= 3) {
        issues.push(this.issue(artifact, 'RECURRING_FAILURE', 'HIGH', `Fallas recurrentes detectadas (${recentFails.length})`, 'Diagnosticar causa; si es inestabilidad, bloquear/deprecar; si es cambio de producto, generar nueva versión candidata.'));
      }
      // Missing coverage
      for (const tc of artifact.test_case_ids) covered.add(tc);

      if (issues.length > 0) {
        const rec: AutomationMaintenance = {
          maintenance_id: uid('MNT'),
          project_id: projectId,
          automation_id: artifact.automation_id,
          version: artifact.version,
          issues,
          status: 'OPEN',
          updated_at: now(),
        };
        this.store.saveMaintenance(projectId, rec);
        results.push(rec);
      }
    }

    // Missing coverage for required test cases
    for (const tc of required) {
      if (!covered.has(tc)) {
        const rec: AutomationRecommendation = {
          recommendation_id: uid('REC'),
          project_id: projectId,
          kind: 'GENERATE',
          reason: `Test case ${tc} requerido sin automatización cubierta`,
          confidence: 'MEDIUM',
          created_at: now(),
        };
        this.store.saveRecommendation(projectId, rec);
      }
    }

    return results;
  }

  proposeUpdate(artifact: AutomationArtifact, reason: string): AutomationArtifact {
    // Never silently replace approved/ready artifacts. Create a new DRAFT version candidate.
    const nextVersion = artifact.version + 1;
    const candidate: AutomationArtifact = {
      ...JSON.parse(JSON.stringify(artifact)),
      version: nextVersion,
      state: 'DRAFT',
      updated_at: now(),
      created_at: now(),
      approved_by: undefined,
      approved_at: undefined,
      rejection_reason: undefined,
      blocked_reason: undefined,
      history: [
        ...artifact.history,
        { version: nextVersion, state: 'DRAFT', created_at: now(), summary: `Propuesta de actualización: ${reason}` },
      ],
    };
    this.store.saveArtifact(artifact.project_id, candidate);
    return candidate;
  }

  deprecate(artifact: AutomationArtifact, reason: string): AutomationArtifact {
    if (artifact.state === 'DEPRECATED') return artifact;
    artifact.state = 'DEPRECATED';
    artifact.blocked_reason = reason;
    artifact.updated_at = now();
    artifact.history.push({ version: artifact.version, state: 'DEPRECATED', created_at: now(), summary: reason });
    this.store.saveArtifact(artifact.project_id, artifact);
    return artifact;
  }

  private issue(artifact: AutomationArtifact, kind: AutomationMaintenanceIssue['kind'], severity: AutomationMaintenanceIssue['severity'], description: string, recommendation: string): AutomationMaintenanceIssue {
    return { issue_id: uid('MISSUE'), automation_id: artifact.automation_id, version: artifact.version, kind, severity, description, recommendation, detected_at: now() };
  }
}
