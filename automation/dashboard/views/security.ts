/** M-34 - Seguridad: resumen, matriz de agentes, politica y eventos. */
import {
  badge, button, card, DataTable, el, errorState, formField, input, jsonDetails, kvGrid,
  pageHeader, select, statCard,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

export async function renderSecurity(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Seguridad', 'Identidad local, RBAC, politicas efectivas, matriz de agentes y eventos de seguridad.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(el('p', { class: 'notice' }, 'No hay proyecto activo; la seguridad global requiere un proyecto para consultar la matriz.'));
  }
  const projectId = current?.id;
  if (!projectId) return root;
  let summary: Record<string, unknown>;
  let matrix: unknown[];
  let events: Record<string, unknown>;
  try {
    [summary, matrix, events] = await Promise.all([
      ctx.client.securitySummary(projectId),
      ctx.client.securityAgents(projectId),
      ctx.client.securityEvents({ project_id: projectId, limit: 100 }),
    ]);
  } catch (error) {
    root.appendChild(errorState(error, () => ctx.refresh()));
    return root;
  }
  const users = (summary.users ?? {}) as Record<string, unknown>;
  const sessions = (summary.sessions ?? {}) as Record<string, unknown>;
  const keys = (summary.api_keys ?? {}) as Record<string, unknown>;
  const approvals = (summary.approvals ?? {}) as Record<string, unknown>;
  const securityEvents = (summary.security_events ?? {}) as Record<string, unknown>;
  const policy = (summary.policy ?? {}) as Record<string, unknown>;
  const auth = (summary.authentication ?? {}) as Record<string, unknown>;
  root.appendChild(el('section', { class: 'stat-grid', 'aria-label': 'Resumen de seguridad' },
    statCard('Usuarios activos', text(users.active, '0'), `${text(users.total, '0')} totales`, 'neutral'),
    statCard('Sesiones activas', text(sessions.active, '0'), 'persistentes', 'neutral'),
    statCard('API keys activas', text(keys.active, '0'), `${text(keys.revoked, '0')} revocadas`, 'neutral'),
    statCard('Aprobaciones pendientes', text(approvals.pending, '0'), 'M-34', 'warn'),
    statCard('Eventos denegados', text(securityEvents.denied, '0'), 'proyecto', 'warn'),
    statCard('SSO', auth.sso ? 'SI' : 'NO', 'limitacion hasta integracion OIDC', 'warn'),
  ));
  root.appendChild(el('div', { class: 'split-grid' },
    card('Autenticacion', kvGrid(auth)),
    card('Politica efectiva', el('div', null,
      kvGrid({ policy_id: policy.policy_id, scope: policy.scope, enabled: policy.enabled, updated_at: policy.updated_at, updated_by: policy.updated_by, reason: policy.reason }),
      jsonDetails(policy.rules, 'Ver reglas de politica'),
    ), { actions: badge(text(policy.scope)) }),
    card('Roles', jsonDetails(summary.roles, 'Ver roles y cantidad de permisos')),
  ));

  const matrixTable = new DataTable<Record<string, unknown>>([
    { key: 'agent_id', label: 'Agente', render: (r) => el('code', null, text(r.agent_id)), sortValue: (r) => text(r.agent_id) },
    { key: 'allowed_actions', label: 'Permitidas', render: (r) => String(((r.allowed_actions as unknown[]) ?? []).length) },
    { key: 'denied_actions', label: 'Denegadas', render: (r) => String(((r.denied_actions as unknown[]) ?? []).length) },
    { key: 'ask_actions', label: 'Requieren ask', render: (r) => String(((r.ask_actions as unknown[]) ?? []).length) },
    { key: 'policy_restrictions', label: 'Restricciones politica', render: (r) => ((r.policy_restrictions as unknown[]) ?? []).join(', ') || 'ninguna' },
    { key: 'approval_required_for', label: 'Aprobacion', render: (r) => ((r.approval_required_for as unknown[]) ?? []).join(', ') || 'ninguna' },
    { key: 'budget_limit_resource_units', label: 'Budget units', render: (r) => text(r.budget_limit_resource_units, 'no limitado') },
  ], records(matrix), {
    caption: 'Matriz de seguridad por agente', searchable: true, emptyMessage: 'Sin agentes',
    onRowClick: (row) => {
      matrixDetail.replaceChildren(card(`Agente ${text(row.agent_id)}`, el('div', null,
        kvGrid({ skills: row.skills, can_delegate: row.can_delegate, note: row.note }),
        jsonDetails(row, 'Ver matriz completa'),
      )));
    },
  });
  const matrixDetail = el('div', { class: 'detail-host' });
  root.appendChild(card('Permisos efectivos por agente', matrixTable.element, {
    subtitle: 'Derivado de permisos reales del agente y la politica; no ejecuta acciones.',
  }));
  root.appendChild(matrixDetail);

  const actor = input({ placeholder: 'actor' });
  const result = select([
    { value: '', label: 'Todos' },
    { value: 'SUCCESS', label: 'SUCCESS' },
    { value: 'DENIED', label: 'DENIED' },
    { value: 'ERROR', label: 'ERROR' },
  ]);
  const action = input({ placeholder: 'admin.user.created' });
  const eventTable = new DataTable<Record<string, unknown>>([
    { key: 'timestamp', label: 'Fecha', render: (r) => text(r.timestamp), sortValue: (r) => text(r.timestamp) },
    { key: 'actor', label: 'Actor', render: (r) => text(r.actor) },
    { key: 'action', label: 'Accion', render: (r) => el('code', null, text(r.action)) },
    { key: 'resource', label: 'Recurso', render: (r) => text(r.resource) },
    { key: 'result', label: 'Resultado', render: (r) => badge(text(r.result)) },
    { key: 'project_id', label: 'Proyecto', render: (r) => text(r.project_id, 'global') },
    { key: 'reason', label: 'Motivo', render: (r) => text(r.reason) },
  ], records((events as Record<string, unknown>).items), {
    caption: 'Eventos de seguridad', searchable: true, emptyMessage: 'Sin eventos',
  });
  const reloadEvents = async (): Promise<void> => {
    const updated = await ctx.client.securityEvents({
      project_id: projectId,
      actor: actor.value || undefined,
      result: result.value || undefined,
      action: action.value || undefined,
      limit: 100,
    });
    eventTable.setRows(records(updated.items));
  };
  root.appendChild(card('Eventos de seguridad', el('div', null,
    el('div', { class: 'form-grid form-grid--inline' },
      formField('Actor', actor), formField('Resultado', result), formField('Accion', action),
      el('div', { class: 'form-actions' }, button('Filtrar', () => { void reloadEvents(); }, { variant: 'secondary' })),
    ),
    eventTable.element,
  ), { subtitle: 'Persistentes en el SecurityStore; tambien se reflejan en M-29 cuando hay proyecto.' }));
  return root;
}
