/** M-32.3 - Misiones M-26: estado, progreso, tareas, agentes y cancelacion. */
import {
  badge, button, card, confirmAction, DataTable, emptyState, errorState, el,
  formatDate, formField, input, jsonDetails, kvGrid, pageHeader, select, textarea, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

const TERMINAL = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);

export async function renderMissions(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Misiones', 'Misiones de M-26 persistidas por proyecto. Crear una mision no la ejecuta.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar sus misiones.'));
    return root;
  }
  const { id } = current;

  const createHost = el('div');
  if (ctx.session.can('mission:create')) {
    const objective = input({ placeholder: 'Objetivo verificable de la mision', maxlength: 500 });
    const priority = select([
      { value: 'MEDIUM', label: 'MEDIUM' },
      { value: 'LOW', label: 'LOW' },
      { value: 'HIGH', label: 'HIGH' },
      { value: 'CRITICAL', label: 'CRITICAL' },
    ], { value: 'MEDIUM' });
    const context = textarea({ placeholder: '{ "requirement_id": "REQ-1" } (opcional)', rows: 3 });
    const submit = button('Crear mision', async () => {
      if (objective.value.trim().length < 3) {
        toast('El objetivo debe tener al menos 3 caracteres', 'error');
        objective.focus();
        return;
      }
      let parsedContext: Record<string, unknown> | undefined;
      if (context.value.trim()) {
        try { parsedContext = JSON.parse(context.value) as Record<string, unknown>; }
        catch { toast('El contexto no es JSON valido', 'error'); return; }
      }
      submit.disabled = true;
      try {
        const created = await ctx.client.createMission(id, {
          objective: objective.value.trim(),
          priority: priority.value,
          ...(parsedContext ? { context: parsedContext } : {}),
        });
        toast(`Mision creada: ${text(created.mission_id)}`, 'success');
        ctx.refresh();
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error');
      } finally {
        submit.disabled = false;
      }
    }, { variant: 'primary' });
    createHost.appendChild(card('Nueva mision', el('div', { class: 'form-grid' },
      formField('Objetivo', objective),
      formField('Prioridad', priority),
      formField('Contexto (JSON opcional)', context),
      el('div', { class: 'form-actions' }, submit),
    ), { subtitle: 'Requiere permiso mission:create. La ejecucion se realiza por los flujos autorizados de M-26/M-30.' }));
  } else {
    createHost.appendChild(el('p', { class: 'muted' }, 'La sesion no tiene permiso mission:create; solo puede consultar.'));
  }
  root.appendChild(createHost);

  let missions: Array<Record<string, unknown>>;
  try {
    missions = records(await ctx.client.missions(id, { limit: 100 }));
  } catch (error) {
    root.appendChild(errorState(error, () => ctx.refresh()));
    return root;
  }

  const detailHost = el('div', { class: 'detail-host', id: 'mission-detail' });
  const table = new DataTable<Record<string, unknown>>([
    { key: 'mission_id', label: 'Mision', render: (r) => el('code', null, text(r.mission_id)), sortValue: (r) => text(r.mission_id) },
    { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)), sortValue: (r) => text(r.status) },
    { key: 'priority', label: 'Prioridad', render: (r) => text(r.priority), sortValue: (r) => text(r.priority) },
    {
      key: 'progress', label: 'Progreso',
      render: (r) => {
        const progress = (r.progress ?? {}) as Record<string, unknown>;
        return el('span', null, `${text(progress.completed, '0')}/${text(progress.total, '0')} (${text(progress.percent, '0')}%)`);
      },
      sortValue: (r) => Number((r.progress as Record<string, unknown>)?.percent ?? 0),
    },
    { key: 'assigned_agents', label: 'Agentes', render: (r) => String((r.assigned_agents as unknown[])?.length ?? 0) },
    { key: 'approvals_pending', label: 'Aprobaciones', render: (r) => String(r.approvals_pending ?? 0) },
    { key: 'updated_at', label: 'Actualizada', render: (r) => formatDate(r.updated_at), sortValue: (r) => text(r.updated_at) },
  ], missions, {
    caption: 'Misiones del proyecto',
    searchable: true,
    emptyMessage: 'Sin misiones. Crea una si tienes permiso.',
    onRowClick: (mission) => { void openMissionDetail(detailHost, ctx, text(mission.mission_id)); },
    rowKey: (r) => text(r.mission_id),
  });
  root.appendChild(card('Misiones', table.element));
  root.appendChild(detailHost);
  return root;
}

async function openMissionDetail(host: HTMLElement, ctx: ViewContext, missionId: string): Promise<void> {
  const id = ctx.session.activeProjectId!;
  host.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, `Cargando mision ${missionId}...`));
  try {
    const [mission, tasks, agents, result, consistency] = await Promise.all([
      ctx.client.mission(id, missionId),
      ctx.client.missionTasks(id, missionId),
      ctx.client.missionAgents(id, missionId),
      ctx.client.missionResult(id, missionId),
      ctx.client.missionConsistency(id, missionId).catch(() => null),
    ]);
    const status = text(mission.status);
    const taskRows = records(tasks);
    const taskTable = new DataTable<Record<string, unknown>>([
      { key: 'task_id', label: 'Tarea', render: (r) => el('code', null, text(r.task_id)) },
      { key: 'work_type', label: 'Tipo', render: (r) => text(r.work_type) },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)), sortValue: (r) => text(r.status) },
      { key: 'assigned_agent', label: 'Agente', render: (r) => text(r.assigned_agent, 'sin asignar') },
      { key: 'depends_on', label: 'Dependencias', render: (r) => ((r.depends_on as unknown[]) ?? []).join(', ') || 'ninguna' },
      { key: 'attempts', label: 'Intentos', render: (r) => `${text(r.attempts, '0')}/${text(r.max_attempts, '0')}` },
    ], taskRows, { caption: 'Tareas de la mision', searchable: false, emptyMessage: 'Sin tareas' });

    const cancel = ctx.session.can('mission:cancel') && !TERMINAL.has(status)
      ? button('Solicitar cancelacion', async () => {
        if (!confirmAction(`Cancelar la mision ${missionId}? Las tareas pendientes no se ejecutaran.`)) return;
        const reason = window.prompt('Motivo de cancelacion:', 'Cancelacion solicitada desde Dashboard');
        if (!reason) return;
        try {
          const outcome = await ctx.client.cancelMission(id, missionId, reason);
          if (outcome.cancelled) toast('Cancelacion procesada', 'success');
          else toast(`No se pudo cancelar; estado actual ${text(outcome.mission_status)}`, 'error');
          ctx.refresh();
        } catch (error) {
          toast(error instanceof Error ? error.message : String(error), 'error');
        }
      }, { variant: 'danger' })
      : null;

    host.replaceChildren(card(`Mision ${missionId}`, el('div', null,
      el('div', { class: 'detail-actions' },
        button('Cerrar detalle', () => host.replaceChildren(), { variant: 'ghost' }),
        cancel,
      ),
      el('div', { class: 'split-grid' },
        card('Estado', kvGrid({
          mission_id: mission.mission_id,
          status: mission.status,
          priority: mission.priority,
          progress: mission.progress,
          approvals_pending: mission.approvals_pending,
          updated_at: mission.updated_at,
        })),
        card('Agentes asignados', records(agents).length
          ? el('ul', { class: 'status-list' }, ...records(agents).map((a) => el('li', null, text(a.agent_id ?? a))))
          : emptyState('Sin agentes', 'M-26 no asigno agentes.')),
        card('Resultado persistido', kvGrid({
          status: result.status,
          note: result.note,
          evidence: (result.evidence as unknown[])?.length ?? 0,
          decisions: (result.decisions as unknown[])?.length ?? 0,
        })),
      ),
      card('Tareas', taskTable.element),
      card('Resultado completo', jsonDetails(result, 'Ver resultado M-26')),
      consistency ? card('Consistencia IA (M-44)', el('div', null,
        kvGrid({
          reglas_activadas: ((consistency.flags as unknown[]) ?? []).length,
          evidencia_archivos: consistency.evidence_files,
          recomendacion: consistency.recommendation,
        }),
        ((consistency.flags as unknown[]) ?? []).length
          ? el('ul', { class: 'status-list' }, ...((consistency.flags as Array<Record<string, unknown>>) ?? []).map((f) => el('li', null,
            badge(text(f.rule)),
            el('span', null, text(f.detail)),
          )))
          : emptyState('Sin inconsistencias', 'No se detectaron contradicciones ni faltas de evidencia por reglas.'),
        jsonDetails(consistency, 'Ver analisis completo'),
      )) : null,
    ), {
      subtitle: 'Los resultados se muestran tal como los persistio M-26; no se infiere APP_BUG.',
      actions: badge(status),
    }));
  } catch (error) {
    host.replaceChildren(errorState(error, () => { void openMissionDetail(host, ctx, missionId); }));
  }
}
