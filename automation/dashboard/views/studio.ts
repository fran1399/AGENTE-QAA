/** M-44 - QANTERA Studio: planes, requisitos, plantillas, datos, defectos e inteligencia. */
import {
  badge, button, card, checkbox, confirmAction, DataTable, emptyState, errorState, el,
  formField, formatDate, input, jsonDetails, pageHeader, select, statCard, textarea, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const CASE_TYPES = ['FUNCTIONAL', 'E2E', 'API', 'VISUAL', 'ACCESSIBILITY', 'SMOKE', 'REGRESSION', 'MANUAL', 'EXPLORATORY', 'PERFORMANCE', 'SECURITY'];
const DATA_KINDS = ['FIXTURE', 'CSV', 'API', 'MANUAL', 'SET'];

function fillSelect(target: HTMLSelectElement, options: Array<{ value: string; label: string }>, current: string): void {
  target.replaceChildren(...options.map((o) => new Option(o.label, o.value)));
  target.value = options.some((o) => o.value === current) ? current : options[0]?.value ?? '';
}

export async function renderStudio(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Studio QA', 'Planes, requisitos, plantillas, datos de prueba, defectos e inteligencia de agentes.'));
  const current = projectOrNull(ctx);
  if (!current) return emptyState('Sin proyecto activo', 'Selecciona un proyecto para abrir Studio.');
  const id = current.id;
  const canManage = ctx.session.can('catalog:manage');
  const canExecute = ctx.session.can('execution:create');

  let plans: Array<Record<string, unknown>> = [];
  let templates: Array<Record<string, unknown>> = [];
  let datasets: Array<Record<string, unknown>> = [];
  let defects: Array<Record<string, unknown>> = [];
  let suites: Array<Record<string, unknown>> = [];
  let cases: Array<Record<string, unknown>> = [];
  let coverage: Record<string, any> = {};
  let recentEvents: Array<Record<string, unknown>> = [];
  let recommendations: Array<Record<string, unknown>> = [];
  let duplicateCandidates: Array<Record<string, unknown>> = [];
  let previewData: Record<string, unknown> | null = null;

  const planName = input({ placeholder: 'Nombre del plan' });
  const planObjective = textarea({ rows: 2, placeholder: 'Objetivo del plan' });
  const planSuitesHost = el('div');
  const storyTitle = input({ placeholder: 'Titulo de la historia' });
  const storyCriteria = textarea({ rows: 3, placeholder: 'Un criterio de aceptacion por linea' });
  const linkStory = select([]);
  const linkCase = select([]);
  const templateName = input({ placeholder: 'Nombre de la plantilla' });
  const templateObjective = textarea({ rows: 2, placeholder: 'Objetivo del caso' });
  const templateSteps = textarea({ rows: 3, placeholder: 'Paso 1\nPaso 2' });
  const templateExpected = textarea({ rows: 2, placeholder: 'Resultado esperado' });
  const templatePriority = select(PRIORITIES.map((p) => ({ value: p, label: p })), { value: 'MEDIUM' });
  const templateType = select(CASE_TYPES.map((t) => ({ value: t, label: t })), { value: 'FUNCTIONAL' });
  const applyTemplateSelect = select([]);
  const applySuiteSelect = select([]);
  const applyCaseName = input({ placeholder: 'Nombre del caso (opcional)' });
  const datasetName = input({ placeholder: 'Nombre del dataset' });
  const datasetKind = select(DATA_KINDS.map((k) => ({ value: k, label: k })), { value: 'FIXTURE' });
  const datasetFields = input({ placeholder: 'email, nombre, precio' });
  const datasetRestrictions = textarea({ rows: 2, placeholder: 'Restricciones de uso' });
  const defectTitle = input({ placeholder: 'Titulo del defecto' });
  const defectExecution = input({ placeholder: 'PEX-... (ejecucion verificada)' });
  const defectCase = input({ placeholder: 'TC-... (opcional)' });
  const defectSeverity = select(PRIORITIES.map((p) => ({ value: p, label: p })), { value: 'MEDIUM' });
  const objectiveInput = input({ placeholder: 'Objetivo para recomendar especialistas' });

  const load = async (): Promise<void> => {
    try {
      const [plansRes, templatesRes, datasetsRes, defectsRes, suitesRes, coverageRes, eventsRes] = await Promise.all([
        ctx.client.testPlans(id).catch(() => ({})),
        ctx.client.testTemplates(id).catch(() => ({})),
        ctx.client.testDataSets(id).catch(() => ({})),
        ctx.client.defects(id).catch(() => ({})),
        ctx.client.testSuites(id).catch(() => ({})),
        ctx.client.requirementsCoverage(id).catch(() => ({})),
        ctx.client.events(id, { limit: 20 }).catch(() => ({ data: [] } as any)),
      ]);
      plans = records((plansRes as any).plans);
      templates = records((templatesRes as any).templates);
      datasets = records((datasetsRes as any).datasets);
      defects = records((defectsRes as any).defects);
      suites = records((suitesRes as any).suites);
      cases = records((suitesRes as any).cases);
      coverage = coverageRes as Record<string, any>;
      recentEvents = records((eventsRes as any).data);
      render();
    } catch (error) {
      root.replaceChildren(errorState(error, () => { void load(); }));
    }
  };

  const render = (): void => {
    const stories = records(coverage.stories);
    const gaps = stories.filter((s) => ((s.coverage_gaps as unknown[]) ?? []).length > 0).length;
    const openDefects = defects.filter((d) => ['OPEN', 'IN_TRIAGE'].includes(text(d.status))).length;

    fillSelect(linkStory, stories.map((s) => ({ value: text(s.story_id), label: `${text(s.story_id)} — ${text(s.title)}` })), linkStory.value);
    fillSelect(linkCase, cases.filter((c) => c.status !== 'ARCHIVED').map((c) => ({ value: text(c.test_case_id), label: `${text(c.name)} (${text(c.test_case_id)})` })), linkCase.value);
    fillSelect(applyTemplateSelect, templates.filter((t) => t.status === 'ACTIVE').map((t) => ({ value: text(t.template_id), label: text(t.name) })), applyTemplateSelect.value);
    fillSelect(applySuiteSelect, suites.filter((s) => s.status === 'ACTIVE').map((s) => ({ value: text(s.suite_id), label: text(s.name) })), applySuiteSelect.value);
    const suiteChecks = suites.filter((s) => s.status === 'ACTIVE').map((s) => checkbox({
      label: text(s.name),
      id: `plan-suite-${text(s.suite_id).replace(/[^A-Za-z0-9_-]/g, '')}`,
    }));
    planSuitesHost.replaceChildren(el('div', null, ...suiteChecks.map((c) => c.element)));
    (planSuitesHost as any)._checks = suiteChecks;
    (planSuitesHost as any)._suites = suites.filter((s) => s.status === 'ACTIVE');

    const planTable = new DataTable<Record<string, unknown>>([
      { key: 'name', label: 'Plan', render: (r) => text(r.name), sortValue: (r) => text(r.name) },
      { key: 'objective', label: 'Objetivo', render: (r) => text(r.objective, '-') },
      { key: 'suites', label: 'Suites', render: (r) => String(((r.suite_ids as unknown[]) ?? []).join(', ') || 'ninguna') },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
      {
        key: 'actions', label: 'Acciones', render: (r) => canManage && r.status !== 'ARCHIVED'
          ? el('div', { class: 'button-row' },
            button(r.status === 'ACTIVE' ? 'Desactivar' : 'Activar', async () => {
              try { await ctx.client.toggleTestPlan(id, text(r.plan_id), r.status !== 'ACTIVE'); toast('Plan actualizado', 'success'); await load(); }
              catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
            }, { variant: 'ghost' }),
            button('Archivar', async () => {
              if (!confirmAction(`Archivar el plan ${text(r.name)}? Las suites no se tocan.`)) return;
              try { await ctx.client.archiveTestPlan(id, text(r.plan_id)); toast('Plan archivado', 'success'); await load(); }
              catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
            }, { variant: 'danger' }),
          )
          : el('span', { class: 'muted' }, text(r.status)),
      },
    ], plans, { caption: 'Planes de prueba', searchable: true, emptyMessage: 'Sin planes. Crea el primero.' });

    const storyTable = new DataTable<Record<string, unknown>>([
      { key: 'story_id', label: 'Historia', render: (r) => el('code', null, text(r.story_id)) },
      { key: 'title', label: 'Titulo', render: (r) => text(r.title), sortValue: (r) => text(r.title) },
      { key: 'criteria', label: 'Criterios', render: (r) => String(((r.acceptance_criteria as unknown[]) ?? []).length) },
      {
        key: 'linked', label: 'Casos vinculados', render: (r) => el('div', { class: 'button-row' },
          ...(((r.linked_test_cases as unknown[]) ?? []).map((cid) => button(
            `${String(cid)} ×`,
            async () => {
              try { await ctx.client.linkRequirementCase(id, text(r.story_id), String(cid), false); toast('Caso desvinculado', 'success'); await load(); }
              catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
            },
            { variant: 'ghost' },
          ))),
          (((r.linked_test_cases as unknown[]) ?? []).length === 0 ? el('span', { class: 'muted' }, 'ninguno') : null),
        ),
      },
      { key: 'executed', label: 'Vinculados ejecutados', render: (r) => String(((r.executed_linked as unknown[]) ?? []).length) },
      { key: 'gaps', label: 'Brechas', render: (r) => ((r.coverage_gaps as unknown[]) ?? []).length ? badge('SIN COBERTURA') : badge('COVERED') },
    ], stories, { caption: 'Requisitos y cobertura', searchable: true, emptyMessage: 'Sin historias en el contexto M-10. Crea una abajo.' });

    const templateTable = new DataTable<Record<string, unknown>>([
      { key: 'name', label: 'Plantilla', render: (r) => text(r.name), sortValue: (r) => text(r.name) },
      { key: 'type', label: 'Tipo', render: (r) => text((r.blueprint as Record<string, unknown>)?.type ?? 'n/d') },
      { key: 'priority', label: 'Prioridad', render: (r) => badge(text((r.blueprint as Record<string, unknown>)?.priority ?? 'n/d')) },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
      {
        key: 'actions', label: 'Acciones', render: (r) => canManage && r.status === 'ACTIVE'
          ? button('Usar en aplicar', () => { applyTemplateSelect.value = text(r.template_id); toast('Plantilla seleccionada en el formulario de aplicar', 'info'); }, { variant: 'ghost' })
          : el('span', { class: 'muted' }, text(r.status)),
      },
    ], templates, { caption: 'Plantillas de casos', searchable: true, emptyMessage: 'Sin plantillas.' });

    const datasetTable = new DataTable<Record<string, unknown>>([
      { key: 'name', label: 'Dataset', render: (r) => text(r.name), sortValue: (r) => text(r.name) },
      { key: 'kind', label: 'Tipo', render: (r) => text(r.kind) },
      { key: 'fields', label: 'Campos', render: (r) => ((r.fields as unknown[]) ?? []).join(', ') },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
      {
        key: 'actions', label: 'Acciones', render: (r) => button('Vista previa', async () => {
          try { previewData = await ctx.client.previewTestDataSet(id, text(r.dataset_id)); render(); }
          catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
        }, { variant: 'ghost' }),
      },
    ], datasets, { caption: 'Datos de prueba', searchable: true, emptyMessage: 'Sin datasets.' });

    const nextDefectStatus = (status: string): string => {
      if (status === 'OPEN') return 'IN_TRIAGE';
      if (status === 'IN_TRIAGE') return 'RESOLVED';
      if (status === 'RESOLVED') return 'CLOSED';
      return 'OPEN';
    };
    const defectTable = new DataTable<Record<string, unknown>>([
      { key: 'title', label: 'Defecto', render: (r) => text(r.title), sortValue: (r) => text(r.title) },
      { key: 'severity', label: 'Severidad', render: (r) => badge(text(r.severity)) },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
      { key: 'execution_id', label: 'Ejecucion', render: (r) => el('code', null, text(r.execution_id)) },
      { key: 'test_case_id', label: 'Caso', render: (r) => text(r.test_case_id, '-') },
      {
        key: 'actions', label: 'Acciones', render: (r) => canExecute
          ? button(`Siguiente estado (${nextDefectStatus(text(r.status))})`, async () => {
            try { await ctx.client.setDefectStatus(id, text(r.defect_id), nextDefectStatus(text(r.status))); toast('Defecto actualizado', 'success'); await load(); }
            catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'ghost' })
          : el('span', { class: 'muted' }, 'solo lectura'),
      },
    ], defects, { caption: 'Defectos (triage)', searchable: true, emptyMessage: 'Sin defectos registrados.' });

    const duplicateTable = new DataTable<Record<string, unknown>>([
      { key: 'a', label: 'Caso A', render: (r) => `${text(r.name_a)} (${text(r.test_case_id_a)})` },
      { key: 'b', label: 'Caso B', render: (r) => `${text(r.name_b)} (${text(r.test_case_id_b)})` },
      { key: 'similarity', label: 'Similitud', render: (r) => text(r.similarity, '0') },
    ], duplicateCandidates, { caption: 'Candidatos duplicados/redundantes', searchable: false, emptyMessage: 'Sin candidatos (ejecuta la busqueda).' });

    root.replaceChildren(
      pageHeader('Studio QA', 'Diseno de trabajo QA: planes, requisitos, plantillas, datos, defectos e inteligencia.'),
      el('section', { class: 'stat-grid' },
        statCard('Planes activos', String(plans.filter((p) => p.status === 'ACTIVE').length), `${plans.length} totales`),
        statCard('Historias con brecha', String(gaps), `${stories.length} historias en M-10`),
        statCard('Defectos abiertos', String(openDefects), `${defects.length} en triage`),
        statCard('Datasets', String(datasets.length), 'esquemas sin secretos'),
      ),
      el('div', { class: 'split-grid' },
        card('Nuevo plan de prueba', el('div', { class: 'form-grid' },
          formField('Nombre del plan', planName),
          formField('Objetivo del plan', planObjective),
          formField('Suites del plan', planSuitesHost),
          el('div', { class: 'form-actions' }, canManage ? button('Guardar plan', async () => {
            const checks = (planSuitesHost as any)._checks as Array<{ checked: boolean }> ?? [];
            const activeSuites = (planSuitesHost as any)._suites as Array<Record<string, unknown>> ?? [];
            const suiteIds = checks.map((c, i) => (c.checked ? text(activeSuites[i]?.suite_id, '') : '')).filter(Boolean);
            try {
              await ctx.client.upsertTestPlan(id, { name: planName.value, objective: planObjective.value, suite_ids: suiteIds });
              planName.value = ''; planObjective.value = '';
              toast('Plan guardado', 'success');
              await load();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'primary' }) : el('span', { class: 'muted' }, 'Requiere catalog:manage')),
        )),
        card('Planes', planTable.element),
      ),
      card('Requisitos y cobertura (M-10)', el('div', null,
        storyTable.element,
        canManage ? el('div', { class: 'form-grid' },
          formField('Titulo de la historia', storyTitle),
          formField('Criterios de aceptacion (uno por linea)', storyCriteria),
          el('div', { class: 'form-actions' }, button('Crear requisito', async () => {
            try {
              await ctx.client.createRequirement(id, {
                title: storyTitle.value,
                acceptance_criteria: storyCriteria.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
              });
              storyTitle.value = ''; storyCriteria.value = '';
              toast('Requisito creado', 'success');
              await load();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'primary' })),
          formField('Historia para vincular', linkStory),
          formField('Caso para vincular', linkCase),
          el('div', { class: 'form-actions' }, button('Vincular caso', async () => {
            try { await ctx.client.linkRequirementCase(id, linkStory.value, linkCase.value, true); toast('Caso vinculado', 'success'); await load(); }
            catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'secondary' })),
          el('div', { class: 'form-actions' }, button('Generar automatizaciones desde historias', async () => {
            try {
              const result = await ctx.client.generateFromStories(id, {});
              toast(`Generadas: ${String((result.generated as unknown[])?.length ?? 0)} · Omitidas: ${String((result.skipped as unknown[])?.length ?? 0)}`, 'success');
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'ghost' })),
        ) : el('p', { class: 'muted' }, 'Requiere catalog:manage para editar requisitos.'),
      ), { subtitle: 'Vincula historias de M-10 con casos de Suites y casos; las brechas se calculan contra ejecuciones reales.' }),
      el('div', { class: 'split-grid' },
        card('Plantillas de casos', el('div', { class: 'form-grid' },
          formField('Nombre de la plantilla', templateName),
          formField('Objetivo de la plantilla', templateObjective),
          formField('Pasos de la plantilla (uno por linea)', templateSteps),
          formField('Resultado esperado de la plantilla', templateExpected),
          formField('Prioridad de la plantilla', templatePriority),
          formField('Tipo de la plantilla', templateType),
          el('div', { class: 'form-actions' }, canManage ? button('Guardar plantilla', async () => {
            try {
              await ctx.client.upsertTestTemplate(id, {
                name: templateName.value,
                objective: templateObjective.value,
                steps: templateSteps.value,
                expected_result: templateExpected.value,
                priority: templatePriority.value,
                type: templateType.value,
              });
              templateName.value = ''; templateObjective.value = ''; templateSteps.value = ''; templateExpected.value = '';
              toast('Plantilla guardada', 'success');
              await load();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'primary' }) : el('span', { class: 'muted' }, 'Requiere catalog:manage')),
          formField('Plantilla a aplicar', applyTemplateSelect),
          formField('Suite destino', applySuiteSelect),
          formField('Nombre del caso aplicado (opcional)', applyCaseName),
          el('div', { class: 'form-actions' }, canManage ? button('Aplicar plantilla', async () => {
            try {
              await ctx.client.applyTestTemplate(id, applyTemplateSelect.value, {
                suite_id: applySuiteSelect.value,
                ...(applyCaseName.value.trim() ? { name: applyCaseName.value.trim() } : {}),
              });
              applyCaseName.value = '';
              toast('Caso creado desde plantilla', 'success');
              await load();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'secondary' }) : null),
        )),
        card('Catalogo de plantillas', templateTable.element),
      ),
      el('div', { class: 'split-grid' },
        card('Datos de prueba', el('div', { class: 'form-grid' },
          formField('Nombre del dataset', datasetName),
          formField('Tipo de dataset', datasetKind),
          formField('Campos del dataset (coma)', datasetFields),
          formField('Restricciones del dataset', datasetRestrictions),
          el('div', { class: 'form-actions' }, canManage ? button('Guardar dataset', async () => {
            try {
              await ctx.client.upsertTestDataSet(id, {
                name: datasetName.value,
                kind: datasetKind.value,
                fields: datasetFields.value,
                restrictions: datasetRestrictions.value,
              });
              datasetName.value = ''; datasetFields.value = ''; datasetRestrictions.value = '';
              toast('Dataset guardado', 'success');
              await load();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'primary' }) : el('span', { class: 'muted' }, 'Requiere catalog:manage')),
          previewData ? jsonDetails(previewData, 'Ver vista previa sintetica') : el('p', { class: 'muted' }, 'La vista previa solo muestra filas sinteticas por campo, sin secretos.'),
        )),
        card('Catalogo de datasets', datasetTable.element),
      ),
      el('div', { class: 'split-grid' },
        card('Nuevo defecto (triage)', el('div', { class: 'form-grid' },
          formField('Titulo del defecto', defectTitle),
          formField('ID de ejecucion (verificada)', defectExecution),
          formField('ID de caso (opcional)', defectCase),
          formField('Severidad del defecto', defectSeverity),
          el('div', { class: 'form-actions' }, canExecute ? button('Crear defecto', async () => {
            try {
              await ctx.client.createDefectM44(id, {
                title: defectTitle.value,
                execution_id: defectExecution.value.trim(),
                ...(defectCase.value.trim() ? { test_case_id: defectCase.value.trim() } : {}),
                severity: defectSeverity.value,
              });
              defectTitle.value = ''; defectExecution.value = ''; defectCase.value = '';
              toast('Defecto creado en triage', 'success');
              await load();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'primary' }) : el('span', { class: 'muted' }, 'Requiere execution:create')),
          el('p', { class: 'muted' }, 'Un FAIL no es un APP_BUG confirmado: el defecto nace en triage para clasificarlo con evidencia.'),
        )),
        card('Defectos', defectTable.element),
      ),
      card('Inteligencia de agentes', el('div', null,
        formField('Objetivo para recomendar especialistas', objectiveInput),
        el('div', { class: 'form-actions' },
          button('Recomendar especialistas', async () => {
            try {
              const result = await ctx.client.agentRecommendations(id, objectiveInput.value);
              recommendations = records(result.recommendations);
              render();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'primary' }),
          button('Buscar duplicados', async () => {
            try {
              const result = await ctx.client.duplicateCandidates(id);
              duplicateCandidates = records(result.candidates);
              render();
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'secondary' }),
        ),
        recommendations.length
          ? el('ul', { class: 'status-list' }, ...recommendations.map((r) => el('li', null,
            el('strong', null, text(r.agent_id)),
            badge(`score ${text(r.score, '0')}`),
            el('span', { class: 'muted' }, ((r.reasons as unknown[]) ?? []).map(String).join(' · ')),
          )))
          : el('p', { class: 'muted' }, 'Sin recomendaciones todavia: se calculan solo desde capacidades declaradas en el registro real de agentes.'),
        duplicateTable.element,
      )),
      card('Actividad reciente (M-29)', recentEvents.length
        ? el('ul', { class: 'status-list' }, ...recentEvents.slice(0, 20).map((e) => el('li', null,
          badge(text(e.event_type ?? e.type, 'evento')),
          el('span', null, formatDate(e.timestamp ?? e.created_at)),
          el('span', { class: 'muted' }, text(e.status ?? e.severity, '')),
        )))
        : emptyState('Sin actividad', 'M-29 aun no registro eventos en este proyecto.')),
    );
  };

  await load();
  return root;
}
