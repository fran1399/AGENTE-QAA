/** M-56 - Configuración: preferencias de usuario, apariencia, modo y configuración real de plataforma. */
import {
  badge, button, card, DataTable, emptyState, errorState, el, jsonDetails, kvGrid,
  pageHeader, statCard, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';
import type { DashboardMode } from '../routes.js';
import type { UiDensity } from '../session.js';

const ADMIN_LINKS: Array<{ routeId: string; label: string; permission: string; description: string }> = [
  { routeId: 'projects', label: 'Proyectos', permission: 'project:read', description: 'Proyectos autorizados, salud y configuración' },
  { routeId: 'admin', label: 'Administración', permission: 'users:read', description: 'Usuarios, roles, API keys, sesiones y políticas' },
  { routeId: 'security', label: 'Seguridad', permission: 'security:read', description: 'Políticas efectivas, matriz de agentes y eventos' },
  { routeId: 'audit', label: 'Auditoría', permission: 'audit:read', description: 'Registro de acciones de la API' },
  { routeId: 'audit-center', label: 'Centro de auditoría', permission: 'audit:read', description: 'Paquetes, integridad, controles y retención' },
  { routeId: 'organizations', label: 'Organizaciones', permission: 'users:read', description: 'Organizaciones, equipos, miembros e invitaciones' },
  { routeId: 'onboarding', label: 'Onboarding', permission: 'users:read', description: 'Configuración inicial progresiva' },
  { routeId: 'integrations', label: 'Integraciones', permission: 'integration:read', description: 'Adaptadores M-25, catálogo enterprise y estado' },
];

function preferenceGroup(
  title: string,
  description: string,
  options: Array<{ value: string; label: string; hint: string }>,
  current: string,
  dataAttr: string,
  onSelect: (value: string) => void,
): HTMLElement {
  const buttons: HTMLButtonElement[] = [];
  const sync = (value: string): void => {
    for (const control of buttons) {
      const active = control.dataset.optionValue === value;
      control.classList.toggle('choice-btn--active', active);
      control.setAttribute('aria-pressed', String(active));
    }
  };
  const group = el('div', { class: 'preference-group' },
    el('div', null,
      el('h3', null, title),
      el('p', { class: 'muted' }, description),
    ),
    el('div', { class: 'preference-options', role: 'group', 'aria-label': title },
      ...options.map((option) => {
        const active = option.value === current;
        const control = el('button', {
          type: 'button',
          class: `choice-btn ${active ? 'choice-btn--active' : ''}`.trim(),
          'aria-pressed': String(active),
          [dataAttr]: option.value,
          onclick: () => {
            onSelect(option.value);
            sync(option.value);
          },
        },
        el('strong', null, option.label),
        el('span', { class: 'muted' }, option.hint),
        ) as HTMLButtonElement;
        buttons.push(control);
        return control;
      }),
    ),
  );
  return group;
}

export async function renderConfiguration(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view view--configuration' });
  root.appendChild(pageHeader(
    'Configuración',
    'Preferencias de uso, apariencia y configuración segura de la plataforma. Las credenciales nunca se muestran.',
  ));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Seleccioná un proyecto para consultar la configuración.'));
    return root;
  }

  // 1. Preferencias de usuario (solo presentación, persistidas en este navegador).
  root.appendChild(card('Preferencias de usuario', el('div', { class: 'preference-list' },
    preferenceGroup(
      'Modo de experiencia',
      'Simple muestra solo las ocho secciones principales. Avanzado habilita todas las herramientas técnicas. El modo cambia la presentación, nunca los permisos ni la seguridad.',
      [
        { value: 'simple', label: 'Simple', hint: 'Ocho secciones claras para el trabajo diario' },
        { value: 'advanced', label: 'Avanzado', hint: 'Todas las herramientas y secciones técnicas' },
      ],
      ctx.session.mode,
      'data-config-mode',
      (value) => {
        const mode = value as DashboardMode;
        toast(mode === 'simple' ? 'Modo simple activado' : 'Modo avanzado activado', 'success');
        ctx.setMode(mode);
      },
    ),
    preferenceGroup(
      'Apariencia',
      'Ajusta el espaciado de la interfaz. Se guarda en este navegador y se aplica al instante.',
      [
        { value: 'comfortable', label: 'Cómoda', hint: 'Más aire entre secciones' },
        { value: 'compact', label: 'Compacta', hint: 'Más información en pantalla' },
      ],
      ctx.session.density,
      'data-config-density',
      (value) => {
        ctx.session.setDensity(value as UiDensity);
        toast(value === 'compact' ? 'Densidad compacta aplicada' : 'Densidad cómoda aplicada', 'success');
      },
    ),
    el('p', { class: 'muted preference-note' },
      'Estas preferencias son de presentación y se guardan solo en este navegador. La autorización de cada operación la sigue aplicando el servidor.'),
  ), { subtitle: 'Elegí cómo querés ver QANTERA.', className: 'preferences-card' }));

  // 2. Accesos administrativos: según modo y permisos reales.
  const isAdvanced = ctx.session.mode === 'advanced';
  if (isAdvanced) {
    const allowed = ADMIN_LINKS.filter((link) => ctx.session.can(link.permission));
    root.appendChild(card('Administración, seguridad e integraciones', allowed.length
      ? el('div', { class: 'admin-links' }, ...allowed.map((link) => el('button', {
        type: 'button',
        class: 'admin-link',
        'data-admin-link': link.routeId,
        onclick: () => ctx.navigate(link.routeId),
      },
      el('strong', null, link.label),
      el('span', { class: 'muted' }, link.description),
      )))
      : el('p', { class: 'muted' }, 'Tu rol no tiene acceso a secciones administrativas.'),
    {
      subtitle: 'Secciones técnicas visibles según tu modo y tus permisos reales.',
      className: 'admin-links-card',
    }));
  } else {
    root.appendChild(card('Administración, seguridad e integraciones', el('div', { class: 'advanced-mode-hint' },
      el('p', null, 'Las secciones de administración, seguridad, auditoría e integraciones están disponibles en el modo avanzado. Tus permisos se siguen aplicando igual.'),
      button('Activar modo avanzado', () => ctx.setMode('advanced'), { variant: 'secondary' }),
    ), { subtitle: 'Opciones técnicas bajo demanda.', className: 'advanced-mode-card' }));
  }

  // 3. Configuración de plataforma (solo lectura, datos reales de M-31).
  let config: Record<string, unknown>;
  try { config = await ctx.client.configuration(current.id); }
  catch (error) { root.appendChild(errorState(error, () => ctx.refresh())); return root; }
  const api = (config.api ?? {}) as Record<string, unknown>;
  const agents = (config.agents ?? {}) as Record<string, unknown>;
  const skills = (config.skills ?? {}) as Record<string, unknown>;
  const pipeline = (config.pipeline ?? {}) as Record<string, unknown>;
  const mcp = (config.mcp ?? {}) as Record<string, unknown>;
  const mcpServers = records(mcp.servers);
  const integrations = records(config.integrations);
  const policies = records(pipeline.policies);
  const providers = records(pipeline.providers);
  const writes = (config.writes ?? {}) as Record<string, { available?: boolean; reason?: string }>;

  root.appendChild(el('div', { class: 'section-heading' },
    el('h2', null, 'Configuración de la plataforma'),
    el('p', { class: 'muted' }, 'Estado real informado por el servidor. Solo lectura: no se muestran formularios de escritura sin servicio autorizado.'),
  ));

  root.appendChild(el('section', { class: 'stat-grid', 'aria-label': 'Resumen de configuracion' },
    statCard('Proyecto', text((config.project as Record<string, unknown>)?.project_id), 'activo'),
    statCard('Agentes', text(agents.count, '0'), text(agents.source)),
    statCard('Skills', text(skills.count, '0'), text(skills.source)),
    statCard('MCP servers', String(mcpServers.length), 'declarados'),
    statCard('Integraciones', String(integrations.length), 'M-25'),
    statCard('Pipeline', pipeline.configured ? 'CONFIGURADO' : 'NO CONFIGURADO', text(pipeline.project_id, 'sin proyecto M-30'), pipeline.configured ? 'pass' : 'warn'),
    statCard('SSO', api.sso ? 'SI' : 'NO', 'limitacion M-34', 'warn'),
  ));

  root.appendChild(el('div', { class: 'split-grid' },
    card('API e identidad', kvGrid(api)),
    card('Pipeline', el('div', null,
      el('h3', null, 'Proveedores'),
      providers.length ? jsonDetails(providers, 'Ver proveedores') : emptyState('Sin proveedores', 'M-30 no expone proveedores.'),
      el('h3', null, 'Politicas'),
      policies.length ? jsonDetails(policies, 'Ver politicas') : emptyState('Sin politicas', 'M-30 no expone politicas.'),
    )),
  ));

  const integrationTable = new DataTable<Record<string, unknown>>([
    { key: 'adapter_id', label: 'Integracion', render: (r) => el('code', null, text(r.adapter_id)) },
    { key: 'platform', label: 'Plataforma', render: (r) => text(r.platform) },
    { key: 'state', label: 'Estado', render: (r) => badge(text(r.state)) },
    { key: 'missing_config', label: 'Falta config', render: (r) => ((r.missing_config as unknown[]) ?? []).join(', ') || '-' },
    { key: 'missing_credentials', label: 'Faltan credenciales', render: (r) => ((r.missing_credentials as unknown[]) ?? []).join(', ') || '-' },
  ], integrations, { caption: 'Integraciones configuradas', searchable: true, emptyMessage: 'Sin integraciones.' });
  root.appendChild(card('Integraciones', integrationTable.element, {
    subtitle: 'Nombres de faltantes, nunca valores de credenciales.',
  }));

  const writeEntries = Object.entries(writes);
  const writeTable = new DataTable<Record<string, unknown>>([
    { key: 'name', label: 'Operacion', render: (r) => text(r.name) },
    { key: 'available', label: 'Disponible', render: (r) => badge(r.available ? 'DISPONIBLE' : 'NO DISPONIBLE') },
    { key: 'reason', label: 'Motivo', render: (r) => text(r.reason) },
  ], writeEntries.map(([name, value]) => ({ name, ...value })), {
    caption: 'Operaciones de escritura',
    searchable: false,
    emptyMessage: 'Sin operaciones declaradas',
  });
  root.appendChild(card('Operaciones de escritura', writeTable.element, {
    subtitle: 'No se muestran formularios de escritura sin servicio autorizado.',
  }));
  root.appendChild(card('Configuración completa (segura)', jsonDetails(config, 'Ver JSON de configuración')));
  return root;
}
