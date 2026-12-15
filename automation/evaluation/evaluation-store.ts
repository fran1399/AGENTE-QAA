/** M-36 - Store persistente de evaluacion (JSON atomico). */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { EvaluationState } from './evaluation-contracts.js';

const FILE = 'evaluation.json';

function repoRoot(): string {
  return resolve(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
}

function emptyState(): EvaluationState {
  return { schema_version: 1, versions: [], datasets: [], runs: [], proposals: [], updated_at: new Date().toISOString() };
}

export class EvaluationStore {
  readonly file: string;
  readonly rootDir: string;

  constructor(rootDir: string = resolve(repoRoot(), 'automation/.evaluation')) {
    this.rootDir = resolve(rootDir);
    mkdirSync(this.rootDir, { recursive: true });
    this.file = join(this.rootDir, FILE);
  }

  read(): EvaluationState {
    if (!existsSync(this.file)) return emptyState();
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<EvaluationState>;
      return {
        ...emptyState(),
        ...parsed,
        schema_version: 1,
        versions: Array.isArray(parsed.versions) ? parsed.versions : [],
        datasets: Array.isArray(parsed.datasets) ? parsed.datasets : [],
        runs: Array.isArray(parsed.runs) ? parsed.runs : [],
        proposals: Array.isArray(parsed.proposals) ? parsed.proposals : [],
      };
    } catch {
      try { writeFileSync(`${this.file}.corrupt-${Date.now()}`, readFileSync(this.file)); } catch { /* best effort */ }
      return emptyState();
    }
  }

  update<T>(mutator: (state: EvaluationState) => T): T {
    const state = this.read();
    const result = mutator(state);
    state.updated_at = new Date().toISOString();
    mkdirSync(this.rootDir, { recursive: true });
    const temp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temp, JSON.stringify(state, null, 2), 'utf8');
    try { renameSync(temp, this.file); }
    catch { writeFileSync(this.file, readFileSync(temp)); }
    return result;
  }
}
