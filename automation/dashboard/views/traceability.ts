/** M-32.8 - Trazabilidad y evidencias M-21. */
import {
  badge, button, card, DataTable, emptyState, errorState, el, formatDate,
  formField, input, jsonDetails, pageHeader, pager, select, statCard,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

const NODE_TYPES = [
  '', 'REQUIREMENT', 'STORY', 'ACCEPTANCE_CRITERION', 'TEST_CASE', 'AUTOMATION',
  'EXECUTION', 'EVIDENCE', 'RESULT', 'INCIDENT',
];

export async function renderTraceability(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Trazabilidad y evidencias', 'Cadena M-21 aislada por proyecto. Sin evidencia no se confirma un resultado.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar trazabilidad.'));
    return root;
  }
  const { id } = current;
  const typeFilter = select(NODE_TYPES.map((t) => ({ value: t, label: t || 'Todos los tipos' })));
  const nodeTable = new DataTable<Record<string, unknown>>([
    { key: 'node_id', label: 'Nodo', render: (r) => el('code', null, text(r.node_id)), sortValue: (r) => text(r.node_id) },
    { key: 'type', label: 'Tipo', render: (r) => badge(text(r.type)), sortValue: (r) => text(r.type) },
    { key: 'label', label: 'Etiqueta', render: (r) => text(r.label), sortValue: (r) => text(r.label) },
    { key: 'project_id', label: 'Proyecto', render: (r) => text(r.project_id) },
    { key: 'created_at', label: 'Creado', render: (r) => formatDate(r.created_at), sortValue: (r) => text(r.created_at) },
  ], [], {
    caption: 'Nodos de trazabilidad',
    searchable: true,
    emptyMessage: 'Sin nodos de trazabilidad.',
    rowKey: (r) => text(r.node_id),
    onRowClick: (row) => { void loadChain(text(row.node_id)); },
  });
  const chainHost = el('div', { class: 'detail-host' });
  const loadNodes = async (): Promise<void> => {
    try {
      nodeTable.setRows(records(await ctx.client.traceNodes(id, typeFilter.value || undefined)));
    } catch (error) {
      nodeTable.setRows([]);
      chainHost.replaceChildren(errorState(error));
    }
  };
  const loadChain = async (nodeId: string): Promise<void> => {
    chainHost.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, `Cargando cadena ${nodeId}...`));
    try {
      const chain = await ctx.client.traceChain(id, nodeId);
      const forward = (chain.forward ?? {}) as Record<string, any>;
      const backward = (chain.backward ?? {}) as Record<string, any>;
      const list = (nodes: unknown[]): HTMLElement => nodes.length
        ? el('ul', { class: 'status-list' }, ...records(nodes).map((n) => el('li', null,
          el('code', null, text(n.node_id)), badge(text(n.type)), el('span', { class: 'muted' }, text(n.label)),
        )))
        : emptyState('Sin nodos', 'La cadena no tiene nodos en esa direccion.');
      chainHost.replaceChildren(card(`Cadena ${nodeId}`, el('div', null,
        el('div', { class: 'detail-actions' }, button('Cerrar', () => chainHost.replaceChildren(), { variant: 'ghost' })),
        el('div', { class: 'split-grid' },
          card('Forward', el('div', null, el('p', null, `Completa: ${forward.complete ? 'SI' : 'NO'} · Gaps: ${(forward.gaps ?? []).join(', ') || 'ninguno'}`), list(forward.nodes ?? []))),
          card('Backward', el('div', null, el('p', null, `Completa: ${backward.complete ? 'SI' : 'NO'} · Gaps: ${(backward.gaps ?? []).join(', ') || 'ninguno'}`), list(backward.nodes ?? []))),
        ),
        jsonDetails(chain, 'Ver cadena completa'),
      ), { actions: badge(text((chain.node as Record<string, unknown>).type)) }));
    } catch (error) {
      chainHost.replaceChildren(errorState(error, () => { void loadChain(nodeId); }));
    }
  };
  await loadNodes();
  root.appendChild(card('Nodos de trazabilidad', el('div', null,
    el('div', { class: 'form-grid form-grid--inline' },
      formField('Tipo', typeFilter),
      el('div', { class: 'form-actions' }, button('Filtrar', () => { void loadNodes(); }, { variant: 'secondary' })),
    ),
    nodeTable.element,
  )));
  root.appendChild(chainHost);

  const requirementId = input({ placeholder: 'REQ-...' });
  const incidentId = input({ placeholder: 'INC-...' });
  const lookupHost = el('div', { class: 'detail-host' });
  root.appendChild(card('Consultas de relacion', el('div', { class: 'form-grid' },
    formField('Requisito -> tests', requirementId),
    el('div', { class: 'form-actions' }, button('Consultar requisito', async () => {
      try { lookupHost.replaceChildren(jsonDetails(await ctx.client.requirementTests(id, requirementId.value), 'Ver tests del requisito')); }
      catch (error) { lookupHost.replaceChildren(errorState(error)); }
    }, { variant: 'ghost' })),
    formField('Incidencia -> requisitos', incidentId),
    el('div', { class: 'form-actions' }, button('Consultar incidencia', async () => {
      try { lookupHost.replaceChildren(jsonDetails(await ctx.client.incidentRequirements(id, incidentId.value), 'Ver requisitos de la incidencia')); }
      catch (error) { lookupHost.replaceChildren(errorState(error)); }
    }, { variant: 'ghost' })),
  ), { subtitle: 'Una incidencia propuesta no confirma APP_BUG; el resultado requiere evidencia.' }));
  root.appendChild(lookupHost);

  const evidenceTable = new DataTable<Record<string, unknown>>([
    { key: 'evidence_id', label: 'Evidencia', render: (r) => el('code', null, text(r.evidence_id)) },
    { key: 'type', label: 'Tipo', render: (r) => text(r.type) },
    { key: 'path', label: 'Ruta', render: (r) => el('span', { class: 'path' }, text(r.path)) },
    { key: 'exists', label: 'Existe', render: (r) => badge(r.exists ? 'EXISTS' : 'MISSING') },
    { key: 'sha256', label: 'SHA-256', render: (r) => text(r.sha256, '-') },
  ], [], { caption: 'Evidencias', searchable: true, emptyMessage: 'Sin evidencias.' });
  const evidencePager = el('div');
  let evidenceOffset = 0;
  const loadEvidence = async (): Promise<void> => {
    try {
      const result = await ctx.client.evidences(id, { limit: 20, offset: evidenceOffset });
      evidenceTable.setRows(records(result.data));
      const pagination = result.meta?.pagination;
      evidencePager.replaceChildren(pager({
        limit: pagination?.limit ?? 20,
        offset: pagination?.offset ?? evidenceOffset,
        total: pagination?.total ?? 0,
        has_more: pagination?.has_more,
        onChange: (next) => { evidenceOffset = next; void loadEvidence(); },
      }));
    } catch (error) { evidencePager.replaceChildren(errorState(error)); }
  };
  await loadEvidence();
  root.appendChild(card('Evidencias del proyecto', el('div', null,
    statCard('Regla', 'NO EVIDENCE = NO CONFIRMED RESULT', 'solo se muestran referencias reales persistidas'),
    evidenceTable.element,
    evidencePager,
  )));
  return root;
}
