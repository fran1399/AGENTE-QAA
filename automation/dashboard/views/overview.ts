/** M-32.1 - Inicio / resumen general. Consume exclusivamente M-31. */
import {
  badge, card, DataTable, emptyState, errorState, el, formatDate, pageHeader, statCard,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { arr, num, records, text } from '../view-utils.js';

function settled<T>(result: PromiseSettledResult<T>): T | undefined {
  return result.status === 'fulfilled' ? result.value : undefined;
}

export async function renderOverview(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Resumen general', 'Estado operativo consolidado desde la API M-31.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona o crea un proyecto autorizado para ver el resumen.'));
    return root;
  }
  const { id } = current;
  const results = await Promise.allSettled([
    ctx.client.projectStatus(id),
    ctx.client.missions(id, { limit: 6 }),
    ctx.client.executions(id, { limit: 6 }),
    ctx.client.automations(id, { limit: 6 }),
    ctx.client.metrics(id),
    ctx.client.alerts(id),
    ctx.client.integrations(id),
    ctx.client.pipelines(id, { limit: 6 }),
  ] as const);
  const [statusRes, missionsRes, executionsRes, automationsRes, metricsRes, alertsRes, integrationsRes, pipelinesRes] = results;
  const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failures.length > 0) {
    root.appendChild(errorState(
      new Error(failures.map((f) => (f.reason instanceof Error ? f.reason.message : String(f.reason))).join(' · ')),
    ));
  }

  const status = (settled(statusRes) ?? {}) as Record<string, any>;
  const missions = records(settled(missionsRes));
  const executions = records(settled(executionsRes));
  const automations = records(settled(automationsRes));
  const metrics = (settled(metricsRes) ?? {}) as Record<string, any>;
  const alerts = (settled(alertsRes) ?? {}) as Record<string, any>;
  const integrations = records(settled(integrationsRes));
  const pipelines = records(settled(pipelinesRes));
  const observability = (metrics.metrics?.observability ?? {}) as Record<string, unknown>;
  const successRate = num(observability.success_rate);
  const alertList = records(alerts.alerts);

  root.appendChild(el('section', { class: 'stat-grid', 'aria-label': 'Indicadores del proyecto' },
    statCard('Proyecto', current.project.project_id, current.project.name),
    statCard('Misiones', text(status.missions?.total, '0'), `${text(status.missions?.active, '0')} activas`, 'neutral'),
    statCard('Ejecuciones', text(status.executions?.total, '0'), 'persistidas en M-30', 'neutral'),
    statCard('Automatizaciones', text(status.automations, '0'), 'M-20/M-28', 'neutral'),
    statCard('Pipelines', String(pipelines.length), 'ultimas M-30', 'neutral'),
    statCard('Alertas', String(alertList.length), alertList.length > 0 ? 'requieren revision' : 'sin alertas', alertList.length > 0 ? 'warn' : 'pass'),
    statCard('Tasa de exito', successRate === undefined ? 'INSUFFICIENT' : `${Math.round(successRate * 100)}%`, 'M-29', successRate === undefined ? 'neutral' : successRate >= 0.8 ? 'pass' : 'warn'),
    statCard('Integraciones', String(integrations.length), `${integrations.filter((i) => text(i.state) === 'NOT_CONFIGURED').length} no configuradas`, 'neutral'),
  ));

  const missionsTable = new DataTable<Record<string, unknown>>([
    { key: 'mission_id', label: 'Mision', render: (r) => el('code', null, text(r.mission_id)), sortValue: (r) => text(r.mission_id) },
    { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)), sortValue: (r) => text(r.status) },
    { key: 'priority', label: 'Prioridad', render: (r) => text(r.priority) },
    { key: 'progress', label: 'Progreso', render: (r) => `${(r.progress as any)?.completed ?? 0}/${(r.progress as any)?.total ?? 0}` },
    { key: 'updated_at', label: 'Actualizada', render: (r) => formatDate(r.updated_at), sortValue: (r) => text(r.updated_at) },
  ], missions, {
    caption: 'Misiones recientes',
    searchable: false,
    emptyMessage: 'Sin misiones persistidas para este proyecto.',
    onRowClick: () => ctx.navigate('missions'),
  });
  root.appendChild(card('Misiones recientes', missionsTable.element, {
    actions: el('button', { class: 'btn btn--ghost', onclick: () => ctx.navigate('missions') }, 'Ver todas'),
  }));

  const executionsTable = new DataTable<Record<string, unknown>>([
    { key: 'execution_id', label: 'Ejecucion', render: (r) => el('code', null, text(r.execution_id)), sortValue: (r) => text(r.execution_id) },
    { key: 'status', label: 'Estado', render: (r) => badge(text(r.result_status ?? r.status)), sortValue: (r) => text(r.result_status ?? r.status) },
    { key: 'suite_id', label: 'Suite', render: (r) => text(r.suite_id) },
    { key: 'policy_id', label: 'Politica', render: (r) => text(r.policy_id) },
    { key: 'started_at', label: 'Inicio', render: (r) => formatDate(r.started_at), sortValue: (r) => text(r.started_at) },
  ], executions, {
    caption: 'Ejecuciones recientes',
    searchable: false,
    emptyMessage: 'Sin ejecuciones. Inicia una desde la seccion Ejecuciones.',
    onRowClick: () => ctx.navigate('executions'),
  });
  root.appendChild(card('Ejecuciones recientes', executionsTable.element, {
    actions: el('button', { class: 'btn btn--ghost', onclick: () => ctx.navigate('executions') }, 'Ver ejecuciones'),
  }));

  const automationTable = new DataTable<Record<string, unknown>>([
    { key: 'automation_id', label: 'Automatizacion', render: (r) => el('code', null, text(r.automation_id)) },
    { key: 'state', label: 'Estado', render: (r) => badge(text(r.state)), sortValue: (r) => text(r.state) },
    { key: 'current_version', label: 'Version', render: (r) => `v${text(r.current_version)}` },
    { key: 'latest_validation', label: 'Validacion', render: (r) => text(r.latest_validation, 'sin datos') },
  ], automations, {
    caption: 'Automatizaciones recientes',
    searchable: false,
    emptyMessage: 'Sin automatizaciones generadas.',
    onRowClick: () => ctx.navigate('automations'),
  });
  root.appendChild(card('Automatizaciones', automationTable.element, {
    actions: el('button', { class: 'btn btn--ghost', onclick: () => ctx.navigate('automations') }, 'Abrir automatizaciones'),
  }));

  const integrationsList = el('ul', { class: 'status-list' },
    ...integrations.slice(0, 8).map((i) => el('li', null,
      el('span', null, text(i.name ?? i.adapter_id)),
      badge(text(i.state)),
      el('span', { class: 'muted' }, Array.isArray(i.missing_credentials) && i.missing_credentials.length > 0 ? 'faltan credenciales' : 'sin detalle'),
    )),
  );
  root.appendChild(card('Integraciones', integrations.length ? integrationsList : emptyState('Sin integraciones', 'M-25 no devolvio adaptadores.')));

  const alertsList = el('ul', { class: 'status-list' },
    ...alertList.slice(0, 8).map((a) => el('li', null,
      el('span', null, text(a.description ?? a.type ?? a.alert_id)),
      badge(text(a.status ?? a.severity)),
    )),
  );
  root.appendChild(card('Alertas', alertList.length ? alertsList : emptyState('Sin alertas', 'M-29 no reporta alertas abiertas.')));

  const pipelineTable = new DataTable<Record<string, unknown>>([
    { key: 'execution_id', label: 'Pipeline', render: (r) => el('code', null, text(r.execution_id)) },
    { key: 'status', label: 'Estado', render: (r) => badge(text(r.result_status ?? r.status)) },
    { key: 'provider', label: 'Proveedor', render: (r) => text(r.provider) },
    { key: 'started_at', label: 'Inicio', render: (r) => formatDate(r.started_at) },
  ], pipelines, {
    caption: 'Pipelines recientes',
    searchable: false,
    emptyMessage: 'Sin ejecuciones de pipeline.',
    onRowClick: () => ctx.navigate('pipelines'),
  });
  root.appendChild(card('CI/CD', pipelineTable.element));

  if (arr(executions).length === 0 && arr(missions).length === 0 && integrations.length === 0) {
    root.appendChild(emptyState('Proyecto sin actividad todavia', 'El proyecto existe pero sus stores no tienen misiones, ejecuciones ni integraciones.'));
  }
  return root;
}
