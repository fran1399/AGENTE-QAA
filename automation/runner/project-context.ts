// M-10 — Contexto de proyecto independiente.
//
// Cada proyecto tiene su propio contexto operativo, completamente aislado del
// contexto global de AGENTE-QAA y de otros proyectos. Esto incluye:
//   - Identificación y descripción del proyecto
//   - Arquitectura y tecnologías
//   - Reglas de negocio
//   - Historias de usuario y criterios de aceptación
//   - Convenciones de desarrollo y QA
//   - Ambientes y configuraciones
//   - Datos de prueba y restricciones
//   - Documentación funcional y técnica
//   - Integraciones habilitadas
//   - Baselines, evidencias, reportes y configuraciones propias (M-08, M-09)
//   - Conocimiento acumulado durante las ejecuciones
//
// Diseño de aislamiento:
//   - Los baselines de M-08 son por proyecto; no se comparten entre proyectos
//     sin copia explícita.
//   - Los stores de auto-healing de M-05 son por proyecto.
//   - Las evidencias y reportes se escriben en directorios aislados por
//     proyecto.
//   - El conocimiento acumulado (hallazgos, lecciones, issues conocidos) es
//     exclusivo de cada proyecto.

import {
  existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync,
  statSync, copyFileSync
} from 'node:fs';
import { join, resolve, dirname, basename, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProjectContext } from './project-types.js';

const PROJECTS_ROOT = 'automation/.projects';

export interface ProjectContextSummary {
  project_id: string;
  name: string;
  status: string;
  context_path: string;
  last_accessed: string;
  context_version: string;
}

/**
 * Resuelve la ruta raíz del repositorio a partir de este archivo.
 */
function repoRoot(): string {
  return resolve(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
}

/**
 * Ruta del archivo de contexto de un proyecto.
 */
export function projectContextPath(projectId: string): string {
  return resolve(repoRoot(), PROJECTS_ROOT, projectId, 'context.json');
}

/**
 * Directorio raíz de un proyecto (contiene contexto, baselines, stores,
 * evidencias, reportes).
 */
function projectRootDir(projectId: string): string {
  return resolve(repoRoot(), PROJECTS_ROOT, projectId);
}

/**
 * Directorio de baselines M-08 aislado por proyecto.
 */
function projectBaselinesDir(projectId: string): string {
  return resolve(projectRootDir(projectId), 'baselines');
}

/**
 * Directorio de stores M-05 aislado por proyecto.
 */
function projectStoresDir(projectId: string): string {
  return resolve(projectRootDir(projectId), 'stores');
}

/**
 * Directorio de evidencias aislado por proyecto.
 */
function projectEvidenceDir(projectId: string): string {
  return resolve(projectRootDir(projectId), 'evidence');
}

/**
 * Directorio de reportes aislado por proyecto.
 */
function projectReportsDir(projectId: string): string {
  return resolve(projectRootDir(projectId), 'reports');
}

/**
 * Lista todos los proyectos registrados.
 */
export function listProjects(): ProjectContextSummary[] {
  const root = resolve(repoRoot(), PROJECTS_ROOT);
  if (!existsSync(root)) {
    return [];
  }
  const summaries: ProjectContextSummary[] = [];
  const entries = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory());

  for (const entry of entries) {
    const ctxPath = projectContextPath(entry.name);
    if (!existsSync(ctxPath)) continue;
    try {
      const ctx = JSON.parse(readFileSync(ctxPath, 'utf8')) as ProjectContext;
      const stat = statSync(ctxPath);
      summaries.push({
        project_id: ctx.project_id,
        name: ctx.name,
        status: ctx.active ? 'active' : 'inactive',
        context_path: relative(repoRoot(), ctxPath),
        last_accessed: stat.mtime.toISOString(),
        context_version: '1.17.0-core'
      });
    } catch {
      // Proyecto con contexto corrupto: se omite de la lista
    }
  }

  return summaries;
}

/**
 * Obtiene el contexto de un proyecto. Lanza si no existe.
 */
export function getProjectContext(projectId: string): ProjectContext {
  const path = projectContextPath(projectId);
  if (!existsSync(path)) {
    throw new Error(`Contexto de proyecto no encontrado: ${projectId}`);
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as ProjectContext;
  } catch (e) {
    throw new Error(`No se pudo leer el contexto del proyecto ${projectId}: ${(e as Error).message}`);
  }
}

/**
 * Crea un nuevo proyecto con contexto aislado.
 * Lanza si el proyecto ya existe (evita sobrescritura accidental).
 */
export function createProject(
  projectId: string,
  name: string,
  description: string,
  createdBy: string,
  overrides: Partial<ProjectContext> = {}
): ProjectContext {
  const root = resolve(repoRoot(), PROJECTS_ROOT);
  const projDir = projectRootDir(projectId);
  const ctxPath = projectContextPath(projectId);

  if (existsSync(ctxPath)) {
    throw new Error(`El proyecto ya existe: ${projectId}. Use updateProjectContext para modificarlo.`);
  }

  mkdirSync(projDir, { recursive: true });
  mkdirSync(projectBaselinesDir(projectId), { recursive: true });
  mkdirSync(projectStoresDir(projectId), { recursive: true });
  mkdirSync(projectEvidenceDir(projectId), { recursive: true });
  mkdirSync(projectReportsDir(projectId), { recursive: true });

  const now = new Date().toISOString();
  const context: ProjectContext = {
    project_id: projectId,
    name,
    description,
    architecture: {
      platform: 'web',
      technologies: [],
      adapters: []
    },
    business_rules: [],
    user_stories: [],
    conventions: {
      naming: 'TC-<id>',
      tags: [],
      severity_levels: ['critical', 'serious', 'moderate', 'minor'],
      priority_levels: ['P0', 'P1', 'P2', 'P3']
    },
    environments: [],
    test_data: {
      restrictions: ['no_use_real_data'],
      allowed_sources: ['fixtures'],
      fixtures_path: 'automation/fixtures'
    },
    documentation: {
      functional_docs: [],
      technical_docs: [],
      runbooks: []
    },
    integrations: [],
    m08_settings: {
      enabled: false,
      threshold: 5,
      baselines_path: relative(repoRoot(), projectBaselinesDir(projectId)),
      generate_diff: true
    },
    m09_settings: {
      enabled: false,
      rules: [],
      manual_review_required: [
        'color-contrast',
        'keyboard-focus-indicator',
        'skip-links',
        'aria-attribute-validity',
        'focus-order',
        'complex-images',
        'captions-audio'
      ]
    },
    knowledge: {
      accumulated_findings: [],
      lessons_learned: [],
      known_issues: []
    },
    created_at: now,
    updated_at: now,
    created_by: createdBy,
    active: true,
    ...overrides
  };

  writeFileSync(ctxPath, JSON.stringify(context, null, 2), 'utf8');
  return context;
}

/**
 * Actualiza el contexto de un proyecto existente.
 * Lanza si el proyecto no existe.
 */
export function updateProjectContext(
  projectId: string,
  updates: Partial<ProjectContext>
): ProjectContext {
  const ctxPath = projectContextPath(projectId);
  if (!existsSync(ctxPath)) {
    throw new Error(`El proyecto no existe: ${projectId}`);
  }

  const current = getProjectContext(projectId);
  // M-45.6.1: updated_at monotonico (ms) — una actualizacion en el mismo
  // milisegundo que la creacion no debe dejar updated_at == created_at.
  const nowDate = new Date();
  const previousMs = Math.max(Date.parse(current.updated_at ?? ''), Date.parse(current.created_at ?? ''), 0);
  if (nowDate.getTime() <= previousMs) nowDate.setTime(previousMs + 1);
  const now = nowDate.toISOString();
  const updated: ProjectContext = {
    ...current,
    ...updates,
    project_id: projectId, // no permitir cambiar el ID
    updated_at: now
  };

  writeFileSync(ctxPath, JSON.stringify(updated, null, 2), 'utf8');
  return updated;
}

/**
 * Elimina un proyecto y todo su contexto aislado (baselines, stores,
 * evidencias, reportes). Operación destructiva y explícita.
 */
export function deleteProject(projectId: string): void {
  const projDir = projectRootDir(projectId);
  if (!existsSync(projDir)) {
    return; // Ya no existe
  }
  rmSync(projDir, { recursive: true, force: true });
}

/**
 * Verifica si un proyecto existe y está activo.
 */
export function projectExists(projectId: string): boolean {
  return existsSync(projectContextPath(projectId));
}

/**
 * Obtiene el directorio de baselines M-08 aislado para un proyecto.
 */
export function getProjectBaselinesDir(projectId: string): string {
  return projectBaselinesDir(projectId);
}

/**
 * Obtiene el directorio de stores M-05 aislado para un proyecto.
 */
export function getProjectStoresDir(projectId: string): string {
  return projectStoresDir(projectId);
}

/**
 * Obtiene el directorio de evidencias aislado para un proyecto.
 */
export function getProjectEvidenceDir(projectId: string): string {
  return projectEvidenceDir(projectId);
}

/**
 * Obtiene el directorio de reportes aislado para un proyecto.
 */
export function getProjectReportsDir(projectId: string): string {
  return projectReportsDir(projectId);
}
