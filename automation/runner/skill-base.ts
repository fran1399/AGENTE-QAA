// M-11 — Clase base para Skills especializadas.
//
// Una Skill define capacidades, requisitos y metadatos. No implementa
// conexiones técnicas: eso corresponde a los Adaptadores y MCP.
// Separación clara:
//   - Skills: instrucciones, conocimientos, definición de capacidades.
//   - Adaptadores: implementaciones técnicas de conexión.
//   - MCP: herramientas/servidores para plataformas externas.

import type { ProjectContext } from './project-types.js';

export interface SkillCapability {
  capability_id: string;
  title: string;
  description: string;
  requires_adapter: boolean;
  adapter_type?: string;
  requires_mcp: boolean;
  mcp_server?: string;
  read_only: boolean;
  human_approval_required: boolean;
}

export interface SkillDefinition {
  skill_id: string;
  name: string;
  domain: string;
  description: string;
  version: string;
  capabilities: SkillCapability[];
  compatible_adapters: string[];
  compatible_mcp_servers: string[];
  dependencies: string[];
  created_at: string;
  updated_at: string;
  active: boolean;
}

export interface SkillContext {
  project_id: string | null;
  project: ProjectContext | null;
  global_context: Record<string, unknown>;
  user_id: string;
  timestamp: string;
}

export interface SkillResult {
  success: boolean;
  capability_id: string;
  data: Record<string, unknown>;
  evidence: string[];
  warnings: string[];
  errors: string[];
  human_approval_required: boolean;
  timestamp: string;
}

/**
 * Clase base para todas las skills especializadas.
 * Los agentes utilizan skills para ejecutar capacidades especializadas
 * dentro del contexto de un proyecto aislado.
 */
export class SkillBase {
  protected readonly definition: SkillDefinition;

  constructor(definition: SkillDefinition) {
    if (new.target === SkillBase) {
      throw new Error('SkillBase is abstract and cannot be instantiated directly');
    }
    this.definition = definition;
  }

  /**
   * Ejecuta una capacidad de la skill dentro del contexto del proyecto.
   * Debe ser implementada por cada skill concreta.
   */
  async execute(
    capabilityId: string,
    params: Record<string, unknown>,
    context: SkillContext
  ): Promise<SkillResult> {
    const cap = this.definition.capabilities.find((c) => c.capability_id === capabilityId);
    if (!cap) {
      return this.failResult(capabilityId, `Capacidad no encontrada: ${capabilityId}`);
    }
    if (cap.human_approval_required && !params.human_approved) {
      return this.failResult(
        capabilityId,
        `Operación requiere aprobación humana explícita: ${capabilityId}`,
        true
      );
    }
    // doExecute se implementa en las subclases; se invoca dinámicamente.
    return (this as unknown as {
      doExecute: (c: string, p: Record<string, unknown>, ctx: SkillContext) => Promise<SkillResult>;
    }).doExecute(capabilityId, params, context);
  }

  /**
   * Valida que los parámetros sean válidos antes de ejecutar.
   */
  validate(capabilityId: string, params: Record<string, unknown>): { valid: boolean; errors: string[] } {
    const errors: string[] = [];
    const cap = this.definition.capabilities.find((c) => c.capability_id === capabilityId);
    if (!cap) {
      errors.push(`Capacidad no encontrada: ${capabilityId}`);
      return { valid: false, errors };
    }
    return { valid: true, errors: [] };
  }

  failResult(capabilityId: string, error: string, humanApprovalRequired = false) {
    return {
      success: false,
      capability_id: capabilityId,
      data: {},
      evidence: [],
      warnings: [],
      errors: [error],
      human_approval_required: humanApprovalRequired,
      timestamp: new Date().toISOString()
    };
  }

  successResult(capabilityId: string, data: Record<string, unknown>, evidence: string[] = [], warnings: string[] = []) {
    return {
      success: true,
      capability_id: capabilityId,
      data,
      evidence,
      warnings,
      errors: [],
      human_approval_required: false,
      timestamp: new Date().toISOString()
    };
  }

  getSkillId(): string {
    return this.definition.skill_id;
  }

  getName(): string {
    return this.definition.name;
  }

  getDomain(): string {
    return this.definition.domain;
  }

  getCapabilities(): SkillCapability[] {
    return this.definition.capabilities;
  }

  getVersion(): string {
    return this.definition.version;
  }

  isActive(): boolean {
    return this.definition.active;
  }

  requiresAdapter(): boolean {
    return this.definition.capabilities.some((c) => c.requires_adapter);
  }

  requiresMCP(): boolean {
    return this.definition.capabilities.some((c) => c.requires_mcp);
  }

  toDefinition(): SkillDefinition {
    return { ...this.definition };
  }
}
