// M-11 — Adaptador de Base de Datos (preparación).
//
// Define la interfaz para futura integración con bases de datos como fuente
// de Test Data. Fase actual: solo definición de contrato.

import { AdapterBase, AdapterConfig, AdapterContext, AdapterResult } from '../adapter-base.js';

export class DatabaseAdapter extends AdapterBase {
  static readonly ADAPTER_ID = 'ADAPTER-DATABASE-001';

  constructor() {
    super({
      adapter_id: DatabaseAdapter.ADAPTER_ID,
      name: 'Database Adapter',
      platform: 'database',
      version: '0.1.0',
      connection_type: 'sdk',
      endpoint: undefined,
      authentication: {
        type: 'basic',
        credential_source: 'env:DB_CREDENTIALS',
        required_scopes: ['read']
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
      'Database adapter en preparación: conexión real pendiente de implementación',
      false
    );
  }
}
