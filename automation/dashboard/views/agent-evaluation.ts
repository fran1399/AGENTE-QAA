/** M-36 - Evaluacion de agentes y Skills: catalogo, datasets, runs, comparacion y mejoras. */
import {
  badge, button, card, confirmAction, DataTable, emptyState, errorState, el,
  formatDate, formField, input, jsonDetails, kvGrid, pageHeader, select, statCard,
  textarea, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

export async function renderAgentEvaluation(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Evaluacion de agentes', 'Datasets versionados, runs independientes, metricas, comparacion y mejoras controladas por M-34.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para evaluar agentes.'));
    return root;
  }
  const projectId = current.id;
  let catalog: Array<Record<string, unknown>> = [];
  const detailHost = el('div', { class: 'detail-host' });
  const summaryHost = el('div');
  const table = new DataTable<Record<string, unknown>>([
    { key: 'agent_id', label: 'Agente', render: (r) => el('code', null, text(r.agent_id)), sortValue: (r) => text(r.agent_id) },
    { key: 'work_types', label: 'Work types', render: (r) => ((r.work_types as unknown[]) ?? []).join(', ') || '-' },
    { key: 'skills', label: 'Skills', render: (r) => String(((r.skills as unknown[]) ?? []).length) },
    { key: 'versions', label: 'Versiones', render: (r) => String(((r.versions as unknown[]) ?? []).length) },
    { key: 'datasets', label: 'Datasets', render: (r) => String(((r.datasets as unknown[]) ?? []).length) },
    { key: 'runs', label: 'Runs', render: (r) => text(r.runs, '0') },
  ], catalog, {
    caption: 'Catalogo de agentes evaluables',
    searchable: true,
    emptyMessage: 'Sin agentes en el catalogo.',
    onRowClick: (row) => { void openAgent(row); },
    rowKey: (r) => text(r.agent_id),
  });
  const load = async (): Promise<void> => {
    try {
      catalog = records(await ctx.client.agentEvalCatalog(projectId));
      table.setRows(catalog);
      summaryHost.replaceChildren(el('section', { class: 'stat-grid', 'aria-label': 'Resumen de evaluacion' },
        statCard('Agentes', String(catalog.length), 'catalogo real'),
        statCard('Con version', String(catalog.filter((a) => ((a.versions as unknown[]) ?? []).length > 0).length), 'registrada'),
        statCard('Con runs', String(catalog.filter((a) => Number(a.runs ?? 0) > 0).length), 'evaluados'),
        statCard('Escritura', ctx.session.can('agent-eval:manage') ? 'HABILITADA' : 'SOLO LECTURA', 'segun M-34', ctx.session.can('agent-eval:manage') ? 'pass' : 'warn'),
      ));
    } catch (error) {
      root.appendChild(errorState(error, () => { void load(); }));
    }
  };

  const openAgent = async (row: Record<string, unknown>): Promise<void> => {
    const agentId = text(row.agent_id);
    detailHost.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, `Cargando ${agentId}...`));
    try {
      const [versions, datasets, runs, proposals] = await Promise.all([
        records(await ctx.client.agentEvalVersions(projectId, agentId)),
        records(await ctx.client.agentEvalDatasets(projectId, agentId)),
        records(await ctx.client.agentEvalRuns(projectId, agentId)),
        records(await ctx.client.agentEvalProposals(projectId, agentId)),
      ]);
      const versionTable = new DataTable<Record<string, unknown>>([
        { key: 'version', label: 'Version', render: (r) => `v${text(r.version)}`, sortValue: (r) => Number(r.version) },
        { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
        { key: 'skills', label: 'Skills', render: (r) => ((r.skills as unknown[]) ?? []).join(', ') },
        { key: 'created_at', label: 'Creada', render: (r) => formatDate(r.created_at) },
        { key: 'sha', label: 'SHA-256', render: (r) => el('code', null, text(r.instructions_sha256).slice(0, 16)) },
      ], versions, { caption: 'Versiones del agente', searchable: false, emptyMessage: 'Sin versiones registradas.' });
      const datasetTable = new DataTable<Record<string, unknown>>([
        { key: 'dataset_id', label: 'Dataset', render: (r) => el('code', null, text(r.dataset_id)) },
        { key: 'name', label: 'Nombre', render: (r) => text(r.name) },
        { key: 'version', label: 'Version', render: (r) => `v${text(r.version)}` },
        { key: 'cases', label: 'Casos', render: (r) => String(((r.cases as unknown[]) ?? []).length) },
        { key: 'created_by', label: 'Creador', render: (r) => text(r.created_by) },
      ], datasets, { caption: 'Datasets del agente', searchable: true, emptyMessage: 'Sin datasets.' });
      const runTable = new DataTable<Record<string, unknown>>([
        { key: 'run_id', label: 'Run', render: (r) => el('code', null, text(r.run_id)) },
        { key: 'agent_version', label: 'Version', render: (r) => `v${text(r.agent_version)}` },
        { key: 'dataset_id', label: 'Dataset', render: (r) => text(r.dataset_id) },
        { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
        { key: 'accuracy', label: 'Accuracy', render: (r) => text((r.metrics as Record<string, unknown>)?.accuracy, 'n/d') },
        { key: 'success_rate', label: 'Exito', render: (r) => text((r.metrics as Record<string, unknown>)?.success_rate, 'n/d') },
        { key: 'finished_at', label: 'Fecha', render: (r) => formatDate(r.finished_at) },
        { key: 'view', label: 'Detalle', render: (r) => button('Ver', () => { void showRun(text(r.run_id)); }, { variant: 'ghost' }) },
      ], runs, { caption: 'Runs de evaluacion', searchable: false, emptyMessage: 'Sin evaluaciones ejecutadas.', onRowClick: (r) => { void showRun(text(r.run_id)); } });
      const proposalTable = new DataTable<Record<string, unknown>>([
        { key: 'proposal_id', label: 'Propuesta', render: (r) => el('code', null, text(r.proposal_id)) },
        { key: 'base_version', label: 'Base', render: (r) => `v${text(r.base_version)}` },
        { key: 'candidate_version', label: 'Candidata', render: (r) => `v${text(r.candidate_version)}` },
        { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
        { key: 'recommendation', label: 'Recomendacion', render: (r) => badge(text(r.recommendation, 'n/d')) },
        { key: 'actions', label: 'Acciones', render: (r) => el('div', { class: 'button-row' },
          ctx.session.can('agent-eval:run') && text(r.status) === 'PROPOSED'
            ? button('Evaluar', () => { void evaluateProposal(text(r.proposal_id)); }, { variant: 'ghost' })
            : null,
          ctx.session.can('agent-eval:approve') && text(r.status) === 'EVALUATED'
            ? button('Aplicar', () => { void applyProposal(text(r.proposal_id)); }, { variant: 'primary' })
            : null,
          ctx.session.can('agent-eval:approve') && text(r.status) === 'APPLIED'
            ? button('Rollback', () => { void rollbackProposal(text(r.proposal_id)); }, { variant: 'danger' })
            : null,
        ) },
      ], proposals, { caption: 'Propuestas de mejora', searchable: true, emptyMessage: 'Sin propuestas.' });

      const versionOptions = versions.map((v) => ({ value: String(v.version), label: `v${text(v.version)} ${text(v.status)}` }));
      const datasetOptions = datasets.map((d) => ({ value: text(d.dataset_id), label: `${text(d.name)} v${text(d.version)}` }));
      const runDetailHost = el('div', { class: 'detail-host', id: 'run-detail' });
      const comparisonHost = el('div', { class: 'detail-host' });
      const historyHost = el('div', { class: 'detail-host' });
      const runVersion = select(versionOptions);
      const runDataset = select(datasetOptions);
      const compareFrom = select(versionOptions);
      const compareTo = select(versionOptions.slice().reverse());
      const compareDataset = select(datasetOptions);
      const proposalVersion = select(versionOptions);
      const proposalDataset = select(datasetOptions);
      const datasetName = input({ placeholder: 'Nombre del dataset' });
      const datasetCases = textarea({ rows: 8, placeholder: '[{"case_id":"C1","title":"...","kind":"POSITIVE","input":{},"expected":{"work_type":"DESIGN"},"acceptance_criteria":[]}]' });

      detailHost.replaceChildren(card(`Agente ${agentId}`, el('div', null,
        el('div', { class: 'detail-actions' }, button('Cerrar', () => detailHost.replaceChildren(), { variant: 'ghost' })),
        el('div', { class: 'split-grid' },
          card('Versiones', el('div', null,
            versionTable.element,
            ctx.session.can('agent-eval:manage')
              ? el('div', { class: 'form-actions' }, button('Registrar version actual', async () => {
                try {
                  await ctx.client.registerAgentVersion(projectId, { agent_id: agentId });
                  toast('Version registrada', 'success');
                  await openAgent(row);
                } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
              }, { variant: 'primary' }))
              : null,
          )),
          card('Datasets', el('div', null,
            datasetTable.element,
            ctx.session.can('agent-eval:manage')
              ? el('div', { class: 'form-grid' },
                formField('Nombre', datasetName),
                formField('Casos (JSON)', datasetCases),
                el('div', { class: 'form-actions' }, button('Crear dataset', async () => {
                  try {
                    const cases = JSON.parse(datasetCases.value) as unknown[];
                    await ctx.client.saveAgentEvalDataset(projectId, { name: datasetName.value, description: 'Dataset creado desde Dashboard', agent_id: agentId, cases });
                    toast('Dataset creado', 'success');
                    await openAgent(row);
                  } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
                }, { variant: 'primary' })),
              )
              : null,
          )),
        ),
        card('Ejecutar evaluacion', el('div', { class: 'form-grid form-grid--inline' },
          formField('Version', runVersion), formField('Dataset', runDataset),
          el('div', { class: 'form-actions' }, ctx.session.can('agent-eval:run')
            ? button('Ejecutar', async () => {
              try {
                const result = await ctx.client.createAgentEvalRun(projectId, { agent_id: agentId, version: Number(runVersion.value), dataset_id: runDataset.value });
                toast(`Run ${text(result.status)}: ${text(result.run_id)}`, 'success');
                await openAgent(row);
              } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
            }, { variant: 'primary' })
            : el('span', { class: 'muted' }, 'Sin permiso agent-eval:run')),
        )),
        card('Runs', el('div', null, runTable.element, runDetailHost)),
        card('Comparar versiones', el('div', null,
          el('div', { class: 'form-grid form-grid--inline' },
            formField('Desde', compareFrom), formField('Hasta', compareTo), formField('Dataset', compareDataset),
            el('div', { class: 'form-actions' }, button('Comparar', async () => {
              try {
                const result = await ctx.client.compareAgentEval(projectId, { agent_id: agentId, from_version: Number(compareFrom.value), to_version: Number(compareTo.value), dataset_id: compareDataset.value || undefined });
                comparisonHost.replaceChildren(card('Comparacion', el('div', null, kvGrid({ verdict: result.verdict, deltas: result.deltas }), jsonDetails(result, 'Ver comparacion completa'))));
              } catch (error) { comparisonHost.replaceChildren(errorState(error)); }
            }, { variant: 'secondary' })),
          ),
          comparisonHost,
        )),
        card('Historial y tendencia', el('div', null,
          button('Consultar historial', async () => {
            try {
              const result = await ctx.client.agentEvalHistory(projectId, agentId);
              historyHost.replaceChildren(card('Tendencia', el('div', null, kvGrid({ trend: result.trend }), jsonDetails(result, 'Ver historial'))));
            } catch (error) { historyHost.replaceChildren(errorState(error)); }
          }, { variant: 'ghost' }),
          historyHost,
        )),
        card('Propuestas de mejora', el('div', null,
          proposalTable.element,
          ctx.session.can('agent-eval:manage')
            ? el('div', { class: 'form-grid form-grid--inline' },
              formField('Version base', proposalVersion), formField('Dataset', proposalDataset),
              el('div', { class: 'form-actions' }, button('Crear propuesta', async () => {
                try {
                  await ctx.client.createAgentEvalProposal(projectId, { agent_id: agentId, version: Number(proposalVersion.value), dataset_id: proposalDataset.value });
                  toast('Propuesta creada', 'success');
                  await openAgent(row);
                } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
              }, { variant: 'primary' })),
            )
            : null,
        )),
      ), { actions: badge(ctx.session.can('agent-eval:manage') ? 'ADMIN' : 'READ') }));
    } catch (error) {
      detailHost.replaceChildren(errorState(error, () => { void openAgent(row); }));
    }
  };

  const showRun = async (runId: string): Promise<void> => {
    const host = detailHost.querySelector<HTMLElement>('#run-detail');
    if (!host) return;
    try {
      const run = await ctx.client.agentEvalRun(projectId, runId);
      const cases = new DataTable<Record<string, unknown>>([
        { key: 'case_id', label: 'Caso', render: (r) => el('code', null, text(r.case_id)) },
        { key: 'kind', label: 'Tipo', render: (r) => text(r.kind) },
        { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
        { key: 'observed', label: 'Observado', render: (r) => text(r.observed) },
        { key: 'failure_reasons', label: 'Razones', render: (r) => ((r.failure_reasons as unknown[]) ?? []).join(' · ') || '-' },
      ], records(run.case_results), { caption: `Casos del run ${runId}`, searchable: true, emptyMessage: 'Sin casos' });
      host.replaceChildren(card(`Run ${runId}`, el('div', null,
        kvGrid({ status: run.status, metrics: run.metrics, evaluator: run.evaluator }),
        cases.element,
        jsonDetails(run, 'Ver run completo'),
      ), { actions: badge(text(run.status)) }));
    } catch (error) { host.replaceChildren(errorState(error)); }
  };

  const evaluateProposal = async (proposalId: string): Promise<void> => {
    try {
      const result = await ctx.client.evaluateAgentEvalProposal(projectId, proposalId);
      toast(`Recomendacion: ${text(result.recommendation)}`, 'success');
      const row = catalog.find((a) => a.agent_id === (detailHost.querySelector('h2')?.textContent ?? '').replace('Agente ', ''));
      if (row) await openAgent(row);
    } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
  };

  const applyProposal = async (proposalId: string): Promise<void> => {
    if (!confirmAction('Aplicar esta mejora? Requiere autorizacion M-34.')) return;
    try {
      const result = await ctx.client.applyAgentEvalProposal(projectId, proposalId);
      if (result.approval_required) toast(`Requiere aprobacion ${text((result.approval as Record<string, unknown>)?.approval_id)}`, 'error');
      else toast(`Propuesta ${text(result.status)}`, 'success');
    } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
  };

  const rollbackProposal = async (proposalId: string): Promise<void> => {
    if (!confirmAction('Revertir esta mejora al backup anterior?')) return;
    try {
      const result = await ctx.client.rollbackAgentEvalProposal(projectId, proposalId);
      toast(`Propuesta ${text(result.status)}`, 'success');
    } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
  };

  await load();
  root.appendChild(summaryHost);
  root.appendChild(card('Catalogo', table.element));
  root.appendChild(detailHost);
  return root;
}
