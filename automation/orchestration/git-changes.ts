/**
 * M-22 — Interfaz de lectura de cambios Git (read-only).
 *
 * Alimenta la selección inteligente con archivos modificados reales obtenidos
 * de `git diff --name-status`. Mantiene compatibilidad con entrada manual
 * `ChangedFile[]`: si se proveen cambios manuales, se usan tal cual.
 *
 * Si no hay información suficiente sobre el impacto, el consumidor (M-22)
 * conserva el comportamiento de regresión completa.
 */
import { spawnSync } from 'node:child_process';
import type { ChangedFile, ChangeType } from '../selection/selection-base.js';

export interface GitChangesOptions {
  /** Directorio del repositorio. Default: process.cwd() */
  cwd?: string;
  /** Base de comparación (ej. 'origin/main', 'HEAD~1'). Default: 'HEAD' contra working tree staged+unstaged. */
  base?: string;
  /** Head de comparación. Default: undefined (working tree). */
  head?: string;
  /** Incluir cambios staged. Default: true cuando no hay base/head explícitos. */
  staged?: boolean;
}

export interface GitChangesResult {
  changed_files: ChangedFile[];
  source: 'git' | 'manual' | 'unavailable';
  command?: string;
  warnings: string[];
}

const STATUS_MAP: Record<string, ChangeType> = {
  A: 'added',
  M: 'modified',
  D: 'deleted',
  R: 'renamed',
  C: 'modified', // copy treated as modified/addition in impact terms
  T: 'modified', // type change
  U: 'modified', // unmerged
};

function parseNameStatus(output: string): ChangedFile[] {
  const files: ChangedFile[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line) continue;
    // Format: <status>\t<path> or R100\t<old>\t<new>
    const parts = line.split('\t');
    if (parts.length < 2) continue;
    const statusToken = parts[0].trim();
    const statusChar = statusToken[0]?.toUpperCase() ?? 'M';
    const change_type = STATUS_MAP[statusChar] ?? 'modified';
    const path = statusChar === 'R' || statusChar === 'C' ? parts[2] ?? parts[1] : parts[1];
    if (!path) continue;
    files.push({ path: path.replace(/\\/g, '/'), change_type });
  }
  // Deduplicate by path+change_type
  const seen = new Set<string>();
  return files.filter((f) => {
    const k = `${f.change_type}:${f.path}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function runGit(args: string[], cwd: string): { ok: boolean; stdout: string; stderr: string } {
  const res = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 1024 * 1024,
  });
  if (res.error) {
    return { ok: false, stdout: '', stderr: String(res.error.message ?? res.error) };
  }
  return {
    ok: res.status === 0,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

/**
 * Lee cambios desde git diff --name-status.
 * Read-only: no modifica el repositorio.
 */
export function readGitChanges(options: GitChangesOptions = {}): GitChangesResult {
  const cwd = options.cwd ?? process.cwd();
  const warnings: string[] = [];

  const argsBase = ['diff', '--name-status'];
  let args: string[];
  let command: string;

  if (options.base && options.head) {
    args = [...argsBase, options.base, options.head];
  } else if (options.base) {
    args = [...argsBase, options.base];
  } else {
    // Working tree vs HEAD (unstaged + staged) to capture current work.
    args = [...argsBase, 'HEAD'];
  }
  command = `git ${args.join(' ')}`;

  const res = runGit(args, cwd);
  if (!res.ok) {
    return {
      changed_files: [],
      source: 'unavailable',
      command,
      warnings: [
        `No se pudieron leer cambios git: ${res.stderr.trim() || 'error desconocido'}`,
        'La selección debe tratarse como UNKNOWN/regresión completa cuando falte información de impacto.',
      ],
    };
  }

  let files = parseNameStatus(res.stdout);

  // Also include untracked files? No: untracked are not "changed" in diff; safer to ignore
  // to avoid false positives. Callers can pass them manually.
  if (files.length === 0 && !options.base) {
    // Try staged-only if HEAD diff empty (e.g. fresh repo with staged adds)
    const staged = runGit(['diff', '--name-status', '--cached'], cwd);
    if (staged.ok) {
      files = parseNameStatus(staged.stdout);
      if (files.length > 0) command = 'git diff --name-status --cached';
    }
  }

  return { changed_files: files, source: 'git', command, warnings };
}

/**
 * Normaliza entrada de cambios: usa manual si se provee, si no intenta git.
 * Nunca inventa cambios; si no hay fuente confiable, devuelve unavailable.
 */
export function resolveChangedFiles(input: {
  changed_files?: ChangedFile[];
  git?: GitChangesOptions;
}): GitChangesResult {
  if (Array.isArray(input.changed_files)) {
    return {
      changed_files: input.changed_files,
      source: 'manual',
      warnings: [],
    };
  }
  if (input.git) {
    return readGitChanges(input.git);
  }
  return {
    changed_files: [],
    source: 'unavailable',
    warnings: ['No se proporcionaron cambios manuales ni configuración git.'],
  };
}
