/** M-32 ampliacion - Agentes: catalogo, permisos, tareas, misiones e historial. */
import {
  badge, button, card, confirmAction, DataTable, emptyState, errorState, el, formatDate, jsonDetails,
  kvGrid, pageHeader, statCard, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

export async function renderAgents(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Agentes', 'Catalogo real de agentes OpenCode (M-26). Sin operaciones de escritura inventadas.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar agentes.'));
    return root;
  }
  const { id } = current;
  let agents: Array<Record<string, unknown>>;
  try { agents = records(await ctx.client.agents(id)); }
  catch (error) { root.appendChild(errorState(error, () => ctx.refresh())); return root; }
  if (agents.length === 0) {
    root.appendChild(emptyState('Sin agentes', 'No se encontro catalogo .opencode/agents.'));
    return root;
  }
  root.appendChild(el('section', { class: 'stat-grid', 'aria-label': 'Resumen de agentes' },
    statCard('Agentes', String(agents.length), 'catalogo M-26'),
    statCard('Disponibles', String(agents.filter((a) => (a.availability as Record<string, unknown>)?.state === 'AVAILABLE').length), 'sin tareas activas'),
    statCard('Ocupados', String(agents.filter((a) => (a.availability as Record<string, unknown>)?.state === 'BUSY').length), 'con tareas activas'),
    statCard('Escritura', 'NO DISPONIBLE', 'requiere M-34', 'warn'),
  ));

  const detailHost = el('div', { class: 'detail-host' });
  const table = new DataTable<Record<string, unknown>>([
    { key: 'agent_id', label: 'Agente', render: (r) => el('code', null, text(r.agent_id)), sortValue: (r) => text(r.agent_id) },
    { key: 'mode', label: 'Modo', render: (r) => text(r.mode) },
    { key: 'work_types', label: 'Especialidades', render: (r) => ((r.work_types as unknown[]) ?? []).join(', ') },
    { key: 'skills', label: 'Skills', render: (r) => String(((r.skills as unknown[]) ?? []).length) },
    { key: 'allowed_tools', label: 'Herramientas', render: (r) => String(((r.allowed_tools as unknown[]) ?? []).length) },
    { key: 'availability', label: 'Disponibilidad', render: (r) => badge(text((r.availability as Record<string, unknown>)?.state)), sortValue: (r) => text((r.availability as Record<string, unknown>)?.state) },
    { key: 'missions_count', label: 'Misiones', render: (r) => text(r.missions_count, '0') },
    { key: 'active_tasks', label: 'Tareas activas', render: (r) => text(r.active_tasks, '0') },
  ], agents, {
    caption: 'Agentes disponibles',
    searchable: true,
    emptyMessage: 'Sin agentes',
    onRowClick: (row) => { void openAgentDetail(detailHost, ctx, text(row.agent_id)); },
    rowKey: (r) => text(r.agent_id),
  });
  root.appendChild(card('Catalogo de agentes', table.element));
  root.appendChild(detailHost);
  return root;
}

async function openAgentDetail(host: HTMLElement, ctx: ViewContext, agentId: string): Promise<void> {
  const id = ctx.session.activeProjectId!;
  host.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, `Cargando agente ${agentId}...`));
  try {
    const [agent, allRuntime] = await Promise.all([
      ctx.client.agent(id, agentId),
      ctx.client.agentTasks(id).catch(() => [] as unknown[]),
    ]);
    const runtimeTasks = records(allRuntime).filter((t) => text(t.agent_id) === agentId);
    const permissions = records(agent.permissions);
    const permissionTable = new DataTable<Record<string, unknown>>([
      { key: 'action', label: 'Accion', render: (r) => text(r.action) },
      { key: 'resource', label: 'Recurso', render: (r) => el('code', null, text(r.resource)) },
      { key: 'effect', label: 'Efecto', render: (r) => badge(text(r.effect).toUpperCase()) },
    ], permissions, { caption: 'Permisos del agente', searchable: true, emptyMessage: 'Sin permisos declarados' });
    const missions = records(agent.missions);
    const missionTable = new DataTable<Record<string, unknown>>([
      { key: 'mission_id', label: 'Mision', render: (r) => el('code', null, text(r.mission_id)) },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
      { key: 'priority', label: 'Prioridad', render: (r) => text(r.priority) },
      { key: 'updated_at', label: 'Actualizada', render: (r) => formatDate(r.updated_at) },
    ], missions, { caption: 'Misiones del agente', searchable: false, emptyMessage: 'Sin misiones' });
    const tasks = records(agent.tasks);
    const taskTable = new DataTable<Record<string, unknown>>([
      { key: 'task_id', label: 'Tarea', render: (r) => el('code', null, text(r.task_id)) },
      { key: 'mission_id', label: 'Mision', render: (r) => text(r.mission_id) },
      { key: 'work_type', label: 'Tipo', render: (r) => text(r.work_type) },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
      { key: 'attempts', label: 'Intentos', render: (r) => `${text(r.attempts)}/${text(r.max_attempts)}` },
    ], tasks, { caption: 'Tareas del agente', searchable: true, emptyMessage: 'Sin tareas' });
    const history = records(agent.history);
    const historyTable = new DataTable<Record<string, unknown>>([
      { key: 'record_id', label: 'Registro', render: (r) => el('code', null, text(r.record_id)) },
      { key: 'created_at', label: 'Fecha', render: (r) => formatDate(r.created_at) },
      { key: 'type', label: 'Tipo', render: (r) => text(r.type) },
      { key: 'source', label: 'Fuente', render: (r) => text(r.source) },
    ], history, { caption: 'Historial del agente', searchable: false, emptyMessage: 'Sin historial' });
    const errors = records(agent.errors);
    const runtimeOutputHost = el('div', { class: 'detail-host' });
    const RUNTIME_TERMINAL = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);
    const runtimeTable = new DataTable<Record<string, unknown>>([
      { key: 'task_id', label: 'Tarea runtime', render: (r) => el('code', null, text(r.task_id)) },
      { key: 'state', label: 'Estado', render: (r) => badge(text(r.state)) },
      { key: 'title', label: 'Titulo', render: (r) => text(r.title, '-') },
      { key: 'parent_mission_id', label: 'Mision', render: (r) => text(r.parent_mission_id, '-') },
      { key: 'session_id', label: 'Sesion', render: (r) => text(r.session_id, '-') },
      { key: 'duration_ms', label: 'Duracion', render: (r) => r.duration_ms ? `${Math.round(Number(r.duration_ms) / 1000)}s` : '-' },
      {
        key: 'actions', label: 'Acciones', render: (r) => el('div', { class: 'button-row' },
          button('Ver salida', () => {
            runtimeOutputHost.replaceChildren(card(`Salida · ${text(r.task_id)}`, el('div', null,
              kvGrid({ agent: r.agent_id, state: r.state, session: r.session_id, mission: r.parent_mission_id, error: r.error }),
              el('h3', null, 'Salida'), el('pre', { class: 'code-block' }, text(r.output_text, '(sin salida)')),
              el('h3', null, 'Eventos'), jsonDetails(r.events, 'Ver eventos'),
            )));
          }, { variant: 'ghost' }),
          ctx.session.can('agent:execute') && !RUNTIME_TERMINAL.has(text(r.state))
            ? button('Cancelar', async () => {
              if (!confirmAction(`Cancelar la tarea ${text(r.task_id)} de ${agentId}?`)) return;
              try { await ctx.client.cancelAgentTask(id, text(r.task_id)); toast('Cancelacion solicitada', 'success'); void openAgentDetail(host, ctx, agentId); }
              catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
            }, { variant: 'danger' })
            : null,
        ),
      },
    ], runtimeTasks, { caption: 'Tareas en runtime OpenCode', searchable: true, emptyMessage: 'Este agente no tiene tareas en el runtime real.' });
    const operations = (agent.operations ?? {}) as Record<string, { available?: boolean; reason?: string }>;

    host.replaceChildren(card(`Agente ${agentId}`, el('div', null,
      el('div', { class: 'detail-actions' }, el('button', { class: 'btn btn--ghost', onclick: () => host.replaceChildren() }, 'Cerrar detalle')),
      el('div', { class: 'split-grid' },
        card('Identidad', el('div', null,
          kvGrid({
            description: agent.description, mode: agent.mode, source: agent.source,
            can_delegate: agent.can_delegate,
            availability: agent.availability,
          }),
          el('p', null, 'Skills: ', ((agent.skills as unknown[]) ?? []).join(', ') || 'ninguna'),
          el('p', { class: 'muted' }, text(agent.skills_source)),
        ), { actions: badge(text((agent.availability as Record<string, unknown>)?.state)) }),
        card('Herramientas', ((agent.tools as unknown[]) ?? []).length
          ? el('ul', { class: 'status-list' }, ...(agent.tools as unknown[]).map((tool) => el('li', null, el('code', null, String(tool)))))
          : emptyState('Sin herramientas shell', 'El agente no declara herramientas shell permitidas.')),
        card('Operaciones', el('ul', { class: 'status-list' }, ...Object.entries(operations).map(([name, op]) => el('li', null,
          el('strong', null, name), badge(op.available ? 'DISPONIBLE' : 'NO DISPONIBLE'), el('span', { class: 'muted' }, op.reason ?? ''),
        )))),
      ),
      card('Permisos', permissionTable.element),
      card('Misiones', missionTable.element),
      card('Tareas', taskTable.element),
      card('Tareas en runtime', el('div', null, runtimeTable.element, runtimeOutputHost), { subtitle: 'Sesiones, salidas y errores del runtime OpenCode real (AgentRuntime).' }),
      card('Historial', historyTable.element),
      card('Resultados', jsonDetails(agent.results, 'Ver resultados')),
      card('Errores', errors.length ? jsonDetails(errors, 'Ver errores') : emptyState('Sin errores registrados', 'No hay fallos del agente en el historial consultado.')),
    )));
  } catch (error) {
    host.replaceChildren(errorState(error, () => { void openAgentDetail(host, ctx, agentId); }));
  }
}
