// M-11 — Clase base para clientes MCP (Model Context Protocol).
//
// MCP permite interactuar con plataformas externas a través de servidores
// remotos. Esta clase base proporciona la conexión, listado de herramientas
// y ejecución de llamadas a través de MCP.
//
// Separación de responsabilidades:
//   - Skills: definen capacidades y conocimientos.
//   - Adaptadores: implementan conexión técnica.
//   - MCP: este nivel — comunicación con servidores MCP externos.
//
// Credenciales: nunca se almacenan en este archivo ni en el repositorio.
// Se resuelven desde variables de entorno o secret manager según
// authentication.credential_source.

import type { ProjectContext } from './project-types.js';

export interface MCPServerConfig {
  server_id: string;
  name: string;
  url: string;
  transport: 'stdio' | 'http' | 'websocket';
  authentication: {
    type: 'oauth' | 'api_key' | 'token' | 'basic' | 'none';
    credential_source: string;
  };
  capabilities: string[]; // ids de herramientas/capacidades expuestas
  active: boolean;
}

export interface MCPContext {
  project_id: string | null;
  user_id: string;
  timestamp: string;
  dry_run: boolean;
}

export interface MCPCallResult {
  success: boolean;
  server_id: string;
  tool_name: string;
  data: Record<string, unknown>;
  evidence: string[];
  errors: string[];
  human_approval_required: boolean;
  timestamp: string;
}

/**
 * Clase base para clientes MCP. Proporciona conexión genérica a servidores
 * MCP y ejecución de herramientas expuestas por ellos.
 */
export class MCPBase {
  protected readonly config: MCPServerConfig;

  constructor(config: MCPServerConfig) {
    if (new.target === MCPBase) {
      throw new Error('MCPBase is abstract and cannot be instantiated directly');
    }
    this.config = config;
  }

  getServerId(): string {
    return this.config.server_id;
  }

  getName(): string {
    return this.config.name;
  }

  getUrl(): string {
    return this.config.url;
  }

  isActive(): boolean {
    return this.config.active;
  }

  /**
   * Ejecuta una herramienta a través del servidor MCP.
   * Lanza si el servidor no está activo o la herramienta no está disponible.
   */
  async callTool(
    toolName: string,
    params: Record<string, unknown>,
    context: MCPContext
  ): Promise<MCPCallResult> {
    if (!this.config.active) {
      return this.failResult(this.config.server_id, toolName, `Servidor MCP no activo: ${this.config.server_id}`);
    }

    if (context.dry_run) {
      return this.failResult(this.config.server_id, toolName, 'Modo dry_run: llamada MCP bloqueada');
    }

    // Validar aprobación humana para herramientas que la requieren
    if (this.requiresHumanApproval(toolName) && !params.human_approved) {
      return this.failResult(
        this.config.server_id,
        toolName,
        `Herramienta MCP requiere aprobación humana explícita: ${toolName}`,
        true
      );
    }

    return this.doCallTool(toolName, params, context);
  }

  /**
   * Verifica si una herramienta requiere aprobación humana.
   */
  protected requiresHumanApproval(toolName: string): boolean {
    return false; // Sobrescribir en subclases que definan herramientas con aprobación
  }

  /**
   * Implementación concreta de la llamada MCP. Debe ser sobrescrita.
   */
  protected doCallTool(
    toolName: string,
    params: Record<string, unknown>,
    context: MCPContext
  ): Promise<MCPCallResult> {
    return Promise.resolve(this.failResult(this.config.server_id, toolName, 'Llamada MCP no implementada'));
  }

  /**
   * Lista las herramientas disponibles en el servidor MCP.
   */
  listTools(): Promise<string[]> {
    return Promise.resolve([]); // Sobrescribir en subclases que definan herramientas
  }

  protected successResult(
    serverId: string,
    toolName: string,
    data: Record<string, unknown>,
    evidence: string[] = []
  ): MCPCallResult {
    return {
      success: true,
      server_id: serverId,
      tool_name: toolName,
      data,
      evidence,
      errors: [],
      human_approval_required: false,
      timestamp: new Date().toISOString()
    };
  }

  protected failResult(
    serverId: string,
    toolName: string,
    error: string,
    humanApprovalRequired = false
  ): MCPCallResult {
    return {
      success: false,
      server_id: serverId,
      tool_name: toolName,
      data: {},
      evidence: [],
      errors: [error],
      human_approval_required: humanApprovalRequired,
      timestamp: new Date().toISOString()
    };
  }
}
