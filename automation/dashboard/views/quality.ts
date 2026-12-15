/** M-35 - Alertas y calidad continua: reglas, gestion, acciones y notificaciones. */
import {
  badge, button, card, confirmAction, DataTable, emptyState, errorState, el,
  formField, input, jsonDetails, kvGrid, pageHeader, select, statCard, textarea, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

const RULE_EXAMPLE = {
  rule_id: 'CUSTOM-1',
  type: 'QUALITY_DEGRADATION',
  enabled: true,
  severity: 'HIGH',
  description: 'Investigar deterioro de calidad con evidencia.',
  threshold: 0.8,
  project_id: 'PROJ-API',
};

export async function renderQuality(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Alertas y calidad continua', 'Motor unico M-29 alimentado por M-23/M-26/M-28/M-29/M-30/M-31/M-34.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar calidad y alertas.'));
    return root;
  }
  const projectId = current.id;

  let snapshot: Record<string, any> = {};
  let alerts: Array<Record<string, unknown>> = [];
  let rules: Array<Record<string, unknown>> = [];
  let groups: Array<Record<string, unknown>> = [];
  let notifications: Array<Record<string, unknown>> = [];
  const statsHost = el('div');
  const alertsHost = el('div');
  const detailHost = el('div', { class: 'detail-host' });
  const rulesHost = el('div');
  const groupsHost = el('div');
  const notificationsHost = el('div');
  const liveHost = el('div');
  let stopStream: (() => void) | undefined;
  ctx.registerCleanup(() => { stopStream?.(); stopStream = undefined; });

  const load = async (): Promise<void> => {
    try {
      [snapshot, alerts, rules, groups, notifications] = await Promise.all([
        ctx.client.qualitySnapshot(projectId),
        ctx.client.qualityAlerts(projectId, { limit: 200 }) as Promise<Array<Record<string, unknown>>>,
        ctx.client.qualityRules(projectId) as Promise<Array<Record<string, unknown>>>,
        ctx.client.qualityGroups(projectId) as Promise<Array<Record<string, unknown>>>,
        ctx.client.qualityNotifications(projectId) as Promise<Array<Record<string, unknown>>>,
      ]);
      render();
    } catch (error) {
      root.appendChild(errorState(error, () => { void load(); }));
    }
  };

  const render = (): void => {
    const quality = (snapshot.quality ?? {}) as Record<string, any>;
    const m29 = (quality.m29 ?? {}) as Record<string, any>;
    const pipeline = (snapshot.pipeline ?? {}) as Record<string, any>;
    const missions = (snapshot.missions ?? {}) as Record<string, any>;
    const agents = (snapshot.agents ?? {}) as Record<string, any>;
    const integrations = (snapshot.integrations ?? {}) as Record<string, any>;
    const security = (snapshot.security ?? {}) as Record<string, any>;
    const budgets = (snapshot.budgets ?? {}) as Record<string, any>;
    const alertMetrics = (snapshot.alerts ?? {}) as Record<string, any>;
    const byStatus = (alertMetrics.by_status ?? {}) as Record<string, number>;
    const bySeverity = (alertMetrics.by_severity ?? {}) as Record<string, number>;
    statsHost.replaceChildren(el('section', { class: 'stat-grid', 'aria-label': 'Indicadores de calidad' },
      statCard('Alertas', String(alertMetrics.total ?? alerts.length), `${byStatus.OPEN ?? 0} abiertas`, 'neutral'),
      statCard('Criticas', String(bySeverity.CRITICAL ?? 0), `${bySeverity.HIGH ?? 0} altas`, (bySeverity.CRITICAL ?? 0) > 0 ? 'fail' : 'pass'),
      statCard('Ejecuciones M-29', String(m29.executions ?? 0), `success ${m29.success_rate ?? 'n/d'}`, 'neutral'),
      statCard('Pipeline fallido', String(pipeline.failed ?? 0), `${pipeline.blocked ?? 0} bloqueadas`, (pipeline.failed ?? 0) > 0 ? 'warn' : 'pass'),
      statCard('Misiones activas', String(missions.active ?? 0), `${missions.stalled ?? 0} estancadas`, (missions.stalled ?? 0) > 0 ? 'warn' : 'neutral'),
      statCard('Agentes ocupados', String(agents.busy ?? 0), `${agents.total ?? 0} en catalogo`, 'neutral'),
      statCard('Integraciones', `${integrations.verified ?? 0}/${integrations.total ?? 0}`, 'verificadas; resto no verificado', 'warn'),
      statCard('Seguridad', String(security.denied_events ?? 0), 'eventos denegados', (security.denied_events ?? 0) > 0 ? 'warn' : 'pass'),
      statCard('Presupuestos excedidos', String(budgets.exceeded ?? 0), 'M-26', (budgets.exceeded ?? 0) > 0 ? 'warn' : 'pass'),
    ));

    const alertTable = new DataTable<Record<string, unknown>>([
      { key: 'severity', label: 'Severidad', render: (r) => badge(text(r.severity)), sortValue: (r) => text(r.severity) },
      { key: 'type', label: 'Tipo', render: (r) => el('code', null, text(r.type)), sortValue: (r) => text(r.type) },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)), sortValue: (r) => text(r.status) },
      { key: 'description', label: 'Descripcion', render: (r) => text(r.description) },
      { key: 'occurrence_count', label: 'Ocurrencias', render: (r) => text(r.occurrence_count, '1') },
      { key: 'owner', label: 'Responsable', render: (r) => text(r.owner, 'sin asignar') },
      { key: 'mission', label: 'Mision', render: (r) => text((r.correlation as Record<string, unknown>)?.mission_id, '-') },
      { key: 'execution', label: 'Ejecucion', render: (r) => text((r.correlation as Record<string, unknown>)?.execution_id, '-') },
      { key: 'updated_at', label: 'Actualizada', render: (r) => text(r.updated_at), sortValue: (r) => text(r.updated_at) },
    ], alerts.filter((a) => (!statusFilter.value || a.status === statusFilter.value) && (!severityFilter.value || a.severity === severityFilter.value)), {
      caption: 'Alertas de calidad',
      searchable: true,
      emptyMessage: 'Sin alertas para los filtros.',
      onRowClick: (row) => { void openAlert(row); },
      rowKey: (r) => text(r.alert_id),
    });
    alertsHost.replaceChildren(card('Alertas', el('div', null,
      el('div', { class: 'form-grid form-grid--inline' },
        formField('Estado', statusFilter),
        formField('Severidad', severityFilter),
        el('div', { class: 'form-actions' },
          button('Filtrar', () => render(), { variant: 'secondary' }),
          ctx.session.can('quality:manage') ? button('Evaluar ahora', async () => {
            try {
              const result = await ctx.client.evaluateQuality(projectId);
              toast(`${((result.alerts as unknown[]) ?? []).length} alertas evaluadas`, 'success');
              await load();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'primary' }) : null,
          streamButton,
          streamStop,
        ),
      ),
      alertTable.element,
      liveHost,
    ), { subtitle: 'Dedupe por regla/tipo/fuente/correlacion; agrupacion por tipo/fuente.' }));

    const ruleTable = new DataTable<Record<string, unknown>>([
      { key: 'rule_id', label: 'Regla', render: (r) => el('code', null, text(r.rule_id)), sortValue: (r) => text(r.rule_id) },
      { key: 'type', label: 'Tipo', render: (r) => text(r.type) },
      { key: 'severity', label: 'Severidad', render: (r) => badge(text(r.severity)) },
      { key: 'enabled', label: 'Estado', render: (r) => badge(r.enabled ? 'ENABLED' : 'DISABLED') },
      { key: 'threshold', label: 'Umbral', render: (r) => text(r.threshold, '-') },
      { key: 'project_id', label: 'Proyecto', render: (r) => text(r.project_id, 'GLOBAL') },
      { key: 'toggle', label: 'Accion', render: (r) => ctx.session.can('quality:manage')
        ? button(r.enabled ? 'Desactivar' : 'Activar', async () => {
          try {
            await ctx.client.toggleQualityRule(projectId, text(r.rule_id), !r.enabled);
            toast('Regla actualizada', 'success');
            await load();
          } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
        }, { variant: 'ghost' })
        : el('span', { class: 'muted' }, 'sin permiso') },
    ], rules, {
      caption: 'Reglas de alerta',
      searchable: true,
      emptyMessage: 'Sin reglas.',
      onRowClick: (row) => {
        const editor = textarea({ rows: 10 });
        editor.value = JSON.stringify(row, null, 2);
        detailHost.appendChild(card(`Regla ${text(row.rule_id)}`, el('div', { class: 'form-grid' },
          formField('Regla (JSON)', editor),
          el('div', { class: 'form-actions' }, button('Guardar regla', async () => {
            try {
              const parsed = JSON.parse(editor.value) as Record<string, unknown>;
              await ctx.client.saveQualityRule(projectId, parsed);
              toast('Regla guardada', 'success');
              await load();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'primary' })),
        )));
      },
      rowKey: (r) => text(r.rule_id),
    });
    const newRule = textarea({ rows: 8 });
    newRule.value = JSON.stringify(RULE_EXAMPLE, null, 2);
    rulesHost.replaceChildren(card('Reglas configurables', el('div', null,
      ruleTable.element,
      ctx.session.can('quality:manage')
        ? card('Nueva regla / reemplazo', el('div', { class: 'form-grid' },
          formField('Regla (JSON)', newRule),
          el('div', { class: 'form-actions' }, button('Guardar', async () => {
            try {
              await ctx.client.saveQualityRule(projectId, JSON.parse(newRule.value) as Record<string, unknown>);
              toast('Regla guardada', 'success');
              await load();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'primary' })),
        ))
        : el('p', { class: 'muted' }, 'La sesion no tiene permiso quality:manage.'),
    )));

    groupsHost.replaceChildren(card('Agrupacion', groups.length
      ? el('ul', { class: 'status-list' }, ...groups.map((g) => el('li', null,
        el('code', null, text(g.group_key)), badge(text(g.severity)), `${text(g.count)} alertas / ${text(g.open)} abiertas`,
      )))
      : emptyState('Sin grupos', 'No hay alertas agrupadas.')));

    const notificationTable = new DataTable<Record<string, unknown>>([
      { key: 'created_at', label: 'Fecha', render: (r) => text(r.created_at) },
      { key: 'channel', label: 'Canal', render: (r) => badge(text(r.channel)) },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
      { key: 'delivered', label: 'Entregada', render: (r) => badge(r.delivered ? 'SI' : 'NO') },
      { key: 'alert_id', label: 'Alerta', render: (r) => el('code', null, text(r.alert_id)) },
      { key: 'message', label: 'Mensaje', render: (r) => text(r.message) },
    ], notifications, {
      caption: 'Notificaciones locales', searchable: true,
      emptyMessage: 'Sin notificaciones. EMAIL/WEBHOOK no estan configurados.',
    });
    notificationsHost.replaceChildren(card('Notificaciones', el('div', null,
      notificationTable.element,
      el('p', { class: 'muted' }, 'Canales implementados localmente: IN_APP y SSE (via M-29). EMAIL y WEBHOOK: arquitectura preparada, NO CONFIGURADOS/NO VERIFICADOS.'),
    )));
  };

  const statusFilter = select([
    { value: '', label: 'Todos' },
    { value: 'OPEN', label: 'OPEN' },
    { value: 'ACKNOWLEDGED', label: 'ACKNOWLEDGED' },
    { value: 'RESOLVED', label: 'RESOLVED' },
    { value: 'DISMISSED', label: 'DISMISSED' },
  ]);
  const severityFilter = select([
    { value: '', label: 'Todas' },
    { value: 'CRITICAL', label: 'CRITICAL' },
    { value: 'HIGH', label: 'HIGH' },
    { value: 'MEDIUM', label: 'MEDIUM' },
    { value: 'LOW', label: 'LOW' },
    { value: 'INFO', label: 'INFO' },
  ]);

  const streamButton = button('Iniciar SSE', () => {
    streamButton.disabled = true;
    streamStop.disabled = false;
    stopStream = ctx.client.openEventStream(`/api/v1/projects/${encodeURIComponent(projectId)}/events/stream`, {
      onEvent: (event) => {
        const record = event as Record<string, unknown>;
        if (!text(record.event_type).startsWith('ALERT_')) return;
        liveHost.prepend(el('p', null, `${text(record.timestamp)} `, badge(text(record.severity))), ' ', text(record.event_type), ' ', el('code', null, text((record.metadata as Record<string, unknown>)?.alert_id)));
      },
      onError: () => { streamButton.disabled = false; streamStop.disabled = true; },
    });
    ctx.registerCleanup(() => { stopStream?.(); stopStream = undefined; });
  }, { variant: 'secondary' });
  const streamStop = button('Detener SSE', () => {
    stopStream?.();
    stopStream = undefined;
    streamButton.disabled = false;
    streamStop.disabled = true;
  }, { variant: 'ghost', disabled: true });

  const openAlert = async (row: Record<string, unknown>): Promise<void> => {
    const alertId = text(row.alert_id);
    detailHost.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, 'Cargando alerta...'));
    try {
      const alert = await ctx.client.qualityAlert(projectId, alertId);
      const action = select([
        { value: 'CREATE_MISSION', label: 'Crear mision de investigacion' },
        { value: 'REQUEST_ANALYSIS', label: 'Solicitar analisis de agente' },
        { value: 'GENERATE_REPORT', label: 'Generar informe' },
        { value: 'RECOMMEND_EXECUTION', label: 'Recomendar ejecucion' },
        { value: 'NOTIFY', label: 'Notificar' },
      ]);
      const channel = input({ placeholder: 'IN_APP, SSE, EMAIL, WEBHOOK', value: 'IN_APP' });
      const recipients = input({ placeholder: 'destinatarios separados por coma (opcional)' });
      const resultHost = el('div', { class: 'detail-host' });
      const canManage = ctx.session.can('alerts:manage');
      const lifecycle = canManage
        ? el('div', { class: 'button-row' },
          button('Reconocer', async () => { await lifecycleAction(() => ctx.client.qualityAck(projectId, alertId)); }, { variant: 'secondary' }),
          button('Resolver', async () => { await lifecycleAction(() => ctx.client.qualityResolve(projectId, alertId)); }, { variant: 'secondary' }),
          button('Descartar', async () => {
            const note = window.prompt('Motivo para descartar:', 'Duplicada');
            if (!note) return;
            await lifecycleAction(() => ctx.client.qualityDismiss(projectId, alertId, note));
          }, { variant: 'danger' }),
          button('Asignar', async () => {
            const owner = window.prompt('Responsable:', 'qa-lead');
            if (!owner) return;
            await lifecycleAction(() => ctx.client.qualityAssign(projectId, alertId, owner));
          }, { variant: 'secondary' }),
        )
        : el('p', { class: 'muted' }, 'La sesion no tiene permiso alerts:manage.');
      const lifecycleAction = async (fn: () => Promise<Record<string, unknown>>): Promise<void> => {
        if (!confirmAction('Registrar esta accion sobre la alerta? Quedara auditada.')) return;
        try {
          const updated = await fn();
          toast(`Alerta ${text(updated.status)}`, 'success');
          await load();
          await openAlert(updated);
        } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
      };
      const actionHost = canManage
        ? el('div', { class: 'form-grid' },
          formField('Accion', action), formField('Canal (NOTIFY)', channel), formField('Destinatarios', recipients),
          el('div', { class: 'form-actions' }, button('Ejecutar accion', async () => {
            if (!confirmAction(`Ejecutar ${action.value}? Las acciones sensibles pueden requerir aprobacion M-34.`)) return;
            try {
              const result = await ctx.client.qualityAction(projectId, alertId, {
                action: action.value,
                ...(action.value === 'NOTIFY' ? {
                  channel: channel.value,
                  recipients: recipients.value.split(',').map((r) => r.trim()).filter(Boolean),
                } : {}),
              });
              resultHost.replaceChildren(card('Resultado de accion', jsonDetails(result, 'Ver resultado completo')));
              toast('Accion ejecutada', 'success');
              await load();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'primary' })),
        )
        : el('p', { class: 'muted' }, 'Acciones requieren alerts:manage.');
      detailHost.replaceChildren(card(`Alerta ${alertId}`, el('div', null,
        el('div', { class: 'detail-actions' }, button('Cerrar', () => detailHost.replaceChildren(), { variant: 'ghost' })),
        kvGrid({
          severity: alert.severity, type: alert.type, status: alert.status, owner: alert.owner,
          description: alert.description, recommendation: alert.recommendation,
          occurrence_count: alert.occurrence_count, group_key: alert.group_key,
          correlation: alert.correlation, created_at: alert.created_at, updated_at: alert.updated_at,
        }),
        lifecycle,
        actionHost,
        resultHost,
        card('Evidencia', jsonDetails(alert.evidence, 'Ver evidencia')),
        card('Historial', jsonDetails(alert.history, 'Ver historial')),
      ), { actions: badge(text(alert.severity)) }));
    } catch (error) {
      detailHost.replaceChildren(errorState(error, () => { void openAlert(row); }));
    }
  };

  await load();
  root.appendChild(el('div', { class: 'view' }, statsHost, alertsHost, detailHost, rulesHost, groupsHost, notificationsHost));
  return root;
}
