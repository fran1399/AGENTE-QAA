/**
 * M-47 - Store persistente de multi-tenancy (organizaciones, equipos, membresías, invitaciones).
 *
 * Reutiliza el mismo patrón de M-34 `SecurityStore` (un único archivo JSON,
 * lock de escritura, escritura atómica por rename) en el mismo directorio
 * `.security`, con archivo `tenants.json`. No duplica la lógica de
 * autenticación, RBAC ni el store de usuarios/sesiones de M-34: solo extiende
 * la persistencia de datos de tenant.
 */
import {
  closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync,
  statSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { TenantState } from './multitenant-contracts.js';

const FILE = 'tenants.json';
const LOCK = 'tenants.lock';

function now(): string { return new Date().toISOString(); }

function emptyState(): TenantState {
  return {
    schema_version: 1,
    organizations: [],
    teams: [],
    memberships: [],
    invitations: [],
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

export class TenantStore {
  readonly file: string;
  readonly lockFile: string;
  readonly rootDir: string;

  constructor(rootDir: string = resolve(repoRoot(), 'automation/.security')) {
    this.rootDir = resolve(rootDir);
    mkdirSync(this.rootDir, { recursive: true });
    this.file = join(this.rootDir, FILE);
    this.lockFile = join(this.rootDir, LOCK);
  }

  private readUnlocked(): TenantState {
    if (!existsSync(this.file)) return emptyState();
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<TenantState>;
      return {
        ...emptyState(),
        ...parsed,
        schema_version: 1,
        organizations: Array.isArray(parsed.organizations) ? parsed.organizations : [],
        teams: Array.isArray(parsed.teams) ? parsed.teams : [],
        memberships: Array.isArray(parsed.memberships) ? parsed.memberships : [],
        invitations: Array.isArray(parsed.invitations) ? parsed.invitations : [],
      };
    } catch {
      const backup = `${this.file}.corrupt-${Date.now()}`;
      try { writeFileSync(backup, readFileSync(this.file)); } catch { /* best effort */ }
      return emptyState();
    }
  }

  read(): TenantState {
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
    throw new Error('Timeout adquiriendo lock de tenant');
  }

  private writeUnlocked(state: TenantState): void {
    state.updated_at = now();
    const temp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temp, JSON.stringify(state, null, 2), 'utf8');
    try {
      renameSync(temp, this.file);
    } catch {
      try { rmSync(this.file, { force: true }); } catch { /* noop */ }
      renameSync(temp, this.file);
    }
  }

  /** Mutacion atomica bajo lock. Si el mutador lanza, no se escribe nada. */
  update<T>(mutator: (state: TenantState) => T): T {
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
