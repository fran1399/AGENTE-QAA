/** M-34 - Administracion: usuarios, roles, API keys, sesiones y politicas. */
import {
  badge, button, card, confirmAction, DataTable, emptyState, errorState, el, formField,
  input, jsonDetails, kvGrid, pageHeader, select, textarea, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

type AdminTab = 'users' | 'roles' | 'keys' | 'sessions' | 'policies';

const TABS: Array<{ id: AdminTab; label: string; permission: string }> = [
  { id: 'users', label: 'Usuarios', permission: 'users:read' },
  { id: 'roles', label: 'Roles y permisos', permission: 'roles:read' },
  { id: 'keys', label: 'API keys', permission: 'apikeys:read' },
  { id: 'sessions', label: 'Sesiones', permission: 'sessions:read' },
  { id: 'policies', label: 'Politicas', permission: 'policies:read' },
];

export async function renderAdmin(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Administracion', 'Identidad, RBAC, API keys, sesiones y politicas persistentes.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'El administrador global puede operar, pero varias vistas requieren un proyecto activo.'));
  }
  const visibleTabs = TABS.filter((tab) => ctx.session.can(tab.permission));
  if (visibleTabs.length === 0) {
    root.appendChild(emptyState('Permiso insuficiente', 'La sesion no tiene permisos administrativos de lectura.'));
    return root;
  }
  let active: AdminTab = visibleTabs[0].id;
  const panel = el('div', { class: 'tab-panel' });
  const tabs = el('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Administracion' });
  const renderTabs = (): void => {
    tabs.replaceChildren(...visibleTabs.map((tab) => el('button', {
      type: 'button', role: 'tab', class: `tab ${active === tab.id ? 'tab--active' : ''}`,
      'aria-selected': active === tab.id ? 'true' : 'false',
      onclick: () => { active = tab.id; renderTabs(); void renderActive(); },
    }, tab.label)));
  };
  const renderActive = async (): Promise<void> => {
    panel.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, 'Cargando...'));
    try {
      panel.replaceChildren(await (active === 'users' ? renderUsers(ctx)
        : active === 'roles' ? renderRoles(ctx)
          : active === 'keys' ? renderKeys(ctx)
            : active === 'sessions' ? renderSessions(ctx)
              : renderPolicies(ctx, current?.id)));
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

async function renderUsers(ctx: ViewContext): Promise<HTMLElement> {
  const host = el('div', { class: 'view' });
  let users = records(await ctx.client.adminUsers());
  const detailHost = el('div', { class: 'detail-host' });
  const table = new DataTable<Record<string, unknown>>([
    { key: 'username', label: 'Usuario', render: (r) => el('code', null, text(r.username)), sortValue: (r) => text(r.username) },
    { key: 'display_name', label: 'Nombre', render: (r) => text(r.display_name) },
    { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)), sortValue: (r) => text(r.status) },
    { key: 'roles', label: 'Roles', render: (r) => ((r.roles as unknown[]) ?? []).join(', ') },
    { key: 'project_scopes', label: 'Proyectos', render: (r) => Array.isArray(r.project_scopes) ? r.project_scopes.join(', ') : text(r.project_scopes) },
    { key: 'locked_until', label: 'Bloqueado hasta', render: (r) => text(r.locked_until, '-') },
  ], users, {
    caption: 'Usuarios', searchable: true, emptyMessage: 'Sin usuarios visibles.',
    onRowClick: (row) => { void openUser(detailHost, ctx, text(row.user_id)); },
    rowKey: (r) => text(r.user_id),
  });
  const reload = async (): Promise<void> => { users = records(await ctx.client.adminUsers()); table.setRows(users); };
  host.appendChild(table.element);
  if (ctx.session.can('users:manage')) {
    const username = input({ placeholder: 'usuario.nuevo' });
    const display = input({ placeholder: 'Nombre visible' });
    const password = input({ type: 'password', placeholder: 'Password (min 10)' });
    const roles = input({ placeholder: 'viewer,tester', value: 'viewer' });
    const scopes = input({ placeholder: 'PROJ-API,PROJ-OTHER o *', value: ctx.session.activeProjectId ?? '' });
    const create = button('Crear usuario', async () => {
      create.disabled = true;
      try {
        await ctx.client.createUser({
          username: username.value.trim(),
          display_name: display.value.trim() || username.value.trim(),
          password: password.value,
          roles: roles.value.split(',').map((r) => r.trim()).filter(Boolean),
          project_scopes: scopes.value.trim() === '*' ? '*' : scopes.value.split(',').map((p) => p.trim()).filter(Boolean),
        });
        toast('Usuario creado', 'success');
        password.value = '';
        await reload();
      } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
      finally { create.disabled = false; }
    }, { variant: 'primary' });
    host.insertBefore(card('Alta de usuario', el('div', { class: 'form-grid' },
      formField('Username', username), formField('Nombre', display), formField('Password', password, 'Se hashea con scrypt; nunca se devuelve.'),
      formField('Roles (coma)', roles), formField('Proyectos (coma o *)', scopes),
      el('div', { class: 'form-actions' }, create),
    )), host.firstChild);
  }
  host.appendChild(detailHost);
  return host;
}

async function openUser(host: HTMLElement, ctx: ViewContext, userId: string): Promise<void> {
  host.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, 'Cargando usuario...'));
  try {
    const user = await ctx.client.adminUser(userId);
    const addRoles = input({ placeholder: 'lead,admin' });
    const removeRoles = input({ placeholder: 'viewer' });
    const status = select([
      { value: 'ACTIVE', label: 'ACTIVE' },
      { value: 'INACTIVE', label: 'INACTIVE' },
      { value: 'BLOCKED', label: 'BLOCKED' },
    ], { value: text(user.status) });
    const reason = input({ placeholder: 'Motivo' });
    host.replaceChildren(card(`Usuario ${text(user.username)}`, el('div', null,
      el('div', { class: 'detail-actions' }, button('Cerrar', () => host.replaceChildren(), { variant: 'ghost' })),
      kvGrid(user),
      ctx.session.can('users:manage') || ctx.session.can('roles:manage')
        ? card('Cambios autorizados', el('div', { class: 'form-grid' },
          formField('Agregar roles (coma)', addRoles),
          formField('Quitar roles (coma)', removeRoles),
          el('div', { class: 'form-actions' }, button('Aplicar roles', async () => {
            try {
              await ctx.client.updateUserRoles(userId, {
                add: addRoles.value.split(',').map((r) => r.trim()).filter(Boolean),
                remove: removeRoles.value.split(',').map((r) => r.trim()).filter(Boolean),
              });
              toast('Roles actualizados', 'success');
              await openUser(host, ctx, userId);
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'primary' })),
          formField('Nuevo estado', status), formField('Motivo', reason),
          el('div', { class: 'form-actions' }, button('Cambiar estado', async () => {
            try {
              await ctx.client.updateUserStatus(userId, { status: status.value, reason: reason.value || 'Cambio administrativo' });
              toast('Estado actualizado', 'success');
              await openUser(host, ctx, userId);
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'secondary' }), button('Reset password', async () => {
            const password = window.prompt('Nuevo password (min 10):');
            if (!password) return;
            try {
              await ctx.client.resetUserPassword(userId, password);
              toast('Password reseteado; sesiones revocadas', 'success');
            } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'danger' })),
        ))
        : el('p', { class: 'muted' }, 'Sin permiso para modificar este usuario.'),
    ), { actions: badge(text(user.status)) }));
  } catch (error) { host.replaceChildren(errorState(error)); }
}

async function renderRoles(ctx: ViewContext): Promise<HTMLElement> {
  const [roles, permissions] = await Promise.all([records(await ctx.client.adminRoles()), await ctx.client.adminPermissions()]);
  const detailHost = el('div', { class: 'detail-host' });
  const table = new DataTable<Record<string, unknown>>([
    { key: 'role', label: 'Rol', render: (r) => badge(text(r.role)), sortValue: (r) => text(r.role) },
    { key: 'description', label: 'Descripcion', render: (r) => text(r.description) },
    { key: 'permissions', label: 'Permisos', render: (r) => String(((r.permissions as unknown[]) ?? []).length) },
    { key: 'updated_at', label: 'Actualizado', render: (r) => text(r.updated_at) },
  ], roles, {
    caption: 'Roles', searchable: false, emptyMessage: 'Sin roles',
    onRowClick: (row) => {
      const granted = new Set((row.permissions as string[]) ?? []);
      const checks = permissions.map((permission) => el('label', { class: 'check-row' },
        el('input', { type: 'checkbox', value: permission, ...(granted.has(permission) ? { checked: true } : {}) }),
        el('code', null, permission),
      ));
      detailHost.replaceChildren(card(`Rol ${text(row.role)}`, el('div', null,
        el('div', { class: 'detail-actions' }, button('Cerrar', () => detailHost.replaceChildren(), { variant: 'ghost' })),
        ctx.session.can('roles:manage')
          ? el('div', null, el('div', { class: 'check-grid' }, ...checks), el('div', { class: 'form-actions' },
            button('Guardar permisos', async () => {
              const selected = [...detailHost.querySelectorAll<HTMLInputElement>('input[type=checkbox]:checked')].map((i) => i.value);
              try {
                await ctx.client.updateRolePermissions(text(row.role), selected);
                toast('Permisos actualizados', 'success');
                ctx.refresh();
              } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
            }, { variant: 'primary' })))
          : el('p', { class: 'muted' }, 'Sin permiso roles:manage.'),
      ), { actions: badge(text(row.role)) }));
    },
  });
  return el('div', { class: 'view' }, card('Roles', table.element), detailHost);
}

async function renderKeys(ctx: ViewContext): Promise<HTMLElement> {
  const [keys, users] = await Promise.all([records(await ctx.client.adminApiKeys()), records(await ctx.client.adminUsers())]);
  const host = el('div', { class: 'view' });
  const secretHost = el('div');
  const table = new DataTable<Record<string, unknown>>([
    { key: 'key_id', label: 'Key', render: (r) => el('code', null, text(r.key_id)) },
    { key: 'name', label: 'Nombre', render: (r) => text(r.name) },
    { key: 'user_id', label: 'Usuario', render: (r) => text(r.user_id) },
    { key: 'roles', label: 'Roles', render: (r) => ((r.roles as unknown[]) ?? []).join(', ') },
    { key: 'projects', label: 'Proyectos', render: (r) => Array.isArray(r.projects) ? r.projects.join(', ') : text(r.projects) },
    { key: 'status', label: 'Estado', render: (r) => badge(r.revoked_at ? 'REVOKED' : 'ACTIVE') },
    { key: 'revoke', label: 'Accion', render: (r) => r.revoked_at || !ctx.session.can('apikeys:manage') ? '' : button('Revocar', async () => {
      if (!confirmAction(`Revocar ${text(r.key_id)}?`)) return;
      try { await ctx.client.revokeApiKey(text(r.key_id), 'revocacion desde Dashboard'); toast('Key revocada', 'success'); ctx.refresh(); }
      catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
    }, { variant: 'danger' }) },
  ], keys, { caption: 'API keys', searchable: true, emptyMessage: 'Sin API keys' });
  host.appendChild(table.element);
  if (ctx.session.can('apikeys:manage')) {
    const userId = select(users.map((u) => ({ value: text(u.user_id), label: `${text(u.username)} (${text(u.user_id)})` })));
    const name = input({ placeholder: 'nombre de la key' });
    const roles = input({ placeholder: 'roles (coma), vacio = roles del usuario' });
    const projects = input({ placeholder: 'proyectos (coma) o *' });
    host.insertBefore(card('Crear API key', el('div', { class: 'form-grid' },
      formField('Usuario', userId), formField('Nombre', name), formField('Roles', roles), formField('Proyectos', projects),
      el('div', { class: 'form-actions' }, button('Crear key', async () => {
        try {
          const result = await ctx.client.createApiKey({
            user_id: userId.value,
            name: name.value.trim(),
            ...(roles.value.trim() ? { roles: roles.value.split(',').map((r) => r.trim()).filter(Boolean) } : {}),
            ...(projects.value.trim() ? { projects: projects.value.trim() === '*' ? '*' : projects.value.split(',').map((p) => p.trim()).filter(Boolean) } : {}),
          });
          const key = (result.key ?? {}) as Record<string, unknown>;
          secretHost.replaceChildren(card('Secreto de API key - se muestra UNA sola vez', el('div', null,
            el('p', null, 'Guardalo ahora; la API no lo vuelve a devolver.'),
            el('pre', { class: 'code-block' }, text(result.secret)),
            kvGrid(key),
          ), { actions: badge('ONE_TIME') }));
          toast('API key creada', 'success');
          name.value = '';
        } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
      }, { variant: 'primary' })),
    )), host.firstChild);
  }
  host.appendChild(secretHost);
  return host;
}

async function renderSessions(ctx: ViewContext): Promise<HTMLElement> {
  const sessions = records(await ctx.client.adminSessions());
  const table = new DataTable<Record<string, unknown>>([
    { key: 'session_id', label: 'Sesion', render: (r) => el('code', null, text(r.session_id)) },
    { key: 'user_id', label: 'Usuario', render: (r) => text(r.user_id) },
    { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)), sortValue: (r) => text(r.status) },
    { key: 'created_at', label: 'Creada', render: (r) => text(r.created_at) },
    { key: 'expires_at', label: 'Expira', render: (r) => text(r.expires_at) },
    { key: 'last_seen_at', label: 'Ultimo uso', render: (r) => text(r.last_seen_at) },
    { key: 'revoke', label: 'Accion', render: (r) => text(r.status) !== 'ACTIVE' || !ctx.session.can('sessions:revoke') ? '' : button('Revocar', async () => {
      if (!confirmAction(`Revocar sesion ${text(r.session_id)}?`)) return;
      try { await ctx.client.revokeAdminSession(text(r.session_id), 'revocacion desde Dashboard'); toast('Sesion revocada', 'success'); ctx.refresh(); }
      catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
    }, { variant: 'danger' }) },
  ], sessions, { caption: 'Sesiones', searchable: true, emptyMessage: 'Sin sesiones' });
  return el('div', { class: 'view' }, card('Sesiones', table.element));
}

async function renderPolicies(ctx: ViewContext, projectId?: string): Promise<HTMLElement> {
  const policies = records(await ctx.client.adminPolicies(projectId));
  const host = el('div', { class: 'view' });
  const detailHost = el('div', { class: 'detail-host' });
  const table = new DataTable<Record<string, unknown>>([
    { key: 'policy_id', label: 'Politica', render: (r) => el('code', null, text(r.policy_id)), sortValue: (r) => text(r.policy_id) },
    { key: 'name', label: 'Nombre', render: (r) => text(r.name) },
    { key: 'scope', label: 'Alcance', render: (r) => badge(text(r.scope)) },
    { key: 'project_id', label: 'Proyecto', render: (r) => text(r.project_id, 'GLOBAL') },
    { key: 'enabled', label: 'Estado', render: (r) => badge(r.enabled ? 'ENABLED' : 'DISABLED') },
    { key: 'updated_at', label: 'Actualizada', render: (r) => text(r.updated_at) },
    { key: 'updated_by', label: 'Responsable', render: (r) => text(r.updated_by) },
  ], policies, {
    caption: 'Politicas de seguridad', searchable: true, emptyMessage: 'Sin politicas',
    onRowClick: (policy) => {
      const name = input({ value: text(policy.name) });
      const scope = select([{ value: 'GLOBAL', label: 'GLOBAL' }, { value: 'PROJECT', label: 'PROJECT' }], { value: text(policy.scope) });
      const project = input({ value: text(policy.project_id, projectId ?? ''), placeholder: 'PROJ-API' });
      const enabled = select([{ value: 'true', label: 'ENABLED' }, { value: 'false', label: 'DISABLED' }], { value: String(policy.enabled) });
      const rules = textarea({ rows: 10 });
      rules.value = JSON.stringify(policy.rules, null, 2);
      const reason = input({ placeholder: 'Motivo del cambio' });
      const approvalId = input({ placeholder: 'approval_id si la politica lo exige' });
      detailHost.replaceChildren(card(`Politica ${text(policy.policy_id)}`, el('div', { class: 'form-grid' },
        formField('Nombre', name), formField('Alcance', scope), formField('Proyecto (si PROJECT)', project), formField('Estado', enabled),
        formField('Reglas (JSON)', rules), formField('Motivo', reason), formField('Aprobacion (opcional)', approvalId),
        el('div', { class: 'form-actions' }, button('Guardar politica', async () => {
          let parsed: Record<string, unknown>;
          try { parsed = JSON.parse(rules.value) as Record<string, unknown>; }
          catch { toast('Reglas JSON invalidas', 'error'); return; }
          try {
            const result = await ctx.client.upsertPolicy({
              policy_id: text(policy.policy_id),
              name: name.value,
              scope: scope.value,
              ...(scope.value === 'PROJECT' ? { project_id: project.value } : {}),
              enabled: enabled.value === 'true',
              rules: parsed,
              reason: reason.value || 'Cambio desde Dashboard',
              ...(approvalId.value ? { approval_id: approvalId.value } : {}),
            });
            if (result.approval_required) {
              toast(`Requiere aprobacion: ${text((result.approval as Record<string, unknown>)?.approval_id)}`, 'error');
            } else {
              toast('Politica aplicada', 'success');
              ctx.refresh();
            }
          } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
        }, { variant: 'primary' })),
      ), { actions: badge(text(policy.scope)) }));
    },
  });
  host.appendChild(table.element);
  host.appendChild(detailHost);
  return host;
}
