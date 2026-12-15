/** M-32.10 - CI/CD M-30: pipelines, quality gates, artefactos, politicas y proveedores. */
import {
  badge, card, DataTable, emptyState, errorState, el, formatDate, jsonDetails,
  kvGrid, pageHeader, statCard,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

export async function renderPipelines(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('CI/CD', 'Pipelines M-30. Los proveedores remotos solo se muestran verificados si existe evidencia remota.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar pipelines.'));
    return root;
  }
  const { id } = current;
  let pipelines: Array<Record<string, unknown>>;
  let providers: Array<Record<string, unknown>>;
  let policies: Array<Record<string, unknown>>;
  try {
    [pipelines, providers, policies] = await Promise.all([
      records(await ctx.client.pipelines(id, { limit: 100 })),
      records(await ctx.client.pipelineProviders(id)),
      records(await ctx.client.pipelinePolicies(id)),
    ]);
  } catch (error) {
    root.appendChild(errorState(error, () => ctx.refresh()));
    return root;
  }
  const verified = providers.filter((p) => p.verified_remote === true).length;
  root.appendChild(el('section', { class: 'stat-grid', 'aria-label': 'Resumen CI/CD' },
    statCard('Pipelines', String(pipelines.length), 'persistidos M-30'),
    statCard('Politicas', String(policies.length), 'quality gates declarados'),
    statCard('Proveedores', String(providers.length), `${verified} remotos verificados`, verified > 0 ? 'pass' : 'warn'),
    statCard('Ejecucion local', providers.find((p) => p.provider_id === 'local') ? 'DISPONIBLE' : 'NO DISPONIBLE', 'M-30', 'neutral'),
  ));

  const detailHost = el('div', { class: 'detail-host' });
  const table = new DataTable<Record<string, unknown>>([
    { key: 'execution_id', label: 'Pipeline', render: (r) => el('code', null, text(r.execution_id)), sortValue: (r) => text(r.execution_id) },
    { key: 'status', label: 'Estado', render: (r) => badge(text(r.result_status ?? r.status)), sortValue: (r) => text(r.result_status ?? r.status) },
    { key: 'event_type', label: 'Evento', render: (r) => text(r.event_type) },
    { key: 'provider', label: 'Proveedor', render: (r) => el('span', null, badge(text(r.provider)), text(r.provider) !== 'local' ? el('small', { class: 'muted' }, 'remote not verified') : el('small', { class: 'muted' }, 'local')) },
    { key: 'policy_id', label: 'Politica', render: (r) => text(r.policy_id) },
    { key: 'attempt', label: 'Intento', render: (r) => text(r.attempt) },
    { key: 'started_at', label: 'Inicio', render: (r) => formatDate(r.started_at), sortValue: (r) => text(r.started_at) },
  ], pipelines, {
    caption: 'Pipelines M-30',
    searchable: true,
    emptyMessage: 'Sin pipelines. Inicia una ejecucion desde Ejecuciones.',
    onRowClick: (row) => { void openPipelineDetail(detailHost, ctx, text(row.execution_id)); },
    rowKey: (r) => text(r.execution_id),
  });
  root.appendChild(card('Pipelines', table.element, {
    subtitle: 'Local vs remoto: los remotos no se declaran conectados sin run ID/URL/artefactos.',
  }));
  root.appendChild(detailHost);

  root.appendChild(el('div', { class: 'split-grid' },
    card('Proveedores', providers.length
      ? el('ul', { class: 'status-list' }, ...providers.map((p) => el('li', null,
        el('span', null, text(p.display_name ?? p.provider_id)),
        badge(text(p.readiness)),
        badge(p.verified_remote ? 'VERIFIED REMOTE' : 'REMOTE NOT VERIFIED'),
        el('span', { class: 'muted' }, text(p.notes)),
      )))
      : emptyState('Sin proveedores', 'M-30 no expone proveedores.'),
    { actions: jsonDetails(providers, 'Ver descriptores') }),
    card('Politicas', policies.length
      ? el('ul', { class: 'status-list' }, ...policies.map((p) => el('li', null,
        el('code', null, text(p.policy_id)), el('span', null, text(p.name)), badge(p.enabled ? 'ENABLED' : 'DISABLED'),
        el('span', { class: 'muted' }, `gate ${text((p.quality_gate as Record<string, unknown>)?.gate_id)}`),
      )))
      : emptyState('Sin politicas', 'M-30 no expone politicas para este proyecto.'),
    { actions: jsonDetails(policies, 'Ver politicas') }),
  ));
  return root;
}

async function openPipelineDetail(host: HTMLElement, ctx: ViewContext, executionId: string): Promise<void> {
  const id = ctx.session.activeProjectId!;
  host.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, `Cargando pipeline ${executionId}...`));
  try {
    const [pipeline, result, artifacts] = await Promise.all([
      ctx.client.pipeline(id, executionId),
      ctx.client.pipelineResult(id, executionId),
      ctx.client.pipelineArtifacts(id, executionId),
    ]);
    const artifactTable = new DataTable<Record<string, unknown>>([
      { key: 'type', label: 'Tipo', render: (r) => text(r.type) },
      { key: 'path', label: 'Ruta', render: (r) => el('span', { class: 'path' }, text(r.path)) },
      { key: 'exists', label: 'Existe', render: (r) => badge(r.exists ? 'EXISTS' : 'MISSING') },
      { key: 'size_bytes', label: 'Bytes', render: (r) => text(r.size_bytes, '0') },
      { key: 'sha256', label: 'SHA-256', render: (r) => text(r.sha256, '-') },
    ], records(artifacts), { caption: 'Artefactos del pipeline', searchable: true, emptyMessage: 'Sin artefactos' });
    host.replaceChildren(card(`Pipeline ${executionId}`, el('div', null,
      el('div', { class: 'detail-actions' }, el('button', { class: 'btn btn--ghost', onclick: () => host.replaceChildren() }, 'Cerrar detalle')),
      el('div', { class: 'split-grid' },
        card('Ejecucion', kvGrid(pipeline)),
        card('Quality gate', el('div', null,
          kvGrid({
            status: text(result.quality_gate),
            reason: text(result.recommendation),
            exit_code: text(result.exit_code),
          }),
          jsonDetails(result.quality_gate, 'Ver gate completo'),
        ), { actions: badge(text((result.quality_gate as Record<string, unknown>)?.status ?? result.status)) }),
      ),
      card('Resultado M-30', jsonDetails(result, 'Ver resultado completo')),
      card('Artefactos', artifactTable.element),
    ), { subtitle: 'Un pipeline local no demuestra integracion remota.' }));
  } catch (error) {
    host.replaceChildren(errorState(error, () => { void openPipelineDetail(host, ctx, executionId); }));
  }
}
