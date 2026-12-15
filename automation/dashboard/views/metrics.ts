/** M-32.6 - Metricas y calidad desde M-23/M-29, sin recalcular formulas. */
import {
  badge, button, card, emptyState, errorState, el, formField, input,
  jsonDetails, kvGrid, pageHeader, statCard,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

export async function renderMetrics(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Metricas y calidad', 'Valores entregados por M-23 y M-29. El Dashboard no recalcula metricas.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar metricas.'));
    return root;
  }
  const { id } = current;

  let metrics: Record<string, unknown>;
  let alerts: Record<string, unknown>;
  try {
    [metrics, alerts] = await Promise.all([ctx.client.metrics(id), ctx.client.alerts(id)]);
  } catch (error) {
    root.appendChild(errorState(error, () => ctx.refresh()));
    return root;
  }
  const values = (metrics.metrics ?? {}) as Record<string, any>;
  const m23 = (values.execution ?? {}) as Record<string, unknown>;
  const m29 = (values.observability ?? {}) as Record<string, unknown>;
  const alertList = records(alerts.alerts);
  root.appendChild(el('section', { class: 'stat-grid', 'aria-label': 'Resumen de metricas' },
    statCard('Fuente', text(metrics.source), 'motores existentes'),
    statCard('Suficiencia', text(metrics.data_sufficiency), 'datos disponibles', text(metrics.data_sufficiency) === 'SUFFICIENT' ? 'pass' : 'warn'),
    statCard('Ejecuciones M-23', text(m23.total, '0'), `${text(m23.passed, '0')} passed`, 'neutral'),
    statCard('Pass rate M-23', typeof m23.pass_rate === 'number' ? `${(m23.pass_rate as number).toFixed(3)}` : 'INSUFFICIENT', 'valor del motor', 'neutral'),
    statCard('Ejecuciones M-29', text(m29.executions, '0'), `${text(m29.pass, '0')} pass / ${text(m29.fail, '0')} fail`, 'neutral'),
    statCard('Alertas', String(alertList.length), alertList.length ? 'revisar' : 'sin alertas', alertList.length ? 'warn' : 'pass'),
  ));

  const detailHost = el('div', { class: 'detail-host' });
  const agentId = input({ placeholder: 'agent-1' });
  const automationId = input({ placeholder: 'AUTO-...' });
  const suiteId = input({ placeholder: 'SUITE-demo-qaa-web' });
  const show = (title: string, data: Record<string, unknown>): void => {
    detailHost.replaceChildren(card(title, el('div', null,
      kvGrid((data.metrics ?? {}) as Record<string, unknown>),
      el('p', null, 'Suficiencia: ', badge(text(data.data_sufficiency)), ' · Fuente: ', text(data.source)),
      jsonDetails(data, 'Ver JSON completo'),
    )));
  };
  root.appendChild(card('Consultas por alcance', el('div', { class: 'form-grid' },
    formField('Agente', agentId, 'M-29 agent metrics'),
    el('div', { class: 'form-actions' }, button('Consultar agente', async () => {
      try { show(`Metricas agente ${agentId.value}`, await ctx.client.agentMetrics(id, agentId.value)); }
      catch (error) { detailHost.replaceChildren(errorState(error)); }
    }, { variant: 'ghost' })),
    formField('Automatizacion', automationId, 'M-29 automation metrics'),
    el('div', { class: 'form-actions' }, button('Consultar automatizacion', async () => {
      try { show(`Metricas automatizacion ${automationId.value}`, await ctx.client.automationMetrics(id, automationId.value)); }
      catch (error) { detailHost.replaceChildren(errorState(error)); }
    }, { variant: 'ghost' })),
    formField('Suite', suiteId, 'M-23 sobre historial filtrado; INSUFFICIENT si no hay datos'),
    el('div', { class: 'form-actions' }, button('Consultar suite', async () => {
      try { show(`Metricas suite ${suiteId.value}`, await ctx.client.suiteMetrics(id, suiteId.value)); }
      catch (error) { detailHost.replaceChildren(errorState(error)); }
    }, { variant: 'ghost' })),
  )));
  detailHost.appendChild(el('div'));
  root.appendChild(detailHost);

  root.appendChild(el('div', { class: 'split-grid' },
    card('Metricas del proyecto', el('div', null,
      el('h3', null, 'M-23 ejecucion'),
      kvGrid(m23),
      el('h3', null, 'M-29 observabilidad'),
      kvGrid(m29),
      jsonDetails(metrics, 'Ver respuesta completa'),
    ), { actions: badge(text(metrics.data_sufficiency)) }),
    card('Tendencias', el('div', null,
      button('Consultar ultimos 30 dias', async (event) => {
        const target = (event.target as HTMLElement).parentElement!;
        try { target.replaceChildren(jsonDetails(await ctx.client.trends(id), 'Ver tendencias M-29')); }
        catch (error) { target.replaceChildren(errorState(error)); }
      }, { variant: 'ghost' }),
    ), { subtitle: 'Se consultan al solicitarlas; no se inventan series.' }),
    card('Alertas y recomendaciones', alertList.length
      ? el('ul', { class: 'status-list' }, ...alertList.map((a) => el('li', null,
        el('span', null, text(a.description ?? a.type ?? a.alert_id)),
        badge(text(a.status ?? a.severity)),
      )))
      : emptyState('Sin alertas', 'M-29 no reporta alertas abiertas.'),
    { actions: jsonDetails(alerts, 'Ver alertas') }),
  ));
  return root;
}
