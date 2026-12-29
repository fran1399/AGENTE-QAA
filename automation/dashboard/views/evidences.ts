/** M-56 - Evidencias: archivos reales organizados por trabajo, con vista previa y descarga autorizada. */
import {
  badge, busy, button, el, emptyState, errorState, friendlyErrorMessage, input, loadingState,
  pageHeader, select, toast,
} from '../components.js';
import type { ViewContext } from '../view-context.js';
import { projectOrNull } from '../view-context.js';
import type { JobKind } from '../session.js';
import { records, summarize, text } from '../view-utils.js';
import { collectJobs, jobKindIcon } from './job-data.js';
import {
  evidenceDisplayName, fileBaseName, formatBytes, jobDateLabel, type JobSummary,
} from './view-shared.js';

interface EvidenceItem {
  id: string;
  name: string;
  type: string;
  path: string;
  exists: boolean;
  sizeBytes?: number;
  source: 'execution' | 'mission' | 'trace';
  groupKey: string;
  job?: JobSummary;
  load?: () => Promise<Record<string, unknown>>;
  unavailableReason?: string;
  sha256?: string;
}

interface EvidenceGroup {
  key: string;
  job?: JobSummary;
  title: string;
  subtitle: string;
  items: EvidenceItem[];
}

function skipReason(item: EvidenceItem): string | null {
  if (item.unavailableReason) return item.unavailableReason;
  if (!item.exists) return 'El servidor informó que el archivo no está disponible, por lo que no se puede previsualizar ni descargar.';
  if (!item.load) return 'El servidor no expone el contenido de esta evidencia para vista previa o descarga.';
  return null;
}

function friendlyFileName(item: EvidenceItem): string {
  const base = fileBaseName(item.path);
  const extMatch = base.match(/(\.[A-Za-z0-9]{1,8})$/);
  const ext = extMatch ? extMatch[1] : '';
  const safe = item.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Evidencia';
  return `${safe}${ext}`;
}

function decodeBase64(value: string): Uint8Array {
  const binary = window.atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function triggerDownload(content: Record<string, unknown>, fileName: string): void {
  const mime = text(content.mime, 'application/octet-stream');
  const encoding = text(content.encoding, '');
  const raw = typeof content.content === 'string' ? content.content : '';
  const bytes = encoding === 'base64' ? decodeBase64(raw) : new TextEncoder().encode(raw);
  const blob = new Blob([bytes as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = el('a', { href: url, download: fileName, style: 'display:none' });
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function renderPreview(content: Record<string, unknown>, item: EvidenceItem): HTMLElement {
  const mime = text(content.mime, 'application/octet-stream');
  const encoding = text(content.encoding, '');
  const raw = typeof content.content === 'string' ? content.content : '';
  const truncated = content.truncated === true;
  const notice = truncated
    ? el('p', { class: 'notice notice--warn', role: 'status' }, 'La vista previa muestra hasta 1 MB del archivo. La descarga entrega el archivo completo.')
    : null;

  if (encoding === 'utf8') {
    let body: HTMLElement;
    if (mime.includes('json') || /\.json$/i.test(item.path)) {
      try {
        const formatted = JSON.stringify(JSON.parse(raw), null, 2);
        body = el('pre', { class: 'code-block evidence-preview-json' }, formatted);
      } catch {
        body = el('pre', { class: 'code-block evidence-preview-json' }, raw);
      }
    } else {
      body = el('pre', { class: 'code-block evidence-preview-text' }, raw || '(archivo vacío)');
    }
    return el('div', { class: 'evidence-preview-content' },
      notice,
      el('p', { class: 'muted' }, `Vista previa de texto · ${mime} · ${formatBytes(content.size_bytes)}`),
      body,
    );
  }
  if (mime.startsWith('image/') && encoding === 'base64') {
    return el('div', { class: 'evidence-preview-content' },
      notice,
      el('p', { class: 'muted' }, `Vista previa de imagen · ${mime} · ${formatBytes(content.size_bytes)}`),
      el('img', {
        class: 'evidence-preview-image',
        src: `data:${mime};base64,${raw}`,
        alt: `Vista previa de ${item.name}`,
      }),
    );
  }
  return el('div', { class: 'evidence-preview-content' },
    el('p', { class: 'muted' },
      `El formato ${mime} no tiene vista previa integrada en el navegador. Podés descargar el archivo para revisarlo con la aplicación adecuada.`),
  );
}

export async function renderEvidences(ctx: ViewContext): Promise<HTMLElement> {
  const root = el('div', { class: 'view' });
  root.appendChild(pageHeader(
    'Evidencias',
    'Archivos y pruebas reales organizados por el trabajo al que pertenecen. Podés buscarlos, ver una vista previa y descargarlos cuando el servidor lo permite.',
  ));
  const current = projectOrNull(ctx);
  if (!current) {
    root.appendChild(emptyState('Sin proyecto activo', 'Seleccioná un proyecto autorizado para consultar sus evidencias.'));
    return root;
  }
  const { id } = current;
  const collection = await collectJobs(ctx, id);
  if (collection.allFailed) {
    root.appendChild(errorState(collection.failures[0]?.error, () => ctx.refresh()));
    return root;
  }
  const problematicSources = [...collection.failures];

  const evidencesRes = await Promise.allSettled([ctx.client.evidences(id, { limit: 200 })]);
  const evidenceEnvelope = evidencesRes[0];
  const evidenceItems = evidenceEnvelope.status === 'fulfilled' ? records(evidenceEnvelope.value.data) : [];
  if (evidenceEnvelope.status === 'rejected') {
    problematicSources.push({ source: 'missions', label: 'Evidencias del proyecto', error: evidenceEnvelope.reason });
  }

  const jobsByExecution = new Map<string, JobSummary>();
  const jobsByMission = new Map<string, JobSummary>();
  for (const job of collection.jobs) {
    if (job.kind === 'execution') jobsByExecution.set(job.id, job);
    if (job.kind === 'mission') jobsByMission.set(job.id, job);
  }

  const items: EvidenceItem[] = [];
  const seen = new Set<string>();
  const addItem = (item: EvidenceItem): void => {
    const dedupeKey = `${item.source}:${item.id}:${item.path}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    items.push(item);
  };

  // 1. Evidencias de ejecuciones y registros de trazabilidad expuestos por M-31.
  for (const raw of evidenceItems) {
    const type = text(raw.type, 'EVIDENCE');
    const path = text(raw.path, '');
    const rawId = text(raw.evidence_id, '');
    if (!rawId) continue;
    const exists = raw.exists === true;
    const executionId = text(raw.execution_id, '');
    if (executionId) {
      const job = jobsByExecution.get(executionId);
      const groupKey = job ? job.key : `execution:${executionId}`;
      const canLoad = exists && type !== 'EVIDENCE_PATH';
      addItem({
        id: `${type}:${rawId}`,
        name: evidenceDisplayName(raw),
        type,
        path,
        exists,
        source: 'execution',
        groupKey,
        job,
        sha256: text(raw.sha256, '') || undefined,
        load: canLoad
          ? () => ctx.client.executionEvidenceContent(id, executionId, rawId)
          : undefined,
        unavailableReason: type === 'EVIDENCE_PATH'
          ? 'El servidor registró la ruta de la evidencia, pero no un archivo descargable para este registro.'
          : undefined,
      });
      continue;
    }
    addItem({
      id: `${type}:${rawId}`,
      name: evidenceDisplayName(raw),
      type,
      path,
      exists,
      source: 'trace',
      groupKey: 'unlinked',
      unavailableReason: 'Es un registro de evidencia de trazabilidad: el servidor no expone su archivo para descarga desde esta pantalla.',
    });
  }

  // 2. Archivos controlados de misiones (incluye evidencia producida por el trabajo coordinado).
  const missionJobs = collection.jobs.filter((job) => job.kind === 'mission');
  const missionFileResults = await Promise.allSettled(missionJobs.map(async (job) => ({
    job,
    payload: await ctx.client.missionFiles(id, job.id),
  })));
  for (const settled of missionFileResults) {
    if (settled.status === 'rejected') {
      problematicSources.push({ source: 'missions', label: 'Archivos de misiones', error: settled.reason });
      continue;
    }
    const { job, payload } = settled.value;
    const files = records(payload.files);
    for (const file of files) {
      const fileId = text(file.file_id, '');
      if (!fileId) continue;
      const exists = file.exists === true;
      const path = text(file.path, '');
      const type = text(file.type, 'EVIDENCE');
      addItem({
        id: `mission:${fileId}`,
        name: evidenceDisplayName({ ...file, path }),
        type,
        path,
        exists,
        sizeBytes: typeof file.size_bytes === 'number' ? file.size_bytes : undefined,
        source: 'mission',
        groupKey: job.key,
        job,
        load: exists ? () => ctx.client.missionFileContent(id, job.id, fileId) : undefined,
      });
    }
  }

  const totalItems = items.length;
  if (totalItems === 0) {
    if (problematicSources.length > 0) {
      root.appendChild(errorState(problematicSources[0].error, () => ctx.refresh()));
      return root;
    }
    root.appendChild(el('section', { class: 'empty-panel' },
      emptyState('Todavía no hay evidencias', 'Cuando un trabajo genere capturas, reportes o archivos de prueba, van a aparecer acá organizados por trabajo.'),
      el('div', { class: 'empty-panel-actions' },
        button('Ver mis trabajos', () => ctx.navigate('my-jobs'), { variant: 'primary' }),
        button('Nuevo trabajo', () => ctx.navigate('new-job'), { variant: 'secondary' }),
      ),
    ));
    return root;
  }

  if (problematicSources.length > 0) {
    root.appendChild(el('div', { class: 'notice notice--warn', role: 'status' },
      el('p', null, 'Algunas fuentes de evidencias no se pudieron consultar en este momento:'),
      el('ul', { class: 'plain-list' },
        ...problematicSources.map((f) => el('li', null, `${f.label}: ${friendlyErrorMessage(f.error)}`)),
      ),
    ));
  }

  // Agrupar por trabajo vinculado.
  const groupsMap = new Map<string, EvidenceGroup>();
  for (const item of items) {
    let group = groupsMap.get(item.groupKey);
    if (!group) {
      const job = item.job;
      if (job) {
        group = {
          key: item.groupKey,
          job,
          title: job.name,
          subtitle: `${job.typeLabel} · ${jobDateLabel(job.date)}`,
          items: [],
        };
      } else if (item.source === 'trace') {
        group = {
          key: item.groupKey,
          title: 'Otros registros de evidencia',
          subtitle: 'Evidencias de trazabilidad sin un trabajo asociado',
          items: [],
        };
      } else {
        group = {
          key: item.groupKey,
          title: 'Ejecución de pruebas',
          subtitle: 'Evidencia vinculada a una ejecución',
          items: [],
        };
      }
      groupsMap.set(item.groupKey, group);
    }
    group.items.push(item);
  }
  const groups = [...groupsMap.values()].sort((a, b) => {
    if (a.job && b.job) return (Date.parse(b.job.date) || 0) - (Date.parse(a.job.date) || 0);
    if (a.job) return -1;
    if (b.job) return 1;
    return a.title.localeCompare(b.title);
  });

  const focus = ctx.session.takeFocusJob();
  const focusGroupKey = focus ? `${focus.kind}:${focus.id}` : '';

  const search = input({
    type: 'search',
    placeholder: 'Buscar por nombre, tipo o trabajo...',
    'aria-label': 'Buscar evidencias',
  });
  const jobFilter = select(
    [
      { value: '', label: `Todos los trabajos (${totalItems})` },
      ...groups.map((group) => ({
        value: group.key,
        label: `${group.title} (${group.items.length})`,
      })),
    ],
    { 'aria-label': 'Filtrar por trabajo' },
  );
  if (focusGroupKey && groups.some((group) => group.key === focusGroupKey)) {
    jobFilter.value = focusGroupKey;
  }
  const count = el('p', { class: 'muted', 'aria-live': 'polite' });
  const groupsHost = el('div', { class: 'evidence-groups' });
  const detailHost = el('div', { class: 'detail-host evidence-detail-host', id: 'evidence-detail' });

  const openDetail = (item: EvidenceItem): void => {
    for (const row of groupsHost.querySelectorAll<HTMLElement>('.evidence-item')) {
      row.classList.toggle('evidence-item--active', row.dataset.evidenceKey === item.id);
    }
    const reason = skipReason(item);
    const previewHost = el('div', { class: 'evidence-preview-host', id: 'evidence-preview' });
    let cachedContent: Record<string, unknown> | null = null;
    let lastPreview: HTMLElement | null = null;

    const loadContent = async (): Promise<Record<string, unknown> | null> => {
      if (!item.load) return null;
      if (cachedContent) return cachedContent;
      try {
        cachedContent = await item.load();
        return cachedContent;
      } catch (error) {
        toast(`No se pudo leer la evidencia: ${friendlyErrorMessage(error)}`, 'error');
        previewHost.replaceChildren(errorState(error));
        return null;
      }
    };

    const previewBtn = button('Vista previa', () => {
      void busy(previewBtn, async () => {
        const content = await loadContent();
        if (!content) return;
        lastPreview = renderPreview(content, item);
        previewHost.replaceChildren(lastPreview);
      }, 'Cargando vista previa...');
    }, { variant: 'primary', disabled: Boolean(reason) || !item.load });
    const downloadBtn = button('Descargar', () => {
      void busy(downloadBtn, async () => {
        const content = await loadContent();
        if (!content) return;
        try {
          triggerDownload(content, friendlyFileName(item));
          toast('Descarga iniciada', 'success');
        } catch (error) {
          previewHost.replaceChildren(errorState(error));
          toast(`No se pudo descargar: ${friendlyErrorMessage(error)}`, 'error');
        }
      }, 'Preparando descarga...');
    }, { variant: 'secondary', disabled: Boolean(reason) || !item.load });

    const detail = el('section', { class: 'card evidence-detail', 'aria-label': 'Detalle de la evidencia' },
      el('div', { class: 'card-header' },
        el('div', null,
          el('span', { class: 'detail-kicker' }, item.job ? `${jobKindIcon(item.job.kind)} ${item.job.typeLabel}` : 'Evidencia del proyecto'),
          el('h2', { class: 'card-title', tabindex: -1 }, item.name),
          el('p', { class: 'card-subtitle' }, item.job ? item.job.name : 'Sin trabajo asociado'),
        ),
        el('div', { class: 'card-actions' },
          reason ? badge('NOT_AVAILABLE', 'No disponible') : badge('AVAILABLE', 'Disponible'),
          button('Cerrar', () => {
            detailHost.replaceChildren();
            for (const row of groupsHost.querySelectorAll<HTMLElement>('.evidence-item--active')) {
              row.classList.remove('evidence-item--active');
            }
          }, { variant: 'ghost' }),
        ),
      ),
      el('div', { class: 'card-body' },
        reason
          ? el('div', { class: 'notice notice--info evidence-unavailable', role: 'note' },
            el('p', null, reason),
          )
          : null,
        el('dl', { class: 'kv-grid evidence-meta' },
          el('dt', null, 'Trabajo relacionado'),
          el('dd', null, item.job ? `${item.job.typeLabel} · ${item.job.name}` : 'Sin trabajo asociado'),
          el('dt', null, 'Tipo de archivo'),
          el('dd', null, item.type),
          el('dt', null, 'Tamaño'),
          el('dd', null, item.sizeBytes !== undefined ? formatBytes(item.sizeBytes) : 'Se conoce al abrir el archivo'),
          el('dt', null, 'Estado'),
          el('dd', null, reason
            ? (item.exists ? 'Sin vista previa ni descarga desde esta pantalla' : 'Archivo no disponible')
            : 'Archivo disponible en el servidor'),
        ),
        el('div', { class: 'button-row evidence-actions' },
          previewBtn,
          downloadBtn,
          item.job && ctx.session.can('mission:read')
            ? button('Abrir trabajo', () => {
              ctx.session.setFocusJob(item.job!.kind, item.job!.id);
              ctx.navigate('my-jobs');
            }, { variant: 'ghost' })
            : null,
        ),
        previewHost,
        el('details', { class: 'advanced-config evidence-technical' },
          el('summary', null, 'Detalle técnico'),
          el('dl', { class: 'kv-grid' },
            el('dt', null, 'Origen'), el('dd', null, item.source),
            el('dt', null, 'Tipo informado'), el('dd', null, item.type),
            el('dt', null, 'Ruta'), el('dd', null, item.path || 'n/d'),
            el('dt', null, 'Identificador'), el('dd', null, item.id),
            ...(item.sha256 ? [el('dt', null, 'SHA-256'), el('dd', null, item.sha256)] : []),
            ...(item.job ? [el('dt', null, 'Trabajo'), el('dd', null, item.job.id)] : []),
          ),
        ),
      ),
    );
    detailHost.replaceChildren(detail);
    detailHost.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    const title = detail.querySelector<HTMLElement>('.card-title');
    title?.focus({ preventScroll: true });
  };

  const renderGroups = (): void => {
    const term = search.value.trim().toLowerCase();
    const selectedGroup = jobFilter.value;
    const visibleGroups: Array<{ group: EvidenceGroup; items: EvidenceItem[] }> = [];
    let visibleCount = 0;
    for (const group of groups) {
      if (selectedGroup && group.key !== selectedGroup) continue;
      const matches = group.items.filter((item) => {
        if (!term) return true;
        const haystack = `${item.name} ${item.type} ${item.path} ${group.title} ${group.subtitle}`.toLowerCase();
        return haystack.includes(term);
      });
      if (matches.length === 0) continue;
      visibleCount += matches.length;
      visibleGroups.push({ group, items: matches });
    }
    count.textContent = visibleCount === totalItems
      ? `${totalItems} evidencia(s) en ${groups.length} grupo(s)`
      : `Mostrando ${visibleCount} de ${totalItems} evidencia(s)`;

    if (visibleGroups.length === 0) {
      groupsHost.replaceChildren(el('div', { class: 'empty-panel' },
        emptyState('Sin coincidencias', 'Probá con otro término o quitá el filtro para ver todas las evidencias.'),
        el('div', { class: 'empty-panel-actions' },
          button('Limpiar filtros', () => {
            search.value = '';
            jobFilter.value = '';
            renderGroups();
            search.focus();
          }, { variant: 'secondary' }),
        ),
      ));
      return;
    }

    groupsHost.replaceChildren(...visibleGroups.map(({ group, items: groupItems }) => {
      const header = el('div', { class: 'evidence-group-head' },
        el('div', null,
          el('h2', { class: 'evidence-group-title' },
            group.job ? `${jobKindIcon(group.job.kind)} ` : '',
            group.title,
          ),
          el('p', { class: 'muted' }, `${group.subtitle} · ${groupItems.length} evidencia(s)`),
        ),
        group.job && ctx.session.can('mission:read')
          ? button('Abrir trabajo', () => {
            ctx.session.setFocusJob(group.job!.kind, group.job!.id);
            ctx.navigate('my-jobs');
          }, { variant: 'ghost' })
          : null,
      );
      const list = el('ul', { class: 'evidence-list' },
        ...groupItems.map((item) => {
          const unavailable = skipReason(item);
          const row = el('li', {
            class: 'evidence-item',
            'data-evidence-key': item.id,
            'data-evidence-source': item.source,
          },
          el('span', { class: 'evidence-item-icon', 'aria-hidden': 'true' }, item.source === 'trace' ? '◇' : '▣'),
          el('div', { class: 'evidence-item-main' },
            el('strong', { class: 'evidence-item-name' }, item.name),
            el('div', { class: 'evidence-item-meta' },
              el('span', null, summarize(item.type, 40)),
              item.sizeBytes !== undefined ? el('span', { 'aria-hidden': 'true' }, '·') : null,
              item.sizeBytes !== undefined ? el('span', null, formatBytes(item.sizeBytes)) : null,
              el('span', { 'aria-hidden': 'true' }, '·'),
              el('span', { class: unavailable ? 'text-warn' : 'text-ok' }, unavailable ? 'Sin vista previa ni descarga' : 'Listo para ver o descargar'),
            ),
          ),
          el('div', { class: 'evidence-item-action' },
            button('Ver detalle', () => openDetail(item), { variant: 'secondary' }),
          ));
          return row;
        }),
      );
      return el('section', {
        class: 'card evidence-group',
        'data-evidence-group': group.key,
        'aria-label': `Evidencias de ${group.title}`,
      }, header, list);
    }));
  };

  search.addEventListener('input', renderGroups);
  jobFilter.addEventListener('change', renderGroups);

  root.appendChild(el('section', { class: 'card filter-card evidence-toolbar' },
    el('div', { class: 'card-body' },
      el('div', { class: 'filter-row evidence-filters' },
        el('div', { class: 'filter-search' }, search),
        jobFilter,
        button('Actualizar', () => ctx.refresh(), { variant: 'ghost' }),
      ),
      count,
    ),
  ));
  root.appendChild(groupsHost);
  root.appendChild(detailHost);
  renderGroups();
  return root;
}
