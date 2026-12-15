/** M-32.9 - Integraciones M-25 sin exponer credenciales. */
import {
  badge, button, card, confirmAction, DataTable, emptyState, errorState, el,
  formatDate, formField, input, jsonDetails, kvGrid, pageHeader, select, statCard,
  textarea, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

function availability(state: string): string {
  if (state === 'NOT_CONFIGURED') return 'BLOCKED';
  if (state === 'CONFIGURED' || state === 'AUTHENTICATED') return 'PREPARED';
  if (state === 'CONNECTED' || state === 'OPERATIONAL' || state === 'VERIFIED') return state;
  return 'NOT AVAILABLE';
}

export async function renderIntegrations(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Integraciones', 'Adaptadores M-25. CONFIGURED o AUTHENTICATED no equivale a integracion remota verificada.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar integraciones.'));
    return root;
  }
  const { id } = current;
  let integrations: Array<Record<string, unknown>>;
  try { integrations = records(await ctx.client.integrations(id)); }
  catch (error) { root.appendChild(errorState(error, () => ctx.refresh())); return root; }
  const byAvailability = integrations.reduce<Record<string, number>>((acc, item) => {
    const key = availability(text(item.state));
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});
  root.appendChild(el('section', { class: 'stat-grid', 'aria-label': 'Resumen de integraciones' },
    statCard('Adaptadores', String(integrations.length), 'M-25'),
    ...Object.entries(byAvailability).map(([key, value]) => statCard(key, String(value), 'estado derivado del motor')),
  ));

  const detailHost = el('div', { class: 'detail-host' });
  const table = new DataTable<Record<string, unknown>>([
    { key: 'adapter_id', label: 'Adaptador', render: (r) => el('code', null, text(r.adapter_id)), sortValue: (r) => text(r.adapter_id) },
    { key: 'name', label: 'Nombre', render: (r) => text(r.name) },
    { key: 'platform', label: 'Plataforma', render: (r) => text(r.platform) },
    { key: 'state', label: 'Estado M-25', render: (r) => badge(text(r.state)), sortValue: (r) => text(r.state) },
    { key: 'availability', label: 'Disponibilidad', render: (r) => badge(availability(text(r.state))), sortValue: (r) => availability(text(r.state)) },
    { key: 'missing_config', label: 'Falta config', render: (r) => ((r.missing_config as unknown[]) ?? []).join(', ') || '-' },
    { key: 'missing_credentials', label: 'Faltan credenciales', render: (r) => ((r.missing_credentials as unknown[]) ?? []).join(', ') || '-' },
    { key: 'last_checked', label: 'Ultimo chequeo', render: (r) => formatDate(r.last_checked), sortValue: (r) => text(r.last_checked) },
  ], integrations, {
    caption: 'Integraciones disponibles',
    searchable: true,
    emptyMessage: 'M-25 no devolvio adaptadores.',
    onRowClick: (row) => {
      detailHost.replaceChildren(card(`Integracion ${text(row.adapter_id)}`, el('div', null,
        el('div', { class: 'detail-actions' }, el('button', { class: 'btn btn--ghost', onclick: () => detailHost.replaceChildren() }, 'Cerrar')),
        el('p', null, 'Estado reportado: ', badge(text(row.state)), ' · Disponibilidad: ', badge(availability(text(row.state)))),
        el('p', null, text(row.note)),
        el('h3', null, 'Capacidades'),
        ((row.capabilities as unknown[]) ?? []).length
          ? el('ul', { class: 'status-list' }, ...(row.capabilities as unknown[]).map((c) => el('li', null, el('code', null, String(c)))))
          : emptyState('Sin capacidades', 'El adaptador no declaro capacidades.'),
        el('h3', null, 'Faltantes'),
        el('p', null, `Config: ${((row.missing_config as unknown[]) ?? []).join(', ') || 'ninguna'} · Credenciales: ${((row.missing_credentials as unknown[]) ?? []).join(', ') || 'ninguna'}`),
        el('p', { class: 'muted' }, 'Los valores de credenciales nunca se exponen por la API.'),
      ), { actions: badge(availability(text(row.state))) }));
    },
    rowKey: (r) => text(r.adapter_id),
  });
  root.appendChild(card('Adaptadores', table.element));
  root.appendChild(detailHost);
  root.appendChild(await renderEnterprise(ctx));
  return root;
}

async function renderEnterprise(ctx: ViewContext): Promise<HTMLElement> {
  const current = projectOrNull(ctx);
  if (!current) return emptyState('Sin proyecto activo', 'Selecciona un proyecto para administrar integraciones Enterprise.');
  const id = current.id;
  let catalog: Array<Record<string, unknown>> = [];
  let connections: Array<Record<string, unknown>> = [];
  let matrix: Array<Record<string, unknown>> = [];
  let keyStatus: Record<string, unknown> = {};
  try {
    [catalog, connections, matrix, keyStatus] = await Promise.all([
      ctx.client.enterpriseCatalog(id) as Promise<Array<Record<string, unknown>>>,
      ctx.client.enterpriseConnections(id) as Promise<Array<Record<string, unknown>>>,
      ctx.client.enterpriseStatusMatrix(id) as Promise<Array<Record<string, unknown>>>,
      ctx.client.enterpriseKeyStatus(id),
    ]);
  } catch (error) {
    return errorState(error, () => ctx.refresh());
  }
  const host = el('div', { class: 'view' });
  const detailHost = el('div', { class: 'detail-host' });
  const connectorSelect = select(catalog.map((c) => ({ value: text(c.connector_id), label: `${text(c.connector_id)} · ${text(c.family)}` })));
  const configInput = textarea({ rows: 3, placeholder: '{ "project_key": "QA", "base_url": "https://..." }' });
  const secretsInput = textarea({ rows: 3, placeholder: '{ "JIRA_API_TOKEN": "...", "JIRA_SERVER_URL": "..." }' });
  const canManage = ctx.session.can('integration:manage');

  const catalogTable = new DataTable<Record<string, unknown>>([
    { key: 'connector_id', label: 'Conector', render: (r) => el('code', null, text(r.connector_id)), sortValue: (r) => text(r.connector_id) },
    { key: 'family', label: 'Familia', render: (r) => badge(text(r.family)) },
    { key: 'source_module', label: 'Origen', render: (r) => text(r.source_module) },
    { key: 'capabilities', label: 'Capacidades', render: (r) => String(((r.capabilities as unknown[]) ?? []).length) },
    { key: 'required_config', label: 'Config requerida', render: (r) => ((r.required_config as unknown[]) ?? []).join(', ') || '-' },
    { key: 'required_secrets', label: 'Secretos requeridos', render: (r) => ((r.required_secrets as unknown[]) ?? []).join(', ') || '-' },
    { key: 'state', label: 'Conexion', render: (r) => badge(text(connections.find((c) => c.connector_id === r.connector_id)?.state ?? 'NOT_CONFIGURED')) },
  ], catalog, { caption: 'Catalogo Enterprise', searchable: true, emptyMessage: 'Sin conectores Enterprise.' });

  const connectionTable = new DataTable<Record<string, unknown>>([
    { key: 'connector_id', label: 'Conector', render: (r) => el('code', null, text(r.connector_id)), sortValue: (r) => text(r.connector_id) },
    { key: 'state', label: 'Estado', render: (r) => badge(text(r.state)), sortValue: (r) => text(r.state) },
    { key: 'secret_names', label: 'Secretos (nombres)', render: (r) => ((r.secret_names as unknown[]) ?? []).join(', ') || 'ninguno' },
    { key: 'last_probe', label: 'Ultimo probe', render: (r) => text((r.last_probe as Record<string, unknown>)?.observed, 'sin probe') },
    { key: 'updated_at', label: 'Actualizada', render: (r) => formatDate(r.updated_at) },
    { key: 'actions', label: 'Acciones', render: (r) => el('div', { class: 'button-row' },
      canManage ? button('Probar', async () => {
        try {
          const result = await ctx.client.testEnterprise(id, text(r.connector_id));
          toast(`Estado: ${text(result.state)}`, 'info');
          ctx.refresh();
        } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
      }, { variant: 'ghost' }) : null,
      canManage ? button('Health', async () => {
        try {
          const result = await ctx.client.healthEnterprise(id, text(r.connector_id));
          toast(`Health: ${text(result.state)}`, 'info');
          ctx.refresh();
        } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
      }, { variant: 'ghost' }) : null,
      canManage ? button('Deshabilitar', async () => {
        if (!confirmAction(`Deshabilitar ${text(r.connector_id)}?`)) return;
        try { await ctx.client.disableEnterprise(id, text(r.connector_id), 'Desde Dashboard'); toast('Deshabilitada', 'success'); ctx.refresh(); }
        catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
      }, { variant: 'ghost' }) : null,
      canManage ? button('Revocar', async () => {
        if (!confirmAction(`Revocar ${text(r.connector_id)} y eliminar sus secretos cifrados?`)) return;
        try { await ctx.client.revokeEnterprise(id, text(r.connector_id), 'Desde Dashboard'); toast('Revocada', 'success'); ctx.refresh(); }
        catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
      }, { variant: 'danger' }) : null,
      button('Auditoria', async () => {
        try {
          const audit = records(await ctx.client.enterpriseAudit(id, text(r.connector_id)));
          detailHost.replaceChildren(card(`Auditoria ${text(r.connector_id)}`, jsonDetails(audit, 'Ver eventos de conexion')));
        } catch (error) { detailHost.replaceChildren(errorState(error)); }
      }, { variant: 'ghost' }),
    ) },
  ], connections, { caption: 'Conexiones Enterprise', searchable: true, emptyMessage: 'Sin conexiones configuradas.' });

  const configure = async (): Promise<void> => {
    let config: Record<string, unknown> = {};
    let secrets: Record<string, string> = {};
    try {
      if (configInput.value.trim()) config = JSON.parse(configInput.value) as Record<string, unknown>;
      if (secretsInput.value.trim()) secrets = JSON.parse(secretsInput.value) as Record<string, string>;
    } catch { toast('Config o secretos no son JSON valido', 'error'); return; }
    try {
      const result = await ctx.client.configureEnterprise(id, connectorSelect.value, { config, secrets });
      secretsInput.value = '';
      toast(`Conexion: ${text(result.state)}`, 'success');
      ctx.refresh();
    } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
  };

  host.appendChild(el('div', { class: 'split-grid' },
    statCard('Conectores', String(catalog.length), 'catalogo Enterprise'),
    statCard('Conexiones', String(connections.length), 'persistidas'),
    statCard('Verificadas', String(connections.filter((c) => c.state === 'CONNECTED').length), 'solo con probe verificado', 'warn'),
    statCard('Secretos', 'CIFRADOS', 'AES-256-GCM; nunca en API', 'pass'),
  ));
  host.appendChild(card('Catalogo Enterprise', catalogTable.element));
  host.appendChild(card('Conexiones', connectionTable.element, {
    subtitle: 'Estados honestos: CONFIGURED no es CONNECTED; NOT_VERIFIED cuando solo hay alcanzabilidad.',
  }));
  const matrixTable = new DataTable<Record<string, unknown>>([
    { key: 'connector_id', label: 'Conector', render: (r) => el('code', null, text(r.connector_id)) },
    { key: 'implementation', label: 'Implementacion', render: (r) => badge(text(r.implementation)) },
    { key: 'configuration', label: 'Configuracion', render: (r) => badge(text(r.configuration)) },
    { key: 'authentication', label: 'Autenticacion', render: (r) => badge(text(r.authentication)) },
    { key: 'connectivity', label: 'Conectividad', render: (r) => badge(text(r.connectivity)) },
    { key: 'state', label: 'Estado', render: (r) => badge(text(r.state)) },
    { key: 'operations_tested', label: 'Operaciones', render: (r) => ((r.operations_tested as unknown[]) ?? []).join(', ') || 'ninguna' },
  ], matrix, { caption: 'Matriz de verificacion Enterprise', searchable: true, emptyMessage: 'Sin conectores.' });
  host.appendChild(card('Matriz de verificacion', matrixTable.element, {
    subtitle: 'Los 10 conectores auditados. Autenticacion real solo si un probe verificado lo demuestra.',
  }));
  host.appendChild(card('Claves y rotacion', el('div', null,
    kvGrid({
      provider: keyStatus.provider,
      external_kms: keyStatus.external_kms,
      health: keyStatus.health,
      encrypted_secret_count: keyStatus.encrypted_secret_count,
      versions: keyStatus.versions,
      note: keyStatus.note,
    }),
    canManage
      ? el('div', { class: 'form-actions' }, button('Rotar clave y migrar secretos', async () => {
        const reason = window.prompt('Motivo de rotacion:', 'Rotacion programada M39');
        if (!reason) return;
        if (!confirmAction('Rotar la clave activa y re-cifrar todos los secretos? Se conservan versiones anteriores.')) return;
        try {
          const result = await ctx.client.rotateEnterpriseKeys(id, reason);
          toast(`Rotacion v${text(result.from)} -> v${text(result.to)}; ${text(result.reencrypted)} secretos`, 'success');
          ctx.refresh();
        } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
      }, { variant: 'danger' }))
      : null,
  ), { subtitle: 'El material de clave nunca se devuelve. KMS/HSM externo no verificado.' }));
  if (canManage) {
    host.appendChild(card('Configurar conexion', el('div', { class: 'form-grid' },
      formField('Conector', connectorSelect),
      formField('Config no sensible (JSON)', configInput),
      formField('Secretos (JSON, se cifran y nunca se devuelven)', secretsInput),
      el('div', { class: 'form-actions' }, button('Guardar configuracion', () => { void configure(); }, { variant: 'primary' })),
    ), { subtitle: 'Los valores secretos no se muestran en respuestas, logs ni auditoria.' }));
  } else {
    host.appendChild(el('p', { class: 'muted' }, 'La sesion no tiene permiso integration:manage; solo lectura del catalogo y estados.'));
  }
  host.appendChild(detailHost);
  return host;
}
