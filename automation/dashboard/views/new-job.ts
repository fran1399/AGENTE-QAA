/**
 * M-56 - Nuevo trabajo: guia paso a paso sobre las APIs reales de M-31.
 *
 * Pasos: 1) que quiere hacer, 2) datos necesarios, 3) confirmacion,
 * 4) inicio y progreso, 5) resultado comprensible con detalle tecnico.
 * No simula capacidades: cada opcion ejecuta un endpoint real y respeta
 * los permisos efectivos de la sesion.
 */
import {
  badge, button, el, emptyState, errorState, formField, input, pageHeader,
  select, textarea, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { friendlyStatus, records, summarize, text } from '../view-utils.js';
import {
  agentDisplayName, evidenceDisplayName, interpretExecution, interpretMission, interpretTask,
  priorityLabel, type PlainResult,
} from './view-shared.js';

type CapabilityId = 'coordinated' | 'execution' | 'quality' | 'coverage' | 'agent';

interface CapabilityDef {
  id: CapabilityId;
  title: string;
  icon: string;
  short: string;
  description: string;
  /** Permisos reales que exige el backend para ejecutar la capacidad. */
  permissions: string[];
  missingReason: string;
}

const CAPABILITIES: CapabilityDef[] = [
  {
    id: 'coordinated',
    title: 'Trabajo coordinado',
    icon: '◈',
    short: 'QANTERA planifica las etapas y asigna agentes especialistas.',
    description: 'Describí un objetivo y QANTERA arma un plan, reparte el trabajo entre agentes y hace el seguimiento.',
    permissions: ['mission:create', 'agent:execute'],
    missingReason: 'Tu sesión no tiene permiso para crear y ejecutar trabajos coordinados.',
  },
  {
    id: 'execution',
    title: 'Ejecución de pruebas',
    icon: '▶',
    short: 'Corre una política de calidad y registra casos, reportes y evidencias.',
    description: 'Iniciá una corrida de pruebas del pipeline QA con una política configurada en el proyecto.',
    permissions: ['execution:create'],
    missingReason: 'Tu sesión no tiene permiso para iniciar ejecuciones de pruebas.',
  },
  {
    id: 'quality',
    title: 'Evaluar calidad',
    icon: '⚠',
    short: 'Evalúa las reglas de calidad configuradas y genera alertas si corresponde.',
    description: 'Revisa los datos reales del proyecto contra las reglas de calidad y registra las alertas detectadas.',
    permissions: ['quality:manage'],
    missingReason: 'Tu sesión no tiene permiso para evaluar y gestionar la calidad.',
  },
  {
    id: 'coverage',
    title: 'Revisar cobertura de requisitos',
    icon: '☰',
    short: 'Consulta qué requisitos tienen casos de prueba y cuáles faltan.',
    description: 'Consulta la cobertura actual entre las historias del proyecto y los casos de prueba registrados.',
    permissions: ['project:read'],
    missingReason: 'Tu sesión no tiene permiso para consultar la cobertura del proyecto.',
  },
  {
    id: 'agent',
    title: 'Delegar tarea a un agente',
    icon: '✦',
    short: 'Pedile una tarea puntual a un agente especialista.',
    description: 'Elegí un agente del catálogo y describí exactamente qué tarea querés que haga.',
    permissions: ['agent:execute'],
    missingReason: 'Tu sesión no tiene permiso para ejecutar agentes.',
  },
];

type JobRef = { kind: 'mission' | 'execution' | 'task'; id: string };

interface Outcome {
  tone: PlainResult['tone'];
  headline: string;
  whatRan: string;
  findings: string[];
  problems: string[];
  recommendations: string[];
  technical: unknown;
  evidence?: Array<Record<string, unknown>>;
}

interface WizardState {
  step: 1 | 2 | 3 | 4 | 5;
  capability: CapabilityId | null;
  objective: string;
  priority: string;
  notes: string;
  policyId: string;
  eventType: string;
  actions: string;
  ref: string;
  agentId: string;
  prompt: string;
  running: boolean;
  job: JobRef | null;
  outcome: Outcome | null;
  error: unknown | null;
}

const STEP_LABELS = [
  '¿Qué querés hacer?',
  'Datos necesarios',
  'Confirmá el trabajo',
  'Inicio y progreso',
  'Resultado',
];

const TERMINAL = new Set(['COMPLETED', 'FAILED', 'CANCELLED', 'BLOCKED']);

function statusTone(tone: PlainResult['tone']): 'pass' | 'fail' | 'warn' | 'neutral' {
  return tone;
}

export async function renderNewJob(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Nuevo trabajo', 'Respondé unas preguntas simples y QANTERA se encarga del resto.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Seleccioná un proyecto autorizado para iniciar un trabajo.'));
    return root;
  }
  const { id } = current;

  // Datos reales para los formularios (politicas M-30 y catalogo de agentes).
  const [policiesRes, agentsRes] = await Promise.allSettled([
    Promise.resolve(ctx.client.pipelinePolicies(id)),
    Promise.resolve(ctx.client.agents(id)),
  ]);
  const policies = policiesRes.status === 'fulfilled' ? records(policiesRes.value) : [];
  const agents = agentsRes.status === 'fulfilled' ? records(agentsRes.value) : [];
  const loadNotes: string[] = [];
  if (policiesRes.status === 'rejected') {
    loadNotes.push('No se pudieron leer las políticas de calidad del servidor; podés escribir el identificador de política manualmente.');
  }
  if (agentsRes.status === 'rejected') {
    loadNotes.push('No se pudo leer el catálogo de agentes; el trabajo coordinado y la revisión de cobertura siguen disponibles.');
  }
  const defaultPolicy = text(policies[0]?.policy_id, 'POLICY-FULL');
  const defaultAgent = text(agents[0]?.agent_id, '');

  const state: WizardState = {
    step: 1,
    capability: null,
    objective: '',
    priority: 'MEDIUM',
    notes: '',
    policyId: defaultPolicy,
    eventType: 'REGRESSION_REQUEST',
    actions: 'RUN_FULL',
    ref: '',
    agentId: defaultAgent,
    prompt: '',
    running: false,
    job: null,
    outcome: null,
    error: null,
  };

  let timer: ReturnType<typeof setInterval> | undefined;
  let active = true;
  const stopTimer = (): void => { if (timer) { clearInterval(timer); timer = undefined; } };
  ctx.registerCleanup(() => { active = false; stopTimer(); });

  const capabilityAvailable = (cap: CapabilityDef): boolean =>
    cap.permissions.every((permission) => ctx.session.can(permission));

  const wizardHost = el('div', { class: 'wizard' });
  const validationHost = el('div', { class: 'field-error', role: 'alert', 'aria-live': 'assertive' });
  const setValidation = (message: string): void => { validationHost.textContent = message; };

  const renderStepper = (): HTMLElement => el('ol', { class: 'stepper', 'aria-label': 'Pasos para iniciar un trabajo' },
    ...STEP_LABELS.map((label, index) => {
      const stepNumber = index + 1;
      const currentStep = state.step === stepNumber;
      const done = state.step > stepNumber;
      return el('li', {
        class: `stepper__item ${currentStep ? 'stepper__item--current' : ''} ${done ? 'stepper__item--done' : ''}`.trim(),
        ...(currentStep ? { 'aria-current': 'step' } : {}),
      },
      el('span', { class: 'stepper__number', 'aria-hidden': 'true' }, done ? '✓' : String(stepNumber)),
      el('span', { class: 'stepper__label' }, label));
    }),
  );

  const step1 = (): HTMLElement => {
    const grid = el('div', { class: 'capability-grid' });
    for (const cap of CAPABILITIES) {
      const available = capabilityAvailable(cap);
      const selected = state.capability === cap.id;
      const cardEl = el('button', {
        type: 'button',
        class: `choice-card ${selected ? 'choice-card--selected' : ''} ${available ? '' : 'choice-card--disabled'}`.trim(),
        'aria-pressed': selected ? 'true' : 'false',
        'data-capability': cap.id,
        'data-available': available ? 'true' : 'false',
        onclick: () => {
          if (!available) {
            const reason = `${cap.title}: ${cap.missingReason} (${cap.permissions.join(', ')}).`;
            setValidation(reason);
            toast(reason, 'info');
            return;
          }
          state.capability = cap.id;
          state.outcome = null;
          state.error = null;
          setValidation('');
          render();
        },
      },
      el('span', { class: 'choice-card__icon', 'aria-hidden': 'true' }, cap.icon),
      el('span', { class: 'choice-card__body' },
        el('strong', null, cap.title),
        el('span', { class: 'choice-card__short' }, cap.short),
        available ? null : el('span', { class: 'choice-card__reason' }, cap.missingReason),
      ));
      grid.appendChild(cardEl);
    }
    const hasAny = CAPABILITIES.some(capabilityAvailable);
    return el('div', { class: 'wizard-body' },
      el('p', { class: 'wizard-intro' }, 'Elegí qué querés hacer. Solo se muestran capacidades reales de la plataforma.'),
      grid,
      hasAny ? null : el('p', { class: 'notice' }, 'Tu sesión puede consultar información, pero no tiene permisos para iniciar trabajos. Igual podés revisar la cobertura de requisitos.'),
      validationHost,
      el('div', { class: 'wizard-actions' },
        button('Continuar', () => {
          if (!state.capability) {
            setValidation('Elegí una opción para continuar.');
            return;
          }
          const cap = CAPABILITIES.find((c) => c.id === state.capability);
          if (!cap || !capabilityAvailable(cap)) {
            setValidation('La opción elegida no está disponible para tu sesión.');
            return;
          }
          state.step = 2;
          setValidation('');
          render();
        }, { variant: 'primary' }),
      ),
    );
  };

  const capabilityDef = (): CapabilityDef | undefined => CAPABILITIES.find((c) => c.id === state.capability);

  const step2 = (): HTMLElement => {
    const cap = capabilityDef();
    if (!cap) { state.step = 1; return step1(); }
    const fields: HTMLElement[] = [];
    let focusTarget: HTMLElement | null = null;

    if (cap.id === 'coordinated') {
      const objective = textarea({
        rows: 3,
        value: state.objective,
        placeholder: 'Ej.: Revisá la calidad del último cambio y contame qué riesgos ves.',
        oninput: (event: Event) => { state.objective = (event.target as HTMLTextAreaElement).value; },
      });
      focusTarget = objective;
      const priority = select([
        { value: 'MEDIUM', label: 'Normal' },
        { value: 'HIGH', label: 'Alta' },
        { value: 'LOW', label: 'Baja' },
        { value: 'CRITICAL', label: 'Crítica' },
      ], { value: state.priority, onchange: (event: Event) => { state.priority = (event.target as HTMLSelectElement).value; } });
      const notes = textarea({
        rows: 2,
        value: state.notes,
        placeholder: 'Contexto adicional para el equipo (opcional)',
        oninput: (event: Event) => { state.notes = (event.target as HTMLTextAreaElement).value; },
      });
      fields.push(
        formField('¿Qué querés lograr?', objective, 'Requerido. Contá el objetivo con tus palabras (mínimo 3 caracteres).'),
        el('details', { class: 'advanced-config' },
          el('summary', null, 'Opciones avanzadas'),
          el('div', { class: 'form-grid' },
            formField('Prioridad', priority, 'Solo aplica a trabajos coordinados. Por defecto, normal.'),
            formField('Contexto adicional', notes, 'Opcional. Se envía al planificador junto con el objetivo.'),
          ),
        ),
      );
    } else if (cap.id === 'execution') {
      const policyOptions = policies.length
        ? policies.map((policy) => ({
          value: text(policy.policy_id),
          label: `${text(policy.name, text(policy.policy_id))} · ${text(policy.policy_id)}`,
        }))
        : [];
      const policyControl = policyOptions.length
        ? select(policyOptions, { value: state.policyId, onchange: (event: Event) => { state.policyId = (event.target as HTMLSelectElement).value; } })
        : input({ value: state.policyId, placeholder: 'POLICY-FULL', oninput: (event: Event) => { state.policyId = (event.target as HTMLInputElement).value; } });
      focusTarget = policyControl;
      const eventType = select([
        { value: 'REGRESSION_REQUEST', label: 'Regresión (REGRESSION_REQUEST)' },
        { value: 'SMOKE_REQUEST', label: 'Smoke (SMOKE_REQUEST)' },
        { value: 'PUSH', label: 'Push (PUSH)' },
        { value: 'PULL_REQUEST', label: 'Pull request (PULL_REQUEST)' },
        { value: 'SCHEDULE', label: 'Programada (SCHEDULE)' },
      ], { value: state.eventType, onchange: (event: Event) => { state.eventType = (event.target as HTMLSelectElement).value; } });
      const actions = input({
        value: state.actions,
        placeholder: 'Automático (según el evento)',
        oninput: (event: Event) => { state.actions = (event.target as HTMLInputElement).value; },
      });
      const ref = input({
        value: state.ref,
        placeholder: 'refs/heads/main',
        oninput: (event: Event) => { state.ref = (event.target as HTMLInputElement).value; },
      });
      fields.push(
        formField('Política de calidad', policyControl, policies.length
          ? 'Requerido. Las políticas se leen del servidor real.'
          : 'No hay políticas listadas; escribí el identificador de la política a aplicar.'),
        el('details', { class: 'advanced-config' },
          el('summary', null, 'Opciones avanzadas'),
          el('div', { class: 'form-grid' },
            formField('Tipo de evento', eventType),
            formField('Acciones solicitadas (separadas por coma)', actions, 'Opcional. Si lo dejás vacío, la política decide según el tipo de evento. Si escribís acciones, por ejemplo RUN_FULL, se solicitan esas.'),
            formField('Referencia de código (opcional)', ref, 'Por ejemplo, la rama o tag a evaluar.'),
          ),
        ),
      );
    } else if (cap.id === 'quality') {
      fields.push(el('p', {
        class: 'notice',
      }, 'La evaluación usa las reglas de calidad configuradas y los datos reales del proyecto. No requiere datos adicionales.'));
    } else if (cap.id === 'coverage') {
      fields.push(el('p', {
        class: 'notice',
      }, 'Se consultan las historias del proyecto y los casos de prueba registrados. Es una consulta de solo lectura.'));
    } else if (cap.id === 'agent') {
      const agentSelect = select([
        { value: '', label: 'Elegí un agente' },
        ...agents.map((agent) => ({
          value: text(agent.agent_id),
          label: `${agentDisplayName(agent.agent_id)} · ${text(agent.agent_id)}`,
        })),
      ], { value: state.agentId, onchange: (event: Event) => { state.agentId = (event.target as HTMLSelectElement).value; } });
      const prompt = textarea({
        rows: 3,
        value: state.prompt,
        placeholder: 'Ej.: Revisá los casos de prueba de este proyecto y marcá los que tienen huecos de cobertura.',
        oninput: (event: Event) => { state.prompt = (event.target as HTMLTextAreaElement).value; },
      });
      focusTarget = prompt;
      fields.push(
        formField('Agente', agentSelect, agents.length
          ? 'Requerido. Se muestran los agentes reales del catálogo.'
          : 'No se pudo cargar el catálogo de agentes; recargá la vista para volver a intentar.'),
        formField('¿Qué tarea le querés pedir?', prompt, 'Requerido. Describí la tarea concreta que debe realizar el agente.'),
      );
    }

    return el('div', { class: 'wizard-body' },
      el('div', { class: 'wizard-summary' },
        el('span', { class: 'choice-card__icon', 'aria-hidden': 'true' }, cap.icon),
        el('div', null,
          el('strong', null, cap.title),
          el('p', { class: 'muted' }, cap.description),
        ),
      ),
      loadNotes.length ? el('div', { class: 'notice' }, ...loadNotes.map((note) => el('p', null, note))) : null,
      el('div', { class: 'form-grid' }, ...fields),
      validationHost,
      el('div', { class: 'wizard-actions' },
        button('Volver', () => { state.step = 1; setValidation(''); render(); }, { variant: 'ghost' }),
        button('Revisar', () => { if (validateStep2(cap, focusTarget)) { state.step = 3; setValidation(''); render(); } }, { variant: 'primary' }),
      ),
    );
  };

  const validateStep2 = (cap: CapabilityDef, focusTarget: HTMLElement | null): boolean => {
    if (cap.id === 'coordinated' && state.objective.trim().length < 3) {
      setValidation('Escribí un objetivo de al menos 3 caracteres.');
      focusTarget?.focus();
      toast('Escribí un objetivo de al menos 3 caracteres', 'error');
      return false;
    }
    if (cap.id === 'execution' && state.policyId.trim().length === 0) {
      setValidation('Indicá la política de calidad que querés aplicar.');
      focusTarget?.focus();
      toast('Indicá la política de calidad', 'error');
      return false;
    }
    if (cap.id === 'agent') {
      if (!state.agentId) {
        setValidation('Elegí el agente que va a hacer la tarea.');
        return false;
      }
      if (state.prompt.trim().length < 5) {
        setValidation('Contá un poco más qué necesitás (al menos 5 caracteres).');
        focusTarget?.focus();
        toast('Describí la tarea un poco más', 'error');
        return false;
      }
    }
    return true;
  };

  const summaryRows = (cap: CapabilityDef): Array<[string, string]> => {
    const rows: Array<[string, string]> = [
      ['Proyecto', `${current.project.name} (${current.project.project_id})`],
      ['Tipo de trabajo', cap.title],
    ];
    if (cap.id === 'coordinated') {
      rows.push(['Objetivo', state.objective.trim()], ['Prioridad', priorityLabel(state.priority)]);
      if (state.notes.trim()) rows.push(['Contexto adicional', state.notes.trim()]);
      rows.push(['Responsable', 'QANTERA coordina y asigna los agentes automáticamente']);
    } else if (cap.id === 'execution') {
      const policy = policies.find((p) => text(p.policy_id) === state.policyId);
      rows.push(
        ['Política', policy ? `${text(policy.name, state.policyId)} (${state.policyId})` : state.policyId],
        ['Tipo de evento', state.eventType],
        ['Acciones solicitadas', state.actions.split(',').map((a) => a.trim()).filter(Boolean).join(', ') || 'Automático (según el tipo de evento)'],
      );
      if (state.ref.trim()) rows.push(['Referencia', state.ref.trim()]);
    } else if (cap.id === 'quality') {
      rows.push(['Alcance', 'Reglas de calidad configuradas y datos reales del proyecto']);
    } else if (cap.id === 'coverage') {
      rows.push(['Alcance', 'Historias del proyecto y casos de prueba registrados (solo lectura)']);
    } else if (cap.id === 'agent') {
      rows.push(['Agente', `${agentDisplayName(state.agentId)} (${state.agentId})`], ['Tarea', state.prompt.trim()]);
    }
    return rows;
  };

  const nextStepsFor = (cap: CapabilityDef): string[] => {
    if (cap.id === 'coordinated') {
      const lines = ['QANTERA crea un trabajo coordinado con un plan de etapas y asigna agentes del catálogo.'];
      if (agents.length > 0) {
        lines.push(`Hay ${agents.length} agentes registrados en el catálogo disponibles para coordinar el trabajo.`);
      }
      lines.push('Vas a poder seguir el avance, las etapas y el resultado en Mis trabajos.');
      return lines;
    }
    if (cap.id === 'execution') {
      return [
        'Se inicia una ejecución real de pruebas con la política seleccionada.',
        'Los casos, resultados y evidencias quedan disponibles en Mis trabajos, Resultados y Evidencias.',
      ];
    }
    if (cap.id === 'quality') {
      return [
        'Se evalúan las reglas de calidad configuradas con los datos reales del proyecto.',
        'Si se detectan alertas, quedan disponibles en Alertas y calidad.',
      ];
    }
    if (cap.id === 'coverage') {
      return [
        'Se consulta la cobertura de requisitos del proyecto en modo solo lectura.',
        'No se modifica ningún dato del proyecto.',
      ];
    }
    return [
      'Se envía la tarea al agente elegido con el texto indicado.',
      'El avance y el resultado quedan en Mis trabajos y en el historial del agente.',
    ];
  };

  const step3 = (): HTMLElement => {
    const cap = capabilityDef();
    if (!cap) { state.step = 1; return step1(); }
    return el('div', { class: 'wizard-body' },
      el('p', { class: 'wizard-intro' }, 'Revisá que todo esté bien. Podés volver atrás sin perder lo que escribiste.'),
      el('dl', { class: 'kv-grid review-summary' }, ...summaryRows(cap).flatMap(([key, value]) => [
        el('dt', null, key),
        el('dd', null, value),
      ])),
      el('div', { class: 'next-steps', 'aria-label': 'Qué va a pasar' },
        el('h4', null, 'Qué va a pasar'),
        el('ul', { class: 'plain-list' }, ...nextStepsFor(cap).map((line) => el('li', null, line))),
      ),
      el('p', { class: 'muted' }, 'Si el trabajo requiere aprobaciones, el seguimiento te lo va a indicar.'),
      validationHost,
      el('div', { class: 'wizard-actions' },
        button('Volver', () => { state.step = 2; setValidation(''); render(); }, { variant: 'ghost' }),
        button('Confirmar e iniciar', () => { void beginRun(); }, { variant: 'primary' }),
      ),
    );
  };

  const progressPanel = el('div', { class: 'progress-panel', role: 'status', 'aria-live': 'polite' });

  const showProgress = (title: string, detail: string, extra?: HTMLElement): void => {
    progressPanel.replaceChildren(
      el('div', { class: 'progress-panel__head' },
        el('span', { class: 'spinner', 'aria-hidden': 'true' }),
        el('div', null,
          el('strong', null, title),
          el('p', { class: 'muted' }, detail),
        ),
      ),
      extra ?? '',
    );
  };

  const step4 = (): HTMLElement => {
    const cap = capabilityDef();
    if (!cap) { state.step = 1; return step1(); }
    return el('div', { class: 'wizard-body' },
      el('p', { class: 'wizard-intro' }, 'El trabajo ya está en marcha. Podés ver el avance en tiempo real.'),
      progressPanel,
      el('div', { class: 'wizard-actions' },
        button('Ver resultado', () => { void showPartialResult(); }, { variant: 'secondary' }),
        button('Seguir en Mis trabajos', () => {
          if (state.job) ctx.session.setFocusJob(state.job.kind, state.job.id);
          stopTimer();
          ctx.navigate('my-jobs');
        }, { variant: 'ghost' }),
      ),
      validationHost,
    );
  };

  const outcomeCard = (outcome: Outcome): HTMLElement => {
    const cap = capabilityDef();
    return el('section', { class: `result-panel result-panel--${statusTone(outcome.tone)}`, 'aria-label': 'Resultado del trabajo' },
      el('div', { class: 'result-panel__head' },
        el('div', null,
          el('h3', null, outcome.headline),
          el('p', null, outcome.whatRan),
        ),
        badge(outcome.tone === 'pass' ? 'COMPLETED' : outcome.tone === 'fail' ? 'FAILED' : outcome.tone === 'warn' ? 'REQUIRES_ATTENTION' : 'INFO',
          outcome.tone === 'pass' ? 'Listo' : outcome.tone === 'fail' ? 'Con problemas' : outcome.tone === 'warn' ? 'Para revisar' : 'Información'),
      ),
      outcome.findings.length
        ? el('div', { class: 'result-panel__section' },
          el('h4', null, 'Qué encontramos'),
          el('ul', { class: 'plain-list' }, ...outcome.findings.map((item) => el('li', null, item))))
        : null,
      outcome.problems.length
        ? el('div', { class: 'result-panel__section' },
          el('h4', null, 'Problemas detectados'),
          el('ul', { class: 'plain-list plain-list--problems' }, ...outcome.problems.map((item) => el('li', null, item))))
        : null,
      outcome.recommendations.length
        ? el('div', { class: 'result-panel__section' },
          el('h4', null, 'Próximos pasos'),
          el('ul', { class: 'plain-list' }, ...outcome.recommendations.map((item) => el('li', null, item))))
        : null,
      outcome.evidence && outcome.evidence.length
        ? el('div', { class: 'result-panel__section' },
          el('h4', null, 'Evidencias relacionadas'),
          el('ul', { class: 'plain-list' }, ...outcome.evidence.slice(0, 6).map((item) => el('li', null, evidenceDisplayName(item)))))
        : null,
      cap ? el('details', { class: 'advanced-config' },
        el('summary', null, 'Detalle técnico'),
        el('pre', { class: 'code-block' }, JSON.stringify({
          tipo: cap.id,
          trabajo: state.job,
          resultado: outcome.technical,
        }, null, 2))) : null,
    );
  };

  const step5 = (): HTMLElement => {
    const cap = capabilityDef();
    const outcome = state.outcome;
    if (!cap || !outcome) return el('div', { class: 'wizard-body' }, emptyState('Sin resultado todavía', 'Volvé a iniciar un trabajo para ver el resultado.'));
    return el('div', { class: 'wizard-body' },
      outcomeCard(outcome),
      el('div', { class: 'wizard-actions wizard-actions--wrap' },
        state.job
          ? button('Ver en Mis trabajos', () => {
            ctx.session.setFocusJob(state.job!.kind, state.job!.id);
            ctx.navigate('my-jobs');
          }, { variant: 'primary' })
          : null,
        state.job
          ? button('Ver en Resultados', () => {
            ctx.session.setFocusJob(state.job!.kind, state.job!.id);
            ctx.navigate('results');
          }, { variant: 'secondary' })
          : null,
        state.job?.kind === 'execution'
          ? button('Ver evidencias', () => {
            ctx.session.setFocusJob('execution', state.job!.id);
            ctx.navigate('evidences');
          }, { variant: 'secondary' })
          : null,
        cap.id === 'quality' && ctx.session.can('quality:read')
          ? button('Abrir Alertas y calidad', () => ctx.navigate('quality'), { variant: 'secondary' })
          : null,
        cap.id === 'coverage' && ctx.session.can('catalog:read')
          ? button('Abrir Studio QA', () => ctx.navigate('studio'), { variant: 'secondary' })
          : null,
        button('Iniciar otro trabajo', () => {
          stopTimer();
          state.capability = null;
          state.objective = '';
          state.notes = '';
          state.priority = 'MEDIUM';
          state.policyId = defaultPolicy;
          state.eventType = 'REGRESSION_REQUEST';
          state.actions = 'RUN_FULL';
          state.ref = '';
          state.agentId = defaultAgent;
          state.prompt = '';
          state.job = null;
          state.outcome = null;
          state.error = null;
          state.running = false;
          state.step = 1;
          setValidation('');
          render();
        }, { variant: 'ghost' }),
      ),
      el('div', { class: 'wizard-actions' },
        button('Volver al inicio del asistente', () => {
          stopTimer();
          state.step = 1;
          setValidation('');
          render();
        }, { variant: 'ghost' }),
      ),
    );
  };

  const showPartialResult = async (): Promise<void> => {
    const cap = capabilityDef();
    if (!cap) return;
    if (!state.job) { state.step = 1; render(); return; }
    try {
      if (state.job.kind === 'mission') {
        const mission = await ctx.client.mission(id, state.job.id) as Record<string, unknown>;
        let result: Record<string, unknown> | null = null;
        try { result = await ctx.client.missionResult(id, state.job.id) as Record<string, unknown>; } catch { result = null; }
        const plain = interpretMission(mission);
        const evidence = result ? records(result.evidence) : [];
        state.outcome = {
          tone: plain.tone,
          headline: plain.headline,
          whatRan: plain.whatRan,
          findings: plain.findings,
          problems: plain.problems,
          recommendations: plain.recommendations,
          technical: { mission, result },
          evidence,
        };
      } else if (state.job.kind === 'execution') {
        const execution = await ctx.client.execution(id, state.job.id) as Record<string, unknown>;
        const plain = interpretExecution(execution);
        state.outcome = {
          tone: plain.tone,
          headline: plain.headline,
          whatRan: plain.whatRan,
          findings: plain.findings,
          problems: plain.problems,
          recommendations: plain.recommendations,
          technical: execution,
        };
      } else if (state.job.kind === 'task') {
        const task = await ctx.client.agentTask(id, state.job.id) as Record<string, unknown>;
        const plain = interpretTask(task);
        state.outcome = {
          tone: plain.tone,
          headline: plain.headline,
          whatRan: plain.whatRan,
          findings: plain.findings,
          problems: plain.problems,
          recommendations: plain.recommendations,
          technical: task,
        };
      }
    } catch (error) {
      state.error = error;
      state.step = 4;
      render();
      return;
    }
    if (!state.running || state.outcome) {
      stopTimer();
      state.step = 5;
      setValidation('');
      render();
    }
  };

  const failRun = (error: unknown): void => {
    stopTimer();
    state.error = error;
    state.running = false;
    state.step = 4;
    render();
  };

  const beginRun = async (): Promise<void> => {
    const cap = capabilityDef();
    if (!cap) return;
    if (!capabilityAvailable(cap)) {
      setValidation(cap.missingReason);
      state.step = 3;
      render();
      return;
    }
    stopTimer();
    state.error = null;
    state.outcome = null;
    state.job = null;
    state.running = true;
    state.step = 4;
    render();
    // Dejar pintar el paso 4 antes de lanzar la operacion real.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    try {
      if (cap.id === 'coordinated') {
        showProgress('Iniciando trabajo coordinado...', 'QANTERA está creando el plan y convocando a los agentes.');
        const mission = await ctx.client.createMission(id, {
          objective: state.objective.trim(),
          priority: state.priority,
          context: {
            source: 'nuevo-trabajo',
            requested_from: 'dashboard',
            ...(state.notes.trim() ? { notes: state.notes.trim() } : {}),
          },
        }) as Record<string, unknown>;
        const missionId = text(mission.mission_id);
        state.job = { kind: 'mission', id: missionId };
        await ctx.client.runMission(id, missionId);
        toast('Trabajo coordinado iniciado', 'success');
        const poll = async (): Promise<void> => {
          if (!active || !state.job || state.job.kind !== 'mission') { stopTimer(); return; }
          try {
            const currentMission = await ctx.client.mission(id, missionId) as Record<string, unknown>;
            const status = text(currentMission.status);
            const progress = (currentMission.progress ?? {}) as Record<string, unknown>;
            const total = Number(progress.total ?? 0);
            const completed = Number(progress.completed ?? 0);
            const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
            const agentsAssigned = Array.isArray(currentMission.assigned_agents)
              ? (currentMission.assigned_agents as unknown[]).map((a) => agentDisplayName(a)).join(', ')
              : '';
            const statusLine = `${friendlyStatus(status)} · ${completed} de ${total} etapa(s) completadas${agentsAssigned ? ` · Agentes: ${agentsAssigned}` : ''}`;
            const bar = el('div', { class: 'progress' }, el('span', { class: 'progress-fill', style: `width: ${percent}%` }));
            showProgress('Trabajo coordinado en curso', statusLine, el('div', { class: 'progress-detail' },
              bar,
              el('p', { class: 'muted' }, `Estado informado por el servidor: ${friendlyStatus(status)}.`),
            ));
            if (TERMINAL.has(status)) {
              stopTimer();
              await finalizeMission(missionId, currentMission);
            }
          } catch (error) {
            failRun(error);
          }
        };
        await poll();
        if (state.step === 4 && state.running && !timer && state.job?.kind === 'mission') {
          timer = setInterval(() => { void poll(); }, 3000);
        }
      } else if (cap.id === 'execution') {
        showProgress('Ejecutando pruebas...', 'La corrida puede demorar unos instantes. No cierres esta pantalla.');
        const execution = await ctx.client.startExecution(id, {
          policy_id: state.policyId.trim(),
          event_type: state.eventType,
          requested_actions: state.actions.split(',').map((a) => a.trim()).filter(Boolean),
          idempotency_key: crypto.randomUUID(),
          ...(state.ref.trim() ? { ref: state.ref.trim() } : {}),
        }) as Record<string, unknown>;
        if (!active) return;
        const executionId = text(execution.execution_id);
        state.job = { kind: 'execution', id: executionId };
        const plain = interpretExecution(execution);
        toast(`Ejecución ${executionId}: ${friendlyStatus(execution.result_status ?? execution.status)}`, 'success');
        state.outcome = {
          tone: plain.tone,
          headline: plain.headline,
          whatRan: plain.whatRan,
          findings: plain.findings,
          problems: plain.problems,
          recommendations: plain.recommendations,
          technical: execution,
        };
        state.running = false;
        state.step = 5;
        render();
      } else if (cap.id === 'quality') {
        showProgress('Evaluando calidad...', 'Se están aplicando las reglas configuradas con los datos reales del proyecto.');
        const result = await ctx.client.evaluateQuality(id) as Record<string, unknown>;
        if (!active) return;
        const alerts = records(result.alerts);
        const findings: string[] = [];
        const problems: string[] = [];
        const recommendations: string[] = [];
        if (alerts.length) {
          findings.push(`La evaluación registró ${alerts.length} alerta(s) de calidad.`);
          for (const alert of alerts.slice(0, 8)) {
            problems.push(summarize(alert.description ?? alert.type ?? alert.rule_id ?? 'Alerta de calidad', 200));
          }
          recommendations.push('Revisá las alertas generadas en Alertas y calidad para decidir los próximos pasos.');
        } else {
          findings.push('La evaluación terminó sin alertas nuevas con los datos disponibles.');
          recommendations.push('No hay acciones urgentes por ahora.');
        }
        state.outcome = {
          tone: alerts.length ? 'warn' : 'pass',
          headline: alerts.length ? 'La evaluación de calidad encontró puntos para revisar.' : 'La evaluación de calidad terminó sin alertas nuevas.',
          whatRan: 'Se evaluaron las reglas de calidad configuradas con los datos reales del proyecto.',
          findings,
          problems,
          recommendations,
          technical: result,
        };
        state.running = false;
        state.step = 5;
        render();
      } else if (cap.id === 'coverage') {
        showProgress('Consultando cobertura...', 'Se están comparando requisitos, casos de prueba y ejecuciones del proyecto.');
        const result = await ctx.client.requirementsCoverage(id) as Record<string, unknown>;
        if (!active) return;
        const totals = (result.totals ?? {}) as Record<string, unknown>;
        const stories = records(result.stories);
        const storyCount = Number(totals.stories ?? stories.length);
        const withCoverage = Number(totals.with_coverage ?? 0);
        const withGaps = Number(totals.with_gaps ?? 0);
        const criteria = Number(totals.acceptance_criteria ?? 0);
        const findings: string[] = [];
        const problems: string[] = [];
        const recommendations: string[] = [];
        if (storyCount === 0) {
          findings.push('El proyecto todavía no tiene historias o requisitos cargados para analizar.');
          recommendations.push('Cargá requisitos o historias en el proyecto para poder analizar su cobertura.');
        } else {
          findings.push(`${withCoverage} de ${storyCount} requisito(s) tienen cobertura sin huecos.`);
          if (Number.isFinite(criteria) && criteria > 0) findings.push(`${criteria} criterio(s) de aceptación relevados.`);
          for (const story of stories.filter((s) => Array.isArray(s.coverage_gaps) && s.coverage_gaps.length > 0).slice(0, 8)) {
            problems.push(`${summarize(story.title ?? story.story_id ?? 'Requisito', 120)}: sin casos de prueba vinculados.`);
          }
          if (withGaps > 0) recommendations.push('Asociá casos de prueba a los requisitos con huecos de cobertura.');
          else recommendations.push('No hay huecos de cobertura en los requisitos analizados.');
        }
        state.outcome = {
          tone: storyCount === 0 ? 'neutral' : withGaps > 0 ? 'warn' : 'pass',
          headline: storyCount === 0
            ? 'Todavía no hay requisitos cargados para analizar.'
            : withGaps > 0
              ? `Hay ${withGaps} requisito(s) con huecos de cobertura.`
              : 'Todos los requisitos relevados tienen cobertura.',
          whatRan: `Se consultó la cobertura de requisitos del proyecto (${storyCount} historia(s) analizada(s)).`,
          findings,
          problems,
          recommendations,
          technical: result,
        };
        state.running = false;
        state.step = 5;
        render();
      } else if (cap.id === 'agent') {
        showProgress('Enviando la tarea al agente...', `${agentDisplayName(state.agentId)} va a procesar tu pedido.`);
        const task = await ctx.client.startAgentTask(id, {
          agent_id: state.agentId,
          prompt: state.prompt.trim(),
          title: summarize(state.prompt.trim(), 80),
        }) as Record<string, unknown>;
        const taskId = text(task.task_id);
        state.job = { kind: 'task', id: taskId };
        toast('Tarea enviada al agente', 'success');
        const poll = async (): Promise<void> => {
          if (!active || !state.job || state.job.kind !== 'task') { stopTimer(); return; }
          try {
            const currentTask = await ctx.client.agentTask(id, taskId) as Record<string, unknown>;
            const taskState = text(currentTask.state);
            showProgress(
              `Trabajo de ${agentDisplayName(currentTask.agent_id)}`,
              `Estado: ${friendlyStatus(taskState)}${taskState && !TERMINAL.has(taskState) ? ' · el resultado se actualiza automáticamente.' : ''}`,
            );
            if (TERMINAL.has(taskState)) {
              stopTimer();
              const plain = interpretTask(currentTask);
              state.outcome = {
                tone: plain.tone,
                headline: plain.headline,
                whatRan: plain.whatRan,
                findings: plain.findings,
                problems: plain.problems,
                recommendations: plain.recommendations,
                technical: currentTask,
              };
              state.running = false;
              state.step = 5;
              render();
            }
          } catch (error) {
            failRun(error);
          }
        };
        await poll();
        if (state.step === 4 && state.running && !timer && state.job?.kind === 'task') {
          timer = setInterval(() => { void poll(); }, 3000);
        }
      }
    } catch (error) {
      if (active) failRun(error);
    }
  };

  const finalizeMission = async (missionId: string, currentMission?: Record<string, unknown>): Promise<void> => {
    try {
      const mission = currentMission ?? await ctx.client.mission(id, missionId) as Record<string, unknown>;
      let result: Record<string, unknown> | null = null;
      try { result = await ctx.client.missionResult(id, missionId) as Record<string, unknown>; } catch { result = null; }
      const plain = interpretMission(mission);
      state.outcome = {
        tone: plain.tone,
        headline: plain.headline,
        whatRan: plain.whatRan,
        findings: plain.findings,
        problems: plain.problems,
        recommendations: plain.recommendations,
        technical: { mission, result },
        evidence: result ? records(result.evidence) : [],
      };
      state.running = false;
      state.step = 5;
      setValidation('');
      render();
    } catch (error) {
      failRun(error);
    }
  };

  const step4Error = (): HTMLElement => {
    if (!state.error) return progressPanel;
    return el('div', null,
      errorState(state.error),
      el('div', { class: 'wizard-actions' },
        button('Volver a intentar', () => { void beginRun(); }, { variant: 'primary' }),
        button('Volver al paso anterior', () => { state.step = 3; state.error = null; render(); }, { variant: 'ghost' }),
      ),
    );
  };

  const render = (): void => {
    const wrappers: HTMLElement[] = [];
    const titles = [
      'Paso 1 de 5: ¿Qué querés hacer?',
      'Paso 2 de 5: Datos necesarios',
      'Paso 3 de 5: Confirmá el trabajo',
      'Paso 4 de 5: Inicio y progreso',
      'Paso 5 de 5: Resultado',
    ];
    const title = titles[state.step - 1];
    const bodies: Record<number, () => HTMLElement> = {
      1: step1,
      2: step2,
      3: step3,
      4: () => step4Error(),
      5: step5,
    };
    wrappers.push(el('section', { class: 'card wizard-card' },
      el('div', { class: 'card-header' },
        el('div', null,
          el('h2', { class: 'card-title' }, title),
          el('p', { class: 'card-subtitle' }, state.step === 4
            ? 'Seguimiento del trabajo iniciado.'
            : state.step === 5
              ? 'Qué pasó, qué encontramos y qué conviene hacer.'
              : 'Completá este paso para continuar.'),
        ),
      ),
      el('div', { class: 'card-body' }, renderStepper(), bodies[state.step]()),
    ));
    wizardHost.replaceChildren(...wrappers);
  };

  // Si la vista se vuelve a montar tras iniciar un trabajo.
  render();
  root.appendChild(wizardHost);
  return root;
}
