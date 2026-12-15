/** M-42.1 - Aplicaciones objetivo y entornos por proyecto. */
import {
  badge, button, card, confirmAction, DataTable, emptyState, errorState, el,
  formField, input, pageHeader, select, statCard, textarea, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

export async function renderApplications(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Aplicaciones y entornos', 'Aplicaciones objetivo y sus URLs por entorno, persistidas en el backend.'));
  const current = projectOrNull(ctx);
  if (!current) return emptyState('Sin proyecto activo', 'Selecciona un proyecto.');
  const id = current.id;
  let data: Record<string, any> = {};
  const load = async (): Promise<void> => {
    try { data = await ctx.client.visualCatalog(id); render(); }
    catch (error) { root.replaceChildren(errorState(error, () => { void load(); })); }
  };
  const canManage = ctx.session.can('catalog:manage');
  const appName = input({ placeholder: 'Nombre de la aplicacion' });
  const appUrl = input({ placeholder: 'https://app.example.com' });
  const appDescription = textarea({ rows: 2, placeholder: 'Descripcion' });
  const envApp = select([]);
  const envName = input({ placeholder: 'Nombre del entorno' });
  const envUrl = input({ placeholder: 'https://staging.example.com' });
  const render = (): void => {
    const applications = records(data.applications);
    const environments = records(data.environments);
    envApp.replaceChildren(...applications.filter((a) => a.status === 'ACTIVE').map((a) => new Option(text(a.name), text(a.application_id))));
    const appTable = new DataTable<Record<string, unknown>>([
      { key: 'name', label: 'Aplicacion', render: (r) => text(r.name), sortValue: (r) => text(r.name) },
      { key: 'base_url', label: 'URL base', render: (r) => text(r.base_url, '-') },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
      { key: 'environments', label: 'Entornos', render: (r) => String(environments.filter((e) => e.application_id === r.application_id).length) },
      { key: 'updated_at', label: 'Actualizada', render: (r) => text(r.updated_at) },
      { key: 'actions', label: 'Acciones', render: (r) => canManage && r.status === 'ACTIVE'
        ? el('div', { class: 'button-row' },
          button('Editar', () => { appName.value = text(r.name); appUrl.value = text(r.base_url, ''); appDescription.value = text(r.description, ''); appName.dataset.editId = text(r.application_id); }, { variant: 'ghost' }),
          button('Archivar', async () => {
            if (!confirmAction(`Archivar ${text(r.name)}? Sus entornos se desactivaran.`)) return;
            try { await ctx.client.archiveApplication(id, text(r.application_id)); toast('Aplicacion archivada', 'success'); await load(); }
            catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'danger' }))
        : el('span', { class: 'muted' }, canManage ? text(r.status) : 'solo lectura') },
    ], applications, { caption: 'Aplicaciones objetivo', searchable: true, emptyMessage: 'Sin aplicaciones registradas.' });
    const envTable = new DataTable<Record<string, unknown>>([
      { key: 'name', label: 'Entorno', render: (r) => text(r.name), sortValue: (r) => text(r.name) },
      { key: 'application_id', label: 'Aplicacion', render: (r) => text(applications.find((a) => a.application_id === r.application_id)?.name ?? r.application_id) },
      { key: 'base_url', label: 'URL', render: (r) => text(r.base_url, '-') },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
      { key: 'actions', label: 'Acciones', render: (r) => canManage
        ? button(r.status === 'ACTIVE' ? 'Desactivar' : 'Activar', async () => {
          try { await ctx.client.toggleEnvironment(id, text(r.environment_id), r.status !== 'ACTIVE'); toast('Entorno actualizado', 'success'); await load(); }
          catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
        }, { variant: 'ghost' })
        : el('span', { class: 'muted' }, 'solo lectura') },
    ], environments, { caption: 'Entornos', searchable: true, emptyMessage: 'Sin entornos registrados.' });
    root.replaceChildren(
      pageHeader('Aplicaciones y entornos', 'Aplicaciones objetivo y sus URLs por entorno, persistidas en el backend.'),
      el('section', { class: 'stat-grid' },
        statCard('Aplicaciones activas', String(applications.filter((a) => a.status === 'ACTIVE').length), `${applications.length} totales`),
        statCard('Entornos activos', String(environments.filter((e) => e.status === 'ACTIVE').length), `${environments.length} totales`),
        statCard('Proyecto', current.project.project_id, current.project.name),
      ),
      el('div', { class: 'split-grid' },
        card('Nueva / editar aplicacion', el('div', { class: 'form-grid' },
          formField('Nombre de aplicacion', appName), formField('URL base', appUrl), formField('Descripcion', appDescription),
          el('div', { class: 'form-actions' }, canManage ? button('Guardar aplicacion', async () => {
            try {
              await ctx.client.upsertApplication(id, { name: appName.value, base_url: appUrl.value, description: appDescription.value, ...(appName.dataset.editId ? { application_id: appName.dataset.editId } : {}) });
              delete appName.dataset.editId;
              appName.value = ''; appUrl.value = ''; appDescription.value = '';
              toast('Aplicacion guardada', 'success'); await load();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'primary' }) : el('span', { class: 'muted' }, 'Requiere catalog:manage')),
        ), { subtitle: 'No se aceptan credenciales: solo URLs y descripcion.' }),
        card('Nuevo / editar entorno', el('div', { class: 'form-grid' },
          formField('Aplicacion', envApp), formField('Nombre de entorno', envName), formField('URL del entorno', envUrl),
          el('div', { class: 'form-actions' }, canManage ? button('Guardar entorno', async () => {
            try {
              await ctx.client.upsertEnvironment(id, { application_id: envApp.value, name: envName.value, base_url: envUrl.value });
              envName.value = ''; envUrl.value = '';
              toast('Entorno guardado', 'success'); await load();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'primary' }) : el('span', { class: 'muted' }, 'Requiere catalog:manage')),
        ), { subtitle: 'URLs por entorno; secretos deben ir por el vault de integraciones.' }),
      ),
      card('Aplicaciones', appTable.element),
      card('Entornos', envTable.element),
    );
  };
  await load();
  return root;
}
