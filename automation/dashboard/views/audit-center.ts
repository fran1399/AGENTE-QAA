/** M-37 - Centro de auditoria: inventario, integridad, paquetes, controles y retencion. */
import {
  badge, button, card, DataTable, emptyState, el, errorState, formField, input, jsonDetails,
  kvGrid, pageHeader, select, statCard, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

export async function renderAuditCenter(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Centro de auditoria', 'Evidencia verificable, paquetes exportables y controles de cumplimiento. Un hash no es una firma digital.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para auditar.'));
    return root;
  }
  const id = current.id;
  let inventory: Record<string, any> = {};
  let packages: Array<Record<string, unknown>> = [];
  let controls: Array<Record<string, unknown>> = [];
  let retention: Record<string, any> = {};
  let chain: Record<string, any> = {};
  let access: Array<Record<string, unknown>> = [];
  const stats = el('div');
  const packagesHost = el('div');
  const controlsHost = el('div');
  const retentionHost = el('div');
  const detailHost = el('div', { class: 'detail-host' });

  const load = async (): Promise<void> => {
    try {
      [inventory, packages, controls, retention, chain, access] = await Promise.all([
        ctx.client.auditInventory(id) as Promise<Record<string, any>>,
        ctx.client.auditPackages(id) as Promise<Array<Record<string, unknown>>>,
        ctx.client.auditControls(id) as Promise<Array<Record<string, unknown>>>,
        ctx.client.auditRetention(id) as Promise<Record<string, any>>,
        ctx.client.auditChain(id) as Promise<Record<string, any>>,
        ctx.client.auditAccessLog(id) as Promise<Array<Record<string, unknown>>>,
      ]);
      const counts = (inventory.counts ?? {}) as Record<string, number>;
      stats.replaceChildren(el('section', { class: 'stat-grid', 'aria-label': 'Resumen de auditoria' },
        statCard('Evidencias', text(inventory.evidence_total, '0'), `${text(counts.VERIFIED, '0')} verificadas`, 'neutral'),
        statCard('Faltantes', text(counts.MISSING, '0'), `${text(counts.MODIFIED, '0')} modificadas`, Number(counts.MISSING ?? 0) + Number(counts.MODIFIED ?? 0) > 0 ? 'fail' : 'pass'),
        statCard('Duplicadas', text(counts.DUPLICATE, '0'), `${text(counts.INCONSISTENT, '0')} inconsistentes`, Number(counts.DUPLICATE ?? 0) > 0 ? 'warn' : 'pass'),
        statCard('Cadena', chain.valid ? 'VALIDA' : 'INVALIDA', `${text(chain.entries, '0')} eventos`, chain.valid ? 'pass' : 'fail'),
        statCard('Paquetes', String(packages.length), 'generados', 'neutral'),
        statCard('Controles', String(controls.length), `${controls.filter((c) => c.status === 'GAP').length} brechas`, 'warn'),
      ));
      const packageTable = new DataTable<Record<string, unknown>>([
        { key: 'package_id', label: 'Paquete', render: (r) => el('code', null, text(r.package_id)), sortValue: (r) => text(r.package_id) },
        { key: 'title', label: 'Titulo', render: (r) => text(r.title) },
        { key: 'scope', label: 'Alcance', render: (r) => `${text((r.scope as Record<string, unknown>)?.kind)} ${text((r.scope as Record<string, unknown>)?.value, '')}` },
        { key: 'created_at', label: 'Creado', render: (r) => text(r.created_at), sortValue: (r) => text(r.created_at) },
        { key: 'manifest', label: 'Manifiesto', render: (r) => el('code', null, text((r.integrity as Record<string, unknown>)?.manifest_sha256).slice(0, 16)) },
        { key: 'actions', label: 'Acciones', render: (r) => el('div', { class: 'button-row' },
          button('Detalle', () => { void ctx.client.auditPackage(id, text(r.package_id)).then((pkg) => detailHost.replaceChildren(card(`Paquete ${text(r.package_id)}`, jsonDetails(pkg, 'Ver paquete completo')))); }, { variant: 'ghost' }),
          ctx.session.can('audit:export') ? button('Export JSON', async () => { const out = await ctx.client.exportAuditPackage(id, text(r.package_id), 'json'); detailHost.replaceChildren(card(`Export ${text(r.package_id)}`, el('pre', { class: 'code-block' }, text(out.content)))); }, { variant: 'ghost' }) : null,
          ctx.session.can('audit:export') ? button('Export MD', async () => { const out = await ctx.client.exportAuditPackage(id, text(r.package_id), 'markdown'); detailHost.replaceChildren(card(`Export ${text(r.package_id)}`, el('pre', { class: 'code-block' }, text(out.content)))); }, { variant: 'ghost' }) : null,
        ) },
      ], packages, { caption: 'Paquetes de auditoria', searchable: true, emptyMessage: 'Sin paquetes generados.' });
      packagesHost.replaceChildren(card('Paquetes', packageTable.element));

      const controlTable = new DataTable<Record<string, unknown>>([
        { key: 'framework', label: 'Marco', render: (r) => badge(text(r.framework)), sortValue: (r) => text(r.framework) },
        { key: 'title', label: 'Control', render: (r) => text(r.title) },
        { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)), sortValue: (r) => text(r.status) },
        { key: 'owner', label: 'Responsable', render: (r) => text(r.owner, 'sin asignar') },
        { key: 'gap', label: 'Brecha', render: (r) => ((r.gap as unknown[]) ?? []).join(', ') || 'ninguna' },
        { key: 'recommendation', label: 'Recomendacion', render: (r) => text(r.recommendation) },
      ], controls, {
        caption: 'Controles por marco', searchable: true, emptyMessage: 'Sin controles.',
        onRowClick: (row) => {
          const owner = input({ value: text(row.owner, '') });
          const status = select(['NOT_ASSESSED', 'GAP', 'EVIDENCE_AVAILABLE', 'ALIGNED_DOCUMENTED', 'AUDITED'].map((s) => ({ value: s, label: s })), { value: text(row.status) });
          const note = input({ placeholder: 'Nota de revision' });
          detailHost.replaceChildren(card(`Control ${text(row.control_id)}`, el('div', { class: 'form-grid' },
            kvGrid({ framework: row.framework, requirement: row.requirement, evidence_required: row.evidence_required, available: row.available, gap: row.gap }),
            formField('Responsable', owner), formField('Estado', status), formField('Nota', note),
            el('div', { class: 'form-actions' }, ctx.session.can('audit:controls')
              ? button('Actualizar control', async () => {
                try {
                  const updated = await ctx.client.updateAuditControl(id, text(row.control_id), { owner: owner.value, status: status.value, note: note.value });
                  toast(`Control ${text(updated.status)}`, 'success');
                  await load();
                } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
              }, { variant: 'primary' })
              : el('span', { class: 'muted' }, 'Sin permiso audit:controls')),
          ), { actions: badge(text(row.status)) }));
        },
      });
      controlsHost.replaceChildren(card('Controles y cumplimiento', el('div', null,
        el('p', { class: 'notice' }, 'Alineacion documental NO equivale a certificacion. Estados AUDITED requieren revision humana registrada.'),
        controlTable.element,
      )));

      const packageDays = input({ type: 'number', value: String(retention.policy?.package_days ?? 365) });
      const evidenceDays = input({ type: 'number', value: String(retention.policy?.evidence_days ?? 730) });
      const reason = input({ placeholder: 'Motivo del cambio' });
      retentionHost.replaceChildren(card('Retencion', el('div', null,
        kvGrid({ policy: retention.policy, status: retention.status }),
        ctx.session.can('audit:retention')
          ? el('div', { class: 'form-grid form-grid--inline' },
            formField('Dias paquetes', packageDays), formField('Dias evidencia', evidenceDays), formField('Motivo', reason),
            el('div', { class: 'form-actions' }, button('Actualizar retencion', async () => {
              try {
                await ctx.client.updateAuditRetention(id, { package_days: Number(packageDays.value), evidence_days: Number(evidenceDays.value), reason: reason.value });
                toast('Retencion actualizada', 'success');
                await load();
              } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
            }, { variant: 'primary' })),
          )
          : el('p', { class: 'muted' }, 'Sin permiso audit:retention.'),
      )));
    } catch (error) {
      root.appendChild(errorState(error, () => { void load(); }));
    }
  };

  const scopeKind = select(['project', 'mission', 'execution', 'period', 'requirement', 'evaluation', 'incident', 'release'].map((k) => ({ value: k, label: k })));
  const scopeValue = input({ placeholder: 'ID del alcance (vacio para project)' });
  const scopeFrom = input({ placeholder: 'from ISO (period)' });
  const scopeTo = input({ placeholder: 'to ISO (period)' });
  root.appendChild(el('div', { class: 'form-grid form-grid--inline' },
    formField('Alcance', scopeKind), formField('Valor', scopeValue), formField('Desde', scopeFrom), formField('Hasta', scopeTo),
    el('div', { class: 'form-actions' },
      button('Verificar integridad', async () => {
        try { const result = await ctx.client.auditVerify(id); toast(`Integridad: ${text(result.result)}`, 'success'); await load(); }
        catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
      }, { variant: 'secondary' }),
      ctx.session.can('audit:package') ? button('Generar paquete', async () => {
        try {
          const pkg = await ctx.client.createAuditPackage(id, { scope: {
            kind: scopeKind.value,
            ...(scopeValue.value ? { value: scopeValue.value } : {}),
            ...(scopeFrom.value ? { from: scopeFrom.value } : {}),
            ...(scopeTo.value ? { to: scopeTo.value } : {}),
          } });
          toast(`Paquete ${text(pkg.package_id)} generado`, 'success');
          await load();
        } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
      }, { variant: 'primary' }) : null,
    ),
  ));
  await load();
  root.appendChild(stats);
  root.appendChild(packagesHost);
  root.appendChild(detailHost);
  root.appendChild(controlsHost);
  root.appendChild(retentionHost);
  root.appendChild(card('Access log', jsonDetails(access, 'Ver accesos y exportaciones')));
  return root;
}
