/** M-32 - Componentes visuales reutilizables (DOM nativo, sin framework). */

export type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, unknown>;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class' || key === 'className') node.className = String(value);
    else if (key === 'text') node.textContent = String(value);
    else if (key === 'dataset' && typeof value === 'object') Object.assign(node.dataset, value as Record<string, string>);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
  append(node, ...children);
  return node;
}

export function append(parent: Node, ...children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) { append(parent, ...child); continue; }
    parent.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function clear(node: Element): void {
  node.replaceChildren();
}

export function pageHeader(title: string, description?: string, actions?: Child): HTMLElement {
  return el('header', { class: 'page-header' },
    el('div', null,
      el('h1', { class: 'page-title' }, title),
      description ? el('p', { class: 'page-description' }, description) : null,
    ),
    actions ? el('div', { class: 'page-actions' }, actions) : null,
  );
}

export function card(
  title: string,
  body: Child,
  options: { subtitle?: string; actions?: Child; className?: string; id?: string } = {},
): HTMLElement {
  return el('section', { class: `card ${options.className ?? ''}`.trim(), ...(options.id ? { id: options.id } : {}) },
    el('div', { class: 'card-header' },
      el('div', null,
        el('h2', { class: 'card-title' }, title),
        options.subtitle ? el('p', { class: 'card-subtitle' }, options.subtitle) : null,
      ),
      options.actions ? el('div', { class: 'card-actions' }, options.actions) : null,
    ),
    el('div', { class: 'card-body' }, body),
  );
}

export function statCard(label: string, value: Child, hint?: Child, tone = 'neutral'): HTMLElement {
  return el('article', { class: `stat stat--${tone}` },
    el('span', { class: 'stat-label' }, label),
    el('strong', { class: 'stat-value' }, value),
    hint ? el('span', { class: 'stat-hint' }, hint) : null,
  );
}

const PASS_TONES = /PASS|COMPLETED|READY|APPROVED|VERIFIED|HEALTHY|SUCCESS|ACTIVE|OPERATIONAL|CONNECTED/i;
const FAIL_TONES = /FAIL|ERROR|REJECTED|UNAVAILABLE|CRITICAL/i;
const WARN_TONES = /BLOCKED|PENDING|REQUIRES_APPROVAL|DEGRADED|CONFIGURED|INCONCLUSIVE|PARTIAL|INTERRUPTED|CANCELLED|AUTHENTICATED/i;

export function statusTone(status: string): string {
  if (PASS_TONES.test(status)) return 'pass';
  if (FAIL_TONES.test(status)) return 'fail';
  if (WARN_TONES.test(status)) return 'warn';
  return 'neutral';
}

export function badge(status: string, label?: string): HTMLElement {
  return el('span', { class: `badge badge--${statusTone(status)}` }, label ?? (status || 'UNKNOWN'));
}

export function button(
  label: string,
  onClick: (event: MouseEvent) => void,
  options: { variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; disabled?: boolean; type?: 'button' | 'submit'; title?: string; id?: string } = {},
): HTMLButtonElement {
  return el('button', {
    class: `btn btn--${options.variant ?? 'secondary'}`,
    type: options.type ?? 'button',
    ...(options.disabled ? { disabled: true } : {}),
    ...(options.title ? { title: options.title } : {}),
    ...(options.id ? { id: options.id } : {}),
    onclick: onClick,
  }, label);
}

let fieldSeq = 0;

/** M-56: ejecuta una accion mostrando estado ocupado/loading en el boton. */
export async function busy(
  control: HTMLButtonElement,
  task: () => Promise<void>,
  busyLabel = 'Procesando...',
): Promise<void> {
  if (control.disabled) return;
  const original = control.textContent ?? '';
  control.disabled = true;
  control.classList.add('btn--loading');
  control.setAttribute('aria-busy', 'true');
  control.textContent = busyLabel;
  try {
    await task();
  } finally {
    control.disabled = false;
    control.classList.remove('btn--loading');
    control.removeAttribute('aria-busy');
    control.textContent = original;
  }
}

export function formField(label: string, control: HTMLElement, help?: string): HTMLElement {
  const id = control.id || `field-${++fieldSeq}`;
  control.id = id;
  return el('div', { class: 'field' },
    el('label', { for: id, class: 'field-label' }, label),
    control,
    help ? el('p', { class: 'field-help' }, help) : null,
  );
}

export function input(attrs: Attrs & { id?: string } = {}): HTMLInputElement {
  return el('input', { class: 'input', ...attrs });
}

export function select(options: Array<{ value: string; label: string }>, attrs: Attrs & { id?: string } = {}): HTMLSelectElement {
  const { value, ...rest } = attrs;
  const node = el('select', { class: 'input', ...rest });
  for (const option of options) node.appendChild(el('option', { value: option.value }, option.label));
  if (value !== undefined && value !== null) node.value = String(value);
  return node;
}

export function textarea(attrs: Attrs & { id?: string } = {}): HTMLTextAreaElement {
  const { value, ...rest } = attrs;
  const node = el('textarea', { class: 'input input--textarea', rows: 3, ...rest });
  if (value !== undefined && value !== null) node.value = String(value);
  return node;
}

export function checkbox(attrs: Attrs & { label: string; id?: string }): { element: HTMLElement; input: HTMLInputElement; checked: boolean } {
  const { label, ...rest } = attrs;
  const control = el('input', { type: 'checkbox', ...rest }) as HTMLInputElement;
  const id = control.id || `check-${++fieldSeq}`;
  control.id = id;
  const element = el('label', { class: 'check-row', for: id }, control, label);
  return {
    element,
    input: control,
    get checked() { return control.checked; },
  };
}

export function loadingState(message = 'Cargando datos de M-31...'): HTMLElement {
  return el('div', { class: 'state state--loading', role: 'status', 'aria-live': 'polite' },
    el('span', { class: 'spinner', 'aria-hidden': 'true' }),
    el('p', null, message),
  );
}

export function emptyState(title: string, message = 'No hay datos para mostrar.'): HTMLElement {
  return el('div', { class: 'state state--empty' },
    el('h3', null, title),
    el('p', null, message),
  );
}

export function errorState(error: unknown, onRetry?: () => void): HTMLElement {
  const message = error instanceof Error ? error.message : String(error);
  const details = error && typeof error === 'object'
    ? JSON.stringify({
      status: (error as { status?: unknown }).status,
      code: (error as { code?: unknown }).code,
      request_id: (error as { requestId?: unknown }).requestId,
      details: (error as { details?: unknown }).details,
    }, null, 2)
    : undefined;
  const unavailable = Boolean(error && typeof error === 'object' && (error as { code?: unknown }).code === 'DEPENDENCY_NOT_CONFIGURED');
  return el('div', { class: 'state state--error', role: 'alert' },
    el('h3', null, 'No se pudo completar la consulta'),
    el('p', null, friendlyErrorMessage(error)),
    el('details', { class: 'advanced-config' },
      el('summary', null, 'Detalles técnicos'),
      el('pre', { class: 'code-block' }, message),
      details ? el('pre', { class: 'code-block' }, details) : null,
    ),
    !unavailable && onRetry ? button('Reintentar', onRetry, { variant: 'secondary' }) : null,
  );
}

/** Traduce errores tecnicos a un mensaje comprensible sin ocultar el detalle original. */
export function friendlyErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const status = error && typeof error === 'object' && typeof (error as { status?: unknown }).status === 'number'
    ? (error as { status: number }).status
    : 0;
  const code = error && typeof error === 'object' ? String((error as { code?: unknown }).code ?? '') : '';
  if (code === 'NETWORK_ERROR') {
    return 'No se pudo conectar con el servidor de QANTERA. Verificá que el servicio esté disponible y volvé a intentar.';
  }
  if (code === 'DEPENDENCY_NOT_CONFIGURED') {
    return 'Esta función no está disponible en este servidor porque falta configurar un servicio.';
  }
  if (/api key/i.test(message)) return message;
  if (status === 401) return 'Tu sesión no es válida o expiró. Volvé a iniciar sesión.';
  if (status === 403) return 'No tenés permiso para realizar esta operación.';
  if (status === 404) return 'El recurso solicitado no existe o ya no está disponible.';
  if (status === 409) return 'El proyecto rechazó la operación por una regla de configuración. Revisá los datos o consultá el detalle técnico.';
  if (status >= 500) return 'El servidor tuvo un problema. Intentá nuevamente en unos instantes.';
  if (status >= 400) return 'El servidor rechazó la solicitud. Revisá los datos e intentá nuevamente.';
  return friendlyError(message);
}

function friendlyError(message: string): string {
  if (/NETWORK_ERROR|Failed to fetch|fetch failed|ECONNREFUSED|ENOTFOUND/i.test(message)) {
    return 'No se pudo conectar con el servidor de QANTERA. Verificá que el servicio esté disponible y volvé a intentar.';
  }
  if (/\b401\b/.test(message)) return 'Tu sesión no es válida o expiró. Volvé a iniciar sesión.';
  if (/\b403\b/.test(message)) return 'No tenés permiso para realizar esta operación.';
  if (/\b404\b/.test(message)) return 'El recurso solicitado no existe o ya no está disponible.';
  if (/\b5\d\d\b/.test(message)) return 'El servidor tuvo un problema. Intentá nuevamente en unos instantes.';
  return message;
}

export function toast(message: string, tone: 'info' | 'success' | 'error' = 'info'): void {
  const region = document.getElementById('toast-region');
  if (!region) return;
  const node = el('div', { class: `toast toast--${tone}`, role: tone === 'error' ? 'alert' : 'status' }, message);
  region.appendChild(node);
  window.setTimeout(() => node.remove(), 6000);
}

export function confirmAction(message: string): boolean {
  return window.confirm(message);
}

export function formatDate(value: unknown): string {
  if (typeof value !== 'string' || !value) return 'n/d';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString('es-AR') : value;
}

export function formatDuration(ms: unknown): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return 'n/d';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

export function shortId(value: unknown, length = 22): string {
  const text = typeof value === 'string' ? value : String(value ?? '');
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

export function jsonDetails(value: unknown, summary = 'Ver JSON'): HTMLElement {
  return el('details', { class: 'json-details' },
    el('summary', null, summary),
    el('pre', { class: 'code-block' }, JSON.stringify(value, null, 2)),
  );
}

export function kvGrid(record: Record<string, unknown>): HTMLElement {
  const grid = el('dl', { class: 'kv-grid' });
  for (const [key, value] of Object.entries(record)) {
    grid.appendChild(el('dt', null, key));
    grid.appendChild(el('dd', null,
      value === null || value === undefined
        ? 'n/d'
        : typeof value === 'object'
          ? jsonDetails(value)
          : String(value),
    ));
  }
  return grid;
}

export function pager(input: {
  limit: number;
  offset: number;
  total: number;
  has_more?: boolean;
  onChange: (offset: number) => void;
}): HTMLElement {
  const hasMore = input.has_more ?? input.offset + input.limit < input.total;
  return el('nav', { class: 'pager', 'aria-label': 'Paginacion' },
    el('span', { class: 'pager-info' }, `${input.offset + 1}-${Math.min(input.offset + input.limit, input.total)} de ${input.total}`),
    button('Anterior', () => input.onChange(Math.max(0, input.offset - input.limit)), {
      disabled: input.offset === 0,
      variant: 'ghost',
    }),
    button('Siguiente', () => input.onChange(input.offset + input.limit), {
      disabled: !hasMore,
      variant: 'ghost',
    }),
  );
}

export interface Column<T> {
  key: string;
  label: string;
  render: (row: T) => Child;
  sortValue?: (row: T) => string | number;
  className?: string;
}

export interface DataTableOptions<T> {
  caption: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyMessage?: string;
  pageInfo?: string;
  rowKey?: (row: T) => string;
  onRowClick?: (row: T) => void;
}

/** Tabla accesible con busqueda, ordenamiento y estado vacio. */
export class DataTable<T> {
  readonly element: HTMLElement;
  private rows: T[];
  private search = '';
  private sortKey: string | undefined;
  private sortDirection: 1 | -1 = 1;
  private tableContainer: HTMLElement;
  private pageInfoNode?: HTMLElement;

  constructor(
    private readonly columns: Column<T>[],
    rows: T[],
    private readonly options: DataTableOptions<T>,
  ) {
    this.rows = rows;
    this.tableContainer = el('div', { class: 'table-wrap' });
    this.element = el('div', { class: 'data-table' });
    if (options.searchable !== false) {
      this.element.appendChild(el('div', { class: 'table-toolbar' },
        formField('Buscar', input({
          type: 'search',
          placeholder: options.searchPlaceholder ?? 'Filtrar filas...',
          'aria-label': `Buscar en ${options.caption}`,
          oninput: (event: Event) => {
            this.search = (event.target as HTMLInputElement).value.toLowerCase();
            this.renderTable();
          },
        })),
      ));
    }
    if (options.pageInfo) {
      this.pageInfoNode = el('p', { class: 'table-page-info' }, options.pageInfo);
      this.element.appendChild(this.pageInfoNode);
    }
    this.element.appendChild(this.tableContainer);
    this.renderTable();
  }

  setRows(rows: T[]): void {
    this.rows = rows;
    this.renderTable();
  }

  setPageInfo(info: string): void {
    if (this.pageInfoNode) this.pageInfoNode.textContent = info;
  }

  private filtered(): T[] {
    let rows = this.rows;
    if (this.search) {
      rows = rows.filter((row) => JSON.stringify(row).toLowerCase().includes(this.search));
    }
    if (this.sortKey) {
      const column = this.columns.find((c) => c.key === this.sortKey);
      if (column) {
        rows = rows.slice().sort((a, b) => {
          const av = column.sortValue ? column.sortValue(a) : String((a as Record<string, unknown>)[column.key] ?? '');
          const bv = column.sortValue ? column.sortValue(b) : String((b as Record<string, unknown>)[column.key] ?? '');
          if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * this.sortDirection;
          return String(av).localeCompare(String(bv)) * this.sortDirection;
        });
      }
    }
    return rows;
  }

  private renderTable(): void {
    const rows = this.filtered();
    const table = el('table', { class: 'table' });
    table.appendChild(el('caption', { class: 'sr-only' }, this.options.caption));
    const thead = el('thead');
    const headRow = el('tr');
    for (const column of this.columns) {
      const active = this.sortKey === column.key;
      const th = el('th', {
        scope: 'col',
        ...(active ? { 'aria-sort': this.sortDirection === 1 ? 'ascending' : 'descending' } : {}),
        class: column.className,
      });
      const sortButton = el('button', {
        class: 'sort-button',
        type: 'button',
        'aria-label': `Ordenar por ${column.label}`,
        onclick: () => {
          if (this.sortKey === column.key) this.sortDirection = this.sortDirection === 1 ? -1 : 1;
          else { this.sortKey = column.key; this.sortDirection = 1; }
          this.renderTable();
        },
      }, column.label, active ? (this.sortDirection === 1 ? ' ▲' : ' ▼') : '');
      th.appendChild(sortButton);
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);
    const tbody = el('tbody');
    if (rows.length === 0) {
      tbody.appendChild(el('tr', null,
        el('td', { colspan: this.columns.length, class: 'table-empty' },
          this.rows.length === 0 ? (this.options.emptyMessage ?? 'Sin datos') : 'Sin coincidencias para la busqueda',
        ),
      ));
    } else {
      for (const row of rows) {
        const tr = el('tr', {
          ...(this.options.rowKey ? { 'data-row-key': this.options.rowKey(row) } : {}),
          ...(this.options.onRowClick ? { tabindex: 0, class: 'table-row--clickable' } : {}),
        });
        if (this.options.onRowClick) {
          const activate = () => this.options.onRowClick!(row);
          tr.addEventListener('click', activate);
          tr.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); }
          });
        }
        for (const column of this.columns) {
          tr.appendChild(el('td', { class: column.className }, column.render(row)));
        }
        tbody.appendChild(tr);
      }
    }
    table.appendChild(tbody);
    this.tableContainer.replaceChildren(table);
  }
}
