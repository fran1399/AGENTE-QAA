/**
 * M-32 - Sesion del Dashboard.
 *
 * El token se mantiene solo en memoria (nunca en localStorage): recargar la
 * pagina exige reingresarlo. La URL de API y el proyecto activo no son secretos
 * y pueden persistirse. La autorizacion real la aplica siempre M-31.
 */
import type { ApiPrincipal, ProjectResource } from '../api/api-contracts.js';
import { QaApiClient } from './api-client.js';

const API_BASE_KEY = 'agente-qaa.dashboard.apiBase';
const ACTIVE_PROJECT_KEY = 'agente-qaa.dashboard.activeProject';

function storageGet(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}

function storageSet(key: string, value: string): void {
  try { window.localStorage.setItem(key, value); } catch { /* modo privado */ }
}

export class DashboardSession {
  apiBaseUrl: string;
  principal: ApiPrincipal | null = null;
  projects: ProjectResource[] = [];
  activeProjectId: string | null = null;
  private token: string | null = null;
  private clientInstance: QaApiClient | null = null;

  constructor(defaultApiBase: string) {
    this.apiBaseUrl = storageGet(API_BASE_KEY) ?? defaultApiBase;
    this.activeProjectId = storageGet(ACTIVE_PROJECT_KEY);
  }

  get authenticated(): boolean {
    return this.token !== null && this.principal !== null;
  }

  get client(): QaApiClient {
    if (!this.clientInstance) throw new Error('Sesion no autenticada');
    return this.clientInstance;
  }

  async login(apiBaseUrl: string, token: string): Promise<void> {
    const normalized = apiBaseUrl.replace(/\/+$/, '');
    const candidate = new QaApiClient(normalized, token);
    const principal = await candidate.me();
    const projects = await candidate.projects();
    this.apiBaseUrl = normalized;
    this.token = token;
    this.principal = principal;
    this.projects = projects;
    this.clientInstance = candidate;
    if (!this.activeProjectId || !projects.some((p) => p.project_id === this.activeProjectId)) {
      this.activeProjectId = projects[0]?.project_id ?? null;
    }
    storageSet(API_BASE_KEY, normalized);
    if (this.activeProjectId) storageSet(ACTIVE_PROJECT_KEY, this.activeProjectId);
  }

  logout(): void {
    this.token = null;
    this.principal = null;
    this.projects = [];
    this.clientInstance = null;
  }

  async refreshProjects(): Promise<void> {
    if (!this.clientInstance) return;
    this.projects = await this.clientInstance.projects();
    if (!this.activeProjectId || !this.projects.some((p) => p.project_id === this.activeProjectId)) {
      this.activeProjectId = this.projects[0]?.project_id ?? null;
    }
  }

  setActiveProject(projectId: string): void {
    if (!this.projects.some((p) => p.project_id === projectId)) return;
    this.activeProjectId = projectId;
    storageSet(ACTIVE_PROJECT_KEY, projectId);
  }

  activeProject(): ProjectResource | undefined {
    return this.projects.find((p) => p.project_id === this.activeProjectId);
  }

  can(permission: string): boolean {
    return this.principal?.permissions.includes(permission as never) ?? false;
  }

  canAccessProject(projectId: string): boolean {
    if (!this.principal) return false;
    if (this.principal.projects === '*') return true;
    return this.principal.projects.includes(projectId);
  }
}
