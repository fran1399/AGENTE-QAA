// M-11 — Adaptador Figma (preparación).
//
// Define la interfaz para futura integración con Figma.
// Fase actual: solo definición de contrato, sin conexión real.

import { AdapterBase, AdapterConfig, AdapterContext, AdapterResult } from '../adapter-base.js';

export class FigmaAdapter extends AdapterBase {
  static readonly ADAPTER_ID = 'ADAPTER-FIGMA-001';

  constructor() {
    super({
      adapter_id: FigmaAdapter.ADAPTER_ID,
      name: 'Figma Adapter',
      platform: 'figma',
      version: '0.1.0',
      connection_type: 'http',
      endpoint: undefined, // Se resuelve desde FIGMA_API_TOKEN env var
      authentication: {
        type: 'api_key',
        credential_source: 'env:FIGMA_API_TOKEN',
        required_scopes: ['file_read']
      },
      read_only_mode: true
    });
  }

  protected getOperation(): {
    operation_id: string;
    name: string;
    type: 'read' | 'write' | 'create' | 'update' | 'delete' | 'transition';
    human_approval_required: boolean;
    description: string;
  } | undefined {
    return undefined;
  }

  protected async doExecute(
    operationId: string,
    params: Record<string, unknown>,
    context: AdapterContext
  ): Promise<AdapterResult> {
    return this.failResult(
      this.config.adapter_id,
      operationId,
      'Figma adapter en preparación: conexión real pendiente de implementación',
      false
    );
  }
}
