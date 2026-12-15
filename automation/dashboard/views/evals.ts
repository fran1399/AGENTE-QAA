/** M-32 ampliacion - EVALS de agentes (solo resultados existentes). */
import {
  badge, card, DataTable, emptyState, errorState, el, jsonDetails, pageHeader, statCard,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

export async function renderEvals(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('EVALS', 'Evaluaciones existentes de M-18/M-19. No se inventan escenarios ni metricas no instrumentadas.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar EVALS.'));
    return root;
  }
  let data: Record<string, unknown>;
  try { data = await ctx.client.evals(current.id); }
  catch (error) { root.appendChild(errorState(error, () => ctx.refresh())); return root; }
  const reports = records(data.reports);
  const agents = records(data.agents);
  const riskZones = records(data.risk_zones);
  const prioritization = records(data.prioritization);
  const launch = (data.launch ?? {}) as Record<string, unknown>;
  root.appendChild(el('section', { class: 'stat-grid', 'aria-label': 'Resumen EVALS' },
    statCard('Reportes', String(reports.length), 'evaluaciones registradas'),
    statCard('Agentes evaluados', String(agents.length), 'con metricas'),
    statCard('Zonas de riesgo', String(riskZones.length), 'M-19'),
    statCard('Priorizaciones', String(prioritization.length), 'tests sugeridos'),
  ));

  const reportTable = new DataTable<Record<string, unknown>>([
    { key: 'agent_id', label: 'Agente', render: (r) => text(r.agent_id) },
    { key: 'scenario_id', label: 'Escenario', render: (r) => el('code', null, text(r.scenario_id)) },
    { key: 'confidence', label: 'Confianza', render: (r) => badge(text(r.confidence)) },
    { key: 'precision', label: 'Precision', render: (r) => text((r.metrics as Record<string, unknown>)?.precision) },
    { key: 'observations', label: 'Observaciones', render: (r) => text((r.metrics as Record<string, unknown>)?.observations) },
    { key: 'findings', label: 'Hallazgos', render: (r) => String(((r.findings as unknown[]) ?? []).length) },
    { key: 'evaluated_at', label: 'Fecha', render: (r) => text(r.evaluated_at) },
  ], reports, { caption: 'Reportes EVALS', searchable: true, emptyMessage: 'Sin reportes EVALS en esta sesion.' });

  const agentTable = new DataTable<Record<string, unknown>>([
    { key: 'agent_id', label: 'Agente', render: (r) => text(r.agent_id) },
    { key: 'reliability_score', label: 'Confiabilidad', render: (r) => text(r.reliability_score) },
    { key: 'flakiness_rate', label: 'Flakiness', render: (r) => text(r.flakiness_rate) },
    { key: 'evaluation_count', label: 'Evaluaciones', render: (r) => text(r.evaluation_count) },
    { key: 'last_evaluation', label: 'Ultima', render: (r) => text(r.last_evaluation) },
    { key: 'recurrent_failures', label: 'Fallos recurrentes', render: (r) => String(((r.recurrent_failures as unknown[]) ?? []).length) },
  ], agents, { caption: 'Metricas por agente', searchable: true, emptyMessage: 'Sin metricas de agentes.' });

  root.appendChild(card('Reportes EVALS', reportTable.element));
  root.appendChild(card('Metricas por agente', agentTable.element));
  root.appendChild(el('div', { class: 'split-grid' },
    card('Zonas de riesgo', riskZones.length ? jsonDetails(riskZones, 'Ver zonas') : emptyState('Sin zonas de riesgo', 'M-19 no detecto zonas con evidencia.')),
    card('Priorizacion de tests', prioritization.length ? jsonDetails(prioritization, 'Ver priorizacion') : emptyState('Sin priorizacion', 'No hay datos suficientes.')),
    card('Lanzar evaluacion', el('div', null,
      el('p', null, text(launch.reason, 'No disponible.')),
      badge(launch.available ? 'DISPONIBLE' : 'NO DISPONIBLE'),
    ), { subtitle: 'Solo se habilitaria si existiera un servicio de escenarios con dataset autorizado.' }),
  ));
  root.appendChild(card('Notas del motor', el('ul', { class: 'status-list' }, ...((data.notes as string[]) ?? []).map((note) => el('li', null, note)))));
  return root;
}
