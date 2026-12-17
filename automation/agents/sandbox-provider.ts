/**
 * M-45.7.1 - Proveedores de sandbox para el runtime de agentes (M-41).
 *
 * Interfaz desacoplada del AgentRuntimeService: el runtime pide un handle por
 * tarea y ejecuta el comando a traves del proveedor. Dos implementaciones:
 *
 * - `LocalSandboxProvider` (defecto): comportamiento previo — entorno
 *   depurado (scrub M-43) + TMP propio por tarea. Explícitamente NO aislado
 *   del sistema operativo; queda marcado `isolated: false` en todo registro.
 * - `DockerSandboxProvider`: contenedor efimero por tarea (`--rm`), red
 *   configurable (defecto `none`), limites de CPU/memoria/PIDs, rootfs
 *   read-only con TMP efimero, montaje del workdir de la tarea y del repo
 *   en solo lectura, usuario no privilegiado configurable. **Fail-closed**:
 *   si no hay daemon Docker disponible, `prepare()` lanza
 *   `SandboxUnavailableError` y la tarea NO se ejecuta fuera del aislamiento.
 *
 * Sin `privileged`, sin socket de Docker dentro del contenedor y sin montar
 * el filesystem del host mas alla de workdir (rw) y repo (ro).
 *
 * La disponibilidad real de un daemon Docker en el entorno de ejecucion NO
 * esta verificada en todos los entornos: sin daemon, el proveedor Docker es
 * inalcanzable a proposito. Una alternativa VM futura implementaria la misma
 * interfaz `SandboxProvider` sin tocar el runtime.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

export type SandboxProviderId = 'local' | 'docker';
export type SandboxNetwork = 'none' | 'bridge';

export interface SandboxPolicy {
  provider: SandboxProviderId;
  image?: string;
  network?: SandboxNetwork;
  cpus?: number;
  memoryMb?: number;
  pidsLimit?: number;
  user?: string;
  commandBin?: string;
}

export interface SandboxContext {
  taskId: string;
  projectId: string;
  rootDir: string;
  repoRoot: string;
}

export interface SandboxHandle {
  id: string;
  provider: SandboxProviderId;
  isolated: boolean;
  workDir: string;
  tmpDir: string;
  repoRoot: string;
  containerName?: string;
  image?: string;
}

export interface SandboxCommand {
  bin: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd: string;
}

export class SandboxUnavailableError extends Error {
  constructor(message: string, readonly details?: unknown) {
    super(message);
    this.name = 'SandboxUnavailableError';
  }
}

export interface SandboxProvider {
  readonly id: SandboxProviderId;
  available(): boolean;
  prepare(ctx: SandboxContext, policy: SandboxPolicy, baseEnv: NodeJS.ProcessEnv): SandboxHandle;
  wrapCommand(handle: SandboxHandle, policy: SandboxPolicy, bin: string, args: string[], env: NodeJS.ProcessEnv): SandboxCommand;
  onCancel(handle: SandboxHandle): void;
  cleanup(handle: SandboxHandle): void;
}

export const DEFAULT_SANDBOX_POLICY: SandboxPolicy = {
  provider: 'local',
  network: 'none',
  cpus: 2,
  memoryMb: 1024,
  pidsLimit: 256,
  user: '65534:65534',
  commandBin: 'opencode',
  image: 'qantera/agent-runtime:latest',
};

/** Politica desde entorno (sin secretos): QAA_SANDBOX_PROVIDER=docker|local, etc. */
export function resolveSandboxPolicy(env: NodeJS.ProcessEnv = process.env): SandboxPolicy {
  const providerRaw = (env.QAA_SANDBOX_PROVIDER ?? '').trim().toLowerCase();
  const provider: SandboxProviderId = providerRaw === 'docker' ? 'docker' : 'local';
  const intOr = (raw: string | undefined, fallback: number): number => {
    const value = raw ? Number.parseInt(raw, 10) : Number.NaN;
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  return {
    provider,
    image: env.QAA_SANDBOX_IMAGE?.trim() || DEFAULT_SANDBOX_POLICY.image,
    network: env.QAA_SANDBOX_NETWORK?.trim().toLowerCase() === 'bridge' ? 'bridge' : 'none',
    cpus: intOr(env.QAA_SANDBOX_CPUS, DEFAULT_SANDBOX_POLICY.cpus as number),
    memoryMb: intOr(env.QAA_SANDBOX_MEMORY_MB, DEFAULT_SANDBOX_POLICY.memoryMb as number),
    pidsLimit: intOr(env.QAA_SANDBOX_PIDS_LIMIT, DEFAULT_SANDBOX_POLICY.pidsLimit as number),
    user: env.QAA_SANDBOX_USER?.trim() || DEFAULT_SANDBOX_POLICY.user,
    commandBin: env.QAA_SANDBOX_COMMAND_BIN?.trim() || DEFAULT_SANDBOX_POLICY.commandBin,
  };
}

function sanitizeContainerName(taskId: string): string {
  return `qantera-${taskId.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}`.slice(0, 80);
}

/**
 * Modo local explicito: mismo comportamiento que el runtime historico
 * (TMP por tarea), marcado como NO aislado en handles y eventos.
 */
export class LocalSandboxProvider implements SandboxProvider {
  readonly id = 'local' as const;

  available(): boolean {
    return true;
  }

  prepare(ctx: SandboxContext, _policy: SandboxPolicy, baseEnv: NodeJS.ProcessEnv): SandboxHandle {
    void baseEnv;
    const tmpDir = join(resolve(ctx.rootDir), 'task-temps', ctx.taskId);
    mkdirSync(tmpDir, { recursive: true });
    return {
      id: `local-${ctx.taskId}`,
      provider: 'local',
      isolated: false,
      workDir: ctx.repoRoot,
      tmpDir,
      repoRoot: ctx.repoRoot,
    };
  }

  wrapCommand(_handle: SandboxHandle, _policy: SandboxPolicy, bin: string, args: string[], env: NodeJS.ProcessEnv): SandboxCommand {
    return { bin, args, env, cwd: '' };
  }

  onCancel(_handle: SandboxHandle): void {
    // El runtime mata el proceso hijo directamente (comportamiento previo).
  }

  cleanup(handle: SandboxHandle): void {
    try { rmSync(handle.tmpDir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

export interface DockerSandboxOptions {
  dockerBin?: string;
  dockerPrefixArgs?: string[];
  probeTimeoutMs?: number;
}

/** Argumentos puros de `docker run` (testeables sin daemon). */
export function buildDockerRunArgs(input: {
  containerName: string;
  policy: Required<Pick<SandboxPolicy, 'network' | 'cpus' | 'memoryMb' | 'pidsLimit' | 'user' | 'image'>>;
  workDirHost: string;
  repoRootHost: string;
  innerBin: string;
  innerArgs: string[];
}): string[] {
  const { policy } = input;
  return [
    'run', '--rm', '-i',
    '--name', input.containerName,
    '--network', policy.network,
    '--cpus', String(policy.cpus),
    '--memory', `${policy.memoryMb}m`,
    '--pids-limit', String(policy.pidsLimit),
    '--user', policy.user,
    '--read-only',
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=256m',
    '-e', 'HOME=/tmp',
    '-e', 'TMPDIR=/tmp',
    '-v', `${input.workDirHost}:/work`,
    '-v', `${input.repoRootHost}:/repo:ro`,
    '-w', '/repo',
    policy.image,
    input.innerBin,
    ...input.innerArgs,
  ];
}

export class DockerSandboxProvider implements SandboxProvider {
  readonly id = 'docker' as const;
  private readonly dockerBin: string;
  private readonly dockerPrefixArgs: string[];
  private readonly probeTimeoutMs: number;
  private availabilityCache: boolean | null = null;

  constructor(options: DockerSandboxOptions = {}) {
    this.dockerBin = options.dockerBin ?? 'docker';
    this.dockerPrefixArgs = options.dockerPrefixArgs ?? [];
    this.probeTimeoutMs = options.probeTimeoutMs ?? 5000;
  }

  available(): boolean {
    if (this.availabilityCache !== null) return this.availabilityCache;
    try {
      const res = spawnSync(this.dockerBin, [...this.dockerPrefixArgs, 'version', '--format', '{{.Server.Version}}'], {
        encoding: 'utf8',
        timeout: this.probeTimeoutMs,
        windowsHide: true,
      });
      this.availabilityCache = res.status === 0 && (res.stdout ?? '').trim().length > 0;
    } catch {
      this.availabilityCache = false;
    }
    return this.availabilityCache;
  }

  prepare(ctx: SandboxContext, policy: SandboxPolicy, _baseEnv: NodeJS.ProcessEnv): SandboxHandle {
    void _baseEnv;
    if (!this.available()) {
      throw new SandboxUnavailableError(
        `Sandbox Docker requerido pero no disponible (binario/daemon ausente): ${this.dockerBin}. Fail-closed: la tarea no se ejecuto fuera del aislamiento.`,
      );
    }
    const workDir = join(resolve(ctx.rootDir), 'task-work', ctx.taskId);
    const tmpDir = join(resolve(ctx.rootDir), 'task-temps', ctx.taskId);
    mkdirSync(workDir, { recursive: true });
    mkdirSync(tmpDir, { recursive: true });
    return {
      id: `docker-${ctx.taskId}`,
      provider: 'docker',
      isolated: true,
      workDir,
      tmpDir,
      repoRoot: ctx.repoRoot,
      containerName: sanitizeContainerName(ctx.taskId),
      image: policy.image ?? DEFAULT_SANDBOX_POLICY.image,
    };
  }

  wrapCommand(handle: SandboxHandle, policy: SandboxPolicy, bin: string, args: string[], env: NodeJS.ProcessEnv): SandboxCommand {
    const resolved: Required<Pick<SandboxPolicy, 'network' | 'cpus' | 'memoryMb' | 'pidsLimit' | 'user' | 'image'>> = {
      network: policy.network ?? DEFAULT_SANDBOX_POLICY.network as SandboxNetwork,
      cpus: policy.cpus ?? DEFAULT_SANDBOX_POLICY.cpus as number,
      memoryMb: policy.memoryMb ?? DEFAULT_SANDBOX_POLICY.memoryMb as number,
      pidsLimit: policy.pidsLimit ?? DEFAULT_SANDBOX_POLICY.pidsLimit as number,
      user: policy.user ?? DEFAULT_SANDBOX_POLICY.user as string,
      image: handle.image ?? policy.image ?? DEFAULT_SANDBOX_POLICY.image as string,
    };
    const innerBin = policy.commandBin ?? bin;
    return {
      bin: this.dockerBin,
      args: [
        ...this.dockerPrefixArgs,
        ...buildDockerRunArgs({
          containerName: handle.containerName as string,
          policy: resolved,
          workDirHost: handle.workDir,
          repoRootHost: handle.repoRoot,
          innerBin,
          innerArgs: args,
        }),
      ],
      env,
      cwd: '',
    };
  }

  onCancel(handle: SandboxHandle): void {
    this.removeContainer(handle);
  }

  cleanup(handle: SandboxHandle): void {
    this.removeContainer(handle);
    try { rmSync(handle.workDir, { recursive: true, force: true }); } catch { /* best effort */ }
    try { rmSync(handle.tmpDir, { recursive: true, force: true }); } catch { /* best effort */ }
  }

  private removeContainer(handle: SandboxHandle): void {
    if (!handle.containerName) return;
    try {
      spawnSync(this.dockerBin, [...this.dockerPrefixArgs, 'rm', '-f', handle.containerName], {
        timeout: 10_000,
        windowsHide: true,
        stdio: 'ignore',
      });
    } catch { /* best effort: el contenedor es --rm y efimero */ }
  }
}

export function createSandboxProvider(
  policy: SandboxPolicy,
  options: DockerSandboxOptions = {},
): SandboxProvider {
  return policy.provider === 'docker'
    ? new DockerSandboxProvider(options)
    : new LocalSandboxProvider();
}
