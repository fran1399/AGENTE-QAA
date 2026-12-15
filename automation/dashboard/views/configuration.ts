/** M-32 ampliacion - Configuracion segura y estado operativo (solo lectura). */
import {
  badge, card, DataTable, emptyState, errorState, el, jsonDetails, kvGrid,
  pageHeader, statCard,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

export async function renderConfiguration(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Configuracion', 'Configuracion soportada y estado operativo. Las credenciales nunca se muestran.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar configuracion.'));
    return root;
  }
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
  root.appendChild(card('Configuracion completa (segura)', jsonDetails(config, 'Ver JSON de configuracion')));
  return root;
}
