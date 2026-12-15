/** M-32.2 - Proyectos autorizados, salud, actividad y cambio de proyecto. */
import {
  badge, button, card, confirmAction, DataTable, emptyState, errorState, el,
  formField, formatDate, input, jsonDetails, kvGrid, pageHeader, statCard,
  textarea, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

export async function renderProjects(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Proyectos', 'Solo se muestran los proyectos autorizados para esta API key.'));
  const projects = ctx.session.projects;
  if (projects.length === 0) {
    root.appendChild(emptyState('Sin proyectos autorizados', 'La key no tiene proyectos asignados. La API no devuelve datos de otros proyectos.'));
  }
  if (ctx.session.can('project:manage')) {
    const projectId = input({ placeholder: 'PROJ-NUEVO' });
    const name = input({ placeholder: 'Nombre del proyecto' });
    const description = textarea({ rows: 2, placeholder: 'Descripcion' });
    root.appendChild(card('Crear proyecto', el('div', { class: 'form-grid' },
      formField('Project ID', projectId, 'Identificador estable; no se puede reutilizar si ya existe.'),
      formField('Nombre', name),
      formField('Descripcion', description),
      el('div', { class: 'form-actions' }, button('Crear proyecto', async () => {
        try {
          await ctx.client.createProject({ project_id: projectId.value.trim(), name: name.value.trim(), description: description.value });
          await ctx.session.refreshProjects();
          toast('Proyecto creado', 'success');
          ctx.refresh();
        } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
      }, { variant: 'primary' })),
    ), { subtitle: 'Se apoya en M-10 y en un binding dinamico de la API; no se duplica el modelo de proyecto.' }));
  }

  const table = new DataTable<Record<string, unknown>>([
    { key: 'project_id', label: 'Proyecto', render: (r) => el('code', null, text(r.project_id)), sortValue: (r) => text(r.project_id) },
    { key: 'name', label: 'Nombre', render: (r) => text(r.name), sortValue: (r) => text(r.name) },
    { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
    { key: 'repository', label: 'Repositorio', render: (r) => text(r.repository) },
    {
      key: 'active', label: 'Activo', render: (r) => (r.project_id === ctx.session.activeProjectId ? badge('ACTIVO') : ''),
      sortValue: (r) => (r.project_id === ctx.session.activeProjectId ? '0' : '1'),
    },
    {
      key: 'actions', label: 'Acciones', render: (r) => el('div', { class: 'button-row' },
        button('Activar', () => {
          ctx.session.setActiveProject(String(r.project_id));
          ctx.refresh();
        }, { variant: 'ghost', disabled: r.project_id === ctx.session.activeProjectId }),
        ctx.session.can('project:manage') ? button('Editar', async () => {
          const name = window.prompt('Nuevo nombre del proyecto:', text(r.name));
          if (!name) return;
          try { await ctx.client.updateProject(text(r.project_id), { name }); await ctx.session.refreshProjects(); toast('Proyecto actualizado', 'success'); ctx.refresh(); }
          catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
        }, { variant: 'ghost' }) : null,
        ctx.session.can('project:manage') ? button('Archivar', async () => {
          if (!confirmAction(`Archivar ${text(r.project_id)}? Se conserva todo su historial.`)) return;
          try { await ctx.client.archiveProject(text(r.project_id)); await ctx.session.refreshProjects(); toast('Proyecto archivado', 'success'); ctx.refresh(); }
          catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
        }, { variant: 'danger' }) : null,
      ),
    },
  ], projects as unknown as Array<Record<string, unknown>>, {
    caption: 'Proyectos autorizados',
    searchable: true,
    emptyMessage: 'Sin proyectos',
    rowKey: (r) => text(r.project_id),
  });
  root.appendChild(card('Proyectos autorizados', table.element, {
    subtitle: `${projects.length} proyecto(s) visible(s) para esta sesion`,
  }));

  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Activa un proyecto para consultar su detalle.'));
    return root;
  }

  const detailHost = el('div', { class: 'detail-host' });
  root.appendChild(detailHost);
  detailHost.appendChild(el('div', { class: 'state state--loading', role: 'status' }, 'Cargando detalle del proyecto...'));
  try {
    const [detail, status, health] = await Promise.all([
      ctx.client.project(current.id),
      ctx.client.projectStatus(current.id),
      ctx.client.projectHealth(current.id),
    ]);
    detailHost.replaceChildren();
    const projectRecord = (detail.project ?? {}) as Record<string, unknown>;
    const config = (detail.configuration ?? {}) as Record<string, unknown>;
    const stores = (detail.stores ?? {}) as Record<string, unknown>;
    const checks = records(health.checks);
    detailHost.appendChild(card(`Proyecto activo: ${current.project.name}`, el('div', null,
      el('div', { class: 'stat-grid stat-grid--compact' },
        statCard('Project ID', text(projectRecord.project_id), text(projectRecord.repository)),
        statCard('Contexto M-10', projectRecord.context_available ? 'DISPONIBLE' : 'NO DISPONIBLE', '', projectRecord.context_available ? 'pass' : 'warn'),
        statCard('Pipeline M-30', status.pipeline_configured ? 'CONFIGURADO' : 'NO CONFIGURADO', '', status.pipeline_configured ? 'pass' : 'warn'),
        statCard('Salud M-29', text(health.overall), `${checks.length} checks`, checks.some((c) => c.status === 'UNAVAILABLE') ? 'fail' : checks.some((c) => c.status === 'DEGRADED') ? 'warn' : 'pass'),
      ),
      el('div', { class: 'split-grid' },
        card('Estado de actividad', kvGrid(status)),
        card('Configuracion permitida', el('div', null, kvGrid(config), el('h3', null, 'Stores'), kvGrid(stores))),
        card('Salud del proyecto', checks.length
          ? el('ul', { class: 'status-list' }, ...checks.map((check) => el('li', null,
            el('span', null, text(check.component)),
            badge(text(check.status)),
            el('span', { class: 'muted' }, text(check.observation)),
          )))
          : emptyState('Sin checks de salud', 'M-29 no devolvio checks.')),
        card('Detalle autorizado', jsonDetails(detail, 'Ver respuesta completa no sensible')),
      ),
    )));
  } catch (error) {
    detailHost.replaceChildren(errorState(error, () => ctx.refresh()));
  }
  return root;
}
