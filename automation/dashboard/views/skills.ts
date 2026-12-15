/** M-32 ampliacion - Skills OpenCode y servidores MCP. */
import {
  badge, card, DataTable, emptyState, errorState, el, jsonDetails, kvGrid,
  pageHeader, statCard,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

export async function renderSkills(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Skills y MCP', 'Skills de .opencode y servidores MCP declarados. Sin secretos ni conexiones simuladas.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar skills y MCP.'));
    return root;
  }
  const { id } = current;
  let skills: Array<Record<string, unknown>>;
  let mcp: Record<string, unknown>;
  try {
    const [skillsResult, mcpResult] = await Promise.all([ctx.client.skills(id), ctx.client.mcp(id)]);
    skills = records(skillsResult);
    mcp = mcpResult;
  } catch (error) {
    root.appendChild(errorState(error, () => ctx.refresh()));
    return root;
  }
  const servers = records(mcp.servers);
  root.appendChild(el('section', { class: 'stat-grid', 'aria-label': 'Resumen skills y MCP' },
    statCard('Skills', String(skills.length), '.opencode/skills'),
    statCard('Servidores MCP', String(servers.length), 'opencode.json'),
    statCard('MCP conectados', String(servers.filter((s) => s.connection_verified === true).length), 'verificados', 'warn'),
    statCard('Escritura', 'NO DISPONIBLE', 'solo consulta', 'warn'),
  ));

  const skillDetail = el('div', { class: 'detail-host' });
  const skillsTable = new DataTable<Record<string, unknown>>([
    { key: 'skill_id', label: 'Skill', render: (r) => el('code', null, text(r.skill_id)), sortValue: (r) => text(r.skill_id) },
    { key: 'name', label: 'Nombre', render: (r) => text(r.name) },
    { key: 'agents_using', label: 'Agentes', render: (r) => ((r.agents_using as unknown[]) ?? []).join(', ') || 'ninguno' },
    { key: 'related_adapters', label: 'Adaptadores', render: (r) => ((r.related_adapters as unknown[]) ?? []).join(', ') || '-' },
    { key: 'related_mcp_servers', label: 'MCP', render: (r) => ((r.related_mcp_servers as unknown[]) ?? []).join(', ') || '-' },
    { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
  ], skills, {
    caption: 'Skills disponibles',
    searchable: true,
    emptyMessage: 'Sin skills en .opencode/skills',
    onRowClick: (row) => {
      skillDetail.replaceChildren(card(`Skill ${text(row.skill_id)}`, el('div', null,
        el('div', { class: 'detail-actions' }, el('button', { class: 'btn btn--ghost', onclick: () => skillDetail.replaceChildren() }, 'Cerrar')),
        kvGrid({
          name: row.name, description: row.description, compatibility: row.compatibility,
          path: row.path, status: row.status,
          agents_using: row.agents_using, agents_using_source: row.agents_using_source,
          related_adapters: row.related_adapters, related_mcp_servers: row.related_mcp_servers,
        }),
        el('p', null, text(row.dependencies_note)),
        jsonDetails(row.operations, 'Ver operaciones'),
      ), { actions: badge(text(row.status)) }));
    },
    rowKey: (r) => text(r.skill_id),
  });
  root.appendChild(card('Skills', skillsTable.element, {
    subtitle: 'La relacion con agentes es inferida por M-26; el Dashboard no la inventa.',
  }));
  root.appendChild(skillDetail);

  const mcpDetail = el('div', { class: 'detail-host' });
  const mcpTable = new DataTable<Record<string, unknown>>([
    { key: 'server_id', label: 'Servidor', render: (r) => el('code', null, text(r.server_id)), sortValue: (r) => text(r.server_id) },
    { key: 'type', label: 'Tipo', render: (r) => text(r.type) },
    { key: 'url', label: 'URL', render: (r) => text(r.url, 'local') },
    { key: 'disabled', label: 'Deshabilitado', render: (r) => badge(r.disabled ? 'DISABLED' : 'ENABLED') },
    { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)) },
    { key: 'connection_verified', label: 'Conexion', render: (r) => badge(r.connection_verified ? 'VERIFIED' : 'NOT VERIFIED') },
    { key: 'tools_available', label: 'Tools', render: (r) => String(((r.tools_available as unknown[]) ?? []).length) },
  ], servers, {
    caption: 'Servidores MCP',
    searchable: true,
    emptyMessage: 'Sin servidores MCP declarados',
    onRowClick: (row) => {
      mcpDetail.replaceChildren(card(`MCP ${text(row.server_id)}`, kvGrid({
        type: row.type, url: row.url, disabled: row.disabled, status: row.status,
        connection_verified: row.connection_verified, tools_available: row.tools_available,
        capabilities_verified: row.capabilities_verified, credential_env_vars: row.credential_env_vars,
        errors: row.errors, note: row.note,
      }), { actions: badge(text(row.status)) }));
    },
    rowKey: (r) => text(r.server_id),
  });
  root.appendChild(card('Servidores MCP', el('div', null, mcpTable.element, el('p', { class: 'muted' }, text(mcp.runtime_note))), {
    subtitle: 'Los valores de credenciales nunca se exponen.',
  }));
  root.appendChild(mcpDetail);
  root.appendChild(card('Operaciones MCP', jsonDetails(mcp.operations, 'Ver operaciones MCP')));
  return root;
}
