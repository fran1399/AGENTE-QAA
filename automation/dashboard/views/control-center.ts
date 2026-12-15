/** M-41 - Centro de control: modos manual, visual y autonomo. */
import {
  badge, button, card, checkbox, DataTable, el, errorState, formField, input,
  jsonDetails, kvGrid, pageHeader, select, textarea, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

type Mode = 'manual' | 'visual' | 'autonomous';
const TERMINAL = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);

export async function renderControlCenter(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Centro de control', 'Dirige agentes reales, ejecuta QA visual o delega un objetivo autonomo.'));
  const current = projectOrNull(ctx);
  if (!current) return el('div', null, root, errorState(new Error('Selecciona un proyecto activo')));
  const id = current.id;
  let mode: Mode = 'manual';
  let agents: Array<Record<string, unknown>> = [];
  let tasks: Array<Record<string, unknown>> = [];
  let selectedTask: Record<string, unknown> | null = null;
  const contentHost = el('div', { class: 'detail-host' });
  const trackingHost = el('div', { class: 'detail-host', id: 'mission-tracking' });
  const tasksHost = el('div');
  const taskDetailHost = el('div', { class: 'detail-host' });
  let timer: ReturnType<typeof setInterval> | undefined;
  let missionTimer: ReturnType<typeof setInterval> | undefined;
  let trackedMissionId = '';
  let trackingTerminal = false;
  ctx.registerCleanup(() => {
    if (timer) clearInterval(timer);
    if (missionTimer) clearInterval(missionTimer);
  });

  const load = async (): Promise<void> => {
    [agents, tasks] = await Promise.all([
      ctx.client.agents(id) as Promise<Array<Record<string, unknown>>>,
      ctx.client.agentTasks(id) as Promise<Array<Record<string, unknown>>>,
    ]);
    if (selectedTask) selectedTask = tasks.find((t) => t.task_id === selectedTask!.task_id) ?? selectedTask;
    agentSelect.replaceChildren(...agents.map((a) => new Option(
      `${text(a.agent_id)} · ${((a.work_types as unknown[]) ?? []).join(',')}`,
      text(a.agent_id),
    )));
    if (agents.some((a) => a.agent_id === 'qa-lead')) agentSelect.value = 'qa-lead';
    else if (agents[0]) agentSelect.value = text(agents[0].agent_id);
    renderTasks();
  };
  const poll = (): void => {
    if (timer) clearInterval(timer);
    if (tasks.some((t) => ['QUEUED', 'RUNNING'].includes(text(t.state)))) {
      timer = setInterval(() => { void load(); }, 2500);
    }
  };
  const renderTasks = (): void => {
    const table = new DataTable<Record<string, unknown>>([
      { key: 'task_id', label: 'Tarea', render: (r) => el('code', null, text(r.task_id)) },
      { key: 'agent_id', label: 'Agente', render: (r) => text(r.agent_id) },
      { key: 'title', label: 'Titulo', render: (r) => text(r.title) },
      { key: 'state', label: 'Estado', render: (r) => badge(text(r.state)) },
      { key: 'session_id', label: 'Sesion', render: (r) => text(r.session_id, '-') },
      { key: 'duration_ms', label: 'Duracion', render: (r) => r.duration_ms ? `${Math.round(Number(r.duration_ms) / 1000)}s` : '-' },
      { key: 'created_at', label: 'Creada', render: (r) => text(r.created_at) },
    ], tasks, {
      caption: 'Tareas de agentes', searchable: true, emptyMessage: 'Sin tareas ejecutadas.',
      onRowClick: (row) => { selectedTask = row; renderTaskDetail(); },
      rowKey: (r) => text(r.task_id),
    });
    tasksHost.replaceChildren(card('Historial de tareas', table.element));
    poll();
  };
  const renderTaskDetail = (): void => {
    if (!selectedTask) { taskDetailHost.replaceChildren(); return; }
    const task = selectedTask;
    const output = text(task.output_text, '(sin salida todavia)');
    taskDetailHost.replaceChildren(card(`Tarea ${text(task.task_id)}`, el('div', null,
      kvGrid({ agent: task.agent_id, state: task.state, session: task.session_id, mission: task.parent_mission_id, error: task.error, prompt: task.prompt_redacted }),
      el('h3', null, 'Salida'), el('pre', { class: 'code-block' }, output),
      el('h3', null, 'Eventos'), jsonDetails(task.events, 'Ver eventos'),
      el('div', { class: 'button-row' },
        task.session_id ? button('Continuar sesion', () => { sessionInput.value = text(task.session_id); toast('Sesion cargada en el formulario', 'info'); }, { variant: 'ghost' }) : null,
        !TERMINAL.has(text(task.state)) && ctx.session.can('agent:execute')
          ? button('Cancelar tarea', async () => { try { await ctx.client.cancelAgentTask(id, text(task.task_id)); toast('Cancelacion solicitada', 'success'); await load(); } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); } }, { variant: 'danger' })
          : null,
      ),
    ), { actions: badge(text(task.state)) }));
  };

  const refreshTracking = async (): Promise<void> => {
    if (!trackedMissionId) return;
    try {
      const [mission, allTasks] = await Promise.all([
        ctx.client.mission(id, trackedMissionId),
        ctx.client.agentTasks(id) as Promise<Array<Record<string, unknown>>>,
      ]);
      const runtimeTasks = allTasks.filter((t) => text(t.parent_mission_id) === trackedMissionId);
      let result: Record<string, unknown> | null = null;
      try { result = await ctx.client.missionResult(id, trackedMissionId); } catch { result = null; }
      const planTasks = records(mission.tasks);
      const planTable = new DataTable<Record<string, unknown>>([
        { key: 'task_id', label: 'Tarea del plan', render: (r) => el('code', null, text(r.task_id)) },
        { key: 'work_type', label: 'Tipo', render: (r) => text(r.work_type) },
        { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
        { key: 'assigned_agent', label: 'Agente asignado', render: (r) => text(r.assigned_agent, 'sin asignar') },
        { key: 'depends_on', label: 'Depende de', render: (r) => ((r.depends_on as unknown[]) ?? []).join(', ') || 'ninguna' },
        { key: 'attempts', label: 'Intentos', render: (r) => `${text(r.attempts, '0')}/${text(r.max_attempts, '0')}` },
      ], planTasks, { caption: 'Plan de la mision (M-26)', searchable: false, emptyMessage: 'Sin tareas en el plan.' });
      const runtimeTable = new DataTable<Record<string, unknown>>([
        { key: 'task_id', label: 'Tarea runtime', render: (r) => el('code', null, text(r.task_id)) },
        { key: 'agent_id', label: 'Agente', render: (r) => text(r.agent_id) },
        { key: 'state', label: 'Estado', render: (r) => badge(text(r.state)) },
        { key: 'session_id', label: 'Sesion', render: (r) => text(r.session_id, '-') },
        { key: 'duration_ms', label: 'Duracion', render: (r) => r.duration_ms ? `${Math.round(Number(r.duration_ms) / 1000)}s` : '-' },
      ], runtimeTasks, { caption: 'Tareas delegadas en ejecucion', searchable: false, emptyMessage: 'El runtime aun no creo tareas para esta mision.' });
      const missionStatus = text(mission.status);
      trackingTerminal = TERMINAL.has(missionStatus)
        && runtimeTasks.every((t) => TERMINAL.has(text(t.state)));
      trackingHost.replaceChildren(card('Seguimiento de la mision', el('div', null,
        el('div', { class: 'detail-actions' },
          el('code', null, trackedMissionId),
          badge(missionStatus),
          button('Abrir en Workspace', () => ctx.navigate('workspace'), { variant: 'secondary' }),
          button('Ver en Misiones', () => ctx.navigate('missions'), { variant: 'ghost' }),
        ),
        el('div', { class: 'split-grid' },
          card('Estado y bloqueos', kvGrid({
            mission_id: mission.mission_id,
            status: mission.status,
            priority: mission.priority,
            progress: mission.progress,
            approvals_pending: mission.approvals_pending,
            assigned_agents: ((mission.assigned_agents as unknown[]) ?? []).join(', ') || 'ninguno',
          })),
          card('Resultado consolidado', result
            ? el('div', null,
              kvGrid({
                status: result.status,
                note: result.note,
                evidence: (result.evidence as unknown[])?.length ?? 0,
                decisions: (result.decisions as unknown[])?.length ?? 0,
              }),
              jsonDetails(result, 'Ver resultado completo M-26'),
            )
            : el('p', { class: 'muted' }, 'Resultado en curso: todavia no hay resultado consolidado persistido.')),
        ),
        card('Plan y tareas delegadas', planTable.element),
        card('Ejecucion en runtime (OpenCode)', runtimeTable.element),
      ), {
        subtitle: trackingTerminal
          ? 'Mision en estado terminal; el detalle completo (actividad SSE, archivos y aprobaciones) esta en Workspace.'
          : 'Actualizacion en vivo cada 2,5s mientras la mision esta activa.',
        actions: badge(missionStatus),
      }));
      if (trackingTerminal && missionTimer) {
        clearInterval(missionTimer);
        missionTimer = undefined;
      }
    } catch (error) {
      trackingHost.replaceChildren(errorState(error));
      if (missionTimer) { clearInterval(missionTimer); missionTimer = undefined; }
    }
  };

  const startTracking = (missionId: string): void => {
    trackedMissionId = missionId;
    trackingTerminal = false;
    if (missionTimer) clearInterval(missionTimer);
    void refreshTracking();
    missionTimer = setInterval(() => { void refreshTracking(); }, 2500);
  };

  const agentSelect = select(agents.map((a) => ({ value: text(a.agent_id), label: `${text(a.agent_id)} · ${((a.work_types as unknown[]) ?? []).join(',')}` })), { value: 'qa-lead' });
  const prompt = textarea({ rows: 5, placeholder: 'Escribi la instruccion para el agente...' });
  const restrictions = input({ placeholder: 'Restricciones/instrucciones adicionales (opcional)' });
  const sessionInput = input({ placeholder: 'session_id para continuar una conversacion (opcional)' });
  const autoApprove = checkbox({ label: 'Auto-aprobar permisos no denegados (solo admin, operacion sensible)' });
  const send = button('Enviar al agente', async () => {
    if (!prompt.value.trim()) { toast('El prompt es obligatorio', 'error'); return; }
    send.disabled = true;
    try {
      const task = await ctx.client.startAgentTask(id, {
        agent_id: agentSelect.value,
        prompt: `${prompt.value}${restrictions.value ? `\n\nRestricciones: ${restrictions.value}` : ''}`,
        ...(sessionInput.value ? { session_id: sessionInput.value } : {}),
        auto_approve: autoApprove.checked,
      });
      toast(`Tarea ${text(task.task_id)} encolada`, 'success');
      selectedTask = task;
      prompt.value = '';
      await load();
      renderTaskDetail();
    } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
    finally { send.disabled = false; }
  }, { variant: 'primary' });

  const renderMode = (): void => {
    if (mode === 'manual') {
      contentHost.replaceChildren(card('Modo manual', el('div', { class: 'form-grid' },
        formField('Agente', agentSelect), formField('Prompt', prompt), formField('Restricciones', restrictions),
        formField('Sesion', sessionInput), autoApprove.element,
        el('div', { class: 'form-actions' }, ctx.session.can('agent:execute') ? send : el('span', { class: 'muted' }, 'La sesion no tiene permiso agent:execute.')),
      ), { subtitle: 'El prompt se ejecuta en el runtime OpenCode real; no lo responde el frontend.' }));
    } else if (mode === 'visual') {
      contentHost.replaceChildren(card('Modo visual', el('div', { class: 'split-grid' },
        card('Ejecutar QA', el('div', null, el('p', null, 'Configura y ejecuta el runner desde formularios reales.'), button('Abrir ejecuciones', () => ctx.navigate('executions'), { variant: 'primary' }))),
        card('Automatizaciones', el('div', null, el('p', null, 'Genera, valida y ejecuta automatizaciones M-28.'), button('Abrir automatizaciones', () => ctx.navigate('automations')))),
        card('Proyectos y suites', el('div', null, el('p', null, 'El API no expone aun creacion de proyectos/suites desde esta vista; se muestra el catalogo existente.'), button('Abrir proyectos', () => ctx.navigate('projects')), button('Abrir misiones', () => ctx.navigate('missions')))),
        card('Integraciones y aprobaciones', el('div', null, el('p', null, 'Administra conectores y acciones humanas.'), button('Integraciones', () => ctx.navigate('integrations')), button('Aprobaciones', () => ctx.navigate('approvals')))),
      ), { subtitle: 'Cada boton navega a una pantalla con operaciones reales; no hay botones decorativos.' }));
    } else {
      const objective = textarea({ rows: 5, placeholder: 'Objetivo general para qa-lead...' });
      const priority = select(['MEDIUM', 'HIGH', 'CRITICAL'].map((p) => ({ value: p, label: p })));
      const tasksJson = textarea({ rows: 4, placeholder: '[{ "task_id": "t-1", "objective": "...", "work_type": "COORDINATION" }]' });
      const launch = button('Crear plan M26 y lanzar qa-lead', async () => {
        if (objective.value.trim().length < 5) { toast('Objetivo demasiado corto', 'error'); return; }
        let tasks: unknown[] | undefined;
        if (tasksJson.value.trim()) {
          try {
            const parsed = JSON.parse(tasksJson.value) as unknown;
            if (!Array.isArray(parsed)) throw new Error('no es lista');
            tasks = parsed;
          } catch { toast('Tareas delegadas: JSON invalido (debe ser una lista)', 'error'); return; }
        }
        launch.disabled = true;
        try {
          const mission = await ctx.client.createMission(id, {
            objective: objective.value,
            priority: priority.value,
            context: { source: 'm41-control-center', autonomous: true },
            ...(tasks ? {
              tasks,
              budget: { max_tasks: 6, max_agents: 6, max_retries_per_task: 1, max_delegation_depth: 1, max_duration_ms: 600_000, max_resource_units: 50 },
            } : {}),
          });
          await ctx.client.runMission(id, text(mission.mission_id));
          toast(`Mision ${text(mission.mission_id)} en ejecucion M26`, 'success');
          startTracking(text(mission.mission_id));
          objective.value = '';
          tasksJson.value = '';
          renderMode();
        } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
        finally { launch.disabled = false; }
      }, { variant: 'primary', disabled: !ctx.session.can('agent:execute') || !ctx.session.can('mission:create') });
      contentHost.replaceChildren(card('Modo autonomo', el('div', { class: 'form-grid' },
        formField('Objetivo', objective), formField('Prioridad', priority),
        formField('Tareas delegadas (JSON opcional)', tasksJson, 'Si se omiten, el planificador M-26 genera el plan estandar. Con tareas explicitas se aplica presupuesto acotado (max 6 tareas/agentes, 1 reintento, 600s).'),
        el('div', { class: 'form-actions' }, launch),
        el('p', { class: 'muted' }, 'M26 persiste el plan y AgentRuntimeTaskExecutor ejecuta cada tarea en el runtime OpenCode real. El seguimiento en vivo aparece debajo en cuanto se lanza.'),
      ), { subtitle: 'No se simula la coordinacion: el agente qa-lead corre en OpenCode CLI.' }));
    }
  };
  const tabs = el('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Modo de trabajo' },
    ...(['manual', 'visual', 'autonomous'] as Mode[]).map((m) => el('button', {
      class: `tab ${mode === m ? 'tab--active' : ''}`, type: 'button', role: 'tab', 'aria-selected': mode === m ? 'true' : 'false',
      onclick: () => { mode = m; renderMode(); },
    }, m === 'manual' ? 'Manual' : m === 'visual' ? 'Visual' : 'Autonomo')),
  );

  try { await load(); } catch (error) { root.appendChild(errorState(error, () => ctx.refresh())); return root; }
  renderMode();
  root.appendChild(tabs);
  root.appendChild(contentHost);
  root.appendChild(trackingHost);
  root.appendChild(tasksHost);
  root.appendChild(taskDetailHost);
  return root;
}
