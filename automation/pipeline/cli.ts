#!/usr/bin/env node
/**
 * M-30 - CLI de pipeline.
 *
 * Uso local:
 *   node automation/.dist/pipeline/cli.js \
 *     --config automation/pipeline/projects.json \
 *     --provider local --allow-unsigned-local \
 *     --event-file automation/pipeline/events/regression.json
 *
 * El CLI no publica en servicios externos. Los webhooks remotos requieren
 * firma/token verificable; GitHub Actions puede ejecutar el flujo local con
 * `--allow-unsigned-local` de forma explicita y auditada.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { createPipelineProviders, PipelineService, type PipelineProjectConfig, type PipelineProviderId } from './index.js';

interface Args {
  config: string;
  provider: string;
  eventFile?: string;
  eventJson?: string;
  project?: string;
  out?: string;
  allowUnsignedLocal: boolean;
  json: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    config: 'automation/pipeline/projects.json',
    provider: 'local',
    allowUnsignedLocal: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--config') args.config = argv[++i];
    else if (arg === '--provider') args.provider = argv[++i];
    else if (arg === '--event-file') args.eventFile = argv[++i];
    else if (arg === '--event-json') args.eventJson = argv[++i];
    else if (arg === '--project') args.project = argv[++i];
    else if (arg === '--out') args.out = argv[++i];
    else if (arg === '--allow-unsigned-local') args.allowUnsignedLocal = true;
    else if (arg === '--json') args.json = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
  }
  return args;
}

function help(): void {
  console.log(`M-30 Pipeline CLI

Opciones:
  --config <path>              JSON con { projects: PipelineProjectConfig[] }
  --provider <github|gitlab|local>
  --event-file <path>          Cuerpo/payload del evento
  --event-json <json>          Evento inline (alternativa a --event-file)
  --project <id>               Pista de proyecto si el payload no la incluye
  --out <dir>                  Raiz de estado (default: automation/.pipeline)
  --allow-unsigned-local       Habilita proveedor local explicito (solo local/CI)
  --json                       Imprime el resultado completo
  --help

Codigos de salida: PASS=0, FAIL=1, ERROR=2, BLOCKED=3, INCONCLUSIVE=4, CANCELLED=130.
`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    help();
    return;
  }
  const configPath = resolve(process.cwd(), args.config);
  if (!existsSync(configPath)) {
    console.error(`Config no encontrada: ${configPath}`);
    process.exitCode = 2;
    return;
  }
  const rawConfig = JSON.parse(readFileSync(configPath, 'utf8')) as { projects?: PipelineProjectConfig[] };
  const projects = Array.isArray(rawConfig.projects) ? rawConfig.projects : [];
  if (projects.length === 0) {
    console.error('La configuracion no contiene projects[]');
    process.exitCode = 2;
    return;
  }
  const body = args.eventJson ?? (args.eventFile ? readFileSync(resolve(process.cwd(), args.eventFile), 'utf8') : undefined);
  if (!body) {
    console.error('Falta --event-file o --event-json');
    process.exitCode = 2;
    return;
  }
  const provider = args.provider as PipelineProviderId;
  const providers = createPipelineProviders({
    github: { secretEnvVar: 'GITHUB_WEBHOOK_SECRET' },
    gitlab: { secretEnvVar: 'GITLAB_WEBHOOK_TOKEN' },
    local: { allowUnsignedLocal: args.allowUnsignedLocal },
  });
  if (!providers.has(provider)) {
    console.error(`Proveedor no soportado: ${args.provider}`);
    process.exitCode = 2;
    return;
  }
  const service = new PipelineService({
    root_dir: resolve(process.cwd(), args.out ?? 'automation/.pipeline'),
    repo_root: process.cwd(),
    projects,
    providers,
  });
  let payload: unknown = body;
  try { payload = JSON.parse(body) as unknown; } catch { /* cuerpo no JSON: el proveedor lo rechazara */ }
  const result = await service.processEvent({
    provider,
    body,
    payload,
    project_id: args.project,
    received_at: new Date().toISOString(),
  });
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`[M-30] ${result.project_id} ${result.event_type} -> ${result.status} (exit ${result.exit_code})`);
    console.log(`[M-30] execution=${result.execution_id} mission=${result.mission_id ?? 'n/a'} gate=${result.quality_gate.status}`);
    console.log(`[M-30] tests: ${result.summary.executed} ejecutados, ${result.summary.passed} PASS, ${result.summary.failed} FAIL, ${result.summary.blocked} BLOCKED, ${result.summary.errors} ERROR, ${result.summary.inconclusive} INCONCLUSIVE`);
    if (result.artifacts.length > 0) {
      console.log('[M-30] artefactos:');
      for (const artifact of result.artifacts.slice(0, 12)) console.log(`  - ${artifact.type}: ${artifact.path} (exists=${artifact.exists})`);
    }
    console.log(`[M-30] ${result.recommendation}`);
  }
  process.exitCode = result.exit_code;
}

main().catch((error) => {
  console.error(`[M-30] ERROR no controlado: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
});
