/**
 * M-43 Fase B - Aislamiento del runtime de agentes (defensa en profundidad).
 *
 * No hay sandbox de SO en este entorno (sin Docker): se verifica lo que si
 * existe de verdad — el proceso hijo NO hereda secretos del anfitrion, puede
 * cancelarse y respeta timeout. Se usa un CLI falso local (script Node) como
 * binario de runtime para observar el entorno sin agentes reales.
 */
import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { AgentRuntimeService, buildAgentEnvironment, type AgentTaskRecord } from '../agents/agent-runtime.js';
import { OpenCodeAgentRegistry } from '../orchestration/agent-selector.js';

const REPO_ROOT = resolve(process.cwd());
const SECRET_NAME = 'M43_RUNTIME_SECRET';
const SECRET_VALUE = 'super-secret-value-m43';

function writeFakeCli(dir: string): string {
  const script = join(dir, 'fake-opencode.mjs');
  writeFileSync(script, `
const mode = process.env.M43_FAKE_MODE ?? 'report';
if (mode === 'sleep') {
  setTimeout(() => {}, 120000);
} else {
  const secret = process.env.${SECRET_NAME} ? 'PRESENT' : 'ABSENT';
  console.log(JSON.stringify({ type: 'text', part: { type: 'text', text: 'ENVCHECK:' + secret + ' fake cli ok' } }));
}
`, 'utf8');
  return script;
}

function makeService(dir: string, script: string, timeoutMs: number): AgentRuntimeService {
  return new AgentRuntimeService({
    rootDir: join(dir, 'runtime'),
    projectId: 'PROJ-M43',
    repoRoot: REPO_ROOT,
    agents: new OpenCodeAgentRegistry(REPO_ROOT),
    opencodeBin: process.execPath,
    opencodePrefixArgs: [script],
    timeoutMs,
  });
}

async function waitTerminal(service: AgentRuntimeService, taskId: string, timeoutMs = 30_000): Promise<AgentTaskRecord> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const task = service.get(taskId);
    if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(task.state)) return task;
    if (Date.now() > deadline) throw new Error(`timeout esperando estado terminal; ultimo=${task.state}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

test('1. buildAgentEnvironment elimina secretos y conserva el allowlist operativo', async () => {
  const { env, removed } = buildAgentEnvironment({
    PATH: 'C:\\Windows',
    USERPROFILE: 'C:\\Users\\test',
    APPDATA: 'C:\\Users\\test\\AppData',
    OPENCODE_BIN: 'opencode',
    [SECRET_NAME]: SECRET_VALUE,
    GITHUB_TOKEN: 'ghp_x',
    QAA_INTEGRATION_MASTER_KEY: 'a2V5',
    MY_API_KEY: 'k',
    SOME_PASSWORD: 'p',
    AWS_SECRET_ACCESS_KEY: 's',
    NORMAL_FLAG: '1',
  });
  expect(env[SECRET_NAME]).toBeUndefined();
  expect(env.GITHUB_TOKEN).toBeUndefined();
  expect(env.QAA_INTEGRATION_MASTER_KEY).toBeUndefined();
  expect(env.MY_API_KEY).toBeUndefined();
  expect(env.SOME_PASSWORD).toBeUndefined();
  expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
  expect(env.PATH).toBe('C:\\Windows');
  expect(env.USERPROFILE).toBe('C:\\Users\\test');
  expect(env.APPDATA).toBe('C:\\Users\\test\\AppData');
  expect(env.OPENCODE_BIN).toBe('opencode');
  expect(env.NORMAL_FLAG).toBe('1');
  expect(removed).toContain(SECRET_NAME);
  expect(removed).toContain('QAA_INTEGRATION_MASTER_KEY');
});

test('2. un proceso agente real (CLI falso) no recibe el secreto del anfitrion', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m43-runtime-'));
  const previous = process.env[SECRET_NAME];
  process.env[SECRET_NAME] = SECRET_VALUE;
  process.env.M43_FAKE_MODE = 'report';
  try {
    const script = writeFakeCli(dir);
    const service = makeService(dir, script, 30_000);
    const task = service.start({ agent_id: 'qa-lead', prompt: 'tarea de prueba m43', created_by: 'test' });
    const done = await waitTerminal(service, task.task_id);
    expect(done.state).toBe('COMPLETED');
    expect(done.output_text).toContain('ENVCHECK:ABSENT');
    expect(done.output_text).not.toContain(SECRET_VALUE);
    const scrubEvent = done.events.find((e) => e.type === 'env_scrubbed');
    expect(scrubEvent, 'debe registrar el evento env_scrubbed').toBeTruthy();
    expect(scrubEvent!.summary).toContain(SECRET_NAME);
  } finally {
    if (previous === undefined) delete process.env[SECRET_NAME];
    else process.env[SECRET_NAME] = previous;
    delete process.env.M43_FAKE_MODE;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3. una tarea en ejecucion puede cancelarse y el proceso muere', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m43-cancel-'));
  process.env.M43_FAKE_MODE = 'sleep';
  try {
    const script = writeFakeCli(dir);
    const service = makeService(dir, script, 120_000);
    const task = service.start({ agent_id: 'qa-lead', prompt: 'duerme', created_by: 'test' });
    const deadline = Date.now() + 15_000;
    while (service.get(task.task_id).state !== 'RUNNING' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
    }
    expect(service.get(task.task_id).state).toBe('RUNNING');
    const cancelled = service.cancel(task.task_id, 'tester');
    expect(cancelled.state).toBe('CANCELLED');
    const done = await waitTerminal(service, task.task_id, 15_000);
    expect(done.state).toBe('CANCELLED');
  } finally {
    delete process.env.M43_FAKE_MODE;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('4. el timeout mata la tarea y la marca FAILED (sin resultado inventado)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m43-timeout-'));
  process.env.M43_FAKE_MODE = 'sleep';
  try {
    const script = writeFakeCli(dir);
    const service = makeService(dir, script, 1500);
    const task = service.start({ agent_id: 'qa-lead', prompt: 'duerme', created_by: 'test' });
    const done = await waitTerminal(service, task.task_id);
    expect(done.state).toBe('FAILED');
    expect(done.error ?? '').toContain('Timeout 1500ms');
  } finally {
    delete process.env.M43_FAKE_MODE;
    rmSync(dir, { recursive: true, force: true });
  }
});
