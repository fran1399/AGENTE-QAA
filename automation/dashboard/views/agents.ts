/** M-32 ampliacion + M-55 + M-56 - Directorio de agentes y detalle por pestañas. */
import {
  badge, busy, button, card, confirmAction, DataTable, emptyState, errorState, el, formatDate, friendlyErrorMessage,
  input, jsonDetails, kvGrid, pageHeader, select, statCard, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { friendlyStatus, records, summarize, text } from '../view-utils.js';
import { agentDisplayName, agentSpecialty } from './view-shared.js';

function asList(value: unknown): string[] {
  return Array.isArray(value) ? value.map((v) => String(v)) : [];
}

type Agent = Record<string, unknown>;

function delegationSummary(agents: Agent[]): { edges: number; primary: Agent[]; subagents: Agent[]; orphans: string[] } {
  const primary = agents.filter((a) => text(a.mode) === 'primary');
  const subagents = agents.filter((a) => text(a.mode) !== 'primary');
  const edges = agents.reduce((sum, a) => sum + asList(a.delegates_to).length, 0);
  const coordinated = new Set(agents.flatMap((a) => asList(a.delegates_to)));
  const orphans = subagents.map((a) => text(a.agent_id)).filter((id) => !coordinated.has(id));
  return { edges, primary, subagents, orphans };
}

function hierarchyCard(agents: Agent[], openAgent: (agentId: string) => void): HTMLElement {
  const { primary, subagents, orphans } = delegationSummary(agents);
  const byId = new Map(agents.map((a) => [text(a.agent_id), a]));
  const blocks = primary.map((coordinator) => {
    const id = text(coordinator.agent_id);
    const delegated = asList(coordinator.delegates_to);
    return el('div', { class: 'hierarchy-block' },
      el('div', { class: 'hierarchy-root' },
        el('span', { class: 'badge' }, 'COORDINADOR'),
        el('code', null, id),
        el('span', { class: 'muted' }, `${delegated.length} especialistas disponibles`),
      ),
      delegated.length
        ? el('ul', { class: 'hierarchy-children', 'aria-label': `Especialistas a los que delega ${id}` },
          ...delegated.map((child) => el('li', null,
            el('button', { class: 'link-button', type: 'button', onclick: () => openAgent(child) },
              `${agentDisplayName(child)} `,
              el('code', { class: 'inline-code' }, child),
            ),
            el('span', { class: 'muted' }, asList(byId.get(child)?.work_types).join(', ')),
          )))
        : el('p', { class: 'muted' }, 'Sin delegados directos.'),
    );
  });
  return card('Cómo se organizan', el('details', { class: 'hierarchy-details' },
    el('summary', null, `Ver jerarquía de delegación (${primary.length} coordinador(es) y ${subagents.length} especialista(s))`),
    el('p', { class: 'muted' }, 'Un coordinador reparte el trabajo entre especialistas. La coordinación automática de flujos complejos la realiza el orquestador del sistema; esta vista muestra las relaciones reales declaradas.'),
    ...blocks,
    orphans.length
      ? el('div', { class: 'hierarchy-block' },
        el('h4', null, 'Especialistas sin coordinador directo'),
        el('p', null, ...orphans.map((o) => el('code', { class: 'inline-code' }, `${o} `))),
        el('p', { class: 'muted' }, 'Se pueden invocar directamente o mediante el orquestador.'))
      : el('p', null, 'Todos los especialistas tienen al menos un coordinador directo.'),
  ), { subtitle: `${primary.length} coordinador(es) · relaciones de delegación reales` });
}

function agentCard(agent: Agent, openAgent: (agentId: string) => void, ctx: ViewContext): HTMLElement {
  const id = text(agent.agent_id);
  const availability = text((agent.availability as Record<string, unknown>)?.state);
  const specialties = asList(agent.work_types);
  const friendlyName = agentDisplayName(id);
  const specialty = agentSpecialty(id, specialties);
  const requestTask = (): void => {
    ctx.session.setAssistantAgent(id);
    ctx.navigate('assistant');
  };
  const missionCount = Number(agent.missions_count ?? 0);
  const activeTaskCount = Number(agent.active_tasks ?? 0);
  const activeMissions = (agent.availability as Record<string, unknown>)?.active_missions;
  const activeMissionCount = Array.isArray(activeMissions) ? activeMissions.length : 0;
  const activeCount = activeTaskCount + activeMissionCount;
  const activityBits: string[] = [];
  if (missionCount > 0) activityBits.push(`${missionCount} trabajo(s) coordinado(s)`);
  if (activeCount > 0) activityBits.push(`${activeCount} en curso`);
  return el('article', { class: 'agent-card', 'data-agent-id': id },
    el('div', { class: 'agent-card-head' },
      el('div', null,
        el('h3', null, friendlyName),
        el('p', { class: 'agent-card-role' }, `${text(agent.mode) === 'primary' ? 'Coordinador' : 'Especialista'} · `, el('code', { class: 'inline-code' }, id)),
      ),
      badge(availability || 'UNKNOWN', friendlyStatus(availability)),
    ),
    el('p', { class: 'agent-card-desc' }, specialty),
    el('p', { class: 'agent-card-meta' },
      activityBits.length ? activityBits.join(' · ') : 'Sin trabajos registrados todavía'),
    el('div', { class: 'chip-row' },
      ...specialties.slice(0, 3).map((item) => el('span', { class: 'chip' }, item)),
      asList(agent.skills).length ? el('span', { class: 'chip chip--muted' }, `${asList(agent.skills).length} skills`) : null,
    ),
    el('div', { class: 'agent-card-actions' },
      button('Ver detalle', () => openAgent(id), { variant: 'secondary' }),
      ctx.session.can('agent:execute') ? button('Pedir tarea', requestTask, { variant: 'ghost' }) : null,
    ),
  );
}

export async function renderAgents(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view view--agents' });
  root.appendChild(pageHeader('Agentes', 'Conocé qué agentes hay, qué hace cada uno y cómo se coordinan. Los datos vienen del servidor real.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Seleccioná un proyecto para consultar agentes.'));
    return root;
  }
  const { id } = current;
  let agents: Agent[];
  try { agents = records(await ctx.client.agents(id)); }
  catch (error) { root.appendChild(errorState(error, () => ctx.refresh())); return root; }

  const detailHost = el('div', { class: 'detail-host' });
  const openAgent = (agentId: string): void => { void openAgentDetail(detailHost, ctx, agentId); };

  const { primary, subagents, edges, orphans } = delegationSummary(agents);
  const skills = new Set(agents.flatMap((a) => asList(a.skills)));
  root.appendChild(el('section', { class: 'stat-grid', 'aria-label': 'Resumen de agentes' },
    statCard('Agentes', String(agents.length), `${primary.length} coordinador(es) + ${subagents.length} especialistas`),
    statCard('Delegaciones', String(edges), 'relaciones directas declaradas'),
    statCard('Skills en uso', String(skills.size), 'declaradas por los agentes'),
    statCard('Sin coordinador', String(orphans.length), orphans.length ? 'invocación directa u orquestador' : 'todos coordinados', orphans.length ? 'warn' : 'pass'),
  ));

  root.appendChild(hierarchyCard(agents, openAgent));

  // Directorio con filtros reales sobre los datos del servidor.
  const search = input({ type: 'search', placeholder: 'Buscar por nombre o descripción...', 'aria-label': 'Buscar agentes' });
  const allSpecialties = [...new Set(agents.flatMap((a) => asList(a.work_types)))].sort();
  const specialtyFilter = select([{ value: '', label: 'Todas las especialidades' }, ...allSpecialties.map((s) => ({ value: s, label: s }))], { 'aria-label': 'Filtrar por especialidad' });
  const modeFilter = select([{ value: '', label: 'Todos los roles' }, { value: 'primary', label: 'Coordinadores' }, { value: 'subagent', label: 'Especialistas' }], { 'aria-label': 'Filtrar por rol' });
  const stateFilter = select([{ value: '', label: 'Todos los estados' }, { value: 'AVAILABLE', label: 'Disponibles' }, { value: 'BUSY', label: 'Ocupados' }], { 'aria-label': 'Filtrar por estado' });
  const grid = el('div', { class: 'agent-grid' });
  const count = el('p', { class: 'muted', 'aria-live': 'polite' });
  const applyFilters = (): void => {
    const term = search.value.trim().toLowerCase();
    const filtered = agents.filter((a) => {
      const matchesTerm = !term
        || text(a.agent_id).toLowerCase().includes(term)
        || text(a.description).toLowerCase().includes(term)
        || agentDisplayName(a.agent_id).toLowerCase().includes(term)
        || agentSpecialty(a.agent_id, a.work_types).toLowerCase().includes(term);
      const matchesSpecialty = !specialtyFilter.value || asList(a.work_types).includes(specialtyFilter.value);
      const matchesMode = !modeFilter.value || text(a.mode) === modeFilter.value;
      const matchesState = !stateFilter.value || text((a.availability as Record<string, unknown>)?.state) === stateFilter.value;
      return matchesTerm && matchesSpecialty && matchesMode && matchesState;
    });
    grid.replaceChildren(...(filtered.length
      ? filtered.map((a) => agentCard(a, openAgent, ctx))
      : [emptyState('Sin coincidencias', 'Probá con otro término o quitá los filtros.')]));
    count.textContent = `${filtered.length} de ${agents.length} agentes`;
  };
  for (const control of [search, specialtyFilter, modeFilter, stateFilter]) {
    control.addEventListener('input', applyFilters);
    control.addEventListener('change', applyFilters);
  }
  root.appendChild(card('Directorio de agentes', el('div', null,
    el('div', { class: 'filter-row' }, search, specialtyFilter, modeFilter, stateFilter),
    count,
    grid,
  ), { subtitle: 'Tarjetas con nombre, especialidad, disponibilidad y acciones. El detalle técnico está en Ver detalle.' }));
  applyFilters();

  root.appendChild(card('Herramientas relacionadas', el('div', { class: 'button-row' },
    button('Skills y MCP', () => ctx.navigate('skills'), { variant: 'secondary' }),
    button('Evaluación de agentes', () => ctx.navigate('agent-evaluation'), { variant: 'secondary' }),
    button('Ejecuciones', () => ctx.navigate('executions'), { variant: 'ghost' }),
  ), { subtitle: 'Cada acceso abre una sección real con su propia API.' }));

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
    const operations = (agent.operations ?? {}) as Record<string, { available?: boolean; reason?: string }>;
    const tabs: Array<{ id: string; label: string }> = [
      { id: 'resumen', label: 'Resumen' },
      { id: 'capacidades', label: 'Capacidades' },
      { id: 'herramientas', label: 'Herramientas y skills' },
      { id: 'delegaciones', label: 'Delegaciones' },
      { id: 'actividad', label: 'Actividad' },
      { id: 'avanzada', label: 'Configuración avanzada' },
    ];
    let active = 'resumen';
    const panel = el('div', { role: 'tabpanel', id: 'agent-tabpanel', 'aria-labelledby': 'agent-tab-resumen', class: 'tab-panel' });
    const tabButtons = tabs.map((tab, index) => {
      const control = el('button', {
        class: 'tab', type: 'button', role: 'tab', id: `agent-tab-${tab.id}`,
        'aria-selected': tab.id === active ? 'true' : 'false',
        tabindex: tab.id === active ? '0' : '-1',
        onclick: () => { active = tab.id; renderTab(); },
      }, tab.label);
      control.addEventListener('keydown', (event) => {
        const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
        if (!keys.includes(event.key)) return;
        event.preventDefault();
        let next = index;
        if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
        if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
        if (event.key === 'Home') next = 0;
        if (event.key === 'End') next = tabs.length - 1;
        active = tabs[next].id;
        renderTab();
        tabButtons[next].focus();
      });
      return control;
    });

    const renderTab = (): void => {
      for (const btn of tabButtons) {
        const selected = btn.id === `agent-tab-${active}`;
        btn.classList.toggle('tab--active', selected);
        btn.setAttribute('aria-selected', String(selected));
        btn.setAttribute('tabindex', selected ? '0' : '-1');
      }
      panel.setAttribute('aria-labelledby', `agent-tab-${active}`);
      panel.replaceChildren(buildTab(active, ctx, agentId, agent, runtimeTasks, operations, host));
    };

    host.replaceChildren(card(`Agente ${agentId}`, el('div', null,
      el('div', { class: 'detail-actions' },
        badge(text((agent.availability as Record<string, unknown>)?.state), friendlyStatus((agent.availability as Record<string, unknown>)?.state)),
        el('span', { class: 'muted' }, text(agent.mode) === 'primary' ? 'Coordinador' : 'Especialista'),
        ctx.session.can('agent:execute')
          ? button('Pedir tarea', () => {
            ctx.session.setAssistantAgent(agentId);
            ctx.navigate('assistant');
          }, { variant: 'primary' })
          : null,
        button('Cerrar', () => host.replaceChildren(), { variant: 'ghost' }),
      ),
      el('div', { class: 'tabs', role: 'tablist', 'aria-label': `Secciones del agente ${agentId}` }, ...tabButtons),
      panel,
    ), {
      subtitle: `${agentDisplayName(agentId)} · ${agentSpecialty(agentId, agent.work_types)}`,
      className: 'agent-detail-card',
    }));
    renderTab();
    host.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    host.replaceChildren(errorState(error, () => { void openAgentDetail(host, ctx, agentId); }));
  }
}

function buildTab(
  tab: string,
  ctx: ViewContext,
  agentId: string,
  agent: Record<string, unknown>,
  runtimeTasks: Array<Record<string, unknown>>,
  operations: Record<string, { available?: boolean; reason?: string }>,
  host: HTMLElement,
): HTMLElement {
  if (tab === 'resumen') {
    const availability = (agent.availability ?? {}) as Record<string, unknown>;
    const registered = records(agent.missions).length + records(agent.tasks).length + runtimeTasks.length;
    return el('div', { class: 'split-grid' },
      card('Qué hace', el('div', null,
        el('p', null, agentSpecialty(agentId, agent.work_types)),
        el('details', { class: 'advanced-config' },
          el('summary', null, 'Descripción original del catálogo'),
          el('p', { class: 'muted' }, text(agent.description, 'Sin descripción adicional.')),
        ),
        el('dl', { class: 'kv-grid' },
          el('dt', null, 'Rol'), el('dd', null, text(agent.mode) === 'primary' ? 'Coordinador' : 'Especialista'),
          el('dt', null, 'Estado'), el('dd', null, friendlyStatus(availability.state)),
          el('dt', null, 'Especialidades'), el('dd', null, asList(agent.work_types).join(', ') || '-'),
          el('dt', null, 'Trabajos registrados'), el('dd', null, String(registered)),
          el('dt', null, 'Resultados producidos'), el('dd', null, String(records(agent.results).length)),
          el('dt', null, 'Modelo'), el('dd', null, text(agent.model, '-')),
          el('dt', null, 'Disponibilidad'), el('dd', null, text(availability.reason, 'Sin detalle adicional.')),
        ),
      )),
      card('Qué podés hacer', el('div', { class: 'button-row' },
        ctx.session.can('agent:execute')
          ? button('Pedir una tarea', () => {
            ctx.session.setAssistantAgent(agentId);
            ctx.navigate('assistant');
          }, { variant: 'primary' })
          : null,
        button('Ver actividad', () => { (document.getElementById('agent-tab-actividad') as HTMLButtonElement | null)?.click(); }, { variant: 'secondary' }),
        button('Ver delegaciones', () => { (document.getElementById('agent-tab-delegaciones') as HTMLButtonElement | null)?.click(); }, { variant: 'secondary' }),
      ), { subtitle: 'Acciones disponibles según tus permisos.' }),
    );
  }
  if (tab === 'capacidades') {
    return card('Capacidades', el('div', null,
      el('p', null, 'Tipos de trabajo que el sistema puede asignarle:'),
      el('ul', { class: 'status-list' }, ...asList(agent.work_types).map((w) => el('li', null, el('strong', null, w)))),
      el('p', { class: 'muted' }, 'Las especialidades se derivan del rol declarado del agente en el catálogo.'),
    ));
  }
  if (tab === 'herramientas') {
    const tools = asList(agent.tools);
    const skills = asList(agent.skills);
    return el('div', { class: 'split-grid' },
      card('Herramientas', tools.length
        ? el('ul', { class: 'status-list' }, ...tools.map((tool) => el('li', null, el('code', null, tool))))
        : emptyState('Sin herramientas shell', 'El agente no declara herramientas shell permitidas.')),
      card('Skills', el('div', null,
        skills.length ? el('ul', { class: 'status-list' }, ...skills.map((s) => el('li', null, el('code', null, s)))) : el('p', null, 'Sin skills declaradas.'),
        el('p', { class: 'muted' }, text(agent.skills_source)),
        button('Abrir catálogo de skills', () => ctx.navigate('skills'), { variant: 'ghost' }),
      )),
    );
  }
  if (tab === 'delegaciones') {
    return card('Delegaciones', el('div', null,
      el('h4', null, 'Puede delegar en'),
      asList(agent.delegates_to).length
        ? el('div', { class: 'chip-row' }, ...asList(agent.delegates_to).map((child) => el('button', { class: 'chip chip--action', type: 'button', onclick: () => { void openAgentDetail(host, ctx, child); } }, child)))
        : el('p', { class: 'muted' }, 'Este agente no delega trabajo.'),
      el('h4', null, 'Recibe delegaciones de'),
      asList(agent.delegated_by).length
        ? el('div', { class: 'chip-row' }, ...asList(agent.delegated_by).map((parent) => el('button', { class: 'chip chip--action', type: 'button', onclick: () => { void openAgentDetail(host, ctx, parent); } }, parent)))
        : el('p', { class: 'muted' }, 'No depende de otro agente.'),
      el('p', { class: 'muted' }, 'Relaciones leídas de los permisos reales del catálogo; no se crean relaciones desde la interfaz.'),
    ));
  }
  if (tab === 'actividad') {
    const missions = records(agent.missions);
    const missionsTable = new DataTable<Record<string, unknown>>([
      { key: 'mission_id', label: 'Misión', render: (r) => el('code', null, text(r.mission_id)) },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status), friendlyStatus(r.status)) },
      { key: 'priority', label: 'Prioridad', render: (r) => text(r.priority) },
      { key: 'updated_at', label: 'Actualizada', render: (r) => formatDate(r.updated_at) },
    ], missions, { caption: 'Misiones del agente', searchable: false, emptyMessage: 'Sin misiones' });
    const tasks = records(agent.tasks);
    const tasksTable = new DataTable<Record<string, unknown>>([
      { key: 'task_id', label: 'Tarea', render: (r) => el('code', null, text(r.task_id)) },
      { key: 'mission_id', label: 'Misión', render: (r) => text(r.mission_id) },
      { key: 'work_type', label: 'Tipo', render: (r) => text(r.work_type) },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status), friendlyStatus(r.status)) },
    ], tasks, { caption: 'Tareas del agente', searchable: true, emptyMessage: 'Sin tareas' });
    const RUNTIME_TERMINAL = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);
    const outputHost = el('div', { class: 'detail-host' });
    const runtimeTable = new DataTable<Record<string, unknown>>([
      { key: 'task_id', label: 'Tarea en ejecución', render: (r) => el('code', null, text(r.task_id)) },
      { key: 'state', label: 'Estado', render: (r) => badge(text(r.state), friendlyStatus(r.state)) },
      { key: 'title', label: 'Título', render: (r) => summarize(r.title, 60) },
      { key: 'duration_ms', label: 'Duración', render: (r) => r.duration_ms ? `${Math.round(Number(r.duration_ms) / 1000)}s` : '-' },
      {
        key: 'actions', label: 'Acciones', render: (r) => el('div', { class: 'button-row' },
          button('Ver salida', () => {
            outputHost.replaceChildren(card(`Salida · ${text(r.task_id)}`, el('div', null,
              kvGrid({ agente: r.agent_id, estado: r.state, sesión: r.session_id, error: r.error }),
              el('pre', { class: 'code-block' }, text(r.output_text, '(sin salida)')),
              jsonDetails(r.events, 'Ver eventos'),
            )));
          }, { variant: 'ghost' }),
          ctx.session.can('agent:execute') && !RUNTIME_TERMINAL.has(text(r.state))
            ? button('Cancelar', (event) => {
              if (!confirmAction(`¿Cancelar la tarea ${text(r.task_id)} de ${agentId}?`)) return;
              const control = event.currentTarget as HTMLButtonElement;
              void busy(control, async () => {
                try {
                  await ctx.client.cancelAgentTask(ctx.session.activeProjectId!, text(r.task_id));
                  toast('Cancelacion solicitada', 'success');
                  void openAgentDetail(host, ctx, agentId);
                } catch (error) {
                  toast(friendlyErrorMessage(error), 'error');
                }
              }, 'Cancelando...');
            }, { variant: 'danger' })
            : null,
        ),
      },
    ], runtimeTasks, { caption: 'Tareas en runtime OpenCode', searchable: true, emptyMessage: 'Este agente no tiene tareas en ejecución.' });
    const history = records(agent.history);
    const historyTable = new DataTable<Record<string, unknown>>([
      { key: 'created_at', label: 'Fecha', render: (r) => formatDate(r.created_at) },
      { key: 'type', label: 'Tipo', render: (r) => text(r.type) },
      { key: 'source', label: 'Origen', render: (r) => text(r.source) },
    ], history, { caption: 'Historial', searchable: false, emptyMessage: 'Sin historial' });
    const agentResults = records(agent.results);
    const agentErrors = records(agent.errors);
    const resultsBlock = card('Resultados producidos', el('div', null,
      el('p', { class: 'muted' }, 'Salidas y resultados registrados por el servidor para este agente.'),
      agentResults.length
        ? el('ul', { class: 'status-list' }, ...agentResults.map((result, index) => el('li', null,
          el('span', null, summarize(result.summary ?? result.title ?? result.task_id ?? result.result_id ?? `Resultado ${index + 1}`, 110)),
          result.status || result.state
            ? badge(text(result.status ?? result.state), friendlyStatus(result.status ?? result.state))
            : null,
          jsonDetails(result, 'Ver detalle'),
        )))
        : emptyState('Sin resultados registrados', 'Cuando el agente produzca resultados, vas a verlos acá.'),
      agentErrors.length
        ? el('div', { class: 'agent-errors' },
          el('h4', null, `Errores registrados (${agentErrors.length})`),
          el('ul', { class: 'status-list' }, ...agentErrors.map((error) => el('li', null,
            el('span', null, summarize(error.message ?? error.error ?? error, 140)),
          ))),
        )
        : null,
    ), { className: 'agent-results-card', subtitle: 'Trabajos, resultados y errores reales del agente.' });
    return el('div', { class: 'agent-activity' },
      missionsTable.element, tasksTable.element, runtimeTable.element, resultsBlock, outputHost, historyTable.element);
  }
  const permissions = records(agent.permissions);
  const permissionTable = new DataTable<Record<string, unknown>>([
    { key: 'action', label: 'Acción', render: (r) => text(r.action) },
    { key: 'resource', label: 'Recurso', render: (r) => el('code', null, text(r.resource)) },
    { key: 'effect', label: 'Efecto', render: (r) => badge(text(r.effect).toUpperCase()) },
  ], permissions, { caption: 'Permisos del agente', searchable: true, emptyMessage: 'Sin permisos declarados' });
  return el('div', { class: 'split-grid' },
    card('Permisos', permissionTable.element),
    card('Operaciones de administración', el('ul', { class: 'status-list' }, ...Object.entries(operations).map(([name, op]) => el('li', null,
      el('strong', null, name), badge(op.available ? 'DISPONIBLE' : 'NO DISPONIBLE'), el('span', { class: 'muted' }, op.reason ?? ''),
    ))), { subtitle: 'Solo se muestran operaciones soportadas por el servidor.' }),
    card('Ubicación y detalles', el('div', null,
      kvGrid({ archivo: agent.source, modelo: agent.model, puede_delegar: agent.can_delegate }),
      jsonDetails(agent.results, 'Ver resultados'),
      records(agent.errors).length ? jsonDetails(agent.errors, 'Ver errores') : el('p', { class: 'muted' }, 'Sin errores registrados.'),
    )),
  );
}
