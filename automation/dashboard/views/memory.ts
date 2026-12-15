/** M-32 ampliacion - Memoria M-12, conocimiento M-18/M-19 y flakiness M-29. */
import {
  badge, button, card, DataTable, emptyState, errorState, el, formField, input,
  jsonDetails, pageHeader, pager, select, statCard,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

const KNOWLEDGE_CATEGORIES = [
  '', 'STRUCTURE', 'SCREEN', 'ROUTE', 'API_ENDPOINT', 'COMPONENT', 'TEST_CASE',
  'BUSINESS_RULE', 'DATA', 'INTEGRATION', 'RISK', 'PATTERN',
];

export async function renderMemory(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Memoria y conocimiento', 'Stores existentes M-12/M-18/M-19 y analisis M-29. Sin una segunda memoria.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar memoria.'));
    return root;
  }
  const { id } = current;

  const typeFilter = select([
    { value: '', label: 'Todos los tipos' },
    { value: 'DECISION', label: 'DECISION' },
    { value: 'RESULT', label: 'RESULT' },
    { value: 'LEARNING', label: 'LEARNING' },
    { value: 'ERROR', label: 'ERROR' },
    { value: 'CONTEXT', label: 'CONTEXT' },
  ]);
  const tags = input({ placeholder: 'tag1,tag2' });
  const search = input({ placeholder: 'texto en el registro' });
  const summaryHost = el('div');
  const pagerHost = el('div');
  let offset = 0;
  const table = new DataTable<Record<string, unknown>>([
    { key: 'created_at', label: 'Fecha', render: (r) => text(r.created_at), sortValue: (r) => text(r.created_at) },
    { key: 'type', label: 'Tipo', render: (r) => badge(text(r.type)), sortValue: (r) => text(r.type) },
    { key: 'session_id', label: 'Sesion', render: (r) => text(r.session_id) },
    { key: 'source', label: 'Fuente', render: (r) => text(r.source) },
    { key: 'tags', label: 'Tags', render: (r) => ((r.tags as unknown[]) ?? []).join(', ') },
    { key: 'content', label: 'Contenido', render: (r) => jsonDetails(r.content, 'Ver contenido redactado') },
  ], [], { caption: 'Registros de memoria', searchable: true, emptyMessage: 'Sin registros de memoria.' });
  const load = async (): Promise<void> => {
    try {
      const result = await ctx.client.memory(id, {
        type: typeFilter.value || undefined,
        tags: tags.value || undefined,
        q: search.value || undefined,
        limit: 20,
        offset,
      });
      table.setRows(records(result.items));
      const summary = (result.summary ?? {}) as Record<string, any>;
      summaryHost.replaceChildren(el('div', { class: 'stat-grid stat-grid--compact' },
        statCard('Total', text(summary.total, '0'), 'registros'),
        statCard('Filtrados', text(summary.filtered, '0'), 'con filtros'),
        ...Object.entries((summary.by_type ?? {}) as Record<string, number>).map(([key, value]) => statCard(key, String(value), 'por tipo')),
      ));
      const pagination = result.pagination as Record<string, any> | undefined;
      pagerHost.replaceChildren(pager({
        limit: Number(pagination?.limit ?? 20),
        offset: Number(pagination?.offset ?? offset),
        total: Number(pagination?.total ?? 0),
        has_more: Boolean(pagination?.has_more),
        onChange: (next) => { offset = next; void load(); },
      }));
    } catch (error) {
      table.setRows([]);
      pagerHost.replaceChildren(errorState(error, () => { void load(); }));
    }
  };
  await load();
  root.appendChild(card('Memoria del proyecto', el('div', null,
    el('div', { class: 'form-grid form-grid--inline' },
      formField('Tipo', typeFilter),
      formField('Tags (coma)', tags),
      formField('Buscar', search),
      el('div', { class: 'form-actions' }, button('Aplicar', () => { offset = 0; void load(); }, { variant: 'secondary' })),
    ),
    summaryHost,
    table.element,
    pagerHost,
  ), { subtitle: 'Contenido redactado por la API; el Dashboard no lee archivos de memoria.' }));

  const category = select(KNOWLEDGE_CATEGORIES.map((c) => ({ value: c, label: c || 'Todas las categorias' })));
  const knowledgeHost = el('div');
  const loadKnowledge = async (): Promise<void> => {
    knowledgeHost.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, 'Consultando conocimiento...'));
    try {
      const result = await ctx.client.knowledge(id, category.value || undefined);
      const entries = records(result.entries);
      const tableK = new DataTable<Record<string, unknown>>([
        { key: 'category', label: 'Categoria', render: (r) => badge(text(r.category)) },
        { key: 'key', label: 'Clave', render: (r) => el('code', null, text(r.key)) },
        { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
        { key: 'related_test_cases', label: 'Tests', render: (r) => ((r.related_test_cases as unknown[]) ?? []).join(', ') || '-' },
        { key: 'source', label: 'Fuente', render: (r) => text(r.source) },
      ], entries, { caption: 'Conocimiento del proyecto', searchable: true, emptyMessage: 'Sin conocimiento para la categoria.' });
      knowledgeHost.replaceChildren(el('div', null,
        el('p', null, `Entradas: ${entries.length} · Faltantes criticos: ${((result.missing_information as unknown[]) ?? []).join(', ') || 'ninguno'} · Conflictos: ${((result.conflicts as unknown[]) ?? []).length} · Pendientes: ${((result.pending_validation as unknown[]) ?? []).length}`),
        tableK.element,
        jsonDetails({ confirmed: result.confirmed, pending: result.pending_validation, conflicts: result.conflicts }, 'Ver confirmados/pendientes/conflictos'),
        jsonDetails(result.operations, 'Ver operaciones'),
      ));
    } catch (error) {
      knowledgeHost.replaceChildren(errorState(error, () => { void loadKnowledge(); }));
    }
  };
  await loadKnowledge();
  root.appendChild(card('Base de conocimiento', el('div', null,
    el('div', { class: 'form-grid form-grid--inline' },
      formField('Categoria', category),
      el('div', { class: 'form-actions' }, button('Consultar', () => { void loadKnowledge(); }, { variant: 'secondary' })),
    ),
    knowledgeHost,
  )));

  const flakinessHost = el('div');
  const loadFlakiness = async (): Promise<void> => {
    flakinessHost.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, 'Consultando flakiness...'));
    try {
      const items = records(await ctx.client.flakiness(id));
      flakinessHost.replaceChildren(items.length
        ? el('div', null, ...items.map((item) => el('div', null,
          el('h3', null, text(item.test_case_id)),
          jsonDetails(item, 'Ver analisis M-29'),
        )))
        : emptyState('Sin datos de flakiness', 'M-29 no encontro Test Cases con eventos suficientes.'));
    } catch (error) { flakinessHost.replaceChildren(errorState(error, () => { void loadFlakiness(); })); }
  };
  root.appendChild(card('Flakiness', el('div', null,
    button('Analizar flakiness', () => { void loadFlakiness(); }, { variant: 'secondary' }),
    flakinessHost,
  ), { subtitle: 'M-29 calcula el analisis; el Dashboard solo lo muestra.' }));
  return root;
}
