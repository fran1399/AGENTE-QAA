/**
 * M-41 - Runtime real de agentes sobre OpenCode CLI.
 *
 * Ejecuta `opencode run --standalone --format json --agent <id>` en un proceso
 * hijo controlado. No simula agentes: persiste estados reales y salida parseada.
 * Los prompts y salidas se redactan antes de persistir; el prompt completo solo
 * vive en memoria durante la ejecucion.
 */
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import type { AgentRegistry } from '../orchestration/agent-selector.js';
import { createSandboxProvider, resolveSandboxPolicy, SandboxUnavailableError, type SandboxHandle, type SandboxPolicy, type SandboxProvider } from './sandbox-provider.js';

export type AgentTaskState = 'CREATED' | 'QUEUED' | 'RUNNING' | 'WAITING_APPROVAL' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

export interface AgentTaskEvent { at: string; type: string; summary: string }

export interface AgentTaskRecord {
  task_id: string;
  project_id: string;
  agent_id: string;
  title: string;
  prompt_redacted: string;
  prompt_sha256: string;
  session_id?: string;
  parent_mission_id?: string;
  state: AgentTaskState;
  created_at: string;
  created_by: string;
  started_at?: string;
  ended_at?: string;
  duration_ms?: number;
  exit_code?: number | null;
  output_text: string;
  events: AgentTaskEvent[];
  error?: string;
  auto_approve: boolean;
}

export class AgentRuntimeError extends Error {
  constructor(readonly code: 'VALIDATION_ERROR' | 'NOT_FOUND' | 'CONFLICT' | 'FORBIDDEN' | 'NOT_AVAILABLE', message: string, readonly status: number, readonly details?: unknown) {
    super(message); this.name = 'AgentRuntimeError';
  }
}

interface RuntimeState {
  schema_version: 1;
  project_id: string;
  tasks: AgentTaskRecord[];
  updated_at: string;
}

export interface AgentRuntimeOptions {
  rootDir: string;
  projectId: string;
  repoRoot: string;
  agents: AgentRegistry;
  opencodeBin?: string;
  opencodePrefixArgs?: string[];
  timeoutMs?: number;
  maxOutputBytes?: number;
  /** M-45.7.1: politica/proveedor de sandbox (defecto: local explicito no aislado). */
  sandboxPolicy?: SandboxPolicy;
  sandboxProvider?: SandboxProvider;
  onEvent?: (event: { project_id: string; event_type: string; severity: 'INFO' | 'MEDIUM' | 'HIGH'; status: string; metadata: Record<string, unknown> }) => void;
}

interface RunningProcess { child: ReturnType<typeof spawn>; taskId: string; prompt: string; kill: () => void; sandboxHandle?: SandboxHandle; sandboxProvider?: SandboxProvider }

function now(): string { return new Date().toISOString(); }

/**
 * En Windows `opencode` suele ser un .cmd/.ps1. Se resuelve el .exe real del
 * paquete para poder usar spawn(shell:false) sin inyeccion de shell.
 */
function resolveOpencodeExecutable(configured?: string): string {
  const bin = configured ?? process.env.OPENCODE_BIN ?? 'opencode';
  if (bin !== 'opencode' || process.platform !== 'win32') return bin;
  for (const dir of (process.env.PATH ?? '').split(';').filter(Boolean)) {
    if (!existsSync(join(dir, 'opencode.cmd'))) continue;
    const exe = join(dir, 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe');
    if (existsSync(exe)) return exe;
  }
  return bin;
}
function sha256(value: string): string { return createHash('sha256').update(value).digest('hex'); }

/**
 * M-43 (Fase B): el proceso hijo de un agente NO hereda secretos del proceso
 * anfitrion. Se eliminan variables cuyo nombre denota secreto/token/clave
 * (p. ej. QAA_INTEGRATION_MASTER_KEY, *_TOKEN, *_API_KEY, *_SECRET), salvo una
 * allowlist operativa (PATH, perfil de usuario/config de OpenCode, temporales).
 * Esto es defensa en profundidad en el proceso hijo; NO es un sandbox de SO:
 * el agente sigue corriendo con los permisos del usuario del servidor y su
 * confinamiento depende del allowlist de herramientas de cada agente (OpenCode).
 * Tradeoff documentado: las API keys de proveedores deben vivir en la config/
 * auth de OpenCode, no en el entorno del servidor API.
 */
const ENV_ALLOWLIST = new Set([
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP',
  'USERPROFILE', 'HOME', 'HOMEDRIVE', 'HOMEPATH',
  'APPDATA', 'LOCALAPPDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'COMMONPROGRAMFILES', 'COMMONPROGRAMFILES(X86)',
  'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE',
  'OPENCODE_BIN',
]);
const SECRET_ENV_PATTERN = /(TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|APIKEY|PRIVATE_KEY|CREDENTIAL|MASTER_KEY|ACCESS_KEY|_AUTH\b|_AUTH$)/i;

export function buildAgentEnvironment(source: NodeJS.ProcessEnv = process.env): { env: NodeJS.ProcessEnv; removed: string[] } {
  const env: NodeJS.ProcessEnv = {};
  const removed: string[] = [];
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (!ENV_ALLOWLIST.has(key.toUpperCase()) && SECRET_ENV_PATTERN.test(key)) {
      removed.push(key);
      continue;
    }
    env[key] = value;
  }
  return { env, removed: removed.sort() };
}

/** Redaccion conservadora antes de persistir logs/prompts. */
export function redact(value: string): string {
  return value
    .replace(/Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\b(token|secret|password|api[_-]?key|credential)\b(\s*[:=]\s*)\S+/gi, '$1$2[REDACTED]')
    .replace(/qaa_(sess|key)_[A-Za-z0-9_-]+/g, 'qaa_$1_[REDACTED]');
}

export class AgentRuntimeService {
  private readonly file: string;
  private readonly running = new Map<string, RunningProcess>();
  private readonly timeoutMs: number;
  private readonly maxOutputBytes: number;
  private readonly fullPrompts = new Map<string, string>();

  constructor(private readonly options: AgentRuntimeOptions) {
    const dir = resolve(options.rootDir);
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, 'tasks.json');
    this.timeoutMs = options.timeoutMs ?? 10 * 60 * 1000;
    this.maxOutputBytes = options.maxOutputBytes ?? 512_000;
    this.recoverInterrupted();
  }

  private read(): RuntimeState {
    if (!existsSync(this.file)) return { schema_version: 1, project_id: this.options.projectId, tasks: [], updated_at: now() };
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as RuntimeState;
      return { schema_version: 1, project_id: this.options.projectId, tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [], updated_at: parsed.updated_at ?? now() };
    } catch {
      try { writeFileSync(`${this.file}.corrupt-${Date.now()}`, readFileSync(this.file)); } catch { /* best effort */ }
      return { schema_version: 1, project_id: this.options.projectId, tasks: [], updated_at: now() };
    }
  }

  private write(state: RuntimeState): void {
    state.updated_at = now();
    const temp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temp, JSON.stringify(state, null, 2), 'utf8');
    try { renameSync(temp, this.file); } catch { writeFileSync(this.file, readFileSync(temp)); }
  }

  private recoverInterrupted(): void {
    const state = this.read();
    let changed = false;
    for (const task of state.tasks) {
      if (task.state === 'RUNNING' || task.state === 'QUEUED') {
        task.state = 'FAILED';
        task.ended_at = now();
        task.error = 'Runtime interrumpido: no hay proceso activo tras reinicio.';
        task.events.push({ at: now(), type: 'runtime_recovered', summary: 'Marcada FAILED por reinicio; no se inventa resultado.' });
        changed = true;
      }
    }
    if (changed) this.write(state);
  }

  private emit(task: AgentTaskRecord, eventType: string): void {
    try {
      this.options.onEvent?.({
        project_id: this.options.projectId,
        event_type: eventType,
        severity: task.state === 'FAILED' ? 'HIGH' : 'INFO',
        status: task.state,
        metadata: { task_id: task.task_id, agent_id: task.agent_id, session_id: task.session_id, parent_mission_id: task.parent_mission_id },
      });
    } catch { /* observabilidad no rompe la ejecucion */ }
  }

  start(input: {
    agent_id: string; prompt: string; title?: string; session_id?: string;
    auto_approve?: boolean; created_by: string; parent_mission_id?: string;
  }): AgentTaskRecord {
    const agent = this.options.agents.list().find((a) => a.agent_id === input.agent_id);
    if (!agent) throw new AgentRuntimeError('NOT_FOUND', `Agente no encontrado: ${input.agent_id}`, 404);
    if (!input.prompt || input.prompt.trim().length < 1 || input.prompt.length > 20_000) {
      throw new AgentRuntimeError('VALIDATION_ERROR', 'prompt debe tener 1..20000 caracteres', 400);
    }
    if (input.session_id && !/^[A-Za-z0-9._:-]+$/.test(input.session_id)) {
      throw new AgentRuntimeError('VALIDATION_ERROR', 'session_id invalido', 400);
    }
    const task: AgentTaskRecord = {
      task_id: `AGT-${randomUUID().slice(0, 12)}`,
      project_id: this.options.projectId,
      agent_id: input.agent_id,
      title: (input.title ?? `Tarea ${input.agent_id}`).slice(0, 160),
      prompt_redacted: redact(input.prompt).slice(0, 4000),
      prompt_sha256: sha256(input.prompt),
      ...(input.session_id ? { session_id: input.session_id } : {}),
      ...(input.parent_mission_id ? { parent_mission_id: input.parent_mission_id } : {}),
      state: 'QUEUED',
      created_at: now(),
      created_by: input.created_by,
      output_text: '',
      events: [{ at: now(), type: 'queued', summary: 'Tarea encolada para runtime real.' }],
      auto_approve: input.auto_approve === true,
    };
    this.fullPrompts.set(task.task_id, input.prompt);
    const state = this.read();
    state.tasks.push(task);
    this.write(state);
    this.emit(task, 'AGENT_TASK_QUEUED');
    void this.execute(task.task_id);
    return { ...task };
  }

  private update(taskId: string, mutate: (task: AgentTaskRecord) => void): AgentTaskRecord | null {
    const state = this.read();
    const task = state.tasks.find((t) => t.task_id === taskId);
    if (!task) return null;
    mutate(task);
    this.write(state);
    return { ...task };
  }

  private async execute(taskId: string): Promise<void> {
    const prompt = this.fullPrompts.get(taskId);
    const initial = this.get(taskId);
    if (!prompt || !initial) return;
    const bin = resolveOpencodeExecutable(this.options.opencodeBin);
    const args = [
      ...(this.options.opencodePrefixArgs ?? []),
      'run', '--standalone', '--format', 'json', '--agent', initial.agent_id,
      '--title', initial.title,
      ...(initial.session_id ? ['--session', initial.session_id] : []),
      ...(initial.auto_approve ? ['--auto'] : []),
      prompt,
    ];
    const started = Date.now();
    const { env: childEnv, removed: removedEnv } = buildAgentEnvironment();
    // M-45.7.1: sandbox por proveedor (local explicito no aislado por defecto;
    // docker fail-closed si se exige y no hay daemon). El proveedor prepara
    // el TMP por tarea (local) o el contenedor efimero (docker).
    const sandboxPolicy = this.options.sandboxPolicy ?? resolveSandboxPolicy();
    const sandboxProvider = this.options.sandboxProvider ?? createSandboxProvider(sandboxPolicy);
    let sandboxHandle: SandboxHandle;
    try {
      sandboxHandle = sandboxProvider.prepare(
        { taskId, projectId: this.options.projectId, rootDir: this.options.rootDir, repoRoot: this.options.repoRoot },
        sandboxPolicy,
        childEnv,
      );
    } catch (error) {
      if (error instanceof SandboxUnavailableError) {
        this.update(taskId, (task) => {
          task.events.push({ at: now(), type: 'sandbox_blocked', summary: error.message });
        });
        this.fail(taskId, error.message, null, started);
        return;
      }
      throw error;
    }
    const childEnvWithTemp: NodeJS.ProcessEnv = { ...childEnv, TEMP: sandboxHandle.tmpDir, TMP: sandboxHandle.tmpDir, TMPDIR: sandboxHandle.tmpDir };
    const cleanupTemp = (): void => sandboxProvider.cleanup(sandboxHandle);
    this.update(taskId, (task) => {
      task.state = 'RUNNING';
      task.started_at = now();
      task.events.push({ at: now(), type: 'running', summary: `Ejecutando ${bin} con agente ${task.agent_id}.` });
      task.events.push({
        at: now(),
        type: 'env_scrubbed',
        summary: `Variables sensibles no heredadas al agente: ${removedEnv.join(', ') || 'ninguna'}.`,
      });
      task.events.push({ at: now(), type: 'sandbox_prepared', summary: `Sandbox ${sandboxProvider.id} (${sandboxHandle.isolated ? 'aislado' : 'NO aislado - modo local explicito'}); tmp por tarea; red=${sandboxPolicy.network ?? 'n/a'}.` });
    });
    try {
      this.options.onEvent?.({
        project_id: this.options.projectId,
        event_type: 'AGENT_RUNTIME_ENV_SCRUBBED',
        severity: 'INFO',
        status: 'RUNNING',
        metadata: { task_id: taskId, agent_id: initial.agent_id, removed_env: removedEnv },
      });
    } catch { /* observabilidad no rompe la ejecucion */ }
    this.emit(this.get(taskId)!, 'AGENT_TASK_STARTED');

    await new Promise<void>((resolvePromise) => {
      let child: ReturnType<typeof spawn>;
      try {
        const wrapped = sandboxProvider.wrapCommand(sandboxHandle, sandboxPolicy, bin, args, childEnvWithTemp);
        child = spawn(wrapped.bin, wrapped.args, { cwd: wrapped.cwd || this.options.repoRoot, env: wrapped.env, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (error) {
        cleanupTemp();
        this.fail(taskId, `No se pudo iniciar runtime: ${error instanceof Error ? error.message : String(error)}`, null, started);
        resolvePromise();
        return;
      }
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        try { child.kill('SIGTERM'); } catch { /* noop */ }
        setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* noop */ } }, 3000).unref?.();
      }, this.timeoutMs);
      timer.unref?.();
      this.running.set(taskId, { child, taskId, prompt, sandboxHandle, sandboxProvider, kill: () => { try { child.kill('SIGTERM'); } catch { /* noop */ } } });

      const append = (text: string): void => {
        if (stdout.length < this.maxOutputBytes) stdout += text.slice(0, this.maxOutputBytes - stdout.length);
        for (const line of text.split(/\r?\n/).filter(Boolean)) {
          try {
            const parsed = JSON.parse(line) as Record<string, any>;
            const session = parsed.sessionID ?? parsed.part?.sessionID;
            const textPart = parsed.type === 'text' ? parsed.part?.text : undefined;
            this.update(taskId, (task) => {
              if (session && !task.session_id) task.session_id = String(session);
              if (textPart) task.output_text = (task.output_text + String(textPart)).slice(0, this.maxOutputBytes);
              task.events.push({
                at: now(), type: String(parsed.type ?? 'event'),
                summary: redact(textPart ? String(textPart).slice(0, 500) : JSON.stringify({ type: parsed.type, part: parsed.part?.type }).slice(0, 300)),
              });
              if (task.events.length > 200) task.events = task.events.slice(-150);
            });
          } catch { /* linea no JSON */ }
        }
      };
      child.stdout?.on('data', (chunk: Buffer) => append(chunk.toString('utf8')));
      child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8').slice(0, 20_000); });
      child.once('error', (error) => {
        clearTimeout(timer);
        cleanupTemp();
        this.running.delete(taskId);
        this.fail(taskId, `Runtime error: ${error.message}`, null, started);
        resolvePromise();
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        cleanupTemp();
        this.running.delete(taskId);
        this.fullPrompts.delete(taskId);
        if (timedOut) this.fail(taskId, `Timeout ${this.timeoutMs}ms`, code, started);
        else if (code === 0) {
          const task = this.update(taskId, (t) => {
            t.state = 'COMPLETED';
            t.ended_at = now();
            t.duration_ms = Date.now() - started;
            t.exit_code = code;
            t.events.push({ at: now(), type: 'completed', summary: 'Runtime finalizo con exit code 0.' });
          });
          if (task) this.emit(task, 'AGENT_TASK_COMPLETED');
        } else {
          this.fail(taskId, `Runtime exit ${code}${stderr ? `: ${redact(stderr).slice(0, 1000)}` : ''}`, code, started);
        }
        resolvePromise();
      });
    });
  }

  private fail(taskId: string, error: string, exitCode: number | null, started: number): void {
    const task = this.update(taskId, (t) => {
      t.state = 'FAILED';
      t.ended_at = now();
      t.duration_ms = Date.now() - started;
      t.exit_code = exitCode;
      t.error = redact(error).slice(0, 2000);
      t.events.push({ at: now(), type: 'failed', summary: t.error });
    });
    if (task) this.emit(task, 'AGENT_TASK_FAILED');
  }

  cancel(taskId: string, actor: string): AgentTaskRecord {
    const running = this.running.get(taskId);
    if (!running) {
      const current = this.get(taskId);
      if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(current.state)) throw new AgentRuntimeError('CONFLICT', `La tarea ya finalizo: ${current.state}`, 409);
      throw new AgentRuntimeError('CONFLICT', 'La tarea no esta en ejecucion en este proceso.', 409);
    }
    running.kill();
    try { running.sandboxProvider?.onCancel(running.sandboxHandle as SandboxHandle); } catch { /* best effort: el kill del hijo ya ocurrio */ }
    this.running.delete(taskId);
    this.fullPrompts.delete(taskId);
    const task = this.update(taskId, (t) => {
      t.state = 'CANCELLED';
      t.ended_at = now();
      t.error = `Cancelada por ${actor}`;
      t.events.push({ at: now(), type: 'cancelled', summary: t.error });
    })!;
    this.emit(task, 'AGENT_TASK_CANCELLED');
    return task;
  }

  list(): AgentTaskRecord[] {
    return this.read().tasks.slice().sort((a, b) => b.created_at.localeCompare(a.created_at)).map(({ ...task }) => task);
  }

  get(taskId: string): AgentTaskRecord {
    const task = this.read().tasks.find((t) => t.task_id === taskId);
    if (!task) throw new AgentRuntimeError('NOT_FOUND', `Tarea no encontrada: ${taskId}`, 404);
    return task;
  }

  /** Espera el estado terminal del proceso real, sin inventar resultado. */
  async waitFor(taskId: string, timeoutMs = this.timeoutMs + 30_000): Promise<AgentTaskRecord> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const task = this.get(taskId);
      if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(task.state)) return task;
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
    }
    throw new AgentRuntimeError('CONFLICT', `Timeout esperando la tarea ${taskId}`, 409);
  }
}
