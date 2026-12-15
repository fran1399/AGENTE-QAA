// M-11 — Adaptador GitLab (preparación).
//
// Define la interfaz para futura integración con GitLab CI/CD.
// Fase actual: solo definición de contrato, sin conexión real.

import { AdapterBase, AdapterConfig, AdapterContext, AdapterResult } from '../adapter-base.js';

export class GitLabAdapter extends AdapterBase {
  static readonly ADAPTER_ID = 'ADAPTER-GITLAB-001';

  constructor() {
    super({
      adapter_id: GitLabAdapter.ADAPTER_ID,
      name: 'GitLab Adapter',
      platform: 'gitlab',
      version: '0.1.0',
      connection_type: 'http',
      endpoint: undefined,
      authentication: {
        type: 'api_key',
        credential_source: 'env:GITLAB_TOKEN',
        required_scopes: ['read_api', 'pipeline_read']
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
      'GitLab adapter en preparación: conexión real pendiente de implementación',
      false
    );
  }
}
