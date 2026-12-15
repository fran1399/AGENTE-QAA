/**
 * M-30 - Proveedores de pipeline (GitHub, GitLab y local).
 *
 * La verificacion de origen es local (HMAC SHA-256 / token) y nunca realiza
 * llamadas de red. Ningun proveedor remoto se declara VERIFIED_REMOTE sin una
 * ejecucion remota comprobada; por defecto quedan CONFIGURED o PREPARED.
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import type { ChangedFile } from '../selection/selection-base.js';
import {
  PIPELINE_EVENT_TYPES,
  type PipelineEventNormalization,
  type PipelineEventType,
  type PipelineOriginVerification,
  type PipelineProvider,
  type PipelineProviderDescriptor,
  type PipelineProviderId,
  type PipelineRawEvent,
  type PipelineRequestedAction,
  uniqueStrings,
} from './pipeline-contracts.js';

type Headers = Record<string, string | undefined>;

interface ProviderSecretOptions {
  webhookSecret?: string;
  secretEnvVar?: string;
  readiness?: PipelineProviderDescriptor['readiness'];
}

function now(): string {
  return new Date().toISOString();
}

function header(headers: Headers | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

function payloadObject(raw: PipelineRawEvent): Record<string, unknown> {
  if (raw.payload && typeof raw.payload === 'object') return raw.payload as Record<string, unknown>;
  const text = raw.body ?? (typeof raw.payload === 'string' ? raw.payload : '');
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function bodyText(raw: PipelineRawEvent): string {
  if (typeof raw.body === 'string') return raw.body;
  if (typeof raw.payload === 'string') return raw.payload;
  if (raw.payload && typeof raw.payload === 'object') return JSON.stringify(raw.payload);
  return '';
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function parseChangedFiles(value: unknown): ChangedFile[] {
  const out: ChangedFile[] = [];
  for (const item of arr(value)) {
    if (typeof item === 'string' && item.length > 0) {
      out.push({ path: item, change_type: 'modified' });
      continue;
    }
    const obj = record(item);
    const path = str(obj.path) ?? str(obj.filename) ?? str(obj.file);
    if (!path) continue;
    const rawType = str(obj.change_type) ?? str(obj.status) ?? 'modified';
    const normalized = rawType.toLowerCase();
    const change_type = normalized === 'added' || normalized === 'a' || normalized === 'created'
      ? 'added'
      : normalized === 'removed' || normalized === 'deleted' || normalized === 'd'
        ? 'deleted'
        : normalized === 'renamed' || normalized === 'r'
          ? 'renamed'
          : 'modified';
    out.push({ path, change_type });
  }
  return dedupeChanges(out);
}

function dedupeChanges(files: ChangedFile[]): ChangedFile[] {
  const byPath = new Map<string, ChangedFile>();
  for (const file of files) {
    if (!byPath.has(file.path)) byPath.set(file.path, file);
  }
  return [...byPath.values()];
}

function githubChangedFiles(payload: Record<string, unknown>): ChangedFile[] {
  const clientPayload = record(payload.client_payload);
  const inputs = record(payload.inputs);
  const explicit = [
    ...arr(clientPayload.changed_files),
    ...arr(inputs.changed_files),
    ...arr(payload.changed_files),
  ];
  const fromExplicit = parseChangedFiles(explicit);
  if (fromExplicit.length > 0) return fromExplicit;

  const files: ChangedFile[] = [];
  for (const commit of arr(payload.commits)) {
    const c = record(commit);
    for (const p of arr(c.added)) files.push({ path: String(p), change_type: 'added' });
    for (const p of arr(c.modified)) files.push({ path: String(p), change_type: 'modified' });
    for (const p of arr(c.removed)) files.push({ path: String(p), change_type: 'deleted' });
  }
  return dedupeChanges(files);
}

function requestedActions(value: unknown): PipelineRequestedAction[] {
  const values = typeof value === 'string' ? [value] : arr(value).map((v) => String(v));
  const out: PipelineRequestedAction[] = [];
  for (const raw of values) {
    const v = raw.trim().toUpperCase();
    if (v === 'SMOKE' || v === 'RUN_SMOKE') out.push('RUN_SMOKE');
    else if (v === 'REGRESSION' || v === 'RUN_REGRESSION') out.push('RUN_REGRESSION');
    else if (v === 'FULL' || v === 'RUN_FULL') out.push('RUN_FULL');
    else if (v === 'MATRIX' || v === 'RUN_MATRIX') out.push('RUN_MATRIX');
    else if (v === 'API' || v === 'RUN_API') out.push('RUN_API');
    else if (v === 'A11Y' || v === 'ACCESSIBILITY' || v === 'RUN_ACCESSIBILITY') out.push('RUN_ACCESSIBILITY');
    else if (v === 'VISUAL' || v === 'RUN_VISUAL') out.push('RUN_VISUAL');
  }
  return uniqueStrings(out) as PipelineRequestedAction[];
}

function normalizeEventType(value: string | undefined, payload: Record<string, unknown>): PipelineEventType {
  const raw = (value ?? '').trim().toLowerCase();
  if (raw === 'push') return 'PUSH';
  if (raw === 'pull_request' || raw === 'merge_request') return 'PULL_REQUEST';
  if (raw === 'branch_update' || raw === 'branch') return 'BRANCH_UPDATE';
  if (raw === 'files_changed' || raw === 'changes') return 'FILES_CHANGED';
  if (raw === 'pipeline_started') return 'PIPELINE_STARTED';
  if (raw === 'pipeline_completed' || raw === 'workflow_run') return 'PIPELINE_COMPLETED';
  if (raw === 'schedule' || raw === 'scheduled') return 'SCHEDULE';
  if (raw === 'regression_request') return 'REGRESSION_REQUEST';
  if (raw === 'smoke_request') return 'SMOKE_REQUEST';
  if (raw === 'workflow_dispatch' || raw === 'repository_dispatch') {
    const action = normalizeEventType(str(record(payload.client_payload).qa_action) ?? str(record(payload.inputs).qa_action), payload);
    return action;
  }
  const requested = requestedActions(record(payload.client_payload).qa_action ?? record(payload.inputs).qa_action);
  if (requested.includes('RUN_FULL') || requested.includes('RUN_MATRIX')) return 'REGRESSION_REQUEST';
  if (requested.includes('RUN_SMOKE')) return 'SMOKE_REQUEST';
  return 'FILES_CHANGED';
}

function signatureFrom(raw: PipelineRawEvent): string | undefined {
  return header(raw.headers, 'x-hub-signature-256')
    ?? header(raw.headers, 'x-github-signature-256')
    ?? header(raw.headers, 'x-gitlab-token');
}

function secureEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

function verifyHmac(raw: PipelineRawEvent, secret: string | undefined): PipelineOriginVerification {
  if (!secret) {
    return {
      verified: false,
      method: 'HMAC_SHA256',
      reason: 'Webhook secret no configurado; el evento no puede verificarse',
      checked_at: now(),
    };
  }
  const headerValue = header(raw.headers, 'x-hub-signature-256') ?? header(raw.headers, 'x-github-signature-256');
  if (!headerValue) {
    return {
      verified: false,
      method: 'HMAC_SHA256',
      reason: 'Falta la cabecera x-hub-signature-256',
      checked_at: now(),
    };
  }
  const body = bodyText(raw);
  if (!body) {
    return {
      verified: false,
      method: 'HMAC_SHA256',
      reason: 'Falta el cuerpo crudo; no se puede verificar la firma',
      checked_at: now(),
    };
  }
  const expected = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
  const valid = secureEqual(headerValue.toLowerCase(), expected.toLowerCase());
  return {
    verified: valid,
    method: 'HMAC_SHA256',
    reason: valid ? 'Firma HMAC SHA-256 valida' : 'Firma HMAC SHA-256 invalida',
    checked_at: now(),
  };
}

function verifyToken(raw: PipelineRawEvent, secret: string | undefined): PipelineOriginVerification {
  if (!secret) {
    return {
      verified: false,
      method: 'TOKEN',
      reason: 'Token de webhook no configurado; el evento no puede verificarse',
      checked_at: now(),
    };
  }
  const token = header(raw.headers, 'x-gitlab-token') ?? signatureFrom(raw);
  if (!token) {
    return {
      verified: false,
      method: 'TOKEN',
      reason: 'Falta la cabecera x-gitlab-token',
      checked_at: now(),
    };
  }
  const valid = secureEqual(token, secret);
  return {
    verified: valid,
    method: 'TOKEN',
    reason: valid ? 'Token de webhook valido' : 'Token de webhook invalido',
    checked_at: now(),
  };
}

export class GitHubPipelineProvider implements PipelineProvider {
  readonly provider_id = 'github' as const;
  private readonly secret?: string;
  private readonly readiness: PipelineProviderDescriptor['readiness'];

  constructor(options: ProviderSecretOptions = {}) {
    this.secret = options.webhookSecret ?? (options.secretEnvVar ? process.env[options.secretEnvVar] : undefined);
    this.readiness = options.readiness ?? (this.secret ? 'CONFIGURED' : 'PREPARED');
  }

  descriptor(): PipelineProviderDescriptor {
    return {
      provider_id: 'github',
      display_name: 'GitHub Actions / Webhooks',
      readiness: this.readiness,
      verified_remote: false,
      supported_events: [...PIPELINE_EVENT_TYPES],
      capabilities: ['webhook_receive', 'hmac_sha256', 'normalize_push', 'normalize_pull_request', 'normalize_dispatch'],
      credential_env_vars: ['GITHUB_WEBHOOK_SECRET'],
      required_config: ['repository', 'delivery_id', 'x-hub-signature-256'],
      notes: 'Verificacion local implementada. Ejecucion remota NO VERIFICADA sin run/URL/artefactos.',
    };
  }

  verifyOrigin(raw: PipelineRawEvent): PipelineOriginVerification {
    return verifyHmac(raw, this.secret);
  }

  normalize(raw: PipelineRawEvent): PipelineEventNormalization {
    const payload = payloadObject(raw);
    const h = raw.headers;
    const deliveryId = raw.delivery_id
      ?? header(h, 'x-github-delivery')
      ?? str(payload.delivery_id)
      ?? createHash('sha256').update(bodyText(raw)).digest('hex').slice(0, 24);
    const repo = record(payload.repository);
    const repository = str(repo.full_name) ?? str(payload.repository) ?? 'unknown/repository';
    const pr = record(payload.pull_request);
    const prHead = record(pr.head);
    const prBase = record(pr.base);
    const headSha = str(payload.after) ?? str(payload.sha) ?? str(prHead.sha) ?? str(record(payload.workflow_run).head_sha) ?? null;
    const ref = str(payload.ref) ?? (str(prHead.ref) ? `refs/heads/${str(prHead.ref)}` : null);
    const baseRef = str(prBase.ref) ? `refs/heads/${str(prBase.ref)}` : null;
    const eventType = normalizeEventType(header(h, 'x-github-event') ?? raw.event_type, payload);
    const sender = record(payload.sender);
    const clientPayload = record(payload.client_payload);
    const inputs = record(payload.inputs);
    const explicitProject = str(clientPayload.project_id) ?? str(inputs.project_id) ?? str(payload.project_id);
    const actions = requestedActions(clientPayload.qa_action ?? inputs.qa_action ?? clientPayload.action ?? payload.requested_actions);
    const pullRequest = pr.number !== undefined
      ? {
        number: number(pr.number) ?? 0,
        title: str(pr.title) ?? '',
        url: str(pr.html_url) ?? '',
        author: str(record(pr.user).login) ?? '',
        head_ref: str(prHead.ref) ?? '',
        base_ref: str(prBase.ref) ?? '',
        head_sha: str(prHead.sha) ?? '',
      }
      : undefined;
    return {
      event_id: `GH-${deliveryId}`,
      delivery_id: deliveryId,
      event_type: eventType,
      project_id: explicitProject,
      repository,
      ref,
      base_ref: baseRef,
      head_sha: headSha,
      actor: str(sender.login) ?? str(record(payload.pusher).name) ?? 'unknown',
      requested_actions: actions,
      changed_files: githubChangedFiles(payload),
      pull_request: pullRequest,
      metadata: {
        workflow: str(payload.workflow) ?? null,
        action: str(payload.action) ?? null,
        pr_number: pullRequest?.number ?? null,
        pr_title: pullRequest?.title ?? null,
        pr_url: pullRequest?.url ?? null,
        commit_message: str(record(arr(payload.commits)[0]).message) ?? null,
        requested_policy: str(clientPayload.policy_id) ?? str(inputs.policy_id) ?? null,
        raw_payload_hash: createHash('sha256').update(bodyText(raw)).digest('hex'),
      },
      warnings: [],
    };
  }
}

export class GitLabPipelineProvider implements PipelineProvider {
  readonly provider_id = 'gitlab' as const;
  private readonly secret?: string;
  private readonly readiness: PipelineProviderDescriptor['readiness'];

  constructor(options: ProviderSecretOptions = {}) {
    this.secret = options.webhookSecret ?? (options.secretEnvVar ? process.env[options.secretEnvVar] : undefined);
    this.readiness = options.readiness ?? (this.secret ? 'CONFIGURED' : 'PREPARED');
  }

  descriptor(): PipelineProviderDescriptor {
    return {
      provider_id: 'gitlab',
      display_name: 'GitLab CI / Webhooks',
      readiness: this.readiness,
      verified_remote: false,
      supported_events: ['PUSH', 'PULL_REQUEST', 'BRANCH_UPDATE', 'PIPELINE_STARTED', 'PIPELINE_COMPLETED', 'REGRESSION_REQUEST', 'SMOKE_REQUEST', 'SCHEDULE'],
      capabilities: ['webhook_receive', 'token_verification', 'normalize_push', 'normalize_merge_request'],
      credential_env_vars: ['GITLAB_WEBHOOK_TOKEN'],
      required_config: ['project.path_with_namespace', 'x-gitlab-token'],
      notes: 'Arquitectura preparada y verificacion de token local. Integracion remota NO VERIFICADA.',
    };
  }

  verifyOrigin(raw: PipelineRawEvent): PipelineOriginVerification {
    return verifyToken(raw, this.secret);
  }

  normalize(raw: PipelineRawEvent): PipelineEventNormalization {
    const payload = payloadObject(raw);
    const h = raw.headers;
    const objectKind = str(payload.object_kind) ?? header(h, 'x-gitlab-event') ?? raw.event_type ?? 'push';
    const project = record(payload.project);
    const repository = str(project.path_with_namespace) ?? str(payload.repository) ?? 'unknown/repository';
    const attrs = record(payload.object_attributes);
    const deliveryId = raw.delivery_id
      ?? header(h, 'x-gitlab-event-uuid')
      ?? str(attrs.id)
      ?? createHash('sha256').update(bodyText(raw)).digest('hex').slice(0, 24);
    const mergeRequest = String(objectKind).toLowerCase().includes('merge_request');
    const kind = mergeRequest
      ? 'PULL_REQUEST'
      : String(objectKind).toLowerCase() === 'pipeline'
        ? (str(attrs.status) === 'running' ? 'PIPELINE_STARTED' : 'PIPELINE_COMPLETED')
        : normalizeEventType(objectKind, payload);
    const headSha = str(payload.after) ?? str(payload.checkout_sha) ?? str(attrs.sha) ?? str(record(attrs.last_commit).id) ?? null;
    const ref = str(payload.ref) ?? (str(attrs.source_branch) ? `refs/heads/${str(attrs.source_branch)}` : null);
    const files: ChangedFile[] = [];
    for (const commit of arr(payload.commits)) {
      const c = record(commit);
      [...arr(c.added)].forEach((p) => files.push({ path: String(p), change_type: 'added' }));
      [...arr(c.modified)].forEach((p) => files.push({ path: String(p), change_type: 'modified' }));
      [...arr(c.removed)].forEach((p) => files.push({ path: String(p), change_type: 'deleted' }));
    }
    const explicitProject = str(payload.project_id) ?? str(attrs.project_id);
    const actions = requestedActions(payload.qa_action ?? attrs.qa_action ?? payload.requested_actions);
    const pullRequest = mergeRequest
      ? {
        number: number(attrs.iid) ?? 0,
        title: str(attrs.title) ?? '',
        url: str(attrs.url) ?? '',
        author: str(record(attrs.author).name) ?? '',
        head_ref: str(attrs.source_branch) ?? '',
        base_ref: str(attrs.target_branch) ?? '',
        head_sha: str(record(attrs.last_commit).id) ?? '',
      }
      : undefined;
    return {
      event_id: `GL-${deliveryId}`,
      delivery_id: deliveryId,
      event_type: kind,
      project_id: explicitProject,
      repository,
      ref,
      base_ref: str(attrs.target_branch) ? `refs/heads/${str(attrs.target_branch)}` : null,
      head_sha: headSha,
      actor: str(payload.user_username) ?? str(record(payload.user).username) ?? str(record(attrs.author).name) ?? 'unknown',
      requested_actions: actions,
      changed_files: dedupeChanges(files),
      pull_request: pullRequest,
      metadata: {
        object_kind: objectKind,
        pipeline_status: str(attrs.status) ?? null,
        mr_iid: pullRequest?.number ?? null,
        requested_policy: str(payload.policy_id) ?? str(attrs.policy_id) ?? null,
        raw_payload_hash: createHash('sha256').update(bodyText(raw)).digest('hex'),
      },
      warnings: mergeRequest ? ['GitLab MR payload no incluye lista de archivos; se usara fallback conservador/git diff'] : [],
    };
  }
}

export interface LocalProviderOptions {
  allowUnsignedLocal?: boolean;
  readiness?: PipelineProviderDescriptor['readiness'];
}

/**
 * Proveedor local explicito para CLI/E2E. Solo acepta eventos cuando el
 * llamador habilita `allowUnsignedLocal`; no representa una integracion remota.
 */
export class LocalPipelineProvider implements PipelineProvider {
  readonly provider_id = 'local' as const;
  private readonly allow: boolean;
  private readonly readiness: PipelineProviderDescriptor['readiness'];

  constructor(options: LocalProviderOptions = {}) {
    this.allow = options.allowUnsignedLocal === true;
    this.readiness = options.readiness ?? (this.allow ? 'READY_LOCAL' : 'BLOCKED');
  }

  descriptor(): PipelineProviderDescriptor {
    return {
      provider_id: 'local',
      display_name: 'Evento local controlado',
      readiness: this.readiness,
      verified_remote: false,
      supported_events: [...PIPELINE_EVENT_TYPES],
      capabilities: ['local_event', 'normalize_explicit_event'],
      credential_env_vars: [],
      required_config: ['allowUnsignedLocal=true'],
      notes: 'Uso local/CLI. No es un webhook remoto ni una integracion de produccion.',
    };
  }

  verifyOrigin(raw: PipelineRawEvent): PipelineOriginVerification {
    const trusted = record(raw.payload).trusted !== false;
    const verified = this.allow && trusted;
    return {
      verified,
      method: 'LOCAL',
      reason: verified
        ? 'Evento local aceptado por configuracion explicita (allowUnsignedLocal)'
        : this.allow
          ? 'El payload local se declaro no confiable (trusted=false)'
          : 'Eventos locales no permitidos; habilite allowUnsignedLocal explicitamente',
      checked_at: now(),
    };
  }

  normalize(raw: PipelineRawEvent): PipelineEventNormalization {
    const payload = payloadObject(raw);
    const eventTypeRaw = str(payload.event_type) ?? raw.event_type ?? 'SMOKE_REQUEST';
    const eventType = normalizeEventType(eventTypeRaw, payload);
    const deliveryId = raw.delivery_id
      ?? str(payload.delivery_id)
      ?? createHash('sha256').update(bodyText(raw)).digest('hex').slice(0, 24);
    const pullRequestRaw = record(payload.pull_request);
    const pullRequest = Object.keys(pullRequestRaw).length > 0
      ? {
        number: number(pullRequestRaw.number) ?? 0,
        title: str(pullRequestRaw.title) ?? '',
        url: str(pullRequestRaw.url) ?? '',
        author: str(pullRequestRaw.author) ?? '',
        head_ref: str(pullRequestRaw.head_ref) ?? '',
        base_ref: str(pullRequestRaw.base_ref) ?? '',
        head_sha: str(pullRequestRaw.head_sha) ?? '',
      }
      : undefined;
    return {
      event_id: str(payload.event_id) ?? `LOCAL-${deliveryId}`,
      delivery_id: deliveryId,
      event_type: eventType,
      project_id: str(payload.project_id),
      repository: str(payload.repository) ?? 'local/repository',
      ref: str(payload.ref) ?? null,
      base_ref: str(payload.base_ref) ?? null,
      head_sha: str(payload.head_sha) ?? null,
      actor: str(payload.actor) ?? 'local-user',
      requested_actions: requestedActions(payload.requested_actions ?? payload.qa_action),
      changed_files: parseChangedFiles(payload.changed_files),
      pull_request: pullRequest,
      metadata: {
        ...record(payload.metadata),
        raw_payload_hash: createHash('sha256').update(bodyText(raw)).digest('hex'),
      },
      warnings: [],
    };
  }
}

export interface PipelineProviderOptions {
  github?: ProviderSecretOptions & { allowUnsignedLocal?: boolean };
  gitlab?: ProviderSecretOptions;
  local?: LocalProviderOptions;
}

export function createPipelineProviders(options: PipelineProviderOptions = {}): Map<PipelineProviderId, PipelineProvider> {
  const providers = new Map<PipelineProviderId, PipelineProvider>();
  providers.set('github', new GitHubPipelineProvider(options.github));
  providers.set('gitlab', new GitLabPipelineProvider(options.gitlab));
  providers.set('local', new LocalPipelineProvider(options.local));
  return providers;
}

export function providerDescriptors(providers: Map<PipelineProviderId, PipelineProvider>): PipelineProviderDescriptor[] {
  return [...providers.values()].map((p) => p.descriptor());
}
