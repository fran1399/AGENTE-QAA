/** M-32 - Contexto compartido por las vistas del Dashboard. */
import type { ProjectResource } from '../api/api-contracts.js';
import type { QaApiClient } from './api-client.js';
import type { DashboardMode } from './routes.js';
import type { DashboardSession } from './session.js';

export interface ViewContext {
  session: DashboardSession;
  client: QaApiClient;
  toast: (message: string, tone?: 'info' | 'success' | 'error') => void;
  refresh: () => void;
  navigate: (routeId: string) => void;
  /** M-56: cambia el modo de presentacion (simple/avanzado) sin tocar permisos. */
  setMode: (mode: DashboardMode) => void;
  /** Limpieza (SSE, timers) al desmontar la vista. */
  registerCleanup: (fn: () => void) => void;
}

export function activeProjectId(ctx: ViewContext): string | null {
  return ctx.session.activeProjectId;
}

export function projectLabel(ctx: ViewContext): string {
  const project = ctx.session.activeProject();
  return project ? `${project.name} (${project.project_id})` : 'Sin proyecto activo';
}

export function projectOrNull(ctx: ViewContext): { id: string; project: ProjectResource } | null {
  const project = ctx.session.activeProject();
  return project ? { id: project.project_id, project } : null;
}
