#!/usr/bin/env node
/**
 * M-31 - CLI del servidor de API.
 *
 * La configuracion contiene hashes SHA-256 de API keys, nunca los tokens.
 * Para calcular un hash: node automation/.dist/api/cli.js --hash-token <token>
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PipelineService, createPipelineProviders, type PipelineProjectConfig } from '../pipeline/index.js';
import type { TestExecutor } from '../orchestration/compose.js';
import { hashApiToken } from './api-auth.js';
import { QaApiServer } from './api-server.js';
import { QaApiServices } from './api-services.js';
import type { ApiServerConfig } from './api-contracts.js';
import { CommercialStore } from '../commercial/commercial-service.js';
import { CommercialService } from '../commercial/commercial-service.js';
import { SandboxBillingProvider } from '../commercial/commercial-billing.js';
import { TenantStore } from '../security/tenant-store.js';
import { SecurityStore } from '../security/security-store.js';
import { SecurityService } from '../security/security-service.js';
import { TenantService } from '../security/multitenant-service.js';
import { IntegrationRegistry } from '../integrations/integration-registry.js';

interface Args {
  config: string;
  host?: string;
  port?: number;
  hashToken?: string;
  pipelineConfig?: string;
  allowUnsignedLocal: boolean;
  help: boolean;
}

/**
 * M-45.1 (Fase C): construye el PipelineService M-30 desde el archivo de
 * proyectos del pipeline (`automation/pipeline/projects.json` por defecto, o el
 * indicado por --pipeline-config / QAA_PIPELINE_CONFIG). Sin archivo presente
 * devuelve undefined (el servidor arranca sin pipeline y las ejecuciones
 * responden 503 explicito); con archivo presente PERO invalido lanza error
 * explicito para no degradar en silencio.
 */
export function buildPipelineForCli(
  config: ApiServerConfig,
  options: { pipelineConfigPath?: string; explicit?: boolean; allowUnsignedLocal?: boolean; testExecutor?: TestExecutor } = {},
): PipelineService | undefined {
  const repoRoot = resolve(config.repo_root || process.cwd());
  const candidate = options.pipelineConfigPath
    ?? process.env.QAA_PIPELINE_CONFIG
    ?? join(repoRoot, 'automation', 'pipeline', 'projects.json');
  const configPath = resolve(repoRoot, candidate);
  if (!existsSync(configPath)) {
    if (options.explicit || options.pipelineConfigPath || process.env.QAA_PIPELINE_CONFIG) {
      throw new Error(`Configuracion de pipeline no encontrada: ${configPath}`);
    }
    return undefined;
  }
  let parsed: { projects?: unknown };
  try {
    parsed = JSON.parse(readFileSync(configPath, 'utf8')) as { projects?: unknown };
  } catch (error) {
    throw new Error(`Configuracion de pipeline invalida (${configPath}): ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!Array.isArray(parsed.projects) || parsed.projects.length === 0) {
    throw new Error(`Configuracion de pipeline invalida (${configPath}): se esperaba projects[] no vacio`);
  }
  const allowUnsignedLocal = options.allowUnsignedLocal ?? process.env.QAA_PIPELINE_ALLOW_UNSIGNED_LOCAL === '1';
  return new PipelineService({
    root_dir: join(resolve(repoRoot, config.root_dir), 'pipeline'),
    repo_root: repoRoot,
    projects: parsed.projects as PipelineProjectConfig[],
    providers: createPipelineProviders({ local: { allowUnsignedLocal } }),
    ...(options.testExecutor ? { test_executor: options.testExecutor } : {}),
  });
}

function parseArgs(argv: string[]): Args {
  const args: Args = { config: 'automation/api/api.config.json', allowUnsignedLocal: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--config') args.config = argv[++i];
    else if (arg === '--host') args.host = argv[++i];
    else if (arg === '--port') args.port = Number(argv[++i]);
    else if (arg === '--hash-token') args.hashToken = argv[++i];
    else if (arg === '--pipeline-config') args.pipelineConfig = argv[++i];
    else if (arg === '--allow-unsigned-local') args.allowUnsignedLocal = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
  }
  return args;
}

function help(): void {
  console.log(`M-31 API central de servicios QA

Opciones:
  --config <path>       JSON de ApiServerConfig (default automation/api/api.config.json)
  --host <host>         Override host
  --port <port>         Override port (0 = puerto libre)
  --hash-token <token>  Imprime SHA-256 para configurar una API key (no persiste el token)
  --pipeline-config <path>  Config M-30 (default automation/pipeline/projects.json si existe)
  --allow-unsigned-local  Acepta eventos locales sin firma (solo desarrollo local)
  --help

La API es local por defecto. No publica datos en servicios externos.
`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { help(); return; }
  if (args.hashToken) {
    console.log(hashApiToken(args.hashToken));
    return;
  }
  const configPath = resolve(process.cwd(), args.config);
  if (!existsSync(configPath)) {
    console.error(`Config no encontrada: ${configPath}`);
    process.exitCode = 2;
    return;
  }
  const config = JSON.parse(readFileSync(configPath, 'utf8')) as ApiServerConfig;
  if (args.host) config.host = args.host;
  if (args.port !== undefined && Number.isInteger(args.port)) config.port = args.port;
  const pipeline = buildPipelineForCli(config, { pipelineConfigPath: args.pipelineConfig, explicit: Boolean(args.pipelineConfig), allowUnsignedLocal: args.allowUnsignedLocal });

  // M-58: cableado real de M-34 (identidad/RBAC), M-47 (multi-tenancy) y M-48
  // (registro unificado de integraciones). Todos comparten los stores de
  // automation/.security/ sin duplicar persistencia.
  const repoRoot = resolve(config.repo_root || process.cwd());
  const securityRootDir = join(resolve(config.repo_root || process.cwd(), config.root_dir), 'security');
  const securityStore = new SecurityStore(securityRootDir);
  const tenantStore = new TenantStore(securityRootDir);
  const commercialStore = new CommercialStore(securityRootDir);
  const securityService = new SecurityService({
    rootDir: securityRootDir,
    repoRoot,
    bootstrapKeys: config.auth.keys,
    knownProjects: config.projects.map((project) => project.project_id),
  });
  const tenantService = new TenantService({ tenantStore, securityStore });
  const commercialService = new CommercialService({
    store: commercialStore,
    tenantStore,
    securityStore,
  });
  const sandboxBillingProvider = new SandboxBillingProvider(commercialService);
  const services = new QaApiServices({
    repoRoot,
    rootDir: config.root_dir,
    projects: config.projects,
    ...(pipeline ? { pipeline } : {}),
  });
  let integrationRegistry: IntegrationRegistry | undefined;
  const primaryProjectId = config.projects[0]?.project_id;
  if (primaryProjectId) {
    const enterpriseFor = (projectId: string) => services.project(projectId).enterpriseIntegrations();
    integrationRegistry = new IntegrationRegistry({
      enterprise: enterpriseFor(primaryProjectId),
      resolveEnterprise: enterpriseFor,
      security: securityService,
    });
  }

  const server = new QaApiServer({
    config,
    services,
    ...(pipeline ? { pipeline } : {}),
    security: securityService,
    tenantService,
    ...(integrationRegistry ? { integrationRegistry } : {}),
    commercialService,
    sandboxBillingProvider,
  });
  const address = await server.start();
  console.log(`[M-31] API v1 escuchando en ${address.base_url}`);
  console.log('[M-31] Autenticacion: Bearer API key local. No es identidad empresarial.');
  console.log(pipeline ? '[M-31] Pipeline M-30 configurado desde el entrypoint CLI.' : '[M-31] Pipeline M-30 NO configurado (las ejecuciones responderan 503 explicito).');
  const shutdown = async (): Promise<void> => {
    await server.stop();
    process.exitCode = 0;
  };
  process.once('SIGINT', () => { void shutdown(); });
  process.once('SIGTERM', () => { void shutdown(); });
}

const isDirectEntry = process.argv[1] ? resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url)) : false;
if (isDirectEntry) {
  main().catch((error) => {
  console.error(`[M-31] ERROR no controlado: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  });
}
