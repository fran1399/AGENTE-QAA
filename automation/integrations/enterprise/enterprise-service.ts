/**
 * M-38A - Integraciones Enterprise.
 *
 * Capa comun sobre M-25/M-30/M-34: registro de conectores, ciclo de vida,
 * health checks, credenciales cifradas, auditoria y estados honestos.
 * Una configuracion o un mock NO prueban una conexion real.
 */
import {
  createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID,
} from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join, resolve } from 'node:path';

import type { IntegrationManager } from '../integration-manager.js';
import { LocalKeyProvider, type KeyProvider, type KeyVersionInfo } from '../../security/key-provider.js';
import { EnvelopeCipher, LocalKekBackend, type EnvelopeEntry } from '../../security/envelope-crypto.js';

export type EnterpriseState =
  | 'NOT_CONFIGURED' | 'CONFIGURED' | 'BLOCKED' | 'CONNECTING' | 'CONNECTED'
  | 'DEGRADED' | 'DISCONNECTED' | 'ERROR' | 'REVOKED' | 'NOT_VERIFIED'
  | 'AUTHENTICATION_PENDING' | 'AUTHENTICATED';

export interface ConnectorCapability {
  id: string;
  description: string;
  read_only: boolean;
  human_approval_required: boolean;
}

export interface EnterpriseConnector {
  connector_id: string;
  name: string;
  family: string;
  source_module: 'M-25' | 'M-30';
  adapter_id?: string;
  contract_version: string;
  capabilities: ConnectorCapability[];
  required_config: string[];
  required_secrets: string[];
  supports_health_check: boolean;
  supports_write: boolean;
}

export interface IntegrationAuditEvent {
  event_id: string;
  at: string;
  actor: string;
  action: string;
  connector_id: string;
  result: 'SUCCESS' | 'DENIED' | 'ERROR';
  reason: string;
  state_before?: EnterpriseState;
  state_after?: EnterpriseState;
  evidence: string[];
}

export interface ConnectionRecord {
  connection_id: string;
  project_id: string;
  connector_id: string;
  name: string;
  state: EnterpriseState;
  config: Record<string, unknown>;
  secret_names: string[];
  contract_version: string;
  created_at: string;
  updated_at: string;
  updated_by: string;
  last_probe?: {
    at: string;
    success: boolean;
    authenticated?: boolean;
    verified: boolean;
    observed: string;
    evidence: string[];
    error?: string;
    attempts: number;
    duration_ms: number;
  };
  health_history: Array<{ at: string; state: EnterpriseState; observed: string; evidence: string[] }>;
  error?: string;
  m25_adapter_id?: string;
}

export interface ProbeResult {
  success: boolean;
  /** Autenticacion comprobada por un probe real. */
  authenticated?: boolean;
  /** Operacion completa verificada (no solo auth). */
  verified: boolean;
  observed: string;
  evidence: string[];
  error?: string;
  blocked?: boolean;
}

export type ConnectorProbe = (
  connector: EnterpriseConnector,
  config: Record<string, unknown>,
  context: { hasSecret: (name: string) => boolean; secretNames: string[]; resolveSecret?: (name: string) => string | null },
) => Promise<ProbeResult>;

interface EnterpriseStateFile {
  schema_version: 1;
  project_id: string;
  connections: Record<string, ConnectionRecord>;
  audit: IntegrationAuditEvent[];
  updated_at: string;
}

interface VaultFile {
  version: 1;
  entries: Record<string, Record<string, EnvelopeEntry>>;
}

export class EnterpriseIntegrationError extends Error {
  constructor(
    readonly code: 'VALIDATION_ERROR' | 'NOT_FOUND' | 'CONFLICT' | 'FORBIDDEN' | 'BLOCKED',
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) { super(message); this.name = 'EnterpriseIntegrationError'; }
}

export interface EnterpriseIntegrationOptions {
  rootDir: string;
  projectId: string;
  repoRoot: string;
  integrations: IntegrationManager;
  now?: () => string;
  probe?: ConnectorProbe;
  retries?: number;
  timeoutMs?: number;
  onEvent?: (event: {
    project_id: string;
    event_type: string;
    severity: 'INFO' | 'MEDIUM' | 'HIGH';
    status: string;
    metadata: Record<string, unknown>;
  }) => void;
  /** M-39: proveedor de claves desacoplado (KMS/HSM futuro). */
  keyProvider?: KeyProvider;
}

const SECRET_KEY = /token|secret|password|credential|api[_-]?key|private[_-]?key/i;

function hash(value: string): string { return createHash('sha256').update(value).digest('hex'); }
function nowIso(): string { return new Date().toISOString(); }

class CredentialVault {
  private readonly file: string;

  constructor(rootDir: string, private readonly provider: KeyProvider) {
    mkdirSync(rootDir, { recursive: true });
    this.file = join(rootDir, 'secrets.json');
  }

  private read(): VaultFile {
    if (!existsSync(this.file)) return { version: 1, entries: {} };
    const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as VaultFile;
    return { version: 1, entries: parsed.entries ?? {} };
  }

  private write(data: VaultFile): void {
    const temp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(data, null, 2), 'utf8');
    renameSync(temp, this.file);
  }

  envelope(): EnvelopeCipher {
    return new EnvelopeCipher(new LocalKekBackend(this.provider), this.provider);
  }

  private encrypt(value: string): EnvelopeEntry {
    return this.envelope().encrypt(value);
  }

  private decrypt(entry: EnvelopeEntry): string {
    const normalized: EnvelopeEntry = { ...entry, key_version: entry.key_version ?? this.provider.activeVersion() };
    return this.envelope().decrypt(normalized);
  }

  set(connectorId: string, name: string, value: string): void {
    const data = this.read();
    data.entries[connectorId] ??= {};
    data.entries[connectorId][name] = this.encrypt(value);
    this.write(data);
  }

  has(connectorId: string, name: string): boolean { return Boolean(this.read().entries[connectorId]?.[name]); }

  names(connectorId: string): string[] { return Object.keys(this.read().entries[connectorId] ?? {}).sort(); }

  count(): number {
    return Object.values(this.read().entries).reduce((sum, group) => sum + Object.keys(group).length, 0);
  }

  /** M-43: cuantos secretos siguen cifrados con una version concreta. */
  countByVersion(version: number): number {
    const active = this.provider.activeVersion();
    return Object.values(this.read().entries).reduce((sum, group) => (
      sum + Object.values(group).filter((entry) => (entry.key_version ?? active) === version).length
    ), 0);
  }

  /** Uso interno del probe; nunca se expone por API. */
  resolve(connectorId: string, name: string): string | null {
    const entry = this.read().entries[connectorId]?.[name];
    return entry ? this.decrypt(entry) : null;
  }

  /** Re-cifra todo con la version activa. Si algo falla, no escribe. */
  reencryptAll(): { reencrypted: number; from_versions: number[]; to_version: number } {
    const data = this.read();
    const targetVersion = this.provider.activeVersion();
    let reencrypted = 0;
    const fromVersions = new Set<number>();
    for (const group of Object.values(data.entries)) {
      for (const [name, entry] of Object.entries(group)) {
        if ((entry.key_version ?? targetVersion) !== targetVersion) fromVersions.add(entry.key_version ?? targetVersion);
        // M-45.7.2: re-envoltura de DEK (v2) o migracion v1→v2; el dato no se re-cifra si ya es v2.
        group[name] = this.envelope().rewrap({ ...entry, key_version: entry.key_version ?? targetVersion } as EnvelopeEntry);
        reencrypted += 1;
      }
    }
    this.write(data);
    return { reencrypted, from_versions: [...fromVersions].sort(), to_version: targetVersion };
  }

  deleteAll(connectorId: string): string[] {
    const data = this.read();
    const names = Object.keys(data.entries[connectorId] ?? {});
    delete data.entries[connectorId];
    this.write(data);
    return names;
  }
}
function tcpProbe(host: string, port: number, timeoutMs: number): Promise<ProbeResult> {
  return new Promise((resolvePromise) => {
    const started = Date.now();
    const socket = createConnection({ host, port });
    let settled = false;
    const finish = (result: ProbeResult): void => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch { /* noop */ }
      resolvePromise({ ...result, evidence: [`tcp://${host}:${port}`, `duration_ms=${Date.now() - started}`] });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish({ success: true, verified: false, observed: `TCP alcanzable ${host}:${port}; autenticacion no verificada`, evidence: [] }));
    socket.once('timeout', () => finish({ success: false, verified: false, observed: 'Timeout de conexion TCP', error: `timeout ${timeoutMs}ms`, evidence: [] }));
    socket.once('error', (error) => finish({ success: false, verified: false, observed: 'No se pudo conectar', error: error.message, evidence: [] }));
  });
}

/**
 * M-45.7.4: validacion de destino de red antes de cualquier request autenticado.
 * Bloquea esquemas no http(s), credenciales embebidas y hostnames claramente
 * internos/privados salvo loopback explicito (127.0.0.1/localhost, util en
 * desarrollo/tests contra servicios locales). Esto NO sustituye una politica
 * de egress por despliegue; documenta el riesgo residual en la matriz.
 */
export function assertSafeConnectorUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`URL de conector invalida: ${rawUrl}`);
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error(`Esquema no permitido en conector: ${url.protocol}`);
  if (url.username || url.password) throw new Error('La URL del conector no debe contener credenciales embebidas');
  const host = url.hostname.toLowerCase();
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host.startsWith('127.');
  const isPrivate = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
    || host.endsWith('.local') || host.endsWith('.internal') || host === 'metadata.google.internal';
  if (isPrivate && !isLoopback) {
    throw new Error(`Destino de red privado/internal no permitido por SSRF guard: ${host}`);
  }
  return url;
}

/** Headers de autenticacion por familia, solo desde secretos del vault (nunca de config). */
function hmacHex(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

/**
 * M-45.8.3 (F-01): firma AWS SigV4 (GET, service `logs`) para CloudWatch.
 * Sin secretos hardcodeados: access key y secret vienen del vault envelope.
 * Devuelve headers completos (Authorization + X-Amz-Date + token host).
 */
export function signCloudWatchRequest(input: {
  url: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string | null;
  now?: Date;
}): Record<string, string> {
  const url = new URL(input.url);
  const now = input.now ?? new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = createHash('sha256').update('', 'utf8').digest('hex');
  const headers: Record<string, string> = {
    host: url.host,
    'x-amz-date': amzDate,
    'x-amz-target': 'Logs_20140328.DescribeLogGroups',
    'content-type': 'application/x-amz-json-1.1',
  };
  if (input.sessionToken) headers['x-amz-security-token'] = input.sessionToken;
  const sortedHeaderNames = Object.keys(headers).sort();
  const canonicalHeaders = sortedHeaderNames.map((name) => `${name}:${headers[name]}\n`).join('');
  const signedHeaders = sortedHeaderNames.join(';');
  const canonicalRequest = ['GET', url.pathname || '/', '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${dateStamp}/${input.region}/logs/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonicalRequest, 'utf8').digest('hex')].join('\n');
  const kDate = hmacHex(`AWS4${input.secretAccessKey}`, dateStamp);
  const kRegion = hmacHex(kDate, input.region);
  const kService = hmacHex(kRegion, 'logs');
  const kSigning = hmacHex(kService, 'aws4_request');
  const signature = hmacHex(kSigning, stringToSign).toString('hex');
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

export function authHeadersForConnector(
  family: string,
  resolveSecret: (name: string) => string | null,
): Record<string, string> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (family === 'JIRA') {
    const token = resolveSecret('JIRA_API_TOKEN');
    if (token) headers.authorization = `Bearer ${token}`;
  } else if (family === 'GITLAB') {
    const token = resolveSecret('GITLAB_API_TOKEN');
    if (token) headers['PRIVATE-TOKEN'] = token;
  } else if (family === 'FIGMA') {
    const token = resolveSecret('FIGMA_API_TOKEN');
    if (token) headers['x-figma-token'] = token;
  } else if (family === 'GITHUB') {
    const token = resolveSecret('GITHUB_TOKEN');
    if (token) headers.authorization = `Bearer ${token}`;
  } else if (family === 'CLOUDWATCH') {
    // M-45.8.3 (F-01): CloudWatch autentica con SigV4, no con x-api-key.
    // La firma se calcula en `signCloudWatchRequest` (probe dedicado); aqui solo
    // se marca que hay credenciales para que el probe use la via firmada.
    const key = resolveSecret('CLOUDWATCH_ACCESS_KEY');
    if (key) headers['x-amz-access-key-id'] = key;
  }
  return headers;
}

async function httpProbe(
  url: string,
  timeoutMs: number,
  options: { headers?: Record<string, string>; authenticated?: boolean; fetchFn?: typeof fetch } = {},
): Promise<ProbeResult> {
  const started = Date.now();
  const doFetch = options.fetchFn ?? fetch;
  try {
    const response = await doFetch(url, {
      method: 'GET',
      headers: options.headers ?? { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
    });
    const duration = Date.now() - started;
    if (options.authenticated) {
      if (response.status === 401 || response.status === 403) {
        return {
          success: false,
          authenticated: false,
          verified: false,
          observed: `Autenticacion rechazada (HTTP ${response.status})`,
          error: `HTTP ${response.status} — credenciales invalidas o permisos insuficientes`,
          evidence: [`GET ${url}`, `status=${response.status}`, `duration_ms=${duration}`],
        };
      }
      if (response.status === 429) {
        return {
          success: false,
          authenticated: false,
          verified: false,
          blocked: true,
          observed: 'Rate limit del proveedor (HTTP 429)',
          error: 'HTTP 429 — respetar Retry-After/backoff del proveedor',
          evidence: [`GET ${url}`, `status=429`, `duration_ms=${duration}`],
        };
      }
      if (response.status >= 500) {
        return {
          success: false,
          authenticated: false,
          verified: false,
          observed: `Error del proveedor (HTTP ${response.status})`,
          error: `HTTP ${response.status}`,
          evidence: [`GET ${url}`, `status=${response.status}`, `duration_ms=${duration}`],
        };
      }
      return {
        success: true,
        authenticated: response.status >= 200 && response.status < 300,
        verified: false,
        observed: response.status >= 200 && response.status < 300
          ? `HTTP ${response.status} con autenticacion aceptada`
          : `HTTP ${response.status} alcanzable (sin autenticacion verificable)`,
        evidence: [`GET ${url}`, `status=${response.status}`, `duration_ms=${duration}`],
      };
    }
    return {
      success: true,
      verified: false,
      observed: `HTTP ${response.status} alcanzable; autenticacion no verificada`,
      evidence: [`GET ${url}`, `status=${response.status}`, `duration_ms=${duration}`],
    };
  } catch (error) {
    return {
      success: false,
      verified: false,
      observed: 'Endpoint no alcanzable',
      error: error instanceof Error ? error.message : String(error),
      evidence: [`GET ${url}`, `duration_ms=${Date.now() - started}`],
    };
  }
}

export class EnterpriseIntegrationService {
  private readonly rootDir: string;
  private readonly storeFile: string;
  private readonly vault: CredentialVault;
  private readonly keyProvider: KeyProvider;
  private readonly now: () => string;
  private readonly probe: ConnectorProbe;
  private readonly retries: number;
  private readonly timeoutMs: number;

  constructor(private readonly options: EnterpriseIntegrationOptions) {
    this.rootDir = resolve(options.rootDir);
    mkdirSync(this.rootDir, { recursive: true });
    this.storeFile = join(this.rootDir, 'connections.json');
    this.keyProvider = options.keyProvider ?? new LocalKeyProvider(
      join(this.rootDir, 'integration-keys'),
      process.env.QAA_INTEGRATION_MASTER_KEY,
    );
    this.vault = new CredentialVault(this.rootDir, this.keyProvider);
    this.now = options.now ?? nowIso;
    this.probe = options.probe ?? (async (connector, config, context) => this.defaultProbe(connector, config, context));
    this.retries = options.retries ?? 2;
    this.timeoutMs = options.timeoutMs ?? 3000;
  }

  catalog(): EnterpriseConnector[] {
    const descriptors = new Map(this.options.integrations.listAvailable().map((d) => [d.adapter_id, d]));
    const connectors: EnterpriseConnector[] = [];
    const fromAdapter = (connectorId: string, adapterId: string, family: string, extraConfig: string[] = [], extraSecrets: string[] = []): void => {
      const descriptor = descriptors.get(adapterId);
      if (!descriptor) return;
      connectors.push({
        connector_id: connectorId,
        name: connectorId === adapterId ? descriptor.name : `${descriptor.name} (${connectorId.split('-').pop()})`,
        family,
        source_module: 'M-25',
        adapter_id: adapterId,
        contract_version: '1.0.0',
        capabilities: descriptor.capabilities.map((c) => ({ id: c.id, description: c.description, read_only: c.read_only, human_approval_required: c.human_approval_required })),
        required_config: [...new Set([...descriptor.required_config, ...extraConfig])],
        required_secrets: [...new Set([...descriptor.credential_env_vars, ...extraSecrets])],
        supports_health_check: true,
        supports_write: descriptor.capabilities.some((c) => !c.read_only),
      });
    };
    fromAdapter('jira-xray', 'jira-xray', 'JIRA');
    fromAdapter('gitlab', 'gitlab', 'GITLAB');
    fromAdapter('figma', 'figma', 'FIGMA');
    fromAdapter('cloudwatch', 'cloudwatch', 'CLOUDWATCH');
    for (const engine of ['postgresql', 'mysql', 'mariadb', 'sqlserver', 'mongodb']) {
      fromAdapter(`database-${engine}`, 'database', 'DATABASE', ['engine'], ['DATABASE_URL']);
    }
    connectors.push({
      connector_id: 'github-actions',
      name: 'GitHub Actions',
      family: 'GITHUB',
      source_module: 'M-30',
      contract_version: '1.0.0',
      capabilities: [
        { id: 'pipeline.read', description: 'Consultar pipelines y resultados M-30', read_only: true, human_approval_required: false },
        { id: 'pipeline.status', description: 'Consultar estado de provider GitHub', read_only: true, human_approval_required: false },
      ],
      required_config: ['repository'],
      required_secrets: ['GITHUB_TOKEN'],
      supports_health_check: true,
      supports_write: false,
    });
    return connectors.sort((a, b) => a.connector_id.localeCompare(b.connector_id));
  }

  /**
   * Matriz honesta por conector. No eleva estados: autenticacion solo se marca
   * verificada si un probe real lo demostro y quedo persistido.
   */
  statusMatrix(): Array<Record<string, unknown>> {
    const state = this.read();
    return this.catalog().map((connector) => {
      const connection = state.connections[connector.connector_id];
      const probe = connection?.last_probe;
      const audit = state.audit.filter((e) => e.connector_id === connector.connector_id);
      const operations = [...new Set(audit.map((e) => e.action))];
      const authentication = probe?.verified === true
        ? 'VERIFIED'
        : probe?.success === true && (probe as unknown as { authenticated?: boolean }).authenticated === true
          ? 'AUTHENTICATED'
          : 'NOT_VERIFIED';
      const connectivity = probe
        ? (probe.success ? 'REACHABLE_NOT_AUTHENTICATED' : 'UNREACHABLE')
        : 'NOT_TESTED';
      const configuration = connection
        ? (connection.secret_names.length && connection.config ? 'CONFIGURED' : 'INCOMPLETE')
        : 'NOT_CONFIGURED';
      return {
        connector_id: connector.connector_id,
        family: connector.family,
        source_module: connector.source_module,
        adapter_id: connector.adapter_id ?? null,
        implementation: connector.capabilities.length > 0 ? 'FUNCTIONAL_LOCAL' : 'PREPARED',
        configuration,
        authentication,
        connectivity,
        state: connection?.state ?? 'NOT_CONFIGURED',
        operations_tested: operations,
        evidence: probe?.evidence ?? [],
        last_probe: probe ?? null,
        capabilities: connector.capabilities.map((c) => c.id),
        limitations: [
          ...(authentication !== 'VERIFIED' ? ['Autenticacion y permisos efectivos no verificados con credenciales reales.'] : []),
          ...(connectivity === 'REACHABLE_NOT_AUTHENTICATED' ? ['Alcanzabilidad no equivale a operacion valida.'] : []),
          ...(connector.family === 'DATABASE' ? ['El probe TCP no ejecuta consultas ni valida schema.'] : []),
          ...(connector.family === 'GITHUB' ? ['Provider local M-30; ejecucion remota no verificada.'] : []),
          'Escrituras externas requieren autorizacion y aprobacion.',
        ],
      };
    });
  }

  connector(connectorId: string): EnterpriseConnector {
    const connector = this.catalog().find((c) => c.connector_id === connectorId);
    if (!connector) throw new EnterpriseIntegrationError('NOT_FOUND', `Conector no encontrado: ${connectorId}`, 404);
    return connector;
  }

  private read(): EnterpriseStateFile {
    if (!existsSync(this.storeFile)) {
      return { schema_version: 1, project_id: this.options.projectId, connections: {}, audit: [], updated_at: this.now() };
    }
    try {
      const parsed = JSON.parse(readFileSync(this.storeFile, 'utf8')) as EnterpriseStateFile;
      return {
        schema_version: 1,
        project_id: this.options.projectId,
        connections: parsed.connections ?? {},
        audit: Array.isArray(parsed.audit) ? parsed.audit : [],
        updated_at: parsed.updated_at ?? this.now(),
      };
    } catch {
      writeFileSync(`${this.storeFile}.corrupt-${Date.now()}`, readFileSync(this.storeFile));
      return { schema_version: 1, project_id: this.options.projectId, connections: {}, audit: [], updated_at: this.now() };
    }
  }

  private write(state: EnterpriseStateFile): void {
    state.updated_at = this.now();
    const temp = `${this.storeFile}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temp, JSON.stringify(state, null, 2), 'utf8');
    try { renameSync(temp, this.storeFile); } catch { writeFileSync(this.storeFile, readFileSync(temp)); }
  }

  private recordAudit(
    state: EnterpriseStateFile,
    event: Omit<IntegrationAuditEvent, 'event_id' | 'at' | 'evidence'> & { evidence?: string[] },
  ): IntegrationAuditEvent {
    const record: IntegrationAuditEvent = {
      event_id: `INT-AUD-${randomUUID()}`,
      at: this.now(),
      evidence: event.evidence ?? [],
      ...event,
    };
    state.audit.push(record);
    if (state.audit.length > 5000) state.audit = state.audit.slice(-4000);
    try {
      this.options.onEvent?.({
        project_id: this.options.projectId,
        event_type: `INTEGRATION_${event.action.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`,
        severity: event.result === 'SUCCESS' ? 'INFO' : event.result === 'DENIED' ? 'HIGH' : 'MEDIUM',
        status: event.state_after ?? event.state_before ?? 'UNKNOWN',
        metadata: {
          connector_id: event.connector_id,
          actor: event.actor,
          result: event.result,
          reason: event.reason,
          evidence: record.evidence,
        },
      });
    } catch { /* observabilidad no debe romper la operacion */ }
    return record;
  }

  private publicConnection(connection: ConnectionRecord): ConnectionRecord {
    return {
      ...connection,
      config: { ...connection.config },
      secret_names: [...connection.secret_names],
      health_history: connection.health_history.slice(-20),
    };
  }

  listConnections(): ConnectionRecord[] {
    return Object.values(this.read().connections).map((c) => this.publicConnection(c)).sort((a, b) => a.connector_id.localeCompare(b.connector_id));
  }

  getConnection(connectorId: string): ConnectionRecord {
    const connection = this.read().connections[connectorId];
    if (!connection) throw new EnterpriseIntegrationError('NOT_FOUND', `Conexion no registrada: ${connectorId}`, 404);
    return this.publicConnection(connection);
  }

  private validateConfig(connector: EnterpriseConnector, config: Record<string, unknown>): string[] {
    const missing = connector.required_config.filter((key) => {
      const value = config[key];
      return value === undefined || value === null || value === '';
    });
    return missing;
  }

  private validateSecrets(connector: EnterpriseConnector): string[] {
    return connector.required_secrets.filter((name) => !this.vault.has(connector.connector_id, name));
  }

  configure(connectorId: string, input: { name?: string; config?: Record<string, unknown>; secrets?: Record<string, string | null> }, actor: string): ConnectionRecord {
    const connector = this.connector(connectorId);
    const config = input.config ?? {};
    for (const key of Object.keys(config)) {
      if (SECRET_KEY.test(key)) {
        throw new EnterpriseIntegrationError('VALIDATION_ERROR', `"${key}" parece un secreto: enviarlo por secrets, nunca en config`, 400);
      }
    }
    const secretInput = input.secrets ?? {};
    for (const [name, value] of Object.entries(secretInput)) {
      if (!/^[A-Z][A-Z0-9_]+$/.test(name)) throw new EnterpriseIntegrationError('VALIDATION_ERROR', `Nombre de secreto invalido: ${name}`, 400);
      if (value !== null && (typeof value !== 'string' || value.length === 0)) {
        throw new EnterpriseIntegrationError('VALIDATION_ERROR', `Secreto ${name} debe ser string no vacio o null`, 400);
      }
    }
    for (const [name, value] of Object.entries(secretInput)) {
      if (value === null) {
        // Eliminar un secreto requiere reemplazo explicito del conjunto.
        this.vault.deleteAll(connectorId);
        for (const [n, v] of Object.entries(secretInput)) if (v !== null) this.vault.set(connectorId, n, v);
        break;
      }
    }
    if (!Object.values(secretInput).includes(null)) {
      for (const [name, value] of Object.entries(secretInput)) if (value) this.vault.set(connectorId, name, value);
    }
    const secretNames = this.vault.names(connectorId);
    const missingConfig = this.validateConfig(connector, config);
    const missingSecrets = this.validateSecrets(connector);
    const state = this.read();
    const existing = state.connections[connectorId];
    const before = existing?.state;
    const connection: ConnectionRecord = existing ?? {
      connection_id: `CONN-${connectorId}-${hash(this.options.projectId).slice(0, 8)}`,
      project_id: this.options.projectId,
      connector_id: connectorId,
      name: input.name ?? connector.name,
      state: 'NOT_CONFIGURED',
      config: {},
      secret_names: [],
      contract_version: connector.contract_version,
      created_at: this.now(),
      updated_at: this.now(),
      updated_by: actor,
      health_history: [],
      m25_adapter_id: connector.adapter_id,
    };
    connection.name = input.name ?? connection.name;
    connection.config = { ...connection.config, ...config };
    connection.secret_names = secretNames;
    connection.updated_at = this.now();
    connection.updated_by = actor;
    connection.state = missingConfig.length === 0 && missingSecrets.length === 0 ? 'CONFIGURED' : 'NOT_CONFIGURED';
    connection.error = missingConfig.length || missingSecrets.length
      ? `Faltan config: ${missingConfig.join(', ') || 'ninguna'}; secretos: ${missingSecrets.join(', ') || 'ninguno'}`
      : undefined;
    state.connections[connectorId] = connection;
    this.recordAudit(state, {
      actor, action: 'connection.configured', connector_id: connectorId,
      result: 'SUCCESS', reason: `Configuracion actualizada; estado ${connection.state}`,
      state_before: before, state_after: connection.state,
      evidence: [`config_keys=${Object.keys(connection.config).join(',')}`, `secret_names=${secretNames.join(',')}`],
    });
    this.write(state);
    return this.publicConnection(connection);
  }

  private async withRetry<T>(fn: () => Promise<T>): Promise<{ value: T; attempts: number; duration_ms: number }> {
    const started = Date.now();
    let lastError: unknown;
    for (let attempt = 1; attempt <= this.retries + 1; attempt += 1) {
      try {
        const value = await new Promise<T>((resolvePromise, rejectPromise) => {
          const timer = setTimeout(() => rejectPromise(new Error(`timeout ${this.timeoutMs}ms`)), this.timeoutMs);
          Promise.resolve(fn()).then(
            (result) => { clearTimeout(timer); resolvePromise(result); },
            (error) => { clearTimeout(timer); rejectPromise(error); },
          );
        });
        return { value, attempts: attempt, duration_ms: Date.now() - started };
      } catch (error) {
        lastError = error;
        if (attempt <= this.retries) await new Promise((r) => setTimeout(r, 50 * attempt));
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  async testConnection(connectorId: string, actor: string): Promise<ConnectionRecord> {
    const connector = this.connector(connectorId);
    const state = this.read();
    const connection = state.connections[connectorId];
    if (!connection) throw new EnterpriseIntegrationError('NOT_FOUND', `Conexion no registrada: ${connectorId}`, 404);
    if (connection.state === 'REVOKED') throw new EnterpriseIntegrationError('CONFLICT', 'Conexion revocada; configure una nueva', 409);
    const missingConfig = this.validateConfig(connector, connection.config);
    const missingSecrets = this.validateSecrets(connector);
    const before = connection.state;
    if (missingConfig.length || missingSecrets.length) {
      connection.state = 'BLOCKED';
      connection.error = `Faltan config: ${missingConfig.join(', ') || 'ninguna'}; secretos: ${missingSecrets.join(', ') || 'ninguno'}`;
      connection.updated_at = this.now();
      this.recordAudit(state, { actor, action: 'connection.test', connector_id: connectorId, result: 'DENIED', reason: connection.error, state_before: before, state_after: connection.state });
      this.write(state);
      return this.publicConnection(connection);
    }
    connection.state = 'CONNECTING';
    connection.updated_at = this.now();
    this.write(state);
    let result: ProbeResult;
    let attempts = 0;
    let duration = 0;
    let lastProbe: ProbeResult | undefined;
    const probeStarted = Date.now();
    try {
      const retried = await this.withRetry(async () => {
        attempts += 1;
        const probeResult = await this.probe(connector, connection.config, {
          hasSecret: (name) => this.vault.has(connectorId, name),
          secretNames: this.vault.names(connectorId), resolveSecret: (name) => this.vault.resolve(connectorId, name),
        });
        lastProbe = probeResult;
        if (!probeResult.success && !probeResult.blocked) throw new Error(probeResult.error ?? probeResult.observed);
        return probeResult;
      });
      result = retried.value;
      attempts = retried.attempts;
      duration = retried.duration_ms;
    } catch (error) {
      result = lastProbe ?? { success: false, verified: false, observed: 'Probe fallo', error: error instanceof Error ? error.message : String(error), evidence: [] };
      duration = Date.now() - probeStarted;
    }
    const afterState: EnterpriseState = result.blocked
      ? 'BLOCKED'
      : result.success && result.verified
        ? 'CONNECTED'
        : result.success && result.authenticated
          ? 'AUTHENTICATED'
          : result.success
            ? 'NOT_VERIFIED'
            : 'ERROR';
    const latest = this.read();
    const target = latest.connections[connectorId];
    target.state = afterState;
    target.error = result.error;
    target.updated_at = this.now();
    target.last_probe = {
      at: this.now(), success: result.success, authenticated: result.authenticated, verified: result.verified,
      observed: result.observed, evidence: result.evidence, error: result.error,
      attempts, duration_ms: duration,
    };
    target.health_history.push({ at: this.now(), state: afterState, observed: result.observed, evidence: result.evidence });
    this.recordAudit(latest, {
      actor, action: 'connection.test', connector_id: connectorId,
      result: result.success ? 'SUCCESS' : 'ERROR',
      reason: result.success ? (result.verified ? 'Conexion verificada' : 'Alcanzable, autenticacion NO verificada') : (result.error ?? 'Probe fallo'),
      state_before: before, state_after: afterState, evidence: result.evidence,
    });
    this.write(latest);
    return this.publicConnection(target);
  }

  async healthCheck(connectorId: string, actor: string): Promise<ConnectionRecord> {
    const connector = this.connector(connectorId);
    const state = this.read();
    const connection = state.connections[connectorId];
    if (!connection) throw new EnterpriseIntegrationError('NOT_FOUND', `Conexion no registrada: ${connectorId}`, 404);
    if (connection.state === 'REVOKED') return this.publicConnection(connection);
    const result = await this.probe(connector, connection.config, {
      hasSecret: (name) => this.vault.has(connectorId, name),
      secretNames: this.vault.names(connectorId), resolveSecret: (name) => this.vault.resolve(connectorId, name),
    }).catch((error): ProbeResult => ({ success: false, verified: false, observed: 'Health check fallo', error: error instanceof Error ? error.message : String(error), evidence: [] }));
    const latest = this.read();
    const target = latest.connections[connectorId];
    const previous = target.state;
    target.state = !result.success
      ? previous === 'CONNECTED' || previous === 'DEGRADED' ? 'DEGRADED' : 'ERROR'
      : result.verified ? 'CONNECTED' : 'NOT_VERIFIED';
    target.updated_at = this.now();
    target.health_history.push({ at: this.now(), state: target.state, observed: result.observed, evidence: result.evidence });
    if (target.health_history.length > 100) target.health_history = target.health_history.slice(-100);
    this.recordAudit(latest, {
      actor, action: 'connection.health_check', connector_id: connectorId,
      result: result.success ? 'SUCCESS' : 'ERROR', reason: result.observed,
      state_before: previous, state_after: target.state, evidence: result.evidence,
    });
    this.write(latest);
    return this.publicConnection(target);
  }

  disable(connectorId: string, actor: string, reason: string): ConnectionRecord {
    return this.transition(connectorId, actor, 'DISCONNECTED', 'connection.disabled', reason);
  }

  revoke(connectorId: string, actor: string, reason: string): ConnectionRecord {
    const deleted = this.vault.deleteAll(connectorId);
    const record = this.transition(connectorId, actor, 'REVOKED', 'connection.revoked', `${reason}; secretos eliminados: ${deleted.join(', ') || 'ninguno'}`);
    return record;
  }

  private transition(connectorId: string, actor: string, state: EnterpriseState, action: string, reason: string): ConnectionRecord {
    const data = this.read();
    const connection = data.connections[connectorId];
    if (!connection) throw new EnterpriseIntegrationError('NOT_FOUND', `Conexion no registrada: ${connectorId}`, 404);
    const before = connection.state;
    connection.state = state;
    connection.updated_at = this.now();
    connection.updated_by = actor;
    connection.secret_names = this.vault.names(connectorId);
    this.recordAudit(data, { actor, action, connector_id: connectorId, result: 'SUCCESS', reason, state_before: before, state_after: state });
    this.write(data);
    return this.publicConnection(connection);
  }

  audit(connectorId?: string, limit = 100): IntegrationAuditEvent[] {
    return this.read().audit
      .filter((event) => !connectorId || event.connector_id === connectorId)
      .slice(-Math.max(1, Math.min(1000, limit)));
  }

  keyManagementStatus(): Record<string, unknown> {
    return {
      provider: this.keyProvider.provider_id,
      external_kms: this.keyProvider.external,
      health: this.keyProvider.health(),
      versions: this.keyProvider.listVersions(),
      encrypted_secret_count: this.vault.count(),
      envelope: this.vault.envelope().health(),
      note_envelope: 'Escrituras v2 con DEK por secreto envuelta por la KEK versionada; lectura v1/v2; rotacion por re-envoltura (migra v1). El modo KMS externo (KmsCliBackend) no esta verificado en este entorno.',
      note: this.keyProvider.external
        ? 'Proveedor externo inyectado; su disponibilidad real depende del servicio.'
        : 'Proveedor local de referencia. KMS/HSM externo NO VERIFICADO.',
    };
  }

  /**
   * M-43: revocacion de una version de clave. Falla si todavia cifra secretos
   * (hay que rotar antes, lo que re-cifra todo) o si es la unica activa.
   */
  revokeKeyVersion(version: number, actor: string): Record<string, unknown> {
    if (!Number.isInteger(version) || version < 1) {
      throw new EnterpriseIntegrationError('VALIDATION_ERROR', 'version debe ser un entero >= 1', 400);
    }
    const referenced = this.vault.countByVersion(version);
    if (referenced > 0) {
      throw new EnterpriseIntegrationError(
        'CONFLICT',
        `La clave v${version} todavia cifra ${referenced} secreto(s); rote las claves primero`,
        409,
        { version, referenced },
      );
    }
    let revoked;
    try {
      revoked = this.keyProvider.revoke(version, actor);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const code = (error as { code?: string })?.code;
      if (code === 'KEY_NOT_FOUND') throw new EnterpriseIntegrationError('NOT_FOUND', message, 404);
      if (code === 'CONFLICT') throw new EnterpriseIntegrationError('CONFLICT', message, 409);
      throw new EnterpriseIntegrationError('BLOCKED', message, 503);
    }
    const state = this.read();
    this.recordAudit(state, {
      actor, action: 'keys.revoked', connector_id: 'ALL', result: 'SUCCESS',
      reason: `Clave v${version} revocada (sin secretos referenciados)`,
      evidence: [`version=v${version}`, `provider=${this.keyProvider.provider_id}`],
    });
    this.write(state);
    return { revoked, provider: this.keyProvider.provider_id, referenced_secrets: referenced };
  }

  rotateIntegrationKeys(actor: string): Record<string, unknown> {
    const rotated = this.keyProvider.rotate(actor);
    const migrated = this.vault.reencryptAll();
    const state = this.read();
    this.recordAudit(state, {
      actor, action: 'keys.rotated', connector_id: 'ALL', result: 'SUCCESS',
      reason: `Rotacion v${rotated.from} -> v${rotated.to}; ${migrated.reencrypted} secreto(s) re-cifrados`,
      evidence: [`from=v${rotated.from}`, `to=v${rotated.to}`, `reencrypted=${migrated.reencrypted}`],
    });
    this.write(state);
    return { ...rotated, ...migrated, provider: this.keyProvider.provider_id };
  }

  m25Status(connectorId: string): Record<string, unknown> | null {
    const connector = this.connector(connectorId);
    if (!connector.adapter_id) return null;
    const connection = this.read().connections[connectorId];
    const status = this.options.integrations.getStatus(connector.adapter_id, this.options.projectId, connection?.config ?? {});
    return {
      adapter_id: status.adapter_id, state: status.state,
      missing_config: status.missing_config, missing_credentials: status.missing_credentials,
      note: 'Estado M-25; CONFIGURED/AUTHENTICATED no equivale a conexion Enterprise verificada.',
    };
  }

  private async defaultProbe(
    connector: EnterpriseConnector,
    config: Record<string, unknown>,
    context?: { hasSecret: (name: string) => boolean; resolveSecret?: (name: string) => string | null },
  ): Promise<ProbeResult> {
    const missingConfig = this.validateConfig(connector, config);
    const missingSecrets = this.validateSecrets(connector);
    if (missingConfig.length || missingSecrets.length) {
      return { success: false, verified: false, blocked: true, observed: 'Configuracion o credenciales incompletas', error: `Faltan config: ${missingConfig.join(', ') || 'ninguna'}; secretos: ${missingSecrets.join(', ') || 'ninguno'}`, evidence: [] };
    }
    if (connector.family === 'DATABASE') {
      const host = String(config.host ?? '');
      const port = Number(config.port);
      if (!host || !Number.isInteger(port)) return { success: false, verified: false, observed: 'Host/puerto invalidos', error: 'host y port son obligatorios', evidence: [] };
      // TCP (bases de datos): el destino es host:puerto configurado por el
      // operador; el guard SSRF aplica a URLs HTTP (ver abajo). Un destino
      // inalcanzable se reporta como ERROR con intentos, nunca como PASS.
      return await tcpProbe(host, port, this.timeoutMs);
    }
    if (connector.family === 'GITHUB') {
      return { success: true, verified: false, observed: 'Provider GitHub local disponible; ejecucion remota no verificada', evidence: ['.github/workflows/ci.yml'] };
    }
    const url = String(config.base_url ?? config.url ?? config.server_url ?? '');
    if (!url) return { success: false, verified: false, observed: 'URL no configurada', error: 'base_url/url es obligatorio para el probe', evidence: [] };
    let parsed: URL;
    try {
      parsed = assertSafeConnectorUrl(url);
    } catch (error) {
      return { success: false, verified: false, blocked: true, observed: 'Destino no permitido (SSRF guard)', error: error instanceof Error ? error.message : String(error), evidence: [] };
    }
    const resolveSecret = context?.resolveSecret ?? (() => null);
    if (connector.family === 'CLOUDWATCH') {
      const accessKeyId = resolveSecret('CLOUDWATCH_ACCESS_KEY');
      const secretAccessKey = resolveSecret('CLOUDWATCH_SECRET_KEY');
      const sessionToken = resolveSecret('CLOUDWATCH_SESSION_TOKEN');
      if (!accessKeyId || !secretAccessKey) {
        return { success: false, verified: false, blocked: true, observed: 'Credenciales CloudWatch incompletas (se requiere access key + secret para SigV4)', error: 'Faltan CLOUDWATCH_ACCESS_KEY/CLOUDWATCH_SECRET_KEY en el vault', evidence: [] };
      }
      const region = String(config.region ?? 'us-east-1');
      const signed = signCloudWatchRequest({
        url: parsed.toString(),
        region,
        accessKeyId,
        secretAccessKey,
        sessionToken,
      });
      return await httpProbe(parsed.toString(), this.timeoutMs, {
        headers: { ...signed, accept: 'application/json' },
        authenticated: true,
      });
    }
    const headers = authHeadersForConnector(connector.family, resolveSecret);
    const hasAuthHeader = Object.keys(headers).some((h) => !['accept'].includes(h.toLowerCase()) && h.toLowerCase() !== 'x-amz-access-key-id');
    return await httpProbe(parsed.toString(), this.timeoutMs, { headers, authenticated: hasAuthHeader });
  }
}
