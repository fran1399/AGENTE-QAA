/** M-32.7 - Observabilidad M-29: salud, alertas, eventos y SSE de M-31. */
import {
  badge, button, card, DataTable, emptyState, errorState, el, formatDate,
  formField, input, jsonDetails, pageHeader, pager, select, statCard,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

export async function renderObservability(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Observabilidad', 'Eventos, salud y alertas del proyecto. SSE reutiliza el EventStore de M-29.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar observabilidad.'));
    return root;
  }
  const { id } = current;

  let health: Record<string, unknown>;
  let alerts: Record<string, unknown>;
  try {
    [health, alerts] = await Promise.all([ctx.client.projectHealth(id), ctx.client.alerts(id)]);
  } catch (error) {
    root.appendChild(errorState(error, () => ctx.refresh()));
    return root;
  }
  const checks = records(health.checks);
  const alertList = records(alerts.alerts);
  root.appendChild(el('section', { class: 'stat-grid', 'aria-label': 'Salud y alertas' },
    statCard('Salud M-29', text(health.overall), `${checks.length} checks`, text(health.overall) === 'HEALTHY' ? 'pass' : text(health.overall) === 'UNAVAILABLE' ? 'fail' : 'warn'),
    statCard('Alertas', String(alertList.length), 'M-29', alertList.length ? 'warn' : 'pass'),
    statCard('Eventos visibles', 'paginados', 'EventStore por proyecto'),
  ));
  root.appendChild(el('div', { class: 'split-grid' },
    card('Salud de componentes', checks.length
      ? el('ul', { class: 'status-list' }, ...checks.map((c) => el('li', null,
        el('span', null, text(c.component)), badge(text(c.status)), el('span', { class: 'muted' }, text(c.observation)),
      )))
      : emptyState('Sin checks', 'M-29 no devolvio checks.')),
    card('Alertas', alertList.length
      ? el('ul', { class: 'status-list' }, ...alertList.map((a) => el('li', null,
        el('span', null, text(a.description ?? a.type ?? a.alert_id)), badge(text(a.status ?? a.severity)),
      )))
      : emptyState('Sin alertas', 'No hay alertas abiertas.'),
    { actions: jsonDetails(alerts, 'Ver alertas M-29') }),
  ));

  const eventType = input({ placeholder: 'MISSION_STARTED, CASE_FAIL...' });
  const severity = select([
    { value: '', label: 'Todas' },
    { value: 'INFO', label: 'INFO' },
    { value: 'LOW', label: 'LOW' },
    { value: 'MEDIUM', label: 'MEDIUM' },
    { value: 'HIGH', label: 'HIGH' },
    { value: 'CRITICAL', label: 'CRITICAL' },
  ]);
  const since = input({ type: 'datetime-local' });
  const until = input({ type: 'datetime-local' });
  const pageSize = 20;
  let offset = 0;
  const seen = new Set<string>();
  let liveRows: Array<Record<string, unknown>> = [];
  const table = new DataTable<Record<string, unknown>>([
    { key: 'timestamp', label: 'Fecha', render: (r) => formatDate(r.timestamp), sortValue: (r) => text(r.timestamp) },
    { key: 'event_type', label: 'Evento', render: (r) => el('code', null, text(r.event_type)), sortValue: (r) => text(r.event_type) },
    { key: 'severity', label: 'Severidad', render: (r) => badge(text(r.severity)), sortValue: (r) => text(r.severity) },
    { key: 'status', label: 'Estado', render: (r) => text(r.status) },
    { key: 'mission_id', label: 'Mision', render: (r) => text(r.mission_id, '-') },
    { key: 'execution_id', label: 'Ejecucion', render: (r) => text(r.execution_id, '-') },
    { key: 'source', label: 'Fuente', render: (r) => text(r.source) },
  ], [], { caption: 'Eventos M-29', searchable: true, emptyMessage: 'Sin eventos para los filtros.' });
  const pagerHost = el('div');
  const loadEvents = async (): Promise<void> => {
    try {
      const result = await ctx.client.events(id, {
        limit: pageSize,
        offset,
        event_type: eventType.value || undefined,
        severity: severity.value || undefined,
        since: since.value ? new Date(since.value).toISOString() : undefined,
        until: until.value ? new Date(until.value).toISOString() : undefined,
      });
      const items = records(result.data);
      for (const item of items) seen.add(text(item.event_id));
      table.setRows([...liveRows, ...items.filter((i) => !liveRows.some((l) => l.event_id === i.event_id))]);
      const pagination = result.meta?.pagination;
      pagerHost.replaceChildren(pager({
        limit: pagination?.limit ?? pageSize,
        offset: pagination?.offset ?? offset,
        total: pagination?.total ?? items.length,
        has_more: pagination?.has_more,
        onChange: (next) => { offset = next; void loadEvents(); },
      }));
    } catch (error) {
      table.setRows([]);
      pagerHost.replaceChildren(errorState(error, () => { void loadEvents(); }));
    }
  };
  await loadEvents();

  const liveStatus = el('span', { class: 'muted', role: 'status', 'aria-live': 'polite' }, 'SSE detenido');
  let stopStream: (() => void) | undefined;
  const stopButton = button('Detener stream', () => {
    stopStream?.();
    stopStream = undefined;
    liveStatus.textContent = 'SSE detenido';
    startButton.disabled = false;
    stopButton.disabled = true;
  }, { variant: 'ghost', disabled: true });
  const startButton = button('Iniciar stream', () => {
    liveStatus.textContent = 'SSE conectando...';
    startButton.disabled = true;
    stopButton.disabled = false;
    stopStream = ctx.client.openEventStream(`/api/v1/projects/${encodeURIComponent(id)}/events/stream`, {
      onOpen: () => { liveStatus.textContent = 'SSE conectado - actualizacion en tiempo real'; },
      onError: (error) => {
        liveStatus.textContent = `SSE error: ${error instanceof Error ? error.message : String(error)}`;
        startButton.disabled = false;
        stopButton.disabled = true;
      },
      onEvent: (event) => {
        const record = event as Record<string, unknown>;
        const eventId = text(record.event_id);
        if (!eventId || seen.has(eventId)) return;
        seen.add(eventId);
        liveRows = [record, ...liveRows].slice(0, 200);
        table.setRows([...liveRows]);
        liveStatus.textContent = `SSE activo - ultimo evento ${text(record.event_type)}`;
      },
    });
    ctx.registerCleanup(() => { stopStream?.(); stopStream = undefined; });
  }, { variant: 'primary' });
  root.appendChild(card('Eventos', el('div', null,
    el('div', { class: 'form-grid form-grid--inline' },
      formField('Tipo de evento', eventType),
      formField('Severidad', severity),
      formField('Desde', since),
      formField('Hasta', until),
      el('div', { class: 'form-actions' },
        button('Aplicar filtros', () => { offset = 0; void loadEvents(); }, { variant: 'secondary' }),
        startButton, stopButton, liveStatus,
      ),
    ),
    table.element,
    pagerHost,
  ), { subtitle: 'El stream usa fetch con Authorization (EventSource no permite cabeceras).' }));
  return root;
}
