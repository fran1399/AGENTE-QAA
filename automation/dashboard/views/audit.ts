/** M-32.12 - Auditoria de acciones de la API M-31. */
import {
  badge, button, card, DataTable, emptyState, el, formField, input, pageHeader,
  pager, select,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

export async function renderAudit(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Auditoria', 'Registro append-only de solicitudes y decisiones. No contiene tokens ni cuerpos completos.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar auditoria.'));
    return root;
  }
  if (!ctx.session.can('audit:read')) {
    root.appendChild(emptyState('Permiso insuficiente', 'La sesion no tiene permiso audit:read.'));
    return root;
  }
  const { id } = current;
  const subject = input({ placeholder: 'subject' });
  const decision = select([
    { value: '', label: 'Todas' },
    { value: 'ALLOW', label: 'ALLOW' },
    { value: 'DENY', label: 'DENY' },
  ]);
  let offset = 0;
  const table = new DataTable<Record<string, unknown>>([
    { key: 'timestamp', label: 'Fecha', render: (r) => text(r.timestamp), sortValue: (r) => text(r.timestamp) },
    { key: 'subject', label: 'Actor', render: (r) => text(r.subject), sortValue: (r) => text(r.subject) },
    { key: 'operation', label: 'Operacion', render: (r) => el('code', null, text(r.operation)), sortValue: (r) => text(r.operation) },
    { key: 'path', label: 'Ruta', render: (r) => text(r.path) },
    { key: 'decision', label: 'Decision', render: (r) => badge(text(r.decision)), sortValue: (r) => text(r.decision) },
    { key: 'http_status', label: 'HTTP', render: (r) => text(r.http_status) },
    { key: 'risk', label: 'Riesgo', render: (r) => badge(text(r.risk)) },
    { key: 'reason', label: 'Motivo', render: (r) => text(r.reason, '-') },
    { key: 'approver', label: 'Aprobador', render: (r) => text(r.approver, '-') },
    { key: 'approval_decision', label: 'Decision aprob.', render: (r) => text(r.approval_decision, '-') },
    { key: 'result', label: 'Resultado', render: (r) => badge(text(r.result)) },
    { key: 'duration_ms', label: 'Duracion', render: (r) => `${text(r.duration_ms)} ms` },
  ], [], {
    caption: 'Registros de auditoria',
    searchable: true,
    emptyMessage: 'Sin registros de auditoria.',
    rowKey: (r) => text(r.audit_id),
  });
  const pagerHost = el('div');
  const load = async (): Promise<void> => {
    try {
      const result = await ctx.client.audit(id, {
        limit: 20, offset,
        subject: subject.value || undefined,
        decision: decision.value || undefined,
      });
      const items = records(result.data);
      table.setRows(items);
      const pagination = result.meta?.pagination;
      pagerHost.replaceChildren(pager({
        limit: pagination?.limit ?? 20,
        offset: pagination?.offset ?? offset,
        total: pagination?.total ?? items.length,
        has_more: pagination?.has_more,
        onChange: (next) => { offset = next; void load(); },
      }));
    } catch (error) {
      table.setRows([]);
      pagerHost.replaceChildren(el('p', { class: 'notice notice--error', role: 'alert' }, error instanceof Error ? error.message : String(error)));
    }
  };
  await load();
  root.appendChild(card('Registros', el('div', null,
    el('div', { class: 'form-grid form-grid--inline' },
      formField('Actor', subject),
      formField('Decision', decision),
      el('div', { class: 'form-actions' }, button('Filtrar', () => { offset = 0; void load(); }, { variant: 'secondary' })),
    ),
    table.element,
    pagerHost,
  ), { subtitle: 'El servidor M-31 aplica el filtro por proyecto y permisos.' }));
  return root;
}
