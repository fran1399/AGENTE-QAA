/** M-42.3 - Suites y casos visuales, ejecucion real M-30/M-27 e historial. */
import {
  badge, button, card, confirmAction, DataTable, emptyState, errorState, el,
  formField, formatDate, input, jsonDetails, kvGrid, pageHeader, select, statCard, textarea, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';
import { openExecutionDetail } from './executions.js';

const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const TYPES = ['FUNCTIONAL', 'E2E', 'API', 'VISUAL', 'ACCESSIBILITY', 'SMOKE', 'REGRESSION', 'MANUAL', 'PERFORMANCE', 'SECURITY'];

function fillSelect(target: HTMLSelectElement, options: Array<{ value: string; label: string }>, current: string): void {
  target.replaceChildren(...options.map((o) => new Option(o.label, o.value)));
  target.value = options.some((o) => o.value === current) ? current : options[0]?.value ?? '';
}

export async function renderTestManagement(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Suites y casos', 'Gestion visual de suites y casos; la ejecucion usa M-30 -> M-27 real.'));
  const current = projectOrNull(ctx);
  if (!current) return emptyState('Sin proyecto activo', 'Selecciona un proyecto.');
  const id = current.id;
  const canManage = ctx.session.can('catalog:manage');
  const canExecute = ctx.session.can('execution:create');

  let suitesData: Record<string, any> = {};
  let catalogData: Record<string, any> = {};
  let lastExecution: Record<string, unknown> | null = null;
  let suiteFilter = '';

  // Formularios persistentes entre recargas de datos (mismo patron que Aplicaciones).
  const suiteName = input({ placeholder: 'Nombre de la suite' });
  const suiteDescription = textarea({ rows: 2, placeholder: 'Descripcion' });
  const suiteApp = select([]);
  const suiteEnv = select([]);
  const caseSuite = select([]);
  const caseName = input({ placeholder: 'Nombre del caso' });
  const caseDescription = textarea({ rows: 2, placeholder: 'Descripcion' });
  const caseObjective = textarea({ rows: 2, placeholder: 'Objetivo del caso' });
  const casePreconditions = textarea({ rows: 2, placeholder: 'Precondiciones' });
  const caseSteps = textarea({ rows: 4, placeholder: 'Ir a la Home\nVerificar el catalogo' });
  const caseExpected = textarea({ rows: 2, placeholder: 'Resultado esperado' });
  const casePriority = select(PRIORITIES.map((p) => ({ value: p, label: p })), { value: 'MEDIUM' });
  const caseType = select(TYPES.map((t) => ({ value: t, label: t })), { value: 'FUNCTIONAL' });
  const caseTags = input({ placeholder: 'smoke, home' });
  const caseSpec = input({ placeholder: 'automation/specs/demo-web/site.spec.ts' });
  const caseTestName = input({ placeholder: 'home renders the product catalog' });
  const caseAssignedTo = input({ placeholder: 'subject del responsable (opcional)' });
  const caseDependsOn = input({ placeholder: 'TC-1, TC-2 (opcional)' });
  let assigneeFilter = '';
  const assigneeSelect = select([{ value: '', label: 'Todos los asignados' }]);
  const commentsHost = el('div', { class: 'detail-host', id: 'case-comments' });
  const suggestionsHost = el('div', { class: 'detail-host', id: 'case-suggestions' });
  const caseFilterSelect = select([{ value: '', label: 'Todas las suites' }]);
  const execSuite = select([]);
  const execApp = select([]);
  const execEnv = select([]);
  const execCase = select([{ value: '', label: 'Suite completa' }]);
  const execLive = el('p', { class: 'muted', role: 'status', 'aria-live': 'polite' });
  const execSummary = el('p', { class: 'muted', role: 'status' });
  const detailHost = el('div', { class: 'detail-host', id: 'suite-detail' });

  const applications = (): Array<Record<string, unknown>> => records(catalogData.applications);
  const environments = (): Array<Record<string, unknown>> => records(catalogData.environments);
  const suites = (): Array<Record<string, unknown>> => records(suitesData.suites);
  const cases = (): Array<Record<string, unknown>> => records(suitesData.cases);
  const appName = (appId: unknown): string => text(applications().find((a) => a.application_id === appId)?.name ?? (appId ? appId : '-'), '-');
  const envName = (envId: unknown): string => text(environments().find((e) => e.environment_id === envId)?.name ?? (envId ? envId : '-'), '-');
  const suiteNameOf = (suiteId: unknown): string => text(suites().find((s) => s.suite_id === suiteId)?.name ?? suiteId);
  const isExecutable = (c: Record<string, unknown>): boolean => c.status === 'ACTIVE' && Boolean(text(c.spec, '')) && c.spec !== 'n/d' && Boolean(text(c.test_name, '')) && c.test_name !== 'n/d';

  const refreshEnvOptions = (appSelect: HTMLSelectElement, envSelect: HTMLSelectElement, includeEmpty: string): void => {
    const currentValue = envSelect.value;
    const opts = [
      { value: '', label: includeEmpty },
      ...environments().filter((e) => e.application_id === appSelect.value).map((e) => ({ value: text(e.environment_id), label: `${text(e.name)} (${text(e.base_url, 'sin URL')})` })),
    ];
    fillSelect(envSelect, opts, opts.some((o) => o.value === currentValue) ? currentValue : '');
  };

  const refreshExecSummary = (): void => {
    const suite = suites().find((s) => s.suite_id === execSuite.value);
    if (!suite) { execSummary.textContent = 'Selecciona una suite para revisar la configuracion.'; return; }
    const own = cases().filter((c) => c.suite_id === suite.suite_id);
    const executable = own.filter(isExecutable).length;
    const app = applications().find((a) => a.application_id === execApp.value);
    const env = environments().find((e) => e.environment_id === execEnv.value);
    const target = text(env?.base_url, '') || text(app?.base_url, '');
    execSummary.textContent = `Suite ${text(suite.name)} · ${own.length} caso(s), ${executable} ejecutable(s) · destino: ${target || 'SIN URL (configura aplicacion/entorno)'} · caso especifico: ${execCase.value || 'suite completa'}`;
  };

  const refreshExecCaseOptions = (): void => {
    const own = cases().filter((c) => c.suite_id === execSuite.value && c.status !== 'ARCHIVED');
    fillSelect(execCase, [
      { value: '', label: 'Suite completa' },
      ...own.map((c) => ({ value: text(c.test_case_id), label: `${text(c.name)}${isExecutable(c) ? '' : ' (documental, no ejecutable)'}` })),
    ], execCase.value);
  };

  const selectForExecution = (suiteId: string, testCaseId = ''): void => {
    const suite = suites().find((s) => s.suite_id === suiteId);
    execSuite.value = suiteId;
    if (suite) {
      if (text(suite.application_id, '')) execApp.value = text(suite.application_id);
      refreshEnvOptions(execApp, execEnv, 'Sin entorno (URL de la aplicacion)');
      if (text(suite.environment_id, '')) execEnv.value = text(suite.environment_id);
    }
    refreshExecCaseOptions();
    if (testCaseId) execCase.value = testCaseId;
    refreshExecSummary();
  };

  const openComments = async (testCaseId: string): Promise<void> => {
    commentsHost.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, 'Cargando comentarios...'));
    try {
      const result = await ctx.client.comments(id, 'CASE', testCaseId);
      const items = records(result.comments);
      const bodyInput = textarea({ rows: 2, placeholder: 'Comentario del equipo' });
      commentsHost.replaceChildren(card(`Comentarios · ${testCaseId}`, el('div', null,
        items.length
          ? el('ul', { class: 'status-list' }, ...items.map((c) => el('li', null,
            el('strong', null, text(c.author)),
            el('span', null, text(c.body)),
            el('span', { class: 'muted' }, formatDate(c.created_at)),
          )))
          : emptyState('Sin comentarios', 'Todavía no hay comentarios en este caso.'),
        canExecute ? el('div', { class: 'form-grid' },
          formField('Nuevo comentario', bodyInput),
          el('div', { class: 'form-actions' }, button('Agregar comentario', async () => {
            try {
              await ctx.client.addComment(id, { target_type: 'CASE', target_id: testCaseId, body: bodyInput.value });
              toast('Comentario agregado', 'success');
              await openComments(testCaseId);
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'primary' })),
        ) : el('p', { class: 'muted' }, 'La sesion solo puede leer comentarios (requiere execution:create para escribir).'),
      )));
    } catch (error) {
      commentsHost.replaceChildren(errorState(error));
    }
  };

  const openSuggestions = async (testCaseId: string, suiteId: string): Promise<void> => {
    suggestionsHost.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, 'Calculando escenarios negativos...'));
    try {
      const result = await ctx.client.negativeSuggestions(id, testCaseId);
      const proposals = records(result.proposals);
      suggestionsHost.replaceChildren(card(`Escenarios negativos sugeridos · ${testCaseId}`, el('div', null,
        ...proposals.map((p) => card(text(p.name, 'Propuesta'), el('div', null,
          el('p', { class: 'muted' }, text(p.rationale, '')),
          el('p', null, `Esperado: ${text(p.expected_result, '-')}`),
          canManage ? button('Crear caso borrador', async () => {
            try {
              await ctx.client.upsertTestCase(id, {
                suite_id: suiteId,
                name: text(p.name),
                steps: ((p.steps as unknown[]) ?? []).map(String).join('\n'),
                expected_result: text(p.expected_result, ''),
                priority: text(p.priority, 'MEDIUM'),
                type: text(p.type, 'FUNCTIONAL'),
                status: 'INACTIVE',
              });
              toast('Borrador creado (INACTIVE, para revisar)', 'success');
              suggestionsHost.replaceChildren();
              await load();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'secondary' }) : null,
        ))),
      ), { subtitle: 'Los borradores nacen INACTIVE y no se ejecutan hasta activarlos.' }));
    } catch (error) {
      suggestionsHost.replaceChildren(errorState(error));
    }
  };

  const load = async (): Promise<void> => {
    try {
      const [s, c] = await Promise.all([ctx.client.testSuites(id), ctx.client.visualCatalog(id)]);
      suitesData = s;
      catalogData = c;
      render();
    } catch (error) {
      root.replaceChildren(errorState(error, () => { void load(); }));
    }
  };

  const openSuiteHistory = async (suiteId: string): Promise<void> => {
    detailHost.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, 'Cargando historial real de la suite...'));
    try {
      const history = records(await ctx.client.testSuiteExecutions(id, suiteId));
      const table = new DataTable<Record<string, unknown>>([
        { key: 'execution_id', label: 'Ejecucion', render: (r) => el('code', null, text(r.execution_id)) },
        { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
        { key: 'result_status', label: 'Resultado', render: (r) => badge(text(r.result_status, 'n/d')) },
        { key: 'started_at', label: 'Inicio', render: (r) => text(r.started_at) },
        {
          key: 'evidence', label: 'Evidencias', render: (r) => button('Ver evidencias', () => { void openExecutionDetail(detailHost, ctx, text(r.execution_id)); }, { variant: 'ghost' }),
        },
      ], history, { caption: 'Historial de la suite', searchable: true, emptyMessage: 'Esta suite aun no tiene ejecuciones reales.' });
      detailHost.replaceChildren(card(`Historial · ${suiteNameOf(suiteId)}`, table.element));
    } catch (error) {
      detailHost.replaceChildren(errorState(error));
    }
  };

  const render = (): void => {
    const suiteRows = suites();
    const caseRows = cases();
    const activeApps = applications().filter((a) => a.status === 'ACTIVE');

    fillSelect(suiteApp, [
      { value: '', label: 'Sin asociar' },
      ...activeApps.map((a) => ({ value: text(a.application_id), label: text(a.name) })),
    ], suiteApp.value);
    refreshEnvOptions(suiteApp, suiteEnv, 'Sin asociar');
    fillSelect(caseSuite, suiteRows.filter((s) => s.status === 'ACTIVE').map((s) => ({ value: text(s.suite_id), label: text(s.name) })), caseSuite.value);
    fillSelect(caseFilterSelect, [
      { value: '', label: 'Todas las suites' },
      ...suiteRows.map((s) => ({ value: text(s.suite_id), label: text(s.name) })),
    ], suiteFilter);
    fillSelect(execSuite, suiteRows.map((s) => ({ value: text(s.suite_id), label: `${text(s.name)} (${text(s.status)})` })), execSuite.value || text(suiteRows[0]?.suite_id, ''));
    fillSelect(execApp, activeApps.map((a) => ({ value: text(a.application_id), label: `${text(a.name)} (${text(a.base_url, 'sin URL')})` })), execApp.value);
    refreshEnvOptions(execApp, execEnv, 'Sin entorno (URL de la aplicacion)');
    refreshExecCaseOptions();
    refreshExecSummary();

    const suiteTable = new DataTable<Record<string, unknown>>([
      { key: 'name', label: 'Suite', render: (r) => text(r.name), sortValue: (r) => text(r.name) },
      { key: 'application', label: 'Aplicacion', render: (r) => appName(r.application_id) },
      { key: 'environment', label: 'Entorno', render: (r) => envName(r.environment_id) },
      { key: 'cases', label: 'Casos', render: (r) => `${text(r.active_case_count, '0')}/${text(r.case_count, '0')}` },
      { key: 'executable', label: 'Ejecutables', render: (r) => text(r.executable_case_count, '0') },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
      { key: 'last', label: 'Ultima ejecucion', render: (r) => r.last_execution_status ? badge(text(r.last_execution_status)) : el('span', { class: 'muted' }, 'Sin ejecuciones') },
      {
        key: 'actions', label: 'Acciones', render: (r) => el('div', { class: 'button-row' },
          button('Ver casos', () => { suiteFilter = text(r.suite_id); void load(); }, { variant: 'ghost' }),
          button('Historial', () => { void openSuiteHistory(text(r.suite_id)); }, { variant: 'ghost' }),
          canExecute && r.status === 'ACTIVE' ? button('Ejecutar', () => { selectForExecution(text(r.suite_id)); toast(`Suite ${text(r.name)} lista en el panel de ejecucion`, 'info'); }, { variant: 'secondary' }) : null,
          canManage && r.status !== 'ARCHIVED' ? button('Editar', () => {
            suiteName.value = text(r.name);
            suiteName.dataset.editId = text(r.suite_id);
            suiteDescription.value = text(r.description, '');
            suiteApp.value = text(r.application_id, '');
            refreshEnvOptions(suiteApp, suiteEnv, 'Sin asociar');
            suiteEnv.value = text(r.environment_id, '');
          }, { variant: 'ghost' }) : null,
          canManage && r.status !== 'ARCHIVED' ? button(r.status === 'ACTIVE' ? 'Desactivar' : 'Activar', async () => {
            try { await ctx.client.toggleTestSuite(id, text(r.suite_id), r.status !== 'ACTIVE'); toast('Suite actualizada', 'success'); await load(); }
            catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'ghost' }) : null,
          canManage && r.status !== 'ARCHIVED' ? button('Archivar', async () => {
            if (!confirmAction(`Archivar la suite ${text(r.name)}? Se conservan casos, ejecuciones y evidencias.`)) return;
            try { await ctx.client.archiveTestSuite(id, text(r.suite_id)); toast('Suite archivada', 'success'); await load(); }
            catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'danger' }) : null,
        ),
      },
    ], suiteRows, { caption: 'Suites de prueba', searchable: true, emptyMessage: 'Sin suites. Crea la primera suite del proyecto.' });

    const mySubject = ctx.session.principal?.subject ?? '';
    const assignees = [...new Set(caseRows.map((c) => text(c.assigned_to, '')).filter(Boolean))].sort();
    fillSelect(assigneeSelect, [
      { value: '', label: 'Todos los asignados' },
      ...(mySubject ? [{ value: '__mine__', label: 'Mis casos asignados' }] : []),
      { value: '__none__', label: 'Sin asignar' },
      ...assignees.map((a) => ({ value: a, label: a })),
    ], assigneeFilter);
    const visibleCases = caseRows.filter((c) => {
      if (suiteFilter && text(c.suite_id) !== suiteFilter) return false;
      if (!assigneeFilter) return true;
      if (assigneeFilter === '__mine__') return text(c.assigned_to, '') === mySubject;
      if (assigneeFilter === '__none__') return !text(c.assigned_to, '');
      return text(c.assigned_to, '') === assigneeFilter;
    });
    const caseTable = new DataTable<Record<string, unknown>>([
      { key: 'test_case_id', label: 'ID', render: (r) => el('code', null, text(r.test_case_id)) },
      { key: 'name', label: 'Caso', render: (r) => text(r.name), sortValue: (r) => text(r.name) },
      { key: 'suite', label: 'Suite', render: (r) => suiteNameOf(r.suite_id) },
      { key: 'priority', label: 'Prioridad', render: (r) => badge(text(r.priority)) },
      { key: 'type', label: 'Tipo', render: (r) => text(r.type) },
      { key: 'kind', label: 'Ejecucion', render: (r) => badge(isExecutable(r) ? 'EJECUTABLE' : 'DOCUMENTAL') },
      { key: 'assigned_to', label: 'Asignado a', render: (r) => text(r.assigned_to, '-') },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
      {
        key: 'actions', label: 'Acciones', render: (r) => el('div', { class: 'button-row' },
          button('Comentarios', () => { void openComments(text(r.test_case_id)); }, { variant: 'ghost' }),
          button('Sugerir negativos', () => { void openSuggestions(text(r.test_case_id), text(r.suite_id)); }, { variant: 'ghost' }),
          canExecute && isExecutable(r) ? button('Ejecutar caso', () => { selectForExecution(text(r.suite_id), text(r.test_case_id)); toast(`Caso ${text(r.name)} listo en el panel de ejecucion`, 'info'); }, { variant: 'secondary' }) : null,
          canManage && r.status !== 'ARCHIVED' ? button('Editar', () => {
            caseName.value = text(r.name);
            caseName.dataset.editId = text(r.test_case_id);
            caseSuite.value = text(r.suite_id);
            caseDescription.value = text(r.description, '');
            caseObjective.value = text(r.objective, '');
            casePreconditions.value = text(r.preconditions, '');
            caseSteps.value = records(r.steps).map((s) => text(s.description, '')).filter(Boolean).join('\n');
            caseExpected.value = text(r.expected_result, '');
            casePriority.value = text(r.priority, 'MEDIUM');
            caseType.value = text(r.type, 'FUNCTIONAL');
            caseTags.value = ((r.tags as unknown[]) ?? []).map(String).join(', ');
            caseSpec.value = text(r.spec, '');
            caseTestName.value = text(r.test_name, '');
            caseAssignedTo.value = text(r.assigned_to, '');
            caseDependsOn.value = ((r.depends_on as unknown[]) ?? []).map(String).join(', ');
          }, { variant: 'ghost' }) : null,
          canManage && r.status !== 'ARCHIVED' ? button('Duplicar', async () => {
            try { await ctx.client.duplicateTestCase(id, text(r.test_case_id)); toast('Caso duplicado', 'success'); await load(); }
            catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'ghost' }) : null,
          canManage && r.status !== 'ARCHIVED' ? button('Subir', async () => {
            const ordered = caseRows.filter((c) => c.suite_id === r.suite_id && c.status !== 'ARCHIVED').sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0));
            const ids = ordered.map((c) => text(c.test_case_id));
            const index = ids.indexOf(text(r.test_case_id));
            if (index <= 0) return;
            [ids[index - 1], ids[index]] = [ids[index], ids[index - 1]];
            try { await ctx.client.reorderTestCases(id, text(r.suite_id), ids); toast('Caso reordenado', 'success'); await load(); }
            catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'ghost' }) : null,
          canManage && r.status !== 'ARCHIVED' ? button(r.status === 'ACTIVE' ? 'Desactivar' : 'Activar', async () => {
            try { await ctx.client.toggleTestCase(id, text(r.test_case_id), r.status !== 'ACTIVE'); toast('Caso actualizado', 'success'); await load(); }
            catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'ghost' }) : null,
          canManage && r.status !== 'ARCHIVED' ? button('Archivar', async () => {
            if (!confirmAction(`Archivar el caso ${text(r.name)}? Se conserva el historial.`)) return;
            try { await ctx.client.archiveTestCase(id, text(r.test_case_id)); toast('Caso archivado', 'success'); await load(); }
            catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'danger' }) : null,
        ),
      },
    ], visibleCases, { caption: 'Casos de prueba', searchable: true, emptyMessage: 'Sin casos para este filtro.' });

    const resultCard = lastExecution
      ? card('Resultado de la ultima ejecucion', el('div', null,
        kvGrid({
          execution_id: lastExecution.execution_id,
          suite_id: lastExecution.suite_id,
          status: lastExecution.status,
          result_status: lastExecution.result_status,
          detalle: lastExecution.summary ? JSON.stringify(lastExecution.summary) : 'n/d',
        }),
        el('div', { class: 'button-row' },
          button('Ver evidencias', () => { void openExecutionDetail(detailHost, ctx, text(lastExecution!.execution_id)); }, { variant: 'primary' }),
          button('Ir a Ejecuciones', () => ctx.navigate('executions'), { variant: 'ghost' }),
        ),
      ))
      : null;

    root.replaceChildren(
      pageHeader('Suites y casos', 'Proyecto → Aplicacion → Entorno → Suite → Casos → Ejecucion → Resultados → Evidencias.'),
      el('section', { class: 'stat-grid' },
        statCard('Suites activas', String(suiteRows.filter((s) => s.status === 'ACTIVE').length), `${suiteRows.length} totales`),
        statCard('Casos activos', String(caseRows.filter((c) => c.status === 'ACTIVE').length), `${caseRows.length} totales`),
        statCard('Casos ejecutables', String(caseRows.filter(isExecutable).length), 'con spec + test_name'),
        statCard('Proyecto', current.project.project_id, current.project.name),
      ),
      el('div', { class: 'split-grid' },
        card('Nueva / editar suite', el('div', { class: 'form-grid' },
          formField('Nombre de la suite', suiteName),
          formField('Descripcion de la suite', suiteDescription),
          formField('Aplicacion de la suite', suiteApp),
          formField('Entorno de la suite', suiteEnv),
          el('div', { class: 'form-actions' }, canManage ? button('Guardar suite', async () => {
            try {
              await ctx.client.upsertTestSuite(id, {
                name: suiteName.value,
                description: suiteDescription.value,
                application_id: suiteApp.value || null,
                environment_id: suiteEnv.value || null,
                ...(suiteName.dataset.editId ? { suite_id: suiteName.dataset.editId } : {}),
              });
              delete suiteName.dataset.editId;
              suiteName.value = ''; suiteDescription.value = '';
              toast('Suite guardada', 'success');
              await load();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'primary' }) : el('span', { class: 'muted' }, 'Requiere catalog:manage')),
        ), { subtitle: 'Persistencia real por proyecto; archivar no borra ejecuciones ni evidencias.' }),
        card('Nuevo / editar caso', el('div', { class: 'form-grid' },
          formField('Suite del caso', caseSuite),
          formField('Nombre del caso', caseName),
          formField('Descripcion del caso', caseDescription),
          formField('Objetivo', caseObjective),
          formField('Precondiciones', casePreconditions),
          formField('Pasos (uno por linea)', caseSteps),
          formField('Resultado esperado', caseExpected),
          formField('Prioridad', casePriority),
          formField('Tipo de prueba', caseType),
          formField('Etiquetas (coma)', caseTags),
          formField('Spec ejecutable (ruta en el repositorio)', caseSpec, 'Opcional. Sin spec + test_name el caso es documental y no se ejecuta.'),
          formField('Titulo exacto del test (test_name)', caseTestName),
          formField('Asignado a (subject)', caseAssignedTo),
          formField('Depende de (IDs separados por coma)', caseDependsOn),
          el('div', { class: 'form-actions' }, canManage ? button('Guardar caso', async () => {
            try {
              await ctx.client.upsertTestCase(id, {
                suite_id: caseSuite.value,
                name: caseName.value,
                description: caseDescription.value,
                objective: caseObjective.value,
                preconditions: casePreconditions.value,
                steps: caseSteps.value,
                expected_result: caseExpected.value,
                priority: casePriority.value,
                type: caseType.value,
                tags: caseTags.value,
                spec: caseSpec.value.trim(),
                test_name: caseTestName.value.trim(),
                assigned_to: caseAssignedTo.value.trim(),
                depends_on: caseDependsOn.value,
                ...(caseName.dataset.editId ? { test_case_id: caseName.dataset.editId } : {}),
              });
              delete caseName.dataset.editId;
              caseName.value = ''; caseDescription.value = ''; caseObjective.value = ''; casePreconditions.value = '';
              caseSteps.value = ''; caseExpected.value = ''; caseTags.value = ''; caseSpec.value = ''; caseTestName.value = ''; caseAssignedTo.value = ''; caseDependsOn.value = '';
              toast('Caso guardado', 'success');
              await load();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'primary' }) : el('span', { class: 'muted' }, 'Requiere catalog:manage')),
        ), { subtitle: 'Los pasos se editan aqui mismo, sin tocar archivos.' }),
      ),
      canExecute ? card('Ejecutar suite o caso', el('div', { class: 'form-grid' },
        formField('Suite a ejecutar', execSuite),
        formField('Aplicacion para ejecutar', execApp),
        formField('Entorno para ejecutar', execEnv),
        formField('Caso especifico (opcional)', execCase),
        execSummary,
        el('div', { class: 'form-actions' }, button('Iniciar ejecucion visual', async (event) => {
          if (!confirmAction('Iniciar una ejecucion real con M-30/M-27 contra la URL del entorno seleccionado?')) return;
          const submit = event.currentTarget as HTMLButtonElement;
          submit.disabled = true;
          execLive.textContent = 'Ejecutando con M-30/M-27 (navegador real)... puede demorar.';
          try {
            const result = await ctx.client.executeTestSuite(id, execSuite.value, {
              application_id: execApp.value,
              ...(execEnv.value ? { environment_id: execEnv.value } : {}),
              ...(execCase.value ? { test_case_ids: [execCase.value] } : {}),
              idempotency_key: crypto.randomUUID(),
            });
            lastExecution = result;
            execLive.textContent = `Resultado real: ${text(result.result_status ?? result.status)} (exit ${text(result.exit_code, 'n/d')})`;
            toast(`Ejecucion ${text(result.execution_id)}: ${text(result.result_status ?? result.status)}`, 'success');
            await load();
          } catch (error) {
            execLive.textContent = '';
            toast(error instanceof Error ? error.message : String(error), 'error');
          } finally {
            submit.disabled = false;
          }
        }, { variant: 'primary' })),
        execLive,
        jsonDetails(cases().filter((c) => c.suite_id === execSuite.value), 'Ver casos que ejecutaria la suite seleccionada'),
      ), { subtitle: 'Permiso execution:create + politica M-34 executions:run. FAIL no se presenta como bug confirmado.' }) : card('Ejecucion visual', el('p', { class: 'muted' }, 'La sesion no tiene permiso execution:create; solo lectura e historial.')),
      ...(resultCard ? [resultCard] : []),
      card('Suites', suiteTable.element),
      el('div', null,
        formField('Filtrar casos por suite', caseFilterSelect),
        formField('Filtrar por asignado', assigneeSelect),
      ),
      card('Casos', caseTable.element),
      commentsHost,
      suggestionsHost,
      detailHost,
    );
  };

  suiteApp.addEventListener('change', () => refreshEnvOptions(suiteApp, suiteEnv, 'Sin asociar'));
  execApp.addEventListener('change', () => { refreshEnvOptions(execApp, execEnv, 'Sin entorno (URL de la aplicacion)'); refreshExecSummary(); });
  execEnv.addEventListener('change', () => refreshExecSummary());
  execSuite.addEventListener('change', () => { refreshExecCaseOptions(); refreshExecSummary(); });
  execCase.addEventListener('change', () => refreshExecSummary());
  caseFilterSelect.addEventListener('change', () => { suiteFilter = caseFilterSelect.value; render(); });
  assigneeSelect.addEventListener('change', () => { assigneeFilter = assigneeSelect.value; render(); });

  await load();
  return root;
}
