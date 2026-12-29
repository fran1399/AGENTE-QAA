/**
 * M-32 + M-56 - Aplicacion del Dashboard.
 *
 * SPA sin framework: router por hash, cliente M-31, sesion en memoria y vistas
 * que solo consumen la API. La autorizacion real vive en el servidor M-31.
 * M-56 agrega modo simple (navegacion aprobada de 8 secciones) y modo avanzado
 * (todas las herramientas), ambos solo de presentacion: los permisos no cambian.
 */
import {
  button, el, emptyState, errorState, formField, input,
  loadingState, toast,
} from './components.js';
import { QaApiClient } from './api-client.js';
import { HashRouter } from './router.js';
import {
  NAV_GROUPS, ROUTES, SIMPLE_NAV, routeById, simpleNavRouteId,
  type DashboardMode, type RouteDefinition, type RouteId,
} from './routes.js';
import { DashboardSession } from './session.js';
import type { ViewContext } from './view-context.js';
import { renderOverview } from './views/overview.js';
import { renderAssistant } from './views/assistant.js';
import { renderNewJob } from './views/new-job.js';
import { renderMyJobs } from './views/my-jobs.js';
import { renderResults } from './views/results.js';
import { renderEvidences } from './views/evidences.js';
import { renderWorkspace } from './views/workspace.js';
import { renderControlCenter } from './views/control-center.js';
import { renderProjects } from './views/projects.js';
import { renderApplications } from './views/applications.js';
import { renderTestManagement } from './views/test-suites.js';
import { renderInsights } from './views/insights.js';
import { renderStudio } from './views/studio.js';
import { renderMissions } from './views/missions.js';
import { renderExecutions } from './views/executions.js';
import { renderAutomations } from './views/automations.js';
import { renderAgents } from './views/agents.js';
import { renderAgentEvaluation } from './views/agent-evaluation.js';
import { renderSkills } from './views/skills.js';
import { renderMemory } from './views/memory.js';
import { renderEvals } from './views/evals.js';
import { renderBudgets } from './views/budgets.js';
import { renderConfiguration } from './views/configuration.js';
import { renderMetrics } from './views/metrics.js';
import { renderQuality } from './views/quality.js';
import { renderObservability } from './views/observability.js';
import { renderTraceability } from './views/traceability.js';
import { renderIntegrations } from './views/integrations.js';
import { renderPipelines } from './views/pipelines.js';
import { renderApprovals } from './views/approvals.js';
import { renderAdmin } from './views/admin.js';
import { renderSecurity } from './views/security.js';
import { renderAudit } from './views/audit.js';
import { renderAuditCenter } from './views/audit-center.js';
import { renderOrganizations } from './views/organizations.js';
import { renderOnboarding } from './views/onboarding.js';

const appRootCandidate = document.getElementById('app');
if (!appRootCandidate) throw new Error('Falta #app en index.html');
const appRoot: HTMLElement = appRootCandidate;
if (!document.getElementById('toast-region')) throw new Error('Falta #toast-region en index.html');

const params = new URLSearchParams(window.location.search);
const defaultApi = params.get('api') ?? 'http://127.0.0.1:3000';
const session = new DashboardSession(defaultApi);
if (params.get('api')) session.apiBaseUrl = params.get('api')!;
const router = new HashRouter();

const VIEWS: Record<RouteId, (ctx: ViewContext) => Promise<HTMLElement> | HTMLElement> = {
  overview: renderOverview,
  assistant: renderAssistant,
  'new-job': renderNewJob,
  'my-jobs': renderMyJobs,
  results: renderResults,
  evidences: renderEvidences,
  workspace: renderWorkspace,
  'control-center': renderControlCenter,
  projects: renderProjects,
  applications: renderApplications,
  'test-management': renderTestManagement,
  insights: renderInsights,
  studio: renderStudio,
  missions: renderMissions,
  executions: renderExecutions,
  automations: renderAutomations,
  agents: renderAgents,
  'agent-evaluation': renderAgentEvaluation,
  skills: renderSkills,
  memory: renderMemory,
  evals: renderEvals,
  metrics: renderMetrics,
  quality: renderQuality,
  observability: renderObservability,
  traceability: renderTraceability,
  integrations: renderIntegrations,
  pipelines: renderPipelines,
  budgets: renderBudgets,
  approvals: renderApprovals,
  admin: renderAdmin,
  security: renderSecurity,
  audit: renderAudit,
  'audit-center': renderAuditCenter,
  configuration: renderConfiguration,
  organizations: renderOrganizations,
  onboarding: renderOnboarding,
};

let cleanups: Array<() => void> = [];
let renderSequence = 0;
let mainHost: HTMLElement | null = null;
let currentRoute: RouteDefinition = router.current();
let sidebarCollapsed = false;

function runCleanups(): void {
  for (const cleanup of cleanups.splice(0)) {
    try { cleanup(); } catch { /* limpieza best-effort */ }
  }
}

function renderLogin(error?: unknown): void {
  runCleanups();
  const apiUrl = input({ value: session.apiBaseUrl, placeholder: 'http://127.0.0.1:3000', autocomplete: 'url' });
  const method = document.createElement('select') as HTMLSelectElement;
  method.id = 'login-method';
  method.className = 'input';
  method.append(new Option('API key', 'api_key'), new Option('Usuario y contrasena', 'password'));
  const token = input({ type: 'password', placeholder: 'API key o session token', autocomplete: 'off' });
  const username = input({ placeholder: 'usuario', autocomplete: 'username' });
  const password = input({ type: 'password', placeholder: 'password', autocomplete: 'current-password' });
  const tokenField = formField('API key / session token', token, 'Se mantiene solo en memoria; recargar exige reingresarla.');
  const usernameField = formField('Usuario', username);
  const passwordField = formField('Password', password, 'Se envia al endpoint /auth/login de M-31; no se persiste.');
  const syncFields = (): void => {
    tokenField.hidden = method.value !== 'api_key';
    usernameField.hidden = method.value !== 'password';
    passwordField.hidden = method.value !== 'password';
  };
  method.addEventListener('change', syncFields);
  syncFields();
  const errorHost = el('div');
  const submit = button('Ingresar', async () => {
    submit.disabled = true;
    try {
      const apiBase = apiUrl.value.trim();
      const sessionToken = method.value === 'password'
        ? await QaApiClient.login(apiBase, username.value.trim(), password.value)
        : token.value.trim();
      if (!apiBase || !sessionToken) {
        toast('API URL y credencial son obligatorias', 'error');
        return;
      }
      await session.login(apiBase, sessionToken);
      token.value = '';
      password.value = '';
      renderShell();
    } catch (loginError) {
      errorHost.replaceChildren(errorState(loginError));
    } finally {
      submit.disabled = false;
    }
  }, { variant: 'primary', type: 'submit' });
  const form = el('form', {
    class: 'login-card',
    onsubmit: (event: Event) => { event.preventDefault(); void submit.click(); },
  },
  el('h1', null, 'QANTERA'),
  el('p', { class: 'login-subtitle' }, 'AI Quality Engineering Platform'),
  el('p', { class: 'muted' }, 'Intelligent agents. Autonomous quality. · AGENTE-QAA technical identifier'),
  formField('Metodo de acceso', method),
  tokenField,
  usernameField,
  passwordField,
  el('div', { class: 'form-actions' }, submit),
  errorHost,
  el('p', { class: 'login-note' },
    'Autenticacion local por API key o usuario/password. No es SSO empresarial. La autorizacion de cada operacion la aplica el servidor.'),
  el('details', { class: 'advanced-config' },
    el('summary', null, 'Configuracion avanzada de conexion'),
    formField('Servidor API', apiUrl, 'Por defecto http://127.0.0.1:3000. Solo cambialo si el servidor QA corre en otra direccion.'),
  ),
  );
  if (error) errorHost.replaceChildren(errorState(error));
  appRoot.replaceChildren(el('main', { class: 'login-layout', id: 'main' }, form));
}

function navLink(
  route: RouteDefinition,
  active: RouteId,
  override?: { label?: string; icon?: string; description?: string },
): HTMLElement {
  const label = override?.label ?? route.label;
  const icon = override?.icon ?? route.icon;
  const description = override?.description ?? route.description;
  const isActive = route.id === active;
  return el('a', {
    href: route.hash,
    class: `nav-link ${isActive ? 'nav-link--active' : ''}`.trim(),
    'aria-current': isActive ? 'page' : null,
    'data-nav-id': route.id,
    'data-nav-text': `${label} ${description}`.toLowerCase(),
    title: `${label} · ${description}`,
  },
  el('span', { class: 'nav-icon', 'aria-hidden': 'true' }, icon),
  el('span', { class: 'nav-link-label' }, label),
  );
}

function renderModeSwitch(location: string, onChange: (mode: DashboardMode) => void): HTMLElement {
  const options = el('div', { class: 'mode-switch__options' });
  for (const mode of ['simple', 'advanced'] as DashboardMode[]) {
    const selected = session.mode === mode;
    options.appendChild(el('button', {
      type: 'button',
      class: `mode-switch__btn ${selected ? 'mode-switch__btn--active' : ''}`.trim(),
      'aria-pressed': selected ? 'true' : 'false',
      'data-mode-option': mode,
      title: mode === 'simple'
        ? 'Navegación simple: las ocho secciones principales'
        : 'Modo avanzado: todas las herramientas y secciones técnicas',
      onclick: () => { if (session.mode !== mode) onChange(mode); },
    }, mode === 'simple' ? 'Simple' : 'Avanzado'));
  }
  return el('div', {
    class: 'mode-switch',
    role: 'group',
    'aria-label': 'Modo de experiencia',
    'data-mode-switch': location,
  },
  el('span', { class: 'mode-switch__label', 'aria-hidden': 'true' }, 'Modo'),
  options,
  );
}

function syncActiveNav(active: RouteId): void {
  const sidebar = document.getElementById('sidebar');
  if (sidebar) sidebar.classList.remove('sidebar--open');
  const toggle = document.querySelector<HTMLButtonElement>('.menu-toggle');
  if (toggle) toggle.setAttribute('aria-expanded', 'false');
  for (const link of document.querySelectorAll<HTMLElement>('[data-nav-id]')) {
    const isActive = link.dataset.navId === active;
    link.classList.toggle('nav-link--active', isActive);
    if (isActive) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

/** M-56: cambia la presentacion y vuelve al inicio si la ruta no pertenece al modo simple. */
function handleModeChange(mode: DashboardMode): void {
  session.setMode(mode);
  if (mode === 'simple' && !simpleNavRouteId(currentRoute.id)) {
    const target = routeById('overview') ?? ROUTES[0];
    currentRoute = target;
    if (window.location.hash !== target.hash) {
      window.history.replaceState(null, '', target.hash);
    }
  }
  renderShell();
}

function renderShell(): void {
  runCleanups();
  session.applyPreferences();
  const visibleRoutes = ROUTES.filter((route) => !route.permission || session.can(route.permission));
  const isSimple = session.mode === 'simple';
  const collapseLabel = sidebarCollapsed ? 'Expandir navegacion' : 'Contraer navegacion';

  const projectSelect = el('select', {
    class: 'input project-select',
    'aria-label': 'Proyecto activo',
    onchange: (event: Event) => {
      session.setActiveProject((event.target as HTMLSelectElement).value);
      void renderRoute(currentRoute);
    },
    ...(session.projects.length === 0 ? { disabled: true } : {}),
  },
  ...session.projects.map((project) => el('option', {
    value: project.project_id,
    ...(project.project_id === session.activeProjectId ? { selected: true } : {}),
  }, `${project.name} · ${project.project_id}`)),
  );
  if (session.projects.length === 0) {
    projectSelect.appendChild(el('option', { value: '' }, 'Sin proyectos autorizados'));
  }

  // Navegacion simple: solo las 8 secciones aprobadas, filtradas por permisos reales.
  const simpleVisible = SIMPLE_NAV
    .map((item) => ({ item, route: routeById(item.routeId) }))
    .filter((entry): entry is { item: typeof SIMPLE_NAV[number]; route: RouteDefinition } =>
      Boolean(entry.route) && (!entry.route!.permission || session.can(entry.route!.permission!)));
  const simpleNav = el('nav', { 'aria-label': 'Navegacion principal' },
    el('ul', { class: 'nav-list nav-list--simple' },
      ...simpleVisible.map(({ item, route }) => el('li', null,
        navLink(route, currentRoute.id, { label: item.label, icon: item.icon, description: item.description }),
      )),
    ),
  );

  // Navegacion avanzada: todos los grupos y secciones visibles segun permisos.
  const groupedRoutes = NAV_GROUPS
    .map((group) => ({ group, routes: visibleRoutes.filter((route) => route.group === group.id) }))
    .filter((entry) => entry.routes.length > 0);
  const navGroupsEl = el('div', { class: 'nav-groups' }, ...groupedRoutes.map(({ group, routes }) => {
    return el('details', {
      class: 'nav-group',
      'data-nav-group': group.id,
      open: true,
    },
    el('summary', { class: 'nav-group-summary', title: group.description },
      el('span', { class: 'nav-icon', 'aria-hidden': 'true' }, group.icon),
      el('span', { class: 'nav-group-label' }, group.label),
      el('span', { class: 'nav-group-count', 'aria-hidden': 'true' }, String(routes.length)),
    ),
    el('p', { class: 'nav-group-desc' }, group.description),
    el('ul', { class: 'nav-list' }, ...routes.map((route) => el('li', null, navLink(route, currentRoute.id)))),
    );
  }));
  const navTools = el('div', { class: 'sidebar-nav-tools' },
    el('button', {
      type: 'button',
      class: 'nav-tool-btn',
      onclick: () => {
        for (const group of navGroupsEl.querySelectorAll<HTMLDetailsElement>('details[data-nav-group]')) {
          group.open = true;
        }
      },
    }, 'Expandir todo'),
    el('button', {
      type: 'button',
      class: 'nav-tool-btn',
      onclick: () => {
        for (const group of navGroupsEl.querySelectorAll<HTMLDetailsElement>('details[data-nav-group]')) {
          group.open = false;
        }
      },
    }, 'Contraer todo'),
  );
  const navEmpty = el('p', { class: 'muted', hidden: true }, 'Sin secciones coincidentes.');
  const searchNav = input({
    type: 'search',
    placeholder: 'Buscar sección...',
    'aria-label': 'Buscar seccion del dashboard',
    oninput: (event: Event) => {
      const term = (event.target as HTMLInputElement).value.trim().toLowerCase();
      let visible = 0;
      for (const item of navGroupsEl.querySelectorAll<HTMLElement>('[data-nav-id]')) {
        const match = !term || (item.dataset.navText ?? '').includes(term);
        item.parentElement!.hidden = !match;
        if (match) visible += 1;
      }
      for (const group of navGroupsEl.querySelectorAll<HTMLDetailsElement>('details[data-nav-group]')) {
        const anyVisible = [...group.querySelectorAll<HTMLElement>('[data-nav-id]')]
          .some((item) => !item.parentElement!.hidden);
        group.hidden = !anyVisible;
        if (term && anyVisible) group.open = true;
      }
      navEmpty.hidden = visible !== 0;
    },
  });
  const advancedNav = el('div', { class: 'nav-advanced' },
    el('div', { class: 'sidebar-search' }, searchNav),
    navTools,
    el('nav', { 'aria-label': 'Navegacion principal' }, navGroupsEl, navEmpty),
  );

  let layoutEl: HTMLElement | null = null;
  const collapseBtn = el('button', {
    class: 'btn btn--ghost sidebar-collapse',
    type: 'button',
    'aria-label': collapseLabel,
    'aria-expanded': sidebarCollapsed ? 'false' : 'true',
    'aria-controls': 'sidebar',
    title: collapseLabel,
    onclick: () => {
      sidebarCollapsed = !sidebarCollapsed;
      sidebar.classList.toggle('sidebar--collapsed', sidebarCollapsed);
      layoutEl?.classList.toggle('layout--collapsed', sidebarCollapsed);
      const nextLabel = sidebarCollapsed ? 'Expandir navegacion' : 'Contraer navegacion';
      collapseBtn.setAttribute('aria-label', nextLabel);
      collapseBtn.setAttribute('aria-expanded', sidebarCollapsed ? 'false' : 'true');
      collapseBtn.setAttribute('title', nextLabel);
      collapseBtn.textContent = sidebarCollapsed ? '»' : '«';
    },
  }, sidebarCollapsed ? '»' : '«');

  const sidebar = el('aside', {
    class: `sidebar ${sidebarCollapsed ? 'sidebar--collapsed' : ''}`.trim(),
    id: 'sidebar',
  },
  el('button', {
    class: 'btn btn--ghost sidebar-close',
    type: 'button',
    'aria-label': 'Cerrar navegacion',
    onclick: () => {
      sidebar.classList.remove('sidebar--open');
      menuToggle.setAttribute('aria-expanded', 'false');
      menuToggle.focus();
    },
  }, '× Cerrar'),
  el('div', { class: 'sidebar-head' },
    el('span', { class: 'sidebar-heading' }, 'Navegación'),
    collapseBtn,
  ),
  renderModeSwitch('sidebar', handleModeChange),
  isSimple ? simpleNav : advancedNav,
  el('div', { class: 'sidebar-footer' },
    el('p', null, `Modo ${isSimple ? 'simple' : 'avanzado'} · API v1`),
    el('p', { class: 'muted' }, session.apiBaseUrl),
  ),
  );
  const menuToggle = el('button', {
    class: 'btn btn--ghost menu-toggle',
    type: 'button',
    'aria-label': 'Alternar navegacion',
    'aria-expanded': 'false',
    'aria-controls': 'sidebar',
    onclick: (event: Event) => {
      const buttonEl = event.currentTarget as HTMLButtonElement;
      const open = sidebar.classList.toggle('sidebar--open');
      buttonEl.setAttribute('aria-expanded', String(open));
    },
  }, '☰');
  const header = el('header', { class: 'topbar' },
    menuToggle,
    el('div', { class: 'brand' },
      el('span', { class: 'brand-mark', 'aria-hidden': 'true' }, 'Q'),
      el('div', null, el('strong', null, 'QANTERA'), el('span', { class: 'brand-sub' }, 'AI Quality Engineering Platform')),
    ),
    el('div', { class: 'topbar-actions' },
      projectSelect,
      el('div', { class: 'user-chip' },
        el('span', null, session.principal?.subject ?? ''),
        el('span', { class: 'muted' }, (session.principal?.roles ?? []).join(', ')),
      ),
      button('Salir', () => { session.logout(); renderLogin(); }, { variant: 'ghost' }),
    ),
  );
  mainHost = el('main', { id: 'main', tabindex: -1, class: 'main' });
  layoutEl = el('div', { class: `layout ${sidebarCollapsed ? 'layout--collapsed' : ''}`.trim() }, sidebar, mainHost);
  appRoot.replaceChildren(
    el('a', { href: '#main', class: 'skip-link' }, 'Saltar al contenido'),
    header,
    layoutEl,
  );
  void renderRoute(currentRoute);
}

async function renderRoute(route: RouteDefinition): Promise<void> {
  currentRoute = route;
  syncActiveNav(route.id);
  runCleanups();
  if (!mainHost) return;
  const sequence = ++renderSequence;
  if (route.permission && !session.can(route.permission)) {
    mainHost.replaceChildren(emptyState('Permiso insuficiente', `La sesion no tiene permiso ${route.permission}.`));
    return;
  }
  mainHost.replaceChildren(loadingState(`Cargando ${route.label}...`));
  const context: ViewContext = {
    session,
    client: session.client,
    toast,
    refresh: () => { void renderRoute(currentRoute); },
    navigate: (id) => router.navigate(id),
    setMode: (mode) => { handleModeChange(mode); },
    registerCleanup: (fn) => cleanups.push(fn),
  };
  try {
    const view = await VIEWS[route.id](context);
    if (sequence !== renderSequence || !mainHost) return;
    mainHost.replaceChildren(view);
    const projectSelector = document.querySelector<HTMLSelectElement>('.project-select');
    if (projectSelector) {
      projectSelector.replaceChildren(...session.projects.map((project) => new Option(
        `${project.name} · ${project.project_id}`,
        project.project_id,
      )));
      projectSelector.value = session.activeProjectId ?? '';
    }
    mainHost.focus({ preventScroll: true });
  } catch (error) {
    if (sequence !== renderSequence || !mainHost) return;
    mainHost.replaceChildren(errorState(error, () => { void renderRoute(route); }));
  }
}

router.onChange((route) => {
  if (!session.authenticated) return;
  void renderRoute(route);
});

if (session.authenticated) renderShell();
else renderLogin();
