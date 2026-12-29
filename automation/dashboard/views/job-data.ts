/**
 * M-56 + M-57 - Recoleccion y lectura de trabajos reales (misiones, ejecuciones y tareas de agente).
 * El timeline y la actividad se construyen solo con datos informados por el servidor:
 * estados, etapas, pruebas, decisiones y eventos reales; nunca porcentajes ni tiempos inventados.
 */
import type { QaApiClient } from '../api-client.js';
import { formatDate, formatDuration } from '../components.js';
import type { JobKind } from '../session.js';
import { friendlyStatus, records, summarize, text } from '../view-utils.js';
import {
  agentDisplayName, evidenceDisplayName, interpretExecution, interpretMission, interpretTask,
  jobFromExecution, jobFromMission, jobFromTask, type JobSummary, type PlainResult,
} from './view-shared.js';

export interface JobSourceFailure {
  source: 'missions' | 'executions' | 'tasks';
  label: string;
  error: unknown;
}

export interface JobCollection {
  missions: Array<Record<string, unknown>>;
  executions: Array<Record<string, unknown>>;
  tasks: Array<Record<string, unknown>>;
  jobs: JobSummary[];
  failures: JobSourceFailure[];
  allFailed: boolean;
}

export function dateValue(value: unknown): number {
  if (typeof value !== 'string' || !value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function sortJobs(jobs: JobSummary[]): JobSummary[] {
  return jobs.slice().sort((a, b) => dateValue(b.date) - dateValue(a.date));
}

export async function collectJobs(ctx: { client: QaApiClient }, projectId: string): Promise<JobCollection> {
  const [missionsRes, executionsRes, tasksRes] = await Promise.allSettled([
    ctx.client.missions(projectId, { limit: 100 }),
    ctx.client.executions(projectId, { limit: 100 }),
    ctx.client.agentTasks(projectId),
  ]);
  const missions = missionsRes.status === 'fulfilled' ? records(missionsRes.value) : [];
  const executions = executionsRes.status === 'fulfilled' ? records(executionsRes.value) : [];
  const tasks = tasksRes.status === 'fulfilled' ? records(tasksRes.value) : [];
  const failures: JobSourceFailure[] = [];
  if (missionsRes.status === 'rejected') failures.push({ source: 'missions', label: 'Trabajos coordinados', error: missionsRes.reason });
  if (executionsRes.status === 'rejected') failures.push({ source: 'executions', label: 'Ejecuciones de pruebas', error: executionsRes.reason });
  if (tasksRes.status === 'rejected') failures.push({ source: 'tasks', label: 'Tareas de agentes', error: tasksRes.reason });
  const jobs = sortJobs([
    ...missions.map(jobFromMission),
    ...executions.map(jobFromExecution),
    ...tasks.map(jobFromTask),
  ]);
  return { missions, executions, tasks, jobs, failures, allFailed: failures.length === 3 };
}

export type TimelineTone = 'done' | 'active' | 'failed' | 'blocked' | 'cancelled' | 'pending' | 'neutral';

export interface TimelineEntry {
  label: string;
  stateLabel: string;
  tone: TimelineTone;
  at?: string;
  detail?: string;
  source: 'mission' | 'task' | 'decision' | 'event' | 'execution' | 'test' | 'runtime' | 'status';
}

export interface ActivityEntry {
  eventType: string;
  label: string;
  timestamp: string;
  status: string;
  detail?: string;
}

export interface JobFact {
  label: string;
  value: string;
}

/** Traduce estados reales del backend a las etapas visuales del seguimiento. */
export function timelineState(status: unknown): { label: string; tone: TimelineTone } {
  const raw = text(status, '').toUpperCase();
  if (['COMPLETED', 'PASS', 'PASSED', 'DONE', 'READY', 'APPROVED'].includes(raw)) return { label: 'Completado', tone: 'done' };
  if (['FAILED', 'FAIL', 'ERROR'].includes(raw)) return { label: 'Fallido', tone: 'failed' };
  if (raw === 'BLOCKED') return { label: 'Bloqueado', tone: 'blocked' };
  if (raw === 'SKIPPED') return { label: 'Omitido', tone: 'cancelled' };
  if (raw === 'CANCELLED') return { label: 'Cancelado', tone: 'cancelled' };
  if (['RUNNING', 'IN_PROGRESS', 'PLANNING', 'REVIEWING', 'ACTIVE'].includes(raw)) return { label: 'En ejecución', tone: 'active' };
  if (['PENDING', 'QUEUED', 'REQUIRES_APPROVAL'].includes(raw)) return { label: 'Pendiente', tone: 'pending' };
  return { label: friendlyStatus(status), tone: 'neutral' };
}

const EVENT_LABELS: Record<string, string> = {
  MISSION_CREATED: 'Trabajo coordinado creado',
  MISSION_PLANNED: 'Plan del trabajo generado',
  MISSION_STARTED: 'Trabajo coordinado iniciado',
  MISSION_COMPLETED: 'Trabajo coordinado completado',
  MISSION_FAILED: 'Trabajo coordinado fallido',
  MISSION_BLOCKED: 'Trabajo coordinado bloqueado',
  MISSION_CANCELLED: 'Trabajo coordinado cancelado',
  EXECUTION_STARTED: 'Ejecución iniciada',
  EXECUTION_FINISHED: 'Ejecución finalizada',
  CASE_PASS: 'Caso aprobado',
  CASE_FAIL: 'Caso fallido',
  APPROVAL_REQUESTED: 'Aprobación solicitada',
  APPROVAL_GRANTED: 'Aprobación otorgada',
  APPROVAL_REJECTED: 'Aprobación rechazada',
  DECISION_RECORDED: 'Decisión registrada',
};

export function activityLabel(eventType: unknown): string {
  const raw = text(eventType, '').toUpperCase();
  return EVENT_LABELS[raw] ?? (raw ? friendlyStatus(raw) : 'Evento registrado');
}

function eventDetail(event: Record<string, unknown>): string | undefined {
  const metadata = (event.metadata ?? {}) as Record<string, unknown>;
  const parts: string[] = [];
  if (metadata.test_case_id) parts.push(`Caso ${text(metadata.test_case_id)}`);
  if (metadata.duration_ms !== undefined && Number.isFinite(Number(metadata.duration_ms))) {
    parts.push(`Duración ${formatDuration(Number(metadata.duration_ms))}`);
  }
  if (metadata.reason) parts.push(summarize(metadata.reason, 100));
  return parts.length ? parts.join(' · ') : undefined;
}

function toActivity(events: unknown): ActivityEntry[] {
  return records(events)
    .map((event) => ({
      eventType: text(event.event_type, 'EVENT'),
      label: activityLabel(event.event_type),
      timestamp: text(event.timestamp, ''),
      status: text(event.status, ''),
      detail: eventDetail(event),
    }))
    .sort((a, b) => dateValue(a.timestamp) - dateValue(b.timestamp));
}

function decisionLabel(kind: unknown): string {
  const raw = text(kind, '').toUpperCase();
  if (raw === 'PLAN') return 'Planificación';
  if (raw === 'ASSIGN') return 'Asignación de agentes';
  if (raw === 'ESCALATE') return 'Escalamiento';
  return friendlyStatus(raw);
}

function missionFacts(
  mission: Record<string, unknown>,
  decisions: Array<Record<string, unknown>>,
): { facts: JobFact[]; responsible: string; specialists: string[] } {
  const tasks = records(mission.tasks);
  const assigned = Array.isArray(mission.assigned_agents) ? (mission.assigned_agents as unknown[]).map((a) => text(a)) : [];
  const coordinatorTask = tasks.find((task) => text(task.work_type).toUpperCase() === 'COORDINATION' && task.assigned_agent);
  const planDecision = decisions.find((decision) => text(decision.kind).toUpperCase() === 'PLAN');
  const responsibleId = text(planDecision?.decided_by, '') || text(coordinatorTask?.assigned_agent, '') || assigned[0] || '';
  const responsible = responsibleId ? agentDisplayName(responsibleId) : 'Sin responsable informado';
  const specialists = assigned.filter((agentId) => agentId !== responsibleId).map((agentId) => agentDisplayName(agentId));
  const progress = (mission.progress ?? {}) as Record<string, unknown>;
  const total = Number(progress.total ?? tasks.length);
  const completed = Number(progress.completed ?? tasks.filter((task) => timelineState(task.status).tone === 'done').length);
  const approvals = Number(mission.approvals_pending ?? 0);
  const facts: JobFact[] = [
    { label: 'Solicitado', value: formatDate(mission.created_at) },
    { label: 'Última actualización', value: formatDate(mission.updated_at) },
    { label: 'Estado actual', value: friendlyStatus(mission.status) },
    { label: 'Agente responsable', value: responsible },
  ];
  if (specialists.length) facts.push({ label: 'Especialistas asignados', value: specialists.join(', ') });
  if (total > 0) facts.push({ label: 'Etapas del plan', value: `${completed} de ${total} completadas` });
  if (approvals > 0) facts.push({ label: 'Aprobaciones pendientes', value: String(approvals) });
  return { facts, responsible, specialists };
}

function executionFacts(execution: Record<string, unknown>): JobFact[] {
  const summary = (execution.summary ?? {}) as Record<string, unknown>;
  const tests = records(execution.tests);
  const facts: JobFact[] = [
    { label: 'Solicitada', value: formatDate(execution.started_at) },
    { label: 'Finalizada', value: execution.ended_at ? formatDate(execution.ended_at) : 'Todavía en curso' },
    { label: 'Estado actual', value: friendlyStatus(execution.result_status ?? execution.status) },
    { label: 'Política aplicada', value: text(execution.policy_id) },
  ];
  if (execution.suite_id) facts.push({ label: 'Suite', value: text(execution.suite_id) });
  const executed = Number(summary.executed ?? tests.length);
  if (executed > 0) {
    const passed = Number(summary.passed ?? tests.filter((t) => timelineState(t.status).tone === 'done').length);
    const failed = Number(summary.failed ?? 0) + Number(summary.errors ?? 0);
    facts.push({ label: 'Casos ejecutados', value: `${executed} (${passed} aprobados, ${failed} con fallas)` });
  }
  if (execution.mission_id) facts.push({ label: 'Trabajo coordinado relacionado', value: summarize(execution.mission_id, 32) });
  return facts;
}

function taskFacts(task: Record<string, unknown>): JobFact[] {
  const facts: JobFact[] = [
    { label: 'Solicitada', value: formatDate(task.created_at ?? task.started_at) },
    { label: 'Estado actual', value: friendlyStatus(task.state) },
    { label: 'Agente responsable', value: agentDisplayName(task.agent_id) },
  ];
  if (task.completed_at) facts.push({ label: 'Finalizada', value: formatDate(task.completed_at) });
  else if (task.updated_at) facts.push({ label: 'Última actualización', value: formatDate(task.updated_at) });
  if (task.parent_mission_id) facts.push({ label: 'Trabajo coordinado relacionado', value: summarize(task.parent_mission_id, 32) });
  return facts;
}

function missionTimeline(
  mission: Record<string, unknown>,
  decisions: Array<Record<string, unknown>>,
  runtimeTasks: Array<Record<string, unknown>>,
): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  entries.push({
    label: 'Solicitud registrada',
    stateLabel: 'Completado',
    tone: 'done',
    at: text(mission.created_at, '') || undefined,
    detail: 'El pedido quedó guardado en la plataforma.',
    source: 'mission',
  });
  for (const decision of decisions) {
    entries.push({
      label: `Decisión: ${decisionLabel(decision.kind)}`,
      stateLabel: 'Completado',
      tone: 'done',
      at: text(decision.created_at, '') || undefined,
      detail: text(decision.reason, ''),
      source: 'decision',
    });
  }
  for (const task of records(mission.tasks)) {
    const state = timelineState(task.status);
    const agent = task.assigned_agent ? agentDisplayName(task.assigned_agent) : 'Sin asignar';
    entries.push({
      label: summarize(task.objective ?? task.task_id ?? 'Etapa del plan', 90),
      stateLabel: state.label,
      tone: state.tone,
      detail: `${text(task.work_type, 'ETAPA')} · ${agent}${Number(task.attempts ?? 0) > 0 ? ` · intento ${text(task.attempts)}` : ''}`,
      source: 'task',
    });
  }
  for (const task of runtimeTasks) {
    const state = timelineState(task.state);
    entries.push({
      label: `Tarea de agente: ${summarize(task.title ?? task.prompt_redacted ?? task.task_id ?? 'Tarea', 70)}`,
      stateLabel: state.label,
      tone: state.tone,
      at: text(task.created_at ?? task.started_at, '') || undefined,
      detail: agentDisplayName(task.agent_id),
      source: 'runtime',
    });
  }
  const current = timelineState(mission.status);
  entries.push({
    label: 'Estado actual del trabajo',
    stateLabel: current.label,
    tone: current.tone,
    at: text(mission.updated_at, '') || undefined,
    detail: `Informado por el servidor: ${friendlyStatus(mission.status)}.`,
    source: 'status',
  });
  return entries;
}

function executionTimeline(execution: Record<string, unknown>): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  entries.push({
    label: 'Inicio de la ejecución',
    stateLabel: 'Completado',
    tone: 'done',
    at: text(execution.started_at, '') || undefined,
    detail: `Política ${text(execution.policy_id)}${execution.suite_id ? ` · Suite ${text(execution.suite_id)}` : ''}.`,
    source: 'execution',
  });
  for (const test of records(execution.tests)) {
    const state = timelineState(test.status);
    const bits = [`Duración ${formatDuration(test.duration_ms)}`];
    if (Number(test.evidence_count ?? 0) > 0) bits.push(`${text(test.evidence_count)} evidencia(s)`);
    if (test.failure_classification && state.tone !== 'done') bits.push(`Clasificación ${text(test.failure_classification)}`);
    entries.push({
      label: `Caso ${text(test.test_case_id, 'sin identificador')}`,
      stateLabel: state.label,
      tone: state.tone,
      detail: bits.join(' · '),
      source: 'test',
    });
  }
  const current = timelineState(execution.result_status ?? execution.status);
  entries.push({
    label: execution.ended_at ? 'Fin de la ejecución' : 'Estado actual de la ejecución',
    stateLabel: current.label,
    tone: current.tone,
    at: text(execution.ended_at, '') || undefined,
    detail: `Resultado informado: ${friendlyStatus(execution.result_status ?? execution.status)}.`,
    source: 'status',
  });
  return entries;
}

function taskTimeline(task: Record<string, unknown>): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  entries.push({
    label: 'Tarea registrada',
    stateLabel: 'Completado',
    tone: 'done',
    at: text(task.created_at ?? task.started_at, '') || undefined,
    detail: `Enviada a ${agentDisplayName(task.agent_id)}.`,
    source: 'task',
  });
  const current = timelineState(task.state);
  entries.push({
    label: 'Estado actual de la tarea',
    stateLabel: current.label,
    tone: current.tone,
    at: text(task.completed_at ?? task.updated_at ?? task.started_at, '') || undefined,
    detail: task.error ? `Error informado: ${summarize(task.error, 160)}` : `Estado informado por el servidor: ${friendlyStatus(task.state)}.`,
    source: 'status',
  });
  return entries;
}

export interface JobDetail {
  kind: JobKind;
  id: string;
  job: JobSummary;
  plain: PlainResult;
  technical: unknown;
  evidence: Array<Record<string, unknown>>;
  timeline: TimelineEntry[];
  activity: ActivityEntry[];
  facts: JobFact[];
}

async function safe<T>(promise: Promise<T>, fallback: T): Promise<T> {
  try { return await promise; } catch { return fallback; }
}

export async function loadJobDetail(
  client: QaApiClient,
  projectId: string,
  kind: JobKind,
  id: string,
): Promise<JobDetail> {
  if (kind === 'mission') {
    const mission = await client.mission(projectId, id) as Record<string, unknown>;
    const [result, activityPayload, allTasks] = await Promise.all([
      safe<Record<string, unknown> | null>(client.missionResult(projectId, id) as Promise<Record<string, unknown>>, null),
      safe<Record<string, unknown> | null>(client.missionActivity(projectId, id), null),
      safe<unknown[]>(client.agentTasks(projectId), []),
    ]);
    const decisions = activityPayload ? records(activityPayload.decisions) : [];
    const activity = activityPayload ? toActivity(activityPayload.events) : [];
    const runtimeTasks = records(allTasks).filter((task) => text(task.parent_mission_id) === id);
    const { facts } = missionFacts(mission, decisions);
    return {
      kind,
      id,
      job: jobFromMission(mission),
      plain: interpretMission(mission),
      technical: { mision: mission, resultado: result },
      evidence: result ? records(result.evidence) : [],
      timeline: missionTimeline(mission, decisions, runtimeTasks),
      activity,
      facts,
    };
  }
  if (kind === 'execution') {
    const execution = await client.execution(projectId, id) as Record<string, unknown>;
    const eventsEnvelope = await safe<{ data?: unknown } | null>(client.events(projectId, { limit: 200 }), null);
    const events = records(eventsEnvelope?.data).filter((event) => text(event.execution_id) === id);
    return {
      kind,
      id,
      job: jobFromExecution(execution),
      plain: interpretExecution(execution),
      technical: { ejecucion: execution },
      evidence: [],
      timeline: executionTimeline(execution),
      activity: toActivity(events),
      facts: executionFacts(execution),
    };
  }
  const task = await client.agentTask(projectId, id) as Record<string, unknown>;
  return {
    kind,
    id,
    job: jobFromTask(task),
    plain: interpretTask(task),
    technical: { tarea: task },
    evidence: [],
    timeline: taskTimeline(task),
    activity: toActivity(task.events),
    facts: taskFacts(task),
  };
}

export function jobKindIcon(kind: JobKind): string {
  if (kind === 'mission') return '◈';
  if (kind === 'execution') return '▶';
  return '✦';
}

export function shortId(value: unknown, length = 18): string {
  const raw = text(value, '');
  return raw.length > length ? `${raw.slice(0, length)}…` : raw;
}
