/**
 * M-45.7.1 - Sandbox de agentes: proveedor Docker fail-closed + local explicito.
 *
 * Este entorno NO tiene daemon Docker (verificado: docker/podman/wsl ausentes),
 * por lo que el aislamiento real en contenedor queda NOT VERIFIED. Aqui se
 * verifica lo verificable sin daemon: construccion de comandos, fail-closed
 * (la tarea NO se ejecuta fuera), cableado completo con un binario docker
 * falso local (solo arnes de invocacion, no aislamiento real), cancelacion
 * con limpieza del contenedor y recuperacion tras reinicio.
 */
import { test, expect } from '@playwright/test';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { AgentRuntimeService, type AgentTaskRecord } from '../agents/agent-runtime.js';
import {
  buildDockerRunArgs, DockerSandboxProvider, LocalSandboxProvider, resolveSandboxPolicy,
} from '../agents/sandbox-provider.js';
import { OpenCodeAgentRegistry } from '../orchestration/agent-selector.js';

const REPO_ROOT = resolve(process.cwd());

function writeFakeCli(dir: string): string {
  const script = join(dir, 'fake-cli.mjs');
  writeFileSync(script, `
import { writeFileSync } from 'node:fs';
const marker = process.env.M4571_MARKER;
if (marker) writeFileSync(marker, 'executed');
console.log(JSON.stringify({ type: 'text', part: { type: 'text', text: 'TMPCHECK:' + (process.env.TMP ?? '') } }));
`, 'utf8');
  return script;
}

function writeFakeDocker(dir: string): string {
  const script = join(dir, 'fake-docker.mjs');
  writeFileSync(script, `
import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
const log = process.env.FAKE_DOCKER_LOG;
const record = (entry) => { if (log) appendFileSync(log, JSON.stringify(entry) + '\\n'); };
if (args[0] === 'version') { console.log('27.0.0-fake'); process.exit(0); }
if (args[0] === 'rm') { record({ cmd: 'rm', args }); process.exit(0); }
if (args[0] === 'run') {
  record({ cmd: 'run', args });
  if (process.env.FAKE_DOCKER_MODE === 'sleep') { setTimeout(() => {}, 120000); }
  else { console.log(JSON.stringify({ type: 'text', part: { type: 'text', text: 'DOCKERFAKE ok' } })); process.exit(0); }
}
process.exit(0);
`, 'utf8');
  return script;
}

function makeService(dir: string, script: string, extra: Record<string, unknown> = {}): AgentRuntimeService {
  return new AgentRuntimeService({
    rootDir: join(dir, 'runtime'),
    projectId: 'PROJ-M4571',
    repoRoot: REPO_ROOT,
    agents: new OpenCodeAgentRegistry(REPO_ROOT),
    opencodeBin: process.execPath,
    opencodePrefixArgs: [script],
    timeoutMs: 120_000,
    ...extra,
  } as never);
}

async function waitTerminal(service: AgentRuntimeService, taskId: string, timeoutMs = 45_000): Promise<AgentTaskRecord> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const task = service.get(taskId);
    if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(task.state)) return task;
    if (Date.now() > deadline) throw new Error(`timeout estado terminal; ultimo=${task.state}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

test.describe.configure({ mode: 'serial' });

test('1. buildDockerRunArgs: limites, red none, read-only, sin privileged ni docker.sock', async () => {
  const args = buildDockerRunArgs({
    containerName: 'qantera-agt-test',
    policy: { network: 'none', cpus: 2, memoryMb: 1024, pidsLimit: 256, user: '65534:65534', image: 'qantera/agent-runtime:latest' },
    workDirHost: 'C:\\work\\task1',
    repoRootHost: 'C:\\repo',
    innerBin: 'opencode',
    innerArgs: ['run', '--agent', 'qa-lead', 'ping'],
  });
  const joined = args.join(' ');
  expect(args[0]).toBe('run');
  expect(joined).toContain('--network none');
  expect(joined).toContain('--cpus 2');
  expect(joined).toContain('--memory 1024m');
  expect(joined).toContain('--pids-limit 256');
  expect(joined).toContain('--read-only');
  expect(joined).toContain('--user 65534:65534');
  expect(joined).not.toContain('--privileged');
  expect(joined).not.toContain('docker.sock');
  expect(joined).toContain(':/work');
  expect(joined).toContain(':/repo:ro');
  expect(args.slice(-5)).toEqual(['opencode', 'run', '--agent', 'qa-lead', 'ping']);
  expect(resolveSandboxPolicy({ QAA_SANDBOX_PROVIDER: 'docker', QAA_SANDBOX_CPUS: '4' }).cpus).toBe(4);
  expect(resolveSandboxPolicy({}).provider).toBe('local');
});

test('2. fail-closed: sin daemon Docker la tarea NO se ejecuta fuera del aislamiento', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m4571-failclosed-'));
  const marker = join(dir, 'executed-marker.txt');
  process.env.M4571_MARKER = marker;
  try {
    const script = writeFakeCli(dir);
    const provider = new DockerSandboxProvider({ dockerBin: join(dir, 'docker-inexistente'), dockerPrefixArgs: [] });
    expect(provider.available()).toBe(false);
    const service = makeService(dir, script, {
      sandboxProvider: provider,
      sandboxPolicy: { provider: 'docker', image: 'qantera/agent-runtime:latest', network: 'none' },
    });
    const task = service.start({ agent_id: 'qa-lead', prompt: 'no debe ejecutarse', created_by: 'test' });
    const done = await waitTerminal(service, task.task_id);
    expect(done.state).toBe('FAILED');
    expect(done.error ?? '').toContain('Fail-closed');
    expect(done.events.some((e) => e.type === 'sandbox_blocked')).toBe(true);
    expect(existsSync(marker)).toBe(false);
  } finally {
    delete process.env.M4571_MARKER;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3. cableado Docker con binario falso: argv registra limites y la tarea completa', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m4571-fake-'));
  const log = join(dir, 'docker.log');
  process.env.FAKE_DOCKER_LOG = log;
  try {
    const cliScript = writeFakeCli(dir);
    const dockerScript = writeFakeDocker(dir);
    const provider = new DockerSandboxProvider({
      dockerBin: process.execPath,
      dockerPrefixArgs: [dockerScript],
    });
    const service = makeService(dir, cliScript, {
      sandboxProvider: provider,
      sandboxPolicy: { provider: 'docker', image: 'qantera/agent-runtime:test', network: 'none', cpus: 2, memoryMb: 512, pidsLimit: 128, commandBin: 'opencode' },
    });
    const task = service.start({ agent_id: 'qa-lead', prompt: 'tarea docker falso', created_by: 'test' });
    const done = await waitTerminal(service, task.task_id);
    expect(done.state).toBe('COMPLETED');
    expect(done.output_text).toContain('DOCKERFAKE ok');
    const entries = readFileSync(log, 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l) as { cmd: string; args: string[] });
    const runEntry = entries.find((e) => e.cmd === 'run');
    expect(runEntry, 'debe registrar docker run').toBeTruthy();
    const joined = runEntry!.args.join(' ');
    expect(joined).toContain('--network none');
    expect(joined).toContain('--memory 512m');
    expect(joined).toContain('qantera/agent-runtime:test');
    expect(joined).toContain('opencode');
    expect(done.events.some((e) => e.type === 'sandbox_prepared' && e.summary.includes('aislado'))).toBe(true);
  } finally {
    delete process.env.FAKE_DOCKER_LOG;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('4. cancelacion Docker: mata el contenedor (docker rm -f) y la tarea queda CANCELLED', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m4571-cancel-'));
  const log = join(dir, 'docker.log');
  process.env.FAKE_DOCKER_LOG = log;
  process.env.FAKE_DOCKER_MODE = 'sleep';
  try {
    const cliScript = writeFakeCli(dir);
    const dockerScript = writeFakeDocker(dir);
    const provider = new DockerSandboxProvider({ dockerBin: process.execPath, dockerPrefixArgs: [dockerScript] });
    const service = makeService(dir, cliScript, {
      sandboxProvider: provider,
      sandboxPolicy: { provider: 'docker', image: 'qantera/agent-runtime:test', network: 'none' },
    });
    const task = service.start({ agent_id: 'qa-lead', prompt: 'duerme en docker falso', created_by: 'test' });
    const deadline = Date.now() + 20_000;
    while (service.get(task.task_id).state !== 'RUNNING' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
    }
    expect(service.get(task.task_id).state).toBe('RUNNING');
    const cancelled = service.cancel(task.task_id, 'tester');
    expect(cancelled.state).toBe('CANCELLED');
    await new Promise((r) => setTimeout(r, 800));
    const logText = existsSync(log) ? readFileSync(log, 'utf8') : '';
    expect(logText).toContain('"cmd":"rm"');
    expect(logText).toContain(`qantera-${task.task_id.toLowerCase()}`);
  } finally {
    delete process.env.FAKE_DOCKER_LOG;
    delete process.env.FAKE_DOCKER_MODE;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('5. modo local explicito por defecto: no aislado, TMP por tarea y evento sandbox_prepared', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m4571-local-'));
  try {
    const script = writeFakeCli(dir);
    const local = new LocalSandboxProvider();
    expect(local.id).toBe('local');
    const service = makeService(dir, script);
    const task = service.start({ agent_id: 'qa-lead', prompt: 'tarea local por defecto', created_by: 'test' });
    const done = await waitTerminal(service, task.task_id);
    expect(done.state).toBe('COMPLETED');
    expect(done.output_text).toContain('task-temps');
    const prepared = done.events.find((e) => e.type === 'sandbox_prepared');
    expect(prepared, 'debe registrar sandbox_prepared').toBeTruthy();
    expect(prepared!.summary).toContain('NO aislado');
    expect(existsSync(join(dir, 'runtime', 'task-temps', task.task_id))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('6. recuperacion tras reinicio: tarea RUNNING huerfana se marca FAILED al reabrir el runtime', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m4571-recovery-'));
  const sleepScript = join(dir, 'sleep-cli.mjs');
  writeFileSync(sleepScript, 'setTimeout(() => {}, 120000);\n', 'utf8');
  let first: AgentRuntimeService | undefined;
  try {
    first = makeService(dir, sleepScript, { timeoutMs: 120_000 });
    const task = first.start({ agent_id: 'qa-lead', prompt: 'duerme', created_by: 'test' });
    const deadline = Date.now() + 20_000;
    while (first.get(task.task_id).state !== 'RUNNING' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
    }
    expect(first.get(task.task_id).state).toBe('RUNNING');
    const second = makeService(dir, sleepScript, { timeoutMs: 120_000 });
    const recovered = second.get(task.task_id);
    expect(recovered.state).toBe('FAILED');
    expect(recovered.error ?? '').toContain('interrumpido');
    first.cancel(task.task_id, 'test');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
