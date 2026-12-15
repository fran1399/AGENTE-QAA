import { randomUUID } from 'node:crypto';
import type { ObservabilityEvent } from './observability-contracts.js';
import { EventStore } from './event-store.js';

export class EventCollector {
  constructor(private readonly store: EventStore) {}

  emit(input: Omit<ObservabilityEvent, 'event_id' | 'timestamp'> & { event_id?: string; timestamp?: string }): ObservabilityEvent {
    return this.store.append(input);
  }

  mission(projectId: string, type: 'MISSION_CREATED'|'MISSION_PLANNED'|'MISSION_STARTED'|'MISSION_BLOCKED'|'MISSION_COMPLETED'|'MISSION_FAILED', missionId: string, source: string, extra: Partial<ObservabilityEvent> = {}): ObservabilityEvent {
    return this.emit({ project_id: projectId, event_type: type, mission_id: missionId, source, severity: type.includes('FAILED') || type.includes('BLOCKED') ? 'HIGH' : 'INFO', ...extra });
  }
  taskAssigned(projectId: string, missionId: string, taskId: string, agentId: string, source: string, extra: Partial<ObservabilityEvent> = {}): ObservabilityEvent {
    return this.emit({ project_id: projectId, event_type: 'TASK_ASSIGNED', mission_id: missionId, task_id: taskId, agent_id: agentId, source, severity: 'INFO', ...extra });
  }
  agent(projectId: string, type: 'AGENT_STARTED'|'AGENT_FINISHED', agentId: string, source: string, extra: Partial<ObservabilityEvent> = {}): ObservabilityEvent {
    return this.emit({ project_id: projectId, event_type: type, agent_id: agentId, source, severity: 'INFO', ...extra });
  }
  skillUsed(projectId: string, agentId: string, skillId: string, source: string, extra: Partial<ObservabilityEvent> = {}): ObservabilityEvent {
    return this.emit({ project_id: projectId, event_type: 'SKILL_USED', agent_id: agentId, source, severity: 'INFO', metadata: { skill_id: skillId, ...(extra.metadata ?? {}) }, ...extra });
  }
  automation(projectId: string, type: 'AUTOMATION_GENERATED'|'AUTOMATION_VALIDATED', automationId: string, source: string, extra: Partial<ObservabilityEvent> = {}): ObservabilityEvent {
    return this.emit({ project_id: projectId, event_type: type, automation_id: automationId, source, severity: 'INFO', ...extra });
  }
  execution(projectId: string, type: 'EXECUTION_STARTED'|'EXECUTION_FINISHED', executionId: string, source: string, extra: Partial<ObservabilityEvent> = {}): ObservabilityEvent {
    return this.emit({ project_id: projectId, event_type: type, execution_id: executionId, source, severity: 'INFO', ...extra });
  }
  caseResult(projectId: string, pass: boolean, executionId: string, source: string, extra: Partial<ObservabilityEvent> = {}): ObservabilityEvent {
    return this.emit({ project_id: projectId, event_type: pass ? 'CASE_PASS' : 'CASE_FAIL', execution_id: executionId, source, severity: pass ? 'INFO' : 'MEDIUM', ...extra });
  }
  infraError(projectId: string, source: string, extra: Partial<ObservabilityEvent> = {}): ObservabilityEvent {
    return this.emit({ project_id: projectId, event_type: 'INFRA_ERROR', source, severity: 'HIGH', ...extra });
  }
  evidence(projectId: string, source: string, extra: Partial<ObservabilityEvent> = {}): ObservabilityEvent {
    return this.emit({ project_id: projectId, event_type: 'EVIDENCE_GENERATED', source, severity: 'INFO', ...extra });
  }
  approval(projectId: string, type: 'APPROVAL_REQUESTED'|'APPROVAL_GRANTED'|'APPROVAL_REJECTED', source: string, extra: Partial<ObservabilityEvent> = {}): ObservabilityEvent {
    return this.emit({ project_id: projectId, event_type: type, source, severity: type === 'APPROVAL_REJECTED' ? 'MEDIUM' : 'INFO', ...extra });
  }
  integration(projectId: string, type: 'INTEGRATION_VERIFIED'|'INTEGRATION_BLOCKED', source: string, extra: Partial<ObservabilityEvent> = {}): ObservabilityEvent {
    return this.emit({ project_id: projectId, event_type: type, source, severity: type === 'INTEGRATION_BLOCKED' ? 'MEDIUM' : 'INFO', ...extra });
  }
  retry(projectId: string, source: string, extra: Partial<ObservabilityEvent> = {}): ObservabilityEvent {
    return this.emit({ project_id: projectId, event_type: 'RETRY', source, severity: 'LOW', ...extra });
  }
  replan(projectId: string, source: string, extra: Partial<ObservabilityEvent> = {}): ObservabilityEvent {
    return this.emit({ project_id: projectId, event_type: 'REPLAN', source, severity: 'MEDIUM', ...extra });
  }

  newCorrelationId(): string { return `COR-${randomUUID()}`; }
  newTraceId(): string { return `TRC-${randomUUID()}`; }
}
