// M-11 — Clase base para Adaptadores de plataforma.
//
// Un adaptador implementa la conexión técnica con un servicio externo
// (Jira/Xray, Figma, base de datos, CloudWatch, GitLab, etc.). No contiene
// lógica de negocio QA: solo traduce entre el protocolo externo y el modelo
// de datos de AGENTE-QAA.
//
// Separación de responsabilidades:
//   - Skills: definen capacidades y conocimientos especializados.
//   - Adaptadores: implementan conexión técnica con plataformas externas.
//   - MCP: servidores/tools para interactuar con plataformas externas.
//
// Ningún adaptador permite operaciones de escritura sin aprobación humana
// explícita cuando human_approval_required es true.

import type { ProjectContext } from './project-types.js';

export interface AdapterConfig {
  adapter_id: string;
  name: string;
  platform: string;
  version: string;
  connection_type: 'mcp' | 'http' | 'sdk' | 'cli' | 'file';
  endpoint?: string;
  authentication: {
    type: 'oauth' | 'api_key' | 'token' | 'basic' | 'none';
    credential_source: string;
    required_scopes: string[];
  };
  read_only_mode: boolean;
}

export interface AdapterContext {
  project_id: string | null;
  project: ProjectContext | null;
  user_id: string;
  timestamp: string;
  dry_run: boolean; // Si true, no se realizan modificaciones externas
}

export interface AdapterResult {
  success: boolean;
  adapter_id: string;
  operation_id: string;
  data: Record<string, unknown>;
  evidence: string[];
  warnings: string[];
  errors: string[];
  human_approval_required: boolean;
  timestamp: string;
}

/**
 * Clase base para todos los adaptadores de plataforma.
 * Los adaptadores son independientes del núcleo QA y pueden ser reutilizados
 * por múltiples skills.
 */
export class AdapterBase {
  protected readonly config: AdapterConfig;

  constructor(config: AdapterConfig) {
    if (new.target === AdapterBase) {
      throw new Error('AdapterBase is abstract and cannot be instantiated directly');
    }
    this.config = config;
  }

  getVersion(): string {
    return this.config.version;
  }

  getAdapterId(): string {
    return this.config.adapter_id;
  }

  getName(): string {
    return this.config.name;
  }

  getPlatform(): string {
    return this.config.platform;
  }

  getConnectionType(): string {
    return this.config.connection_type;
  }

  isReadOnly(): boolean {
    return this.config.read_only_mode;
  }

  /**
   * Ejecuta una operación del adaptador.
   * Lanza si la operación requiere aprobación humana y no se proporciona.
   */
  async execute(
    operationId: string,
    params: Record<string, unknown>,
    context: AdapterContext
  ): Promise<AdapterResult> {
    const op = this.getOperation(operationId);
    if (!op) {
      return this.failResult(this.config.adapter_id, operationId, `Operación no encontrada: ${operationId}`);
    }

    // Validar dry_run para operaciones de escritura
    if (context.dry_run && op.type !== 'read') {
      return this.failResult(
        this.config.adapter_id,
        operationId,
        'Operación de escritura bloqueada en modo dry_run',
        false
      );
    }

    // Validar read_only_mode
    if (this.config.read_only_mode && op.type !== 'read') {
      return this.failResult(
        this.config.adapter_id,
        operationId,
        'Adaptador en modo solo lectura; operación de escritura no permitida',
        false
      );
    }

    // Validar aprobación humana para operaciones que la requieren
    if (op.human_approval_required && !params.human_approved) {
      return this.failResult(
        this.config.adapter_id,
        operationId,
        `Operación requiere aprobación humana explícita: ${operationId}`,
        true
      );
    }

    return this.doExecute(operationId, params, context);
  }

  /**
   * Obtiene la definición de una operación por su ID.
   */
  protected getOperation(operationId: string): {
    operation_id: string;
    name: string;
    type: 'read' | 'write' | 'create' | 'update' | 'delete' | 'transition';
    human_approval_required: boolean;
    description: string;
  } | undefined {
    return undefined; // Debe ser sobrescrito por subclases que definan operaciones
  }

  /**
   * Implementación concreta de la operación. Debe ser sobrescrita.
   */
  protected doExecute(
    operationId: string,
    params: Record<string, unknown>,
    context: AdapterContext
  ): Promise<AdapterResult> {
    return Promise.resolve(this.failResult(this.config.adapter_id, operationId, 'Operación no implementada'));
  }

  /**
   * Valida parámetros antes de ejecutar.
   */
  validate(operationId: string, params: Record<string, unknown>): { valid: boolean; errors: string[] } {
    const op = this.getOperation(operationId);
    if (!op) {
      return { valid: false, errors: [`Operación no encontrada: ${operationId}`] };
    }
    return { valid: true, errors: [] };
  }

  protected successResult(
    adapterId: string,
    operationId: string,
    data: Record<string, unknown>,
    evidence: string[] = [],
    warnings: string[] = []
  ): AdapterResult {
    return {
      success: true,
      adapter_id: adapterId,
      operation_id: operationId,
      data,
      evidence,
      warnings,
      errors: [],
      human_approval_required: false,
      timestamp: new Date().toISOString()
    };
  }

  protected failResult(
    adapterId: string,
    operationId: string,
    error: string,
    humanApprovalRequired = false
  ): AdapterResult {
    return {
      success: false,
      adapter_id: adapterId,
      operation_id: operationId,
      data: {},
      evidence: [],
      warnings: [],
      errors: [error],
      human_approval_required: humanApprovalRequired,
      timestamp: new Date().toISOString()
    };
  }
}
