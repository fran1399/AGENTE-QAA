import type { ObservabilityEvent } from './observability-contracts.js';
import { EventStore } from './event-store.js';

export interface CorrelatedTimeline {
  project_id: string;
  correlation_id?: string;
  trace_id?: string;
  mission_id?: string;
  events: ObservabilityEvent[];
  entities: {
    missions: string[];
    tasks: string[];
    agents: string[];
    automations: string[];
    executions: string[];
  };
  summary: {
    total: number;
    first_timestamp?: string;
    last_timestamp?: string;
    has_failures: boolean;
    has_infra_errors: boolean;
    approvals: number;
  };
}

export class EventCorrelator {
  constructor(private readonly store: EventStore) {}

  byCorrelation(projectId: string, correlationId: string): CorrelatedTimeline {
    return this.build(projectId, this.store.listAll(projectId).filter(e => e.correlation_id === correlationId), { correlation_id: correlationId });
  }
  byTrace(projectId: string, traceId: string): CorrelatedTimeline {
    return this.build(projectId, this.store.listAll(projectId).filter(e => e.trace_id === traceId), { trace_id: traceId });
  }
  byMission(projectId: string, missionId: string): CorrelatedTimeline {
    return this.build(projectId, this.store.listAll(projectId).filter(e => e.mission_id === missionId), { mission_id: missionId });
  }
  byExecution(projectId: string, executionId: string): CorrelatedTimeline {
    const events = this.store.listAll(projectId).filter(e => e.execution_id === executionId);
    return this.build(projectId, events, {});
  }

  reconstruct(projectId: string, opts: { correlation_id?: string; trace_id?: string; mission_id?: string; execution_id?: string }): CorrelatedTimeline {
    const all = this.store.listAll(projectId);
    const events = all.filter(e => {
      if (opts.correlation_id && e.correlation_id === opts.correlation_id) return true;
      if (opts.trace_id && e.trace_id === opts.trace_id) return true;
      if (opts.mission_id && e.mission_id === opts.mission_id) return true;
      if (opts.execution_id && e.execution_id === opts.execution_id) return true;
      return false;
    });
    // expand by linked correlation/trace ids found
    const corrIds = new Set(events.map(e => e.correlation_id).filter(Boolean) as string[]);
    const traceIds = new Set(events.map(e => e.trace_id).filter(Boolean) as string[]);
    const expanded = all.filter(e => events.includes(e) || (e.correlation_id && corrIds.has(e.correlation_id)) || (e.trace_id && traceIds.has(e.trace_id)));
    return this.build(projectId, expanded, opts);
  }

  private build(projectId: string, events: ObservabilityEvent[], meta: Partial<CorrelatedTimeline>): CorrelatedTimeline {
    const uniq = (arr: Array<string | undefined>) => [...new Set(arr.filter(Boolean) as string[])].sort();
    const sorted = [...events].sort((a,b)=>a.timestamp.localeCompare(b.timestamp)||a.event_id.localeCompare(b.event_id));
    return {
      project_id: projectId,
      correlation_id: meta.correlation_id,
      trace_id: meta.trace_id,
      mission_id: meta.mission_id,
      events: sorted,
      entities: {
        missions: uniq(sorted.map(e=>e.mission_id)),
        tasks: uniq(sorted.map(e=>e.task_id)),
        agents: uniq(sorted.map(e=>e.agent_id)),
        automations: uniq(sorted.map(e=>e.automation_id)),
        executions: uniq(sorted.map(e=>e.execution_id)),
      },
      summary: {
        total: sorted.length,
        first_timestamp: sorted[0]?.timestamp,
        last_timestamp: sorted[sorted.length-1]?.timestamp,
        has_failures: sorted.some(e => e.event_type === 'CASE_FAIL' || e.event_type === 'MISSION_FAILED'),
        has_infra_errors: sorted.some(e => e.event_type === 'INFRA_ERROR'),
        approvals: sorted.filter(e => String(e.event_type).startsWith('APPROVAL_')).length,
      },
    };
  }
}
