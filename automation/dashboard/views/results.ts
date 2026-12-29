/** M-56 - Resultados: interpretación comprensible primero, detalle técnico bajo demanda. */
import {
  badge, button, card, el, emptyState, errorState, friendlyErrorMessage, loadingState, pageHeader, select,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import type { JobKind } from '../session.js';
import { collectJobs, jobKindIcon, loadJobDetail } from './job-data.js';
import {
  evidenceDisplayName, jobDateLabel, type JobSummary, type PlainResult,
} from './view-shared.js';

function toneText(tone: PlainResult['tone']): string {
  if (tone === 'pass') return 'Listo';
  if (tone === 'fail') return 'Con problemas';
  if (tone === 'warn') return 'Para revisar';
  return 'Información';
}

function plainBlock(title: string, items: string[], listClass = 'plain-list'): HTMLElement | null {
  if (items.length === 0) return null;
  return el('div', { class: 'plain-section' },
    el('h4', null, title),
    el('ul', { class: listClass }, ...items.map((item) => el('li', null, item))),
  );
}

function resultPanel(
  detail: Awaited<ReturnType<typeof loadJobDetail>>,
  ctx: ViewContext,
  projectId: string,
): HTMLElement {
  const { job, plain, technical, evidence } = detail;
  const evidenceNames = evidence.slice(0, 6).map((item) => evidenceDisplayName(item));
  return el('div', { class: 'result-card', 'data-result-job': `${detail.kind}:${detail.id}` },
    el('section', { class: `result-panel result-panel--${plain.tone}`, 'aria-label': 'Resultado del trabajo' },
      el('div', { class: 'result-panel__head' },
        el('div', null,
          el('span', { class: 'detail-kicker' }, `${jobKindIcon(job.kind)} ${job.typeLabel}`),
          el('h2', { class: 'result-headline' }, plain.headline),
          el('p', { class: 'result-what' }, plain.whatRan),
        ),
        el('div', { class: 'result-badges' },
          badge(plain.statusRaw || 'UNKNOWN', job.statusFriendly),
          el('span', { class: 'badge badge--neutral' }, toneText(plain.tone)),
        ),
      ),
      el('dl', { class: 'result-meta' },
        el('div', null, el('dt', null, 'Trabajo'), el('dd', null, job.name)),
        el('div', null, el('dt', null, 'Última actualización'), el('dd', null, jobDateLabel(job.date))),
      ),
      plainBlock('Qué encontramos', plain.findings),
      plainBlock('Problemas detectados', plain.problems, 'plain-list plain-list--problems'),
      plainBlock('Próximos pasos', plain.recommendations),
      evidenceNames.length
        ? el('div', { class: 'plain-section' },
          el('h4', null, 'Evidencias registradas'),
          el('ul', { class: 'plain-list' }, ...evidenceNames.map((name) => el('li', null, name))),
        )
        : null,
      plain.findings.length === 0 && plain.problems.length === 0 && plain.recommendations.length === 0
        ? el('p', { class: 'muted' }, 'El servidor no informó más detalles para este trabajo.')
        : null,
    ),
    el('div', { class: 'result-actions button-row' },
      ctx.session.can('mission:read')
        ? button('Ver en Mis trabajos', () => {
          ctx.session.setFocusJob(job.kind, job.id);
          ctx.navigate('my-jobs');
        }, { variant: 'secondary' })
        : null,
      ctx.session.can('evidence:read')
        ? button('Ver evidencias', () => {
          ctx.session.setFocusJob(job.kind, job.id);
          ctx.navigate('evidences');
        }, { variant: 'secondary' })
        : null,
      ctx.session.can('quality:read')
        ? button('Abrir Alertas y calidad', () => ctx.navigate('quality'), { variant: 'ghost' })
        : null,
      button('Actualizar', () => {
        ctx.session.setFocusJob(job.kind, job.id);
        ctx.refresh();
      }, { variant: 'ghost' }),
    ),
    el('details', { class: 'advanced-config result-technical' },
      el('summary', null, 'Ver detalle técnico'),
      el('p', { class: 'muted' }, 'Datos originales del servidor para revisión técnica. No se modifican ni se resumen acá.'),
      el('pre', { class: 'code-block' }, JSON.stringify(technical, null, 2)),
      el('details', { class: 'json-details nested-details' },
        el('summary', null, 'Identificadores del trabajo'),
        el('dl', { class: 'kv-grid' },
          el('dt', null, 'Proyecto'), el('dd', null, projectId),
          el('dt', null, 'Tipo de trabajo'), el('dd', null, job.kind),
          el('dt', null, 'Identificador'), el('dd', null, job.id),
          el('dt', null, 'Estado del servidor'), el('dd', null, plain.statusRaw || 'no informado'),
        ),
      ),
    ),
  );
}

export async function renderResults(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Resultados', 'Qué se ejecutó, qué encontramos y qué conviene hacer ahora. Los datos provienen de trabajos reales del proyecto.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Seleccioná un proyecto autorizado para consultar resultados.'));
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
      el('p', null, 'Algunas fuentes de resultados no se pudieron consultar en este momento:'),
      el('ul', { class: 'plain-list' },
        ...collection.failures.map((f) => el('li', null, `${f.label}: ${friendlyErrorMessage(f.error)}`)),
      ),
    ));
  }
  const jobs = collection.jobs;
  if (jobs.length === 0) {
    root.appendChild(el('section', { class: 'empty-panel' },
      emptyState('Todavía no hay resultados', 'Cuando termines un trabajo desde Nuevo trabajo o el Asistente IA, acá vas a ver qué pasó y qué conviene hacer.'),
      el('div', { class: 'empty-panel-actions' },
        button('Nuevo trabajo', () => ctx.navigate('new-job'), { variant: 'primary' }),
        ctx.session.can('agent:read') ? button('Abrir Asistente IA', () => ctx.navigate('assistant'), { variant: 'secondary' }) : null,
      ),
    ));
    return root;
  }

  const focus = ctx.session.takeFocusJob();
  const jobOptionLabel = (job: JobSummary): string => {
    const which = job.kind === 'mission' ? 'Trabajo coordinado' : job.kind === 'execution' ? 'Ejecución' : 'Agente';
    return `${which} · ${job.name} · ${job.statusFriendly}`;
  };
  const picker = select(
    jobs.map((job) => ({ value: job.key, label: jobOptionLabel(job) })),
    { 'aria-label': 'Elegir trabajo para ver su resultado' },
  );
  const selectedJob = (focus && jobs.find((job) => job.key === `${focus.kind}:${focus.id}`)) || jobs[0];
  picker.value = selectedJob.key;

  const detailHost = el('div', { class: 'result-host', 'aria-live': 'polite' });
  let sequence = 0;
  let currentKey = selectedJob.key;

  const loadSelected = async (key: string): Promise<void> => {
    const job = jobs.find((candidate) => candidate.key === key);
    if (!job) return;
    const request = ++sequence;
    currentKey = job.key;
    detailHost.replaceChildren(loadingState('Preparando el resultado...'));
    try {
      const detail = await loadJobDetail(ctx.client, id, job.kind, job.id);
      if (request !== sequence) return;
      detailHost.replaceChildren(resultPanel(detail, ctx, id));
    } catch (error) {
      if (request !== sequence) return;
      detailHost.replaceChildren(errorState(error, () => { void loadSelected(key); }));
    }
  };

  picker.addEventListener('change', () => { void loadSelected(picker.value); });

  const toolbar = card('Elegir trabajo', el('div', { class: 'result-picker' },
    picker,
    button('Actualizar lista', () => ctx.refresh(), { variant: 'ghost' }),
  ), {
    subtitle: `${jobs.length} trabajo(s) disponibles en el proyecto.`,
    className: 'result-picker-card',
  });
  root.appendChild(toolbar);
  root.appendChild(detailHost);
  void loadSelected(selectedJob.key);
  return root;
}
