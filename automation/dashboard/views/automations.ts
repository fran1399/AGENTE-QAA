/** M-32.5 - Automatizaciones M-20/M-28: versiones, validaciones, ejecucion y mantenimiento. */
import {
  badge, button, card, confirmAction, DataTable, emptyState, errorState, el,
  formatDate, formField, input, jsonDetails, kvGrid, pageHeader, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

export async function renderAutomations(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Automatizaciones', 'Automatizaciones generadas por M-28 y registradas por M-20.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar automatizaciones.'));
    return root;
  }
  const { id } = current;

  const actionsHost = el('div', { class: 'split-grid' });
  if (ctx.session.can('automation:generate')) {
    const designId = input({ placeholder: 'DSN-... (id de diseno M-28)' });
    const targetUrl = input({ placeholder: 'http://127.0.0.1:4173/ (opcional)' });
    const submit = button('Solicitar generacion', async () => {
      if (!designId.value.trim()) { toast('design_id es obligatorio', 'error'); return; }
      submit.disabled = true;
      try {
        const generated = await ctx.client.generateAutomation(id, {
          design_id: designId.value.trim(),
          ...(targetUrl.value ? { target_url: targetUrl.value } : {}),
        });
        toast(`Automatizacion generada: ${text(generated.automation_id)} v${text(generated.version)}`, 'success');
        ctx.refresh();
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error');
      } finally { submit.disabled = false; }
    }, { variant: 'primary' });
    actionsHost.appendChild(card('Generar automatizacion', el('div', { class: 'form-grid' },
      formField('Design ID', designId, 'M-31 no expone un listado de disenos; usa el ID informado por el flujo M-28.'),
      formField('Target URL (opcional)', targetUrl),
      el('div', { class: 'form-actions' }, submit),
    ), { subtitle: 'Permiso automation:generate. La aprobacion READY sigue siendo humana.' }));
  }
  if (ctx.session.can('automation:maintenance')) {
    const resultHost = el('div');
    actionsHost.appendChild(card('Mantenimiento', el('div', null,
      button('Escanear mantenimiento', async () => {
        try {
          const result = await ctx.client.maintenance(id);
          resultHost.replaceChildren(jsonDetails(result, 'Ver resultado de mantenimiento'));
          toast('Mantenimiento ejecutado', 'success');
        } catch (error) {
          toast(error instanceof Error ? error.message : String(error), 'error');
        }
      }, { variant: 'secondary' }),
      resultHost,
    ), { subtitle: 'M-28 detecta obsolescencia, duplicados y fallas recurrentes; no modifica estados sin aprobacion.' }));
  }
  if (actionsHost.childElementCount > 0) root.appendChild(actionsHost);

  let automations: Array<Record<string, unknown>>;
  try { automations = records(await ctx.client.automations(id, { limit: 100 })); }
  catch (error) { root.appendChild(errorState(error, () => ctx.refresh())); return root; }

  const detailHost = el('div', { class: 'detail-host', id: 'automation-detail' });
  const table = new DataTable<Record<string, unknown>>([
    { key: 'automation_id', label: 'Automatizacion', render: (r) => el('code', null, text(r.automation_id)), sortValue: (r) => text(r.automation_id) },
    { key: 'title', label: 'Titulo', render: (r) => text(r.title), sortValue: (r) => text(r.title) },
    { key: 'state', label: 'Estado', render: (r) => badge(text(r.state)), sortValue: (r) => text(r.state) },
    { key: 'current_version', label: 'Version', render: (r) => `v${text(r.current_version)}` },
    { key: 'latest_validation', label: 'Validacion', render: (r) => text(r.latest_validation, 'sin datos') },
    { key: 'last_execution', label: 'Ultima ejecucion', render: (r) => text(r.last_execution, 'sin datos') },
    {
      key: 'actions', label: 'Acciones', render: (r) => el('div', { class: 'button-row' },
        button('Detalle', () => { void openAutomationDetail(detailHost, ctx, text(r.automation_id)); }, { variant: 'ghost' }),
        ctx.session.can('automation:validate')
          ? button('Validar', async () => {
            try {
              const result = await ctx.client.validateAutomation(id, text(r.automation_id), {});
              toast(`Validacion: ${text(result.state)}`, 'success');
              ctx.refresh();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'ghost' })
          : null,
        ctx.session.can('automation:execute')
          ? button('Ejecutar', async () => {
            if (!confirmAction(`Ejecutar la automatizacion ${text(r.automation_id)}? Se lanzara el runner real.`)) return;
            try {
              const result = await ctx.client.executeAutomation(id, text(r.automation_id), {});
              toast(`Ejecucion: ${text(result.status)}`, 'success');
              ctx.refresh();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'ghost' })
          : null,
        ctx.session.can('automation:approve') && text(r.state) === 'VALIDATED'
          ? button('READY', async () => {
            if (!confirmAction('Aprobar READY como aprobador humano? La API registra tu subject.')) return;
            try {
              const result = await ctx.client.readyAutomation(id, text(r.automation_id), { version: r.current_version });
              toast(`Estado: ${text(result.state)}`, 'success');
              ctx.refresh();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'primary' })
          : null,
      ),
    },
  ], automations, {
    caption: 'Automatizaciones del proyecto',
    searchable: true,
    emptyMessage: 'Sin automatizaciones. Genera una desde un diseno M-28 si tienes permiso.',
    rowKey: (r) => text(r.automation_id),
  });
  root.appendChild(card('Automatizaciones', table.element));
  root.appendChild(detailHost);
  return root;
}

async function openAutomationDetail(host: HTMLElement, ctx: ViewContext, automationId: string): Promise<void> {
  const id = ctx.session.activeProjectId!;
  host.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, `Cargando ${automationId}...`));
  try {
    const [automation, versions, validations] = await Promise.all([
      ctx.client.automation(id, automationId),
      ctx.client.automationVersions(id, automationId),
      ctx.client.automationValidations(id, automationId),
    ]);
    const versionTable = new DataTable<Record<string, unknown>>([
      { key: 'version', label: 'Version', render: (r) => `v${text(r.version)}` },
      { key: 'state', label: 'Estado', render: (r) => badge(text(r.state)) },
      { key: 'approved_by', label: 'Aprobado por', render: (r) => text(r.approved_by, 'sin aprobacion') },
      { key: 'created_at', label: 'Creada', render: (r) => formatDate(r.created_at) },
    ], records(versions), { caption: 'Versiones', searchable: false, emptyMessage: 'Sin versiones' });
    const validationTable = new DataTable<Record<string, unknown>>([
      { key: 'validation_id', label: 'Validacion', render: (r) => el('code', null, text(r.validation_id)) },
      { key: 'version', label: 'Version', render: (r) => `v${text(r.version)}` },
      { key: 'state', label: 'Estado', render: (r) => badge(text(r.state)) },
      { key: 'validated_at', label: 'Fecha', render: (r) => formatDate(r.validated_at) },
      { key: 'issues', label: 'Issues', render: (r) => String(((r.issues as unknown[]) ?? []).length) },
    ], records(validations), { caption: 'Validaciones', searchable: false, emptyMessage: 'Sin validaciones' });
    host.replaceChildren(card(`Automatizacion ${automationId}`, el('div', null,
      el('div', { class: 'detail-actions' }, button('Cerrar detalle', () => host.replaceChildren(), { variant: 'ghost' })),
      kvGrid({
        title: automation.title,
        state: automation.state,
        current_version: automation.current_version,
        latest_validation: automation.latest_validation,
        last_execution: automation.last_execution,
      }),
      card('Versiones', versionTable.element),
      card('Validaciones', validationTable.element),
      card('Detalle completo', jsonDetails(automation, 'Ver JSON')),
    ), { actions: badge(text(automation.state)) }));
  } catch (error) {
    host.replaceChildren(errorState(error, () => { void openAutomationDetail(host, ctx, automationId); }));
  }
}
