/** M-32.11 - Aprobaciones humanas M-26/M-30. */
import {
  badge, button, card, confirmAction, DataTable, emptyState, errorState, el,
  formField, input, kvGrid, pageHeader, select, textarea, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

export async function renderApprovals(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Aprobaciones', 'Solicitudes humanas de M-26/M-30. Una aprobacion autoriza solo la accion solicitada.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar aprobaciones.'));
    return root;
  }
  const { id } = current;
  const selectedStatus = new URLSearchParams(window.location.search).get('approval_status') ?? '';
  const statusFilter = select([
    { value: '', label: 'Todas' },
    { value: 'PENDING', label: 'PENDING' },
    { value: 'APPROVED', label: 'APPROVED' },
    { value: 'REJECTED', label: 'REJECTED' },
    { value: 'EXPIRED', label: 'EXPIRED' },
    { value: 'CONSUMED', label: 'CONSUMED' },
  ], { value: selectedStatus });
  let approvals: Array<Record<string, unknown>>;
  try {
    approvals = records(await ctx.client.approvals(id, { status: selectedStatus || undefined }));
    if (ctx.session.can('security:read')) {
      try {
        const admin = records(await ctx.client.adminApprovals({ status: selectedStatus || undefined }))
          .filter((a) => ctx.session.principal?.projects === '*' || (a.project_id !== 'GLOBAL' && (ctx.session.principal?.projects as string[] | undefined)?.includes(text(a.project_id))))
          .map((a) => ({
            ...a,
            source: 'M34',
            action: a.operation,
            scope: a.project_id,
            approver: a.resolved_by,
            created_at: a.requested_at,
            reason: (a.payload_summary as Record<string, unknown> | undefined)?.reason ?? 'Operacion administrativa',
          }));
        approvals = [...approvals, ...admin];
        approvals.sort((a, b) => text(b.created_at).localeCompare(text(a.created_at)));
      } catch {
        // M-34 puede no estar configurado en este deployment; las aprobaciones
        // de M-26/M-30 siguen siendo la fuente real disponible.
      }
    }
  } catch (error) { root.appendChild(errorState(error, () => ctx.refresh())); return root; }
  const pending = approvals.filter((a) => text(a.status) === 'PENDING').length;
  root.appendChild(el('p', { class: 'notice' },
    'Una aprobacion NO equivale a publicacion externa: no hay adaptador remoto habilitado y el Dashboard no envia nada. ',
    el('strong', null, `${pending} pendiente(s).`),
  ));

  const detailHost = el('div', { class: 'detail-host' });
  const table = new DataTable<Record<string, unknown>>([
    { key: 'approval_id', label: 'Aprobacion', render: (r) => el('code', null, text(r.approval_id)), sortValue: (r) => text(r.approval_id) },
    { key: 'source', label: 'Origen', render: (r) => badge(text(r.source)) },
    { key: 'action', label: 'Operacion', render: (r) => text(r.action) },
    { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)), sortValue: (r) => text(r.status) },
    { key: 'risk', label: 'Riesgo', render: (r) => text(r.risk, 'n/d') },
    { key: 'requested_by', label: 'Solicitante', render: (r) => text(r.requested_by) },
    { key: 'approver', label: 'Aprobador', render: (r) => text(r.approver, 'sin resolver') },
    { key: 'created_at', label: 'Creada', render: (r) => text(r.created_at), sortValue: (r) => text(r.created_at) },
  ], approvals, {
    caption: 'Aprobaciones del proyecto',
    searchable: true,
    emptyMessage: 'Sin aprobaciones solicitadas.',
    onRowClick: (row) => openApprovalDetail(detailHost, ctx, row),
    rowKey: (r) => text(r.approval_id),
  });
  root.appendChild(card('Solicitudes e historial', el('div', null,
    el('div', { class: 'form-grid form-grid--inline' },
      formField('Estado', statusFilter),
      el('div', { class: 'form-actions' }, button('Filtrar', () => {
        const params = new URLSearchParams(window.location.search);
        if (statusFilter.value) params.set('approval_status', statusFilter.value);
        else params.delete('approval_status');
        const qs = params.toString();
        window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`);
        ctx.refresh();
      }, { variant: 'secondary' })),
    ),
    table.element,
  )));
  root.appendChild(detailHost);
  return root;
}

function openApprovalDetail(host: HTMLElement, ctx: ViewContext, approval: Record<string, unknown>): void {
  const reason = textarea({ placeholder: 'Motivo de la decision', rows: 2 });
  const decision = select([
    { value: 'true', label: 'Aprobar' },
    { value: 'false', label: 'Rechazar' },
  ]);
  const source = text(approval.source);
  const canResolve = source === 'M34' ? ctx.session.can('approvals:admin') : ctx.session.can('approval:resolve');
  const submit = canResolve
    ? button('Registrar decision', async () => {
      if (reason.value.trim().length < 3) { toast('El motivo es obligatorio', 'error'); return; }
      if (!confirmAction(`${decision.value === 'true' ? 'Aprobar' : 'Rechazar'} ${text(approval.action)}? La decision queda auditada.`)) return;
      if (submit instanceof HTMLButtonElement) submit.disabled = true;
      try {
        const body = { approved: decision.value === 'true', reason: reason.value.trim() };
        const resolved = source === 'M34'
          ? await ctx.client.resolveAdminApproval(text(approval.approval_id), body)
          : source === 'PIPELINE'
            ? await ctx.client.resolvePipelineApproval(ctx.session.activeProjectId!, text(approval.approval_id), body)
            : await ctx.client.resolveMissionApproval(
              ctx.session.activeProjectId!, text(approval.mission_id), text(approval.approval_id), body,
            );
        toast(`Aprobacion ${text(resolved.status)}`, 'success');
        ctx.refresh();
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error');
      } finally { if (submit instanceof HTMLButtonElement) submit.disabled = false; }
    }, { variant: 'primary' })
    : el('p', { class: 'muted' }, source === 'M34'
      ? 'La sesion no tiene permiso approvals:admin; solo puede consultar.'
      : 'La sesion no tiene permiso approval:resolve; solo puede consultar.');
  host.replaceChildren(card(`Aprobacion ${text(approval.approval_id)}`, el('div', null,
    el('div', { class: 'detail-actions' }, button('Cerrar', () => host.replaceChildren(), { variant: 'ghost' })),
    kvGrid(approval),
    ctx.session.can('approval:resolve')
      ? el('div', { class: 'form-grid' }, formField('Decision', decision), formField('Motivo', reason), el('div', { class: 'form-actions' }, submit))
      : submit,
  ), { actions: badge(text(approval.status)) }));
}
