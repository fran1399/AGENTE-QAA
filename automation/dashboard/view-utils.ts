/** M-32 - Utilidades de vistas (sin logica de negocio). */

export function records(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
    : [];
}

export function text(value: unknown, fallback = 'n/d'): string {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function bool(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

export function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function countBy(items: Array<Record<string, unknown>>, key: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of items) {
    const value = String(item[key] ?? 'UNKNOWN');
    out[value] = (out[value] ?? 0) + 1;
  }
  return out;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Traduce estados reales del backend a etiquetas comprensibles (sin inventar estados). */
const FRIENDLY_STATUS: Record<string, string> = {
  PENDING: 'Pendiente',
  QUEUED: 'Pendiente',
  READY: 'Listo',
  PLANNING: 'Planificando',
  RUNNING: 'En ejecución',
  REVIEWING: 'En revisión',
  REQUIRES_APPROVAL: 'Requiere aprobación',
  BLOCKED: 'Bloqueado',
  COMPLETED: 'Completado',
  PASS: 'Aprobado',
  FAILED: 'Fallido',
  FAIL: 'Fallido',
  ERROR: 'Error',
  CANCELLED: 'Cancelado',
  SKIPPED: 'Omitido',
  AVAILABLE: 'Disponible',
  BUSY: 'Ocupado',
  NOT_CONFIGURED: 'Sin configurar',
  CONFIGURED: 'Configurado',
  ACTIVE: 'Activo',
  INACTIVE: 'Inactivo',
};

export function friendlyStatus(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return 'Sin estado';
  return FRIENDLY_STATUS[raw.toUpperCase()] ?? raw;
}

/** Recorta texto largo sin cortar palabras a la mitad. */
export function summarize(value: unknown, max = 220): string {
  const raw = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (raw.length <= max) return raw;
  const cut = raw.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 30))}…`;
}

export function dateRangeLastDays(days: number): { since: string; until: string } {
  const until = new Date();
  const since = new Date(until.getTime() - days * 24 * 60 * 60 * 1000);
  return { since: since.toISOString(), until: until.toISOString() };
}
