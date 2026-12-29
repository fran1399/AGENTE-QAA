/** M-56 - Asistente IA: un pedido en lenguaje natural, revisión, ejecución real y resultado comprensible. */
import {
  badge, busy, button, card, DataTable, el, emptyState, errorState, friendlyErrorMessage, formField,
  formatDate, loadingState, pageHeader, select, textarea, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { friendlyStatus, records, summarize, text } from '../view-utils.js';
import {
  agentDisplayName, agentSpecialty, evidenceDisplayName, interpretMission, interpretTask, priorityLabel,
  type PlainResult,
} from './view-shared.js';

const TERMINAL = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);
const EXAMPLES = [
  'Revisá la calidad de este proyecto y resumí los problemas encontrados.',
  'Analizá las pruebas disponibles y decime qué falta cubrir.',
  'Mostrame los resultados de la última ejecución.',
  'Revisá los problemas pendientes y priorizá los más riesgosos.',
];

interface TranscriptEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  status: 'processing' | 'done' | 'error';
  plain?: PlainResult;
  targetLabel?: string;
  errorText?: string;
  job?: { kind: 'mission' | 'task'; id: string };
}

interface ConversationSummary {
  conversation_id: string;
  title: string;
  updated_at?: string;
  message_count?: number;
}

/** Ultima conversacion abierta por proyecto (solo en memoria de la pestana; el historial vive en la API). */
let preferredConversationProject = '';
let preferredConversationId: string | null = null;

function mapMessage(raw: Record<string, unknown>): TranscriptEntry {
  const jobKind = text(raw.job_kind, '');
  const jobId = text(raw.job_id, '');
  return {
    id: text(raw.message_id),
    role: text(raw.role) === 'user' ? 'user' : 'assistant',
    text: text(raw.text, ''),
    createdAt: text(raw.created_at, new Date().toISOString()),
    status: (['processing', 'done', 'error'].includes(text(raw.status, '')) ? text(raw.status) : 'done') as TranscriptEntry['status'],
    targetLabel: raw.target_label ? text(raw.target_label) : undefined,
    errorText: raw.error_text ? text(raw.error_text) : undefined,
    job: (jobKind === 'mission' || jobKind === 'task') && jobId ? { kind: jobKind, id: jobId } : undefined,
  };
}

function toneText(tone: PlainResult['tone']): string {
  if (tone === 'pass') return 'Listo';
  if (tone === 'fail') return 'Con problemas';
  if (tone === 'warn') return 'Para revisar';
  return 'Información';
}

function plainBlock(title: string, items: string[], listClass = 'plain-list'): HTMLElement | null {
  if (items.length === 0) return null;
  return el('div', { class: 'plain-section' },
    el('h4', null, title),
    el('ul', { class: listClass }, ...items.map((item) => el('li', null, item))),
  );
}

function plainResultBlock(plain: PlainResult): HTMLElement {
  return el('div', { class: `result-panel result-panel--${plain.tone}` },
    el('div', { class: 'result-panel__head' },
      el('div', null,
        el('h3', null, plain.headline),
        el('p', null, plain.whatRan),
      ),
      el('span', { class: 'badge badge--neutral' }, toneText(plain.tone)),
    ),
    plainBlock('Qué encontramos', plain.findings),
    plainBlock('Problemas detectados', plain.problems, 'plain-list plain-list--problems'),
    plainBlock('Próximos pasos', plain.recommendations),
  );
}

export async function renderAssistant(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view view--assistant' });
  root.appendChild(pageHeader(
    'Asistente IA',
    'Pedí un trabajo en lenguaje natural. QANTERA lo ejecuta con los agentes reales y te muestra el progreso y el resultado.',
  ));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Seleccioná un proyecto autorizado para pedir un trabajo.'));
    return root;
  }
  const id = current.id;
  if (preferredConversationProject !== id) {
    preferredConversationProject = id;
    preferredConversationId = null;
  }

  let agents: Array<Record<string, unknown>> = [];
  let tasks: Array<Record<string, unknown>> = [];
  let conversations: ConversationSummary[] = [];
  try {
    [agents, tasks] = await Promise.all([
      ctx.client.agents(id) as Promise<Array<Record<string, unknown>>>,
      ctx.client.agentTasks(id) as Promise<Array<Record<string, unknown>>>,
    ]);
  } catch (error) {
    root.appendChild(errorState(error, () => ctx.refresh()));
    return root;
  }
  try {
    conversations = (await ctx.client.assistantConversations(id)).map((item) => ({
      conversation_id: text(item.conversation_id),
      title: text(item.title, 'Conversación'),
      updated_at: item.updated_at ? text(item.updated_at) : undefined,
      message_count: Number(item.message_count ?? 0),
    }));
  } catch {
    conversations = [];
  }
  const initialConversationId = preferredConversationId
    && conversations.some((c) => c.conversation_id === preferredConversationId)
    ? preferredConversationId
    : conversations[0]?.conversation_id ?? null;
  let activeConversationId: string | null = initialConversationId;
  let transcript: TranscriptEntry[] = [];

  let timer: ReturnType<typeof setInterval> | undefined;
  ctx.registerCleanup(() => { if (timer) clearInterval(timer); });
  const stopTimer = (): void => { if (timer) { clearInterval(timer); timer = undefined; } };

  const instruction = textarea({
    rows: 4,
    placeholder: 'Ej.: Revisá la calidad de este proyecto y resumí los problemas encontrados.',
  });
  const agentOptions = agents.map((agent) => {
    const agentId = text(agent.agent_id);
    return { value: agentId, label: `${agentDisplayName(agentId)} · ${agentSpecialty(agentId, agent.work_types)}` };
  });
  const responsible = select(
    [{ value: 'auto', label: 'Asignación automática (M-26 planifica y asigna agentes)' }, ...agentOptions],
    { value: 'auto' },
  );
  const priority = select(
    ['MEDIUM', 'HIGH', 'CRITICAL'].map((value) => ({ value, label: priorityLabel(value) })),
    { value: 'MEDIUM' },
  );
  const canExecute = ctx.session.can('agent:execute');
  const reviewHost = el('div', { class: 'detail-host' });
  const trackingHost = el('div', { class: 'detail-host', 'aria-live': 'polite' });
  const historyHost = el('div');
  const transcriptHost = el('div', {
    class: 'chat-log',
    role: 'log',
    'aria-live': 'polite',
    'aria-label': 'Actividad de la conversación',
  });
  const transcriptCount = el('span', { class: 'muted' });
  const conversationSelect = select([], { value: initialConversationId ?? '' });
  const conversationSelectEmpty = el('option', { value: '' }, 'Sin conversaciones guardadas');
  const renderConversationSelect = (): void => {
    if (conversations.length === 0) {
      conversationSelect.replaceChildren(conversationSelectEmpty);
      conversationSelect.disabled = true;
      return;
    }
    conversationSelect.disabled = false;
    conversationSelect.replaceChildren(...conversations.map((c) => el('option', { value: c.conversation_id },
      `${summarize(c.title, 60)}${c.message_count ? ` · ${c.message_count} mensaje(s)` : ''}`)));
    if (activeConversationId && conversations.some((c) => c.conversation_id === activeConversationId)) {
      conversationSelect.value = activeConversationId;
    }
  };
  const refreshConversationList = async (): Promise<void> => {
    try {
      conversations = (await ctx.client.assistantConversations(id)).map((item) => ({
        conversation_id: text(item.conversation_id),
        title: text(item.title, 'Conversación'),
        updated_at: item.updated_at ? text(item.updated_at) : undefined,
        message_count: Number(item.message_count ?? 0),
      }));
    } catch { /* se mantiene la lista previa */ }
    renderConversationSelect();
  };

  const renderTranscriptEntry = (entry: TranscriptEntry): HTMLElement => {
    const meta = el('header', { class: 'chat-msg-meta' },
      el('strong', null, entry.role === 'user' ? 'Vos' : 'QANTERA'),
      entry.targetLabel ? el('span', { class: 'chip' }, entry.targetLabel) : null,
      el('span', { class: 'chat-msg-time' }, formatDate(entry.createdAt)),
    );
    if (entry.role === 'user') {
      return el('article', { class: 'chat-msg chat-msg--user', 'data-chat-role': 'user' },
        meta,
        el('p', { class: 'chat-msg-text' }, entry.text),
      );
    }
    const body = entry.status === 'error'
      ? el('div', null,
        el('p', { class: 'chat-msg-error' }, 'No se pudo completar el pedido.'),
        el('p', { class: 'muted' }, 'El detalle técnico y la opción de reintentar están en la tarjeta de seguimiento.'),
      )
      : entry.plain
        ? el('div', { class: 'chat-msg-structured' },
          plainResultBlock(entry.plain),
          entry.status === 'processing'
            ? el('p', { class: 'inline-status muted', role: 'status' },
              el('span', { class: 'spinner', 'aria-hidden': 'true' }),
              ' El trabajo sigue en curso y se actualiza automáticamente.')
            : null,
          entry.job
            ? el('div', { class: 'button-row' },
              button('Abrir en Mis trabajos', () => {
                if (!entry.job) return;
                ctx.session.setFocusJob(entry.job.kind, entry.job.id);
                ctx.navigate('my-jobs');
              }, { variant: 'ghost' }),
            )
            : null,
        )
        : el('p', { class: 'chat-msg-text inline-status' },
          el('span', { class: 'spinner', 'aria-hidden': 'true' }),
          ' Procesando tu pedido...');
    return el('article', {
      class: `chat-msg chat-msg--assistant chat-msg--${entry.status}`,
      'data-chat-role': 'assistant',
    }, meta, body);
  };

  const renderTranscript = (): void => {
    const userCount = transcript.filter((entry) => entry.role === 'user').length;
    transcriptCount.textContent = userCount === 0
      ? 'Sin pedidos en esta conversación'
      : `${userCount} pedido(s) en esta conversación`;
    if (transcript.length === 0) {
      transcriptHost.replaceChildren(el('div', { class: 'chat-empty' },
        emptyState(
          'Todavía no hay mensajes en esta conversación',
          'Escribí tu pedido arriba o tocá un ejemplo para empezar. La conversación se guarda en el servidor y podés recuperarla cuando vuelvas.',
        ),
      ));
      return;
    }
    transcriptHost.replaceChildren(...transcript.map(renderTranscriptEntry));
    transcriptHost.scrollTop = transcriptHost.scrollHeight;
  };

  const findEntry = (entryId: string): TranscriptEntry | undefined => transcript.find((item) => item.id === entryId);

  const patchEntryLocal = (entryId: string, patch: Partial<TranscriptEntry>): void => {
    const entry = findEntry(entryId);
    if (!entry) return;
    Object.assign(entry, patch);
    renderTranscript();
  };

  const persistEntryPatch = async (
    conversationId: string | null,
    entryId: string,
    payload: {
      status?: TranscriptEntry['status']; text?: string; target_label?: string;
      error_text?: string; job_kind?: 'mission' | 'task'; job_id?: string;
    },
  ): Promise<void> => {
    if (!conversationId || !entryId) return;
    try {
      await ctx.client.updateAssistantMessage(id, conversationId, entryId, payload);
    } catch { /* el historial local sigue siendo coherente; se reintenta en el próximo refresco */ }
  };

  const missionResultSafe = async (missionId: string): Promise<Record<string, unknown> | null> => {
    try { return await ctx.client.missionResult(id, missionId) as Record<string, unknown>; }
    catch { return null; }
  };

  const applyJobState = async (
    entry: TranscriptEntry,
    job: { kind: 'mission' | 'task'; id: string },
    conversationId: string | null,
  ): Promise<{ terminal: boolean; mission?: Record<string, unknown>; task?: Record<string, unknown>; runtimeTasks?: Array<Record<string, unknown>> }> => {
    try {
      if (job.kind === 'mission') {
        const [mission, allTasks] = await Promise.all([
          ctx.client.mission(id, job.id) as Promise<Record<string, unknown>>,
          ctx.client.agentTasks(id) as Promise<Array<Record<string, unknown>>>,
        ]);
        const runtimeTasks = records(allTasks).filter((task) => text(task.parent_mission_id) === job.id);
        const terminal = TERMINAL.has(text(mission.status)) && runtimeTasks.every((task) => TERMINAL.has(text(task.state)));
        const previousStatus = entry.status;
        entry.plain = interpretMission(mission);
        entry.status = terminal ? 'done' : 'processing';
        if (previousStatus !== entry.status) {
          await persistEntryPatch(conversationId, entry.id, { status: entry.status });
        }
        return { terminal, mission, runtimeTasks };
      }
      const all = records(await ctx.client.agentTasks(id));
      const task = all.find((candidate) => text(candidate.task_id) === job.id);
      if (!task) {
        entry.status = 'error';
        entry.errorText = 'El trabajo ya no está en el historial del proyecto.';
        await persistEntryPatch(conversationId, entry.id, { status: 'error', error_text: entry.errorText });
        return { terminal: true };
      }
      const terminal = TERMINAL.has(text(task.state));
      const previousStatus = entry.status;
      entry.plain = interpretTask(task);
      entry.status = terminal ? 'done' : 'processing';
      if (previousStatus !== entry.status) {
        await persistEntryPatch(conversationId, entry.id, { status: entry.status });
      }
      return { terminal, task };
    } catch {
      return { terminal: false };
    }
  };

  // Preselección de agente cuando se llega desde "Pedir tarea" en Agentes.
  const preselectedAgent = ctx.session.takeAssistantAgent();
  const handoffAgentId = preselectedAgent && agents.some((agent) => text(agent.agent_id) === preselectedAgent)
    ? preselectedAgent
    : null;
  if (handoffAgentId) responsible.value = handoffAgentId;

  const examplesHost = el('div', { class: 'assistant-examples', 'aria-label': 'Ejemplos de instrucciones' },
    el('p', { class: 'muted' }, 'Ejemplos para empezar (tocá uno para usarlo):'),
    el('div', { class: 'chip-row' },
      ...EXAMPLES.map((example) => button(example, () => {
        instruction.value = example;
        updateExamples();
        reviewHost.replaceChildren();
        instruction.focus();
      }, { variant: 'ghost' })),
    ),
  );
  const updateExamples = (): void => {
    examplesHost.hidden = instruction.value.trim().length > 0;
  };
  instruction.addEventListener('input', () => {
    updateExamples();
    reviewHost.replaceChildren();
  });
  updateExamples();

  const advancedDetails = el('details', { class: 'advanced-config assistant-advanced', id: 'assistant-advanced' },
    el('summary', null, 'Opciones avanzadas'),
    el('p', { class: 'muted' }, 'Por defecto QANTERA elige quién hace el trabajo y coordina las etapas. Podés dirigirlo a un agente específico o cambiar la prioridad.'),
    el('div', { class: 'form-grid' },
      formField('Responsable', responsible, 'Automático: M-26 planifica y asigna especialistas. Específico: el agente elegido ejecuta la instrucción.'),
      formField('Prioridad', priority, 'Solo se aplica cuando la asignación es automática.'),
    ),
  );
  if (handoffAgentId) advancedDetails.open = true;

  const renderHistory = (): void => {
    const table = new DataTable<Record<string, unknown>>([
      { key: 'title', label: 'Trabajo', render: (r) => el('span', null, summarize(r.title ?? r.prompt_redacted ?? `Pedido a ${agentDisplayName(r.agent_id)}`, 90)) },
      { key: 'agent_id', label: 'Agente', render: (r) => text(agentDisplayName(r.agent_id)) },
      { key: 'state', label: 'Estado', render: (r) => badge(text(r.state), friendlyStatus(r.state)) },
      { key: 'created_at', label: 'Fecha', render: (r) => formatDate(r.created_at) },
    ], tasks.slice(0, 12), {
      caption: 'Historial reciente de trabajos',
      searchable: true,
      searchPlaceholder: 'Buscar en el historial...',
      emptyMessage: 'Todavía no pediste ningún trabajo.',
      onRowClick: (row) => { trackTask(text(row.task_id)); },
      rowKey: (r) => text(r.task_id),
    });
    historyHost.replaceChildren(card('Trabajos recientes', table.element, {
      subtitle: 'Pedidos de agente registrados en este proyecto. Seleccioná uno para ver su estado y resultado.',
      actions: ctx.session.can('mission:read')
        ? button('Ver todos en Mis trabajos', () => ctx.navigate('my-jobs'), { variant: 'ghost' })
        : null,
    }));
  };

  const taskCard = (task: Record<string, unknown>): HTMLElement => {
    const state = text(task.state);
    const plain = interpretTask(task);
    const agentName = agentDisplayName(task.agent_id);
    return el('section', { class: 'card assistant-task-card', 'data-task-id': text(task.task_id, '') },
      el('div', { class: 'card-header' },
        el('div', null,
          el('h2', { class: 'card-title' }, `Trabajo de ${agentName}`),
          el('p', { class: 'card-subtitle' }, summarize(task.title ?? task.prompt_redacted ?? 'Pedido en lenguaje natural', 140)),
        ),
        el('div', { class: 'card-actions' },
          badge(state, friendlyStatus(state)),
        ),
      ),
      el('div', { class: 'card-body' },
        plainResultBlock(plain),
        TERMINAL.has(state)
          ? null
          : el('p', { class: 'inline-status muted', role: 'status' },
            el('span', { class: 'spinner', 'aria-hidden': 'true' }),
            ' El trabajo sigue en curso; el resultado se actualiza automáticamente.'),
        el('div', { class: 'button-row result-actions' },
          button('Ver en Mis trabajos', () => {
            ctx.session.setFocusJob('task', text(task.task_id));
            ctx.navigate('my-jobs');
          }, { variant: 'secondary' }),
          button('Ver en Resultados', () => {
            ctx.session.setFocusJob('task', text(task.task_id));
            ctx.navigate('results');
          }, { variant: 'secondary' }),
          ctx.session.can('evidence:read')
            ? button('Ver evidencias', () => ctx.navigate('evidences'), { variant: 'ghost' })
            : null,
          button('Ver agente', () => ctx.navigate('agents'), { variant: 'ghost' }),
          !TERMINAL.has(state) && canExecute
            ? button('Cancelar trabajo', (event) => {
              const control = event.currentTarget as HTMLButtonElement;
              void busy(control, async () => {
                try {
                  await ctx.client.cancelAgentTask(id, text(task.task_id));
                  toast('Cancelación solicitada', 'success');
                  await refreshTask(text(task.task_id));
                } catch (error) {
                  toast(friendlyErrorMessage(error), 'error');
                }
              }, 'Cancelando...');
            }, { variant: 'danger' })
            : null,
        ),
        el('details', { class: 'advanced-config' },
          el('summary', null, 'Detalle técnico'),
          el('p', { class: 'muted' }, 'Incluye identificadores, instrucción enviada y salida original del agente.'),
          el('pre', { class: 'code-block' }, JSON.stringify({
            task_id: task.task_id,
            agent_id: task.agent_id,
            state: task.state,
            prompt_redacted: task.prompt_redacted,
            output_text: task.output_text,
            error: task.error,
            session_id: task.session_id,
            parent_mission_id: task.parent_mission_id,
          }, null, 2)),
        ),
      ),
    );
  };

  const refreshTask = async (
    taskId: string,
    entryId?: string,
    conversationId: string | null = activeConversationId,
  ): Promise<void> => {
    try {
      const all = records(await ctx.client.agentTasks(id));
      const task = all.find((candidate) => text(candidate.task_id) === taskId);
      if (!task) {
        if (entryId) {
          const message = 'El trabajo ya no está en el historial del proyecto.';
          patchEntryLocal(entryId, { status: 'error', errorText: message });
          await persistEntryPatch(conversationId, entryId, { status: 'error', error_text: message });
        }
        trackingHost.replaceChildren(emptyState('Trabajo no encontrado', 'El trabajo ya no está en el historial del proyecto.'));
        stopTimer();
        return;
      }
      trackingHost.replaceChildren(taskCard(task));
      if (entryId) {
        const terminal = TERMINAL.has(text(task.state));
        const status: TranscriptEntry['status'] = terminal ? 'done' : 'processing';
        const entry = findEntry(entryId);
        const changed = !!entry && entry.status !== status;
        patchEntryLocal(entryId, { plain: interpretTask(task), status });
        if (changed) await persistEntryPatch(conversationId, entryId, { status });
      }
      if (TERMINAL.has(text(task.state))) stopTimer();
    } catch (error) {
      if (entryId) {
        const friendly = friendlyErrorMessage(error);
        patchEntryLocal(entryId, { status: 'error', errorText: friendly });
        await persistEntryPatch(conversationId, entryId, { status: 'error', error_text: friendly.slice(0, 1000) });
      }
      trackingHost.replaceChildren(errorState(error, () => { void refreshTask(taskId, entryId, conversationId); }));
      stopTimer();
    }
  };

  const trackTask = (
    taskId: string,
    entryId?: string,
    conversationId: string | null = activeConversationId,
  ): void => {
    stopTimer();
    void refreshTask(taskId, entryId, conversationId);
    timer = setInterval(() => { void refreshTask(taskId, entryId, conversationId); }, 3000);
  };

  const missionCard = (
    mission: Record<string, unknown>,
    result: Record<string, unknown> | null,
    runtimeTasks: Array<Record<string, unknown>>,
  ): HTMLElement => {
    const status = text(mission.status);
    const plain = interpretMission(mission);
    const approvals = Number(mission.approvals_pending ?? 0);
    const progress = (mission.progress ?? {}) as Record<string, unknown>;
    const plan = records(mission.tasks);
    const assignedAgents = records(mission.assigned_agents);
    const evidence = result ? records(result.evidence) : [];
    const planTable = new DataTable<Record<string, unknown>>([
      { key: 'task_id', label: 'Etapa', render: (r) => summarize(r.objective ?? r.task_id, 70) },
      { key: 'work_type', label: 'Tipo', render: (r) => text(r.work_type) },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status), friendlyStatus(r.status)) },
      {
        key: 'assigned_agent',
        label: 'Agente',
        render: (r) => text(agentDisplayName((r.assigned_agent as Record<string, unknown>)?.agent_id ?? r.assigned_agent), 'Sin asignar'),
      },
    ], plan, { caption: 'Plan de coordinación', searchable: false, emptyMessage: 'Sin etapas en el plan.' });

    return el('section', { class: 'card assistant-task-card', 'data-mission-id': text(mission.mission_id, '') },
      el('div', { class: 'card-header' },
        el('div', null,
          el('h2', { class: 'card-title' }, 'Trabajo coordinado'),
          el('p', { class: 'card-subtitle' }, summarize(mission.objective ?? 'Pedido en lenguaje natural', 160)),
        ),
        el('div', { class: 'card-actions' }, badge(status, friendlyStatus(status))),
      ),
      el('div', { class: 'card-body' },
        approvals > 0
          ? el('div', { class: 'callout callout--warn' },
            el('p', null, `Este trabajo necesita ${approvals} aprobación(es) para continuar.`),
            ctx.session.can('approval:read')
              ? button('Ir a Aprobaciones', () => ctx.navigate('approvals'), { variant: 'secondary' })
              : null,
          )
          : null,
        plainResultBlock(plain),
        el('dl', { class: 'kv-grid' },
          el('dt', null, 'Progreso'),
          el('dd', null, `${text(progress.completed, '0')}/${text(progress.total, '0')} etapas`),
          el('dt', null, 'Agentes asignados'),
          el('dd', null, assignedAgents.length
            ? assignedAgents.map((agent) => agentDisplayName(agent.agent_id ?? agent)).join(', ')
            : 'ninguno'),
        ),
        TERMINAL.has(status) && runtimeTasks.every((task) => TERMINAL.has(text(task.state)))
          ? null
          : el('p', { class: 'inline-status muted', role: 'status' },
            el('span', { class: 'spinner', 'aria-hidden': 'true' }),
            ' El trabajo sigue en curso; el resultado se actualiza automáticamente.'),
        evidence.length
          ? el('div', { class: 'plain-section' },
            el('h4', null, `Evidencias registradas (${evidence.length})`),
            el('ul', { class: 'plain-list' },
              ...evidence.slice(0, 6).map((item) => el('li', null, evidenceDisplayName(item))),
            ),
          )
          : null,
        result
          ? el('p', { class: 'muted' }, 'El resultado consolidado está disponible en Resultados y en el detalle técnico.')
          : el('p', { class: 'muted' }, 'Todavía no hay resultado consolidado para este trabajo.'),
        el('div', { class: 'button-row result-actions' },
          button('Ver en Mis trabajos', () => {
            ctx.session.setFocusJob('mission', text(mission.mission_id));
            ctx.navigate('my-jobs');
          }, { variant: 'secondary' }),
          button('Ver en Resultados', () => {
            ctx.session.setFocusJob('mission', text(mission.mission_id));
            ctx.navigate('results');
          }, { variant: 'secondary' }),
          ctx.session.can('evidence:read')
            ? button('Ver evidencias', () => {
              ctx.session.setFocusJob('mission', text(mission.mission_id));
              ctx.navigate('evidences');
            }, { variant: 'ghost' })
            : null,
        ),
        el('details', { class: 'advanced-config' },
          el('summary', null, `Ver etapas del trabajo (${plan.length})`),
          plan.length ? planTable.element : el('p', { class: 'muted' }, 'El plan todavía no tiene etapas.'),
        ),
        runtimeTasks.length
          ? el('details', { class: 'advanced-config' },
            el('summary', null, `Tareas en runtime (${runtimeTasks.length})`),
            el('ul', { class: 'status-list' },
              ...runtimeTasks.map((task) => el('li', null,
                el('span', null, `${agentDisplayName(task.agent_id)} · ${summarize(task.title ?? 'Tarea', 70)}`),
                badge(text(task.state), friendlyStatus(task.state)),
              )),
            ),
          )
          : null,
        el('details', { class: 'advanced-config' },
          el('summary', null, 'Detalle técnico'),
          el('p', { class: 'muted' }, 'Datos originales de la misión y su resultado consolidado.'),
          el('pre', { class: 'code-block' }, JSON.stringify({ mision: mission, resultado: result }, null, 2)),
        ),
      ),
    );
  };

  const refreshMission = async (
    missionId: string,
    entryId?: string,
    conversationId: string | null = activeConversationId,
  ): Promise<void> => {
    try {
      const [mission, allTasks] = await Promise.all([
        ctx.client.mission(id, missionId) as Promise<Record<string, unknown>>,
        ctx.client.agentTasks(id) as Promise<Array<Record<string, unknown>>>,
      ]);
      const runtimeTasks = records(allTasks).filter((task) => text(task.parent_mission_id) === missionId);
      const result = await missionResultSafe(missionId);
      trackingHost.replaceChildren(missionCard(mission, result, runtimeTasks));
      const terminal = TERMINAL.has(text(mission.status)) && runtimeTasks.every((task) => TERMINAL.has(text(task.state)));
      if (entryId) {
        const status: TranscriptEntry['status'] = terminal ? 'done' : 'processing';
        const entry = findEntry(entryId);
        const changed = !!entry && entry.status !== status;
        patchEntryLocal(entryId, { plain: interpretMission(mission), status });
        if (changed) await persistEntryPatch(conversationId, entryId, { status });
      }
      if (terminal) stopTimer();
    } catch (error) {
      if (entryId) {
        const friendly = friendlyErrorMessage(error);
        patchEntryLocal(entryId, { status: 'error', errorText: friendly });
        await persistEntryPatch(conversationId, entryId, { status: 'error', error_text: friendly.slice(0, 1000) });
      }
      trackingHost.replaceChildren(errorState(error, () => { void refreshMission(missionId, entryId, conversationId); }));
      stopTimer();
    }
  };

  const trackMission = (
    missionId: string,
    entryId?: string,
    conversationId: string | null = activeConversationId,
  ): void => {
    stopTimer();
    void refreshMission(missionId, entryId, conversationId);
    timer = setInterval(() => { void refreshMission(missionId, entryId, conversationId); }, 3000);
  };

  const hydrateConversationJobs = async (conversationId: string): Promise<void> => {
    const jobEntries = transcript.filter((entry) => entry.role === 'assistant' && entry.job);
    let pollingStarted = false;
    for (const entry of jobEntries) {
      if (activeConversationId !== conversationId) return;
      const job = entry.job;
      if (!job) continue;
      const state = await applyJobState(entry, job, conversationId);
      if (activeConversationId !== conversationId) return;
      renderTranscript();
      if (!state.terminal && !pollingStarted && entry === jobEntries[jobEntries.length - 1]) {
        pollingStarted = true;
        if (job.kind === 'mission' && state.mission) {
          const result = await missionResultSafe(job.id);
          trackingHost.replaceChildren(missionCard(state.mission, result, state.runtimeTasks ?? []));
          trackMission(job.id, entry.id, conversationId);
        } else if (job.kind === 'task' && state.task) {
          trackingHost.replaceChildren(taskCard(state.task));
          trackTask(job.id, entry.id, conversationId);
        }
      }
    }
    renderTranscript();
  };

  const openConversation = async (conversationId: string): Promise<void> => {
    stopTimer();
    try {
      const conversation = await ctx.client.assistantConversation(id, conversationId);
      activeConversationId = conversationId;
      preferredConversationId = conversationId;
      transcript = records(conversation.messages).map(mapMessage);
      renderConversationSelect();
      renderTranscript();
      reviewHost.replaceChildren();
      trackingHost.replaceChildren();
      await hydrateConversationJobs(conversationId);
    } catch (error) {
      toast(friendlyErrorMessage(error), 'error');
    }
  };

  const execute = async (overrideValue?: string): Promise<void> => {
    const value = (overrideValue ?? instruction.value).trim();
    if (value.length < 5) {
      toast('Escribí una instrucción un poco más detallada', 'error');
      return;
    }
    const selected = responsible.value;
    const selectedLabel = selected === 'auto'
      ? 'Asignación automática'
      : agentDisplayName(selected);
    trackingHost.replaceChildren(loadingState('QANTERA está procesando tu pedido. Esto puede demorar unos segundos...'));
    let conversationId = activeConversationId;
    let assistantMessageId: string | null = null;
    try {
      if (!conversationId) {
        const created = await ctx.client.createAssistantConversation(id, {});
        conversationId = text(created.conversation_id);
        activeConversationId = conversationId;
        preferredConversationId = conversationId;
        conversations = [
          {
            conversation_id: conversationId,
            title: text(created.title, 'Nueva conversación'),
            updated_at: text(created.updated_at, new Date().toISOString()),
            message_count: 0,
          },
          ...conversations.filter((item) => item.conversation_id !== conversationId),
        ];
        renderConversationSelect();
      }
      const userResponse = await ctx.client.addAssistantMessage(id, conversationId, { role: 'user', text: value });
      const userMessage = userResponse.message as Record<string, unknown>;
      const contextInfo = (userResponse.context ?? {}) as { previous_requests?: unknown };
      const previousRequests = Array.isArray(contextInfo.previous_requests)
        ? contextInfo.previous_requests.filter((item): item is string => typeof item === 'string')
        : [];
      transcript.push(mapMessage(userMessage));
      const assistantResponse = await ctx.client.addAssistantMessage(id, conversationId, {
        role: 'assistant',
        text: 'Procesando tu pedido...',
        status: 'processing',
        target_label: selectedLabel,
      });
      const assistantMessage = assistantResponse.message as Record<string, unknown>;
      assistantMessageId = text(assistantMessage.message_id);
      transcript.push(mapMessage(assistantMessage));
      renderTranscript();
      instruction.value = '';
      updateExamples();
      reviewHost.replaceChildren();
      const jobContext = {
        source: 'assistant',
        requested_from: 'dashboard',
        conversation_id: conversationId,
        previous_requests: previousRequests,
      };
      if (selected === 'auto') {
        const mission = await ctx.client.createMission(id, {
          objective: value,
          priority: priority.value,
          context: jobContext,
          // M-58: presupuesto realista para agentes OpenCode (hasta 60 min de mision,
          // 5 min por tarea segun planner). Antes 120s bloqueaban la mision real.
          // max_retries_per_task=2 da margen a la variabilidad de salida del modelo.
          budget: { max_duration_ms: 3_600_000, max_retries_per_task: 2 },
        }) as Record<string, unknown>;
        const missionId = text(mission.mission_id);
        const entry = findEntry(assistantMessageId);
        if (entry) entry.job = { kind: 'mission', id: missionId };
        renderTranscript();
        await persistEntryPatch(conversationId, assistantMessageId, { job_kind: 'mission', job_id: missionId });
        await ctx.client.runMission(id, missionId);
        toast('Trabajo iniciado con coordinación automática', 'success');
        trackMission(missionId, assistantMessageId, conversationId);
      } else {
        const task = await ctx.client.startAgentTask(id, {
          agent_id: selected,
          prompt: value,
          context: jobContext,
        }) as Record<string, unknown>;
        const taskId = text(task.task_id);
        const entry = findEntry(assistantMessageId);
        if (entry) entry.job = { kind: 'task', id: taskId };
        renderTranscript();
        await persistEntryPatch(conversationId, assistantMessageId, { job_kind: 'task', job_id: taskId });
        toast(`Trabajo enviado a ${agentDisplayName(selected)}`, 'success');
        trackTask(taskId, assistantMessageId, conversationId);
      }
      await refreshConversationList();
      tasks = records(await ctx.client.agentTasks(id));
      renderHistory();
    } catch (error) {
      const friendly = friendlyErrorMessage(error);
      if (assistantMessageId) {
        patchEntryLocal(assistantMessageId, { status: 'error', errorText: friendly });
        await persistEntryPatch(conversationId, assistantMessageId, { status: 'error', error_text: friendly.slice(0, 1000) });
      }
      // M-58: reintentar conserva el pedido original (el campo se limpia al encolar).
      trackingHost.replaceChildren(errorState(error, () => { void execute(value); }));
    }
  };

  const review = (): void => {
    const value = instruction.value.trim();
    if (value.length < 5) {
      toast('Escribí una instrucción un poco más detallada', 'error');
      return;
    }
    const auto = responsible.value === 'auto';
    const executeButton = button('Ejecutar', (event) => {
      const control = event.currentTarget as HTMLButtonElement;
      void busy(control, execute, 'Procesando...');
    }, { variant: 'primary', disabled: !canExecute });
    reviewHost.replaceChildren(card('Revisá el pedido antes de ejecutar', el('div', null,
      el('dl', { class: 'kv-grid' },
        el('dt', null, 'Proyecto'), el('dd', null, `${current.project.name} · ${id}`),
        el('dt', null, 'Instrucción'), el('dd', null, value),
        el('dt', null, 'Responsable'),
        el('dd', null, auto ? 'Asignación automática (M-26 planifica y asigna agentes)' : agentDisplayName(responsible.value)),
        auto ? el('dt', null, 'Prioridad') : null,
        auto ? el('dd', null, priorityLabel(priority.value)) : null,
      ),
      el('div', { class: 'button-row' },
        executeButton,
        button('Editar', () => { reviewHost.replaceChildren(); instruction.focus(); }, { variant: 'ghost' }),
        canExecute ? null : el('span', { class: 'muted' }, 'La sesión no tiene permiso para ejecutar agentes.'),
      ),
      el('p', { class: 'muted' }, 'Las acciones sensibles respetan las aprobaciones existentes: si el trabajo las requiere, el seguimiento te lo indicará.'),
    ), { subtitle: 'Confirmación antes de ejecutar. El pedido se suma a la conversación actual.' }));
    reviewHost.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const newConversation = async (): Promise<void> => {
    try {
      const created = await ctx.client.createAssistantConversation(id, {});
      const conversationId = text(created.conversation_id);
      activeConversationId = conversationId;
      preferredConversationId = conversationId;
      transcript = [];
      conversations = [
        {
          conversation_id: conversationId,
          title: text(created.title, 'Nueva conversación'),
          updated_at: text(created.updated_at, new Date().toISOString()),
          message_count: 0,
        },
        ...conversations.filter((item) => item.conversation_id !== conversationId),
      ];
      renderConversationSelect();
      reviewHost.replaceChildren();
      trackingHost.replaceChildren();
      stopTimer();
      instruction.value = '';
      updateExamples();
      renderTranscript();
      toast('Nueva conversación creada', 'info');
      instruction.focus();
    } catch (error) {
      toast(friendlyErrorMessage(error), 'error');
    }
  };

  root.appendChild(card('¿Qué necesitás?', el('div', { class: 'form-grid assistant-form' },
    handoffAgentId
      ? el('p', { class: 'notice notice--info', role: 'status' },
        `Se preseleccionó ${agentDisplayName(handoffAgentId)}. Podés cambiarlo en Opciones avanzadas.`)
      : null,
    formField('Instrucción', instruction, 'Se envía tal cual al agente o al planificador M-26. No hace falta armar JSON ni conocer identificadores internos.'),
    examplesHost,
    advancedDetails,
    el('div', { class: 'form-actions' }, button('Revisar pedido', review, { variant: 'primary' })),
  ), {
    subtitle: 'Las conversaciones se guardan en el servidor: podés retomar una anterior y QANTERA usa tus pedidos previos como contexto.',
    className: 'assistant-compose',
  }));
  conversationSelect.onchange = () => {
    const selectedConversation = conversationSelect.value;
    if (selectedConversation) void openConversation(selectedConversation);
  };
  root.appendChild(card('Actividad de la conversación', el('div', { class: 'assistant-conversation-body' },
    el('div', { class: 'form-grid form-grid--inline assistant-conversation-picker' },
      formField('Conversaciones anteriores', conversationSelect, 'HISTORIAL guardado por usuario en este proyecto. Seleccioná una para recuperar sus mensajes y el estado real de sus trabajos.'),
    ),
    el('div', { class: 'chat-toolbar' },
      el('p', { class: 'muted chat-note' },
        'Cada pedido queda guardado en esta conversación y se usa como contexto de los siguientes. Al volver, el historial y el estado de los trabajos se consultan contra la API real.'),
      el('div', { class: 'chat-toolbar-actions' },
        transcriptCount,
        button('Nueva conversación', () => { void newConversation(); }, { variant: 'ghost' }),
      ),
    ),
    transcriptHost,
  ), {
    subtitle: 'Conversación persistente del Asistente en este proyecto.',
    className: 'assistant-conversation',
  }));
  root.appendChild(el('p', { class: 'assistant-limitation muted' },
    'Limitación conocida: cada conversación procesa un pedido por vez. El historial se persiste en el servidor y el seguimiento se consulta contra la API real.'));
  root.appendChild(reviewHost);
  root.appendChild(trackingHost);
  renderHistory();
  renderConversationSelect();
  renderTranscript();
  root.appendChild(historyHost);
  if (initialConversationId) await openConversation(initialConversationId);
  return root;
}
