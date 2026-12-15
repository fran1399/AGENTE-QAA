/**
 * M-33 - Workspace operativo integrado en M-32.
 *
 * Consume M-31: misiones M-26, agentes, tareas, actividad M-29, archivos de
 * evidencia, aprobaciones y ejecuciones M-30. No duplica orquestacion ni
 * persistencia.
 */
import {
  badge, button, card, confirmAction, DataTable, emptyState, errorState, el,
  formatDate, formField, input, jsonDetails, kvGrid, pageHeader, select,
  statCard, textarea, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

type TabId = 'plan' | 'agents' | 'activity' | 'files' | 'approvals' | 'results';

interface MissionSnapshot {
  plan: Record<string, any>;
  activity: Record<string, any>;
  files: Record<string, any>;
  result: Record<string, any>;
  alerts: Array<Record<string, unknown>>;
}

function progressBar(percent: number): HTMLElement {
  return el('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(percent) },
    el('span', { class: 'progress-fill', style: `width:${Math.max(0, Math.min(100, percent))}%` }),
  );
}

function filePanel(content: Record<string, unknown>): HTMLElement {
  const mime = text(content.mime);
  const body = text(content.encoding) === 'base64'
    ? (mime.startsWith('image/')
      ? el('img', { src: `data:${mime};base64,${text(content.content)}`, alt: `Evidencia ${text(content.artifact_id)}`, class: 'evidence-image' })
      : el('pre', { class: 'code-block' }, `[base64 ${text(content.size_bytes)} bytes]\n${text(content.content).slice(0, 2000)}`))
    : el('pre', { class: 'code-block' }, text(content.content));
  return card(`Archivo ${text(content.artifact_id)}`, el('div', null,
    kvGrid({ type: content.type, path: content.path, mime, size_bytes: content.size_bytes, truncated: content.truncated }),
    body,
  ));
}

export async function renderWorkspace(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Workspace', 'Espacio operativo integrado: misiones M-26, tareas, agentes, actividad M-29, evidencias y aprobaciones.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para abrir el Workspace.'));
    return root;
  }
  const projectId = current.id;

  let missions: Array<Record<string, unknown>> = [];
  let agents: Array<Record<string, unknown>> = [];
  let selectedMissionId: string | null = null;
  let snapshot: MissionSnapshot | null = null;
  let activeTab: TabId = 'plan';
  let stopStream: (() => void) | undefined;
  let liveEvents: Array<Record<string, unknown>> = [];
  ctx.registerCleanup(() => { stopStream?.(); stopStream = undefined; });

  const missionListHost = el('div', { class: 'mission-list-host' });
  const workbenchHost = el('div', { class: 'workspace-main' });
  const agentPanelHost = el('div', { class: 'workspace-agents' });
  const workspaceSecurityHost = el('div', { class: 'detail-host' });

  const refreshMissionList = (): void => {
    missionListHost.replaceChildren();
    if (missions.length === 0) {
      missionListHost.appendChild(emptyState('Sin misiones', 'Crea una mision para comenzar.'));
      return;
    }
    const list = el('ul', { class: 'mission-list' });
    for (const mission of missions) {
      const missionId = text(mission.mission_id);
      const progress = (mission.progress ?? {}) as Record<string, unknown>;
      list.appendChild(el('li', null,
        el('button', {
          class: `mission-item ${missionId === selectedMissionId ? 'mission-item--active' : ''}`,
          type: 'button',
          'aria-current': missionId === selectedMissionId ? 'true' : null,
          onclick: () => { void selectMission(missionId); },
        },
        el('span', { class: 'mission-item-title' }, missionId),
        el('span', { class: 'mission-item-meta' }, badge(text(mission.status)), `${text(progress.completed, '0')}/${text(progress.total, '0')}`),
        progressBar(Number(progress.percent ?? 0)),
        ),
      ));
    }
    missionListHost.appendChild(list);
  };

  const loadMissions = async (): Promise<void> => {
    missions = records(await ctx.client.missions(projectId, { limit: 200 }));
    if (!selectedMissionId || !missions.some((m) => m.mission_id === selectedMissionId)) {
      selectedMissionId = missions[0] ? text(missions[0].mission_id) : null;
    }
    refreshMissionList();
    if (selectedMissionId) await selectMission(selectedMissionId);
    else {
      workbenchHost.replaceChildren(emptyState('Sin mision seleccionada', 'El panel de trabajo se activa al existir una mision.'));
    }
  };

  const selectMission = async (missionId: string): Promise<void> => {
    selectedMissionId = missionId;
    stopStream?.();
    stopStream = undefined;
    liveEvents = [];
    refreshMissionList();
    workbenchHost.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, `Cargando ${missionId}...`));
    try {
      const [plan, activity, files, result, alerts] = await Promise.all([
        ctx.client.missionPlan(projectId, missionId),
        ctx.client.missionActivity(projectId, missionId),
        ctx.client.missionFiles(projectId, missionId),
        ctx.client.missionResult(projectId, missionId),
        ctx.client.qualityAlerts(projectId, { mission_id: missionId, limit: 20 }) as Promise<Array<Record<string, unknown>>>,
      ]);
      snapshot = { plan, activity, files, result, alerts };
      renderWorkbench();
    } catch (error) {
      workbenchHost.replaceChildren(errorState(error, () => { void selectMission(missionId); }));
    }
  };

  const renderWorkbench = (): void => {
    if (!snapshot || !selectedMissionId) return;
    const { plan, activity, files, result, alerts } = snapshot;
    const progress = (plan.progress ?? {}) as Record<string, unknown>;
    const operations = (plan.operations ?? {}) as Record<string, { available?: boolean; reason?: string }>;
    const tasks = records((plan.plan as Record<string, unknown>)?.tasks);
    const dependencies = records((plan.plan as Record<string, unknown>)?.dependencies);
    const approvals = records(activity.approvals);
    const pendingApprovals = approvals.filter((a) => text(a.status) === 'PENDING').length;
    const restricted = Object.entries(operations).filter(([, op]) => !op?.available);
    workspaceSecurityHost.replaceChildren(card('Seguridad de la sesion', el('div', null,
      kvGrid({
        usuario: ctx.session.principal?.subject,
        roles: ctx.session.principal?.roles,
        proyectos: ctx.session.principal?.projects,
        aprobaciones_pendientes: pendingApprovals,
        aprobaciones_resueltas: approvals.length - pendingApprovals,
        alertas_mision: alerts.length,
      }),
      el('p', { class: 'muted' }, `${ctx.session.principal?.permissions.length ?? 0} permisos efectivos aportados por M-31/M-34.`),
      jsonDetails(ctx.session.principal?.permissions, 'Ver permisos de la sesion'),
      el('h3', null, 'Alertas de la mision'),
      alerts.length
        ? el('ul', { class: 'status-list' }, ...alerts.slice(0, 8).map((alert) => el('li', null,
          badge(text(alert.severity)), el('span', null, text(alert.type)), el('span', { class: 'muted' }, text(alert.description)),
        )))
        : el('p', { class: 'muted' }, 'Sin alertas correlacionadas con esta mision.'),
      el('h3', null, 'Operaciones restringidas'),
      restricted.length
        ? el('ul', { class: 'status-list' }, ...restricted.map(([name, op]) => el('li', null,
          el('strong', null, name), badge('NO DISPONIBLE'), el('span', { class: 'muted' }, op?.reason ?? ''),
        )))
        : el('p', { class: 'muted' }, 'Sin restricciones declaradas para esta mision.'),
    ), { subtitle: 'La UI no reemplaza la autorizacion del servidor M-31.' }));
    const taskDetailHost = el('div', { class: 'detail-host' });

    const opButton = (label: string, op: { available?: boolean; reason?: string } | undefined, action: () => void, variant: 'primary' | 'danger' | 'secondary' = 'secondary'): HTMLButtonElement => {
      const node = button(label, action, { variant, disabled: !op?.available, title: op?.reason ?? '' });
      if (!op?.available) node.setAttribute('aria-describedby', `${label.replace(/\s+/g, '-').toLowerCase()}-reason`);
      return node;
    };

    const cancelMission = async (): Promise<void> => {
      if (!confirmAction(`Cancelar la mision ${selectedMissionId}? Las tareas pendientes no se ejecutaran.`)) return;
      const reason = window.prompt('Motivo de cancelacion:', 'Cancelacion desde Workspace');
      if (!reason) return;
      try {
        const outcome = await ctx.client.cancelMission(projectId, selectedMissionId!, reason);
        if (outcome.cancelled) toast('Mision cancelada', 'success');
        else toast(`No se pudo cancelar; estado ${text(outcome.mission_status)}`, 'error');
        await loadMissions();
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error');
      }
    };

    const tabButton = (id: TabId, label: string): HTMLButtonElement => el('button', {
      class: `tab ${activeTab === id ? 'tab--active' : ''}`,
      type: 'button',
      role: 'tab',
      id: `workspace-tab-${id}`,
      'aria-selected': activeTab === id ? 'true' : 'false',
      'aria-controls': `workspace-panel-${id}`,
      'data-workspace-tab': id,
      onclick: () => { activeTab = id; renderWorkbench(); },
    }, label);

    const tabPanel = el('div', { class: 'tab-panel', role: 'tabpanel', id: `workspace-panel-${activeTab}`, 'aria-labelledby': `workspace-tab-${activeTab}` });
    if (activeTab === 'plan') {
      const taskTable = new DataTable<Record<string, unknown>>([
        { key: 'task_id', label: 'Tarea', render: (r) => el('code', null, text(r.task_id)), sortValue: (r) => text(r.task_id) },
        { key: 'objective', label: 'Objetivo', render: (r) => text(r.objective) },
        { key: 'work_type', label: 'Tipo', render: (r) => text(r.work_type) },
        { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)), sortValue: (r) => text(r.status) },
        { key: 'assigned_agent', label: 'Agente', render: (r) => text(r.assigned_agent, 'sin asignar') },
        { key: 'depends_on', label: 'Dependencias', render: (r) => ((r.depends_on as unknown[]) ?? []).join(', ') || 'ninguna' },
        { key: 'attempts', label: 'Intentos', render: (r) => `${text(r.attempts, '0')}/${text(r.max_attempts, '0')}` },
      ], tasks, {
        caption: 'Tareas de la mision',
        searchable: true,
        emptyMessage: 'Sin tareas planificadas.',
        onRowClick: (task) => { void openTask(taskDetailHost, ctx, selectedMissionId!, text(task.task_id)); },
        rowKey: (r) => text(r.task_id),
      });
      tabPanel.appendChild(card('Plan', el('div', null,
        kvGrid({
          objective: plan.objective, status: plan.status, priority: plan.priority,
          budget: plan.budget, resource_units_used: plan.resource_units_used,
          assigned_agents: ((plan.assigned_agents as unknown[]) ?? []).map((a) => (a as Record<string, unknown>).agent_id ?? a),
          skills: ((plan.skills as unknown[]) ?? []).map((s) => (s as Record<string, unknown>).skill_id ?? s),
        }),
        el('h3', null, `Dependencias (${dependencies.length})`),
        dependencies.length
          ? jsonDetails(dependencies, 'Ver grafo de dependencias')
          : el('p', { class: 'muted' }, 'Sin dependencias explicitas.'),
        taskTable.element,
        taskDetailHost,
      )));
    } else if (activeTab === 'agents') {
      const assigned = records(plan.assigned_agents);
      tabPanel.appendChild(card('Agentes de la mision', assigned.length
        ? el('div', null, ...assigned.map((agent) => el('div', { class: 'agent-row' },
          el('strong', null, text(agent.agent_id ?? agent)),
          jsonDetails(agent, 'Ver asignacion'),
        )))
        : emptyState('Sin agentes asignados', 'M-26 no asigno agentes a esta mision.')));
    } else if (activeTab === 'activity') {
      const events = records(activity.events);
      const activityList = el('div');
      const renderActivity = (): void => {
        activityList.replaceChildren(
          card('Eventos M-29', events.length || liveEvents.length
            ? el('ul', { class: 'activity-list' }, ...[...liveEvents, ...events].map((event) => el('li', null,
              el('span', { class: 'muted' }, formatDate(event.timestamp)),
              badge(text(event.severity)),
              el('span', null, text(event.event_type)),
              el('span', { class: 'muted' }, text(event.status, '')),
            )))
            : emptyState('Sin eventos', 'M-29 no registro eventos para esta mision.'),
          { actions: el('div', { class: 'button-row' },
            streamStart,
            streamStop,
            streamStatus,
          ) }),
        );
      };
      const streamStatus = el('span', { class: 'muted', role: 'status', 'aria-live': 'polite' }, 'SSE detenido');
      const streamStart = button('Iniciar actividad en vivo', () => {
        streamStart.disabled = true;
        streamStop.disabled = false;
        streamStatus.textContent = 'SSE conectando...';
        stopStream = ctx.client.openEventStream(`/api/v1/projects/${encodeURIComponent(projectId)}/events/stream`, {
          onOpen: () => { streamStatus.textContent = 'SSE conectado'; renderActivity(); },
          onError: (error) => {
            streamStatus.textContent = `SSE error: ${error instanceof Error ? error.message : String(error)}`;
            streamStart.disabled = false;
            streamStop.disabled = true;
            renderActivity();
          },
          onEvent: (event) => {
            const record = event as Record<string, unknown>;
            const missionId = record.mission_id ?? (record.metadata as Record<string, unknown> | undefined)?.mission_id;
            if (missionId !== selectedMissionId) return;
            liveEvents = [record, ...liveEvents].slice(0, 200);
            streamStatus.textContent = `SSE activo - ${text(record.event_type)}`;
            renderActivity();
          },
        });
      }, { variant: 'primary' });
      const streamStop = button('Detener stream', () => {
        stopStream?.();
        stopStream = undefined;
        streamStart.disabled = false;
        streamStop.disabled = true;
        streamStatus.textContent = 'SSE detenido';
        renderActivity();
      }, { variant: 'ghost', disabled: true });
      renderActivity();
      tabPanel.appendChild(activityList);
      tabPanel.appendChild(el('div', { class: 'split-grid' },
        card('Historial de estados', records(activity.state_history).length
          ? jsonDetails(activity.state_history, 'Ver transiciones')
          : emptyState('Sin transiciones', 'La mision no cambio de estado.',)),
        card('Decisiones M-26', records(activity.decisions).length ? jsonDetails(activity.decisions, 'Ver decisiones') : emptyState('Sin decisiones', 'No hay decisiones persistidas.')),
        card('Aprobaciones', approvals.length ? jsonDetails(approvals, 'Ver aprobaciones') : emptyState('Sin aprobaciones', 'No hay solicitudes.')),
      ));
    } else if (activeTab === 'files') {
      const fileRows = records(files.files);
      const fileContentHost = el('div', { class: 'detail-host' });
      const fileTable = new DataTable<Record<string, unknown>>([
        { key: 'file_id', label: 'Archivo', render: (r) => el('code', null, text(r.file_id)) },
        { key: 'type', label: 'Tipo', render: (r) => text(r.type) },
        { key: 'path', label: 'Ruta', render: (r) => el('span', { class: 'path' }, text(r.path)) },
        { key: 'exists', label: 'Existe', render: (r) => badge(r.exists ? 'EXISTS' : 'MISSING') },
        { key: 'size_bytes', label: 'Bytes', render: (r) => text(r.size_bytes, '0') },
        {
          key: 'content', label: 'Contenido', render: (r) => button('Ver', async () => {
            try {
              const content = await ctx.client.missionFileContent(projectId, selectedMissionId!, text(r.file_id));
              fileContentHost.replaceChildren(filePanel(content));
            } catch (error) {
              fileContentHost.replaceChildren(errorState(error));
            }
          }, { variant: 'ghost', disabled: r.exists !== true }),
        },
      ], fileRows, { caption: 'Archivos de la mision', searchable: true, emptyMessage: 'Sin archivos de evidencia persistidos.' });
      tabPanel.appendChild(card('Archivos y evidencias', el('div', null,
        el('p', { class: 'muted' }, `${text(files.existing, '0')} existentes / ${text(files.missing, '0')} faltantes. Solo se sirven archivos listados y dentro de roots autorizados.`),
        fileTable.element,
        fileContentHost,
      )));
    } else if (activeTab === 'approvals') {
      const approvalTable = new DataTable<Record<string, unknown>>([
        { key: 'approval_id', label: 'Aprobacion', render: (r) => el('code', null, text(r.approval_id)) },
        { key: 'action', label: 'Accion', render: (r) => text(r.action) },
        { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
        { key: 'risk', label: 'Riesgo', render: (r) => text(r.risk) },
        { key: 'requested_by', label: 'Solicitante', render: (r) => text(r.requested_by) },
        {
          key: 'actions', label: 'Decision', render: (r) => text(r.status) !== 'PENDING' || !ctx.session.can('approval:resolve')
            ? el('span', { class: 'muted' }, text(r.status) === 'PENDING' ? 'sin permiso' : text(r.status))
            : el('div', { class: 'button-row' },
              button('Aprobar', () => { void resolveApproval(r, true); }, { variant: 'primary' }),
              button('Rechazar', () => { void resolveApproval(r, false); }, { variant: 'danger' }),
            ),
        },
      ], approvals, { caption: 'Aprobaciones de la mision', searchable: false, emptyMessage: 'Sin aprobaciones.' });
      const resolveApproval = async (approval: Record<string, unknown>, approved: boolean): Promise<void> => {
        if (!confirmAction(`${approved ? 'Aprobar' : 'Rechazar'} ${text(approval.action)}? La decision sera auditada.`)) return;
        const reason = window.prompt('Motivo de la decision:', approved ? 'Aprobado desde Workspace' : 'Rechazado desde Workspace');
        if (!reason) return;
        try {
          await ctx.client.resolveMissionApproval(projectId, selectedMissionId!, text(approval.approval_id), { approved, reason });
          toast(`Aprobacion ${approved ? 'APPROVED' : 'REJECTED'}`, 'success');
          await selectMission(selectedMissionId!);
        } catch (error) {
          toast(error instanceof Error ? error.message : String(error), 'error');
        }
      };
      tabPanel.appendChild(card('Aprobaciones humanas', el('div', null,
        el('p', { class: 'notice' }, 'Aprobar una accion no autoriza otras acciones ni publica resultados externamente.'),
        approvalTable.element,
      )));
    } else {
      tabPanel.appendChild(card('Resultados de la mision', el('div', null,
        kvGrid({ status: result.status, note: result.note, evidence: (result.evidence as unknown[])?.length ?? 0, decisions: (result.decisions as unknown[])?.length ?? 0 }),
        jsonDetails(result, 'Ver resultado completo'),
      )));
    }

    workbenchHost.replaceChildren(card(`Mision ${selectedMissionId}`, el('div', null,
      el('div', { class: 'mission-header' },
        el('div', null,
          el('h2', null, text(plan.objective)),
          el('p', { class: 'muted' }, `${text(plan.status)} · prioridad ${text(plan.priority)} · ${text(progress.completed, '0')}/${text(progress.total, '0')} tareas`),
          progressBar(Number(progress.percent ?? 0)),
        ),
        el('div', { class: 'button-row' },
          opButton('Pausar', operations.pause, () => {}, 'secondary'),
          opButton('Reanudar', operations.resume, () => {}, 'secondary'),
          opButton('Reintentar', operations.retry, () => {}, 'secondary'),
          ctx.session.can('mission:cancel') ? opButton('Cancelar mision', operations.cancel, () => { void cancelMission(); }, 'danger') : null,
          button('Abrir en Misiones', () => ctx.navigate('missions'), { variant: 'ghost' }),
        ),
      ),
      el('p', { class: 'muted', id: 'pausar-reason' }, operations.pause?.reason ?? ''),
      el('p', { class: 'muted', id: 'reanudar-reason' }, operations.resume?.reason ?? ''),
      el('p', { class: 'muted', id: 'reintentar-reason' }, operations.retry?.reason ?? ''),
      el('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Secciones de la mision' },
        tabButton('plan', 'Plan y tareas'),
        tabButton('agents', `Agentes (${((plan.assigned_agents as unknown[]) ?? []).length})`),
        tabButton('activity', 'Actividad'),
        tabButton('files', `Archivos (${text(files.total, '0')})`),
        tabButton('approvals', `Aprobaciones (${approvals.length})`),
        tabButton('results', 'Resultados'),
      ),
      tabPanel,
    ), { actions: badge(text(plan.status)) }));
  };

  const renderAgentPanel = (): void => {
    agentPanelHost.replaceChildren(card('Agentes del ecosistema', el('div', null,
      agents.length === 0
        ? emptyState('Sin agentes', 'No hay catalogo disponible.')
        : el('ul', { class: 'agent-list' }, ...agents.map((agent) => el('li', null,
          el('button', {
            class: 'agent-item',
            type: 'button',
            onclick: async () => {
              const detailHost = agentPanelHost.querySelector<HTMLElement>('.agent-detail');
              if (!detailHost) return;
              detailHost.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, 'Cargando agente...'));
              try {
                const detail = await ctx.client.agent(projectId, text(agent.agent_id));
                detailHost.replaceChildren(el('div', null,
                  kvGrid({
                    agent_id: detail.agent_id, description: detail.description, mode: detail.mode,
                    availability: detail.availability, skills: detail.skills, tools: detail.tools,
                  }),
                  jsonDetails(detail.permissions, 'Ver permisos'),
                  jsonDetails(detail.tasks, 'Ver tareas'),
                  jsonDetails(detail.history, 'Ver historial'),
                ));
              } catch (error) {
                detailHost.replaceChildren(errorState(error));
              }
            },
          },
          el('span', null, text(agent.agent_id)),
          badge(text((agent.availability as Record<string, unknown>)?.state)),
          el('span', { class: 'muted' }, `${((agent.work_types as unknown[]) ?? []).join(', ')}`),
          ),
        ))),
      el('div', { class: 'agent-detail' }),
      workspaceSecurityHost,
    ), { subtitle: 'Disponibilidad derivada de tareas activas; no se simula actividad.' }));
  };

  const createHost = el('div');
  if (ctx.session.can('mission:create')) {
    const objective = input({ placeholder: 'Objetivo de la mision' });
    const priority = select(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((p) => ({ value: p, label: p })), { value: 'MEDIUM' });
    const context = textarea({ placeholder: 'Contexto JSON opcional', rows: 2 });
    const create = button('Crear mision', async () => {
      if (objective.value.trim().length < 3) { toast('Objetivo demasiado corto', 'error'); return; }
      let parsed: Record<string, unknown> | undefined;
      if (context.value.trim()) {
        try { parsed = JSON.parse(context.value) as Record<string, unknown>; }
        catch { toast('Contexto JSON invalido', 'error'); return; }
      }
      create.disabled = true;
      try {
        const mission = await ctx.client.createMission(projectId, { objective: objective.value.trim(), priority: priority.value, ...(parsed ? { context: parsed } : {}) });
        objective.value = '';
        toast(`Mision creada: ${text(mission.mission_id)}`, 'success');
        selectedMissionId = text(mission.mission_id);
        await loadMissions();
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error');
      } finally { create.disabled = false; }
    }, { variant: 'primary' });
    createHost.appendChild(card('Nueva mision', el('div', { class: 'form-grid' },
      formField('Objetivo', objective),
      formField('Prioridad', priority),
      formField('Contexto (JSON)', context),
      el('div', { class: 'form-actions' }, create),
    ), { subtitle: 'Crear no ejecuta: la ejecucion permanece en M-26/M-30.' }));
  }

  root.appendChild(el('div', { class: 'workspace-toolbar' },
    el('div', { class: 'workspace-toolbar-info' },
      statCard('Proyecto', current.project.project_id, current.project.name),
      statCard('Misiones', String(missions.length), 'visibles'),
      statCard('Agentes', String(agents.length), 'catalogo'),
    ),
    button('Actualizar', () => { void loadMissions(); }, { variant: 'secondary' }),
  ));
  root.appendChild(createHost);
  root.appendChild(el('div', { class: 'workspace-grid' },
    card('Misiones', missionListHost),
    workbenchHost,
    agentPanelHost,
  ));

  try {
    agents = records(await ctx.client.agents(projectId));
    renderAgentPanel();
    await loadMissions();
  } catch (error) {
    root.appendChild(errorState(error, () => ctx.refresh()));
  }
  return root;
}

async function openTask(
  host: HTMLElement,
  ctx: ViewContext,
  missionId: string,
  taskId: string,
): Promise<void> {
  const projectId = ctx.session.activeProjectId!;
  host.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, `Cargando tarea ${taskId}...`));
  try {
    const data = await ctx.client.missionTask(projectId, missionId, taskId);
    const task = (data.task ?? {}) as Record<string, unknown>;
    const dependencies = (data.dependencies ?? {}) as Record<string, unknown>;
    const budget = (data.budget ?? {}) as Record<string, unknown>;
    const evidence = records(data.evidence);
    host.replaceChildren(card(`Tarea ${taskId}`, el('div', null,
      el('div', { class: 'detail-actions' }, button('Cerrar tarea', () => host.replaceChildren(), { variant: 'ghost' })),
      kvGrid({
        objective: task.objective, work_type: task.work_type, status: task.status,
        assigned_agent: task.assigned_agent, attempts: task.attempts, max_attempts: task.max_attempts,
      }),
      el('h3', null, 'Dependencias'),
      kvGrid(dependencies),
      el('h3', null, 'Presupuesto'),
      kvGrid(budget),
      el('h3', null, 'Evidencia'),
      evidence.length ? jsonDetails(evidence, 'Ver evidencia de la tarea') : el('p', { class: 'muted' }, 'Sin evidencia persistida.'),
      el('h3', null, 'Resultado'),
      jsonDetails(data.result, 'Ver resultado'),
      el('h3', null, 'Historial y errores'),
      jsonDetails({ history: data.history, errors: data.errors }, 'Ver historial/errores'),
      el('h3', null, 'Operaciones'),
      jsonDetails(data.operations, 'Ver operaciones disponibles'),
    ), { actions: badge(text(task.status)) }));
  } catch (error) {
    host.replaceChildren(errorState(error, () => { void openTask(host, ctx, missionId, taskId); }));
  }
}
