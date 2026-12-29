/**
 * M-50 - Flujo de onboarding progresivo (10 pasos).
 *
 * Recorrido inicial para nuevos usuarios/organizaciones. Cada paso valida
 * antes de avanzar, guarda progreso y permite continuar despues.
 * Nunca obliga a configurar integraciones externas para funcionalidades
 * locales que no las necesitan.
 *
 * El dashboard solo orquesta; la autorizacion y persistencia reales viven
 * en la API M-31 y los servicios M-34/M-47/M-50.
 */

import {
  badge, button, card, emptyState, el, errorState, formField, input,
  loadingState, select, textarea, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { records } from '../view-utils.js';

type OnboardingStepId =
  | 'welcome'
  | 'organization'
  | 'team'
  | 'project'
  | 'application'
  | 'agents'
  | 'integrations'
  | 'suite'
  | 'execution'
  | 'results';

const STEPS: Array<{ id: OnboardingStepId; label: string; description: string }> = [
  { id: 'welcome', label: 'Bienvenida', description: 'Presentación de QANTERA' },
  { id: 'organization', label: 'Organización', description: 'Crear o seleccionar organización' },
  { id: 'team', label: 'Equipo', description: 'Configurar el equipo de trabajo' },
  { id: 'project', label: 'Proyecto', description: 'Crear el primer proyecto' },
  { id: 'application', label: 'Aplicación y entorno', description: 'Configurar aplicación objetivo y entorno' },
  { id: 'agents', label: 'Agentes y proveedores', description: 'Configurar agentes y proveedores cuando corresponda' },
  { id: 'integrations', label: 'Integraciones', description: 'Conectar integraciones (opcional para uso local)' },
  { id: 'suite', label: 'Primera suite', description: 'Crear una primera suite de pruebas' },
  { id: 'execution', label: 'Primera ejecución', description: 'Ejecutar la suite por primera vez' },
  { id: 'results', label: 'Resultados', description: 'Visualizar resultados y evidencias' },
];

const TOTAL_STEPS = STEPS.length;

interface OnboardingState {
  currentStep: number; // 1-based
  completedSteps: Set<OnboardingStepId>;
  organizationId: string | null;
  organizationName: string | null;
  teamId: string | null;
  projectId: string | null;
  applicationId: string | null;
  environmentId: string | null;
  suiteId: string | null;
  executionId: string | null;
}

function initialState(): OnboardingState {
  return {
    currentStep: 1,
    completedSteps: new Set(),
    organizationId: null,
    organizationName: null,
    teamId: null,
    projectId: null,
    applicationId: null,
    environmentId: null,
    suiteId: null,
    executionId: null,
  };
}

export async function renderOnboarding(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view view--onboarding' });
  const state = initialState();

  // Progreso
  const progressBar = el('div', { class: 'progress-bar', role: 'progressbar', 'aria-valuenow': '0', 'aria-valuemin': '0', 'aria-valuemax': String(TOTAL_STEPS) });
  const progressText = el('span', { class: 'progress-text' }, `Paso 1 de ${TOTAL_STEPS}`);

  function updateProgress(): void {
    const pct = Math.round(((state.currentStep - 1) / TOTAL_STEPS) * 100);
    progressBar.style.width = `${pct}%`;
    progressBar.setAttribute('aria-valuenow', String(state.currentStep));
    progressText.textContent = `Paso ${state.currentStep} de ${TOTAL_STEPS}`;
  }

  // Navegación de pasos (sidebar)
  const stepList = el('nav', { class: 'step-nav', 'aria-label': 'Pasos de onboarding' });
  function renderSteps(): void {
    stepList.replaceChildren(
      ...STEPS.map((step, idx) => {
        const stepNum = idx + 1;
        const done = state.completedSteps.has(step.id);
        const active = stepNum === state.currentStep;
        return el('div', {
          class: `step-item ${done ? 'step--done' : ''} ${active ? 'step--active' : ''}`,
          role: 'button',
          tabindex: active || done ? 0 : -1,
          'aria-label': `Paso ${stepNum}: ${step.label} ${done ? 'completado' : active ? 'actual' : 'pendiente'}`,
          onclick: () => {
            if (done || stepNum === state.currentStep) {
              state.currentStep = stepNum;
              updateProgress();
              renderContent();
            }
          },
        },
        el('span', { class: 'step-number', 'aria-hidden': 'true' }, done ? '✓' : String(stepNum)),
        el('span', { class: 'step-label' }, step.label),
        );
      }),
    );
  }

  // Contenido del paso actual
  const content = el('div', { class: 'onboarding-content' });

  // Controles de navegación
  const navControls = el('div', { class: 'onboarding-nav' });
  const btnBack = button('Atrás', () => {
    if (state.currentStep > 1) {
      state.currentStep -= 1;
      updateProgress();
      renderContent();
    }
  }, { variant: 'ghost' });
  const btnNext = button('Siguiente', async () => {
    const ok = await validateAndAdvance();
    if (ok) {
      state.currentStep += 1;
      updateProgress();
      renderContent();
    }
  }, { variant: 'primary' });
  const btnFinish = button('Finalizar onboarding', async () => {
    const ok = await validateAndAdvance();
    if (ok) {
      state.completedSteps.add(STEPS[state.currentStep - 1].id);
      toast('Onboarding completado', 'success');
      ctx.navigate('overview');
    }
  }, { variant: 'primary' });

  function updateNav(): void {
    const step = STEPS[state.currentStep - 1];
    const isLast = state.currentStep === TOTAL_STEPS;
    const canNext = state.currentStep < TOTAL_STEPS;
    btnBack.hidden = state.currentStep <= 1;
    btnNext.hidden = isLast;
    btnFinish.hidden = !isLast;
    btnNext.textContent = canNext ? 'Siguiente' : 'Finalizar';
  }

  // Validación antes de avanzar
  async function validateAndAdvance(): Promise<boolean> {
    const step = STEPS[state.currentStep - 1];
    try {
      switch (step.id) {
        case 'welcome':
          state.completedSteps.add('welcome');
          return true;
        case 'organization':
          if (!state.organizationId) {
            toast('Selecciona o crea una organización antes de continuar', 'error');
            return false;
          }
          state.completedSteps.add('organization');
          return true;
        case 'team':
          state.completedSteps.add('team');
          return true;
        case 'project':
          if (!state.projectId) {
            toast('Crea o selecciona un proyecto antes de continuar', 'error');
            return false;
          }
          state.completedSteps.add('project');
          return true;
        case 'application':
          state.completedSteps.add('application');
          return true;
        case 'agents':
          state.completedSteps.add('agents');
          return true;
        case 'integrations':
          // Las integraciones son opcionales para uso local
          state.completedSteps.add('integrations');
          return true;
        case 'suite':
          if (!state.suiteId) {
            toast('Crea una suite antes de continuar', 'error');
            return false;
          }
          state.completedSteps.add('suite');
          return true;
        case 'execution':
          if (!state.executionId) {
            toast('Ejecuta la suite antes de continuar', 'error');
            return false;
          }
          state.completedSteps.add('execution');
          return true;
        case 'results':
          state.completedSteps.add('results');
          return true;
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Error validando paso', 'error');
      return false;
    }
    return true;
  }

  async function renderContent(): Promise<void> {
    const step = STEPS[state.currentStep - 1];
    content.replaceChildren(loadingState(`Cargando ${step.label}...`));
    try {
      const view = await renderStepContent(step.id);
      content.replaceChildren(view);
    } catch (error) {
      content.replaceChildren(errorState(error, () => { void renderContent(); }));
    }
    updateNav();
  }

  // ---------------------------------------------------------------------------
  // Contenido de cada paso
  // ---------------------------------------------------------------------------

  async function renderStepContent(stepId: OnboardingStepId): Promise<HTMLElement> {
    switch (stepId) {
      case 'welcome': return renderWelcome();
      case 'organization': return renderOrganization();
      case 'team': return renderTeam();
      case 'project': return renderProject();
      case 'application': return renderApplication();
      case 'agents': return renderAgents();
      case 'integrations': return renderIntegrations();
      case 'suite': return renderSuite();
      case 'execution': return renderExecution();
      case 'results': return renderResults();
    }
  }

  function renderWelcome(): HTMLElement {
    const host = el('div', { class: 'onboarding-step' });
    host.appendChild(el('h2', null, 'Bienvenido a QANTERA'));
    host.appendChild(el('p', null, 'Plataforma de AI Quality Engineering con agentes especializados, automatización real y evidencia verificable.'));
    host.appendChild(el('h3', null, 'Qué vas a hacer en este onboarding'));
    const list = el('ul', { class: 'muted' });
    for (const s of STEPS) {
      list.appendChild(el('li', null, `${s.label}: ${s.description}`));
    }
    host.appendChild(list);
    host.appendChild(el('p', { class: 'muted' },
      'Puedes interrumpir y continuar después. Los pasos de integraciones son opcionales para uso local.'));
    return host;
  }

  async function renderOrganization(): Promise<HTMLElement> {
    const host = el('div', { class: 'onboarding-step' });
    host.appendChild(el('h2', null, 'Crear o seleccionar organización'));

    // Lista de organizaciones existentes
    let orgs: Record<string, unknown>[] = [];
    try {
      orgs = records(await ctx.client.organizations());
    } catch { /* organizaciones vacías o error de carga */ }

    const orgSelect = el('select', { class: 'input', placeholder: 'Seleccionar organización' },
      ...orgs.map((o) => el('option', { value: String((o as Record<string, unknown>).organization_id ?? o.organization_id) },
        String((o as Record<string, unknown>).name ?? o.name))),
    );

    const useExisting = button('Usar esta organización', () => {
      const id = (orgSelect as HTMLSelectElement).value;
      if (id) {
        state.organizationId = id;
        state.organizationName = (orgSelect as HTMLSelectElement).selectedOptions[0]?.label ?? id;
        state.completedSteps.add('organization');
      }
    }, { variant: 'primary' });
    useExisting.disabled = orgs.length === 0;

    // Crear nueva organización
    host.appendChild(el('h3', null, 'O crear una nueva'));
    const orgName = input({ placeholder: 'Nombre de la organización' });
    const orgTier = select([
      { value: 'free', label: 'Free (gratis, hasta 5 usuarios, 3 proyectos)' },
      { value: 'trial', label: 'Trial (prueba temporal, capacidades Business)' },
      { value: 'team', label: 'Team (equipos en crecimiento)' },
    ], { value: 'free' });
    const createOrg = button('Crear organización', async () => {
      const name = orgName.value.trim();
      if (!name) { toast('Ingresa un nombre de organización', 'error'); return; }
      createOrg.disabled = true;
      try {
        const created = await ctx.client.createOrganization({ name, tier: orgTier.value });
        state.organizationId = String((created as Record<string, unknown>).organization_id);
        state.organizationName = name;
        toast('Organización creada', 'success');
      } catch (error) {
        toast(error instanceof Error ? error.message : 'Error creando organización', 'error');
      } finally {
        createOrg.disabled = false;
      }
    }, { variant: 'primary' });

    host.appendChild(card('Organización existente', el('div', { class: 'form-grid' },
      formField('Organización', orgSelect),
      el('div', { class: 'form-actions' }, useExisting),
    )));
    host.appendChild(card('Nueva organización', el('div', { class: 'form-grid' },
      formField('Nombre', orgName),
      formField('Plan inicial', orgTier),
      el('div', { class: 'form-actions' }, createOrg),
    )));

    const note = el('p', { class: 'muted' },
      'La organización define el aislamiento de datos y el plan comercial (límites y capacidades).');
    host.appendChild(note);
    return host;
  }

  async function renderTeam(): Promise<HTMLElement> {
    const host = el('div', { class: 'onboarding-step' });
    host.appendChild(el('h2', null, 'Configurar el equipo'));

    if (!state.organizationId) {
      host.appendChild(emptyState('Primero selecciona una organización', 'Vuelve al paso anterior y elige una organización.'));
      return host;
    }

    const teamName = input({ placeholder: 'Nombre del equipo' });
    const createTeam = button('Crear equipo', async () => {
      const name = teamName.value.trim();
      if (!name) { toast('Ingresa un nombre de equipo', 'error'); return; }
      createTeam.disabled = true;
      try {
        const created = await ctx.client.createOrganizationTeam(state.organizationId!, { name });
        state.teamId = String((created as Record<string, unknown>).team_id);
        toast('Equipo creado', 'success');
      } catch (error) {
        toast(error instanceof Error ? error.message : 'Error creando equipo', 'error');
      } finally {
        createTeam.disabled = false;
      }
    }, { variant: 'primary' });

    host.appendChild(card('Nuevo equipo', el('div', { class: 'form-grid' },
      formField('Nombre del equipo', teamName),
      el('div', { class: 'form-actions' }, createTeam),
    )));
    host.appendChild(el('p', { class: 'muted' },
      'Un equipo agrupa miembros de la organización con permisos compartidos. Opcional en este paso.'));
    return host;
  }

  async function renderProject(): Promise<HTMLElement> {
    const host = el('div', { class: 'onboarding-step' });
    host.appendChild(el('h2', null, 'Crear el primer proyecto'));

    if (!state.organizationId) {
      host.appendChild(emptyState('Primero selecciona una organización', 'Vuelve al paso anterior y elige una organización.'));
      return host;
    }

    const projectName = input({ placeholder: 'Nombre del proyecto' });
    const projectDesc = input({ placeholder: 'Descripción (opcional)' });
    const createProject = button('Crear proyecto', async () => {
      const name = projectName.value.trim();
      if (!name) { toast('Ingresa un nombre de proyecto', 'error'); return; }
      createProject.disabled = true;
      try {
        const created = await ctx.client.createProject({
          name,
          description: projectDesc.value.trim(),
          ...(state.organizationId ? { organization_id: state.organizationId } : {}),
        });
        state.projectId = String((created as Record<string, unknown>).project_id);
        toast('Proyecto creado', 'success');
      } catch (error) {
        toast(error instanceof Error ? error.message : 'Error creando proyecto', 'error');
      } finally {
        createProject.disabled = false;
      }
    }, { variant: 'primary' });

    host.appendChild(card('Nuevo proyecto', el('div', { class: 'form-grid' },
      formField('Nombre', projectName),
      formField('Descripción', projectDesc),
      el('div', { class: 'form-actions' }, createProject),
    )));
    return host;
  }

  async function renderApplication(): Promise<HTMLElement> {
    const host = el('div', { class: 'onboarding-step' });
    host.appendChild(el('h2', null, 'Configurar aplicación y entorno'));

    if (!state.projectId) {
      host.appendChild(emptyState('Primero crea un proyecto', 'Vuelve al paso anterior y crea un proyecto.'));
      return host;
    }

    const appName = input({ placeholder: 'Nombre de la aplicación' });
    const appUrl = input({ type: 'url', placeholder: 'URL objetivo (ej. https://app.ejemplo.com)' });
    const envName = input({ placeholder: 'Entorno (ej. desarrollo, staging, producción)' }, );
    const createApp = button('Registrar aplicación y entorno', async () => {
      const name = appName.value.trim();
      const url = appUrl.value.trim();
      if (!name || !url) { toast('Nombre y URL son obligatorios', 'error'); return; }
      createApp.disabled = true;
      try {
        const created = await ctx.client.upsertApplication(state.projectId!, {
          name,
          url,
          environment: envName.value.trim() || 'producción',
        });
        state.applicationId = String((created as Record<string, unknown>).application_id ?? (created as Record<string, unknown>).id);
        state.environmentId = envName.value.trim() || 'producción';
        toast('Aplicación y entorno registrados', 'success');
      } catch (error) {
        toast(error instanceof Error ? error.message : 'Error registrando aplicación', 'error');
      } finally {
        createApp.disabled = false;
      }
    }, { variant: 'primary' });

    host.appendChild(card('Aplicación objetivo', el('div', { class: 'form-grid' },
      formField('Nombre', appName),
      formField('URL', appUrl),
      formField('Entorno', envName),
      el('div', { class: 'form-actions' }, createApp),
    )));
    host.appendChild(el('p', { class: 'muted' },
      'Esta información se usa para asociar ejecuciones y reportes a una aplicación y entorno concretos.'));
    return host;
  }

  function renderAgents(): HTMLElement {
    const host = el('div', { class: 'onboarding-step' });
    host.appendChild(el('h2', null, 'Agentes y proveedores'));
    host.appendChild(el('p', null, 'QANTERA incluye agentes especializados (qa-lead, test-executor, test-designer, etc.) que operan en el runtime real de OpenCode.'));
    host.appendChild(el('p', { class: 'muted' },
      'En este paso puedes revisar qué agentes están disponibles. La configuración profunda de agentes se hace en el Centro de control.'));
    const info = el('div', { class: 'info-grid' },
      card('qa-lead — Coordinador', el('p', null, 'Orquesta el sistema QA: coordina especialistas y consolida decisiones.')),
      card('test-executor — Ejecutor', el('p', null, 'Ejecuta pruebas de forma controlada capturando evidencia verificable.')),
      card('test-designer — Diseñador', el('p', null, 'Diseña casos, cobertura y trazabilidad desde riesgos y requisitos.')),
    );
    host.appendChild(info);
    return host;
  }

  async function renderIntegrations(): Promise<HTMLElement> {
    const host = el('div', { class: 'onboarding-step' });
    host.appendChild(el('h2', null, 'Conectar integraciones'));
    host.appendChild(el('p', null, 'Las integraciones permiten conectar QANTERA con herramientas externas (Jira, GitLab, Figma, bases de datos, etc.).'));
    host.appendChild(el('p', { class: 'muted' },
      'Este paso es opcional. QANTERA funciona completamente sin integraciones externas para uso local.'));
    const skip = button('Continuar sin integraciones', () => {
      state.completedSteps.add('integrations');
    }, { variant: 'primary' });
    host.appendChild(el('div', { class: 'form-actions' }, skip));
    return host;
  }

  async function renderSuite(): Promise<HTMLElement> {
    const host = el('div', { class: 'onboarding-step' });
    host.appendChild(el('h2', null, 'Crear una primera suite'));

    if (!state.projectId) {
      host.appendChild(emptyState('Primero crea un proyecto', 'Vuelve al paso anterior y crea un proyecto.'));
      return host;
    }

    const suiteName = input({ placeholder: 'Nombre de la suite' });
    const suiteDesc = input({ placeholder: 'Descripción (opcional)' });
    const createSuite = button('Crear suite', async () => {
      const name = suiteName.value.trim();
      if (!name) { toast('Ingresa un nombre de suite', 'error'); return; }
      createSuite.disabled = true;
      try {
        const created = await ctx.client.upsertTestSuite(state.projectId!, {
          name,
          description: suiteDesc.value.trim(),
        });
        state.suiteId = String((created as Record<string, unknown>).suite_id ?? (created as Record<string, unknown>).id);
        toast('Suite creada', 'success');
      } catch (error) {
        toast(error instanceof Error ? error.message : 'Error creando suite', 'error');
      } finally {
        createSuite.disabled = false;
      }
    }, { variant: 'primary' });

    host.appendChild(card('Nueva suite', el('div', { class: 'form-grid' },
      formField('Nombre', suiteName),
      formField('Descripción', suiteDesc),
      el('div', { class: 'form-actions' }, createSuite),
    )));
    host.appendChild(el('p', { class: 'muted' },
      'Una suite agrupa casos de prueba que se ejecutan juntos.'));
    return host;
  }

  async function renderExecution(): Promise<HTMLElement> {
    const host = el('div', { class: 'onboarding-step' });
    host.appendChild(el('h2', null, 'Primera ejecución'));

    if (!state.suiteId) {
      host.appendChild(emptyState('Primero crea una suite', 'Vuelve al paso anterior y crea una suite.'));
      return host;
    }

    const runSuite = button('Ejecutar suite', async () => {
      runSuite.disabled = true;
      try {
        const started = await ctx.client.executeTestSuite(state.projectId!, state.suiteId!, {});
        state.executionId = String((started as Record<string, unknown>).execution_id ?? (started as Record<string, unknown>).id);
        toast('Ejecución iniciada', 'success');
      } catch (error) {
        toast(error instanceof Error ? error.message : 'Error iniciando ejecución', 'error');
      } finally {
        runSuite.disabled = false;
      }
    }, { variant: 'primary' });

    host.appendChild(card('Ejecutar suite de pruebas', el('div', { class: 'form-grid' },
      el('p', { class: 'muted' }, 'Se usará el runner Playwright real con navegador Chromium. La ejecución genera evidencia verificable.'),
      el('div', { class: 'form-actions' }, runSuite),
    )));
    return host;
  }

  async function renderResults(): Promise<HTMLElement> {
    const host = el('div', { class: 'onboarding-step' });
    host.appendChild(el('h2', null, 'Resultados y evidencias'));

    if (!state.executionId) {
      host.appendChild(emptyState('Primero ejecuta una suite', 'Vuelve al paso anterior y ejecuta la suite.'));
      return host;
    }

    host.appendChild(el('p', null, `La ejecución ${state.executionId} se ha iniciado. Los resultados y evidencias estarán disponibles en la sección Ejecuciones.`));
    const viewExecutions = button('Ver ejecuciones', () => {
      ctx.navigate('executions');
    }, { variant: 'primary' });
    host.appendChild(el('div', { class: 'form-actions' }, viewExecutions));
    return host;
  }

  // ---------------------------------------------------------------------------
  // Ensamblado final
  // ---------------------------------------------------------------------------

  root.appendChild(
    el('header', { class: 'onboarding-header' },
      el('h1', null, 'Onboarding de QANTERA'),
      el('p', { class: 'muted' }, 'Configuración inicial progresiva. Puedes continuar después desde el Dashboard.'),
    ),
  );
  root.appendChild(progressBar);
  root.appendChild(progressText);
  root.appendChild(
    el('div', { class: 'onboarding-layout' },
      stepList,
      el('div', { class: 'onboarding-main' },
        content,
        navControls,
      ),
    ),
  );
  navControls.appendChild(btnBack);
  navControls.appendChild(state.currentStep === TOTAL_STEPS ? btnFinish : btnNext);

  updateProgress();
  renderSteps();
  await renderContent();

  return root;
}
