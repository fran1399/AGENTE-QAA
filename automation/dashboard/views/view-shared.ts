/** M-56 - Presentacion comprensible de datos reales (sin inventar estados ni resultados). */
import { formatDate, shortId } from '../components.js';
import type { JobKind } from '../session.js';
import { friendlyStatus, records, summarize, text } from '../view-utils.js';

export interface AgentLabel {
  name: string;
  specialty: string;
}

export const AGENT_LABELS: Record<string, AgentLabel> = {
  'qa-lead': { name: 'Coordinador QA', specialty: 'Coordina el trabajo y reparte tareas entre especialistas' },
  'test-designer': { name: 'Diseñador de pruebas', specialty: 'Diseña casos y escenarios de prueba' },
  'risk-analyst': { name: 'Analista de riesgos', specialty: 'Identifica y prioriza riesgos de calidad' },
  'exploratory-qa': { name: 'QA exploratorio', specialty: 'Explora la aplicación en busca de problemas' },
  'test-data': { name: 'Analista de datos de prueba', specialty: 'Prepara y valida datos para las pruebas' },
  'test-executor': { name: 'Ejecutor de pruebas', specialty: 'Ejecuta pruebas y registra evidencia verificable' },
  'bug-analyst': { name: 'Analista de defectos', specialty: 'Analiza fallas y clasifica su causa' },
  'qa-reviewer': { name: 'Revisor QA', specialty: 'Revisa conclusiones y busca puntos débiles' },
  'requirements-analyst': { name: 'Analista de requisitos', specialty: 'Revisa requisitos y criterios de aceptación' },
  'test-strategist': { name: 'Estratega de pruebas', specialty: 'Define el enfoque y la cobertura de pruebas' },
  'api-test-designer': { name: 'Diseñador de pruebas API', specialty: 'Diseña pruebas para contratos y servicios' },
  'root-cause-analyst': { name: 'Analista de causa raíz', specialty: 'Investiga por qué ocurre una falla' },
  'security-analyst': { name: 'Analista de seguridad', specialty: 'Revisa riesgos de seguridad autorizados' },
  'accessibility-specialist': { name: 'Especialista en accesibilidad', specialty: 'Audita accesibilidad web y criterios WCAG' },
  'performance-analyst': { name: 'Analista de rendimiento', specialty: 'Evalúa tiempos de respuesta y carga' },
  'evidence-auditor': { name: 'Auditor de evidencias', specialty: 'Verifica integridad y trazabilidad de evidencias' },
};

export function agentDisplayName(agentId: unknown): string {
  const id = text(agentId, '');
  return AGENT_LABELS[id]?.name ?? (id || 'Agente');
}

export function agentSpecialty(agentId: unknown, workTypes?: unknown): string {
  const id = text(agentId, '');
  const known = AGENT_LABELS[id]?.specialty;
  if (known) return known;
  const types = Array.isArray(workTypes) ? workTypes.map((w) => String(w)) : [];
  return types.length ? types.join(' · ') : 'Especialista QA';
}

export function priorityLabel(value: unknown): string {
  const raw = text(value, 'MEDIUM').toUpperCase();
  if (raw === 'LOW') return 'Baja';
  if (raw === 'HIGH') return 'Alta';
  if (raw === 'CRITICAL') return 'Crítica';
  if (raw === 'MEDIUM') return 'Normal';
  return friendlyStatus(raw);
}

export type StatusGroup = 'active' | 'done' | 'problem' | 'cancelled' | 'other';

export function statusGroup(status: unknown): StatusGroup {
  const raw = text(status, '').toUpperCase();
  if (['COMPLETED', 'PASS', 'READY', 'APPROVED', 'AVAILABLE'].includes(raw)) return 'done';
  if (['FAILED', 'FAIL', 'ERROR', 'BLOCKED'].includes(raw)) return 'problem';
  if (['CANCELLED', 'SKIPPED'].includes(raw)) return 'cancelled';
  if (['PENDING', 'QUEUED', 'PLANNING', 'RUNNING', 'REVIEWING', 'REQUIRES_APPROVAL', 'ACTIVE', 'IN_PROGRESS'].includes(raw)) return 'active';
  return 'other';
}

export const STATUS_GROUP_LABELS: Record<StatusGroup, string> = {
  active: 'En curso',
  done: 'Completados',
  problem: 'Con problemas',
  cancelled: 'Cancelados',
  other: 'Otros',
};

export interface JobSummary {
  kind: JobKind;
  key: string;
  id: string;
  name: string;
  typeLabel: string;
  statusRaw: string;
  statusFriendly: string;
  date: string;
  raw: Record<string, unknown>;
}

export function jobKey(kind: JobKind, id: string): string {
  return `${kind}:${id}`;
}

export function jobFromMission(mission: Record<string, unknown>): JobSummary {
  const id = text(mission.mission_id, '');
  const objective = summarize(mission.objective, 90);
  return {
    kind: 'mission',
    key: jobKey('mission', id),
    id,
    name: objective || `Trabajo coordinado ${shortId(id, 14)}`,
    typeLabel: 'Trabajo coordinado',
    statusRaw: text(mission.status, ''),
    statusFriendly: friendlyStatus(mission.status),
    date: text(mission.updated_at ?? mission.created_at, ''),
    raw: mission,
  };
}

export function jobFromExecution(execution: Record<string, unknown>): JobSummary {
  const id = text(execution.execution_id, '');
  const suite = text(execution.suite_id, '');
  return {
    kind: 'execution',
    key: jobKey('execution', id),
    id,
    name: suite ? `Ejecución de pruebas · ${suite}` : 'Ejecución de pruebas',
    typeLabel: 'Ejecución de pruebas',
    statusRaw: text(execution.result_status ?? execution.status, ''),
    statusFriendly: friendlyStatus(execution.result_status ?? execution.status),
    date: text(execution.started_at ?? execution.created_at, ''),
    raw: execution,
  };
}

export function jobFromTask(task: Record<string, unknown>): JobSummary {
  const id = text(task.task_id, '');
  const title = summarize(task.title ?? task.prompt_redacted ?? '', 80);
  return {
    kind: 'task',
    key: jobKey('task', id),
    id,
    name: title || `Tarea de ${agentDisplayName(task.agent_id)}`,
    typeLabel: 'Tarea de agente',
    statusRaw: text(task.state, ''),
    statusFriendly: friendlyStatus(task.state),
    date: text(task.created_at ?? task.started_at ?? task.completed_at, ''),
    raw: task,
  };
}

export function jobDateLabel(value: unknown): string {
  if (typeof value !== 'string' || !value) return 'Sin fecha';
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return value;
  return formatDate(value);
}

export interface PlainResult {
  tone: 'pass' | 'fail' | 'warn' | 'neutral';
  headline: string;
  whatRan: string;
  findings: string[];
  problems: string[];
  recommendations: string[];
  statusRaw: string;
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => summarize(item, 220)).filter(Boolean);
}

export function interpretExecution(execution: Record<string, unknown>): PlainResult {
  const statusRaw = text(execution.result_status ?? execution.status, '');
  const group = statusGroup(statusRaw);
  const tests = records(execution.tests);
  const failedTests = tests.filter((t) => ['FAIL', 'FAILED', 'ERROR'].includes(text(t.status).toUpperCase()));
  const passedTests = tests.filter((t) => ['PASS', 'PASSED', 'COMPLETED'].includes(text(t.status).toUpperCase()));
  const skippedTests = tests.filter((t) => ['SKIPPED', 'OMITTED'].includes(text(t.status).toUpperCase()));
  const summary = (execution.summary ?? {}) as Record<string, unknown>;
  const total = tests.length || Number(summary.total ?? 0) || 0;
  const failedCount = failedTests.length || Number(summary.failed ?? 0) + Number(summary.error ?? 0) || 0;
  const passedCount = passedTests.length || Number(summary.passed ?? 0) || 0;
  const suite = text(execution.suite_id, '');
  const findings: string[] = [];
  const problems: string[] = [];
  const recommendations: string[] = [];

  if (total > 0) findings.push(`${passedCount} de ${total} caso(s) aprobados.`);
  if (skippedTests.length) findings.push(`${skippedTests.length} caso(s) omitidos.`);
  if (statusRaw && total === 0) findings.push(`Estado informado por el servidor: ${friendlyStatus(statusRaw)}.`);
  for (const test of failedTests.slice(0, 8)) {
    const classification = text(test.failure_classification, '');
    problems.push(`${text(test.test_case_id, 'Caso')}: ${friendlyStatus(test.status)}${classification ? ` · clasificación ${classification}` : ''}`);
  }
  if (execution.error) problems.push(`Error informado: ${summarize(execution.error, 220)}`);
  if (failedCount > failedTests.length && failedCount > 0) {
    problems.push(`${failedCount} caso(s) con fallas según el resumen de la ejecución.`);
  }
  if (group === 'problem' && problems.length === 0) problems.push(`La ejecución terminó con estado ${friendlyStatus(statusRaw)}.`);

  let headline: string;
  let tone: PlainResult['tone'];
  if (group === 'active') {
    headline = 'La ejecución sigue en curso.';
    tone = 'warn';
    recommendations.push('El trabajo todavía no terminó; podés seguirlo desde Mis trabajos.');
  } else if (group === 'problem') {
    headline = 'La ejecución falló.';
    tone = 'fail';
    recommendations.push('Revisá las evidencias y el detalle de los casos fallidos antes de confirmar un defecto.');
  } else if (group === 'cancelled') {
    headline = 'La ejecución fue cancelada.';
    tone = 'warn';
    recommendations.push('Si necesitás el resultado, iniciá una nueva ejecución cuando corresponda.');
  } else if (group === 'done') {
    headline = 'La ejecución terminó correctamente.';
    tone = 'pass';
    recommendations.push('No hay acciones urgentes: el resultado fue aprobado.');
  } else {
    headline = `La ejecución terminó con estado ${friendlyStatus(statusRaw)}.`;
    tone = 'neutral';
  }
  if (typeof execution.recommendation === 'string' && execution.recommendation.trim()) {
    recommendations.unshift(execution.recommendation.trim());
  }
  const whatRan = `Se ejecutó una corrida de pruebas${suite ? ` de la suite ${suite}` : ''}${total ? ` con ${total} caso(s)` : ''}. Resultado informado: ${friendlyStatus(statusRaw)}.`;
  return { tone, headline, whatRan, findings, problems, recommendations, statusRaw };
}

export function interpretMission(mission: Record<string, unknown>): PlainResult {
  const statusRaw = text(mission.status, '');
  const group = statusGroup(statusRaw);
  const tasks = records(mission.tasks);
  const progress = (mission.progress ?? {}) as Record<string, unknown>;
  const completed = Number(progress.completed ?? tasks.filter((t) => statusGroup(t.status) === 'done').length);
  const total = Number(progress.total ?? tasks.length);
  const approvals = Number(mission.approvals_pending ?? 0);
  const assignedAgents = Array.isArray(mission.assigned_agents)
    ? (mission.assigned_agents as unknown[]).map((a) => agentDisplayName((a as Record<string, unknown>)?.agent_id ?? a))
    : [];
  const failedTasks = tasks.filter((t) => statusGroup(t.status) === 'problem');
  const findings: string[] = [];
  const problems: string[] = [];
  const recommendations: string[] = [];
  if (total > 0) findings.push(`${completed} de ${total} etapa(s) completadas.`);
  if (assignedAgents.length) findings.push(`Agentes asignados: ${assignedAgents.join(', ')}.`);
  for (const task of failedTasks.slice(0, 6)) {
    problems.push(`${text(task.task_id, 'Etapa')}: ${friendlyStatus(task.status)}.`);
  }
  if (approvals > 0) problems.push(`Hay ${approvals} aprobación(es) pendiente(s).`);
  if (group === 'problem' && problems.length === 0) problems.push(`El trabajo quedó en estado ${friendlyStatus(statusRaw)}.`);

  let headline: string;
  let tone: PlainResult['tone'];
  if (group === 'active') {
    headline = 'El trabajo coordinado está en curso.';
    tone = 'warn';
    recommendations.push('Podés seguir el avance desde Mis trabajos.');
  } else if (group === 'problem') {
    headline = 'El trabajo coordinado necesita atención.';
    tone = 'fail';
    recommendations.push('Revisá las etapas con problemas y las aprobaciones pendientes.');
  } else if (group === 'cancelled') {
    headline = 'El trabajo coordinado fue cancelado.';
    tone = 'warn';
  } else if (group === 'done') {
    headline = 'El trabajo coordinado se completó.';
    tone = 'pass';
    if (approvals === 0) recommendations.push('No hay acciones urgentes.');
  } else {
    headline = `El trabajo coordinado está en estado ${friendlyStatus(statusRaw)}.`;
    tone = 'neutral';
  }
  if (approvals > 0) recommendations.unshift('Revisá las aprobaciones pendientes para que el trabajo pueda continuar.');
  const objective = summarize(mission.objective, 100);
  const whatRan = `Se coordinó el trabajo “${objective || 'sin objetivo'}”${total ? ` con ${total} etapa(s)` : ''}${assignedAgents.length ? ` y ${assignedAgents.length} agente(s)` : ''}. Estado: ${friendlyStatus(statusRaw)}.`;
  return { tone, headline, whatRan, findings, problems, recommendations, statusRaw };
}

export function interpretTask(task: Record<string, unknown>): PlainResult {
  const statusRaw = text(task.state, '');
  const group = statusGroup(statusRaw);
  const output = text(task.output_text, '');
  const parsed = parseJsonObject(output);
  const findings: string[] = [];
  const problems: string[] = [];
  const recommendations: string[] = [];
  const agent = agentDisplayName(task.agent_id);

  if (parsed) {
    if (parsed.summary !== undefined) findings.push(summarize(parsed.summary, 260));
    if (parsed.conclusion !== undefined) findings.push(summarize(parsed.conclusion, 260));
    if (parsed.decision !== undefined) findings.push(`Decisión: ${summarize(parsed.decision, 200)}`);
    if (parsed.status !== undefined) findings.push(`Estado informado por el agente: ${summarize(parsed.status, 80)}`);
    for (const item of stringList(parsed.findings)) findings.push(item);
    if (parsed.blocked === true) problems.push('El agente marcó el trabajo como bloqueado.');
    for (const item of stringList(parsed.recommendations)) recommendations.push(item);
  } else if (output.trim()) {
    findings.push(summarize(output, 260));
  }
  if (task.error) problems.push(`Error informado: ${summarize(task.error, 220)}`);
  if (group === 'problem' && problems.length === 0) problems.push('La tarea del agente no se completó correctamente.');
  if (task.cancellation_reason) findings.push(`Motivo de cancelación: ${summarize(task.cancellation_reason, 160)}`);

  let headline: string;
  let tone: PlainResult['tone'];
  if (group === 'active') {
    headline = 'La tarea del agente está en curso.';
    tone = 'warn';
    recommendations.push('El trabajo todavía no terminó; podés seguirlo desde Mis trabajos.');
  } else if (group === 'problem') {
    headline = 'La tarea del agente falló.';
    tone = 'fail';
    recommendations.push('Revisá el detalle técnico y reintentá cuando el entorno esté disponible.');
  } else if (group === 'cancelled') {
    headline = 'La tarea del agente fue cancelada.';
    tone = 'warn';
  } else if (group === 'done') {
    headline = 'La tarea del agente terminó correctamente.';
    tone = 'pass';
    if (recommendations.length === 0 && problems.length === 0) recommendations.push('No hay acciones urgentes.');
  } else {
    headline = `La tarea del agente está en estado ${friendlyStatus(statusRaw)}.`;
    tone = 'neutral';
  }
  if (parsed?.blocked === true) {
    headline = 'La tarea del agente quedó bloqueada.';
    tone = 'warn';
  }
  const title = summarize(task.title ?? task.prompt_redacted ?? '', 100);
  const whatRan = `${agent} ejecutó${title ? `: “${title}”` : ' una tarea'}. Estado: ${friendlyStatus(statusRaw)}.`;
  return { tone, headline, whatRan, findings, problems, recommendations, statusRaw };
}

export function evidenceDisplayName(item: Record<string, unknown>): string {
  const path = text(item.path, '');
  const type = text(item.type, '').toUpperCase();
  const haystack = `${type} ${path}`;
  if (/screenshot|captura|imagen|image/i.test(type) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(path)) return 'Captura de pantalla';
  if (/video/i.test(type) || /\.(webm|mp4|mov)$/i.test(path)) return 'Video de la ejecución';
  if (/trace/i.test(type) || /trace|playwright-report/i.test(path)) return 'Traza de ejecución';
  if (/log/i.test(type) || /\.log$/i.test(path)) return 'Registro de ejecución';
  if (/junit/i.test(haystack) || /\.xml$/i.test(path)) return 'Reporte JUnit';
  if (/html/i.test(type) || /\.html?$/i.test(path)) return 'Reporte HTML';
  if (/json/i.test(type) || /\.json$/i.test(path)) return 'Reporte de resultados (JSON)';
  if (/markdown/i.test(type) || /\.md$/i.test(path)) return 'Reporte en Markdown';
  if (type === 'EVIDENCE_PATH') return 'Ruta de evidencia registrada';
  const base = path.split(/[\\/]/).pop() ?? '';
  const clean = base.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return clean ? `Evidencia: ${summarize(clean, 60)}` : 'Evidencia del trabajo';
}

export function fileBaseName(path: unknown): string {
  const raw = text(path, '');
  return raw.split(/[\\/]/).pop() ?? raw;
}

export function formatBytes(value: unknown): string {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return 'n/d';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
