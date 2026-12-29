/**
 * M-56 + M-57 - Inicio: centro operativo con bienvenida simple, accesos rápidos,
 * estado real del proyecto, alertas solo si existen, trabajos en curso, recientes,
 * último resultado y actividad registrada. Sin métricas decorativas ni datos inventados.
 */
import {
  badge, button, card, el, emptyState, errorState, friendlyErrorMessage, pageHeader,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { friendlyStatus, records, summarize, text } from '../view-utils.js';
import { activityLabel, collectJobs, jobKindIcon } from './job-data.js';
import {
  interpretExecution, jobDateLabel, statusGroup, type JobSummary,
} from './view-shared.js';

function recentJobRow(job: JobSummary, ctx: ViewContext): HTMLElement {
  const open = (): void => {
    ctx.session.setFocusJob(job.kind, job.id);
    ctx.navigate('my-jobs');
  };
  return el('li', { class: 'recent-job', 'data-recent-job': job.key },
    el('span', { class: 'recent-job-icon', 'aria-hidden': 'true' }, jobKindIcon(job.kind)),
    el('div', { class: 'recent-job-main' },
      el('strong', { class: 'recent-job-name' }, job.name),
      el('div', { class: 'recent-job-meta' },
        el('span', null, job.typeLabel),
        el('span', { 'aria-hidden': 'true' }, '·'),
        el('span', null, jobDateLabel(job.date)),
      ),
    ),
    badge(job.statusRaw || 'UNKNOWN', job.statusFriendly),
    el('div', { class: 'recent-job-action' },
      button('Ver detalle', open, { variant: 'ghost' }),
    ),
  );
}

function metricCard(label: string, value: string, hint: string, tone: string): HTMLElement {
  return el('article', { class: `home-metric home-metric--${tone}` },
    el('span', { class: 'home-metric-label' }, label),
    el('strong', { class: 'home-metric-value' }, value),
    el('span', { class: 'home-metric-hint' }, hint),
  );
}

interface QuickAction {
  label: string;
  description: string;
  icon: string;
  route: Parameters<ViewContext['navigate']>[0];
  permission: string;
}

const QUICK_ACTIONS: QuickAction[] = [
  { label: 'Crear trabajo', description: 'Guía paso a paso para iniciar un trabajo', icon: '＋', route: 'new-job', permission: 'project:read' },
  { label: 'Hablar con el Asistente', description: 'Pedí un trabajo en lenguaje natural', icon: '✦', route: 'assistant', permission: 'agent:read' },
  { label: 'Ver resultados', description: 'Qué pasó, hallazgos y próximos pasos', icon: '✓', route: 'results', permission: 'metrics:read' },
  { label: 'Explorar evidencias', description: 'Archivos y pruebas agrupados por trabajo', icon: '▣', route: 'evidences', permission: 'evidence:read' },
  { label: 'Conocer agentes', description: 'Quién puede ayudarte y cómo se organizan', icon: '⚉', route: 'agents', permission: 'agent:read' },
];

export async function renderOverview(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view view--home' });
  root.appendChild(pageHeader('Inicio'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Seleccioná o creá un proyecto autorizado para empezar a trabajar.'));
    return root;
  }
  const { id, project } = current;

  const jobsPromise = collectJobs(ctx, id);
  const alertsPromise = ctx.session.can('quality:read')
    ? ctx.client.alerts(id).catch(() => null)
    : Promise.resolve(null);
  const agentsPromise = ctx.session.can('agent:read')
    ? (ctx.client.agents(id) as Promise<unknown[]>).catch(() => null)
    : Promise.resolve(null);
  const eventsPromise = ctx.session.can('event:read')
    ? ctx.client.events(id, { limit: 12 }).catch(() => null)
    : Promise.resolve(null);
  const [collection, alertsPayload, agentsPayload, eventsPayload] = await Promise.all([
    jobsPromise, alertsPromise, agentsPromise, eventsPromise,
  ]);

  root.appendChild(el('section', { class: 'home-welcome', 'aria-label': 'Acción principal' },
    el('div', { class: 'home-welcome-copy' },
      el('p', { class: 'home-project', 'data-project-id': project.project_id },
        `Proyecto activo: ${project.name} · ${project.project_id}`),
      el('h2', null, '¿Qué necesitás hacer hoy?'),
      el('p', { class: 'home-lead' },
        'Contanos qué querés revisar o ejecutar. Si preferís, empezá paso a paso con Nuevo trabajo.'),
    ),
    el('div', { class: 'home-actions' },
      ctx.session.can('project:read')
        ? button('Nuevo trabajo', () => ctx.navigate('new-job'), { variant: 'primary' })
        : null,
      ctx.session.can('agent:read')
        ? button('Abrir Asistente IA', () => ctx.navigate('assistant'), { variant: 'secondary' })
        : null,
    ),
  ));

  const quickActions = QUICK_ACTIONS.filter((action) => ctx.session.can(action.permission));
  if (quickActions.length > 0) {
    root.appendChild(el('section', { class: 'quick-grid', 'aria-label': 'Accesos rápidos' },
      ...quickActions.map((action) => el('button', {
        class: 'quick-action',
        type: 'button',
        onclick: () => ctx.navigate(action.route),
      },
      el('span', { class: 'quick-action-icon', 'aria-hidden': 'true' }, action.icon),
      el('strong', null, action.label),
      el('span', { class: 'muted' }, action.description),
      )),
    ));
  }

  // Alertas: solo se muestran si existen y la sesión puede consultarlas.
  const alertList = alertsPayload ? records((alertsPayload as Record<string, unknown>).alerts) : [];
  if (alertList.length > 0) {
    root.appendChild(el('section', { class: 'home-alerts card', 'aria-label': 'Necesita tu atención' },
      el('div', { class: 'card-header' },
        el('div', null,
          el('h2', { class: 'card-title' }, 'Necesita tu atención'),
          el('p', { class: 'card-subtitle' }, `${alertList.length} alerta(s) abierta(s) en este proyecto.`),
        ),
        ctx.session.can('quality:read')
          ? button('Ver alertas', () => ctx.navigate('quality'), { variant: 'ghost' })
          : null,
      ),
      el('ul', { class: 'status-list home-alert-list' },
        ...alertList.slice(0, 3).map((alert) => el('li', null,
          el('span', null, alertHeadline(alert)),
          badge(text(alert.status ?? alert.severity), friendlyStatusOf(alert.status ?? alert.severity)),
        )),
      ),
    ));
  }

  if (collection.allFailed) {
    root.appendChild(errorState(collection.failures[0]?.error, () => ctx.refresh()));
    return root;
  }
  if (collection.failures.length > 0) {
    root.appendChild(el('div', { class: 'notice notice--warn', role: 'status' },
      el('p', null, `No se pudieron consultar algunos trabajos: ${collection.failures
        .map((f) => `${f.label} (${friendlyErrorMessage(f.error)})`).join(' · ')}.`),
    ));
  }

  const jobs = collection.jobs;
  if (jobs.length === 0) {
    root.appendChild(el('section', { class: 'home-recent empty-panel', 'aria-label': 'Trabajos recientes' },
      emptyState(
        'Todavía no hay trabajos en este proyecto',
        'Cuando inicies tu primer trabajo desde Nuevo trabajo o el Asistente IA, vas a poder seguirlo desde acá.',
      ),
    ));
    return root;
  }

  // Estado operativo real: todo se calcula con trabajos, alertas y agentes informados por el servidor.
  const activeJobs = jobs.filter((job) => statusGroup(job.statusRaw) === 'active');
  const doneJobs = jobs.filter((job) => statusGroup(job.statusRaw) === 'done');
  const problemJobs = jobs.filter((job) => statusGroup(job.statusRaw) === 'problem');
  const agents = agentsPayload ? records(agentsPayload) : [];
  const availableAgents = agents.filter((agent) => text((agent.availability as Record<string, unknown>)?.state) === 'AVAILABLE').length;
  const metrics: HTMLElement[] = [
    metricCard('Trabajos registrados', String(jobs.length),
      `${collection.missions.length} coordinado(s) · ${collection.executions.length} ejecución(es) · ${collection.tasks.length} tarea(s)`, 'neutral'),
    metricCard('En curso', String(activeJobs.length),
      activeJobs.length ? 'Pendientes o ejecutándose ahora' : 'Nada en ejecución ahora', activeJobs.length ? 'active' : 'neutral'),
    metricCard('Completados', String(doneJobs.length), 'Con resultado informado sin problemas', doneJobs.length ? 'done' : 'neutral'),
    metricCard('Con problemas', String(problemJobs.length),
      problemJobs.length ? 'Fallidos o bloqueados para revisar' : 'Sin fallos ni bloqueos registrados', problemJobs.length ? 'failed' : 'neutral'),
  ];
  if (alertList.length > 0) {
    metrics.push(metricCard('Alertas abiertas', String(alertList.length), 'Requieren revisión en Alertas y calidad', 'warn'));
  }
  if (agentsPayload) {
    metrics.push(metricCard('Agentes disponibles', `${availableAgents} de ${agents.length}`, 'Según el estado informado por el catálogo', availableAgents > 0 ? 'done' : 'neutral'));
  }
  root.appendChild(el('section', { class: 'home-section', 'aria-label': 'Estado del proyecto' },
    el('div', { class: 'section-heading' },
      el('h2', null, 'Estado del proyecto'),
      el('p', { class: 'muted' }, 'Resumen real de la actividad registrada en este proyecto.'),
    ),
    el('div', { class: 'home-metrics' }, ...metrics),
  ));

  if (activeJobs.length > 0) {
    root.appendChild(card('En curso ahora', el('ul', { class: 'active-job-list' },
      ...activeJobs.slice(0, 4).map((job) => el('li', { class: 'active-job', 'data-active-job': job.key },
        el('span', { class: 'recent-job-icon', 'aria-hidden': 'true' }, jobKindIcon(job.kind)),
        el('div', { class: 'recent-job-main' },
          el('strong', { class: 'recent-job-name' }, job.name),
          el('div', { class: 'recent-job-meta' },
            el('span', null, job.typeLabel),
            el('span', { 'aria-hidden': 'true' }, '·'),
            el('span', null, jobDateLabel(job.date)),
          ),
        ),
        badge(job.statusRaw || 'UNKNOWN', job.statusFriendly),
        el('div', { class: 'recent-job-action' },
          button('Seguir', () => {
            ctx.session.setFocusJob(job.kind, job.id);
            ctx.navigate('my-jobs');
          }, { variant: 'secondary' }),
        ),
      )),
    ), {
      subtitle: `${activeJobs.length} trabajo(s) en curso. Podés abrir su seguimiento en Mis trabajos.`,
      className: 'home-active',
    }));
  }

  const recent = jobs.slice(0, 5);
  root.appendChild(card('Trabajos recientes', el('ul', { class: 'recent-job-list' },
    ...recent.map((job) => recentJobRow(job, ctx)),
  ), {
    subtitle: `${jobs.length} trabajo(s) en total en este proyecto.`,
    actions: ctx.session.can('mission:read')
      ? button('Ver todos', () => ctx.navigate('my-jobs'), { variant: 'ghost' })
      : null,
    className: 'home-recent',
  }));

  // Último resultado de pruebas informado, con interpretación comprensible.
  const latestExecution = jobs.find((job) => job.kind === 'execution');
  if (latestExecution) {
    const plain = interpretExecution(latestExecution.raw);
    root.appendChild(card('Último resultado de pruebas', el('div', { class: `home-latest-result home-latest-result--${plain.tone}` },
      el('div', null,
        el('strong', null, plain.headline),
        el('p', { class: 'muted' }, plain.whatRan),
      ),
      el('div', { class: 'button-row' },
        button('Ver resultado', () => {
          ctx.session.setFocusJob('execution', latestExecution.id);
          ctx.navigate('results');
        }, { variant: 'secondary' }),
      ),
    ), {
      subtitle: `${latestExecution.name} · ${jobDateLabel(latestExecution.date)}`,
      className: 'home-result',
    }));
  }

  // Actividad reciente: solo eventos reales del proyecto; si no hay, no se muestra la sección.
  const recentEvents = records(eventsPayload?.data)
    .slice()
    .sort((a, b) => Date.parse(text(b.timestamp, '')) - Date.parse(text(a.timestamp, '')))
    .slice(0, 6);
  if (recentEvents.length > 0) {
    root.appendChild(card('Actividad reciente', el('ul', { class: 'home-activity-list' },
      ...recentEvents.map((event) => el('li', { class: 'home-activity-item' },
        el('span', { class: 'home-activity-dot', 'aria-hidden': 'true' }),
        el('div', { class: 'home-activity-main' },
          el('strong', null, activityLabel(event.event_type)),
          el('span', { class: 'muted' }, jobDateLabel(event.timestamp)),
        ),
        badge(text(event.status, ''), friendlyStatus(event.status)),
      )),
    ), {
      subtitle: 'Eventos registrados por la plataforma en este proyecto.',
      actions: ctx.session.can('event:read')
        ? button('Ver actividad', () => ctx.navigate('observability'), { variant: 'ghost' })
        : null,
      className: 'home-activity',
    }));
  }
  return root;
}

function alertHeadline(alert: Record<string, unknown>): string {
  const type = text(alert.type).toUpperCase();
  if (type === 'UNHEALTHY_COMPONENT') {
    const raw = text(alert.description);
    const names = raw.includes(':')
      ? raw.split(':').slice(1).join(':').split(',').map((name) => name.trim()).filter(Boolean)
      : [];
    return names.length
      ? `Hay ${names.length} componente(s) de la plataforma que requieren revisión.`
      : 'La plataforma detectó componentes que requieren revisión.';
  }
  if (type === 'MISSION_BLOCKED') return 'Un trabajo coordinado quedó bloqueado y necesita revisión.';
  return summarize(alert.description ?? alert.type ?? alert.alert_id, 120);
}

function friendlyStatusOf(value: unknown): string {
  const raw = text(value, '').toUpperCase();
  const map: Record<string, string> = {
    OPEN: 'Abierta', ACKNOWLEDGED: 'Reconocida', RESOLVED: 'Resuelta', DISMISSED: 'Descartada',
    CRITICAL: 'Crítica', HIGH: 'Alta', MEDIUM: 'Media', LOW: 'Baja', INFO: 'Informativa',
  };
  return map[raw] ?? (raw || 'Alerta');
}
