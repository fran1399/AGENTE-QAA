/**
 * M-47 - Administracion de organizaciones, equipos, membresias e invitaciones.
 *
 * Vista unificada con pestañas. Toda la autorizacion y el aislamiento se
 * aplican en el servidor M-31; el dashboard solo consume la API y nunca es el
 * unico control de seguridad.
 */
import {
  badge, button, card, confirmAction, DataTable, emptyState, errorState, el,
  formField, input, jsonDetails, kvGrid, pageHeader, select, textarea, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { records, text } from '../view-utils.js';

type OrgTab = 'organizations' | 'teams' | 'members' | 'invitations';

const TABS: Array<{ id: OrgTab; label: string }> = [
  { id: 'organizations', label: 'Organizaciones' },
  { id: 'teams', label: 'Equipos' },
  { id: 'members', label: 'Miembros' },
  { id: 'invitations', label: 'Invitaciones' },
];

export async function renderOrganizations(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Organizaciones y equipos', 'Gestion de multi-tenancy M-47: organizaciones, equipos, membresias e invitaciones.'));

  let active: OrgTab = 'organizations';
  const panel = el('div', { class: 'tab-panel' });
  const tabs = el('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Organizaciones' });
  const renderTabs = (): void => {
    tabs.replaceChildren(...TABS.map((tab) => el('button', {
      type: 'button', role: 'tab', class: `tab ${active === tab.id ? 'tab--active' : ''}`,
      'aria-selected': active === tab.id ? 'true' : 'false',
      onclick: () => { active = tab.id; renderTabs(); void renderActive(); },
    }, tab.label)));
  };
  const renderActive = async (): Promise<void> => {
    panel.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, 'Cargando...'));
    try {
      panel.replaceChildren(await (active === 'organizations' ? renderOrganizationsTab(ctx)
        : active === 'teams' ? renderTeamsTab(ctx)
          : active === 'members' ? renderMembersTab(ctx)
            : renderInvitationsTab(ctx)));
    } catch (error) {
      panel.replaceChildren(errorState(error, () => { void renderActive(); }));
    }
  };
  renderTabs();
  root.appendChild(tabs);
  root.appendChild(panel);
  await renderActive();
  return root;
}

// ---------------------------------------------------------------------------
// Pestaña: Organizaciones
// ---------------------------------------------------------------------------

async function renderOrganizationsTab(ctx: ViewContext): Promise<HTMLElement> {
  const host = el('div', { class: 'view' });
  let orgs = records(await ctx.client.organizations());
  const table = new DataTable<Record<string, unknown>>([
    { key: 'name', label: 'Organizacion', render: (r) => el('code', null, text(r.name)), sortValue: (r) => text(r.name) },
    { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)), sortValue: (r) => text(r.status) },
    { key: 'tier', label: 'Nivel', render: (r) => text(r.tier) },
    { key: 'member_count', label: 'Miembros', render: (r) => text(r.member_count, '0') },
    { key: 'team_count', label: 'Equipos', render: (r) => text(r.team_count, '0') },
    { key: 'organization_id', label: 'ID', render: (r) => text(r.organization_id) },
  ], orgs, {
    caption: 'Organizaciones', searchable: true, emptyMessage: 'Sin organizaciones',
    rowKey: (r) => text(r.organization_id),
  });
  const reload = async (): Promise<void> => { orgs = records(await ctx.client.organizations()); table.setRows(orgs); };

  // Cualquier usuario autenticado puede crear una organizacion (segun M-47 API).
  const name = input({ placeholder: 'Nombre de la organización' });
  const tier = input({ placeholder: 'Nivel (ej. standard)', value: 'standard' });
  const create = button('Crear organizacion', async () => {
    create.disabled = true;
    try {
      await ctx.client.createOrganization({
        name: name.value.trim(),
        tier: tier.value.trim() || 'standard',
      });
      toast('Organizacion creada', 'success');
      name.value = '';
      await reload();
    } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
    finally { create.disabled = false; }
  }, { variant: 'primary' });
  host.insertBefore(card('Alta de organizacion', el('div', { class: 'form-grid' },
    formField('Nombre', name), formField('Nivel', tier),
    el('div', { class: 'form-actions' }, create),
  )), host.firstChild);
  host.appendChild(table.element);
  return host;
}

// ---------------------------------------------------------------------------
// Pestaña: Equipos
// ---------------------------------------------------------------------------

async function renderTeamsTab(ctx: ViewContext): Promise<HTMLElement> {
  const host = el('div', { class: 'view' });
  const orgSelect = select([], { placeholder: 'Seleccionar organizacion' });
  let teams = records(await ctx.client.organizations());
  // teams inicialmente es la lista de organizaciones; se usa para llenar el select.
  const orgOptions = teams.map((o) => ({ value: text(o.organization_id), label: text(o.name) }));
  orgSelect.replaceChildren(...orgOptions.map((o) => el('option', { value: o.value }, o.label)));

  const table = new DataTable<Record<string, unknown>>([
    { key: 'name', label: 'Equipo', render: (r) => el('code', null, text(r.name)), sortValue: (r) => text(r.name) },
    { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)), sortValue: (r) => text(r.status) },
    { key: 'member_count', label: 'Miembros', render: (r) => text(r.member_count, '0') },
    { key: 'team_id', label: 'ID', render: (r) => text(r.team_id) },
  ], [], {
    caption: 'Equipos de la organización', searchable: true, emptyMessage: 'Selecciona una organización',
    rowKey: (r) => text(r.team_id),
  });

  let currentOrgId: string | undefined = orgOptions[0]?.value;
  const loadTeams = async (): Promise<void> => {
    if (!currentOrgId) { table.setRows([]); return; }
    const rows = records(await ctx.client.organizationTeams(currentOrgId));
    table.setRows(rows);
  };
  orgSelect.onchange = (event: Event) => {
    currentOrgId = (event.target as HTMLSelectElement).value || undefined;
    void loadTeams();
  };
  void loadTeams();

  const name = input({ placeholder: 'Nombre del equipo' });
  const create = button('Crear equipo', async () => {
    if (!currentOrgId) { toast('Selecciona una organización', 'error'); return; }
    create.disabled = true;
    try {
      await ctx.client.createOrganizationTeam(currentOrgId, { name: name.value.trim() });
      toast('Equipo creado', 'success');
      name.value = '';
      await loadTeams();
    } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
    finally { create.disabled = false; }
  }, { variant: 'primary' });

  host.appendChild(el('div', { class: 'form-grid form-grid--inline' },
    formField('Organizacion', orgSelect),
  ));
  host.appendChild(card('Crear equipo', el('div', { class: 'form-grid' },
    formField('Nombre', name),
    el('div', { class: 'form-actions' }, create),
  )));
  host.appendChild(table.element);
  return host;
}

// ---------------------------------------------------------------------------
// Pestaña: Miembros
// ---------------------------------------------------------------------------

async function renderMembersTab(ctx: ViewContext): Promise<HTMLElement> {
  const host = el('div', { class: 'view' });
  const orgSelect = select([], { placeholder: 'Seleccionar organizacion' });
  let orgs = records(await ctx.client.organizations());
  const orgOptions = orgs.map((o) => ({ value: text(o.organization_id), label: text(o.name) }));
  orgSelect.replaceChildren(...orgOptions.map((o) => el('option', { value: o.value }, o.label)));

  const table = new DataTable<Record<string, unknown>>([
    { key: 'username', label: 'Usuario', render: (r) => el('code', null, text(r.username)), sortValue: (r) => text(r.username) },
    { key: 'role', label: 'Rol', render: (r) => badge(text(r.role)), sortValue: (r) => text(r.role) },
    { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)), sortValue: (r) => text(r.status) },
    { key: 'team_id', label: 'Equipo', render: (r) => text(r.team_id, '-') },
    { key: 'membership_id', label: 'ID', render: (r) => text(r.membership_id) },
  ], [], {
    caption: 'Miembros de la organización', searchable: true, emptyMessage: 'Selecciona una organización',
    rowKey: (r) => text(r.membership_id),
  });

  let currentOrgId: string | undefined = orgOptions[0]?.value;
  const loadMembers = async (): Promise<void> => {
    if (!currentOrgId) { table.setRows([]); return; }
    const rows = records(await ctx.client.organizationMemberships(currentOrgId));
    table.setRows(rows);
  };
  orgSelect.onchange = (event: Event) => {
    currentOrgId = (event.target as HTMLSelectElement).value || undefined;
    void loadMembers();
  };
  void loadMembers();

  const userId = input({ placeholder: 'ID de usuario (USR-...)' });
  const role = select([
    { value: 'viewer', label: 'Viewer' },
    { value: 'tester', label: 'Tester' },
    { value: 'lead', label: 'Lead' },
    { value: 'admin', label: 'Admin' },
  ], { value: 'viewer' });
  const create = button('Agregar miembro', async () => {
    if (!currentOrgId) { toast('Selecciona una organización', 'error'); return; }
    create.disabled = true;
    try {
      await ctx.client.createOrganizationMembership(currentOrgId, {
        user_id: userId.value.trim(),
        role: role.value,
      });
      toast('Miembro agregado', 'success');
      userId.value = '';
      await loadMembers();
    } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
    finally { create.disabled = false; }
  }, { variant: 'primary' });

  host.appendChild(el('div', { class: 'form-grid form-grid--inline' },
    formField('Organizacion', orgSelect),
  ));
  host.appendChild(card('Agregar miembro', el('div', { class: 'form-grid' },
    formField('Usuario', userId), formField('Rol', role),
    el('div', { class: 'form-actions' }, create),
  )));
  host.appendChild(table.element);
  return host;
}

// ---------------------------------------------------------------------------
// Pestaña: Invitaciones
// ---------------------------------------------------------------------------

async function renderInvitationsTab(ctx: ViewContext): Promise<HTMLElement> {
  const host = el('div', { class: 'view' });
  const orgSelect = select([], { placeholder: 'Seleccionar organizacion' });
  const orgs = records(await ctx.client.organizations());
  const orgOptions = orgs.map((o) => ({ value: text(o.organization_id), label: text(o.name) }));
  orgSelect.replaceChildren(...orgOptions.map((o) => el('option', { value: o.value }, o.label)));

  let invitations: Array<Record<string, unknown>> = [];
  const table = new DataTable<Record<string, unknown>>([
    { key: 'email', label: 'Correo', render: (r) => text(r.email), sortValue: (r) => text(r.email) },
    { key: 'role', label: 'Rol', render: (r) => badge(text(r.role)), sortValue: (r) => text(r.role) },
    { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)), sortValue: (r) => text(r.status) },
    { key: 'invited_by', label: 'Invitado por', render: (r) => text(r.invited_by) },
    { key: 'expires_at', label: 'Expira', render: (r) => text(r.expires_at) },
    {
      key: 'actions',
      label: 'Acciones',
      render: (r) => text(r.status) === 'PENDING'
        ? button('Revocar', async (event) => {
          const control = event.currentTarget as HTMLButtonElement;
          control.disabled = true;
          try {
            await ctx.client.revokeInvitation(text(r.invitation_id), {});
            toast('Invitacion revocada', 'success');
            await loadInvitations();
          } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          finally { control.disabled = false; }
        }, { variant: 'ghost' })
        : el('span', { class: 'muted' }, '-'),
    },
  ], [], {
    caption: 'Invitaciones de la organización', searchable: true, emptyMessage: 'Sin invitaciones para esta organización',
    rowKey: (r) => text(r.invitation_id),
  });

  let currentOrgId: string | undefined = orgOptions[0]?.value;
  const loadInvitations = async (): Promise<void> => {
    if (!currentOrgId) { invitations = []; table.setRows([]); return; }
    try {
      invitations = records(await ctx.client.organizationInvitations(currentOrgId));
      table.setRows(invitations);
    } catch (error) {
      invitations = [];
      table.setRows([]);
      toast(error instanceof Error ? error.message : String(error), 'error');
    }
  };
  orgSelect.onchange = (event: Event) => {
    currentOrgId = (event.target as HTMLSelectElement).value || undefined;
    void loadInvitations();
  };
  void loadInvitations();

  const email = input({ placeholder: 'correo@ejemplo.com' });
  const role = select([
    { value: 'viewer', label: 'Viewer' },
    { value: 'tester', label: 'Tester' },
    { value: 'lead', label: 'Lead' },
    { value: 'admin', label: 'Admin' },
  ], { value: 'viewer' });
  const invite = button('Invitar usuario', async () => {
    if (!currentOrgId) { toast('Selecciona una organización', 'error'); return; }
    invite.disabled = true;
    try {
      const result = await ctx.client.createOrganizationInvitation(currentOrgId, {
        email: email.value.trim(),
        role: role.value,
      });
      const delivery = result.delivery as Record<string, unknown> | undefined;
      if (delivery?.status === 'NOT_CONFIGURED') {
        toast('Invitacion creada. El envio del token esta pendiente de configurar (canal externo).', 'info');
      } else {
        toast('Invitacion creada', 'success');
      }
      email.value = '';
      await loadInvitations();
    } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
    finally { invite.disabled = false; }
  }, { variant: 'primary' });

  const invIdInput = input({ placeholder: 'INV-...' });
  const token = input({ placeholder: 'Token de aceptacion' });
  const accept = button('Aceptar invitacion', async () => {
    const invId = invIdInput.value.trim();
    if (!invId) { toast('Ingresa el ID de invitacion', 'error'); return; }
    accept.disabled = true;
    try {
      await ctx.client.acceptInvitation(invId, { token: token.value.trim() });
      toast('Invitacion aceptada', 'success');
      token.value = '';
    } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
    finally { accept.disabled = false; }
  }, { variant: 'primary' });

  host.appendChild(el('div', { class: 'form-grid form-grid--inline' },
    formField('Organizacion', orgSelect),
  ));
  host.appendChild(card('Invitar usuario', el('div', { class: 'form-grid' },
    formField('Correo', email), formField('Rol', role),
    el('div', { class: 'form-actions' }, invite),
    el('p', { class: 'muted' }, 'El token de aceptación es de un solo uso y no se devuelve por API: se entrega por un canal externo (el envío por correo figura como configuración pendiente).'),
  )));
  host.appendChild(card('Aceptar invitacion', el('div', { class: 'form-grid' },
    formField('ID de invitacion', invIdInput),
    formField('Token', token),
    el('div', { class: 'form-actions' }, accept),
  )));
  host.appendChild(table.element);
  return host;
}
