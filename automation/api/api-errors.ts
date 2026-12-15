/** M-31 - Error controlado de la API (nunca expone stack ni secretos). */
import type { ApiErrorBody } from './api-contracts.js';

export class ApiError extends Error {
  readonly code: ApiErrorBody['code'];
  readonly status: number;
  readonly details?: unknown;
  readonly retryable: boolean;

  constructor(
    code: ApiErrorBody['code'],
    message: string,
    status: number,
    options: { details?: unknown; retryable?: boolean } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = options.details;
    this.retryable = options.retryable ?? false;
  }
}
