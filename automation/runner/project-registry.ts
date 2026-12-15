// M-10 — Registro de proyectos.
//
// Permite listar, crear, obtener, actualizar y eliminar proyectos de forma
// aislada. Mantiene el índice central de proyectos activos y el proyecto
// actualmente seleccionado para operaciones del runner.

import {
  existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, statSync
} from 'node:fs';
import { join, resolve, dirname, relative, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProjectContextSummary } from './project-types.js';

const REGISTRY_PATH = 'automation/.projects/registry.json';

export interface ProjectRegistry {
  registry_id: string;
  projects: Array<{
    project_id: string;
    name: string;
    context_path: string;
    status: 'active' | 'archived' | 'suspended';
    last_accessed: string;
    context_version: string;
  }>;
  active_project_id: string | null;
  created_at: string;
  updated_at: string;
}

function repoRoot(): string {
  return resolve(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
}

function registryPath(): string {
  return resolve(repoRoot(), REGISTRY_PATH);
}

/**
 * Carga el registro de proyectos. Si no existe, crea uno vacío.
 */
export function loadRegistry(): ProjectRegistry {
  const path = registryPath();
  if (!existsSync(path)) {
    return createEmptyRegistry();
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as ProjectRegistry;
  } catch {
    return createEmptyRegistry();
  }
}

function createEmptyRegistry(): ProjectRegistry {
  const now = new Date().toISOString();
  return {
    registry_id: 'REG-default',
    projects: [],
    active_project_id: null,
    created_at: now,
    updated_at: now
  };
}

export function saveRegistry(registry: ProjectRegistry): void {
  const path = registryPath();
  mkdirSync(dirname(path), { recursive: true });
  registry.updated_at = new Date().toISOString();
  writeFileSync(path, JSON.stringify(registry, null, 2), 'utf8');
}

/**
 * Registra un proyecto en el registro. Lanza si ya existe.
 */
export function registerProject(
  projectId: string,
  name: string,
  contextPath: string
): void {
  const registry = loadRegistry();
  if (registry.projects.some((p) => p.project_id === projectId)) {
    throw new Error(`El proyecto ya está registrado: ${projectId}`);
  }

  const now = new Date().toISOString();
  registry.projects.push({
    project_id: projectId,
    name,
    context_path: contextPath,
    status: 'active',
    last_accessed: now,
    context_version: '1.17.0-core'
  });

  // Si es el primer proyecto, se marca como activo automáticamente
  if (registry.active_project_id === null) {
    registry.active_project_id = projectId;
  }

  saveRegistry(registry);
}

/**
 * Desregistra un proyecto del registro.
 */
export function unregisterProject(projectId: string): void {
  const registry = loadRegistry();
  registry.projects = registry.projects.filter((p) => p.project_id !== projectId);
  if (registry.active_project_id === projectId) {
    registry.active_project_id = registry.projects.length > 0
      ? registry.projects[0].project_id
      : null;
  }
  saveRegistry(registry);
}

/**
 * Obtiene el registro completo.
 */
export function getRegistry(): ProjectRegistry {
  return loadRegistry();
}

/**
 * Obtiene el proyecto activo actualmente. Lanza si no hay ninguno.
 */
export function getActiveProjectId(): string | null {
  return loadRegistry().active_project_id;
}

/**
 * Establece el proyecto activo para operaciones del runner.
 * Lanza si el proyecto no existe.
 */
export function setActiveProject(projectId: string): void {
  const registry = loadRegistry();
  const exists = registry.projects.some((p) => p.project_id === projectId);
  if (!exists) {
    throw new Error(`El proyecto no está registrado: ${projectId}`);
  }
  registry.active_project_id = projectId;
  // Actualizar last_accessed
  const proj = registry.projects.find((p) => p.project_id === projectId);
  if (proj) {
    proj.last_accessed = new Date().toISOString();
  }
  saveRegistry(registry);
}

/**
 * Lista todos los proyectos con resumen.
 */
export function listRegisteredProjects(): ProjectContextSummary[] {
  const registry = loadRegistry();
  return registry.projects.map((p) => ({
    project_id: p.project_id,
    name: p.name,
    status: p.status,
    context_path: p.context_path,
    last_accessed: p.last_accessed,
    context_version: p.context_version
  }));
}

/**
 * Verifica si el registro tiene algún proyecto activo.
 */
export function hasActiveProject(): boolean {
  const registry = loadRegistry();
  return registry.active_project_id !== null;
}
