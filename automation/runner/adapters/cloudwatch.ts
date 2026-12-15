// M-11 — Adaptador CloudWatch (preparación).
//
// Define la interfaz para futura integración con CloudWatch como fuente
// de métricas de ejecución. Fase actual: solo definición de contrato.

import { AdapterBase, AdapterConfig, AdapterContext, AdapterResult } from '../adapter-base.js';

export class CloudWatchAdapter extends AdapterBase {
  static readonly ADAPTER_ID = 'ADAPTER-CLOUDWATCH-001';

  constructor() {
    super({
      adapter_id: CloudWatchAdapter.ADAPTER_ID,
      name: 'CloudWatch Adapter',
      platform: 'cloudwatch',
      version: '0.1.0',
      connection_type: 'sdk',
      endpoint: undefined,
      authentication: {
        type: 'api_key',
        credential_source: 'env:AWS_CREDENTIALS',
        required_scopes: ['cloudwatch:GetMetricData', 'cloudwatch:ListMetrics']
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
      'CloudWatch adapter en preparación: conexión real pendiente de implementación',
      false
    );
  }
}
