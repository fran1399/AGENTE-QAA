/**
 * M-34 - Store persistente de identidad/seguridad.
 *
 * Un unico archivo JSON global con lock de escritura y escritura atomica por
 * rename. Los registros llevan project_id cuando corresponde, preservando el
 * aislamiento M-10. Nunca contiene tokens en claro.
 */
import {
  closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync,
  statSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { SecurityState } from './security-contracts.js';

const FILE = 'security.json';
const LOCK = 'security.lock';

function now(): string { return new Date().toISOString(); }

function emptyState(): SecurityState {
  return {
    schema_version: 1,
    users: [],
    sessions: [],
    api_keys: [],
    roles: [],
    policies: [],
    admin_approvals: [],
    events: [],
    updated_at: now(),
  };
}

function repoRoot(): string {
  return resolve(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
}

function busyWait(ms: number): void {
  const until = Date.now() + ms;
  while (Date.now() < until) { /* lock corto: espera acotada */ }
}

export class SecurityStore {
  readonly file: string;
  readonly lockFile: string;
  readonly rootDir: string;

  constructor(rootDir: string = resolve(repoRoot(), 'automation/.security')) {
    this.rootDir = resolve(rootDir);
    mkdirSync(this.rootDir, { recursive: true });
    this.file = join(this.rootDir, FILE);
    this.lockFile = join(this.rootDir, LOCK);
  }

  private readUnlocked(): SecurityState {
    if (!existsSync(this.file)) return emptyState();
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<SecurityState>;
      return {
        ...emptyState(),
        ...parsed,
        schema_version: 1,
        users: Array.isArray(parsed.users) ? parsed.users : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        api_keys: Array.isArray(parsed.api_keys) ? parsed.api_keys : [],
        roles: Array.isArray(parsed.roles) ? parsed.roles : [],
        policies: Array.isArray(parsed.policies) ? parsed.policies : [],
        admin_approvals: Array.isArray(parsed.admin_approvals) ? parsed.admin_approvals : [],
        events: Array.isArray(parsed.events) ? parsed.events : [],
      };
    } catch {
      // Un archivo corrupto no se pisa silenciosamente: se conserva copia.
      const backup = `${this.file}.corrupt-${Date.now()}`;
      try { writeFileSync(backup, readFileSync(this.file)); } catch { /* best effort */ }
      return emptyState();
    }
  }

  read(): SecurityState {
    return this.readUnlocked();
  }

  private acquireLock(timeoutMs = 10_000): () => void {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const fd = openSync(this.lockFile, 'wx');
        writeSync(fd, JSON.stringify({ pid: process.pid, at: now() }));
        return () => {
          try { closeSync(fd); } catch { /* ya cerrado */ }
          try { unlinkSync(this.lockFile); } catch { /* ya liberado */ }
        };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        try {
          const stat = statSync(this.lockFile);
          if (Date.now() - stat.mtimeMs > 30_000) unlinkSync(this.lockFile);
        } catch { /* lock desaparecio */ }
        busyWait(25);
      }
    }
    throw new Error('Timeout adquiriendo lock de seguridad');
  }

  private writeUnlocked(state: SecurityState): void {
    state.updated_at = now();
    const temp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temp, JSON.stringify(state, null, 2), 'utf8');
    try {
      renameSync(temp, this.file);
    } catch {
      // Windows puede rechazar replace: se conserva el contenido ya escrito
      // en temp y se intenta un reemplazo explicito.
      try { rmSync(this.file, { force: true }); } catch { /* noop */ }
      renameSync(temp, this.file);
    }
  }

  /** Mutacion atomica bajo lock. Si el mutador lanza, no se escribe nada. */
  update<T>(mutator: (state: SecurityState) => T): T {
    const release = this.acquireLock();
    try {
      const state = this.readUnlocked();
      const result = mutator(state);
      this.writeUnlocked(state);
      return result;
    } finally {
      release();
    }
  }
}
