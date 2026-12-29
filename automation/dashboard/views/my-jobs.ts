/** M-56 - Mis trabajos: lista simple, filtros claros, busqueda y detalle con acceso a resultados y evidencias. */
import {
  badge, button, card, emptyState, errorState, el, friendlyErrorMessage, input, loadingState,
  pageHeader, select,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { friendlyStatus, records } from '../view-utils.js';
import type { JobKind } from '../session.js';
import { collectJobs, dateValue, jobKindIcon, loadJobDetail, type JobDetail } from './job-data.js';
import {
  evidenceDisplayName, jobDateLabel, statusGroup, STATUS_GROUP_LABELS, type JobSummary, type StatusGroup,
} from './view-shared.js';

const STATUS_OPTIONS: Array<{ value: '' | StatusGroup; label: string }> = [
  { value: '', label: 'Todos los estados' },
  { value: 'active', label: STATUS_GROUP_LABELS.active },
  { value: 'done', label: STATUS_GROUP_LABELS.done },
  { value: 'problem', label: STATUS_GROUP_LABELS.problem },
  { value: 'cancelled', label: STATUS_GROUP_LABELS.cancelled },
];

function plainBlock(title: string, items: string[], listClass = 'plain-list'): HTMLElement | null {
  if (items.length === 0) return null;
  return el('div', { class: 'plain-section' },
    el('h4', null, title),
    el('ul', { class: listClass }, ...items.map((item) => el('li', null, item))),
  );
}

function timelineBlock(detail: JobDetail): HTMLElement {
  return el('section', { class: 'job-timeline-block', 'aria-label': 'Seguimiento del trabajo' },
    el('h4', { class: 'timeline-title' }, 'Seguimiento y etapas'),
    el('p', { class: 'muted timeline-note' },
      'Estados y etapas informados por el servidor. Solo se muestran fechas y tiempos registrados; no se estiman porcentajes ni duraciones.'),
    el('ol', { class: 'timeline' },
      ...detail.timeline.map((entry) => el('li', {
        class: `timeline-item timeline-item--${entry.tone}`,
        'data-timeline-source': entry.source,
      },
      el('span', { class: 'timeline-dot', 'aria-hidden': 'true' }),
      el('div', { class: 'timeline-content' },
        el('div', { class: 'timeline-head' },
          el('strong', { class: 'timeline-label' }, entry.label),
          el('span', { class: `timeline-state timeline-state--${entry.tone}` }, entry.stateLabel),
        ),
        entry.detail ? el('p', { class: 'timeline-detail' }, entry.detail) : null,
        entry.at ? el('span', { class: 'timeline-at' }, jobDateLabel(entry.at)) : null,
      ))),
    ),
  );
}

function activityBlock(detail: JobDetail): HTMLElement {
  return el('section', { class: 'job-activity-block', 'aria-label': 'Actividad registrada' },
    el('h4', { class: 'timeline-title' }, `Actividad registrada (${detail.activity.length})`),
    detail.activity.length
      ? el('ul', { class: 'activity-feed' },
        ...detail.activity.slice(-12).reverse().map((entry) => el('li', { class: 'activity-feed-item' },
          el('div', { class: 'activity-feed-main' },
            el('strong', null, entry.label),
            entry.detail ? el('span', { class: 'muted' }, entry.detail) : null,
          ),
          entry.status ? badge(entry.status, friendlyStatus(entry.status)) : null,
          el('span', { class: 'activity-feed-time muted' }, jobDateLabel(entry.timestamp)),
        )))
      : el('p', { class: 'muted activity-empty' },
        'El servidor no registró eventos detallados para este trabajo. El seguimiento se basa en el estado y las etapas informadas.'),
  );
}

function detailCard(detail: JobDetail, ctx: ViewContext, refresh: () => void): HTMLElement {
  const { plain, job } = detail;
  const toneLabel = plain.tone === 'pass'
    ? 'Listo'
    : plain.tone === 'fail'
      ? 'Con problemas'
      : plain.tone === 'warn'
        ? 'Para revisar'
        : 'Información';
  const evidenceBlock = detail.evidence.length
    ? el('div', { class: 'plain-section' },
      el('h4', null, `Evidencias registradas (${detail.evidence.length})`),
      el('ul', { class: 'plain-list' },
        ...detail.evidence.slice(0, 5).map((item) => el('li', null, evidenceDisplayName(item))),
      ),
    )
    : null;
  return card('Detalle del trabajo', el('div', { class: 'job-detail' },
    el('div', { class: 'detail-header' },
      el('div', null,
        el('span', { class: 'detail-kicker' }, `${jobKindIcon(detail.kind)} ${job.typeLabel}`),
        el('h3', null, job.name),
        el('p', { class: 'muted' }, `Última actualización: ${jobDateLabel(job.date)}`),
      ),
      el('div', { class: 'chip-row' },
        badge(plain.statusRaw || 'UNKNOWN', job.statusFriendly),
        el('span', { class: 'badge badge--neutral' }, toneLabel),
      ),
    ),
    el('dl', { class: 'job-facts' },
      ...detail.facts.map((fact) => el('div', { class: 'job-fact' },
        el('dt', null, fact.label),
        el('dd', null, fact.value),
      )),
    ),
    timelineBlock(detail),
    el('div', { class: `result-panel result-panel--${plain.tone}` },
      el('div', { class: 'result-panel__head' },
        el('div', null,
          el('h3', null, plain.headline),
          el('p', null, plain.whatRan),
        ),
      ),
      plainBlock('Qué encontramos', plain.findings),
      plainBlock('Problemas detectados', plain.problems, 'plain-list plain-list--problems'),
      plainBlock('Próximos pasos', plain.recommendations),
      evidenceBlock,
    ),
    activityBlock(detail),
    el('details', { class: 'advanced-config' },
      el('summary', null, 'Detalle técnico'),
      el('pre', { class: 'code-block' }, JSON.stringify(detail.technical, null, 2)),
    ),
    el('div', { class: 'button-row job-detail-actions' },
      button('Ver en Resultados', () => {
        ctx.session.setFocusJob(detail.kind, detail.id);
        ctx.navigate('results');
      }, { variant: 'primary' }),
      ctx.session.can('evidence:read')
        ? button('Ver evidencias', () => {
          ctx.session.setFocusJob(detail.kind, detail.id);
          ctx.navigate('evidences');
        }, { variant: 'secondary' })
        : null,
      button('Actualizar', refresh, { variant: 'ghost' }),
      button('Cerrar', () => {
        const host = document.getElementById('job-detail-host');
        if (host) host.replaceChildren();
        for (const row of document.querySelectorAll<HTMLElement>('.job-item--active')) {
          row.classList.remove('job-item--active');
        }
      }, { variant: 'ghost' }),
    ),
  ), { className: 'job-detail-card' });
}

export async function renderMyJobs(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Mis trabajos', 'Seguí y consultá los trabajos que iniciaste en este proyecto.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Seleccioná un proyecto autorizado para ver tus trabajos.'));
    return root;
  }
  const { id } = current;
  const collection = await collectJobs(ctx, id);
  if (collection.allFailed) {
    root.appendChild(errorState(collection.failures[0]?.error, () => ctx.refresh()));
    return root;
  }
  if (collection.failures.length > 0) {
    root.appendChild(el('div', { class: 'notice notice--warn', role: 'status' },
      el('p', null, 'Algunas fuentes de trabajos no se pudieron consultar en este momento:'),
      el('ul', { class: 'plain-list' },
        ...collection.failures.map((f) => el('li', null, `${f.label}: ${friendlyErrorMessage(f.error)}`)),
      ),
    ));
  }

  const jobs = collection.jobs;
  if (jobs.length === 0) {
    root.appendChild(el('section', { class: 'empty-panel' },
      emptyState('Todavía no hay trabajos', 'Cuando inicies tu primer trabajo desde Nuevo trabajo o el Asistente IA, vas a poder seguirlo y consultarlo acá.'),
      el('div', { class: 'empty-panel-actions' },
        button('Nuevo trabajo', () => ctx.navigate('new-job'), { variant: 'primary' }),
        ctx.session.can('agent:read') ? button('Abrir Asistente IA', () => ctx.navigate('assistant'), { variant: 'secondary' }) : null,
      ),
    ));
    return root;
  }

  const focus = ctx.session.takeFocusJob();
  const search = input({
    type: 'search',
    placeholder: 'Buscar por nombre, tipo o estado...',
    'aria-label': 'Buscar trabajos',
    oninput: () => { renderList(); },
  });
  const statusFilter = select(STATUS_OPTIONS, {
    'aria-label': 'Filtrar por estado',
    onchange: () => { renderList(); },
  });
  const typeFilter = select([
    { value: '', label: 'Todos los tipos' },
    { value: 'mission', label: 'Trabajo coordinado' },
    { value: 'execution', label: 'Ejecución de pruebas' },
    { value: 'task', label: 'Tarea de agente' },
  ], {
    'aria-label': 'Filtrar por tipo',
    onchange: () => { renderList(); },
  });
  const fromDate = input({ type: 'date', 'aria-label': 'Desde', onchange: () => { renderList(); } });
  const sortSelect = select([
    { value: 'recent', label: 'Más recientes primero' },
    { value: 'old', label: 'Más antiguos primero' },
  ], { 'aria-label': 'Ordenar trabajos', onchange: () => { renderList(); } });
  const count = el('p', { class: 'muted', 'aria-live': 'polite' });
  const listHost = el('div', { class: 'job-list-host' });
  const detailHost = el('div', { class: 'detail-host', id: 'job-detail-host' });
  const clearFilters = button('Limpiar filtros', () => {
    search.value = '';
    statusFilter.value = '';
    typeFilter.value = '';
    fromDate.value = '';
    sortSelect.value = 'recent';
    renderList();
    search.focus();
  }, { variant: 'ghost' });
  let detailSequence = 0;
  let activeKey = focus ? `${focus.kind}:${focus.id}` : '';

  const markActive = (key: string): void => {
    activeKey = key;
    for (const row of listHost.querySelectorAll<HTMLElement>('.job-item')) {
      row.classList.toggle('job-item--active', row.dataset.jobKey === key);
    }
  };

  const openJob = async (kind: JobKind, jobId: string): Promise<void> => {
    const sequence = ++detailSequence;
    markActive(`${kind}:${jobId}`);
    detailHost.replaceChildren(loadingState('Cargando detalle del trabajo...'));
    try {
      const detail = await loadJobDetail(ctx.client, id, kind, jobId);
      if (sequence !== detailSequence) return;
      detailHost.replaceChildren(detailCard(detail, ctx, () => { void openJob(kind, jobId); }));
      detailHost.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (error) {
      if (sequence !== detailSequence) return;
      detailHost.replaceChildren(errorState(error, () => { void openJob(kind, jobId); }));
    }
  };

  const renderList = (): void => {
    const term = search.value.trim().toLowerCase();
    const groupFilter = statusFilter.value as '' | StatusGroup;
    const kindFilter = typeFilter.value as '' | JobKind;
    const minTime = fromDate.value ? dateValue(`${fromDate.value}T00:00:00`) : 0;
    let filtered = jobs.filter((job) => {
      const matchesTerm = !term
        || job.name.toLowerCase().includes(term)
        || job.typeLabel.toLowerCase().includes(term)
        || job.statusFriendly.toLowerCase().includes(term)
        || job.statusRaw.toLowerCase().includes(term)
        || job.id.toLowerCase().includes(term);
      const matchesGroup = !groupFilter || statusGroup(job.statusRaw) === groupFilter;
      const matchesKind = !kindFilter || job.kind === kindFilter;
      const matchesDate = !minTime || dateValue(job.date) >= minTime;
      return matchesTerm && matchesGroup && matchesKind && matchesDate;
    });
    if (sortSelect.value === 'old') filtered = filtered.slice().reverse();
    count.textContent = filtered.length === jobs.length
      ? `${jobs.length} trabajo(s) en este proyecto`
      : `Mostrando ${filtered.length} de ${jobs.length} trabajo(s)`;

    if (filtered.length === 0) {
      listHost.replaceChildren(el('div', { class: 'empty-panel' },
        emptyState('Sin coincidencias', 'Probá con otro término o quitá los filtros para ver todos tus trabajos.'),
        el('div', { class: 'empty-panel-actions' }, button('Quitar filtros', () => clearFilters.click(), { variant: 'secondary' })),
      ));
      return;
    }
    const list = el('ul', { class: 'job-list' },
      ...filtered.map((job) => {
        const item = el('li', {
          class: `job-item ${job.key === activeKey ? 'job-item--active' : ''}`.trim(),
          'data-job-key': job.key,
          'data-job-kind': job.kind,
          'data-job-id': job.id,
        },
        el('span', { class: 'job-item-icon', 'aria-hidden': 'true' }, jobKindIcon(job.kind)),
        el('div', { class: 'job-item-main' },
          el('strong', { class: 'job-item-name' }, job.name),
          el('div', { class: 'job-item-meta' },
            el('span', null, job.typeLabel),
            el('span', { 'aria-hidden': 'true' }, '·'),
            el('span', null, jobDateLabel(job.date)),
          ),
        ),
        badge(job.statusRaw || 'UNKNOWN', job.statusFriendly),
        el('div', { class: 'job-item-action' },
          button('Consultar', () => { void openJob(job.kind, job.id); }, { variant: 'secondary' }),
        ),
        );
        return item;
      }),
    );
    listHost.replaceChildren(list);
  };

  const toolbar = el('section', { class: 'card filter-card' },
    el('div', { class: 'card-body' },
      el('div', { class: 'filter-row job-filters' },
        el('div', { class: 'filter-search' }, search),
        statusFilter,
        typeFilter,
      ),
      el('details', { class: 'advanced-config filter-advanced' },
        el('summary', null, 'Filtros avanzados'),
        el('div', { class: 'filter-row' },
          fromDate,
          sortSelect,
          clearFilters,
        ),
      ),
      count,
    ),
  );
  root.appendChild(toolbar);
  root.appendChild(listHost);
  root.appendChild(detailHost);
  renderList();

  if (focus) {
    const focusJob = jobs.find((job) => job.key === `${focus.kind}:${focus.id}`);
    if (focusJob) markActive(focusJob.key);
    void openJob(focus.kind, focus.id);
  }
  return root;
}
