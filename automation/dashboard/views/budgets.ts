/** M-32 ampliacion - Presupuestos y politicas M-26/M-30. */
import {
  badge, card, DataTable, emptyState, errorState, el, jsonDetails, pageHeader, statCard,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

export async function renderBudgets(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Presupuestos y politicas', 'Limites, consumo y replanificaciones registrados por M-26/M-30. Sin estimaciones inventadas.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar presupuestos.'));
    return root;
  }
  let data: Record<string, unknown>;
  try { data = await ctx.client.budgets(current.id); }
  catch (error) { root.appendChild(errorState(error, () => ctx.refresh())); return root; }
  const missions = records(data.missions);
  const policies = records(data.pipeline_policies);
  const totalUsed = missions.reduce((sum, m) => sum + Number(m.resource_units_used ?? 0), 0);
  const totalMax = missions.reduce((sum, m) => sum + Number((m.budget as Record<string, unknown>)?.max_resource_units ?? 0), 0);
  const replans = missions.reduce((sum, m) => sum + ((m.replanifications as unknown[]) ?? []).length, 0);
  root.appendChild(el('section', { class: 'stat-grid', 'aria-label': 'Resumen de presupuestos' },
    statCard('Misiones', String(missions.length), 'con presupuesto'),
    statCard('Resource units usadas', String(totalUsed), `max declarado ${totalMax}`),
    statCard('Replanificaciones', String(replans), 'M-26'),
    statCard('Politicas M-30', String(policies.length), 'timeouts/retry/gate'),
  ));

  const detailHost = el('div', { class: 'detail-host' });
  const table = new DataTable<Record<string, unknown>>([
    { key: 'mission_id', label: 'Mision', render: (r) => el('code', null, text(r.mission_id)), sortValue: (r) => text(r.mission_id) },
    { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)), sortValue: (r) => text(r.status) },
    { key: 'tasks', label: 'Tareas', render: (r) => text(r.tasks) },
    { key: 'max_tasks', label: 'Max tareas', render: (r) => text((r.budget as Record<string, unknown>)?.max_tasks) },
    { key: 'max_agents', label: 'Max agentes', render: (r) => text((r.budget as Record<string, unknown>)?.max_agents) },
    { key: 'max_duration_ms', label: 'Max duracion (ms)', render: (r) => text((r.budget as Record<string, unknown>)?.max_duration_ms) },
    { key: 'resource', label: 'Resource units', render: (r) => `${text(r.resource_units_used)} / ${text((r.budget as Record<string, unknown>)?.max_resource_units)}` },
    { key: 'retries', label: 'Reintentos', render: (r) => text(r.retries) },
    { key: 'replans', label: 'Replans', render: (r) => String(((r.replanifications as unknown[]) ?? []).length) },
    { key: 'alerts', label: 'Alertas', render: (r) => badge(((r.alerts as unknown[]) ?? []).length > 0 ? 'HIGH' : 'NONE') },
  ], missions, {
    caption: 'Presupuestos por mision',
    searchable: true,
    emptyMessage: 'Sin misiones con presupuesto.',
    onRowClick: (row) => {
      detailHost.replaceChildren(card(`Presupuesto ${text(row.mission_id)}`, el('div', null,
        el('div', { class: 'detail-actions' }, el('button', { class: 'btn btn--ghost', onclick: () => detailHost.replaceChildren() }, 'Cerrar')),
        jsonDetails(row.budget, 'Ver limites'),
        jsonDetails(row.replanifications, 'Ver replanificaciones'),
        jsonDetails(row.restrictions, 'Ver restricciones'),
        jsonDetails(row.alerts, 'Ver alertas'),
      ), { actions: badge(text(row.status)) }));
    },
    rowKey: (r) => text(r.mission_id),
  });
  root.appendChild(card('Misiones y consumo', table.element));
  root.appendChild(detailHost);

  const policyTable = new DataTable<Record<string, unknown>>([
    { key: 'policy_id', label: 'Politica', render: (r) => el('code', null, text(r.policy_id)) },
    { key: 'pipeline_ms', label: 'Pipeline timeout', render: (r) => text((r.timeouts as Record<string, unknown>)?.pipeline_ms) },
    { key: 'mission_ms', label: 'Mission timeout', render: (r) => text((r.timeouts as Record<string, unknown>)?.mission_ms) },
    { key: 'max_attempts', label: 'Max intentos', render: (r) => text((r.retry as Record<string, unknown>)?.max_attempts) },
    { key: 'gate', label: 'Quality gate', render: (r) => text((r.quality_gate as Record<string, unknown>)?.gate_id) },
  ], policies, { caption: 'Politicas M-30', searchable: true, emptyMessage: 'Sin politicas M-30 para este proyecto.' });
  root.appendChild(card('Politicas de ejecucion', policyTable.element, {
    subtitle: 'Los timeouts y reintentos son los declarados por la politica; no se estiman consumos.',
  }));
  root.appendChild(card('Notas de medicion', el('ul', { class: 'status-list' },
    ...((data.measurement_notes as string[]) ?? []).map((note) => el('li', null, note)),
  )));
  return root;
}
