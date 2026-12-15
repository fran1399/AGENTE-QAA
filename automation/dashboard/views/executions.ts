/** M-32.4 - Ejecuciones QA: inicio autorizado, detalle, casos, evidencias y reportes. */
import {
  badge, button, card, confirmAction, DataTable, emptyState, errorState, el,
  formatDate, formField, input, jsonDetails, kvGrid, pageHeader, select, textarea, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import { records, text } from '../view-utils.js';

const TERMINAL = new Set(['COMPLETED', 'BLOCKED', 'FAILED', 'ERROR', 'CANCELLED', 'INTERRUPTED', 'REQUIRES_APPROVAL']);

export async function renderExecutions(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader('Ejecuciones QA', 'Ejecuciones reales a traves de M-30 -> M-27 -> Runner M-03.'));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Selecciona un proyecto para consultar ejecuciones.'));
    return root;
  }
  const { id } = current;

  const startHost = el('div');
  if (ctx.session.can('execution:create')) {
    let policies: Array<Record<string, unknown>> = [];
    try { policies = records(await ctx.client.pipelinePolicies(id)); } catch { policies = []; }
    const policySelect = policies.length
      ? select(policies.map((p) => ({ value: text(p.policy_id), label: `${text(p.policy_id)} - ${text(p.name)}` })))
      : input({ placeholder: 'POLICY-ID', value: 'POLICY-FULL' });
    const eventType = select([
      { value: 'REGRESSION_REQUEST', label: 'REGRESSION_REQUEST' },
      { value: 'SMOKE_REQUEST', label: 'SMOKE_REQUEST' },
      { value: 'PUSH', label: 'PUSH' },
      { value: 'PULL_REQUEST', label: 'PULL_REQUEST' },
      { value: 'SCHEDULE', label: 'SCHEDULE' },
    ]);
    const actions = input({ placeholder: 'RUN_FULL,RUN_SMOKE', value: 'RUN_FULL' });
    const idempotency = input({ value: crypto.randomUUID(), placeholder: 'idempotency-key' });
    const ref = input({ placeholder: 'refs/heads/main' });
    const headSha = input({ placeholder: 'sha opcional' });
    const changedFiles = textarea({ placeholder: '[{ "path": "src/a.ts", "change_type": "modified" }]', rows: 2 });
    const live = el('p', { class: 'muted', role: 'status', 'aria-live': 'polite' });
    const submit = button('Iniciar ejecucion', async () => {
      if (!confirmAction('Iniciar una ejecucion real del pipeline QA? Puede ejecutar tests y consumir recursos.')) return;
      let files: unknown[] | undefined;
      if (changedFiles.value.trim()) {
        try { files = JSON.parse(changedFiles.value) as unknown[]; }
        catch { toast('changed_files no es JSON valido', 'error'); return; }
      }
      submit.disabled = true;
      live.textContent = 'Ejecutando pipeline real... esto puede demorar.';
      try {
        const result = await ctx.client.startExecution(id, {
          policy_id: (policySelect as HTMLInputElement | HTMLSelectElement).value,
          event_type: eventType.value,
          requested_actions: actions.value.split(',').map((a) => a.trim()).filter(Boolean),
          idempotency_key: idempotency.value,
          ...(ref.value ? { ref: ref.value } : {}),
          ...(headSha.value ? { head_sha: headSha.value } : {}),
          ...(files ? { changed_files: files } : {}),
        });
        live.textContent = `Resultado real: ${text(result.result_status ?? result.status)} (exit ${text(result.exit_code, 'n/d')})`;
        toast(`Ejecucion ${text(result.execution_id)}: ${text(result.result_status ?? result.status)}`, 'success');
        idempotency.value = crypto.randomUUID();
        ctx.refresh();
      } catch (error) {
        live.textContent = '';
        toast(error instanceof Error ? error.message : String(error), 'error');
      } finally {
        submit.disabled = false;
      }
    }, { variant: 'primary' });
    startHost.appendChild(card('Iniciar ejecucion', el('div', { class: 'form-grid' },
      formField('Politica M-30', policySelect, policies.length ? 'Politicas leidas de M-31.' : 'M-31 no expone politicas; ingresa el ID.'),
      formField('Tipo de evento', eventType),
      formField('Acciones solicitadas (coma)', actions),
      formField('Idempotency key', idempotency),
      formField('Ref (opcional)', ref),
      formField('Head SHA (opcional)', headSha),
      formField('Cambios (JSON opcional)', changedFiles),
      el('div', { class: 'form-actions' }, submit),
      live,
    ), { subtitle: 'Permiso execution:create. La API valida actor, politica y quality gate.' }));
  } else {
    startHost.appendChild(el('p', { class: 'muted' }, 'La sesion no tiene permiso execution:create; solo lectura.'));
  }
  root.appendChild(startHost);

  let executions: Array<Record<string, unknown>>;
  try { executions = records(await ctx.client.executions(id, { limit: 100 })); }
  catch (error) { root.appendChild(errorState(error, () => ctx.refresh())); return root; }

  const detailHost = el('div', { class: 'detail-host', id: 'execution-detail' });
  const table = new DataTable<Record<string, unknown>>([
    { key: 'execution_id', label: 'Ejecucion', render: (r) => el('code', null, text(r.execution_id)), sortValue: (r) => text(r.execution_id) },
    { key: 'status', label: 'Estado', render: (r) => badge(text(r.result_status ?? r.status)), sortValue: (r) => text(r.result_status ?? r.status) },
    { key: 'suite_id', label: 'Suite', render: (r) => text(r.suite_id) },
    { key: 'browsers', label: 'Navegador', render: (r) => ((r.browsers as unknown[]) ?? []).join(', ') || 'n/d' },
    { key: 'exit_code', label: 'Exit', render: (r) => text(r.exit_code, 'n/d') },
    { key: 'attempt', label: 'Intento', render: (r) => text(r.attempt) },
    { key: 'started_at', label: 'Inicio', render: (r) => formatDate(r.started_at), sortValue: (r) => text(r.started_at) },
  ], executions, {
    caption: 'Ejecuciones del proyecto',
    searchable: true,
    emptyMessage: 'Sin ejecuciones. Inicia una si tienes permiso.',
    onRowClick: (row) => { void openExecutionDetail(detailHost, ctx, text(row.execution_id)); },
    rowKey: (r) => text(r.execution_id),
  });
  root.appendChild(card('Ejecuciones', table.element));
  root.appendChild(detailHost);
  return root;
}

export async function openExecutionDetail(host: HTMLElement, ctx: ViewContext, executionId: string): Promise<void> {
  const id = ctx.session.activeProjectId!;
  host.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, `Cargando ejecucion ${executionId}...`));
  try {
    const [execution, cases, evidence, reports] = await Promise.all([
      ctx.client.execution(id, executionId),
      ctx.client.executionCases(id, executionId),
      ctx.client.executionEvidence(id, executionId),
      ctx.client.executionReports(id, executionId),
    ]);
    const caseRows = records(cases);
    const evidenceRows = records(evidence);
    const started = new Date(text(execution.started_at)).getTime();
    const ended = execution.ended_at ? new Date(text(execution.ended_at)).getTime() : Date.now();
    const duration = Number.isFinite(started) && Number.isFinite(ended) ? ended - started : undefined;

    const caseTable = new DataTable<Record<string, unknown>>([
      { key: 'test_case_id', label: 'Test Case', render: (r) => el('code', null, text(r.test_case_id)) },
      { key: 'status', label: 'Estado', render: (r) => badge(text(r.status)), sortValue: (r) => text(r.status) },
      { key: 'duration_ms', label: 'Duracion', render: (r) => `${text(r.duration_ms, '0')} ms` },
      { key: 'evidence_count', label: 'Evidencias', render: (r) => text(r.evidence_count, '0') },
      { key: 'failure_classification', label: 'Clasificacion', render: (r) => text(r.failure_classification, 'n/d') },
    ], caseRows, { caption: 'Casos ejecutados', searchable: false, emptyMessage: 'Sin casos persistidos' });

    const contentHost = el('div', { class: 'detail-host' });
    // M-42.4: descarga de artefactos reales (JSON/HTML/JUnit/imagenes) servidos
    // por el endpoint de contenido autorizado de M-31.
    const downloadArtifact = async (evidenceId: string, type: string): Promise<void> => {
      const content = await ctx.client.executionEvidenceContent(id, executionId, evidenceId);
      const mime = text(content.mime, 'application/octet-stream');
      const raw = text(content.content, '');
      const bytes = text(content.encoding) === 'base64'
        ? Uint8Array.from(atob(raw), (c) => c.charCodeAt(0))
        : new TextEncoder().encode(raw);
      const ext = mime.includes('json') ? 'json'
        : mime.includes('html') ? 'html'
          : mime.includes('xml') ? 'xml'
            : mime.startsWith('image/') ? (mime.split('/')[1] ?? 'png')
              : 'bin';
      const blob = new Blob([bytes], { type: mime });
      const anchor = document.createElement('a');
      anchor.href = URL.createObjectURL(blob);
      anchor.download = `${evidenceId}.${ext}`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
      toast(`Descargando ${evidenceId}.${ext}${type ? ` (${type})` : ''}`, 'success');
    };
    const evidenceTable = new DataTable<Record<string, unknown>>([
      { key: 'evidence_id', label: 'Evidencia', render: (r) => el('code', null, text(r.evidence_id)) },
      { key: 'type', label: 'Tipo', render: (r) => text(r.type) },
      { key: 'path', label: 'Ruta', render: (r) => el('span', { class: 'path' }, text(r.path)) },
      { key: 'exists', label: 'Existe', render: (r) => badge(r.exists ? 'EXISTS' : 'MISSING') },
      {
        key: 'content', label: 'Contenido', render: (r) => text(r.type) === 'EVIDENCE_PATH'
          ? el('span', { class: 'muted' }, 'ruta registrada')
          : button('Ver', async () => {
          contentHost.replaceChildren(el('div', { class: 'state state--loading', role: 'status' }, 'Leyendo evidencia autorizada...'));
          try {
            const content = await ctx.client.executionEvidenceContent(id, executionId, text(r.evidence_id));
            const body = text(content.encoding) === 'base64'
              ? el('div', null,
                el('p', null, `${text(content.mime)} · ${text(content.size_bytes, '0')} bytes`),
                (text(content.mime).startsWith('image/')
                  ? el('img', { src: `data:${text(content.mime)};base64,${text(content.content)}`, alt: `Evidencia ${text(r.evidence_id)}`, class: 'evidence-image' })
                  : el('pre', { class: 'code-block' }, text(content.content))),
              )
              : el('pre', { class: 'code-block' }, text(content.content));
            contentHost.replaceChildren(card(`Evidencia ${text(r.evidence_id)}`, el('div', null,
              kvGrid({ artifact_id: content.artifact_id, type: content.type, mime: content.mime, size_bytes: content.size_bytes, truncated: content.truncated }),
              body,
            ), { id: 'evidence-content', actions: button('Cerrar', () => contentHost.replaceChildren(), { variant: 'ghost' }) }));
          } catch (error) {
            contentHost.replaceChildren(errorState(error));
          }
        }, { variant: 'ghost', disabled: r.exists !== true }),
      },
      {
        key: 'download', label: 'Descarga', render: (r) => text(r.type) === 'EVIDENCE_PATH'
          ? el('span', { class: 'muted' }, 'ruta registrada')
          : button('Descargar', async () => {
            try { await downloadArtifact(text(r.evidence_id), text(r.type)); }
            catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
          }, { variant: 'ghost', disabled: r.exists !== true }),
      },
    ], evidenceRows, { caption: 'Evidencias de la ejecucion', searchable: true, emptyMessage: 'Sin evidencias persistidas' });

    const retry = ctx.session.can('execution:create') && TERMINAL.has(text(execution.status))
      ? button('Reintentar ejecucion', async () => {
        if (!confirmAction(`Reintentar la ejecucion ${executionId}? La politica M-30 decide si corresponde.`)) return;
        try {
          const result = await ctx.client.retryExecution(id, executionId);
          toast(
            result.executed ? `Nueva ejecucion: ${text(result.execution_id)}` : text(result.recommendation, 'Reintento no permitido'),
            result.executed ? 'success' : 'info',
          );
          if (result.executed) ctx.refresh();
        } catch (error) {
          toast(error instanceof Error ? error.message : String(error), 'error');
        }
      }, { variant: 'secondary' })
      : null;
    const cancel = ctx.session.can('execution:cancel') && !TERMINAL.has(text(execution.status))
      ? button('Solicitar cancelacion', async () => {
        if (!confirmAction(`Solicitar cancelacion de ${executionId}?`)) return;
        const reason = window.prompt('Motivo:', 'Cancelacion solicitada desde Dashboard');
        if (!reason) return;
        try {
          await ctx.client.cancelExecution(id, executionId, reason);
          toast('Cancelacion solicitada', 'success');
          ctx.refresh();
        } catch (error) {
          toast(error instanceof Error ? error.message : String(error), 'error');
        }
      }, { variant: 'danger' })
      : null;

    host.replaceChildren(card(`Ejecucion ${executionId}`, el('div', null,
      el('div', { class: 'detail-actions' },
        button('Cerrar detalle', () => host.replaceChildren(), { variant: 'ghost' }),
        retry,
        cancel,
      ),
      el('div', { class: 'split-grid' },
        card('Resumen', kvGrid({
          execution_id: execution.execution_id,
          suite_id: execution.suite_id,
          browsers: execution.browsers,
          status: execution.status,
          result_status: execution.result_status,
          exit_code: execution.exit_code,
          attempt: execution.attempt,
          started_at: execution.started_at,
          ended_at: execution.ended_at,
          duration_ms: duration,
          mission_id: execution.mission_id,
          trace_id: execution.trace_id,
          error: execution.error,
        })),
        card('Reportes y quality gate', el('div', null,
          kvGrid((reports.quality_gate ?? {}) as Record<string, unknown>),
          jsonDetails(reports, 'Ver reportes M-31'),
        )),
      ),
      card('Casos', caseTable.element),
      card('Evidencias autorizadas', evidenceTable.element, {
        subtitle: 'El contenido se sirve solo si el artefacto pertenece a esta ejecucion y la ruta esta dentro de un root autorizado.',
      }),
      contentHost,
    ), {
      subtitle: 'Resultados reales de M-31; FAIL no se presenta como APP_BUG.',
      actions: badge(text(execution.result_status ?? execution.status)),
    }));
  } catch (error) {
    host.replaceChildren(errorState(error, () => { void openExecutionDetail(host, ctx, executionId); }));
  }
}
