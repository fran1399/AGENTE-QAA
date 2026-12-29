/**
 * M-58 - Persistencia de conversaciones del Asistente IA.
 *
 * Guarda el historial por proyecto en `<dataRoot>/assistant/conversations.json`.
 * Cada conversacion queda ligada a project_id + organization_id + user_id y
 * solo se devuelve a su dueño dentro del mismo tenant. No almacena tokens,
 * credenciales ni secretos: el token de sesion nunca llega a este store.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export type AssistantMessageRole = 'user' | 'assistant';
export type AssistantMessageStatus = 'processing' | 'done' | 'error';
export type AssistantJobKind = 'mission' | 'task';

export interface AssistantMessage {
  message_id: string;
  role: AssistantMessageRole;
  text: string;
  created_at: string;
  updated_at: string;
  status: AssistantMessageStatus;
  target_label?: string;
  job_kind?: AssistantJobKind;
  job_id?: string;
  error_text?: string;
}

export interface AssistantConversation {
  conversation_id: string;
  project_id: string;
  organization_id: string | null;
  user_id: string;
  title: string;
  created_at: string;
  updated_at: string;
  messages: AssistantMessage[];
}

export interface AssistantConversationSummary {
  conversation_id: string;
  project_id: string;
  title: string;
  created_at: string;
  updated_at: string;
  message_count: number;
  last_message_preview: string | null;
  last_message_role: AssistantMessageRole | null;
  last_job_kind: AssistantJobKind | null;
  last_job_id: string | null;
}

export interface AssistantScope {
  project_id: string;
  organization_id: string | null;
  user_id: string;
}

interface AssistantState {
  schema_version: 1;
  conversations: AssistantConversation[];
  updated_at: string;
}

interface AssistantStateFileOptions {
  /** Directorio donde se persiste `conversations.json` (normalmente <dataRoot>/assistant). */
  rootDir: string;
  now?: () => string;
}

export class AssistantConversationError extends Error {
  constructor(
    readonly code: 'VALIDATION_ERROR' | 'NOT_FOUND' | 'CONFLICT' | 'FORBIDDEN',
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AssistantConversationError';
  }
}

const MAX_TITLE = 160;
const MAX_TEXT = 20_000;
const MAX_TARGET_LABEL = 200;
const MAX_ERROR_TEXT = 1000;
const MAX_MESSAGES = 500;
const MAX_CONVERSATIONS_PER_SCOPE = 200;
const MAX_PREVIOUS_REQUESTS = 5;

function cleanNullable(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function cleanTitle(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, MAX_TITLE);
}

export class AssistantConversationStore {
  private readonly filePath: string;
  private readonly now: () => string;

  constructor(options: AssistantStateFileOptions) {
    this.filePath = join(options.rootDir, 'conversations.json');
    this.now = options.now ?? (() => new Date().toISOString());
  }

  // ---------------------------------------------------------------------------
  // API publica
  // ---------------------------------------------------------------------------

  list(scope: AssistantScope): AssistantConversationSummary[] {
    const state = this.read();
    return state.conversations
      .filter((conversation) => this.matchesScope(conversation, scope))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at) || a.conversation_id.localeCompare(b.conversation_id))
      .map((conversation) => this.summary(conversation));
  }

  create(scope: AssistantScope, input: { title?: string } = {}): AssistantConversation {
    this.assertScope(scope);
    const state = this.read();
    const scopedCount = state.conversations.filter((conversation) => this.matchesScope(conversation, scope)).length;
    if (scopedCount >= MAX_CONVERSATIONS_PER_SCOPE) {
      throw new AssistantConversationError(
        'CONFLICT',
        `Limite de ${MAX_CONVERSATIONS_PER_SCOPE} conversaciones alcanzado para este usuario en el proyecto`,
        409,
      );
    }
    const at = this.now();
    const conversation: AssistantConversation = {
      conversation_id: `CONV-${randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()}`,
      project_id: scope.project_id,
      organization_id: scope.organization_id,
      user_id: scope.user_id,
      title: cleanTitle(input.title, 'Nueva conversación'),
      created_at: at,
      updated_at: at,
      messages: [],
    };
    state.conversations.push(conversation);
    state.updated_at = at;
    this.write(state);
    return structuredClone(conversation);
  }

  get(scope: AssistantScope, conversationId: string): AssistantConversation {
    this.assertScope(scope);
    const state = this.read();
    const conversation = state.conversations.find((item) => item.conversation_id === conversationId);
    // No distinguir entre inexistente y ajeno: evita enumeracion entre usuarios/orgs.
    if (!conversation || !this.matchesScope(conversation, scope)) {
      throw new AssistantConversationError('NOT_FOUND', 'Conversacion no encontrada', 404);
    }
    return structuredClone(conversation);
  }

  appendMessage(
    scope: AssistantScope,
    conversationId: string,
    input: {
      role: AssistantMessageRole;
      text: string;
      status?: AssistantMessageStatus;
      target_label?: string;
      job_kind?: AssistantJobKind;
      job_id?: string;
      error_text?: string;
    },
  ): { conversation: AssistantConversation; message: AssistantMessage; context: { conversation_id: string; previous_requests: string[] } } {
    this.assertScope(scope);
    const state = this.read();
    const conversation = state.conversations.find((item) => item.conversation_id === conversationId);
    if (!conversation || !this.matchesScope(conversation, scope)) {
      throw new AssistantConversationError('NOT_FOUND', 'Conversacion no encontrada', 404);
    }
    if (conversation.messages.length >= MAX_MESSAGES) {
      throw new AssistantConversationError('CONFLICT', `La conversacion alcanzo el maximo de ${MAX_MESSAGES} mensajes`, 409);
    }
    const role = input.role;
    if (role !== 'user' && role !== 'assistant') {
      throw new AssistantConversationError('VALIDATION_ERROR', 'role debe ser user o assistant', 400);
    }
    if (typeof input.text !== 'string' || input.text.trim().length === 0 || input.text.length > MAX_TEXT) {
      throw new AssistantConversationError('VALIDATION_ERROR', `text es obligatorio (1..${MAX_TEXT})`, 400);
    }
    const status: AssistantMessageStatus = input.status ?? (role === 'user' ? 'done' : 'processing');
    if (!['processing', 'done', 'error'].includes(status)) {
      throw new AssistantConversationError('VALIDATION_ERROR', 'status invalido', 400);
    }
    if (role === 'user' && status !== 'done') {
      throw new AssistantConversationError('VALIDATION_ERROR', 'Un mensaje de usuario debe registrarse con status done', 400);
    }
    const targetLabel = this.optionalText(input.target_label, MAX_TARGET_LABEL, 'target_label');
    const errorText = this.optionalText(input.error_text, MAX_ERROR_TEXT, 'error_text');
    const job = this.normalizeJob(input.job_kind, input.job_id);
    const previousRequests = conversation.messages
      .filter((message) => message.role === 'user')
      .map((message) => message.text)
      .slice(-MAX_PREVIOUS_REQUESTS);

    const at = this.now();
    const message: AssistantMessage = {
      message_id: `MSG-${randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()}`,
      role,
      text: input.text.trim(),
      created_at: at,
      updated_at: at,
      status,
      ...(targetLabel ? { target_label: targetLabel } : {}),
      ...(job ? { job_kind: job.job_kind, job_id: job.job_id } : {}),
      ...(errorText ? { error_text: errorText } : {}),
    };
    conversation.messages.push(message);
    if (role === 'user' && (conversation.title === 'Nueva conversación' || conversation.messages.filter((m) => m.role === 'user').length === 1)) {
      conversation.title = cleanTitle(input.text, conversation.title);
    }
    conversation.updated_at = at;
    state.updated_at = at;
    this.write(state);
    return {
      conversation: structuredClone(conversation),
      message: structuredClone(message),
      context: { conversation_id: conversation.conversation_id, previous_requests: previousRequests },
    };
  }

  updateMessage(
    scope: AssistantScope,
    conversationId: string,
    messageId: string,
    patch: {
      status?: AssistantMessageStatus;
      text?: string;
      target_label?: string;
      job_kind?: AssistantJobKind;
      job_id?: string;
      error_text?: string;
    },
  ): AssistantMessage {
    this.assertScope(scope);
    const state = this.read();
    const conversation = state.conversations.find((item) => item.conversation_id === conversationId);
    if (!conversation || !this.matchesScope(conversation, scope)) {
      throw new AssistantConversationError('NOT_FOUND', 'Conversacion no encontrada', 404);
    }
    const message = conversation.messages.find((item) => item.message_id === messageId);
    if (!message) throw new AssistantConversationError('NOT_FOUND', 'Mensaje no encontrado', 404);

    if (patch.status !== undefined) {
      if (!['processing', 'done', 'error'].includes(patch.status)) {
        throw new AssistantConversationError('VALIDATION_ERROR', 'status invalido', 400);
      }
      if (message.role === 'user' && patch.status !== 'done') {
        throw new AssistantConversationError('VALIDATION_ERROR', 'Un mensaje de usuario no puede cambiar a otro estado', 400);
      }
      message.status = patch.status;
    }
    if (patch.text !== undefined) {
      if (typeof patch.text !== 'string' || patch.text.trim().length === 0 || patch.text.length > MAX_TEXT) {
        throw new AssistantConversationError('VALIDATION_ERROR', `text debe tener 1..${MAX_TEXT} caracteres`, 400);
      }
      message.text = patch.text.trim();
    }
    if (patch.target_label !== undefined) {
      const value = this.optionalText(patch.target_label, MAX_TARGET_LABEL, 'target_label');
      if (value) message.target_label = value; else delete message.target_label;
    }
    if (patch.job_kind !== undefined || patch.job_id !== undefined) {
      const job = this.normalizeJob(patch.job_kind ?? message.job_kind, patch.job_id ?? message.job_id);
      if (!job) throw new AssistantConversationError('VALIDATION_ERROR', 'job_kind y job_id deben indicarse juntos', 400);
      message.job_kind = job.job_kind;
      message.job_id = job.job_id;
    }
    if (patch.error_text !== undefined) {
      const value = this.optionalText(patch.error_text, MAX_ERROR_TEXT, 'error_text');
      if (value) message.error_text = value; else delete message.error_text;
    }

    const at = this.now();
    message.updated_at = at;
    conversation.updated_at = at;
    state.updated_at = at;
    this.write(state);
    return structuredClone(message);
  }

  // ---------------------------------------------------------------------------
  // Internos
  // ---------------------------------------------------------------------------

  private normalizeJob(
    jobKind: AssistantJobKind | undefined,
    jobId: string | undefined,
  ): { job_kind: AssistantJobKind; job_id: string } | null {
    if (jobKind === undefined && jobId === undefined) return null;
    if (jobKind !== 'mission' && jobKind !== 'task') {
      throw new AssistantConversationError('VALIDATION_ERROR', 'job_kind debe ser mission o task', 400);
    }
    if (typeof jobId !== 'string' || jobId.trim().length === 0 || jobId.length > 200) {
      throw new AssistantConversationError('VALIDATION_ERROR', 'job_id es obligatorio (1..200)', 400);
    }
    return { job_kind: jobKind, job_id: jobId.trim() };
  }

  private optionalText(value: unknown, max: number, field: string): string | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string') {
      throw new AssistantConversationError('VALIDATION_ERROR', `${field} debe ser string`, 400);
    }
    const trimmed = value.trim();
    if (trimmed.length === 0) return undefined;
    if (trimmed.length > max) {
      throw new AssistantConversationError('VALIDATION_ERROR', `${field} supera ${max} caracteres`, 400);
    }
    return trimmed;
  }

  private assertScope(scope: AssistantScope): void {
    if (!scope.project_id || !scope.user_id) {
      throw new AssistantConversationError('FORBIDDEN', 'Alcance de conversacion incompleto', 403);
    }
  }

  private matchesScope(conversation: AssistantConversation, scope: AssistantScope): boolean {
    return conversation.project_id === scope.project_id
      && conversation.user_id === scope.user_id
      && cleanNullable(conversation.organization_id) === cleanNullable(scope.organization_id);
  }

  private summary(conversation: AssistantConversation): AssistantConversationSummary {
    const last = conversation.messages[conversation.messages.length - 1];
    return {
      conversation_id: conversation.conversation_id,
      project_id: conversation.project_id,
      title: conversation.title,
      created_at: conversation.created_at,
      updated_at: conversation.updated_at,
      message_count: conversation.messages.length,
      last_message_preview: last ? last.text.slice(0, 160) : null,
      last_message_role: last?.role ?? null,
      last_job_kind: last?.job_kind ?? null,
      last_job_id: last?.job_id ?? null,
    };
  }

  private read(): AssistantState {
    if (!existsSync(this.filePath)) {
      return { schema_version: 1, conversations: [], updated_at: this.now() };
    }
    const raw = readFileSync(this.filePath, 'utf8');
    if (!raw.trim()) return { schema_version: 1, conversations: [], updated_at: this.now() };
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new AssistantConversationError('CONFLICT', 'El historial persistido del Asistente esta corrupto; no se sobrescribe', 409);
    }
    const candidate = parsed as Partial<AssistantState> | null;
    if (!candidate || candidate.schema_version !== 1 || !Array.isArray(candidate.conversations)) {
      throw new AssistantConversationError('CONFLICT', 'Formato de historial del Asistente no reconocido; no se sobrescribe', 409);
    }
    return {
      schema_version: 1,
      conversations: candidate.conversations.map((conversation) => ({
        ...conversation,
        organization_id: cleanNullable(conversation.organization_id),
        messages: Array.isArray(conversation.messages) ? conversation.messages : [],
      })),
      updated_at: typeof candidate.updated_at === 'string' ? candidate.updated_at : this.now(),
    };
  }

  private write(state: AssistantState): void {
    const dir = dirname(this.filePath);
    mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.tmp-${process.pid}-${randomUUID()}`;
    writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    renameSync(tmp, this.filePath);
  }
}
