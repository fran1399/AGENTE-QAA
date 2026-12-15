/** M-42.4 - Insights de calidad: resultados por aplicacion/entorno/suite, tendencias, flakiness y evidencias. */
import {
  badge, button, card, DataTable, emptyState, errorState, el, formatDate,
  formatDuration, formField, jsonDetails, kvGrid, pageHeader, select, statCard,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';
import { openExecutionDetail } from './executions.js';

function fillSelect(target: HTMLSelectElement, options: Array<{ value: string; label: string }>, current: string): void {
  target.replaceChildren(...options.map((o) => new Option(o.label, o.value)));
  target.value = options.some((o) => o.value === current) ? current : options[0]?.value ?? '';
}

const RESULT_FILTERS = ['', 'PASS', 'FAIL', 'BLOCKED', 'SKIPPED', 'ERROR', 'INCONCLUSIVE', 'COMPLETED', 'FAILED', 'CANCELLED'];

export async function renderInsights(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Insights de calidad', 'Resultados reales de M-30/M-23/M-29 por aplicacion, entorno y suite.'));
  const current = projectOrNull(ctx);
  if (!current) return emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar insights.');
  const id = current.id;

  let data: Record<string, any> = {};
  let appFilter = '';
  let envFilter = '';
  let suiteFilter = '';
  let caseFilter = '';
  let resultFilter = '';

  const appSelect = select([]);
  const envSelect = select([]);
  const suiteSelect = select([]);
  const caseSelect = select([]);
  const resultSelect = select(RESULT_FILTERS.map((r) => ({ value: r, label: r || 'Todos los resultados' })));
  const detailHost = el('div', { class: 'detail-host', id: 'insights-detail' });

  const applications = (): Array<Record<string, unknown>> => records(data.applications);
  const environments = (): Array<Record<string, unknown>> => records(data.environments);
  const suites = (): Array<Record<string, unknown>> => records(data.suites);
  const cases = (): Array<Record<string, unknown>> => records(data.cases);
  const appName = (appId: unknown): string => {
    if (!appId) return 'Sin asociar';
    return text(applications().find((a) => a.application_id === appId)?.name ?? appId);
  };
  const envName = (envId: unknown): string => {
    if (!envId) return 'Sin asociar';
    return text(environments().find((e) => e.environment_id === envId)?.name ?? envId);
  };
  const suiteNameOf = (suiteId: unknown): string => text(suites().find((s) => s.suite_id === suiteId)?.name ?? (suiteId || '-'), '-');

  const load = async (): Promise<void> => {
    try {
      data = await ctx.client.insights(id);
      render();
    } catch (error) {
      root.replaceChildren(errorState(error, () => { void load(); }));
    }
  };

  const filteredExecutions = (): Array<Record<string, any>> => {
    const recent = records(data.recent_executions) as Array<Record<string, any>>;
    return recent.filter((e) => {
      if (appFilter && text(e.application_id, '') !== appFilter) return false;
      if (envFilter && text(e.environment_id, '') !== envFilter) return false;
      if (suiteFilter && text(e.suite_id, '') !== suiteFilter) return false;
      if (resultFilter && text(e.result_status ?? e.status, '') !== resultFilter) return false;
      if (caseFilter && !((e.tests as Array<Record<string, unknown>>) ?? []).some((t) => text(t.test_case_id) === caseFilter)) return false;
      return true;
    });
  };

  const caseSummary = (r: Record<string, unknown>): string => {
    const c = (r.cases ?? {}) as Record<string, unknown>;
    return `PASS ${text(c.PASS, '0')} · FAIL ${text(c.FAIL, '0')} · BLOCKED ${text(c.BLOCKED, '0')} · SKIPPED ${text(c.SKIPPED, '0')} · ERROR ${text(c.ERROR, '0')}`;
  };

  const render = (): void => {
    const totals = (data.totals ?? {}) as Record<string, any>;
    const byCase = (totals.by_case_status ?? {}) as Record<string, unknown>;
    const durations = (totals.durations ?? {}) as Record<string, unknown>;
    const coverage = (data.coverage ?? {}) as Record<string, unknown>;
    const metrics = (data.metrics ?? {}) as Record<string, any>;
    const filtered = filteredExecutions();

    fillSelect(appSelect, [
      { value: '', label: 'Todas las aplicaciones' },
      ...applications().map((a) => ({ value: text(a.application_id), label: text(a.name) })),
    ], appFilter);
    fillSelect(envSelect, [
      { value: '', label: 'Todos los entornos' },
      ...environments().filter((e) => !appFilter || text(e.application_id) === appFilter)
        .map((e) => ({ value: text(e.environment_id), label: `${text(e.name)} (${appName(e.application_id)})` })),
    ], envFilter);
    fillSelect(suiteSelect, [
      { value: '', label: 'Todas las suites' },
      ...suites().map((s) => ({ value: text(s.suite_id), label: text(s.name) })),
    ], suiteFilter);
    fillSelect(caseSelect, [
      { value: '', label: 'Todos los casos' },
      ...cases().filter((c) => !suiteFilter || text(c.suite_id) === suiteFilter)
        .map((c) => ({ value: text(c.test_case_id), label: `${text(c.name)} (${suiteNameOf(c.suite_id)})` })),
    ], caseFilter);
    resultSelect.value = resultFilter;

    const bySuite = (records(data.by_suite) as Array<Record<string, any>>).filter((r) =>
      (!appFilter || text(r.application_id, '') === appFilter)
      && (!envFilter || text(r.environment_id, '') === envFilter)
      && (!suiteFilter || text(r.suite_id) === suiteFilter));
    const byApplication = (records(data.by_application) as Array<Record<string, any>>).filter((r) =>
      !appFilter || text(r.application_id, '') === appFilter);
    const byEnvironment = (records(data.by_environment) as Array<Record<string, any>>).filter((r) =>
      (!appFilter || text(r.application_id, '') === appFilter)
      && (!envFilter || text(r.environment_id, '') === envFilter));

    const suiteTable = new DataTable<Record<string, unknown>>([
      { key: 'suite_name', label: 'Suite', render: (r) => text(r.suite_name ?? r.suite_id), sortValue: (r) => text(r.suite_name ?? r.suite_id) },
      { key: 'application', label: 'Aplicacion', render: (r) => appName(r.application_id) },
      { key: 'environment', label: 'Entorno', render: (r) => envName(r.environment_id) },
      { key: 'executions', label: 'Ejecuciones', render: (r) => text(r.executions, '0') },
      { key: 'cases', label: 'Casos por resultado', render: (r) => caseSummary(r) },
      { key: 'duration', label: 'Duracion prom.', render: (r) => r.avg_duration_ms ? formatDuration(r.avg_duration_ms) : '-' },
      {
        key: 'last', label: 'Ultima ejecucion', render: (r) => r.last_execution_status
          ? el('span', null, badge(text(r.last_execution_status)), ` ${formatDate(r.last_execution_at)}`)
          : el('span', { class: 'muted' }, 'Sin ejecuciones'),
      },
      {
        key: 'actions', label: 'Acciones', render: (r) => el('div', { class: 'button-row' },
          button('Ver ejecuciones', () => { suiteFilter = text(r.suite_id); render(); }, { variant: 'ghost' }),
          r.last_execution_id ? button('Ver evidencias', () => { void openExecutionDetail(detailHost, ctx, text(r.last_execution_id)); }, { variant: 'secondary' }) : null,
        ),
      },
    ], bySuite, { caption: 'Resultados por suite', searchable: true, emptyMessage: 'Sin suites para este filtro.' });

    const rollupTable = (caption: string, rows: Array<Record<string, unknown>>, nameKey: string, nameLabel: string) => new DataTable<Record<string, unknown>>([
      { key: nameKey, label: nameLabel, render: (r) => text(r[nameKey]) },
      { key: 'executions', label: 'Ejecuciones', render: (r) => text(r.executions, '0') },
      { key: 'cases', label: 'Casos', render: (r) => caseSummary(r) },
      { key: 'duration', label: 'Duracion prom.', render: (r) => r.avg_duration_ms ? formatDuration(r.avg_duration_ms) : '-' },
      {
        key: 'last', label: 'Ultima ejecucion', render: (r) => r.last_execution_status
          ? el('span', null, badge(text(r.last_execution_status)), ` ${formatDate(r.last_execution_at)}`)
          : el('span', { class: 'muted' }, 'Sin ejecuciones'),
      },
    ], rows, { caption, searchable: true, emptyMessage: 'Sin datos para este filtro.' });

    const recentTable = new DataTable<Record<string, unknown>>([
      { key: 'execution_id', label: 'Ejecucion', render: (r) => el('code', null, text(r.execution_id)) },
      { key: 'suite', label: 'Suite', render: (r) => suiteNameOf(r.suite_id) },
      { key: 'application', label: 'Aplicacion', render: (r) => appName(r.application_id) },
      { key: 'environment', label: 'Entorno', render: (r) => envName(r.environment_id) },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
      { key: 'result_status', label: 'Resultado', render: (r) => badge(text(r.result_status, 'n/d')) },
      { key: 'duration', label: 'Duracion', render: (r) => r.duration_ms ? formatDuration(r.duration_ms) : '-' },
      { key: 'started_at', label: 'Inicio', render: (r) => formatDate(r.started_at) },
      {
        key: 'actions', label: 'Acciones', render: (r) => button('Ver detalle', () => { void openExecutionDetail(detailHost, ctx, text(r.execution_id)); }, { variant: 'primary' }),
      },
    ], filtered, {
      caption: 'Ejecuciones recientes',
      searchable: true,
      emptyMessage: 'Sin ejecuciones para este filtro (las recientes se limitan a las ultimas 20).',
      rowKey: (r) => text(r.execution_id),
    });

    const trends = (data.trends ?? {}) as Record<string, any>;
    const points = records(trends.points);
    const pointKeys = points.length
      ? Object.keys((points[0].metrics ?? {}) as Record<string, unknown>).slice(0, 6)
      : [];
    const trendsTable = points.length
      ? new DataTable<Record<string, unknown>>([
        { key: 'period', label: 'Periodo', render: (r) => text(r.period) },
        ...pointKeys.map((key) => ({
          key, label: key, render: (r: Record<string, unknown>) => text(((r.metrics ?? {}) as Record<string, unknown>)[key], 'n/d'),
        })),
      ], points, { caption: 'Evolucion diaria (M-29)', searchable: false, emptyMessage: 'Sin puntos de tendencia.' }).element
      : emptyState('Sin tendencia', 'M-29 no tiene observaciones en el periodo.');
    const findings = records(trends.findings);

    const flakiness = records(data.flakiness) as Array<Record<string, any>>;
    const flakinessTable = new DataTable<Record<string, unknown>>([
      { key: 'test_case_id', label: 'Caso', render: (r) => el('code', null, text(r.test_case_id)) },
      { key: 'classification', label: 'Clasificacion', render: (r) => badge(text(r.classification)) },
      { key: 'observations', label: 'Observaciones', render: (r) => text(r.observations, '0') },
      { key: 'success_rate', label: 'Exito aprox.', render: (r) => typeof r.success_rate === 'number' ? r.success_rate.toFixed(2) : text(r.success_rate, 'n/d') },
      { key: 'infra_rate', label: 'Infra', render: (r) => typeof r.infra_rate === 'number' ? r.infra_rate.toFixed(2) : text(r.infra_rate, 'n/d') },
      { key: 'confidence', label: 'Confianza', render: (r) => badge(text(r.confidence, 'n/d')) },
      { key: 'reason', label: 'Motivo', render: (r) => text(r.reason, '-') },
    ], flakiness, { caption: 'Flakiness por caso (M-29)', searchable: true, emptyMessage: 'Sin datos de flakiness: M-29 aun no observa estos casos.' });

    const engineMetrics = (metrics.metrics ?? {}) as Record<string, any>;

    root.replaceChildren(
      pageHeader('Insights de calidad', 'Centro de supervision M-42.4 sobre ejecuciones, metricas y evidencias reales.'),
      el('section', { class: 'stat-grid', 'aria-label': 'Resumen de calidad' },
        statCard('Ejecuciones', String(totals.executions ?? 0), `ultima ${totals.last_execution_at ? formatDate(totals.last_execution_at) : 'sin ejecuciones'}`),
        statCard('Casos PASS', String(byCase.PASS ?? 0), `${text(byCase.FAIL, '0')} FAIL · ${text(byCase.BLOCKED, '0')} BLOCKED`, 'pass'),
        statCard('Casos SKIPPED / ERROR', `${text(byCase.SKIPPED, '0')} / ${text(byCase.ERROR, '0')}`, 'SKIPPED / ERROR de infraestructura', Number(byCase.ERROR ?? 0) > 0 ? 'warn' : 'neutral'),
        statCard('Duracion promedio', durations.avg_ms ? formatDuration(durations.avg_ms) : 'n/d', `${text(durations.count, '0')} ejecuciones medidas`),
        statCard('Cobertura de casos', coverage.percent === null || coverage.percent === undefined ? 'n/d' : `${coverage.percent}%`, `${text(coverage.executed_registered_cases, '0')}/${text(coverage.registered_cases, '0')} registrados ejecutados`),
        statCard('Suficiencia M-23/M-29', text(metrics.data_sufficiency, 'n/d'), text(metrics.source, ''), text(metrics.data_sufficiency) === 'SUFFICIENT' ? 'pass' : 'warn'),
      ),
      card('Filtros', el('div', { class: 'form-grid' },
        formField('Filtrar por aplicacion', appSelect),
        formField('Filtrar por entorno', envSelect),
        formField('Filtrar por suite', suiteSelect),
        formField('Filtrar por caso', caseSelect),
        formField('Filtrar por resultado', resultSelect),
        el('p', { class: 'muted', role: 'status' }, `Vista filtrada: ${filtered.length} ejecucion(es) reciente(s) visible(s). Los totales superiores son del proyecto completo.`),
        el('div', { class: 'form-actions' },
          button('Limpiar filtros', () => { appFilter = ''; envFilter = ''; suiteFilter = ''; caseFilter = ''; resultFilter = ''; render(); }, { variant: 'ghost' }),
          button('Actualizar', () => { void load(); }, { variant: 'secondary' }),
        ),
      ), { subtitle: 'La asociacion ejecucion→aplicacion/entorno es la vigente de su suite (M-42.3).' }),
      card('Resultados por suite', suiteTable.element),
      el('div', { class: 'split-grid' },
        card('Por aplicacion', rollupTable('Resultados por aplicacion', byApplication, 'application_name', 'Aplicacion').element),
        card('Por entorno', rollupTable('Resultados por entorno', byEnvironment, 'environment_name', 'Entorno').element),
      ),
      card('Ejecuciones recientes y evidencias', recentTable.element, {
        subtitle: 'Abri el detalle para ver casos ejecutados, evidencias, reportes y descargar artefactos reales (JSON/HTML/JUnit).',
        actions: button('Ir a Ejecuciones', () => ctx.navigate('executions'), { variant: 'ghost' }),
      }),
      detailHost,
      el('div', { class: 'split-grid' },
        card('Evolucion y tendencias (M-29)', el('div', null,
          trendsTable,
          findings.length
            ? el('ul', { class: 'status-list' }, ...findings.map((f) => el('li', null, badge(text(f.kind)), el('span', null, text(f.summary)))))
            : el('p', { class: 'muted' }, 'Sin hallazgos de tendencia (regresiones/mejoras) en el periodo.'),
        )),
        card('Flakiness y estabilidad', flakinessTable.element),
      ),
      card('Metricas de calidad y cobertura', el('div', null,
        el('div', { class: 'split-grid' },
          card('M-23 ejecucion', kvGrid((engineMetrics.execution ?? {}) as Record<string, unknown>)),
          card('M-29 observabilidad', kvGrid((engineMetrics.observability ?? {}) as Record<string, unknown>)),
        ),
        kvGrid({
          cobertura_registrados: coverage.registered_cases,
          cobertura_ejecutados: coverage.executed_cases,
          cobertura_porcent: coverage.percent,
          cobertura_fuente: coverage.source,
          suficiencia: metrics.data_sufficiency,
          fuente_metricas: metrics.source,
        }),
        el('div', { class: 'button-row' },
          button('Abrir alertas y calidad continua (M-35)', () => ctx.navigate('quality'), { variant: 'secondary' }),
          button('Abrir metricas M-23/M-29', () => ctx.navigate('metrics'), { variant: 'ghost' }),
        ),
        jsonDetails(data.totals ?? {}, 'Ver totales por resultado (crudo)'),
      )),
    );
  };

  appSelect.addEventListener('change', () => { appFilter = appSelect.value; envFilter = ''; caseFilter = ''; render(); });
  envSelect.addEventListener('change', () => { envFilter = envSelect.value; render(); });
  suiteSelect.addEventListener('change', () => { suiteFilter = suiteSelect.value; caseFilter = ''; render(); });
  caseSelect.addEventListener('change', () => { caseFilter = caseSelect.value; render(); });
  resultSelect.addEventListener('change', () => { resultFilter = resultSelect.value; render(); });

  await load();
  return root;
}
